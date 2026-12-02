#!/usr/bin/env node
// gh-body.mjs — edit ONE line of a PR or issue body in one call: tick, now, set, append, drop (#8053 R1).
// @doc Edits one PR/issue body line per op (Plan tick/now/append/drop, Hand-off set) and PATCHes it in one call.
// @section runner
// @skill steward
//
//   node tools/ci/gh-body.mjs --pr <n> --tick "<prefix>" [--evidence "<sha: verdict>"]
//   node tools/ci/gh-body.mjs --pr <n> --now "<text>"            the `**now:**` item's text (added before land: if none)
//   node tools/ci/gh-body.mjs --pr <n> --set "owner: cloud:session_… until 2026-12-01T23:00Z"   a ```handoff line
//   node tools/ci/gh-body.mjs --pr <n> --append "<item>"         a Plan item, inserted before the land: item
//   node tools/ci/gh-body.mjs --pr <n> --drop "<prefix>" --why "<reason>"   strike an item: `- [ ] ~~text~~ — dropped: why`
//   add --dry-run to print the diff and write nothing; --issue <n> edits an issue body instead.
//
// Replaces GET + python replace + PATCH. Checklist ops read the `## Plan` section (the whole body when there is none),
// skipping HTML comments and fences, so the template's commented examples never match. A prefix that matches 0 or
// more than 1 open item exits 1 with the candidates listed. Several ops in one call apply in the order set, tick,
// drop, now, append; any refusal writes nothing. The PATCH sends only `body` (never labels) and refuses a body starting
// `decision:` (lib/write-guard.mjs, bash-guard.py parity). Exit: 0 written / dry-run, 1 refused / usage, 3 API error.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { bodyRefusal, parseArgs } from "./lib/write-guard.mjs";

const USAGE = `usage: node tools/ci/gh-body.mjs (--pr <n> | --issue <n>) [--tick <prefix> [--evidence <text>]] [--now <text>]
    [--set "<key>: <value>"] [--append <item>] [--drop <prefix> --why <reason>] [--dry-run]
  Edits exactly one body line per op and PATCHes the body in one call; 0 or 2+ matches refuse with the candidates.`;

