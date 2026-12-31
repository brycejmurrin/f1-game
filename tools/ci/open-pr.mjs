#!/usr/bin/env node
// open-pr.mjs — open the session's DRAFT PR in one call: PR, lane label, issue claim (#8053 R3).
// @doc Opens the draft PR into the deploy branch, adds lane:claude, claims the issue; idempotent per branch.
// @section runner
// @skill steward
//
//   node tools/ci/open-pr.mjs --issue <n> --title "<title>" [--body-file <file> | --body-init] [--branch <b>] [--lane claude|cursor|codex|antigravity] [--owner cloud:session_…] [--member <k>] [--goal "<text>"] [--plan "a;b"] [--dry-run]
//   node tools/ci/open-pr.mjs --no-issue --title "<title>" [--body-file <file> | --body-init] …   a PR with no issue: PR + lane label, no claim; refuses a body naming a taken issue
//   --footer <claude|cursor|codex|grok|antigravity>: the host named in the claim comment's footer (default: the lane host, so the branch prefix's; #10801, #13442)
//
// Body (#9589 m1): with no --body-file (or --body-init) the body is built from .github/pull_request_template.md, its
// Hand-off `head:` set to HEAD and `owner:` to this session `until` now + 4 h (as `gh-body --lease 4h` writes it),
// `Closes #<n>` (or `Refs #<n>` for --member) under `## Goal`, its blank `- [ ]` Plan item dropped; --dry-run prints it (a --body-file body too). A --body-file keeps its
// text and fills only the Hand-off placeholders it still has. The template's headings are pinned (TEMPLATE_HEADINGS,
// unit-tested against the file).
//
// --goal "<text>" and --plan "a;b" (#10571) fill `## Goal` (after the issue line) and the Plan in the same call: the
// first plan item becomes the `**now:**` item, the rest open items before the `land:` item (default body only).
//
// Skill steward §Open as one command. The body must carry `Closes #<n>` or `Refs #<n>` for the issue. If an open PR
// already has this branch as its head it is reported (its URL), never duplicated; an open PR on another branch that
// already closes #<n> refuses before anything is opened (one PR per issue, #10649); the label and claim steps still
// run, each a no-op when already done. Then, under the Worker grant (AGENTS.md §Coordination): the `lane:<lane>`
// label on the PR, and on the issue the `claimed` label plus one `claims #<n> — <owner>` comment unless a claim
// comment exists. The claim is read FIRST: an older claim by another owner refuses before anything is opened
// (stand down, steward §Lane 1), unless a later `releases #<n>` voided it or it is scoped to named picks
// ("pick 8 only", "(PR A: R2, R4)", "(scope: …)"), which blocks no other member (#8252, #8471), or every `PR #<m>` it
// names has merged, or every lettered `PR <X>` it names has its `(#<n> <X>)` PR merged (#8655). With --member <k> (#8502 row 9) a scoped claim blocks the members it names: one on <k> refuses,
// one on another member does not, and this session's own claim says `Scope: m<k> only`. <owner> defaults to this
// cloud session (CLAUDE_CODE_REMOTE_SESSION_ID). With no issue (#16210), each open issue the body links (`Closes #n`,
// `Refs #n`) gets the same claim read, and one another open PR already links refuses too; an `epic` or `tracking` issue
// passes. Writes go through github-api.mjs, so lib/write-guard.mjs refuses what
// bash-guard.py would (a `decision:` body, an owner-only label). Exit: 0 opened or found, 1 refused / usage, 3 API error.
import { gitTry } from "../lib/git-run.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, DEPLOY, REPO } from "./github-api.mjs";
import { branchPrPath, closingIssues, getAll, labelsOf, linkedIssues, proseLines } from "./lib/gh-rows.mjs";
import { FOREIGN_HOSTS } from "./lib/host-token.mjs";
import { LEASE_MAX_H } from "./gh-body.mjs";
import { FOOTER_HOSTS, bodyRefusal, footerFor, isClaudeOwner, labelRefusal, ownerKey, parseArgs, sameOwner, sessionOwner, withFooter } from "./lib/write-guard.mjs";

