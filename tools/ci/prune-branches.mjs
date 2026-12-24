#!/usr/bin/env node
// prune-branches.mjs — delete remote branches that are already merged into the deploy branch.
// @doc Lists or deletes merged/absorbed branches with no open PR; --also verdicts are archived to refs/archive/* first.
// Full description: Lists, or with --apply deletes, every remote branch that is merged (an ancestor of the deploy branch, or exactly a merged PR's head) or absorbed (branch-audit.mjs: a dry merge changes nothing), or whose audit verdict is opted into with --also (archived first to refs/archive/<branch>), that has no open pull request and has been quiet for --min-age-days, plus legacy claude/claims/* markers (the claims board, retired 2026-10-27) quiet for a day; the deploy and default branches, gh-pages and --keep patterns are never touched. Writes the branch-audit report. The workflow .github/workflows/prune-branches.yml runs it with the repo token.
// @skill steward
//
// WHY A WORKFLOW AND NOT AN AGENT. The remote containers' git proxy refuses
// ref deletion over both git and the REST API (403, measured 2026-09-22 and
// again 2026-10-01; recorded in the retired who-is-on-it.mjs), and 475 branches had piled up. The
// Actions token can delete a ref with `contents: write`
// (https://docs.github.com/en/rest/git/refs#delete-a-reference), so the
// deletion runs there and an agent dispatches it.
//
// WHAT IS PRUNABLE — all of these, or the branch is kept with a reason:
//   * it is MERGED: its tip is an ancestor of the deploy branch, OR its tip is
//     exactly the head commit of a pull request MERGED INTO THE BASE (--prs; covers a PR
//     whose commits reached the deploy branch by squash or a rewritten
//     history), OR branch-audit.mjs calls it ABSORBED (a dry merge into the
//     deploy branch changes nothing). Nothing on any of them is lost;
//   * or its branch-audit verdict is one a person opted into with --also
//     (superseded, post-merge, pr-closed, no-history, unmerged) after reading
//     the report. Such a branch may hold work deploy lacks, so --apply first
//     pushes its tip to refs/archive/<branch> (archiveRefs) and deletes it
//     only once that ref landed. refs/archive/* is outside what a clone or a
//     plain fetch downloads (refs/heads/* and tags), so archives cost nobody a
//     byte; `git ls-remote origin 'refs/archive/*'` lists them and
//     `git fetch origin refs/archive/<branch> && git push origin
//     FETCH_HEAD:refs/heads/<branch>` brings one back (an agent container may
//     push refs/heads/claude/* only). GitHub refuses the Actions token a
//     non-tag ref at a commit that touches .github/workflows/, so such a
//     branch is archived as the TAG archive/<branch> instead (archiveFallback;
//     `git fetch origin tag archive/<branch>` restores it). Tags under refs/tags/archive/ — where
//     the first archive run (2026-10-02, 81 branches) put them — are moved
//     there by every --apply (migrateTagRefs);
//   * no OPEN pull request has it as its head;
//   * its last commit is at least --min-age-days old (a just-merged branch
//     someone is still about to push a follow-up to is left alone);
//   * it is not the deploy branch, the default branch, gh-pages or a --keep match.
// CLAIMS BRANCHES (claude/claims/*, left by who-is-on-it.mjs, retired 2026-10-27 with
// the claims board; claims are now an issue comment + the `claimed` label) are never
// merged — they are empty-tree markers — and are pruned on age alone: who-is-on-it called a
// claim stale after STALE_MIN (2 h), so one quiet for a day (or --min-age-days,
// if longer) is either released or abandoned. 182 had piled up by 2026-10-01.
// Dry run by default: the list is the output, and --apply is the only path
// that deletes anything.
//
// Usage (in a full clone, every remote branch fetched):
//   node tools/ci/prune-branches.mjs [--base <branch>] [--min-age-days N]
//        [--keep <regex>] [--prs <json>] [--runs <json>] [--also <verdicts>]
//        [--report <md>] [--json <file>] [--default <branch>] [--only <regex>]
//        [--preset cursor|fleet] [--apply]
// --only <regex>: consider only branch names that match; every other branch is kept ("--only").
// --preset cursor (R10 E10, #13426: 381 stale cursor/* branches, cloned by every CI checkout): --only ^cursor/,
// --also pr-closed,unmerged,superseded, --min-age-days 7. An explicit flag overrides the preset's value. The
// lossy verdicts are archived first (refs/archive/<branch>) as always. WEEKLY: the orchestrator dispatches
// prune-branches.yml each Monday with apply, min_age_days 7, also "pr-closed,unmerged,superseded" and keep
// "^(?!cursor/)" (the workflow's inputs spell the preset; the keep lookahead is --only ^cursor/); target: cursor/*
// at 60 or fewer.
// --preset fleet (#13992, #13186 M8: 13 fleet-claims/* and 5 handover/* heads left on the remote): the cursor
// preset's verdicts and age over --only ^(fleet-claims|handover)/. The orchestrator runs it once; nothing schedules it.
// --prs: `gh pr list --state all --json number,state,headRefName,headRefOid,
// baseRefName,title,mergedAt,closedAt,createdAt` — open heads are kept, merged heads are
// merged. --runs: `gh run list --json headSha,conclusion,status,workflowName,
// createdAt`, the report's CI column. (--open-heads / --merged-heads, plain
// line files, still work.) Without a PR list the tool refuses --apply: an
// unknown PR set is not an empty one.
import { gitOut, gitRun } from "../lib/git-run.mjs";
import fs from "node:fs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { audit, indexPrs, indexRuns, inSurvey, parseRefs, readJson, renderMarkdown, surveyScope, SURVEY_QUIET_HOURS, VERDICTS } from "./branch-audit.mjs";