const ITEM = /^([ \t]*[-*][ \t]+)\[([ xX~])\][ \t]*(.*)$/;
const NOW = /^(\*\*)?now:(\*\*)?\s*/i;
const LAND = /^(\*\*)?(land:|READY to\b)/i;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Body lines tagged: comment / fence (any fence, its marker lines included), handoff (a line inside a ```handoff
 *  fence), handoffOpen / handoffClose (its marker lines), plan (in ## Plan, outside comments and fences). A fence
 *  closes only on the same character at least as long (CommonMark); a comment runs from `<!--` to `-->`. Pure. */
export function scan(body) {
  const lines = String(body ?? "").split("\n");
  const hasPlan = lines.some((l) => /^##[ \t]+Plan\b/i.test(l));
  let comment = false, fence = null, handoff = false, plan = !hasPlan;
  const tags = lines.map((raw) => {
    const l = raw.replace(/\r$/, "");
    const t = { comment: false, fence: false, handoff: false, handoffOpen: false, handoffClose: false, plan: false };
    if (fence) {
      t.fence = true;
      const f = FENCE.exec(l);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) { t.handoffClose = handoff; fence = null; handoff = false; }
      else t.handoff = handoff;
    } else if (comment) {
      t.comment = true;
      comment = l.lastIndexOf("<!--") > l.lastIndexOf("-->") || !l.includes("-->");
    } else if (FENCE.test(l)) {
      const f = FENCE.exec(l);
      fence = f[1]; handoff = /^handoff\b/.test(f[2].trim()); t.handoffOpen = handoff; t.fence = true;
    } else {
      if (/^##[ \t]/.test(l)) plan = !hasPlan || /^##[ \t]+Plan\b/i.test(l);
      if (l.lastIndexOf("<!--") > l.lastIndexOf("-->")) { comment = true; t.comment = true; }
      else if (/^\s*<!--[\s\S]*-->\s*$/.test(l)) t.comment = true;
    }
    t.plan = plan && !t.comment && !t.fence;
    return t;
  });
  return { lines, tags };
}

/** The open checklist items of the Plan: [{ i, lead, text }] (not ticked, not struck, not deferred). Pure. */
export function openItems(body) {
  const { lines, tags } = scan(body);
  const out = [];
  lines.forEach((l, i) => {
    if (!tags[i].plan) return;
    const m = ITEM.exec(l.replace(/\r$/, ""));
    if (m && m[2] === " " && !/^~~/.test(m[3].trim())) out.push({ i, lead: m[1], text: m[3].trim() });
  });
  return out;
}

const pick = (items, prefix, what) => {
  const p = String(prefix || "").trim();
  if (!p) return { error: `${what}: an empty prefix` };
  const hits = items.filter((x) => x.text.startsWith(p) || x.text.replace(NOW, "").startsWith(p));
  if (hits.length === 1) return { hit: hits[0] };
  const shown = (hits.length ? hits : items).map((x) => `    ${x.text || "(empty item)"}`);
  return { error: `${what} "${p}" matched ${hits.length} open Plan items; ${hits.length ? "the matches" : "the open items"}:`, candidates: shown };
};

/** Where an inserted Plan item goes: before the land: item, else after the last Plan item, else after the Plan
 *  section's last line, else the body end. Pure. */
function insertAt(lines, tags) {
  let last = -1, lastPlan = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!tags[i].plan) continue;
    if (lines[i].trim() && !/^##[ \t]/.test(lines[i])) lastPlan = i;
    else if (/^##[ \t]+Plan\b/i.test(lines[i]) && lastPlan < 0) lastPlan = i;
    const m = ITEM.exec(lines[i].replace(/\r$/, ""));
    if (!m) continue;
    if (LAND.test(m[3].trim())) return i;
    last = i;
  }
  return last >= 0 ? last + 1 : lastPlan >= 0 && lines.some((l) => /^##[ \t]+Plan\b/i.test(l)) ? lastPlan + 1 : lines.length;
}

/** Apply one op to a body: { body, change: {was, now} } or { error, candidates? }. Pure. */
export function applyOp(body, op, value, extra = {}) {
  const { lines, tags } = scan(body);
  const done = (i, line, insert = false) => {
    const was = insert ? null : lines[i].replace(/\r$/, "");
    // Keep the line endings: a replaced line keeps its own \r; an insert in a CRLF body ends in \r unless it becomes
    // the last line, when the old last line takes the \r instead (the body's final line has no line break).
    const crlf = lines.some((l) => /\r$/.test(l));
    if (!insert) lines[i] = line + (/\r$/.test(lines[i]) ? "\r" : "");
    else if (i < lines.length) lines.splice(i, 0, line + (crlf ? "\r" : ""));
    else { if (crlf && i > 0 && !/\r$/.test(lines[i - 1])) lines[i - 1] += "\r"; lines.push(line); }
    return { body: lines.join("\n"), change: { was, now: line } };
  };
  if (op === "set") {
    const m = /^([a-z][\w-]*):[ \t]*(.*)$/i.exec(String(value || "").trim());
    if (!m) return { error: `set: expected "<key>: <value>", got ${JSON.stringify(value)}` };
    const opens = tags.map((t, i) => (t.handoffOpen ? i : -1)).filter((i) => i >= 0);
    if (opens.length !== 1) return { error: opens.length ? `set: ${opens.length} \`\`\`handoff blocks (keep one)` : "set: the body has no ```handoff block (PR template §Hand-off)" };
    const fenceIdx = tags.map((t, i) => (t.handoff ? i : -1)).filter((i) => i >= 0);
    const hits = fenceIdx.filter((i) => new RegExp(`^${m[1]}:`, "i").test(lines[i]));
    if (hits.length > 1) return { error: `set: ${hits.length} \`${m[1]}:\` lines in the handoff block`, candidates: hits.map((i) => `    ${lines[i]}`) };
    const line = `${m[1]}: ${m[2]}`;
    if (hits.length === 1) return done(hits[0], line);
    const close = tags.findIndex((t) => t.handoffClose);
    return close < 0 ? { error: "set: the handoff block has no closing fence" } : done(close, line, true);
  }
  const items = openItems(body);
  if (op === "tick" || op === "drop") {
    const r = pick(items, value, op);
    if (r.error) return r;
    const { i, lead, text } = r.hit;
    if (op === "tick") return done(i, `${lead}[x] ${text}${extra.evidence ? ` — ${extra.evidence}` : ""}`);
    if (!String(extra.why || "").trim()) return { error: "drop: --why <reason> is required (skill steward §Push: strike it and say why, never delete)" };
    return done(i, `${lead}[ ] ~~${text}~~ — dropped: ${extra.why}`);
  }
  if (op === "now") {
    const text = String(value || "").trim().replace(NOW, "");
    if (!text) return { error: "now: an empty text" };
    const nows = items.filter((x) => NOW.test(x.text));
    if (nows.length > 1) return { error: `now: ${nows.length} open **now:** items (keep exactly one)`, candidates: nows.map((x) => `    ${x.text}`) };
    if (nows.length === 1) return done(nows[0].i, `${nows[0].lead}[ ] **now:** ${text}`);
    return done(insertAt(lines, tags), `- [ ] **now:** ${text}`, true);
  }
  if (op === "append") {
    const t = String(value || "").trim();
    if (!t) return { error: "append: an empty line" };
    return done(insertAt(lines, tags), /^[-*][ \t]+\[[ xX~]\]/.test(t) ? t : `- [ ] ${t}`, true);
  }
  return { error: `unknown op ${op}` };
}

