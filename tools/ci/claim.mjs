#!/usr/bin/env node
// claim.mjs — claim an issue in one call: the §Lane 1 checks, then the `claims` comment and the `claimed` label.
// @doc Claims an issue before any edit: refuses an older claim or another open PR closing it, then comment + label.
// @section runner
// @skill steward
//
//   node tools/ci/claim.mjs <n> [--owner <host>:<id>] [--member <k>] [--footer claude|cursor|codex|grok] [--dry-run]
//
// Skill steward §Lane 1 as one command (retro #13082 C script #1: 39 sessions hand-made the comment + label pair).
// Reads first, writes nothing on a refusal: the issue must be an open issue (a PR is adopted, `gh-body.mjs --adopt`);
// an older live claim by another owner refuses (open-pr.mjs readClaim: releases, scoped claims, merged PRs and
// launcher hops as open-pr reads them); an open PR on another branch that closes #<n> refuses (adopt that PR,
// never a second one, #10649). Then, each a no-op when already done: one `claims #<n> — <owner>` comment
// (`Scope: m<k> only` with --member) and the `claimed` label. open-pr.mjs later finds this claim as this owner's
// and posts no second one. <owner> defaults to this cloud session (CLAUDE_CODE_REMOTE_SESSION_ID).
// Exit: 0 claimed or already yours, 1 refused / usage, 3 API error.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { getAll, labelsOf } from "./lib/gh-rows.mjs";
import { FOOTER_HOSTS, footerFor, ownerKey, parseArgs, sessionOwner, withFooter } from "./lib/write-guard.mjs";
import { duplicateFor, memberKey, readClaim } from "./open-pr.mjs";
import { gitTry } from "../lib/git-run.mjs";

const USAGE = `usage: node tools/ci/claim.mjs <n> [--owner <host>:<id>] [--member <k>] [--footer claude|cursor|codex|grok] [--dry-run]
  Claims issue #<n> before any edit (steward §Lane 1): refuses an older claim or an open PR closing it, then posts
  \`claims #<n> — <owner>\` and adds \`claimed\`. A PR is adopted, not claimed: gh-body.mjs --adopt --pr <n> --lease 4h.`;

const currentBranch = () => gitTry(["branch", "--show-current"], { cwd: process.cwd() });

export function main(argv, { call = api, branchOf = currentBranch, env = process.env, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const args = [...argv];
  const pos = /^#?\d{1,7}$/.test(args[0] || "") ? args.shift().replace("#", "") : null;
  const a = parseArgs(args, { values: ["--issue", "--owner", "--member", "--footer"], bools: ["--dry-run"] });
  if (a.error) { log(`claim: ${a.error}\n${USAGE}`); return 1; }
  const v = a.values, dry = a.flags.has("--dry-run");
  if (pos && "--issue" in v && v["--issue"] !== pos) { log(`claim: #${pos} and --issue ${v["--issue"]} disagree\n${USAGE}`); return 1; }
  const n = pos || v["--issue"];
  if (!/^\d{1,7}$/.test(n || "")) { log(USAGE); return 1; }
  const member = "--member" in v ? memberKey(v["--member"]) : null;
  if ("--member" in v && member === null) { log(`claim refused: --member ${v["--member"]} names no member number (e.g. 3 or m3)`); return 1; }
  const host = String(v["--footer"] ?? "claude").trim().toLowerCase();
  if (!footerFor(host)) { log(`claim refused: --footer ${v["--footer"]} (one of ${Object.keys(FOOTER_HOSTS).join(", ")})`); return 1; }
  const owner = v["--owner"] ? ownerKey(v["--owner"]) : sessionOwner(env);
  if (!owner || !/^[a-z][a-z-]*:\S+$/i.test(owner)) { log(`claim refused: no owner: pass --owner <host>:<id> (no CLAUDE_CODE_REMOTE_SESSION_ID here)`); return 1; }

  const r = readClaim(call, n, { member, owner, log, tag: "claim" });
  if (r.code !== undefined) return r.code;
  const { issue, first } = r;
  if (issue.json?.pull_request) { log(`claim refused: #${n} is a PR — adopt it: node tools/ci/gh-body.mjs --adopt --pr ${n} --lease 4h`); return 1; }
  if (issue.json?.state === "closed") { log(`claim refused: #${n} is closed — nothing to claim (reopen it only with evidence it is not fixed)`); return 1; }

  let open;
  try { open = getAll(call, "pulls?state=open"); } catch (e) { log(`claim: listing open PRs failed: ${e.message}`); return 3; }
  const dup = duplicateFor(open, n, branchOf() || "");
  if (dup) {
    log(`claim refused: #${n} already has open PR #${dup.number} (${dup.head?.ref || "?"}) closing it ${dup.html_url || ""} — adopt that PR (gh-body.mjs --adopt --pr ${dup.number} --lease 4h), never a second one; nothing written`);
    return 1;
  }

  const steps = [];
  const scope = member ? `\n\nScope: m${member} only` : "";
  if (!first) steps.push([`claim comment on #${n}${member ? ` (m${member})` : ""}`, () => call(`issues/${n}/comments`, { method: "POST", body: { body: withFooter(`claims #${n} — ${owner}${scope}`, host) } })]);
  else log(`claim: #${n} is already claimed by this owner ${first.url} (no second comment)`);
  if (!labelsOf(issue.json).includes("claimed")) steps.push([`label claimed on #${n}`, () => call(`issues/${n}/labels`, { method: "POST", body: { labels: ["claimed"] } })]);
  for (const [what, run] of steps) {
    if (dry) { log(`claim --dry-run: would add ${what}`); continue; }
    const w = run();
    if (w.error) { log(`claim: ${what} failed: ${w.error}`); return 3; }
    log(`claim: ${what}`);
  }
  log(`claim: #${n} is yours (${owner}); next: edit, commit, push, then open-pr.mjs --issue ${n} (it reuses this claim)`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
