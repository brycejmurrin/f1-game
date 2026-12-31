#!/usr/bin/env node
// gh-body.mjs — edit PR or issue body lines in one call: tick, now, set, append, drop, replace, lease, head (#8053 R1).
// @doc Edits PR/issue body lines per op (Plan tick/now/append/drop/replace, Hand-off set/lease/head) in one PATCH.
// @section runner
// @skill steward
//
//   node tools/ci/gh-body.mjs --pr <n> --tick "<prefix>" [--evidence "<sha: verdict>"]
//   node tools/ci/gh-body.mjs --pr <n> --now "<text>"            the `**now:**` item's text (added before land: if none)
//   node tools/ci/gh-body.mjs --pr <n> --set "next: push the fix"   a ```handoff line
//   node tools/ci/gh-body.mjs --pr <n> --append "<item>"         a Plan item, inserted before the land: item
//   node tools/ci/gh-body.mjs --pr <n> --drop "<prefix>" --why "<reason>"   strike an item: `- [ ] ~~text~~ — dropped: why`
//   node tools/ci/gh-body.mjs --pr <n> --replace "<part of one line>" --with "<new line>"   any body line, whole
//   node tools/ci/gh-body.mjs --pr <n> --lease 4h [--owner <host:id>] --head   the Hand-off owner: until-time and head:
//   node tools/ci/gh-body.mjs --release --pr <n> [--why "<text>"]   hand your lease back: owner: released + releases PR comment
//   node tools/ci/gh-body.mjs --issue <n> --prepend "**remaining:** m3, m5"   a first line (a groom's; same key replaces)
//   node tools/ci/gh-body.mjs --close <n> [--reason completed|not_planned] [--comment-file <f>]   comment, then close
//   add --dry-run to print the diff and write nothing; --issue <n> edits an issue body instead.
//
// Replaces GET + python replace + PATCH. Checklist ops read the `## Plan` section (the whole body when there is none),
// skipping HTML comments and fences, so the template's commented examples never match. A prefix that matches 0 or
// more than 1 open item exits 1 with the candidates listed. --set, --tick, --append, --drop, --replace may repeat:
// every op applies in argv order to the fetched body and ONE PATCH carries them all; any refusal names its op and
// writes nothing. --evidence / --why / --with bind to the nearest earlier --tick / --drop / --replace that lacks one,
// else the next. An appended `[x] text` gains its `- `, and --tick repairs a `- [ ] [x] text` line. --lease is at most
// 4h and keeps the owner on the line. The PATCH sends only `body` (never labels) and refuses a body starting
// `decision:` (lib/write-guard.mjs, bash-guard.py parity), and a body under half the current one's length unless
// --allow-shrink (#9173 F1: a hand-rolled groom PATCH read `cur.body` off api()'s `{ json }` and wiped 7 issue bodies
// to one line; every body edit goes through this tool). An --append of an open `- [ ]` item while no `**now:**` item
// is open warns (#9173 F14: ready-gate's plan-open row then refuses ship-pr). A Cursor body whose
// `<!-- CURSOR_AGENT_PR_BODY_BEGIN/END -->` slice carries the live Plan: the Plan ops (--tick --now --append --drop
// --replace) edit only that slice, the one ready-gate's planBodySource reads (#8584 m3). Exit: 0 written / dry-run, 1 refused /
// usage, 3 API error. --close <n> (#13553 K8, replacing a raw `gh api -X PATCH … -f state=closed`) posts the
// --comment-file comment first (footer once, the gh-post refusals), then ONE PATCH of `state` and `state_reason`
// (default completed); a failed comment closes nothing, and an already-closed issue is left as it is.
import { gitTry } from "../lib/git-run.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { api, githubBody } from "./github-api.mjs";
import { FOOTER_HOSTS, bodyRefusal, footerFor, ownerKey, ownerWriteRefusal, parseArgs, sameOwner, sessionOwner, withFooter } from "./lib/write-guard.mjs";
import { spawnSync } from "node:child_process";
import { ADOPTION_MARKER_RE, FOREIGN_GREEN_REASON, foreignGreenCheck, handoffLease, HOST_OUT_ISSUE, hostOutEvent, leaseOwnerKey, leaseState, leaseWord, ownerEvents, ownerLiveness, ownerQuietMin, OWNER_LEASE_QUIET_MIN, ownPushOnly, PARK_LABELS, standDown } from "./lib/lease.mjs";
import { ADOPT_RE, getAll } from "./lib/gh-rows.mjs";
import { readIssueEvents } from "./lib/provenance.mjs";
import { PLAN_FENCE, planBodySource, planMask } from "./ready-gate.mjs";
import { formatUnknownArgument } from "./lib/arg-hint.mjs";

const USAGE = `EXAMPLES (ops repeat and apply in argv order; one PATCH, all or nothing):
  node tools/ci/gh-body.mjs --pr 7 --tick "unit tests" --evidence "1a2b3c4d: 12 pass"     tick with its evidence
  node tools/ci/gh-body.mjs --pr 7 --now "wire the HUD row"                               the step in progress
  node tools/ci/gh-body.mjs --pr 7 --append "[x] docs row — 1a2b3c4d"                     add a done item
  node tools/ci/gh-body.mjs --pr 7 --replace "wire the HUD" --with "- [ ] wire both HUD rows"   rewrite one line
  node tools/ci/gh-body.mjs --pr 7 --lease 4h --head                                      renew the lease, head: = HEAD
  node tools/ci/gh-body.mjs --pr 7 --set "next: flip ready"                               a Hand-off line
  node tools/ci/gh-body.mjs --issue 7 --prepend "**remaining:** m3, m5"                    a groom's first line
usage: node tools/ci/gh-body.mjs (--pr <n> | --issue <n>) [--tick <prefix> [--evidence <text>]] [--now <text>]
    [--set "<key>: <value>"] [--append <item>] [--drop <prefix> --why <reason>] [--replace <part> --with <line>]
    [--lease <30m|4h> [--owner <host:id>]] [--head] [--prepend <line>] [--allow-shrink] [--dry-run]
  Each op edits exactly one body line; 0 or 2+ matches refuse with the candidates and nothing is written.
  --prepend puts a line first; when the first line already starts with the same **key:** it is replaced instead.
  A result under 50% of the current body's length is refused unless --allow-shrink (never hand-PATCH a body).
READS (one GET per issue, nothing written):
  node tools/ci/gh-body.mjs --issues 7,8,9 [--fields title,labels,state]   one tab-separated row per issue
  node tools/ci/gh-body.mjs --issue 7 --section "Members"                  one heading's section (--pr or --issues too)
  node tools/ci/gh-body.mjs --pr 7 --print                                 print the current body (default print; --issue too)
  --fields: number,title,state,labels,assignees,author,comments,updated,created,closed,pr,milestone,url
ADOPT (a lapsed, released or ownerless lease, or a Codex owner's; refuses a live one):
  node tools/ci/gh-body.mjs --adopt --pr 7 [--owner <host:id>] [--lease 4h]   new owner: lease, then the adopts PR comment
    (the receipt POST is retried up to 3 tries; a head that moves right after it releases the PR back, #13401)
  node tools/ci/gh-body.mjs --adopt --pr 7 --owner-archived <session_id>   the lease owner's get_session reads
    archived: its lease (live or landing) is void (#13401 R6); hold, a park label or a green land car still refuse
    (a landing lease only on a red car: failed check, refused gate or conflict; the reason goes in the comment)
  node tools/ci/gh-body.mjs --adopt --foreign-green --pr 7   a LIVE codex:/cursor: lease on a green draft (Bryce's
    standing grant, #12325, D-080): the head's checks all green and ready-gate exit 0 on it; reason: on the comment
  node tools/ci/gh-body.mjs --adopt --pr 7 --head   re-pin YOUR adoption marker to a head you pushed (every new commit
    carries your Claude-Session trailer; #13797); a foreign commit refuses
  A doubled Cursor body (a stale copy above CURSOR_AGENT_PR_BODY_BEGIN) loses that copy in the --adopt PATCH when it
    repeats the wrapper's up to counters (digits, shas); copies that differ refuse (#13797)
  node tools/ci/gh-body.mjs --stand-down --pr 7   before the flip: exit 0 while the head is the adopted one or moved only
    by the adopter's own trailered commits, 1 if another writer pushed
CLOSE (an issue or PR; the comment first, then one PATCH of state + state_reason):
  node tools/ci/gh-body.mjs --close 7 [--reason completed|not_planned] [--comment-file <abs path>] [--dry-run]
RELEASE (your own lease, at a park with code left; refuses another owner's or a land PR's):
  node tools/ci/gh-body.mjs --release --pr 7 [--owner <host:id>] [--why <text>] [--dry-run]   owner: released, then the releases PR comment
  node tools/ci/gh-body.mjs --release --pr 7 --owner-archived <session_id>   the lease owner releases over a newer
    adopt whose session never wrote its lease and get_session reads archived (#13628); then --adopt at the new head
  An owner is written as cloud:session_<id>: a bare Claude id gains session_, a truncated one (claude:01…) is refused
  --adopt and --release take --footer <claude|cursor|codex|grok>: the host named in the comment footer (default claude, #10801)`;

const ITEM = /^([ \t]*[-*][ \t]+)\[([ xX~])\][ \t]*(.*)$/;
const NOW = /^(\*\*)?now:(\*\*)?\s*/i;
const LAND = /^(\*\*)?(land:|READY to\b)/i;
const BOX = /^\[[ xX~]\]\s/;                    // a checkbox typed without its "- "
const DUP = /^(\[[ xX~]\][ \t]+)+/;             // the `- [ ] [x] text` damage an older --append left
/** Most hours a lease may run ahead (skill steward §Lane 3). */
export const LEASE_MAX_H = 4;
/** The smallest share of the current body a write may leave without --allow-shrink (#9173 F1). */
export const SHRINK_MIN = 0.5;
/** A first line's key: `**remaining:**`, `remaining:`, `**Status:**` (--prepend replaces a line with the same key). */
const LEAD_KEY = /^(\*\*)?([A-Za-z][\w -]{0,30}?):(\*\*)?/;

/** The refusal for a write that leaves under SHRINK_MIN of the current body, else null. Pure. */
export function shrinkRefusal(cur, next, min = SHRINK_MIN) {
  const a = String(cur ?? "").length, b = String(next ?? "").length;
  if (!a || b >= a * min) return null;
  return `refused: the new body is ${b} chars, under ${Math.round(min * 100)}% of the current ${a} (#9173 F1: a groom wiped 7 bodies this way); pass --allow-shrink if the cut is meant`;
}

/** The warning for an appended open item while no **now:** item is open (#9173 F14), else null. Pure. */
export function appendWarning(body, ops) {
  const opened = (ops || []).filter((o) => o.op === "append").map((o) => String(o.value || "").trim())
    .filter((t) => t && !/^([-*][ \t]+)?\[[xX~]\]/.test(t) && !LAND.test(t.replace(/^([-*][ \t]+)?\[ \][ \t]*/, "")));
  if (!opened.length || openItems(planText(body)).some((x) => NOW.test(x.text))) return null;
  return `warning: appended ${opened.length} open item(s) while no **now:** item is open (${opened.map((t) => JSON.stringify(t.slice(0, 50))).join(", ")}); ready-gate's plan-open row refuses ship-pr until each is ticked (--tick "<prefix>" --evidence "<sha: verdict>") or appended as "[x] …"`;
}

const FENCE = PLAN_FENCE;   // one fence rule with ready-gate planMask (#10509)

