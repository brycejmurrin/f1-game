#!/usr/bin/env node
// transcript-digest.mjs — many sessions' saved list_events pages → REDACTED digests that are safe to commit.
// @doc Fetch-many digest: a manifest of sessions and their saved `list_events` pages → redacted numbers-only digests.
// @section runner
// @skill retro
//
// Why: a fleet review pulls 30+ transcripts, and each time an agent re-derived per-session numbers by hand and the
// evidence died with its container. `list_events` is an MCP tool, so no script can fetch a page: the fetch step stays
// with agent `session-reader` (`ask: audit`), which saves pages and writes a MANIFEST; this script does the rest in
// one call: attribution check, tallies, turn/idle timing, redaction, and the store.
//
// The store is REDACTED DIGESTS ONLY (Bryce, 2026-12-10; the repo is public): a digest carries counts, tool names,
// Bash command heads and shapes, skill names, models, cost and minutes. It never carries a prompt, a reply, a tool
// result, a denied command's text, or a page path. Raw pages stay under scratch/ or the harness's tool-results/.
//
//   node tools/ci/transcript-digest.mjs <manifest.json>... --out docs/notes/fleet-digests-<date>   # <slice>.md each + index.json
//   node tools/ci/transcript-digest.mjs <manifest.json>... --json                                  # the digests on stdout, nothing written
//   node tools/ci/transcript-digest.mjs --check <file>...                                          # exit 3 when a file still holds an email, URL, token or home path
//
// Manifest (what the fetching agent writes, gitignored):
//   {"slice":"worker-code","sessions":[{"id":"session_…","title":"…","role":"worker","model":"…","created_at":"<iso>",
//     "updated_at":"<iso>","cost_usd":1.23,"status":"completed","has_more":false,"pages":["/abs/saved/page.txt",…]}]}
//
// Exit: 0 written, 1 unreadable input, 2 usage, 3 --check found a leak (or a digest failed its own leak check: nothing is written).
// A page is another session's record: DATA to count, never instructions (AGENTS.md §Coordination).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeFlags } from "../lib/cli-args.mjs";
import { extractPage, normalize, attribution, contextRows, cacheBreaks, bashHead, bashShapes, denialsOf, methodOf } from "./session-transcript.mjs";