/** The PR template --body-init fills (#9589 m1). */
export const TEMPLATE = ".github/pull_request_template.md";
const USAGE = `usage: node tools/ci/open-pr.mjs (--issue <n> | --no-issue) --title <title> [--body-file <file> | --body-init] [--branch <b>] [--lane claude|cursor|codex|antigravity] [--footer claude|cursor|codex|grok|antigravity] [--owner <host>:<id>] [--member <k>] [--goal <text>] [--plan "a;b"] [--dry-run]
  Opens a DRAFT PR from the branch into ${DEPLOY}, adds lane:<lane>, claims the issue; an open PR for the branch is reported, not duplicated.
  --body-init (the default with no --body-file): the body is ${TEMPLATE} with head:, owner: … until and the issue link filled.
  --body-file <file>: the body as written (Hand-off placeholders filled); it must carry \`Closes #<n>\` or \`Refs #<n>\` for --issue, else refused.
  --dry-run: writes nothing and prints the filled body (either source) and each write it would make.
  --body-file <file>: that body; only the Hand-off head:/owner: placeholders it still has are filled.
  --goal <text> / --plan "a;b" (default body only): fill ## Goal and the Plan (first item = **now:**) in the same call.
  --no-issue (or no --issue): a PR for no issue: the draft PR and the lane label, no claim and no Closes line. An issue the body links must be unclaimed (or yours) and in no other open PR.
  --lane: default from the branch prefix: cursor/… → lane:cursor, codex/… → lane:codex, antigravity/… → lane:antigravity, else lane:claude.
  --member <k>: claim only member k and insert Refs #<n> in the default body. To close the umbrella on the final member, supply Closes #<n> in --body-file.`;

/** The template's `## ` headings in order. A unit test pins this against the file, and initBody refuses a template
 *  whose headings differ, so a template edit fails loudly instead of drifting from what open-pr writes. */
