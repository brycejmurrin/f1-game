#!/usr/bin/env node
// open-pr.mjs — open the session's DRAFT PR in one call: PR, lane label, issue claim (#8053 R3).
// @doc Opens the draft PR into the deploy branch, adds lane:claude, claims the issue; idempotent per branch.
// @section runner
// @skill steward
//
//   node tools/ci/open-pr.mjs --issue <n> --title "<title>" --body-file <file> [--branch <b>] [--lane claude] [--owner cloud:session_…] [--member <k>] [--dry-run]
//
// Skill steward §Open as one command. The body must carry `Closes #<n>` or `Refs #<n>` for the issue. If an open PR
// already has this branch as its head it is reported (its URL), never duplicated; the label and claim steps still
// run, each a no-op when already done. Then, under the Worker grant (AGENTS.md §Coordination): the `lane:<lane>`
// label on the PR, and on the issue the `claimed` label plus one `claims #<n> — <owner>` comment unless a claim
// comment exists. The claim is read FIRST: an older claim by another owner refuses before anything is opened
// (stand down, steward §Lane 1), unless a later `releases #<n>` voided it or it is scoped to named picks
// ("pick 8 only", "m1, m3 only"), which blocks only the members it names (#8252, #8502 row 9). With --member <k> the
// session works one member of an umbrella: a scoped claim on <k> refuses it, one on another member does not, and its
// own claim comment says `Scope: m<k> only` so it blocks no sibling. <owner> defaults to this
// cloud session (CLAUDE_CODE_REMOTE_SESSION_ID). Writes go through github-api.mjs, so lib/write-guard.mjs refuses what
// bash-guard.py would (a `decision:` body, an owner-only label). Exit: 0 opened or found, 1 refused / usage, 3 API error.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, DEPLOY, REPO } from "./github-api.mjs";
import { getAll, labelsOf } from "./lib/gh-rows.mjs";
import { bodyRefusal, labelRefusal, parseArgs, sessionOwner, withFooter } from "./lib/write-guard.mjs";

const USAGE = `usage: node tools/ci/open-pr.mjs --issue <n> --title <title> --body-file <file> [--branch <b>] [--lane claude|cursor|codex] [--owner <host>:<id>] [--member <k>] [--dry-run]
  Opens a DRAFT PR from the branch into ${DEPLOY}, adds lane:<lane>, claims the issue; an open PR for the branch is reported, not duplicated.
  --member <k>: claim only member k of an umbrella issue (the claim reads \`Scope: m<k> only\` and blocks no other member).`;

/** The body names the issue in a `Closes #n` / `Fixes #n` / `Resolves #n` / `Refs #n` line. Pure. */
export const refsIssue = (body, n) => new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?|refs?)\\s+#${n}\\b`, "i").test(String(body || ""));
/** A claim comment (skill steward §Lane 1). */
export const claimRe = (n) => new RegExp(`^claims #${n}\\b(?:\\s+—\\s+(\\S+))?`, "m");
/** A release comment: `releases #n` voids every earlier claim; `releases #n — <owner>` voids only that owner's (#8252). */
export const releaseRe = (n) => new RegExp(`^releases #${n}\\b(?:\\s+—\\s+(\\S+))?`, "m");
/** A claim that scopes itself to named picks or members ("pick 8 only", "members 1, 3 only") blocks only those. */
export const SCOPED_RE = /\b(?:picks?|members?|m)\s*#?\d+(?:\s*(?:,|and|&|\+|\/)\s*(?:m\s*)?#?\d+)*\s+only\b/i;
/** The member numbers a scoped claim names, as strings ("m1, m3 only" → ["1", "3"]); [] when unscoped. Pure. */
export const scopedMembers = (body) => {
  const m = SCOPED_RE.exec(String(body || ""));
  return m ? [...m[0].replace(/^\s*(?:picks?|members?|m)/i, "").matchAll(/\d+/g)].map((x) => String(Number(x[0]))) : [];
};
/** A member id as the claim grammar writes it: "m3", "3", "#3", "pick 3" → "3"; null when it names no number. Pure. */
export const memberKey = (k) => { const d = /\d+/.exec(String(k ?? "")); return d ? String(Number(d[0])) : null; };
/**
 * Walk the issue's comments in order: claims, scoped claims, releases. Pure.
 * Returns the BLOCKING claim as {owner, url, at, members}, or null: the oldest unscoped claim no later release
 * voided, or, when `member` is given, the oldest such claim scoped to that member. Plus `scoped` (live scoped
 * claims) and `released` (voided claims) for the log, and `live` (every live claim, oldest first).
 */