export { parseRefs };
// The branch-audit verdicts --also may opt into. "absorbed" is always on: merging
// such a branch changes nothing, so deleting it loses nothing. The rest are
// judgement calls and need a person to tick them.
const OPT_IN = ["superseded", "post-merge", "pr-closed", "no-history", "unmerged"];
// Reasons that lose nothing on delete; every other reason is archived first.
const LOSSLESS = new Set(["merged", "absorbed", "expired claim"]);
const ARCHIVE_PREFIX = "refs/archive/";
const OLD_ARCHIVE_TAGS = "refs/tags/archive/";

/** refs/tags/archive/<b> lines (for-each-ref `%(objectname) %(refname)`) ->
 *  { push: ["<sha>:refs/archive/<b>"], tags: ["refs/tags/archive/<b>"] }. */
export function migrateTagRefs(text) {
  const push = [], tags = [];
  for (const line of String(text).split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref || !ref.startsWith(OLD_ARCHIVE_TAGS)) continue;
    push.push(`${sha}:${ARCHIVE_PREFIX}${ref.slice(OLD_ARCHIVE_TAGS.length)}`);
    tags.push(ref);
  }
  return { push, tags };
}

/** The `<sha>:refs/archive/<branch>` refspecs to push before deleting:
 *  one per pruned branch whose reason is not LOSSLESS. shaOf(name) -> sha. */
/** `git push --porcelain` stdout -> Set of destination refs that landed
 *  (flags ' ', '+', '*', '-', '='; '!' is rejected). */
export function landedRefs(stdout) {
  const out = new Set();
  for (const line of String(stdout || "").split("\n")) {
    const m = /^([ +*\-=!])\t([^\t]*)\t/.exec(line);
    if (!m || m[1] === "!") continue;
    const to = m[2].slice(m[2].indexOf(":") + 1);
    out.add(to);
  }
  return out;
}

/** The refs/archive pushes that did not land, retargeted to refs/tags/archive/. */
export function archiveFallback(specs, landed) {
  return specs.filter((s) => !landed.has(s.slice(s.indexOf(":") + 1)))
    .map((s) => s.replace(":" + ARCHIVE_PREFIX, ":" + OLD_ARCHIVE_TAGS));
}

export function archiveRefs(prune, reasons, shaOf) {
  return prune.filter((n) => !LOSSLESS.has(reasons.get(n))).map((n) => `${shaOf(n)}:${ARCHIVE_PREFIX}${n}`);
}