/** Body lines tagged: comment / fence (any fence, its marker lines included), handoff (a line inside a ```handoff
 *  fence), handoffOpen / handoffClose (its marker lines), plan (in ## Plan, outside comments and fences). A fence
 *  closes only on the same character at least as long (CommonMark); a comment runs from `<!--` to `-->`. Pure. */
export function scan(body) {
  const lines = String(body ?? "").split("\n");
  // The Plan section rule is ready-gate's planMask (every `## Plan` section, fences out), so the ops see exactly the
  // items the gate counts (#10509 H1-4); no Plan heading = the whole body. Comments are dropped below as before.
  let comment = false, fence = null, handoff = false;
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
      if (l.lastIndexOf("<!--") > l.lastIndexOf("-->")) { comment = true; t.comment = true; }
      else if (/^\s*<!--[\s\S]*-->\s*$/.test(l)) t.comment = true;
    }
    return t;
  });
  // Mask the comment-blanked lines: ready-gate strips comments before it reads the Plan.
  const mask = planMask(lines.map((l, i) => (tags[i].comment ? "" : l)));
  tags.forEach((t, i) => { t.plan = (mask ? mask[i] : true) && !t.comment && !t.fence; });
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
  const hits = items.filter((x) => [x.text, x.text.replace(DUP, "")].some((t) => t.startsWith(p) || t.replace(NOW, "").startsWith(p)));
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

const WRAP = /(<!--\s*CURSOR_AGENT_PR_BODY_BEGIN\s*-->)([\s\S]*?)<!--\s*CURSOR_AGENT_PR_BODY_END\s*-->/i;
/** The ops that read or write the Plan, scoped to planSlice (#8584 m3). */
export const PLAN_OPS = ["tick", "drop", "now", "append", "replace"];

/** Where the Plan ready-gate reads lives: { start, end } offsets of the wrapped Cursor slice when ready-gate's
 *  planBodySource picks it (the slice has a `## Plan` with checklist items), else null (the whole body). Pure. */
export function planSlice(body) {
  const raw = String(body ?? "");
  const m = WRAP.exec(raw);
  if (!m || planBodySource(raw) !== m[2]) return null;
  const start = m.index + m[1].length;
  return { start, end: start + m[2].length };
}

/** The Plan text the ops see: the wrapped slice when planSlice finds one, else the body. Pure. */
export function planText(body) {
  const s = planSlice(body);
  return s ? String(body).slice(s.start, s.end) : String(body ?? "");
}

/** #13797 part 1: a line with its counters masked (digits and hex runs: dates, until-times, shas, PR and run numbers),
 *  trailing blanks cut, so a stale copy and the live one compare equal when only counters moved. */
const counterless = (l) => l.replace(/\r$/, "").trim().replace(/\b[a-f0-9]*\d[a-f0-9]*\b/gi, "#").replace(/\d+/g, "#");
const handoffCount = (b) => (String(b ?? "").match(/^```handoff[ \t]*\r?$/gm) || []).length;

/** A Cursor body that holds the whole body twice (#13763, #13739): a stale copy above
 *  `<!-- CURSOR_AGENT_PR_BODY_BEGIN -->` and the live one inside the wrapper, so two ```handoff blocks and two `owner:`
 *  lines. → { body, dropped: false } when there is no such copy (no wrapper, or nothing above it carrying a ```handoff
 *  block), { body: <from the wrapper on>, dropped: true } when the text above repeats the wrapper's slice line for line
 *  with only counters changed (blank lines ignored), else { error } naming the first line that differs. Pure. */
export function dedupeCursor(body) {
  const raw = String(body ?? "");
  const m = WRAP.exec(raw);
  const outer = m ? raw.slice(0, m.index) : "";
  if (!m || !handoffCount(outer)) return { body: raw, dropped: false };
  const rows = (t) => t.split("\n").map(counterless).filter(Boolean);
  const a = rows(outer), b = rows(m[2]);
  const at = a.findIndex((l, i) => l !== b[i]);
  if (at < 0 && a.length === b.length) return { body: raw.slice(m.index), dropped: true };
  const i = at < 0 ? Math.min(a.length, b.length) : at;
  return { error: `the copy above CURSOR_AGENT_PR_BODY_BEGIN differs from the wrapper's beyond counters at line ${i + 1} ` +
    `(above: ${JSON.stringify(a[i] ?? "<end>")}, wrapper: ${JSON.stringify(b[i] ?? "<end>")}); keep one by hand only on an orchestrator ruling` };
}

/** Apply one op to a body: { body, change: {was, now} } or { error, candidates? }. Plan ops on a wrapped Cursor body
 *  edit only the slice ready-gate reads (planSlice), the stale outer copy untouched. Pure. */
export function applyOp(body, op, value, extra = {}) {
  const slice = PLAN_OPS.includes(op) ? planSlice(body) : null;
  if (slice) {
    const res = applyOp(String(body).slice(slice.start, slice.end), op, value, extra);
    return res.error ? res : { ...res, body: String(body).slice(0, slice.start) + res.body + String(body).slice(slice.end) };
  }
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
    const field = m[1].toLowerCase() === "owner"
      ? m[2].replace(/^(?:(?:landing|released)[ \t]+)?(\S+)/i, (value, owner) => value.slice(0, -owner.length) + ownerKey(owner))
      : m[2];
    const ownerTok = m[1].toLowerCase() === "owner" ? /^(?:(?:landing|released)[ \t]+)?(\S+)/i.exec(field)?.[1] : null;
    const badOwner = ownerTok ? ownerWriteRefusal(ownerTok) : null;
    if (badOwner) return { error: `set: ${badOwner}` };
    const line = `${m[1]}: ${field}`;
    if (hits.length === 1) return done(hits[0], line);
    const close = tags.findIndex((t) => t.handoffClose);
    return close < 0 ? { error: "set: the handoff block has no closing fence" } : done(close, line, true);
  }
  const items = openItems(body);
  if (op === "tick" || op === "drop") {
    const r = pick(items, value, op);
    if (r.error) return r;
    const { i, lead } = r.hit;
    const text = r.hit.text.replace(DUP, "");   // `- [ ] [x] text` reads as OPEN at the gate: one box per line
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
    return done(insertAt(lines, tags), /^[-*][ \t]+\[[ xX~]\]/.test(t) ? t : BOX.test(t) ? `- ${t}` : `- [ ] ${t}`, true);
  }
  if (op === "replace") {
    const p = String(value || "").trim(), w = String(extra.with ?? "").trim();
    if (!p) return { error: "replace: an empty match text" };
    if (!w) return { error: "replace: --with <new line> is required (to remove an item use --drop, never delete)" };
    const live = lines.map((l, i) => ({ i, l: l.replace(/\r$/, "") }))
      .filter(({ i, l }) => l.trim() && !tags[i].comment && !(tags[i].fence && !tags[i].handoff));
    const sub = live.filter(({ l }) => l.includes(p));
    const pre = sub.filter(({ l }) => {
      const m = ITEM.exec(l);
      return l.trim().startsWith(p) || (m && [m[3], m[3].replace(DUP, "")].some((x) => x.startsWith(p) || x.replace(NOW, "").startsWith(p)));
    });
    const hits = sub.length > 1 && pre.length === 1 ? pre : sub;   // one line STARTING with it beats lines that merely contain it
    if (hits.length !== 1) return { error: `replace "${p}" matched ${hits.length} body lines${hits.length ? "; the matches:" : ""}`, candidates: hits.map(({ l }) => `    ${l}`) };
    return done(hits[0].i, BOX.test(w) ? `- ${w}` : w);
  }
  if (op === "lease") {
    const d = /^(\d+(?:\.\d+)?)\s*(h|m)$/i.exec(String(value || "").trim());
    const mins = d ? Number(d[1]) * (d[2].toLowerCase() === "h" ? 60 : 1) : 0;
    if (!(mins > 0)) return { error: `lease: expected a duration like 4h or 90m, got ${JSON.stringify(value)}` };
    if (mins > LEASE_MAX_H * 60) return { error: `lease: ${value} is over the ${LEASE_MAX_H}h cap (skill steward §Lane 3)` };
    if (!Number.isFinite(extra.now)) return { error: "lease: no clock given" };
    const cur = lines.filter((l, i) => tags[i].handoff && /^owner:/i.test(l))
      .map((l) => l.replace(/\r$/, "").replace(/^owner:[ \t]*/i, "").replace(/\s+until\s+\S+(\s.*)?$/, "").trim());
    if (cur.length > 1) return { error: `lease: ${cur.length} \`owner:\` lines in the handoff block` };
    const held = cur[0] && !/^(-|none\b|released\b|<)/i.test(cur[0]) ? cur[0] : "";
    // #13628: normalize on write (a bare Claude id gains session_), then refuse a Claude owner that still names none.
    const owner = ownerKey(String(extra.owner || "").trim() || held);
    if (!owner) return { error: "lease: the Hand-off block has no owner to keep; add --owner <host:id>" };
    if (/\suntil\s/.test(` ${owner} `) || !/\S:\S/.test(owner)) return { error: `lease: expected an owner like cloud:session_…, got ${JSON.stringify(owner)}` };
    const bad = ownerWriteRefusal(owner);
    if (bad) return { error: `lease: ${bad}` };
    return applyOp(body, "set", `owner: ${owner} until ${new Date(extra.now + mins * 60000).toISOString().slice(0, 16)}Z`);
  }
  if (op === "prepend") {
    const t = String(value || "").trim();
    if (!t) return { error: "prepend: an empty line" };
    if (/\n/.test(t)) return { error: "prepend: one line only" };
    const k = LEAD_KEY.exec(t);
    const first = lines.findIndex((l) => l.trim());
    if (k && first >= 0 && !tags[first].comment && !tags[first].fence) {
      const f = LEAD_KEY.exec(lines[first].replace(/\r$/, "").trim());
      if (f && f[2].toLowerCase() === k[2].toLowerCase()) return done(first, t);
    }
    return done(0, t, true);
  }
  if (op === "head") {
    const sha = String(extra.sha || "").trim();
    return /^[0-9a-f]{8,40}$/i.test(sha) ? applyOp(body, "set", `head: ${sha.slice(0, 8)}`) : { error: `head: git rev-parse HEAD gave ${JSON.stringify(sha)}` };
  }
  return { error: `unknown op ${op}` };
}

/** What --fields may name, each read off the one issue GET (#9591 m2); labels and assignees join with ",". */
export const READ_FIELDS = {
  number: (j) => j.number, title: (j) => j.title, state: (j) => j.state_reason && j.state === "closed" ? `closed:${j.state_reason}` : j.state,
  labels: (j) => (j.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean).join(","),
  assignees: (j) => (j.assignees || []).map((u) => u?.login).filter(Boolean).join(","), author: (j) => j.user?.login,
  comments: (j) => j.comments, updated: (j) => j.updated_at, created: (j) => j.created_at, closed: (j) => j.closed_at,
  pr: (j) => (j.pull_request ? "pr" : "issue"), milestone: (j) => j.milestone?.title, url: (j) => j.html_url,
};
export const READ_DEFAULT = ["title", "labels", "state"];

/** One tab-separated row for an issue: `#<n>\t<field>…`; an empty field reads "-", tabs and newlines become spaces. Pure. */
export function issueRow(n, json, fields = READ_DEFAULT) {
  const cell = (v) => (v === undefined || v === null || v === "" ? "-" : String(v).replace(/[\t\r\n]+/g, " "));
  return [`#${n}`, ...fields.map((f) => cell(READ_FIELDS[f](json || {})))].join("\t");
}