export const claimState = (comments, n, { member = null } = {}) => {
  const live = [], released = [];
  for (const c of comments || []) {
    const body = c.body || "";
    const rel = releaseRe(n).exec(body);
    if (rel) {
      for (let i = live.length - 1; i >= 0; i--) if (!rel[1] || live[i].owner === rel[1]) released.push(...live.splice(i, 1));
      continue;
    }
    const m = claimRe(n).exec(body);
    if (m) { const members = scopedMembers(body); live.push({ owner: m[1] || "?", url: c.html_url || "", at: c.created_at || null, scoped: members.length > 0, members }); }
  }
  const k = memberKey(member);
  const blocks = (x) => !x.scoped || (k !== null && x.members.includes(k));
  return { blocking: live.find(blocks) || null, scoped: live.filter((x) => x.scoped), released, live };
};
/** The blocking claim's owner ("?" when it names none), or null when nothing blocks. Pure. */
export const firstClaim = (comments, n) => claimState(comments, n).blocking;

const currentBranch = () => (spawnSync("git", ["branch", "--show-current"], { encoding: "utf8" }).stdout || "").trim();

export function main(argv, { call = api, branchOf = currentBranch, readFile = (f) => fs.readFileSync(f, "utf8"), env = process.env, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const a = parseArgs(argv, { values: ["--issue", "--title", "--body-file", "--branch", "--lane", "--owner", "--member"], bools: ["--dry-run"] });
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  const v = a.values, n = v["--issue"], dry = a.flags.has("--dry-run");
  if (!/^\d{1,7}$/.test(n || "") || !String(v["--title"] || "").trim() || !v["--body-file"]) { log(USAGE); return 1; }
  const branch = v["--branch"] || branchOf();
  if (!branch || branch === DEPLOY) { log(`open-pr refused: branch ${branch || "(detached HEAD)"} — work on your own branch, never the deploy branch`); return 1; }
  const lane = `lane:${v["--lane"] || "claude"}`;
  if (!/^lane:(claude|cursor|codex)$/.test(lane)) { log(`open-pr refused: --lane ${v["--lane"]} (claude, cursor or codex)`); return 1; }
  let body;
  try { body = readFile(v["--body-file"]); } catch (e) { log(`open-pr: cannot read ${v["--body-file"]}: ${e.message}`); return 1; }
  if (!refsIssue(body, n)) { log(`open-pr refused: the body has no \`Closes #${n}\` or \`Refs #${n}\` line (steward §Lane 2)`); return 1; }
  const why = bodyRefusal(body) || labelRefusal(lane);
  if (why) { log(`open-pr ${why}`); return 1; }
  const owner = v["--owner"] || sessionOwner(env);
  const member = "--member" in v ? memberKey(v["--member"]) : null;
  if ("--member" in v && member === null) { log(`open-pr refused: --member ${v["--member"]} names no member number (e.g. 3 or m3)`); return 1; }

  // Read the claim BEFORE any write: an older claim by another owner means stand down, with nothing opened.
  const issue = call(`issues/${n}`);
  if (issue.error) { log(`open-pr: reading issue #${n} failed: ${issue.error}`); return 3; }
  let comments;
  try { comments = getAll(call, `issues/${n}/comments`); } catch (e) { log(`open-pr: reading #${n}'s comments failed: ${e.message}`); return 3; }
  const state = claimState(comments, n, { member }), first = state.blocking;
  for (const x of state.released) log(`open-pr: claim by ${x.owner} ${x.url} was released (not blocking)`);
  for (const x of state.scoped) if (x !== first) log(`open-pr: claim by ${x.owner} ${x.url} is scoped to m${x.members.join(", m")} (not blocking ${member ? `m${member}` : "other members"})`);
  if (first && first.owner !== owner) {
    log(`open-pr refused: #${n}${first.scoped ? ` m${member}` : ""} was claimed first by ${first.owner} ${first.url} — an older claim wins: stand down (steward §Lane 1); nothing opened`);
    return 1;
  }

  const found = call(`pulls?state=open&head=${encodeURIComponent(`${REPO.split("/")[0]}:${branch}`)}&per_page=10`);
  if (found.error) { log(`open-pr: listing open PRs for ${branch} failed: ${found.error}`); return 3; }
  let pr = (found.json || [])[0];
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
  if (!owner) log(`open-pr: no session id (CLAUDE_CODE_REMOTE_SESSION_ID); pass --owner <host>:<id> to claim #${n}`);
  else {
    const scope = member ? `\n\nScope: m${member} only` : "";
    if (!first) steps.push([`claim comment on #${n}${member ? ` (m${member})` : ""}`, () => call(`issues/${n}/comments`, { method: "POST", body: { body: withFooter(`claims #${n} — ${owner}${scope}${pr ? `\n\nPR #${pr.number}` : ""}`) } })]);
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