export const DEPLOY = DEPLOY_BRANCH;
// gh-pages, the claims board branch (retired 2026-10-27, kept as history) and phone-shots (the orphan branch
// of issue screenshots the retired phone-shots.yml filled, #5246, #6536) and claude/codex-admission-ledger (the launch
// reservations, codex-admission.mjs, #14153): state that is never merged and must never be audited away.
export const ALWAYS_KEEP = [/^gh-pages$/, /^claude\/claims-board$/, /^phone-shots$/, /^claude\/codex-admission-ledger$/];
export const CLAIMS = /^claude\/claims\//;
/** Named flag sets (--preset). Each value is a default an explicit flag overrides. */
export const PRESETS = {
  cursor: { "--only": "^cursor/", "--also": "pr-closed,unmerged,superseded", "--min-age-days": "7" },
  fleet: { "--only": "^(fleet-claims|handover)/", "--also": "pr-closed,unmerged,superseded", "--min-age-days": "7" },
};

/** argv with a --preset's flags filled in where the caller gave none; null for an unknown preset. Pure. */
export function applyPreset(argv) {
  const i = argv.indexOf("--preset");
  if (i < 0) return argv;
  const p = PRESETS[argv[i + 1]];
  if (!p) return null;
  const out = argv.filter((_, j) => j !== i && j !== i + 1);
  for (const [flag, val] of Object.entries(p)) if (!out.includes(flag)) out.push(flag, val);
  return out;
}
const CLAIM_MIN_DAYS = 1;

/** Decide, per branch, prune or keep. Pure: git and the clock come in.
 *  branches: [{ name, sha, time }] (time = committer unix seconds).
 *  isMerged(sha) -> boolean; openHeads: Set of branch names; verdicts: Map(name ->
 *  branch-audit verdict) and allow: the verdicts that may be pruned when not merged.
 *  reasons: Map(name -> why it goes). */
export function selectPrunable(branches, { base = DEPLOY, defaultBranch = null, openHeads = new Set(), keep = null,
  minAgeDays = 1, now = Math.floor(Date.now() / 1000), isMerged, mergedHeads = new Map(), verdicts = new Map(), allow = new Set(["absorbed"]),
  only = null }) {
  const quiet = (b, days) => Number.isFinite(b.time) && now - b.time >= days * 86400;
  const prune = [], kept = [], reasons = new Map();
  for (const b of branches) {
    let why = null;
    if (b.name === base) why = "deploy branch";
    else if (defaultBranch && b.name === defaultBranch) why = "default branch";
    else if (ALWAYS_KEEP.some((re) => re.test(b.name))) why = "protected name";
    else if (keep && keep.test(b.name)) why = "--keep";
    else if (only && !only.test(b.name)) why = "--only";
    else if (openHeads.has(b.name)) why = "open PR";
    else if (CLAIMS.test(b.name)) why = quiet(b, Math.max(minAgeDays, CLAIM_MIN_DAYS)) ? null : "live claim";
    else if (!quiet(b, minAgeDays)) why = "recent";
    else if (!isMerged(b.sha) && !(mergedHeads.get(b.name) || new Set()).has(b.sha)) {
      const v = verdicts.get(b.name);
      if (v && allow.has(v)) reasons.set(b.name, v);
      else why = v ? v : "not merged";
    }
    if (why) kept.push({ name: b.name, why });
    else { prune.push(b.name); if (!reasons.has(b.name)) reasons.set(b.name, CLAIMS.test(b.name) ? "expired claim" : "merged"); }
  }
  prune.sort();
  return { prune, kept, reasons };
}

/** `<branch>\t<sha>` lines (merged PR heads) -> Map(branch -> Set(sha)). */
export function parseHeads(text) {
  const m = new Map();
  for (const line of String(text).split("\n")) {
    const [name, sha] = line.trim().split("\t");
    if (!name || !sha) continue;
    if (!m.has(name)) m.set(name, new Set());
    m.get(name).add(sha);
  }
  return m;
}

function arg(argv, flag, dflt) {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
}