const ORDER = [["--set", "set"], ["--tick", "tick"], ["--drop", "drop"], ["--now", "now"], ["--append", "append"]];

export function main(argv, { get = (kind, n) => api(`${kind}/${n}`),
  patch = (kind, n, body) => api(`${kind}/${n}`, { method: "PATCH", body: { body } }), log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const a = parseArgs(argv, { values: ["--pr", "--issue", ...ORDER.map(([f]) => f), "--evidence", "--why"], bools: ["--dry-run"] });
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  const v = a.values;
  const n = v["--pr"] ?? v["--issue"];
  if (("--pr" in v) === ("--issue" in v) || !/^\d{1,7}$/.test(n || "")) { log(USAGE); return 1; }
  const ops = ORDER.filter(([f]) => f in v);
  if (!ops.length) { log(`gh-body: no edit named\n${USAGE}`); return 1; }
  if ("--evidence" in v && !("--tick" in v)) { log("gh-body: --evidence goes with --tick"); return 1; }
  if ("--why" in v && !("--drop" in v)) { log("gh-body: --why goes with --drop"); return 1; }
  const kind = "--pr" in v ? "pulls" : "issues";
  const r = get(kind, n);
  if (r.error) { log(`gh-body: reading #${n} failed: ${r.error}`); return 3; }
  let body = String(r.json?.body ?? "");
  const changes = [];
  for (const [flag, op] of ops) {
    const res = applyOp(body, op, v[flag], { evidence: v["--evidence"], why: v["--why"] });
    if (res.error) { log(`gh-body refused (#${n}, nothing written): ${res.error}`); (res.candidates || []).forEach((c) => log(c)); return 1; }
    body = res.body; changes.push(res.change);
  }
  const why = bodyRefusal(body);
  if (why) { log(`gh-body ${why}`); return 1; }
  for (const c of changes) { if (c.was !== null) log(`- ${c.was}`); log(`+ ${c.now}`); }
  if (a.flags.has("--dry-run")) { log(`gh-body --dry-run: #${n} not written`); return 0; }
  const w = patch(kind, n, body);
  if (w.error) { log(`gh-body: PATCH #${n} failed: ${w.error}`); return 3; }
  log(`gh-body: #${n} body updated (${changes.length} line${changes.length > 1 ? "s" : ""})`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