/** The section under one markdown heading: { text } from the heading line to the line before the next heading of the
 *  same or a higher level (fenced lines never count as headings), trailing blank lines dropped; or { error,
 *  candidates }. The heading matches case-insensitively, `#`s and `**` ignored: an exact text first, else the one
 *  heading that starts with it. Pure. */
export function sectionCut(body, heading) {
  const want = String(heading || "").trim().replace(/^#+\s*/, "").toLowerCase();
  if (!want) return { error: "section: an empty heading" };
  const { lines, tags } = scan(body);
  const heads = [];
  lines.forEach((raw, i) => {
    const m = !tags[i].fence && !tags[i].comment && /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(raw.replace(/\r$/, ""));
    if (m) heads.push({ i, level: m[1].length, text: m[2].replace(/\*\*/g, "").trim() });
  });
  const exact = heads.filter((h) => h.text.toLowerCase() === want);
  const hits = exact.length ? exact : heads.filter((h) => h.text.toLowerCase().startsWith(want));
  if (hits.length !== 1) {
    return { error: `section "${heading}" matched ${hits.length} headings; ${hits.length ? "the matches" : "the headings"}:`,
      candidates: (hits.length ? hits : heads).map((h) => `    ${"#".repeat(h.level)} ${h.text}`) };
  }
  const h = hits[0], next = heads.find((x) => x.i > h.i && x.level <= h.level);
  const out = lines.slice(h.i, next ? next.i : lines.length).map((l) => l.replace(/\r$/, ""));
  while (out.length > 1 && !out.at(-1).trim()) out.pop();
  return { text: out.join("\n") };
}

/** The read-only route (#9591 m2): `--issues a,b,c [--fields …]` prints one row per issue, `--issue|--pr <n> --section
 *  "<heading>"` prints that section (with --issues, each issue's under a `== #<n>` line). One GET per issue, no write.
 *  Exit: 0 read, 1 usage / no such section, 3 API error. */
export function readMain(v, ops, { get, log }) {
  if (ops.length) return log(`gh-body: --issues / --section are read-only; drop the edit ops (${ops.map((o) => o.flag).join(" ")})`), 1;
  if ("--issues" in v && ("--pr" in v || "--issue" in v)) return log("gh-body: --issues takes the list; drop --pr / --issue"), 1;
  if ("--fields" in v && "--section" in v) return log("gh-body: --fields goes with the row read, --section with the section read; pick one"), 1;
  if ("--fields" in v && !("--issues" in v)) return log("gh-body: --fields goes with --issues a,b,c"), 1;
  const list = "--issues" in v ? String(v["--issues"]).split(",").map((s) => s.trim().replace(/^#/, "")).filter(Boolean) : [v["--pr"] ?? v["--issue"]];
  if (!list.length || list.some((x) => !/^\d{1,7}$/.test(x || ""))) return log(`gh-body: expected issue numbers, got ${JSON.stringify(v["--issues"] ?? v["--pr"] ?? v["--issue"])}`), 1;
  const fields = "--fields" in v ? String(v["--fields"]).split(",").map((s) => s.trim()).filter(Boolean) : READ_DEFAULT;
  const bad = fields.filter((f) => !(f in READ_FIELDS));
  if (!fields.length || bad.length) return log(`gh-body: unknown field(s) ${bad.join(",") || "(none named)"}; --fields takes ${Object.keys(READ_FIELDS).join(",")}`), 1;
  const kind = "--pr" in v ? "pulls" : "issues";
  let rc = 0;
  for (const n of list) {
    const r = get(kind, n);
    if (r.error) { log(`#${n}\terror: ${r.error}`); rc = 3; continue; }
    if (!("--section" in v)) { log(issueRow(n, r.json, fields)); continue; }
    const cur = githubBody(r.json);
    if (cur === undefined) { log(`#${n}\terror: missing or malformed body`); rc = 3; continue; }
    const s = sectionCut(cur, v["--section"]);
    if (list.length > 1) log(`== #${n}`);
    if (s.error) { log(`gh-body: #${n} ${s.error}`); (s.candidates || []).forEach((c) => log(c)); rc ||= 1; continue; }
    log(s.text);
  }
  return rc;
}

/** Lease states an adopt may take over: a lapsed or handed-back lease, or no owner (skill steward references/lease.md). */
export const ADOPTABLE = ["lapsed", "released", "none"];
/** A Codex owner's lease may also be taken while live or open: subject to the scoped takeover authority in vendors.md §Codex. */
export const ADOPTABLE_CODEX = ["live", "open"];
/** Minutes without a commit or any comment after which an owner line with no until-time (the unfilled template too) is
 *  gone. A `cloud:` owner is asked with get_session instead (lease.md §When to adopt). */
export const OPEN_QUIET_MIN = 120;
const openQuietMin = (headAt, comments, now) => {
  const head = Date.parse(headAt || "");
  if (!Number.isFinite(head)) return null;
  const times = comments.map((c) => Date.parse(c?.created_at || "")).filter(Number.isFinite);
  return Math.floor((now - Math.max(head, ...times)) / 60e3);
};

/** Whether `self` may adopt PR `number`: { ok, state, owner, until, mine?, quiet? } or { error }. `headAt` is the head
 *  commit's ISO time: a live non-`cloud:` lease whose owner is quiet OWNER_LEASE_QUIET_MIN min (ownerLiveness, #11975)
 *  is adoptable, `quiet` naming why; so is a non-`cloud:` owner line with no until-time after OPEN_QUIET_MIN min with
 *  no commit or comment. `ownerArchived` (#13401 R6) is the `cloud:` session the adopter's get_session read
 *  archived or ended: when it is the lease's own owner, the lease is void whatever its state or until-time (nothing
 *  can resume an archived session), `void` naming why; a park label or a green `land` car still refuses later in
 *  adoptMain. `hostOut` (#14319) is Bryce's `host-out:<host>` event (hostOutEvent): a live or open lease of that host
 *  is adoptable, `hostOut` in the result naming why. Pure. */
export function adoptCheck({ body, labels = [], comments = [], number, self, headAt = null, ownerArchived = null, hostOut = null }, now = Date.now()) {
  const { owner, until } = handoffLease(body);
  const state = leaseState({ owner, until, labels, comments, number }, now);
  const key = leaseOwnerKey(owner);
  const base = { state, owner, until };
  if (owner !== "-" && sameOwner(key, self)) return { ...base, ok: true, mine: true };
  // #14319: before the Codex rule, so a Codex adopt under the switch carries Bryce's authority too.
  if (hostOut && ["live", "open"].includes(state)) {
    const out = ownerLiveness({ owner, until, headAt, comments, hostOut }, now);
    if (out.verdict === "gone" && out.why.startsWith("host-out:")) return { ...base, ok: true, hostOut: out.why };
  }
  if (ADOPTABLE.includes(state) || (/^codex:/i.test(key) && ADOPTABLE_CODEX.includes(state))) return { ...base, ok: true };
  const gone = ownerArchived ? leaseOwnerKey(ownerArchived) : null;
  if (gone && /^cloud:/i.test(key) && sameOwner(gone, key)) return { ...base, ok: true, void: `owner ${key} archived (get_session, read by the adopter)` };
  // lease.md non-cloud quiet rule: the one liveness test decides a live Cursor or Grok lease (#11975).
  const live = state === "live" ? ownerLiveness({ owner, until, headAt, comments }, now) : null;
  if (live?.verdict === "gone") return { ...base, ok: true, quiet: live.why };
  const openQuiet = state === "open" && !/^cloud:/i.test(key) && !labels.some((l) => PARK_LABELS.includes(l)) ? openQuietMin(headAt, comments, now) : null;
  if (openQuiet !== null && openQuiet >= OPEN_QUIET_MIN) return { ...base, ok: true, quiet: `no until-time and no commit or comment for ${openQuiet} min` };
  const quiet = live && live.host !== "cloud" ? ownerQuietMin({ owner, headAt, comments }, now) : undefined;
  const why = state === "parked" ? "a park label (needs-decision / blocked) still stands"
    : state === "landing" ? "it carries `land`: re-own only on a red check, a refused gate, a conflict or a red train car (steward §After land)"
    : state === "open" ? `no until-time: a commit or comment under 2 h old means the owner is alive (lease.md)${openQuiet === null ? "" : `, and the newest is ${openQuiet} min old`}`
    : quiet === null ? `the lease runs until ${until} and no head time or owner comment measures its quiet (non-cloud)`
    : quiet !== undefined ? `the lease runs until ${until} and the owner is quiet ${quiet} min, under ${OWNER_LEASE_QUIET_MIN} (non-cloud)`
    : `the lease runs until ${until}`;
  // #13401 R6: a cloud owner's lease dies with its session; `hint` names the one call that proves it instead of a wait
  // (not on a `land` car: a green one stays the sentinel's whoever held it).
  const voidHint = /^cloud:/i.test(key) && state !== "parked" && !labels.includes("land")
    ? `gh-body: next: if get_session reads ${key.slice(6)} archived, its lease is void: node tools/ci/gh-body.mjs --adopt --pr ${number} --lease 4h --owner-archived ${key.slice(6)}` : "";
  return { ...base, ...(voidHint ? { hint: voidHint } : {}), error: `refused: PR #${number} lease is ${state} (owner: ${owner}${until ? ` until ${until}` : ""}); ${why}. Nothing written.` };
}

/** Check-run conclusions that make a car red (`cancelled` is not a verdict, AGENTS.md rule 8). */
const RED_CONCLUSIONS = ["failure", "timed_out", "startup_failure"];
/** The CI bot that posts merge-train comments (merge-train.mjs postExclusions / postContextual). */
const CI_BOT = /^apex26-ci-[\w-]*\[bot\]$/;
const LEFT_OUT = /^merge-train: #(\d+) left out of train #\d+ — /;
const HEAD_MARK = /<!-- (?:contextual|excluded)-head ([a-f0-9]{7,40}) -->/;
/** The newest CI-bot `merge-train: #<n> left out of train #<t> — …` comment that names the PR's CURRENT head: its
 *  `contextual-head` / `excluded-head` marker equals `sha`, or, with no marker, it is newer than the head commit
 *  (`headAt`). Another author, another PR or an older head never counts. → its first line, or null. Pure. */
export function trainLeftOut({ comments = [], number, sha = "", headAt } = {}) {
  const at = Date.parse(headAt || "");
  const hits = (Array.isArray(comments) ? comments : []).filter((c) => {
    if (c?.user?.type !== "Bot" || !CI_BOT.test(c?.user?.login || "")) return false;
    const m = LEFT_OUT.exec(String(c.body || ""));
    if (!m || (number != null && m[1] !== String(number))) return false;
    const mark = HEAD_MARK.exec(c.body);
    if (mark) return !!sha && (sha.startsWith(mark[1]) || mark[1].startsWith(sha)) && Math.min(sha.length, mark[1].length) >= 7;
    return Number.isFinite(at) && Date.parse(c.created_at || "") > at;
  }).sort((a, b) => (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0));
  return hits.length ? String(hits[0].body).split(/\r?\n/, 1)[0] : null;
}
/* PROBE-PINNED CARS (orchestrator R11, train #12797, #12672): a red train's per-car close comment reads "merge-train:
 * train #T (N cars) closed red — …  This PR rode it at `<head8>`. … a car red alone is left out until its head
 * changes" but names no culprit; merge-train.mjs readProbes pins one by its SUSPECT PROBE, a base-run.yml run titled
 * `base-run <base> train #T car #N` (probeTitle). So a car is red here when a CI-bot close comment rode its CURRENT
 * head (the rode-at sha, or, with none, newer than the head commit) and either the train was that car alone or its
 * probe run concluded red (failure / timed_out). A green probe, a pending one, an older head or another author never
 * counts. The failed-spec match readProbes adds needs job logs; a red probe with none still blocks that car's ride. */
const CLOSED_RED = /^merge-train: train #(\d+) \((\d+) cars?\) closed red — /;
const RODE_AT = /This PR rode it at `([a-f0-9]{7,40})`/;
const headMatch = (sha, mark) => !!sha && (sha.startsWith(mark) || mark.startsWith(sha)) && Math.min(sha.length, mark.length) >= 7;
/** CI-bot close comments of red trains this PR rode at its CURRENT head, newest first → [{ train, cars, line }]. Pure. */
export function closedRedAtHead({ comments = [], sha = "", headAt } = {}) {
  const at = Date.parse(headAt || "");
  return (Array.isArray(comments) ? comments : []).flatMap((c) => {
    if (c?.user?.type !== "Bot" || !CI_BOT.test(c?.user?.login || "")) return [];
    const body = String(c.body || ""), m = CLOSED_RED.exec(body);
    if (!m) return [];
    const rode = RODE_AT.exec(body);
    const ok = rode ? headMatch(sha, rode[1]) : Number.isFinite(at) && Date.parse(c.created_at || "") > at;
    return ok ? [{ train: Number(m[1]), cars: Number(m[2]), at: Date.parse(c.created_at || "") || 0, line: body.split(/\r?\n/, 1)[0] }] : [];
  }).sort((a, b) => b.at - a.at);
}
/** Why a car the merge train pinned red alone at its current head is red (closedRedAtHead + its probe run among
 *  `runs`, base-run.yml workflow runs); null when none. Pure. */
export function trainProbeRed({ comments = [], number, sha = "", headAt, runs = [] } = {}) {
  for (const t of closedRedAtHead({ comments, sha, headAt })) {
    if (t.cars === 1) return `${t.line.replace(/ — .*$/, "")} with this car alone at ${String(sha).slice(0, 7)} (a car alone in a red train waits for a new head)`;
    const title = new RegExp(`^base-run [0-9a-f]{40} train #${t.train} car #${Number(number)}$`);
    const run = (Array.isArray(runs) ? runs : []).filter((r) => title.test(String(r?.display_title || "")))
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (run?.status === "completed" && RED_CONCLUSIONS.includes(run.conclusion)) {
      return `merge-train: train #${t.train} closed red and its suspect probe pinned #${number} red alone at ${String(sha).slice(0, 7)} (run ${run.id} ${run.conclusion}), left out until its head changes`;
    }
  }
  return null;
}
/** Why a `landing` PR is a red car steward §After land lets a new owner re-own before the lease's until-time: a
 *  conflict, a failed check on the head, a refused (failure / error) newest `gate` status, or a red train car (a CI-bot
 *  left-out comment at the current head, trainLeftOut, or a probe-pinned car, trainProbeRed); null when green. Pure. */
export function redLandingReason({ pr = {}, checkRuns = [], statuses = [], comments = [], headAt, probeRuns = [] } = {}) {
  if (pr.mergeable_state === "dirty" || pr.mergeable === false) return "conflict (mergeable_state dirty)";
  const failed = (Array.isArray(checkRuns) ? checkRuns : []).filter((c) => RED_CONCLUSIONS.includes(c?.conclusion));
  if (failed.length) return `failed check ${failed.map((c) => `${c.name} (${c.conclusion})`).join(", ")}`;
  const gate = (Array.isArray(statuses) ? statuses : []).filter((s) => s?.context === "gate")
    .sort((a, b) => (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0))[0];
  if (gate && ["failure", "error"].includes(gate.state)) return `refused gate (${gate.state}${gate.description ? `: ${gate.description}` : ""})`;
  const left = trainLeftOut({ comments, number: pr.number, sha: pr.head?.sha, headAt })
    || trainProbeRed({ comments, number: pr.number, sha: pr.head?.sha, headAt, runs: probeRuns });
  return left ? `red train car: ${left}` : null;
}

// Saved with the lease PATCH, so a later invocation can distinguish a partial
// adoption from an ordinary lease or a newer owner. The comment completes it.
// A red-car re-own (#10559) carries its reason, URI-encoded, so a retried receipt still records it.
const ADOPTION = ADOPTION_MARKER_RE;
/** #13338: GitHub may store a body in a different form from the string sent (line endings, trailing blanks, Unicode
 *  form), so a readback is compared against what the PATCH response says was stored, falling back to the prepared
 *  string when the response carried no body (a lost response) or one whose Hand-off lease is not the prepared one.
 *  The PATCH response is this write's own result, so trusting it admits no other writer. Whitespace-only differences
 *  never move an owner line, so the canonical compare cannot hide another writer's ownership edit; any other
 *  difference still reads as moved. */
const canonBody = (b) => String(b).normalize("NFC").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
export const sameBody = (a, b) => typeof a === "string" && typeof b === "string" && (a === b || canonBody(a) === canonBody(b));
export function storedBody(w, prepared) {
  const s = w?.error ? undefined : githubBody(w?.json);
  if (typeof s !== "string") return prepared;
  const lease = (b) => JSON.stringify(handoffLease(b));
  const marker = (b) => ADOPTION.exec(b)?.[0] ?? null;
  return lease(s) === lease(prepared) && marker(s) === marker(prepared) ? s : prepared;
}
/** A readback that does not match is read once more after a pause: a read straight after a PATCH can be stale. */
const readBack = (get, kind, n, want, pause) => {
  let saved = get(kind, n);
  if (!saved.error && sameBody(githubBody(saved.json), want)) return saved;
  pause();
  saved = get(kind, n);
  return saved;
};
const PAUSE_MS = 2000;
/** Tries of the adopt receipt POST before the lease is rolled back (#13401 C4). */
export const POST_TRIES = 3;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const adoptionState = (body, comments, n) => createHash("sha256")
  .update(JSON.stringify([handoffLease(body), ownerEvents(comments, n)])).digest("hex");
const prLabels = (pr) => (pr.labels || []).map((label) => label?.name || label);
// `land` blocks an adoption unless the car is red: then the re-owner takes it with the label still on (#10559).
const adoptionBlockingLabel = (labels, red = false) => ["hold", ...(red ? [] : ["land"]), ...PARK_LABELS].find((label) => labels.includes(label)) || null;
const adoptionBlocked = (labels, red = false) => !!adoptionBlockingLabel(labels, red);
/** #12853 m2: the next step a refusal names for each blocking label. */
const ADOPT_LABEL_NEXT = {
  hold: "Bryce's veto; only his own click lifts it (AGENTS.md §Coordination): stand down and report",
  land: "a green `land` car is the sentinel's, re-owned only on a red check, a refused gate, a conflict or a red train car (steward §After land): report, write nothing",
  "needs-decision": "the PR is parked on a decision: wait for its answer (the label's removal), or ask the orchestrator (steward §Lane 6)",
  blocked: "the PR is parked on another PR: wait for that merge (the label's removal); a parked PR is never re-owned (lease.md §Park)",
  park: "the PR is parked: wait for the label's removal (lease.md §Park)",
};
const redReasonOf = (marker) => { try { return marker?.[4] ? decodeURIComponent(marker[4]) : null; } catch { return null; } };

const RELEASE_OWNER_RE = /^releases PR #(\d+) — (\S+)/;
/** An `--owner-archived` id after ownerKey: a Claude cloud session under any host spelling, or none (#13628: a bare
 *  `01…` id normalizes into this shape first). */
const ARCHIVED_ID = /^(?:(?:cloud|claude|claude-code|claude-cloud):)?session_\w+$/i;

/** The body of the newest `adopts PR #<n>` comment, else "". */
function newestAdoptBody(comments, number) {
  const rows = (comments || []).filter((c) => Number(ADOPT_RE.exec(String(c?.body || "").split(/\r?\n/, 1)[0])?.[1]) === Number(number));
  return String(rows.sort((a, b) => Date.parse(a?.created_at || 0) - Date.parse(b?.created_at || 0)).at(-1)?.body || "");
}

/** The owner named on the newest `releases PR #<n> — <owner>` comment, else null. */
function newestReleaseOwner(comments, number) {
  let owner = null, at = -Infinity;
  for (const c of comments || []) {
    const line = String(c?.body || "").split(/\r?\n/, 1)[0];
    const m = RELEASE_OWNER_RE.exec(line);
    if (!m || Number(m[1]) !== Number(number)) continue;
    const t = Date.parse(c?.created_at || 0);
    if (t >= at) { at = t; owner = ownerKey(m[2]); }
  }
  return owner;
}

/** True when the newest owner act is another session's adopt, or a release not by `owner`. */
function latestOwnerConflict(comments, number, owner) {
  const latest = ownerEvents(comments, number).at(-1);
  if (!latest) return false;
  if (latest.kind === "adopt") return !sameOwner(leaseOwnerKey(latest.session), owner);
  if (latest.kind === "release") {
    const rel = newestReleaseOwner(comments, number);
    return !(rel && sameOwner(rel, owner));
  }
  return false;
}

/** Same owner released after adopting: the saved marker may remain, but the lease cycle ended (#12720). */
function ownReleaseEndedAdoption(comments, number, owner) {
  const latest = ownerEvents(comments, number).at(-1);
  if (latest?.kind !== "release") return false;
  const rel = newestReleaseOwner(comments, number);
  return !!(rel && sameOwner(rel, owner));
}

/** The --foreign-green gate (#12638): the PR is a draft, every check run on its head is completed green, ready-gate
 *  exits 0, and the head did not move while ready-gate ran. → { ok } or { error, rc }. */
function foreignGreenGate({ n, pr, owner, state, labels, checks, readyGate, get }) {
  const sha = pr.head?.sha;
  if (!/^[a-f0-9]{7,40}$/.test(sha || "")) return { error: "--foreign-green refused: no head sha. Nothing written.", rc: 1 };
  // Cheap refusals first: host, labels, draft; then the head's check runs; ready-gate last.
  const pre = foreignGreenCheck({ owner, state, labels, draft: pr.draft, checkRuns: [{ status: "completed", conclusion: "success" }], readyGateExit: 0 });
  if (pre.error) return { error: pre.error, rc: 1 };
  const runs = checks(sha);
  if (runs.error) return { error: `reading head checks failed: ${runs.error}; nothing written`, rc: 3 };
  const mid = foreignGreenCheck({ owner, state, labels, draft: pr.draft, checkRuns: runs.json, readyGateExit: 0 });
  if (mid.error) return { error: mid.error, rc: 1 };
  const fin = foreignGreenCheck({ owner, state, labels, draft: pr.draft, checkRuns: runs.json, readyGateExit: readyGate(n) });
  if (fin.error) return { error: fin.error, rc: 1 };
  const again = get("pulls", n);
  if (again.error) return { error: `re-reading the head failed: ${again.error}; nothing written`, rc: 3 };
  if (again.json?.head?.sha !== sha) return { error: `--foreign-green refused: the head moved while ready-gate ran (${sha.slice(0, 7)} → ${String(again.json?.head?.sha).slice(0, 7)}): stand down. Nothing written.`, rc: 1 };
  return { ok: true };
}

/** `--stand-down --pr <n>` (#12638): read-only, right before the flip on a PR adopted under the grant. Exit 0 while
 *  the PR head is the one the adoption marker pinned, 1 when it moved (the owner pushed: flip nothing) or no marker,
 *  3 on an API error. */
export function standDownMain(v, seq, { get, log, compare = () => ({ error: "no compare reader" }) }) {
  if (!("--pr" in v) || "--issue" in v || !/^\d{1,7}$/.test(v["--pr"] || "")) return log("gh-body: --stand-down takes --pr <n>"), 1;
  const extra = seq.filter((s) => s.name !== "--stand-down");
  if (extra.length) return log(`gh-body: --stand-down takes only --pr (drop ${extra.map((s) => s.name).join(" ")})`), 1;
  const n = v["--pr"];
  const r = get("pulls", n);
  if (r.error) return log(`gh-body: reading #${n} failed: ${r.error}`), 3;
  const body = githubBody(r.json), head = r.json?.head?.sha;
  let s = standDown(body, head);
  // #13797: a moved head is read once more against the commits since the marker; the adopter's own push stays adopted.
  const pin = ADOPTION.exec(String(body || ""))?.[1];
  if (s.error && pin && /^[a-f0-9]{7,40}$/.test(head || "") && head !== pin) {
    const cmp = compare(pin, head);
    if (cmp.error) return log(`gh-body: #${n} ${s.error} (reading compare ${pin.slice(0, 7)}...${head.slice(0, 7)} failed: ${cmp.error})`), 3;
    s = standDown(body, head, { compare: cmp.json });
  }
  if (s.error) return log(`gh-body: #${n} ${s.error}`), 1;
  if (s.ownPush) {
    log(`gh-body: #${n} head ${s.sha.slice(0, 7)} moved by ${s.ownPush} commit(s) of the adopter's own: still adopted. ship-pr reads the marker: re-pin it first: node tools/ci/gh-body.mjs --adopt --pr ${n} --head`);
    return 0;
  }
  log(`gh-body: #${n} head ${s.sha.slice(0, 7)} is the adopted head: go on to ship-pr`);
  return 0;
}

/** #13401 C8: the head moved after the adopt comment posted, so another writer pushed onto the head this session just
 *  took. Hand it back: a `land` car's lease is rolled back to its landing owner (a land PR is never released), any
 *  other is released with a `releases PR #<n>` comment. Exit 1 either way: the caller stands down. */
function headMoved(n, sha, moved, { get, patch, comments, post, log, self, host, pause, unwind, land }) {
  const what = `the head moved after the adopt comment (${sha.slice(0, 7)} → ${String(moved ?? "none").slice(0, 7)}): another writer pushed; stand down, push nothing`;
  if (land) return unwind(`gh-body: #${n} ${what}.`, "the landing owner's lease stands"), 1;
  const rc = releaseMain({ "--pr": String(n) }, [{ name: "--release", value: true }, { name: "--why", value: `head moved after adopt (${sha.slice(0, 7)} → ${String(moved ?? "none").slice(0, 7)})` }],
    { get, patch, comments, post, log, self, host, pause });
  log(rc === 0 ? `gh-body: #${n} ${what}. Released it back.` : `gh-body: #${n} ${what}. The release did not complete: re-run node tools/ci/gh-body.mjs --release --pr ${n}.`);
  return rc === 0 ? 1 : 3;
}

/** Bryce's `host-out:<host>` event for this lease's host (#14319), read off the Board issue: labels first, the events
 *  only when the label is on it. A failed read prints one line and counts as "not set" (today's rules). */
function readHostOut(host, { get, events, log }) {
  const no = (why) => (log(`gh-body: reading #${HOST_OUT_ISSUE} for host-out:${host} failed (${why}): treated as not set`), null);
  const board = get("issues", HOST_OUT_ISSUE);
  if (board?.error || !Array.isArray(board?.json?.labels)) return no(board?.error || "no labels list");
  const names = prLabels(board.json);
  if (!names.includes(`host-out:${host}`)) return null;
  const e = events(HOST_OUT_ISSUE);
  if (e?.error || !Array.isArray(e?.events)) return no(e?.error || "no events list");
  return hostOutEvent(names, e.events, host);
}

/** `--adopt --pr <n> [--owner <host:id>] [--lease 4h]` (#9591 m3): read the PR and its comments, refuse a live lease
 *  (a Codex owner's excepted, a Cursor or Grok owner quiet 60 min by its head commit time, #11975, and a host Bryce marked `host-out:<host>`, #14319; a `landing` one on a red car, #10559, records why), then write the new `owner: … until …` (one PATCH, checked against the read body) and
 *  post `adopts PR #<n> — <owner> head <sha7>`. Exit: 0 adopted or already yours, 1 refused / usage, 3 API error. */
export function adoptMain(v, seq, { get, patch, comments, post, log, now, self, host = "claude", checks = () => ({ json: [] }), statuses = () => ({ json: [] }), commit = () => ({ json: null }), probeRuns = () => ({ json: [] }), compare = () => ({ error: "no compare reader" }), events = () => ({ error: "no events reader" }), foreignGreen = false, readyGate = () => 3, pause = () => sleepSync(PAUSE_MS) }) {
  if (!("--pr" in v) || "--issue" in v || !/^\d{1,7}$/.test(v["--pr"] || "")) return log("gh-body: --adopt takes --pr <n>"), 1;
  const extra = seq.filter((s) => !["--adopt", "--owner", "--lease", "--foreign-green", "--head"].includes(s.name));
  if (extra.length) return log(`gh-body: --adopt takes only --owner, --lease, --owner-archived, --foreign-green and --head (drop ${extra.map((s) => s.name).join(" ")})`), 1;
  const repin = seq.some((s) => s.name === "--head");
  if (repin && foreignGreen) return log("gh-body: --adopt --head re-pins your own adoption; it takes no --foreign-green"), 1;
  const n = v["--pr"], dur = seq.findLast((s) => s.name === "--lease")?.value || "4h";
  const owner = ownerKey(seq.findLast((s) => s.name === "--owner")?.value || self() || "");
  if (!/^[a-z][a-z-]*:\S+$/i.test(owner)) return log(`gh-body: --adopt needs an owner like cloud:session_…; pass --owner <host:id> (got ${JSON.stringify(owner)})`), 1;
  if (ownerWriteRefusal(owner)) return log(`gh-body: --adopt ${ownerWriteRefusal(owner)}. Nothing written.`), 1;
  const r = get("pulls", n);
  if (r.error) return log(`gh-body: reading #${n} failed: ${r.error}`), 3;
  const read = githubBody(r.json);
  if (read === undefined) return log(`gh-body: missing or malformed body on #${n}; nothing written`), 3;
  if (r.json.state !== "open") return log(`gh-body: refused: PR #${n} is ${r.json.merged_at ? "merged" : r.json.state}; nothing written`), 1;
  // #13797 part 1: a doubled Cursor body (a stale copy above the wrapper) reads as two owner lines; the lease PATCH
  // drops the stale copy when it repeats the wrapper's slice up to counters, and refuses when the copies differ.
  const dd = handoffCount(read) > 1 ? dedupeCursor(read) : { body: read, dropped: false };
  if (dd.error) return log(`gh-body: #${n} adoption refused: two \`\`\`handoff blocks and ${dd.error}. Nothing written.`), 1;
  const cur = dd.body;
  if (dd.dropped) log(`gh-body: #${n} the stale body copy above CURSOR_AGENT_PR_BODY_BEGIN repeats the wrapper's (counters aside): the lease write drops it`);
  const c = comments(n);
  if (c.error || !Array.isArray(c.json)) return log(`gh-body: reading #${n} comments failed: ${c.error || "not a list"}`), 3;
  const labels = prLabels(r.json);
  const sha = r.json.head?.sha;
  // The head commit's time feeds the non-cloud quiet rules (#11975); read only for a foreign non-cloud owner line.
  const { owner: held } = handoffLease(cur);
  const foreign = /^[a-z][a-z-]*:/i.test(leaseOwnerKey(held) || "") && !/^cloud:/i.test(leaseOwnerKey(held)) && !sameOwner(leaseOwnerKey(held), owner);
  const blank = !/^(-|none\b)/i.test(held) && !/^cloud:/i.test(leaseOwnerKey(held)) && !sameOwner(leaseOwnerKey(held), owner);
  let headAt = null;
  if ((foreign || blank) && /^[a-f0-9]{7,40}$/.test(sha || "")) {
    const hc = commit(sha);
    if (hc.error) return log(`gh-body: reading #${n} head commit failed: ${hc.error}; nothing written`), 3;
    headAt = hc.json?.commit?.committer?.date || null;
  }
  const hostOut = foreign ? readHostOut(leaseOwnerKey(held).split(":", 1)[0].toLowerCase(), { get, events, log }) : null;
  const archived = v["--owner-archived"] ?? null;
  if (archived !== null && (!ARCHIVED_ID.test(ownerKey(archived)) ||!sameOwner(leaseOwnerKey(archived), leaseOwnerKey(held)))) {
    return log(`gh-body: --owner-archived ${archived} is not the lease's owner (${held}); it voids only that cloud session's lease. Nothing written.`), 1;
  }
  let chk = adoptCheck({ body: cur, labels, comments: c.json, number: n, self: owner, headAt, ownerArchived: archived, hostOut }, now());
  if (chk.void) log(`gh-body: #${n} ${chk.state} lease void: ${chk.void}`);
  // #12638 / D-080: Bryce's standing grant takes a live codex:/cursor: lease on a green draft, opt-in only.
  let grant = null;
  if (foreignGreen && !chk.mine) {
    const g = foreignGreenGate({ n, pr: r.json, owner: held, state: chk.state, labels, checks, readyGate, get });
    if (g.error) return log(`gh-body: #${n} ${g.error}`), g.rc;
    grant = FOREIGN_GREEN_REASON;
    if (chk.error) chk = { state: chk.state, owner: chk.owner, until: chk.until, ok: true };
    log(`gh-body: #${n} ${held} lease taken under ${grant}: draft, head ${sha.slice(0, 7)} checks green, ready-gate 0`);
  }
  if (chk.hostOut) log(`gh-body: #${n} ${chk.state} lease taken: ${chk.hostOut}`);
  if (chk.quiet) log(`gh-body: #${n} ${chk.state} lease taken from a quiet non-cloud owner: ${chk.quiet}`);
  const existing = ADOPTION.exec(cur);
  // Steward §After land: a `landing` lease is re-owned before its until-time only on a red car (#10559).
  let red = chk.mine ? redReasonOf(existing) : null;
  // #12669: a lapsed (or released/ownerless) lease on a `land` car is re-owned on the same red test; a green one refuses.
  const landCar = !chk.mine && (chk.error ? chk.state === "landing" : labels.includes("land"));
  const greenRefusal = chk.error ? `gh-body ${chk.error.replace(/\. Nothing written\.$/, "")}` :
    `gh-body refused: PR #${n} lease is ${chk.state}${chk.owner ? ` (owner: ${chk.owner}${chk.until ? ` until ${chk.until}` : ""})` : ""}; it carries \`land\`: ` +
    "re-own only on a red check, a refused gate, a conflict or a red train car (steward §After land; a green car's lapsed lease is a nudge, not an adopt)";
  // #13401 R6: the one call that voids a dead cloud owner's lease, printed before the refusal it would lift.
  const hint = () => chk.hint && log(chk.hint);
  if (landCar) {
    if (!/^[a-f0-9]{7,40}$/.test(sha || "")) return log(`${greenRefusal}. Nothing written.`), 1;
    const runs = checks(sha), sts = statuses(sha);
    if (runs.error || sts.error) return log(`gh-body: reading #${n} checks failed: ${runs.error || sts.error}; nothing written`), 3;
    // The head commit's date dates a markerless left-out comment; unreadable, only a marked one counts.
    let hc = null;
    try { hc = commit(sha); } catch { /* unreadable: marked comments only */ }
    const headAt = hc?.json?.commit?.committer?.date || hc?.json?.commit?.author?.date;
    // The base-run probe runs are read only when a red train's close comment rode this head (trainProbeRed).
    let probes = [];
    const rode = closedRedAtHead({ comments: c.json, sha, headAt });
    if (rode.length) {
      const pb = probeRuns();
      if (pb.error) return log(`gh-body: reading base-run probe runs failed: ${pb.error}; nothing written`), 3;
      probes = pb.json;
    }
    red = redLandingReason({ pr: r.json, checkRuns: runs.json, statuses: sts.json, comments: c.json, headAt, probeRuns: probes });
    // #12780 / #12827 T1: a lapsed or released landing lease has no live owner to protect, so the closed train's own red
    // verdict at this head counts as a red car even when the bot posted no left-out comment and no probe pinned it. A
    // LIVE landing lease (chk.error) keeps the stricter test above.
    if (!red && !chk.error && rode.length) {
      red = `red train car: ${rode[0].line.replace(/ — .*$/, "")} with this car at ${sha.slice(0, 7)}, and its ${chk.state} lease left it ownerless (no left-out comment; the train's own red verdict counts)`;
    }
    if (!red) return hint(), log(`${greenRefusal}; the car is green (no failed check, refused gate, conflict or train left-out comment at this head). Nothing written.`), 1;
    log(`gh-body: #${n} ${chk.state} lease re-owned on a red car: ${red}`);
  } else if (chk.error) return hint(), log(`gh-body ${chk.error}`), 1;
  const otherOwnerEvent = latestOwnerConflict(c.json, n, owner);
  const freshAfterOwnRelease = ownReleaseEndedAdoption(c.json, n, owner);
  const owned = `gh-body: PR #${n} is already yours (${chk.state}); renew with --pr ${n} --lease 4h --head`;
  // #13797 part 2: `--adopt --head` re-pins this session's own marker to a head it pushed itself (every commit since
  // the marked head carries its Claude-Session trailer), so the D-080 stand-down reads the PR as still adopted. Another
  // writer's commit, another owner's event or no marker of its own refuses with nothing written.
  let ownPush = null;
  if (repin) {
    const no = (why) => (log(`gh-body: #${n} --adopt --head refused: ${why}. Nothing written.`), 1);
    if (!chk.mine || !existing) return no(!chk.mine ? `the lease is not yours (owner: ${chk.owner})` : "no adoption marker in the body: a plain --adopt pins one");
    if (otherOwnerEvent || freshAfterOwnRelease) return no("the ownership history moved since your adoption: --release, then a plain --adopt");
    if (!/^[a-f0-9]{7,40}$/.test(sha || "")) return no(`the PR has no head sha (${JSON.stringify(sha ?? null)})`);
    if (sha === existing[1]) return log(`gh-body: #${n} the marker already pins head ${sha.slice(0, 7)}; ${owned.replace(/^gh-body: /, "")}`), 0;
    const cmp = compare(existing[1], sha);
    if (cmp.error) return log(`gh-body: #${n} reading compare ${existing[1].slice(0, 7)}...${sha.slice(0, 7)} failed: ${cmp.error}; nothing written`), 3;
    const own = ownPushOnly(cmp.json, owner);
    if (own.error) return no(`the head moved ${existing[1].slice(0, 7)} → ${sha.slice(0, 7)}: ${own.error}`);
    ownPush = { from: existing[1], count: own.count };
    log(`gh-body: #${n} head ${existing[1].slice(0, 7)} → ${sha.slice(0, 7)}: ${own.count} commit(s), each with ${owner}'s Claude-Session trailer: re-pinning`);
  }
  // #14860: an opener has no marker, so its own release (the newest owner act) must reach the fresh adoption below.
  if (chk.mine && !existing && !freshAfterOwnRelease) {
    if (otherOwnerEvent) return log(`gh-body: #${n} saved lease conflicts with ownership history; adoption unresolved.`), 3;
    return log(owned), 0;
  }

  // A matching comment is durable even after a later push or lease renewal.
  const receiptLine = (pin, id) => `adopts PR #${n} — ${owner} head ${pin.slice(0, 7)} (receipt ${id})`;
  const hasReceipt = (rows, line) => rows.some((row) => row?.body?.split(/\r?\n/, 1)[0] === line);
  if (chk.mine && existing && !ownPush && hasReceipt(c.json, receiptLine(existing[1], existing[3]))) {
    if (otherOwnerEvent) return log(`gh-body: #${n} ownership changed since the adoption receipt.`), 3;
    if (!freshAfterOwnRelease) return log(owned), 0;
  }

  if (!/^[a-f0-9]{7,40}$/.test(sha || "")) {
    return log(`gh-body: #${n} adoption refused: the PR has no head sha (${JSON.stringify(sha ?? null)}); re-read it with pr-line.mjs ${n} and re-run --adopt. Nothing written.`), 1;
  }
  const blocking = adoptionBlockingLabel(labels, !!red);
  if (blocking) return log(`gh-body: #${n} adoption refused by label \`${blocking}\`: ${ADOPT_LABEL_NEXT[blocking] || ADOPT_LABEL_NEXT.park}. Nothing written.`), 1;
  // #12853 m1: this run's own PATCH is undone when no adopt receipt follows, so a refused or lost comment never leaves
  // the owner line switched with no adoption on record (a pending marker from an earlier, killed run is left as is).
  let wrote = null;
  const unwind = (msg, next = `re-run --adopt on #${n}`) => {
    if (!wrote) return log(msg), 3;
    // #13338: the rollback is checked against the body as GitHub stored it, re-read so a normalised form still matches.
    const live = get("pulls", n), liveBody = live.error ? undefined : githubBody(live.json);
    const back = patch("pulls", n, wrote.from, false, sameBody(liveBody, wrote.to) ? liveBody : wrote.to);
    if (back.error) return log(`${msg} Rolling the lease back failed (${back.error}): re-read #${n}; its owner line may still name ${owner}.`), 3;
    return log(`${msg} Lease rolled back: the owner line is unchanged; ${next}.`), 3;
  };
  let prepared = cur;
  let expected = existing?.[2];
  let id = existing?.[3];
  // #13401 R6: this session's own pending marker went stale only because its lease was renewed, lapsed or respelt since
  // (no other owner acted, the head is the marked one): re-mark it and post the receipt, so the re-adopt ship-pr names
  // works instead of refusing forever. A moved head still refuses: another writer may have pushed it.
  const staleOwn = chk.mine && !freshAfterOwnRelease && !otherOwnerEvent && sha === existing[1] &&
    (Date.parse(chk.until) <= now() || !chk.until || chk.owner !== owner || adoptionState(cur, c.json, n) !== expected);
  if (chk.mine) {
    if (freshAfterOwnRelease || staleOwn || ownPush) {
      const res = ownPush || staleOwn || leaseWord(handoffLease(cur).owner) === "released" || !chk.until || Date.parse(chk.until) <= now()
        ? applyOp(cur, "lease", dur, { owner, now: now() })
        : { body: cur, change: null };
      if (res.error) return log(`gh-body refused (#${n}, nothing written): ${res.error}`), 1;
      id = randomUUID();
      expected = adoptionState(res.body, c.json, n);
      const marker = `<!-- adoption: ${sha} ${expected} ${id}${red ? ` red:${encodeURIComponent(red)}` : ""} -->`;
      prepared = existing ? res.body.replace(ADOPTION, marker) : `${res.body}\n\n${marker}`;
      const w = patch("pulls", n, prepared, dd.dropped, read);
      if (w.bodyConflict) return log(`gh-body: PATCH #${n} refused: ${w.error} (the body moved since the read: re-read and re-check the lease)`), 3;
      wrote = { from: read, to: storedBody(w, prepared) }; // an unknown PATCH outcome too: the rollback is checked against `prepared`
      if (res.change) { log(`- ${res.change.was}`); log(`+ ${res.change.now}`); }
    } else if (sha !== existing[1] || Date.parse(chk.until) <= now() || !chk.until ||
        chk.owner !== owner || adoptionState(cur, c.json, n) !== expected) {
      const moved = sha !== existing[1];
      return log(`gh-body: #${n} pending adoption no longer matches the ${moved ? `head (${existing[1].slice(0, 7)} → ${sha.slice(0, 7)})` : "ownership history"}.` +
        (moved && !otherOwnerEvent ? ` If this session pushed ${sha.slice(0, 7)}, hand back and re-adopt: node tools/ci/gh-body.mjs --release --pr ${n} --why "re-adopt at ${sha.slice(0, 7)}", then node tools/ci/gh-body.mjs --adopt --pr ${n} --lease 4h` : "")), 3;
    }
  } else {
    const res = applyOp(cur, "lease", dur, { owner, now: now() });
    if (res.error) return log(`gh-body refused (#${n}, nothing written): ${res.error}`), 1;
    id = randomUUID();
    expected = adoptionState(res.body, c.json, n);
    const marker = `<!-- adoption: ${sha} ${expected} ${id}${red ? ` red:${encodeURIComponent(red)}` : ""} -->`;
    prepared = existing ? res.body.replace(ADOPTION, marker) : `${res.body}\n\n${marker}`;
    const w = patch("pulls", n, prepared, dd.dropped, read);
    if (w.bodyConflict) return log(`gh-body: PATCH #${n} refused: ${w.error} (the body moved since the read: re-read and re-check the lease)`), 3;
    wrote = { from: read, to: storedBody(w, prepared) };
    log(`- ${res.change.was}`); log(`+ ${res.change.now}`);
  }

  // #13338: the readback is compared with the body as stored (the PATCH response), not the string sent.
  const want = wrote?.to ?? prepared;
  const stillActionable = (saved) => !saved.error && saved.json?.state === "open" &&
    saved.json.head?.sha === sha && sameBody(githubBody(saved.json), want) && !adoptionBlocked(prLabels(saved.json), !!red) &&
    Date.parse(handoffLease(prepared).until) > now();
  const refreshed = comments(n);
  const saved = readBack(get, "pulls", n, want, pause);
  const line = receiptLine(sha, id);
  if (refreshed.error || !Array.isArray(refreshed.json) || !stillActionable(saved)) {
    return unwind(`gh-body: #${n} lease or ownership history unverified. No adopt comment posted. Do not ship: ship-pr --apply refuses a marker with no receipt (#12758).`);
  }
  if (hasReceipt(refreshed.json, line) && sameOwner(leaseOwnerKey(ownerEvents(refreshed.json, n).at(-1)?.session), owner)) {
    return log(owned), 0;
  }
  if (adoptionState(prepared, refreshed.json, n) !== expected) {
    return unwind(`gh-body: #${n} ownership history changed. No adopt comment posted. Do not ship: ship-pr --apply refuses a marker with no receipt (#12758).`);
  }
  // A re-pin keeps the grant's reason line when the adoption it re-pins was taken under it (ship-pr reads that line).
  const grantHeld = ownPush && newestAdoptBody(c.json, n).split(/\r?\n/).some((l) => l.trim() === `reason: ${FOREIGN_GREEN_REASON}`);
  const reason = [red ? `re-owned a landing lease on a red car (steward §After land): ${red}` : foreignGreen || grantHeld ? FOREIGN_GREEN_REASON : null,
    chk.void ? `${chk.state} lease void: ${chk.void}` : null].filter(Boolean).join("; ") || null;
  // Its own line: ship-pr matches the standing grant's `reason:` line whole.
  const notes = [reason ? `reason: ${reason}` : null, chk.hostOut ? `reason: ${chk.hostOut}` : null,
    ownPush ? `re-pin: own push ${ownPush.from.slice(0, 7)} → ${sha.slice(0, 7)} (${ownPush.count} commit(s), each with this session's Claude-Session trailer; #13797)` : null].filter(Boolean);
  // #13401 C4: a failed receipt POST is retried here, up to POST_TRIES, never left to the caller: each retry first reads
  // the comments back (a lost response may have posted it) and re-checks the PR, so no receipt is posted twice and none
  // lands on a PR that moved. Only after the last try is the lease rolled back.
  let p = null;
  for (let attempt = 1; ; attempt++) {
    p = post(n, withFooter([line, ...notes].join("\n"), host));
    if (!p.error) break;
    const readback = comments(n);
    const posted = !readback.error && Array.isArray(readback.json) && hasReceipt(readback.json, line);
    if (posted && sameOwner(leaseOwnerKey(ownerEvents(readback.json, n).at(-1)?.session), owner) && stillActionable(readBack(get, "pulls", n, want, pause))) break;
    if (posted || readback.error || !Array.isArray(readback.json) || attempt >= POST_TRIES || !stillActionable(readBack(get, "pulls", n, want, pause))) {
      return unwind(`gh-body: #${n} adopt comment refused or unverified after ${attempt} ${attempt === 1 ? "try" : "tries"} (${p.error}).`);
    }
    log(`gh-body: #${n} adopt comment failed (${p.error}); retrying (${attempt + 1}/${POST_TRIES})`);
    pause();
  }
  // #13401 C8: a push that lands right after the adopt comment (UGUv #13395, a Cursor push) means another writer is
  // live on the head this receipt pinned: read the head once more and hand the PR back if it moved.
  const after = get("pulls", n);
  if (after.error) return log(`gh-body: PR #${n} adopted (${line}), but the head re-read failed (${after.error}): run pr-line.mjs ${n} and stand down if the head is not ${sha.slice(0, 7)}.`), 3;
  const moved = after.json?.head?.sha;
  if (moved !== sha) return headMoved(n, sha, moved, { get, patch, comments, post, log, self: () => owner, host, pause, unwind, land: prLabels(after.json).includes("land") });
  log(`gh-body: PR #${n} adopted: ${line}`);
  if (labels.includes("needs-owner")) log(`gh-body: next: gh api -X DELETE repos/brycejmurrin/f1-game/issues/${n}/labels/needs-owner`);
  return 0;
}

/** `--release --pr <n> [--owner <host:id>] [--why <text>] [--dry-run]` (#11992): the owner hands its PR back at a park
 *  with code left (steward references/lane.md §5, skill handoff). One PATCH writes `owner: released <owner>` (checked
 *  against the read body), then one `releases PR #<n> — <owner>` comment, so pr-board reads LEASE released and the
 *  next `--adopt` takes the PR without an orchestrator message. Refuses a lease another session holds, a newer
 *  adoption by another session, and a `land` PR (its `landing` lease is GitHub's, steward §Land 4). Re-running it
 *  writes only what is missing. Exit: 0 released or already, 1 refused / usage, 3 API error. */
export function releaseMain(v, seq, { get, patch, comments, post, log, self, host = "claude", dryRun = false, pause = () => sleepSync(PAUSE_MS) }) {
  if (!("--pr" in v) || "--issue" in v || !/^\d{1,7}$/.test(v["--pr"] || "")) return log("gh-body: --release takes --pr <n>"), 1;
  const extra = seq.filter((s) => !["--release", "--owner", "--why"].includes(s.name));
  if (extra.length) return log(`gh-body: --release takes only --owner and --why (drop ${extra.map((s) => s.name).join(" ")})`), 1;
  const n = v["--pr"], why = String(seq.findLast((s) => s.name === "--why")?.value || "").trim().replace(/\s+/g, " ");
  const owner = ownerKey(seq.findLast((s) => s.name === "--owner")?.value || self() || "");
  if (!/^[a-z][a-z-]*:\S+$/i.test(owner)) return log(`gh-body: --release needs an owner like cloud:session_…; pass --owner <host:id> (got ${JSON.stringify(owner)})`), 1;
  if (ownerWriteRefusal(owner)) return log(`gh-body: --release ${ownerWriteRefusal(owner)}. Nothing written.`), 1;
  const archived = v["--owner-archived"] ?? null;
  if (archived !== null && !ARCHIVED_ID.test(ownerKey(archived))) return log(`gh-body: --owner-archived ${archived} is not a Claude cloud session id. Nothing written.`), 1;
  const r = get("pulls", n);
  if (r.error) return log(`gh-body: reading #${n} failed: ${r.error}`), 3;
  const cur = githubBody(r.json);
  if (cur === undefined) return log(`gh-body: missing or malformed body on #${n}; nothing written`), 3;
  if (r.json.state !== "open") return log(`gh-body: refused: PR #${n} is ${r.json.merged_at ? "merged" : r.json.state}; nothing written`), 1;
  if (prLabels(r.json).includes("land")) return log(`gh-body: refused: PR #${n} carries \`land\`; its lease is \`owner: landing …\` (steward §Land 4), not a release. Nothing written.`), 1;
  const c = comments(n);
  if (c.error || !Array.isArray(c.json)) return log(`gh-body: reading #${n} comments failed: ${c.error || "not a list"}`), 3;
  const held = handoffLease(cur).owner, word = leaseWord(held), key = leaseOwnerKey(held);
  const unowned = !key || key === "-" || /^none$/i.test(key);
  if (word === "landing") return log(`gh-body: refused: PR #${n} lease is landing (owner: ${held}); nothing written`), 1;
  if (!unowned && !sameOwner(key, owner)) return log(`gh-body: refused: PR #${n} is held by ${held}, not ${owner}; only its owner releases. Nothing written.`), 1;
  const last = ownerEvents(c.json, n).at(-1);
  // #13628 (#13625 deadlock): an adopt whose session never wrote its lease, and which the caller's get_session read
  // archived, is void: the lease owner (checked above) may release over it. Only the named adopter's adopt is voided,
  // and only with a lease this caller holds: nothing here takes a lease from anyone.
  let voided = null;
  if (archived !== null) {
    if (unowned) return log(`gh-body: refused: --owner-archived voids a stale adopt only for the lease's own owner, and PR #${n} has none. Nothing written.`), 1;
    if (last?.kind !== "adopt" || !sameOwner(leaseOwnerKey(last.session), leaseOwnerKey(archived))) {
      return log(`gh-body: refused: --owner-archived ${archived} is not the newest adopter of PR #${n} (${last?.kind === "adopt" ? last.session : `newest owner act: ${last?.kind || "none"}`}). Nothing written.`), 1;
    }
    if (sameOwner(leaseOwnerKey(last.session), owner)) return log(`gh-body: refused: --owner-archived names this session (${owner}). Nothing written.`), 1;
    voided = last.session;
    log(`gh-body: #${n} adopt by ${last.session} void: archived (get_session, read by the lease owner ${owner}) and it never wrote its lease`);
  }
  if (last?.kind === "adopt" && !voided && !sameOwner(leaseOwnerKey(last.session), owner)) {
    const hint = /^cloud:/i.test(leaseOwnerKey(last.session))
      ? ` If get_session reads it archived: node tools/ci/gh-body.mjs --release --pr ${n} --owner-archived ${leaseOwnerKey(last.session).slice(6)}` : "";
    return log(`gh-body: refused: ${last.session} adopted PR #${n} after this lease; only it releases. Nothing written.${hint}`), 1;
  }
  const res = applyOp(cur, "set", `owner: released ${owner}`);
  if (res.error) return log(`gh-body refused (#${n}, nothing written): ${res.error}`), 1;
  const body = res.body, comment = last?.kind !== "release";
  if (body !== cur) log(`- ${res.change.was}\n+ ${res.change.now}`);
  const note = [why, voided && `adopt by ${leaseOwnerKey(voided)} void (archived, never leased)`].filter(Boolean).join("; ");
  const line = `releases PR #${n} — ${owner}${note ? ` — ${note}` : ""}`;
  if (comment) log(`+ comment: ${line}`);
  if (dryRun) return log(`gh-body --dry-run: #${n} not written`), 0;
  if (body !== cur) {
    const w = patch("pulls", n, body, false, cur);
    if (w.bodyConflict || w.shrinkRefused) return log(`gh-body: PATCH #${n} refused: ${w.error}`), 3;
    const saved = readBack(get, "pulls", n, storedBody(w, body), pause);
    if (saved.error || !sameBody(githubBody(saved.json), storedBody(w, body))) return log(`gh-body: #${n} release unverified; ${w.error || saved.error || "saved body differs"}. No release comment posted.`), 3;
  }
  if (comment) {
    const p = post(n, withFooter(line, host));
    if (p.error) return log(`gh-body: owner line released, but the release comment is unverified (${p.error}); re-run --release on #${n}.`), 3;
  }
  log(body === cur && !comment ? `gh-body: PR #${n} is already released by ${owner}` : `gh-body: PR #${n} released: ${line}`);
  if (!prLabels(r.json).includes("needs-owner")) log(`gh-body: next: gh api -X POST repos/brycejmurrin/f1-game/issues/${n}/labels -f "labels[]=needs-owner"`);
  return 0;
}

/** The reasons GitHub takes for closing an issue (the REST `state_reason`). */
export const CLOSE_REASONS = Object.freeze(["completed", "not_planned"]);

/** `--close <n> [--reason …] [--comment-file <f>] [--dry-run]` (#13553 K8): the comment first, then one PATCH. */
export function closeMain(v, { request, readFile, log, host = "claude", dryRun = false }) {
  const n = String(v["--close"] || "").replace(/^#/, "");
  if (!/^\d{1,7}$/.test(n)) return log("gh-body: --close takes an issue number"), 1;
  const extra = Object.keys(v).filter((k) => !["--close", "--reason", "--comment-file", "--footer"].includes(k));
  if (extra.length) return log(`gh-body: --close takes only --reason, --comment-file and --footer (drop ${extra.join(" ")})`), 1;
  const reason = String(v["--reason"] ?? "completed").trim();
  if (!CLOSE_REASONS.includes(reason)) return log(`gh-body: --reason takes ${CLOSE_REASONS.join(" or ")} (got ${JSON.stringify(reason)})`), 1;
  let body = null;
  if ("--comment-file" in v) {
    let raw;
    try { raw = readFile(v["--comment-file"]); } catch (e) { return log(`gh-body: cannot read ${v["--comment-file"]}: ${e.message}`), 1; }
    if (!String(raw || "").trim()) return log(`gh-body refused: ${v["--comment-file"]} is empty`), 1;
    const why = bodyRefusal(raw);
    if (why) return log(`gh-body ${why}`), 1;
    body = withFooter(raw, host);
  }
  const r = request(`issues/${n}`);
  if (r.error || !r.json) return log(`gh-body: reading #${n} failed: ${r.error || "no reply"}`), 3;
  if (r.json.state === "closed") return log(`gh-body: #${n} is already closed${r.json.state_reason ? ` (${r.json.state_reason})` : ""}; nothing written`), 0;
  if (dryRun) {
    if (body) log(`gh-body --dry-run: would comment on #${n} (${body.length} chars):\n${body}`);
    return log(`gh-body --dry-run: would PATCH #${n} state=closed state_reason=${reason}`), 0;
  }
  if (body) {
    const c = request(`issues/${n}/comments`, { method: "POST", body: { body } });
    if (c.error) return log(`gh-body: commenting on #${n} failed: ${c.error}${c.message ? `: ${c.message}` : ""}; #${n} left open`), 3;
    log(c.json?.html_url || `commented on #${n}`);
  }
  const w = request(`issues/${n}`, { method: "PATCH", body: { state: "closed", state_reason: reason } });
  if (w.error) return log(`gh-body: closing #${n} failed: ${w.error}${w.message ? `: ${w.message}` : ""}${body ? " (the comment is posted)" : ""}`), 3;
  return log(`gh-body: #${n} closed (${reason})`), 0;
}

const OPS = ["--set", "--tick", "--drop", "--now", "--append", "--replace", "--lease", "--head", "--prepend"];
const ONCE = ["--now", "--lease", "--head"];
const MODS = { "--evidence": ["--tick", "evidence"], "--why": ["--drop", "why"], "--with": ["--replace", "with"], "--owner": ["--lease", "owner"] };
const gitHead = () => gitTry(["rev-parse", "HEAD"], { cwd: process.cwd() });

/** parseArgs' `seq` as ops in argv order: { ops: [{ flag, op, value, extra }] } or { error }. A modifier (--evidence,
 *  --why, --with, --owner) binds to the nearest earlier op of its kind that lacks one, else to the next one. Pure. */
export function planOps(seq) {
  const ops = [], waiting = {};
  for (const { name, value } of seq) {
    if (name in MODS) {
      const [flag, key] = MODS[name];
      const host = ops.findLast((o) => o.flag === flag && !(key in o.extra));
      if (host) host.extra[key] = value;
      else if (name in waiting) return { error: `${name} given twice with no ${flag} to take it` };
      else waiting[name] = value;
      continue;
    }
    if (ONCE.includes(name) && ops.some((o) => o.flag === name)) return { error: `${name} given twice: once per call` };
    const extra = {};
    for (const [mod, [flag, key]] of Object.entries(MODS)) if (flag === name && mod in waiting) { extra[key] = waiting[mod]; delete waiting[mod]; }
    ops.push({ flag: name, op: name.slice(2), value, extra });
  }
  const stray = Object.keys(waiting)[0];
  return stray ? { error: `${stray} goes with ${MODS[stray][0]}` } : { ops };
}

/** Apply every op in order to one body: { body, changes }, or the first refusal { error, candidates?, at } with `at`
 *  naming the op (all or nothing: a result with an error carries no body to write). Pure. */
export function applyOps(body, ops, ctx = {}) {
  const changes = [];
  for (const [k, o] of ops.entries()) {
    const res = applyOp(body, o.op, o.value, { ...ctx, ...o.extra });
    if (res.error) return { error: res.error, candidates: res.candidates, at: `op ${k + 1} of ${ops.length} (${o.flag}${o.value === true ? "" : ` ${JSON.stringify(o.value)}`})` };
    body = res.body; changes.push(res.change);
  }
  return { body, changes };
}

/** One paged REST read for --adopt's red-car check: { json: rows } or { error }. */
function readRows(request, p, pick) {
  try {
    return { json: getAll(request, p, { maxPages: 10, pick: (j) => {
      const rows = pick(j);
      if (!Array.isArray(rows)) throw new Error("not a list");
      return rows;
    } }) };
  } catch (error) {
    return { error: error.message };
  }
}

function readAdoptionComments(request, n) {
  const maxPages = 10;
  try {
    const json = getAll(request, `issues/${n}/comments`, { maxPages, pick: (rows) => {
      if (!Array.isArray(rows)) throw new Error("not a list");
      return rows;
    } });
    return json.length < maxPages * 100 ? { json } : { error: "ownership history exceeds the page limit" };
  } catch (error) {
    return { error: error.message };
  }
}

/* --allow-shrink lifts the length check, while the prepared body must still match the fresh read in api(). */
export function main(argv, { request = api, get = (kind, n) => request(`${kind}/${n}`),
  patch = (kind, n, body, allowShrink, expectedBody) => request(`${kind}/${n}`, { method: "PATCH", body: { body }, expectedBody, ...(allowShrink ? { allowShrink: true } : {}) }), log = console.log,
  now = () => Date.now(), head = gitHead, comments = (n) => readAdoptionComments(request, n),
  post = (n, body) => request(`issues/${n}/comments`, { method: "POST", body: { body } }), self = () => sessionOwner(),
  checks = (sha) => readRows(request, `commits/${sha}/check-runs`, (j) => j?.check_runs),
  statuses = (sha) => readRows(request, `commits/${sha}/statuses`, (j) => j),
  commit = (sha) => request(`commits/${sha}`),
  compare = (base, headSha) => request(`compare/${base}...${headSha}`),
  events = (n) => readIssueEvents(undefined, n, { request }),
  // One page, newest first: a probe runs minutes after its train, and the whole history would hit getAll's page cap.
  probeRuns = () => { const r = request("actions/workflows/base-run.yml/runs?event=workflow_dispatch&per_page=100");
    return r.error ? r : Array.isArray(r.json?.workflow_runs) ? { json: r.json.workflow_runs } : { error: "not a list" }; },
  readyGate = (n) => spawnSync(process.execPath, [fileURLToPath(new URL("./ready-gate.mjs", import.meta.url)), "--pr", String(n)], { stdio: "inherit" }).status ?? 3,
  pause = () => sleepSync(PAUSE_MS), readFile = (f) => fs.readFileSync(f, "utf8") } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  if (argv.some((x) => x === "--close" || x.startsWith("--close="))) {
    const c = parseArgs(argv, { values: ["--close", "--reason", "--comment-file", "--footer"], bools: ["--dry-run"] });
    if (c.error) { log(`gh-body: ${c.error}\n${USAGE}`); return 1; }
    const host = String(c.values["--footer"] ?? "claude").trim().toLowerCase();
    if (!footerFor(host)) { log(`--footer takes one of ${Object.keys(FOOTER_HOSTS).join(", ")}\n${USAGE}`); return 1; }
    return closeMain(c.values, { request, readFile, log, host, dryRun: c.flags.has("--dry-run") });
  }
  const mods = Object.keys(MODS);
  const values = ["--pr", "--issue", "--issues", "--fields", "--section", "--footer", "--owner-archived", ...OPS.filter((f) => f !== "--head"), ...mods];
  const bools = ["--head", "--dry-run", "--allow-shrink", "--adopt", "--release", "--foreign-green", "--stand-down", "--print"];
  const a = parseArgs(argv, { values, bools, multi: [...OPS, ...mods, "--adopt", "--release", "--foreign-green", "--stand-down"] });
  if (a.error) {
    const unk = /^unknown argument (\S+)/.exec(a.error);
    log(`${unk ? formatUnknownArgument(unk[1], { known: [...values, ...bools], usage: "usage: node tools/ci/gh-body.mjs (--pr <n> | --issue <n>) [--print] …" }) : a.error}\n${USAGE}`);
    return 1;
  }
  const v = a.values;
  const host = String(v["--footer"] ?? "claude").trim().toLowerCase();
  if (!footerFor(host)) { log(`--footer takes one of ${Object.keys(FOOTER_HOSTS).join(", ")}\n${USAGE}`); return 1; }
  if (a.flags.has("--adopt")) {
    if (a.flags.has("--dry-run")) { log("gh-body: --adopt has no --dry-run; it refuses a live lease before any write"); return 1; }
    return adoptMain(v, a.seq, { get, patch, comments, post, log, now, self, host, checks, statuses, commit, probeRuns, compare, events, foreignGreen: a.flags.has("--foreign-green"), readyGate, pause });
  }
  if (a.flags.has("--foreign-green")) { log("gh-body: --foreign-green goes with --adopt"); return 1; }
  if ("--owner-archived" in a.values && !a.flags.has("--release")) { log("gh-body: --owner-archived goes with --adopt or --release"); return 1; }
  if (a.flags.has("--stand-down")) return standDownMain(v, a.seq, { get, log, compare });
  if (a.flags.has("--release")) return releaseMain(v, a.seq, { get, patch, comments, post, log, self, host, dryRun: a.flags.has("--dry-run"), pause });
  const plan = planOps(a.seq);
  if (plan.error) { log(`gh-body: ${plan.error}`); return 1; }
  const ops = plan.ops;
  if (["--issues", "--fields", "--section"].some((f) => f in v)) return readMain(v, ops, { get, log });
  const n = v["--pr"] ?? v["--issue"];
  if (("--pr" in v) === ("--issue" in v) || !/^\d{1,7}$/.test(n || "")) { log(USAGE); return 1; }
  if (a.flags.has("--print")) {
    if (ops.length) { log("gh-body: --print is read-only; drop the edit ops"); return 1; }
    const kind = "--pr" in v ? "pulls" : "issues";
    const r = get(kind, n);
    if (r.error) { log(`gh-body: reading #${n} failed: ${r.error}`); return 3; }
    const cur = githubBody(r.json);
    if (cur === undefined) { log(`gh-body: missing or malformed body on #${n}; nothing written`); return 3; }
    log(cur);
    return 0;
  }
  if (!ops.length) { log(`gh-body: no edit named\n${USAGE}`); return 1; }
  const kind = "--pr" in v ? "pulls" : "issues";
  const r = get(kind, n);
  if (r.error) { log(`gh-body: reading #${n} failed: ${r.error}`); return 3; }
  const cur = githubBody(r.json);
  if (cur === undefined) { log(`gh-body: missing or malformed body on #${n}; nothing written`); return 3; }
  const res = applyOps(cur, ops, { now: now(), sha: ops.some((o) => o.op === "head") ? head() : "" });
  if (res.error) { log(`gh-body refused (#${n}, nothing written): ${ops.length > 1 ? `${res.at}: ` : ""}${res.error}`); (res.candidates || []).forEach((c) => log(c)); return 1; }
  const { body, changes } = res;
  const why = bodyRefusal(body);
  if (why) { log(`gh-body ${why}`); return 1; }
  const shrink = a.flags.has("--allow-shrink") ? null : shrinkRefusal(cur, body);
  if (shrink) { log(`gh-body ${shrink} (#${n}, nothing written)`); return 1; }
  for (const c of changes) { if (c.was !== null) log(`- ${c.was}`); log(`+ ${c.now}`); }
  const warn = kind === "pulls" ? appendWarning(body, ops) : null;
  if (warn) log(`gh-body ${warn}`);
  if (a.flags.has("--dry-run")) { log(`gh-body --dry-run: #${n} not written`); return 0; }
  if (body === cur) { log(`gh-body: #${n} already matches the requested edit`); return 0; }
  const w = patch(kind, n, body, a.flags.has("--allow-shrink"), cur);
  if (w.bodyConflict || w.shrinkRefused) { log(`gh-body: PATCH #${n} refused: ${w.error}`); return 3; }
  const saved = readBack(get, kind, n, storedBody(w, body), pause);
  if (saved.error || !sameBody(githubBody(saved.json), storedBody(w, body))) {
    log(`gh-body: #${n} update unverified; ${w.error || saved.error || "saved body differs from the prepared edit"}. Reconcile the live body before retrying.`);
    return 3;
  }
  if (w.error) log(`gh-body: PATCH #${n} returned an error; readback confirms the requested body`);
  log(`gh-body: #${n} body updated (${changes.length} line${changes.length > 1 ? "s" : ""})`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