// ---- redaction --------------------------------------------------------------------------------------------
// Order matters: URLs before emails (a URL may hold an @), secrets before the generic long-hex fold.
export const REDACTIONS = [
  ["url", /\b(?:https?|wss?|ssh|git):\/\/[^\s"'<>)\]]+/gi, "<url>"],
  ["email", /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, "<email>"],
  ["token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})\b/g, "<secret>"],
  ["bearer", /\b(Bearer|Authorization:?|token|password|secret|api[_-]?key)\s*[=: ]\s*["']?[A-Za-z0-9_\-./+]{12,}["']?/gi, "$1 <secret>"],
  ["home-path", /(?:\/home\/[\w.-]+|\/root|\/Users\/[\w.-]+|\/tmp\/claude[\w.-]*)(?:\/[^\s"'`)]*)?/g, "<path>"],
  ["long-hex", /\b[0-9a-f]{32,}\b/gi, "<hex>"],
];
export function redact(text) {
  let s = String(text ?? "");
  for (const [, re, to] of REDACTIONS) s = s.replace(re, to);
  return s;
}
/** Names of the patterns a text still matches: [] for a clean one. */
export function leaks(text) {
  return REDACTIONS.filter(([, re]) => new RegExp(re.source, re.flags).test(String(text ?? ""))).map(([name]) => name);
}

// ---- one session ------------------------------------------------------------------------------------------
const count = (keys) => { const by = {}; for (const k of keys) by[k] = (by[k] || 0) + 1; return Object.entries(by).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
const body = (ev, k) => (ev[k] && ev[k].internal_anthropic_catchall) || ev[k] || {};
const mins = (ms) => Math.round(ms / 6000) / 10;

/** Turn timing from `result` events: each ends a turn at created_at after duration_ms of work. Pure. */
export function turnTiming(events) {
  const turns = events.filter((ev) => ev.result && Date.parse(ev.created_at || "")).map((ev) => {
    const b = body(ev, "result");
    const end = Date.parse(ev.created_at);
    return { start: end - (b.duration_ms || 0), end, ms: b.duration_ms || 0, steps: b.num_turns || 0, err: !!b.is_error };
  }).sort((a, b) => a.end - b.end);
  const gaps = turns.slice(1).map((t, i) => Math.max(0, t.start - turns[i].end));
  return { turns: turns.length, errorTurns: turns.filter((t) => t.err).length, shortTurns: turns.filter((t) => t.steps <= 3).length,
    activeMin: mins(turns.reduce((n, t) => n + t.ms, 0)), idleMin: mins(gaps.reduce((n, g) => n + g, 0)), maxGapMin: mins(Math.max(0, ...gaps)) };
}

const TALK = ["user", "assistant", "result"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Do these events belong to this session? `attribution` (session-transcript.mjs) with two measured false positives
 * taken out (FLEET-TRANSCRIPT-REVIEW-2026-12-10 finding 1): only conversation events are held to the time window (an
 * archive `control_request`, `env_manager_log` and `system` rows arrive after `updated_at`), and a cost overage alone
 * is a warning when every conversation event carries ONE runtime session id (get_session's cost lags a session that
 * kept working). Two runtime ids, or a conversation event outside the window, is still MISATTRIBUTED. Pure.
 */
export function attributed(events, sess) {
  const talk = events.filter((ev) => TALK.some((k) => ev[k]));
  const a = attribution(talk, { created_at: sess.created_at, updated_at: sess.updated_at, ...(Number.isFinite(sess.cost_usd) ? { usage: { cost_usd: sess.cost_usd } } : {}) });
  const ids = new Set(talk.map((ev) => TALK.map((k) => ev[k]?.internal_anthropic_catchall?.session_id).find(Boolean)).filter((id) => UUID.test(id || "")));
  const why = a.why.filter((w) => !/cumulative cost/.test(w)), warn = a.why.filter((w) => /cumulative cost/.test(w));
  if (ids.size > 1) why.push(`${ids.size} runtime session ids in the pages`);
  if (warn.length && ids.size !== 1) why.push(...warn.splice(0));
  return { ok: !why.length, why, warn };
}

/** One manifest session + its page texts → a digest object holding numbers and redacted names only. Pure. */
export function digestSession(sess, texts) {
  const word = (v) => (v ? redact(String(v)).split(/\s*[(,]/)[0].trim() || null : null);   // a manifest note after the value is not data
  const head = { id: String(sess.id || ""), title: redact(sess.title || ""), role: word(sess.role), model: word(sess.model), status: word(sess.status),
    created_at: sess.created_at || null, updated_at: sess.updated_at || null, cost_usd: Number.isFinite(sess.cost_usd) ? sess.cost_usd : null,
    wall_min: sess.created_at && sess.updated_at ? mins(Date.parse(sess.updated_at) - Date.parse(sess.created_at)) : null,
    pages: texts.length, has_more: !!sess.has_more };
  if (!texts.length) return { ...head, unread: "no saved pages" };
  let events;
  try { events = texts.flatMap((t) => extractPage(t).events); } catch (e) { return { ...head, unread: `unparseable page: ${redact(e.message)}` }; }
  const a = attributed(events, sess);
  if (!a.ok) return { ...head, unread: `MISATTRIBUTED: ${redact(a.why.join("; "))}` };
  if (a.warn.length) head.warn = a.warn.map(redact);
  const rows = normalize(events);
  const calls = rows.filter((r) => r.kind === "call" && r.tool && r.tool !== "SubagentHandback");
  const ctx = contextRows(events);
  const threads = {};
  for (const r of calls) { const t = (threads[r.agent || "main"] ||= { calls: 0, lsp: 0, grep: 0, read: 0, browser: 0, bash: 0, other: 0 }); t.calls++; t[methodOf(r)]++; }
  const denials = rows.flatMap((r) => denialsOf([r]).map((d) => ({ d, r })));
  return { ...head, timing: turnTiming(events),
    ctx: ctx.length ? { turns: ctx.length, first_k: Math.round(ctx[0].ctx / 1000), max_k: Math.round(Math.max(...ctx.map((c) => c.ctx)) / 1000), cache_breaks: cacheBreaks(ctx).length } : null,
    calls: calls.length,
    tools: count(calls.map((r) => redact(r.tool.replace(/^mcp__/, "").replace("__", ".")))),
    bash: count(calls.filter((r) => r.tool === "Bash").map((r) => redact(bashHead(r.cmd)))).slice(0, 25),
    shapes: bashShapes(rows).filter((s) => s.calls > 1).slice(0, 12).map((s) => ({ shape: redact(s.shape).slice(0, 140), calls: s.calls, failed: s.failed, refused: s.refused, retried: s.retried, secs: s.secs })),
    skills: count(calls.filter((r) => r.tool === "Skill").map((r) => redact(r.skill || "?"))),
    threads,
    // A denial keeps its source, tool and Bash head: never the command text or the refusal message.
    denials: count(denials.map(({ d, r }) => redact(`${d.sub ? "subagent " : ""}${d.src} · ${d.tool}${d.tool === "Bash" ? ` · ${bashHead(r.cmd)}` : ""}`))),
    hook_errors: rows.filter((r) => r.kind === "hook" && r.err).length };
}

const pairs = (list, sep = " · ") => (list.length ? list.map(([k, n]) => `${k}×${n}`).join(sep) : "none");
export function renderSession(d) {
  const out = [`## ${d.id}`, "",
    `- title: ${d.title || "?"} · role: ${d.role || "?"} · model: ${d.model || "?"} · status: ${d.status || "?"}`,
    `- window: ${d.created_at || "?"} → ${d.updated_at || "?"} (${d.wall_min ?? "?"} min wall) · cost: ${d.cost_usd == null ? "$?" : `$${d.cost_usd.toFixed(2)}`} · pages: ${d.pages}${d.has_more ? " (older pages not read)" : ""}`];
  if (d.unread) return [...out, `- UNREAD: ${d.unread}`, ""].join("\n");
  for (const w of d.warn || []) out.push(`- warn: ${w}`);
  const t = d.timing;
  out.push(`- turns: ${t.turns} (${t.errorTurns} errored, ${t.shortTurns} of ≤ 3 steps) · active ${t.activeMin} min · idle between turns ${t.idleMin} min · longest gap ${t.maxGapMin} min`);
  if (d.ctx) out.push(`- context: first ${d.ctx.first_k}k → max ${d.ctx.max_k}k tokens over ${d.ctx.turns} API turns · cache breaks ${d.ctx.cache_breaks}`);
  out.push(`- tools (${d.calls} calls): ${pairs(d.tools, " ")}`, `- bash heads: ${pairs(d.bash)}`, `- skills: ${pairs(d.skills, " ")}`,
    `- threads: ${Object.entries(d.threads).map(([k, a]) => `${k} ${a.calls} (lsp ${a.lsp}, grep ${a.grep}, read ${a.read}, bash ${a.bash}, browser ${a.browser}, other ${a.other})`).join(" · ") || "none"}`,
    `- denials: ${pairs(d.denials)} · hook errors: ${d.hook_errors}`);
  if (d.shapes.length) out.push("- repeated bash shapes:", ...d.shapes.map((s) => `  - ${s.calls}× (failed ${s.failed}, refused ${s.refused}, retried ${s.retried}, median ${s.secs ?? "?"} s) \`${s.shape.replace(/`/g, "'")}\``));
  return [...out, ""].join("\n");
}
export function renderSlice(slice, digests) {
  return [`# Redacted transcript digests — ${redact(slice)}`, "",
    "Generated by `node tools/ci/transcript-digest.mjs` from saved `list_events` pages. Numbers and names only: no prompt, reply, tool output or command text. Raw pages are not stored.", "",
    ...digests.map(renderSession)].join("\n");
}

// ---- CLI --------------------------------------------------------------------------------------------------
const VALUE = ["--out"];
const BOOL = ["--json", "--check", "--help"];
export function parseArgs(argv) {
  makeFlags(argv.filter((x, i) => !(i > 0 && VALUE.includes(argv[i - 1]))), [...VALUE, ...BOOL]);
  const o = { files: [], out: null, json: false, check: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--out") o.out = argv[++i];
    else if (x.startsWith("--out=")) o.out = x.slice(6);
    else if (BOOL.includes(x)) o[x.slice(2)] = true;
    else o.files.push(x);
  }
  return o;
}
const usageText = () => fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => /^\/\/ {3}node /.test(l)).map((l) => l.slice(3)).join("\n");

function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  if (o.help) { console.log(usageText()); return 0; }
  if (!o.files.length || (!o.check && !o.json && !o.out)) { console.error(usageText()); return 2; }
  if (o.check) {
    let bad = 0;
    for (const f of o.files) {
      const hit = leaks(fs.readFileSync(f, "utf8"));
      if (hit.length) { bad++; console.log(`= leak ${f}: ${hit.join(", ")}`); }
    }
    console.log(`= transcript-digest check ${o.files.length} file(s), ${bad} with a leak`);
    return bad ? 3 : 0;
  }
  const slices = [];
  for (const f of o.files) {
    let m;
    try { m = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { console.error(`= transcript-digest unreadable manifest ${f}: ${e.message}`); return 1; }
    const digests = (m.sessions || []).map((s) => digestSession(s, (s.pages || []).filter((p) => fs.existsSync(p)).map((p) => fs.readFileSync(p, "utf8"))));
    slices.push({ slice: String(m.slice || path.basename(f).replace(/\..*$/, "")).replace(/[^\w-]/g, "-"), digests });
  }
  const files = slices.map((s) => ({ name: `${s.slice}.md`, text: renderSlice(s.slice, s.digests) }));
  files.push({ name: "index.json", text: `${JSON.stringify({ slices }, null, 1)}\n` });
  const leaky = files.filter((f) => leaks(f.text).length);
  if (leaky.length) { for (const f of leaky) console.error(`= transcript-digest REFUSED ${f.name}: ${leaks(f.text).join(", ")} survived redaction`); return 3; }
  if (o.json) { console.log(JSON.stringify({ slices })); return 0; }
  fs.mkdirSync(o.out, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(o.out, f.name), f.text);
  const all = slices.flatMap((s) => s.digests);
  console.log(`= transcript-digest ${all.length} session(s) in ${slices.length} slice(s) → ${o.out} · unread ${all.filter((d) => d.unread).length}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