export function main(rawArgv = process.argv.slice(2)) {
  const argv = applyPreset(rawArgv);
  if (!argv) { console.error(`prune-branches: --preset takes ${Object.keys(PRESETS).join(", ")}`); return 2; }
  const git = (...a) => gitOut(a, { cwd: process.cwd(), trim: false });
  const base = arg(argv, "--base", DEPLOY);
  const minAgeDays = Number(arg(argv, "--min-age-days", "1"));
  const keepSrc = arg(argv, "--keep", "");
  const onlySrc = arg(argv, "--only", "");
  const headsFile = arg(argv, "--open-heads", null);
  const prsFile = arg(argv, "--prs", null);
  const apply = argv.includes("--apply");
  const also = (arg(argv, "--also", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const bad = also.filter((v) => !OPT_IN.includes(v));
  if (bad.length) { console.error(`prune-branches: --also takes ${OPT_IN.join(", ")}; not ${bad.join(", ")}`); return 2; }
  if (!Number.isFinite(minAgeDays) || minAgeDays < 0) { console.error("prune-branches: --min-age-days must be a number >= 0"); return 2; }
  if (apply && !headsFile && !prsFile) { console.error("prune-branches: --apply needs --prs or --open-heads (an unknown PR set is not an empty one)"); return 2; }
  const prs = indexPrs(readJson(prsFile));
  const openHeads = new Set(headsFile ? fs.readFileSync(headsFile, "utf8").split("\n").map((s) => s.trim()).filter(Boolean) : []);
  const mergedHeads = new Map();
  for (const [name, p] of prs) {
    if (p.state === "open") openHeads.add(name);
    if (p.state === "merged" && p.base === base && p.headSha) mergedHeads.set(name, new Set([p.headSha]));
  }
  const mergedFile = arg(argv, "--merged-heads", null);
  for (const [n, set] of parseHeads(mergedFile ? fs.readFileSync(mergedFile, "utf8") : "")) mergedHeads.set(n, new Set([...(mergedHeads.get(n) || []), ...set]));
  const baseRef = "refs/remotes/origin/" + base;
  try { git("rev-parse", "--verify", "--quiet", baseRef); } catch (_) { console.error(`prune-branches: ${baseRef} not found — fetch every branch first`); return 2; }
  const branches = parseRefs(git("for-each-ref", "--format=%(refname)\t%(objectname)\t%(committerdate:unix)", "refs/remotes/origin"));
  // THE AUDIT (branch-audit.mjs): every branch that is not a claims marker gets
  // a verdict. It is the report, and its "absorbed" verdict is a prune rule.
  // The audit surveys only branches with no PR ever (or one closed unmerged
  // --quiet-hours ago) and no commit for --quiet-hours (default 48;
  // branch-audit.mjs inSurvey). --audit-all widens it.
  const quietHours = Number(arg(argv, "--quiet-hours", String(SURVEY_QUIET_HOURS)));
  const auditAll = argv.includes("--audit-all");
  const rows = argv.includes("--no-audit") ? [] : audit(branches, { base, prs, runs: indexRuns(readJson(arg(argv, "--runs", null))), minAgeDays,
    skip: (n) => CLAIMS.test(n), survey: auditAll ? null : (b) => inSurvey(b, { prs, quietHours }) });
  const verdicts = new Map(rows.map((r) => [r.name, r.verdict]));
  const ancestor = new Map(rows.map((r) => [r.sha, r.ancestor]));
  const isMerged = (sha) => {
    if (ancestor.has(sha)) return ancestor.get(sha);
    try { git("merge-base", "--is-ancestor", sha, baseRef); return true; } catch (_) { return false; }
  };
  const { prune, kept, reasons } = selectPrunable(branches, {
    base, defaultBranch: arg(argv, "--default", null), openHeads, keep: keepSrc ? new RegExp(keepSrc) : null, only: onlySrc ? new RegExp(onlySrc) : null, minAgeDays, isMerged, mergedHeads,
    verdicts, allow: new Set(["absorbed", ...also]),
  });
  if (arg(argv, "--report", null)) fs.writeFileSync(arg(argv, "--report"), renderMarkdown(rows, base, { scope: auditAll ? "" : surveyScope(quietHours) }));
  if (arg(argv, "--json", null)) fs.writeFileSync(arg(argv, "--json"), JSON.stringify(rows, null, 1));
  const count = (list, key) => { const t = {}; for (const x of list) { const k = key(x); t[k] = (t[k] || 0) + 1; } return Object.entries(t).map(([k, n]) => `${n} ${k}`).join(", ") || "none"; };
  console.log(`prune-branches: ${branches.length} remote branches; ${prune.length} prunable (${count(prune, (n) => reasons.get(n))}; no open PR, quiet ${minAgeDays}+ days)`);
  console.log("kept: " + count(kept, (k) => k.why));
  if (also.length) console.log("opted in: " + also.map((v) => `${v} (${VERDICTS[v]})`).join("; "));
  for (const n of prune) console.log(`${apply ? "delete" : "would delete"} ${n}  [${reasons.get(n)}]`);
  if (!apply) { console.log("= prune dry-run " + prune.length); return 0; }
  // Per-ref results (`git push --porcelain`), never per batch: GitHub refuses
  // ONE ref of a batch and lands the rest. Measured 2026-10-03 (run
  // 37086262369): the Actions token may not create a non-tag ref at a commit
  // that changes .github/workflows/ ("refusing to allow a GitHub App to create
  // or update workflow ... without `workflows` permission"), so 71 of 81 moves
  // to refs/archive/* were refused while tags at the same commits are not.
  // Such a branch is archived as a tag instead (archiveFallback).
  const pushRefs = (specs, expected = new Map()) => {
    const landed = new Set();
    for (let i = 0; i < specs.length; i += 50) {
      const batch = specs.slice(i, i + 50);
      const leases = batch.filter((s) => s.startsWith(":")).map((s) => {
        const ref = s.slice(1);
        return `--force-with-lease=${ref}:${expected.get(ref)}`;
      });
      const r = gitRun(["push", "--porcelain", ...leases, "origin", ...batch], { cwd: process.cwd(), trim: false });
      for (const ref of landedRefs(r.out)) landed.add(ref);
      if (leases.length) {
        for (const line of r.out.split("\n")) if (line.startsWith("!\t")) console.error(line);
      }
      if (r.code !== 0) process.stderr.write(r.err.split("\n").filter((l) => /rejected|error/.test(l)).slice(0, 5).join("\n") + "\n");
    }
    return landed;
  };
  // MIGRATE the first run's archive TAGS to refs/archive/* (tags download with
  // every clone). A tag is deleted only once its refs/archive copy landed.
  gitRun(["fetch", "--quiet", "origin", `+${OLD_ARCHIVE_TAGS}*:${OLD_ARCHIVE_TAGS}*`], { cwd: process.cwd(), stdio: "inherit" });   // none yet: a no-op
  const old = migrateTagRefs(git("for-each-ref", "--format=%(objectname) %(refname)", OLD_ARCHIVE_TAGS));
  if (old.push.length) {
    const moved = pushRefs(old.push);
    const expectedTags = new Map(old.tags.map((t, i) => [t, old.push[i].split(":")[0]]));
    const drop = old.tags.filter((t) => moved.has(ARCHIVE_PREFIX + t.slice(OLD_ARCHIVE_TAGS.length)));
    const removed = pushRefs(drop.map((t) => ":" + t), expectedTags);
    console.log(`moved ${removed.size} of ${old.tags.length} archive tags to ${ARCHIVE_PREFIX}; ${old.tags.length - removed.size} stay tags (refused)`);
  }
  // ARCHIVE FIRST: a lossy prune is deleted only after its archive landed —
  // refs/archive/<b>, or the tag archive/<b> when GitHub refused that.
  const shaOf = new Map(branches.map((b) => [b.name, b.sha]));
  const refs = archiveRefs(prune, reasons, (n) => shaOf.get(n));
  const first = pushRefs(refs);
  const retry = archiveFallback(refs, first);
  const second = retry.length ? pushRefs(retry) : new Set();
  const unarchived = new Set(refs.map((r) => r.slice(r.indexOf(ARCHIVE_PREFIX) + ARCHIVE_PREFIX.length))
    .filter((n) => !first.has(ARCHIVE_PREFIX + n) && !second.has(OLD_ARCHIVE_TAGS + n)));
  if (unarchived.size) console.error(`prune-branches: ${unarchived.size} could not be archived — those branches are kept`);
  if (refs.length) console.log(`archived ${refs.length - unarchived.size} (${first.size} as ${ARCHIVE_PREFIX}<branch>, ${second.size} as tags)`);
  const doomed = prune.filter((n) => !unarchived.has(n));
  const expected = new Map(doomed.map((n) => ["refs/heads/" + n, shaOf.get(n)]));
  const deleted = pushRefs([...expected.keys()].map((ref) => ":" + ref), expected);
  const failed = prune.length - deleted.size;
  console.log(`= prune deleted ${deleted.size} failed ${failed}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("prune-branches.mjs")) process.exitCode = main();