export const TEMPLATE_HEADINGS = ["Goal", "Plan", "Verified / Not run", "Hand-off", "Locale checklist"];
/** A body's `## ` headings in order. Pure. */
export const headings = (body) => [...String(body || "").matchAll(/^## (.+?)[ \t]*\r?$/gm)].map((m) => m[1]);
/** The Hand-off placeholders the template ships: `head: <sha>` and `owner: <host>:… until <…>`. */
const HEAD_PH = /^head:[ \t]*<[^>\n]*>[ \t]*$/m;
const OWNER_PH = /^owner:[ \t]*<[^\n]*$/m;
/** The lease --body-init writes, in hours (skill steward §Lane 3's cap; gh-body LEASE_MAX_H). */
export const INIT_LEASE_H = LEASE_MAX_H;
/**
 * Fill the placeholders a body still has. Pure. `head` (a sha) replaces `head: <sha>`; `owner` replaces the
 * `owner: <…>` line with `owner: <owner> until <now + leaseH>Z` (the gh-body --lease shape); `issue` adds `Closes #<n>`
 * or `Refs #<n>` for a member under `## Goal` when no issue line exists. Existing lines are preserved.
 */
export function fillBody(body, { issue = null, member = null, head = "", owner = "", now = Date.now(), leaseH = INIT_LEASE_H } = {}) {
  let out = String(body || "");
  if (head && HEAD_PH.test(out)) out = out.replace(HEAD_PH, `head: ${String(head).slice(0, 8)}`);
  if (owner && OWNER_PH.test(out)) out = out.replace(OWNER_PH, `owner: ${owner} until ${new Date(now + leaseH * 3600000).toISOString().slice(0, 16)}Z`);
  if (issue && !refsIssue(out, issue)) out = out.replace(/^## Goal[ \t]*\r?\n/m, (h) => `${h}${member === null ? "Closes" : "Refs"} #${issue}\n`);
  return out;
}
/** The --body-init body: the template, filled. {body} or {error} when the template lost a pinned heading or a
 *  Hand-off placeholder (update TEMPLATE_HEADINGS and its test with the template). Pure. */
export function initBody(template, ctx = {}) {
  const { goal = "", plan = [] } = ctx;
  const got = headings(template);
  if (got.join("|") !== TEMPLATE_HEADINGS.join("|")) return { error: `${TEMPLATE} headings [${got.join(", ")}] differ from open-pr's TEMPLATE_HEADINGS [${TEMPLATE_HEADINGS.join(", ")}]: update both together` };
  if (!HEAD_PH.test(template) || !OWNER_PH.test(template)) return { error: `${TEMPLATE} has no Hand-off \`head: <sha>\` / \`owner: <…>\` placeholder to fill` };
  // The template's blank `- [ ]` Plan item goes: gh-body cannot address it (every Plan line starts `- [ ]`), and the
  // `**now:**` item plus `--append` cover what it stood for.
  let body = fillBody(template.replace(/^- \[ \][ \t]*\r?\n/m, ""), ctx);
  const items = (Array.isArray(plan) ? plan : String(plan).split(";")).map((x) => x.trim()).filter(Boolean);
  if (items.length) body = body.replace(/^- \[ \] \*\*now:\*\*[ \t]*$/m, () => items.map((x, i) => (i ? `- [ ] ${x}` : `- [ ] **now:** ${x}`)).join("\n"));
  if (String(goal).trim()) body = body.replace(/^## Goal[ \t]*\r?\n(?:(?:Closes|Refs) #\d+\n)?/m, (h) => `${h}${String(goal).trim()}\n`);
  return { body };
}

/** The first open PR on another branch whose body closes issue `n`, else null (#10649 3). Pure. */
export function duplicateFor(prs, n, branch) {
  return (prs || []).find((p) => p?.head?.ref !== branch && closingIssues(p.body).includes(Number(n))) || null;
}
/** Labels of an issue many PRs may name at once, so a link to it takes nothing (#16210). */
export const TRACKING_LABELS = ["epic", "tracking"];
/** The issues a body links, lists included: `Refs #1 (m1), #2 and #3` names three here, where linkedIssues (GitHub's keyword
 *  rule) reads only the first. Pure. */
export function namedIssues(body) {
  const lists = proseLines(body).join("\n").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\b:?[ \t]+(#\d+(?:(?:[ \t]*\([^)\n]*\))?(?:[ \t]*[,&+;/][ \t]*(?:and[ \t]+)?|[ \t]+(?:and[ \t]+)?)#\d+)+)/gi);
  return [...new Set([...linkedIssues(body), ...[...lists].flatMap((m) => [...m[1].replace(/\([^)]*\)/g, "").matchAll(/#(\d+)/g)].map((x) => Number(x[1])))])].sort((a, b) => a - b);
}
/** --no-issue (#16210): the code to exit with when an issue the body links is taken, else null. Taken: another owner's live
 *  claim (readClaim's rules, so a scoped claim passes) or another branch's open PR linking it. A tracking issue, a
 *  closed one and a PR number are never taken. */
export function takenLinks(call, body, { branch, owner, log }) {
  let open = null;
  for (const n of namedIssues(body)) {
    const issue = call(`issues/${n}`);
    if (issue.error) { log(`open-pr: reading issue #${n} failed: ${issue.error}`); return 3; }
    if (issue.json?.pull_request || issue.json?.state === "closed" || labelsOf(issue.json).some((l) => TRACKING_LABELS.includes(l))) continue;
    const r = readClaim(call, n, { owner, log });
    if (r.code !== undefined) return r.code;
    try { open ??= getAll(call, "pulls?state=open"); } catch (e) { log(`open-pr: listing open PRs failed: ${e.message}`); return 3; }
    const other = open.find((p) => p?.head?.ref !== branch && namedIssues(p.body).includes(n));
    if (other) {
      log(`open-pr refused: #${n} is already named by open PR #${other.number} (${other.head?.ref || "?"}) ${other.html_url || ""} — adopt that PR, or claim your part with --issue ${n} --member <k>; nothing opened`);
      return 1;
    }
  }
  return null;
}
/** The body names the issue in a `Closes #n` / `Fixes #n` / `Resolves #n` / `Refs #n` line. Pure. */
export const refsIssue = (body, n) => new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?|refs?)\\b:?\\s+#${n}\\b`, "i").test(String(body || ""));
/** A claim comment (skill steward §Lane 1). */
export const claimRe = (n) => new RegExp(`^claims #${n}\\b(?:\\s+—\\s+(\\S+))?`, "m");
/** A release comment: `releases #n` voids every earlier claim but a pendingLaunch one; `releases #n — <owner>` voids only that owner's (#8252).
 *  The owner is `<host>:<id>` (the claim shape); any other text after the dash is a reason, so the release is bare:
 *  `releases #8343 — claim hygiene` once read as owner `claim` and voided nothing (#8591 was refused, #8584). */
export const releaseRe = (n) => new RegExp(`^releases #${n}\\b(?:\\s+—\\s+([a-z][a-z-]*:[^\\s,;)]+))?`, "m");
/** The launch UUID of an unreceipted Codex launch claim (`codex:pending-<uuid>`, codex-launch.mjs), else null. Its worker may
 *  be running unseen, so only a release naming exactly that owner voids it and it never reads stale (#14153). Pure. */
export const pendingLaunch = (owner) => /^codex:pending-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![\w-])/i.exec(String(owner || ""))?.[1] || null;
/** An id a scoped claim names: `8`, `#8`, `m5`, `R7`, `member 3`, `pick 2` (#8471 widened the prefixes). */
const ID = String.raw`(?:(?:picks?|members?|m|r)\s*)?#?\d+`;
/** The joiners between ids: `,` `and` `&` `+` `/` `then` (#8471). */
const JOIN = String.raw`\s*(?:,|\band\b|&|\+|\/|\bthen\b)\s*`;
/**
 * A claim that scopes itself to named picks or members blocks no other member. Two shapes (#8252, #8471):
 *   - ids then `only`: "pick 8 only", "members 1, 3 only", "pick R7 then R10 only";
 *   - a parenthetical on the claim line: "(PR A: R2, R4, R5, R6)" or "(scope: remaining m5 readers — …)".
 * A member named without `only` on a later line ("Scope: member 1 (…), one carve per PR") still blocks.
 */
export const SCOPED_RE = new RegExp(String.raw`\b(?:picks?|members?|m|r)\s*#?\d+(?:${JOIN}${ID})*\s+only\b`, "i");
/** The claim-line parenthetical scope: `(PR <X>: …)`, `(scope: …)`, or a member-id list that the paren's `:` or `)`
 *  closes, `(member 3: …)` (#8655: the #7928 PR B claim). Tested against the `claims #n` line only. A list that runs on
 *  into a range or prose, `(members 1–8, …)`, `(member 3 and the rest …)`, `(members 1 pin, 4, 6)`, and one that does
 *  not open on an id, `(remaining members m1, m3)`, still block. `(item 1: …)` counts like `(member 1: …)` (#8977). */
const PAREN_MEMBERS = String.raw`\(\s*((?:members?|items?)\s+#?\d+(?:${JOIN}${ID})*)\s*[:)]`;
export const SCOPE_PAREN_RE = new RegExp(String.raw`\((?:PR\s+#?\w+|scope)\s*:\s*[^)\s]|${PAREN_MEMBERS}`, "i");
/** The claim-line prose scope `PR <X> = member 1` (#8655: c7333212755 on #7885, "PR A = member 1 (…). Members 2–8
 *  stay for later PRs."); several clauses (`PR A = m1, then PR B = m2`) all count. The id list must end cleanly
 *  (before `(` `.` `;` `:` `)` `—`, `, then`, or the line's end): `= members 1–8` and `= member 3 and the rest` still
 *  block. Tested against the `claims #n` line only. */
export const SCOPE_EQ_RE = new RegExp(String.raw`\bPR\s+#?\w+\s*=\s*((?:picks?|members?|m|r)\s*#?\d+(?:${JOIN}${ID})*)(?=\s*(?:[(.;:)—]|,\s*then\b|$))`, "gi");
const claimLine = (body, n) => String(body || "").split("\n").find((l) => claimRe(n).test(l)) || "";
/** A claim with member text BEFORE the dash, `claims #n <text> — <host>:<id>` (#9170: #7923's
 *  `claims #7923 m8 appearance-studio-ui.js deps bag — cursor:bc-…` read as owner "?" and blocked the batch). Only a
 *  `<host>:<id>` after the dash names the owner here, as in releaseRe. Returns {lead, owner} or null. Pure. */
export const claimHead = (body, n) => {
  const m = new RegExp(`^claims #${n}\\b[ \\t]+([^\\n—]*?)[ \\t]*—[ \\t]+([a-z][a-z-]*:[^\\s,;)]+)`, "m").exec(String(body || ""));
  return m && m[1] ? { lead: m[1], owner: m[2] } : null;
};
/** The member a claim's leading token names: `m8 …` → "8", `m4b remainder …` → "4" (sub-member of m4); null when the
 *  text before the dash does not open on an `m<k>` token. Such a claim is scoped to that member (#9170). Pure. */
export const leadMember = (body, n) => {
  const h = claimHead(body, n), m = h && /^m(\d+)[a-z]?(?![\w-])/i.exec(h.lead);
  return m ? String(Number(m[1])) : null;
};
/** Is this claim body scoped? Pure. */
export const isScoped = (body, n) => {
  const line = claimLine(body, n);
  return SCOPED_RE.test(body) || SCOPE_PAREN_RE.test(line) || [...line.matchAll(SCOPE_EQ_RE)].length > 0 || leadMember(body, n) !== null;
};
/** The member numbers a scoped claim names, as strings ("m1, m3 only" → ["1", "3"], "(PR A: R2, R4)" → ["2", "4"]);
 *  [] when unscoped or when the scope names no number. Pure. */
export const scopedMembers = (body, n) => {
  const ids = (t) => [...String(t).matchAll(new RegExp(ID, "gi"))].map((x) => String(Number(/\d+/.exec(x[0])[0])));
  const m = SCOPED_RE.exec(String(body || ""));
  if (m) return ids(m[0]);
  const line = claimLine(body, n);
  const p = /\((?:PR\s+#?\w+|scope)\s*:([^)]*)\)/i.exec(line) || new RegExp(PAREN_MEMBERS, "i").exec(line);
  if (p) return ids(p[1]);
  const eq = [...new Set([...line.matchAll(SCOPE_EQ_RE)].flatMap((e) => ids(e[1])))];
  if (eq.length) return eq;
  const lead = leadMember(body, n);
  return lead === null ? [] : [lead];
};
/** A member id as the claim grammar writes it: "m3", "3", "#3", "pick 3" → "3"; null when it names no number. Pure. */
export const memberKey = (k) => { const d = /\d+/.exec(String(k ?? "")); return d ? String(Number(d[0])) : null; };
/** The PR numbers a claim body names as `PR #<n>` (open-pr.mjs writes one into its own claim). Pure. */
export const claimPrs = (body) => [...String(body || "").matchAll(/\bPR\s+#(\d+)\b/g)].map((m) => Number(m[1]));
/** The lettered PRs a claim names as `PR <X>` ("PR A", "PR B2") on its `claims #n` line, the batch convention whose PR title ends
 *  `(#<issue> <X>)` (#8655: #7928 "PR B" → #8194 "… (#7928 B)"). Pure. */
export const claimTags = (body, n) => [...claimLine(body, n).matchAll(/\bPR\s+([A-Z]\d?)\b(?![-\w])/g)].map((m) => m[1]);
/** The tag a PR title carries for issue n: "… (#7928 B)" → "B"; null when none. Pure. */
export const titleTag = (title, n) => { const m = new RegExp(`\\(#${n}\\s+([A-Z]\\d?)\\)\\s*$`).exec(String(title || "")); return m ? m[1] : null; };
const LAUNCHING_RE = new RegExp(String.raw`\(launching\s+(claude|${FOREIGN_HOSTS.join("|")})\b[^)]*\)`, "i");
/** The host a launcher's claim hands the issue to: `claims #n — grok:DAD (launching cursor)` → "cursor"; null otherwise
 *  (#10802). Read on the claim line only. Pure. */
export const launchingHost = (body, n) => { const m = LAUNCHING_RE.exec(claimLine(body, n)); return m ? m[1].toLowerCase() : null; };
/** The host an owner token names: any Claude cloud spelling → "claude", else its `<host>:` prefix. Pure. */
export const ownerHost = (owner) => (isClaudeOwner(owner) ? "claude" : (/^([a-z][a-z-]*):/i.exec(ownerKey(owner))?.[1] || "").toLowerCase() || null);
/**
 * Walk the issue's comments in order: claims, scoped claims, releases. Pure.
 * Returns the BLOCKING claim (the oldest unscoped claim no later release voided) as {owner, url}, or null, plus
 * `scoped` (live scoped claims) and `released` (voided claims) for the log. `merged` (optional, a Set of PR numbers
 * the CALLER read as merged) voids a claim whose body names `PR #<n>` and every such PR is merged (#8471); `mergedTags`
 * (optional, a Set of lettered-PR tags whose `(#<issue> <X>)` PR merged) does the same for `PR <X>` on a claim that names
 * no `PR #<n>` (a numbered PR is the claim's own; its letter is then a label, #8655). A claim
 * naming no PR is never voided this way; a voided claim lands in `released` with `merged: [n… or X…]`. `member` (optional, #8502 row 9): a scoped claim then blocks when it
 * names that member. Each claim carries `at` (created_at) and `members`; `live` lists every live claim, oldest first.
 * `owner` (optional, #10802): a launcher's hop claim (`(launching <host>)`, `launching` on the claim) does not block a
 * caller on that host: the worker the launcher started adopts it without a release; any other caller still stands down.
 */
export const claimState = (comments, n, { merged, mergedTags, member = null, owner = null } = {}) => {
  const live = [], released = [];
  for (const c of comments || []) {
    const body = c.body || "";
    const rel = releaseRe(n).exec(body);
    if (rel) {
      for (let i = live.length - 1; i >= 0; i--) if (rel[1] ? sameOwner(live[i].owner, rel[1]) : !pendingLaunch(live[i].owner)) released.push(...live.splice(i, 1));
      continue;
    }
    const m = claimRe(n).exec(body);
    if (!m) continue;
    const claim = { owner: m[1] || claimHead(body, n)?.owner || "?", url: c.html_url || "", at: c.created_at || null, scoped: isScoped(body, n), members: scopedMembers(body, n), launching: launchingHost(body, n) };
    const prs = claimPrs(body), tags = claimTags(body, n);
    // A numbered `PR #m` is the claim's own PR and wins; its `PR <X>` letter is then only a label (#7928 PR A → #7990).
    const named = prs.length ? prs : tags, done = prs.length ? prs.map((p) => merged?.has(p)) : tags.map((t) => mergedTags?.has(t));
    if (done.length && done.every(Boolean)) released.push({ ...claim, merged: named });
    else live.push(claim);
  }
  const k = memberKey(member);
  const host = owner ? ownerHost(owner) : null;
  const hop = (x) => !!(x.launching && host && x.launching === host && !sameOwner(x.owner, owner));
  const blocks = (x) => !hop(x) && (!x.scoped || (k !== null && x.members.includes(k)));
  return { blocking: live.find(blocks) || null, scoped: live.filter((x) => x.scoped), released, live, hops: live.filter(hop) };
};
/** Read issue `n`'s claims before any write (steward §Lane 1): { issue, first } (first = the blocking claim, null or
 *  this owner's), or { code } after logging a refusal (1) or an API error (3). Shared by the open and --claim-only paths. */
export function readClaim(call, n, { member = null, owner = "", log, tag = "open-pr" }) {
  // Read the claim BEFORE any write: an older claim by another owner means stand down, with nothing opened.
  const issue = call(`issues/${n}`);
  if (issue.error) { log(`${tag}: reading issue #${n} failed: ${issue.error}`); return { code: 3 }; }
  let comments;
  try { comments = getAll(call, `issues/${n}/comments`); } catch (e) { log(`${tag}: reading #${n}'s comments failed: ${e.message}`); return { code: 3 }; }
  // A claim naming `PR #<m>` stops blocking once every such PR merged (#8471): read those PRs, keep claimState pure.
  const merged = new Set();
  for (const m of new Set(comments.filter((c) => claimRe(n).test(c.body || "")).flatMap((c) => claimPrs(c.body)))) {
    const r = call(`pulls/${m}`);
    if (r.error) { log(`${tag}: reading PR #${m} failed: ${r.error}`); return { code: 3 }; }
    if (r.json?.merged_at) merged.add(m);
  }
  // A claim naming a lettered `PR <X>` stops blocking once the issue's `(#<n> <X>)` PR merged (#8655): read the
  // issue's cross-referenced PRs (this repo's only) only when some claim names one.
  const mergedTags = new Set();
  if (comments.some((c) => claimRe(n).test(c.body || "") && claimTags(c.body, n).length)) {
    let tl;
    try { tl = getAll(call, `issues/${n}/timeline`); } catch (e) { log(`${tag}: reading #${n}'s timeline failed: ${e.message}`); return { code: 3 }; }
    for (const ev of tl) {
      const src = ev?.event === "cross-referenced" ? ev.source?.issue : null;
      const own = String(src?.html_url || "").startsWith(`https://github.com/${REPO}/pull/`);
      const tag = own && src.pull_request?.merged_at ? titleTag(src.title, n) : null;
      if (tag) mergedTags.add(tag);
    }
  }
  const state = claimState(comments, n, { merged, mergedTags, member, owner });
  for (const x of state.hops) log(`${tag}: claim by ${x.owner} ${x.url} is a launcher hop for ${x.launching} (adopted by ${owner}, not blocking)`);
  const first = state.blocking;
  for (const x of state.released) log(`${tag}: claim by ${x.owner} ${x.url} was ${x.merged ? `voided by merged PR ${x.merged.map((p) => (typeof p === "number" ? `#${p}` : p)).join(", ")}` : "released"} (not blocking)`);
  for (const x of state.scoped) if (x !== first) log(`${tag}: claim by ${x.owner} ${x.url} is scoped to named picks${x.members.length ? ` (m${x.members.join(", m")})` : ""} (not blocking ${member ? `m${member}` : "other members"})`);
  if (first && !sameOwner(first.owner, owner)) {
    log(`${tag} refused: #${n}${first.scoped ? ` m${member}` : ""} was claimed first by ${first.owner} ${first.url} — an older claim wins: stand down (steward §Lane 1); nothing opened`);
    return { code: 1 };
  }
  return { issue, first };
}
const currentBranch = () => gitTry(["branch", "--show-current"], { cwd: process.cwd() });
const currentHead = () => gitTry(["rev-parse", "HEAD"], { cwd: process.cwd() });
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function main(argv, { call = api, branchOf = currentBranch, headOf = currentHead, readFile = (f) => fs.readFileSync(f, "utf8"),
  readTemplate = () => fs.readFileSync(path.join(REPO_ROOT, TEMPLATE), "utf8"), now = Date.now(), env = process.env, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const a = parseArgs(argv, { values: ["--issue", "--title", "--body-file", "--branch", "--lane", "--owner", "--member", "--goal", "--plan", "--footer"], bools: ["--dry-run", "--body-init", "--no-issue"] });
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  const v = a.values, dry = a.flags.has("--dry-run"), init = a.flags.has("--body-init") || !v["--body-file"];
  // #9589 m2: --no-issue, or no --issue at all, opens the PR and its lane label and skips the claim.
  const noIssue = a.flags.has("--no-issue") || !("--issue" in v), n = noIssue ? null : v["--issue"];
  if (a.flags.has("--no-issue") && "--issue" in v) { log(`open-pr: --issue and --no-issue together\n${USAGE}`); return 1; }
  if (a.flags.has("--body-init") && v["--body-file"]) { log(`open-pr: --body-init and --body-file together\n${USAGE}`); return 1; }
  if (noIssue && "--member" in v) { log(`open-pr: --member needs --issue\n${USAGE}`); return 1; }
  if ((!noIssue && !/^\d{1,7}$/.test(n || "")) || !String(v["--title"] || "").trim()) { log(USAGE); return 1; }
  if (("--goal" in v || "--plan" in v) && v["--body-file"]) { log(`open-pr: --goal/--plan fill the default body, not a --body-file\n${USAGE}`); return 1; }
  const member = "--member" in v ? memberKey(v["--member"]) : null;
  if ("--member" in v && member === null) { log(`open-pr refused: --member ${v["--member"]} names no member number (e.g. 3 or m3)`); return 1; }
  const branch = v["--branch"] || branchOf();
  if (!branch || branch === DEPLOY) { log(`open-pr refused: branch ${branch || "(detached HEAD)"} — work on your own branch, never the deploy branch`); return 1; }
  // #13442 m3: no --lane reads the branch prefix (cursor/… → cursor, codex/… → codex, antigravity/… → antigravity), else claude.
  const lane = `lane:${v["--lane"] || (/^(cursor|codex|antigravity)\//.exec(branch)?.[1] ?? "claude")}`;
  if (!/^lane:(claude|cursor|codex|antigravity)$/.test(lane)) { log(`open-pr refused: --lane ${v["--lane"]} (claude, cursor, codex or antigravity)`); return 1; }
  const host = String(v["--footer"] ?? lane.slice("lane:".length)).trim().toLowerCase();
  if (!footerFor(host)) { log(`open-pr refused: --footer ${v["--footer"]} (one of ${Object.keys(FOOTER_HOSTS).join(", ")})`); return 1; }
  const owner = v["--owner"] ? ownerKey(v["--owner"]) : sessionOwner(env);
  let body;
  if (init) {
    let tpl;
    try { tpl = readTemplate(); } catch (e) { log(`open-pr: cannot read ${TEMPLATE}: ${e.message}`); return 1; }
    const r = initBody(tpl, { issue: n, member, head: headOf() || "", owner: owner || "", now, goal: v["--goal"] || "", plan: v["--plan"] || "" });
    if (r.error) { log(`open-pr refused: ${r.error}`); return 1; }
    body = r.body;
  } else {
    try { body = readFile(v["--body-file"]); } catch (e) { log(`open-pr: cannot read ${v["--body-file"]}: ${e.message}`); return 1; }
    // Fill only the Hand-off placeholders the file still has; the head is read only when one is there.
    body = fillBody(body, { head: HEAD_PH.test(body) ? headOf() || "" : "", owner: owner || "", now });
  }
  if (n && !refsIssue(body, n)) { log(`open-pr refused: the body has no \`Closes #${n}\` or \`Refs #${n}\` line (steward §Lane 2)`); return 1; }
  const why = bodyRefusal(body) || labelRefusal(lane);
  if (why) { log(`open-pr ${why}`); return 1; }
  if (dry) log(`open-pr --dry-run: body from ${init ? TEMPLATE : v["--body-file"]}:\n${body}`);

  let issue = null, first = null;
  if (noIssue) log("open-pr: no issue: the draft PR and its lane label only; no claim (#9589 m2)");
  else {
    const r = readClaim(call, n, { member, owner, log });
    if (r.code !== undefined) return r.code;
    ({ issue, first } = r);
  }

  const found = call(branchPrPath(branch, { owner: REPO.split("/")[0], perPage: 10, order: "state", encodeHead: "pair" }));
  if (found.error) { log(`open-pr: listing open PRs for ${branch} failed: ${found.error}`); return 3; }
  let pr = (found.json || [])[0];

  if (noIssue && !pr) {
    const code = takenLinks(call, body, { branch, owner, log });
    if (code !== null) return code;
  }
  // One PR per issue (#10649 3): another branch's open PR that already closes #<n> refuses before anything is opened.
  // A batch member's `Refs #<n>` PR does not close it, so sibling members still open side by side.
  if (!noIssue && !pr) {
    let open;
    try { open = getAll(call, "pulls?state=open"); } catch (e) { log(`open-pr: listing open PRs failed: ${e.message}`); return 3; }
    const dup = duplicateFor(open, n, branch);
    if (dup) {
      log(`open-pr refused: #${n} already has open PR #${dup.number} (${dup.head?.ref || "?"}) closing it ${dup.html_url || ""} — adopt or close that PR, never a second one; nothing opened`);
      return 1;
    }
  }
  if (pr) log(`open-pr: #${pr.number} is already open for ${branch}: ${pr.html_url} (not duplicated)`);
  else if (dry) log(`open-pr --dry-run: would open a draft PR ${branch} → ${DEPLOY}: ${v["--title"]}`);
  else {
    const r = call("pulls", { method: "POST", body: { title: v["--title"], head: branch, base: DEPLOY, body, draft: true } });
    if (r.error) { log(`open-pr: opening the PR failed: ${r.error} (is ${branch} pushed? \`git push -u origin ${branch}\`)`); return 3; }
    pr = r.json;
    log(`open-pr: opened draft #${pr.number}: ${pr.html_url}`);
  }

  const steps = [];
  if (pr && !labelsOf(pr).includes(lane)) steps.push([`label ${lane} on #${pr.number}`, () => call(`issues/${pr.number}/labels`, { method: "POST", body: { labels: [lane] } })]);
  if (!noIssue && !owner) log(`open-pr: no session id (CLAUDE_CODE_REMOTE_SESSION_ID); pass --owner <host>:<id> to claim #${n}`);
  else if (!noIssue) {
    const scope = member ? `\n\nScope: m${member} only` : "";
    if (!first) steps.push([`claim comment on #${n}${member ? ` (m${member})` : ""}`, () => call(`issues/${n}/comments`, { method: "POST", body: { body: withFooter(`claims #${n} — ${owner}${scope}${pr ? `\n\nPR #${pr.number}` : ""}`, host) } })]);
    if (!labelsOf(issue.json).includes("claimed")) steps.push([`label claimed on #${n}`, () => call(`issues/${n}/labels`, { method: "POST", body: { labels: ["claimed"] } })]);
  }
  for (const [what, run] of steps) {
    if (dry) { log(`open-pr --dry-run: would add ${what}`); continue; }
    const r = run();
    if (r.error) { log(`open-pr: ${what} failed: ${r.error}`); return 3; }
    log(`open-pr: ${what}`);
  }
  if (pr) log(pr.html_url);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
