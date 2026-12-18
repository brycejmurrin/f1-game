#!/usr/bin/env node
// sync-pr.mjs — catch an open PR branch up to the deploy tip (2026-09-16).
// @doc Syncs a PR branch to the deploy tip (fetch, merge, verify). Without --push: no push, HEAD left on sync-pr-<branch>.
// @skill check-changes
//
//   node tools/ci/sync-pr.mjs <branch> --plan   # print the plan, run nothing
//   node tools/ci/sync-pr.mjs <branch>          # fetch, merge, verify, leave the result on a local branch
//   node tools/ci/sync-pr.mjs <branch> --push   # same, then push to origin/<branch>
//   node tools/ci/sync-pr.mjs <branch> --verify=none|fast|full   # default fast = tooling-fast --changed; full = the whole floor
//   node tools/ci/sync-pr.mjs <branch> --force-clean-behind     # sync although needs-sync.mjs says `no`
//   node tools/ci/sync-pr.mjs <branch> --onto-red-tip           # sync although needs-sync says `tip-red` (the deploy:red fixer only, #5425)
//   node tools/ci/sync-pr.mjs <branch> --resume --from=<stage>   # re-verify the kept sync-pr-<branch>
//   node tools/ci/sync-pr.mjs <branch> --leave-conflict          # on real conflicts: hand back the merge in progress on <branch>
//   node tools/ci/sync-pr.mjs --resolve=ours|theirs|union <path>…  # on a merge in progress: every hunk of <path> takes that side, then git add
//   node tools/ci/sync-pr.mjs --show-hand [<path>…]                # on a merge in progress: both sides of each HAND hunk + the one cure command
//   node tools/ci/sync-pr.mjs --take-tip <path>…                   # on a merge in progress: the tip's file where the branch only re-wrapped it
//   node tools/ci/sync-pr.mjs <branch> --stop                    # stop that branch's running sync (whole process tree; no pkill -f)
//   node tools/ci/sync-pr.mjs <branch> --override-train          # sync a car of an open train/ PR (orchestrator only; exit 7 without it)
//   --wait-load=<min>  wait up to N min (default 9, max 590 s) for loadavg < max(2.8, 0.7 x cores) (0 = refuse at once)
//
// STAGED, TIMED, DIFF-AWARE VERIFY (#2186, 2026-10-15). It ran tooling-fast at
// --jobs=1 and EVERY ci.yml node suite (game-vm-a/b1/b2, vm-page, node-slow …)
// serially with no timeout, whatever the diff — and outran a 30-min background
// ceiling, which kills the task with no marker. Now: tooling-fast --jobs=3; the
// node suites node-plan.mjs skips for the branch's OWN diff (tip...HEAD) are
// skipped by name in `fast` (the default; CI re-gates the pushed head anyway);
// `full` runs them all; `none` only after a clean merge that regenerated
// nothing. Each stage has a timeout, and a stopped stage prints the resume
// command. `--push` checks that the remote branch has not moved, then pushes;
// the former queue-depth push hold was retired on 2026-10-16.
//
// WHY THIS EXISTS: an open PR sits for hours while the deploy branch keeps
// moving (other sessions land commits continuously), so its branch drifts and
// needs re-syncing more than once before it can merge — each round costs a
// fetch, a merge, a re-verify and (if it goes well) a push. deploy.mjs already
// carries the rules for the ROUTINE case of that merge: a conflict confined to
// files this repo GENERATES (the index.html shell, ratchets.json, package.json,
// tools/README.md, docs/agent-output/catalog.json) is not a disagreement to referee, it is a stale derived
// value to re-derive. This script reuses that exact logic instead of
// duplicating it, and reuses the same verification (tooling-fast + the Pages
// gate's node suites + touched-circuit checks) before it will push anywhere.
//
// WHAT THIS IS NOT: a general conflict resolver. A conflict in hand-written
// content — two features' prose landing in the same help-sheet paragraph, a
// priority table two PRs both touched, a ratchet whose FORM (not just its
// number) changed — is exactly what deploy.mjs's own cureableConflicts()
// refuses to guess at, and this script inherits that refusal. Expect it to
// stop and hand back a list of files "resolve by hand" for anything beyond
// the generated set; that is deploy.mjs's tested judgment, not a gap here.
//
// A CLEAN merge is re-derived too: mergeDeployTip() runs `npm run gen` after
// every merge and commits what it rewrites, because two sides can each add to
// a generated file identically and leave the union stale without a conflict.
//
// Refuses the same things deploy.mjs refuses: a dirty tree, loadavg >= 3, a
// live Playwright run. Never force-pushes, never rebases, never amends —
// the merge is a real merge commit, so the branch stays valid for whoever has
// it checked out (mirrors deploy.mjs's own "no history was rewritten").
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH, plan, preflight, mergeDeployTip, gateNodeSuites, touchedCircuits, changedPaths, cureableConflicts, commitMerge, installIfLockMoved, regenerateDerived } from "./deploy.mjs";
import { planConflictCures, cureReport, rewriteCitations, resolveText, parseConflicts, RESOLVE_MODES, DECISIONS, issueOfBranch } from "./lib/conflict-hunks.mjs";
import { plan as nodePlan } from "./node-plan.mjs";
import { needsSync, verdictLine } from "./needs-sync.mjs";
import { localMergeGenCheck } from "./merge-gate.mjs";
import { syncMergeScope } from "./tooling-fast.mjs";
import { makeFlags, strictFlags } from "../lib/cli-args.mjs";
import { gitRun, gitMust } from "../lib/git-run.mjs";
import { pathListsFromSource, planTipCures } from "../lib/conflict-cure.mjs";
import * as localGenerated from "../lib/generated-paths.mjs";
import { register, release, stop as stopRun } from "../lib/run-pid.mjs";
import { ensureSubreaper } from "../lib/reaper.mjs";
import { capForeground, FOREGROUND_CAP_SEC } from "./wait-for.mjs";
import { fragmentName } from "../check/ratchets.mjs";
import { readAboard, aboardLine } from "./sync-step.mjs";
import { createSnapshot } from "../lib/pr-snapshot.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
// Presence only: `--push=1` is not `--push`.
const flag = makeFlags(argv, null, { eq: false }).has;
const opt = (n) => { const a = argv.find((x) => x.startsWith(`${n}=`)); return a === undefined ? null : a.slice(n.length + 1); };
const branch = argv.find((a) => !a.startsWith("--"));
const REMOTE = "origin";
const log = (m) => process.stderr.write(`[sync-pr] ${m}\n`);

/** Keep the synchronous wait inside wait-for's foreground safety cap. Never clamp an explicit duration. */
export function loadWaitMinutes(value = null) {
  const minutes = value === null ? Math.floor(FOREGROUND_CAP_SEC / 60) : Number(value);
  if (value === "" || !Number.isFinite(minutes) || minutes < 0)
    throw new Error("--wait-load needs a finite non-negative number of minutes (0 refuses at once)");
  const cap = capForeground(minutes, false);
  if (cap.error) throw new Error(`--wait-load exceeds the ${FOREGROUND_CAP_SEC} s foreground cap; choose a shorter duration (nothing waited)`);
  return minutes;
}

/** Whether needs-sync's verdict `v` refuses this sync → { code, why } | null. `tip-red` (#5425: the deploy tip is red
 *  on code) refuses even with --force-clean-behind: a sync would import the red; only the fixer's own branch passes
 *  --onto-red-tip. `no` refuses unless --force-clean-behind. An undecided verdict (`v.ok` false) refuses nothing. Pure. */
export function syncRefusal(v, { forceCleanBehind = false, ontoRedTip = false } = {}) {
  if (!v?.ok) return null;
  if (v.verdict === "tip-red" && !ontoRedTip) return { code: 5, why: "the deploy tip is red on code; wait for the fix to land (the fixer's own branch: --onto-red-tip) (exit 5)" };
  if (v.verdict === "no" && !forceCleanBehind) return { code: 4, why: "no sync needed: push as is (needs-sync verdict `no`) (exit 4)" };
  return null;
}

/** The lines sync-pr prints for needs-sync's verdict `v`: the verdict line, then its `note` (e.g. "tip-red cannot be
 *  detected", needs-sync.mjs) when it carries one, so a sync never hides that a check was skipped (#10655). Pure. */
export function verdictReport(v) {
  if (!v?.ok) return [`needs-sync could not decide (${v?.error || "no verdict"}); continuing`];
  return [`${verdictLine(v)} (${v.why})`, ...(v.note ? [`needs-sync note: ${v.note}`] : [])];
}

/** Loud warning when --force-clean-behind overrides a needs-sync `no`. Pure. Agents must sync only for
 *  conflict|union-conflict|github-dirty|stale-red|retest-refused|gate-refused|tip-crossed (or a CONFLICTING PR); clean-behind is not a reason. */
export function forceCleanBehindWarning(v) {
  if (!v?.ok || v.verdict !== "no") return null;
  return [
    "WARNING: --force-clean-behind overrides needs-sync `no` — clean-behind is NOT a reason to sync.",
    "WARNING: Sync only when needs-sync.mjs says conflict|union-conflict|github-dirty|stale-red|retest-refused|gate-refused|tip-crossed (or the PR is CONFLICTING).",
    "WARNING: Drop --force-clean-behind unless you have an explicit owner grant to sync anyway.",
  ];
}

/** The sync's load line (#12858 row 3): 2.8 on a box of 4 cores or fewer, 0.7 x cores above it. A fixed 2.8 held
 *  every sync on a box running parallel worktrees whose cores were not busy. Pure. */
export const LOAD_FLOOR = 2.8;
export function loadThreshold(cores = os.availableParallelism()) {
  return Math.max(LOAD_FLOOR, Number((0.7 * (Number(cores) || 1)).toFixed(2)));
}

/** No fetch or verification may follow a waiter that failed, was refused, or timed out. */
export function waitForLoad(waitMin, { load = () => os.loadavg()[0], cores = os.availableParallelism(), run = spawnSync, report = log } = {}) {
  const current = load();
  const below = loadThreshold(cores);
  if (waitMin === 0 || current < below) return { ok: true };
  report(`loadavg ${current.toFixed(2)} >= ${below} (${cores} cores) — waiting up to ${waitMin} min for it to drop`);
  const r = run(process.execPath, ["tools/ci/wait-for.mjs", "--load-below", String(below), "--timeout", String(waitMin)], { cwd: ROOT, stdio: "inherit" });
  if (r.status === 0 && !r.error && !r.signal) return { ok: true };
  return { ok: false, error: r.status === 124 ? `load did not drop below ${below} within ${waitMin} min` :
    `load waiter failed (${r.error?.message || r.signal || `exit ${r.status ?? "unknown"}`}); nothing synced` };
}

// The {code,out,err} git helper is tools/lib/git-run.mjs (audit3 T11).
function git(args, opts = {}) { return gitRun(args, { cwd: ROOT, ...opts }); }
const must = gitMust;
/**
 * One stage, stopped at its timeout. Returns the exit code (124 on timeout).
 * SIGTERM, not SIGKILL: tooling-fast leads every test file in its own process group and reaps
 * them only on SIGINT/SIGTERM, so a SIGKILL on the stage orphans each `node --test` in flight
 * and the `--resume` that follows overlaps with them.
 */
export function runStage(st, cwd = ROOT, { run = spawnSync, env = process.env } = {}) {
  log(`${st.name}: ${st.cmd} ${st.args.join(" ")} (timeout ${Math.round(st.timeoutMs / 60000)} min)`);
  const r = run(st.cmd, st.args, { cwd, env: stageEnv(env), stdio: "inherit", timeout: st.timeoutMs, killSignal: "SIGTERM" });
  if (r.error?.code === "ETIMEDOUT" || (r.status === null && r.signal)) return 124;
  return r.status ?? 1;
}

/**
 * A verify or guards stage's env: the parent's, minus APEX_RATCHET_BRANCH. main() sets that only so the MERGE commit's
 * hook books into the PR branch's fragment; a stage that inherits it reads the wrong fragment in ratchets.mjs and goes
 * red (#11895 m1: a SYNC floor red twice, cured by `env -u APEX_RATCHET_BRANCH`). Pure.
 */
export function stageEnv(env = process.env) {
  const { APEX_RATCHET_BRANCH: _ratchetBranch, ...rest } = env;
  return rest;
}

export const VERIFY_MODES = ["none", "fast", "full"];
/** Per-stage ceilings: well inside a 30-min background task each. */
const STAGE_TIMEOUT_MS = { "tooling-fast": 20 * 60e3, node: 15 * 60e3, "verify-track": 5 * 60e3 };

/** Structural guards stage required before `--push` (tooling-fast alone left Structural CI red). Pure. */
export function pushGuardsStage() {
  return {
    name: "Structural guards",
    cmd: "npm",
    args: ["run", "test:guards"],
    timeoutMs: STAGE_TIMEOUT_MS["tooling-fast"],
  };
}

/**
 * The verify stages, in order. Pure.
 * @param {{ verify: string, changed: string[]|null, circuits: string[], suites: string[], mergeOnly?: string[]|null, planFor?: typeof nodePlan }} o
 *   `changed` is the branch's own diff against the tip (null = unknown → every suite).
 *   `mergeOnly` (fast only; tooling-fast.mjs syncMergeScope().impure) is the paths the MERGE decided: when given, the
 *   node suites and circuits are chosen for those paths alone, none when it is empty. The branch's own diff was
 *   verified by the push before the sync and CI re-gates the pushed head; `tooling-fast --changed` scopes itself the same way.
 */
export function verifyStages({ verify, changed, circuits, suites, mergeOnly = null, planFor = nodePlan }) {
  if (verify === "none") return [];
  const skip = new Set();
  const scoped = verify === "fast" && Array.isArray(mergeOnly);
  if (scoped) {
    const p = mergeOnly.length ? planFor(mergeOnly) : { all: false, skip: suites };
    if (!p.all) for (const s of p.skip) skip.add(s);
    const hit = new Set(mergeOnly.map((f) => /^js\/circuits\/(?:scenery\/)?([a-z_]+)\.js$/.exec(f)).filter(Boolean).map((m) => m[1]));
    circuits = circuits.filter((id) => hit.has(id));
  } else if (verify === "fast" && changed) { const p = planFor(changed); if (!p.all) for (const s of p.skip) skip.add(s); }
  return [
    // fast: only the unit files the merged branch's OWN diff reaches (`--changed` diffs HEAD against its merge-base with the
    // deploy tip, which after the merge is the tip: the PR's paths plus whatever `npm run gen` rewrote); a diff that
    // touches a run-all path falls back to the whole floor by itself. full: the whole ladder. --quiet keeps START/PASS
    // lines in the floor's own log only (#13442 m2): a sync's console lands in the agent's context.
    { name: "tooling-fast", cmd: "node", args: ["tools/ci/tooling-fast.mjs", ...(verify === "full" ? [] : ["--changed"]), "--jobs=3", "--quiet"], timeoutMs: STAGE_TIMEOUT_MS["tooling-fast"] },
    ...suites.filter((s) => !skip.has(s)).map((s) => ({ name: s, cmd: "npm", args: ["run", s], timeoutMs: STAGE_TIMEOUT_MS.node })),
    ...circuits.map((id) => ({ name: `verify-track:${id}`, cmd: "node", args: ["tools/track/verify-track.cjs", id], timeoutMs: STAGE_TIMEOUT_MS["verify-track"] })),
  ].map((st) => ({ ...st, skipped: [...skip] }));
}

/** Run stages from `from` (a stage name) on; stop at the first failure. `run` injectable. */
export function runStages(stages, { from = null, run = runStage } = {}) {
  let start = 0;
  if (from) { start = stages.findIndex((s) => s.name === from); if (start < 0) return { ok: false, error: `no stage named ${from} (stages: ${stages.map((s) => s.name).join(", ")})` }; }
  for (const st of stages.slice(start)) {
    const code = run(st);
    if (code !== 0) return { ok: false, failedAt: st.name, code, error: `${st.name} ${code === 124 ? `timed out after ${Math.round(st.timeoutMs / 60000)} min` : `failed (exit ${code})`}` };
  }
  return { ok: true };
}

export const KNOWN_FLAGS = ["--plan", "--push", "--resume", "--force-clean-behind", "--onto-red-tip", "--leave-conflict", "--stop", "--verify", "--from", "--wait-load", "--resolve", "--override-train", "--show-hand", "--take-tip"];
/** sync-pr's exit when <branch> is a car of an open train/ PR (#13464). */
export const ABOARD_EXIT = 7;
function usage() { console.log(USAGE); }
export const USAGE = [
    "usage: node tools/ci/sync-pr.mjs <branch> [--plan] [--push] [--verify=none|fast|full] [--resume [--from=<stage>]]",
    "  <branch>  the PR's own head branch, e.g. claude/ui-consistency-2026-09-15",
    "  --plan    print head/tip/conflicts for that branch against the deploy tip, run nothing",
    "  --push    on a clean verify, run Structural guards (npm run test:guards) then push to origin/<branch>",
    "            (default: leaves it on a local sync-pr-<branch> branch for review); refuses the push if guards fail;",
    "            checks that origin/<branch> has not moved before pushing; no queue-depth push hold",
    "  --verify  fast (default): tooling-fast --changed --jobs=3 + the node suites node-plan.mjs needs, both scoped to the paths the MERGE decided",
    "            (changed on both sides, regenerated or hand-resolved); the branch's whole diff when HEAD is not a sync merge;",
    "            full: every ci.yml node suite; none: only after a clean merge that regenerated nothing",
    "  --force-clean-behind  sync although needs-sync.mjs says `no` (clean-behind is not a reason; exit 4 without it;",
    "            when overriding `no`, prints a loud WARNING — sync only for conflict|union-conflict|github-dirty|stale-red|retest-refused|gate-refused|tip-crossed)",
    "  --onto-red-tip  sync although needs-sync.mjs says `tip-red` (the deploy tip is red on code): the fixer's own branch only (exit 5 without it)",
    "  --leave-conflict  on real (hand-written) conflicts, check out <branch> itself with the merge IN PROGRESS and print",
    "            the unmerged files and the commit command, instead of aborting back to where you started (#10557);",
    "            the mechanical cures (below) are applied there first, so only the hand files stay unmerged",
    "  Conflict cures: when the deploy cure refuses a hand-written file, sync-pr re-merges with diff3 and cures what is",
    "            mechanical (tools/ci/lib/conflict-hunks.mjs): additions-only unions (test lists, docs lines), DECISIONS.md",
    "            rows (a clashing pre-rule D-NNN moves to D-#<issue> from the branch name), generated blocks/docs taken",
    "            from the tip and regenerated; else HAND <path>",
    "  --resolve=ours|theirs|union <path>…  (no <branch>) on a merge in progress, every hunk of each path takes the",
    "            branch's side, the tip's, or both (tip's lines first), then git add — instead of a hand python heredoc",
    "  --show-hand [<path>…]  (no <branch>) on a merge in progress, print each HAND hunk's branch and tip sides and the",
    "            one cure command for the file (default: every unmerged path); writes nothing",
    "  --take-tip <path>…  (no <branch>) on a merge in progress, take the tip's whole file where the branch's own change",
    "            to it only re-wrapped lines (same words as the merge base), then git add; refuses a word change",
    "  --resume  re-verify the kept sync-pr-<branch> (no fetch, no merge); --from=<stage> starts at that stage",
    "  --override-train  sync although <branch> is a car of an open train/ PR (orchestrator only; exit 7 without it:",
    "            `ABOARD #<n> train #<t>: wait for it to merge or close` — a push mid-train drops the car and stales the train)",
    "  --stop    stop a live sync of <branch> (its registered run); --wait-load=<min> waits up to <min> (default 9, max 590 s) for loadavg < max(2.8, 0.7 x cores), 0 refuses at once",
    "  An unknown --flag prints this usage and exits 2, before any fetch.",
  ].join("\n");

// Cached refs only: no fetch, checkout, branch deletion or object-writing merge-tree.
export function cachedPlan(prBranch, readGit = git) {
  const head = must(readGit(["rev-parse", "--verify", `origin/${prBranch}`]), "cached PR ref (fetch explicitly first if absent)");
  const tip = must(readGit(["rev-parse", "--verify", `origin/${DEPLOY_BRANCH}`]), "cached deploy ref");
  const fastForward = readGit(["merge-base", "--is-ancestor", tip, head]).code === 0;
  return { branch: prBranch, head, tip, fastForward, source: "cached-remote-refs", conflicts: null,
    conflictsChecked: false, note: "Refs may be stale. Exact merge conflicts are checked during sync; plan changes nothing.",
    theirCommits: must(readGit(["log", "--oneline", `${head}..${tip}`]), "cached commits").split("\n").filter(Boolean) };
}

/** A leftover local sync-pr-<branch> with nothing of its own on it (no commit that is on neither the PR branch nor the
 *  deploy tip) is a dead attempt: delete it and carry on instead of exiting (#2663: one stale branch cost ~1 h). */
export function staleSyncBranch(localBranch, prBranch, readGit = git) {
  const n = readGit(["rev-list", "--count", localBranch, `^${REMOTE}/${prBranch}`, `^${REMOTE}/${DEPLOY_BRANCH}`]);
  if (n.code !== 0) return { stale: false, why: "could not compare" };
  return +n.out === 0 ? { stale: true, why: "no commits of its own" } : { stale: false, why: `${n.out} commit(s) of its own — an interrupted sync; --resume it or rename it` };
}

/** What to do with a leftover local sync-pr-<branch> on a non-resume run: delete a dead one, REUSE one whose merge already
 *  holds the deploy tip (an interrupted verify: carry on as --resume), refuse one that may carry hand work. */
export function leftoverAction(localBranch, prBranch, readGit = git) {
  const st = staleSyncBranch(localBranch, prBranch, readGit);
  if (st.stale) return { action: "delete", why: st.why };
  if (readGit(["merge-base", "--is-ancestor", `${REMOTE}/${DEPLOY_BRANCH}`, localBranch]).code === 0)
    return { action: "resume", why: "its merge already holds the deploy tip — reusing it (as --resume)" };
  return { action: "refuse", why: st.why };
}

/** True when origin/<branch> moved from `startSha` (a warning during the run, not a refusal). */
export const headMoved = (startSha, nowSha) => !!startSha && !!nowSha && startSha !== nowSha;

/** True when the sync result does not contain the remote PR head. */
export function remoteMoved(localBranch, prBranch, readGit = git, remoteHead = `${REMOTE}/${prBranch}`) {
  return readGit(["merge-base", "--is-ancestor", remoteHead, localBranch]).code !== 0;
}

/** Publish only a fast-forward of the exact PR head this sync started from. */
export function publishSync(localBranch, prBranch, expectedHead, runGit = git) {
  const target = `refs/heads/${prBranch}`;
  must(runGit(["fetch", "--no-tags", REMOTE, target]), `fetch ${target}`);
  const remoteHead = must(runGit(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]), "read fetched PR head");
  if (!expectedHead || remoteHead !== expectedHead)
    throw new Error(`origin/${prBranch} moved during this sync; re-run sync-pr to merge the new commits`);
  const verified = must(runGit(["rev-parse", "--verify", `refs/heads/${localBranch}^{commit}`]), "read verified commit");
  if (remoteMoved(verified, prBranch, runGit, expectedHead))
    throw new Error(`the verified commit does not contain origin/${prBranch}; re-run sync-pr`);
  // Pin both sides: the ancestry check rules out a rewrite, and the explicit
  // lease rejects a deletion or replacement between the fetch and the push.
  must(runGit(["push", `--force-with-lease=${target}:${expectedHead}`, REMOTE, `${verified}:${target}`]), `push to origin/${prBranch}`);
}

/** Commits on the local <branch> that origin/<branch> lacks. A sync merges from origin/<branch>, so these would be left
 *  out of the pushed head (#7171: #7028, #7156 pushed without the worker's local fix). → { ahead, refusal } | null when
 *  there is no local branch (or git could not compare). Pure over `readGit`. */
export function localAheadRefusal(prBranch, readGit = git) {
  if (readGit(["show-ref", "--verify", "--quiet", `refs/heads/${prBranch}`]).code !== 0) return null;
  const n = readGit(["rev-list", "--count", `${REMOTE}/${prBranch}..refs/heads/${prBranch}`]);
  if (n.code !== 0 || !(+n.out > 0)) return null;
  return { ahead: +n.out, refusal: `local ${prBranch} is ${n.out} commit${+n.out === 1 ? "" : "s"} ahead of ${REMOTE}/${prBranch}; sync-pr would drop ${+n.out === 1 ? "it" : "them"} — push them first (git push -u ${REMOTE} ${prBranch}), then re-run (exit 6)` };
}

export const PRE_CURE_SUBJECT = "sync: take the tip's cure for paths it made built, retired or generated";

/** THE TIP'S CURES BEFORE THE MERGE (research-ci row 6; tools/lib/conflict-cure.mjs planTipCures). deploy.mjs's
 *  cureableConflicts reads this BRANCH's generated-paths.mjs, which does not yet name a path the tip has just made
 *  BUILT (js/roster.js, #8548: four syncs stopped on its modify/delete). So, before mergeDeployTip: ask `git
 *  merge-tree` which paths will conflict, read the tip's lists, and commit the tip's deletion (BUILT, ON_DEMAND,
 *  RETIRED) or the tip's copy (GENERATED; the merge's `npm run gen` re-derives it) for each such path on the sync
 *  branch. Pure git, one ordinary commit; the merge that follows no longer conflicts on them. Anything else is
 *  left to mergeDeployTip's own cures and refusals. `readGit` and `local` are injectable for tests.
 *  → { remove, takeTip, commit } | null when there is nothing to take */
export function preCureTipPaths(tip, readGit = git, local = localGenerated) {
  const mt = readGit(["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", tip]);
  if (mt.code !== 1) return null;                                   // 0: clean merge; anything else: let the merge speak
  const conflicted = mt.out.split("\n").map((l) => l.trim()).filter(Boolean).slice(1);
  const src = readGit(["show", `${tip}:tools/lib/generated-paths.mjs`]);
  if (src.code !== 0 || !conflicted.length) return null;
  const tipTracks = (f) => readGit(["cat-file", "-e", `${tip}:${f}`]).code === 0;
  const { remove, takeTip } = planTipCures({ conflicted, tip: pathListsFromSource(src.out), local, tipTracks });
  if (!remove.length && !takeTip.length) return null;
  if (remove.length) must(readGit(["rm", "-q", "--ignore-unmatch", "--", ...remove]), "take the tip's deletion");
  if (takeTip.length) must(readGit(["checkout", tip, "--", ...takeTip]), "take the tip's copy of a generated file");
  must(readGit(["commit", "-q", "-m", `${PRE_CURE_SUBJECT}\n\n${[...remove.map((f) => `removed: ${f}`), ...takeTip.map((f) => `tip copy: ${f}`)].join("\n")}`]), "commit the tip's cures");
  return { remove, takeTip, commit: must(readGit(["rev-parse", "HEAD"]), "read the cure commit") };
}

/** Put the working tree back on `startedOn` and SAY WHERE IT IS (2026-10-04).
 *  The failure path logged "tree left on <sync branch>" and then ran an
 *  unchecked `git checkout startedOn`: when that checkout worked the log was
 *  wrong, and when it failed (a merge stopped mid-way by a throwing gen step)
 *  nothing said so. A merge in progress is aborted first; the result is
 *  checked; the returned line is the truth. `readGit` is injectable for tests. */
export function returnTo(startedOn, keptBranch, readGit = git, { keepMerge = false } = {}) {
  if (keepMerge) return { ok: false, line: `merge LEFT IN PROGRESS on ${keptBranch} (MERGE_HEAD kept) — finish it there; the working tree was not moved` };
  if (readGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code === 0) readGit(["merge", "--abort"]);
  const r = readGit(["checkout", startedOn]);
  const where = readGit(["branch", "--show-current"]).out || readGit(["rev-parse", "--short", "HEAD"]).out;
  if (r.code !== 0)
    return { ok: false, line: `could NOT return to ${startedOn} (${(r.err || r.out || "checkout failed").split("\n")[0]}) — the working tree is on ${where}` };
  return { ok: true, line: `working tree back on ${startedOn}; the attempt is kept on branch ${keptBranch} for inspection` };
}

/** THE BRANCH'S OWN RATCHET FRAGMENT ON A HAND-BACK (#10550). A merge left in progress hands the commit to the author,
 *  but the failed merge commit's hook may already have rewritten tests/data/ratchets.d/<branch>.json, or booked into a
 *  stray fragment named after the local sync branch; the guards then went red on the finished merge over a fragment
 *  nobody meant to change. Put the PR branch's fragment back exactly as `ref` (the PR head) had it (absent if it had
 *  none) and drop the stray. `readGit` and `root` are injectable for tests. → the paths restored or removed. */
export function keepBranchFragment(prBranch, localBranch, ref, { readGit = git, root = ROOT } = {}) {
  const rel = (n) => `tests/data/ratchets.d/${n}`;
  const at = (p) => readGit(["cat-file", "-e", `${ref}:${p}`]).code === 0;
  const drop = (p) => { readGit(["rm", "-q", "--cached", "--ignore-unmatch", "--", p]); fs.rmSync(path.join(root, p), { force: true }); };
  const own = fragmentName(prBranch), stray = fragmentName(localBranch), done = [];
  if (own) {
    if (at(rel(own))) must(readGit(["checkout", ref, "--", rel(own)]), `restore ${rel(own)}`);
    else drop(rel(own));
    done.push(rel(own));
  }
  if (stray && stray !== own && !at(rel(stray)) && fs.existsSync(path.join(root, rel(stray)))) { drop(rel(stray)); done.push(rel(stray)); }
  return done;
}

/** The lines --leave-conflict prints after handing back a conflicted merge on `prBranch`. Pure. */
export function conflictHandback(prBranch, files) {
  return [
    `merge LEFT IN PROGRESS on ${prBranch} (MERGE_HEAD kept, the deploy tip merged in); unmerged files (${files.length}):`,
    ...files.map((f) => `  ${f}`),
    "resolve: keep BOTH sides' intent in each hand-written file; a generated file: fix its source, then npm run gen (AGENTS.md rule 11)",
    "commit:  git add -A && git commit --no-edit   (timeout 300000; the pre-commit hook runs test:guards)",
    `then:    node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg (and its wait: line), then git push -u ${REMOTE} ${prBranch}`,
  ];
}

/** --leave-conflict (#10557): after mergeDeployTip refused real conflicts (and aborted), re-run the merge where the owner
 *  resolves it: `prBranch` itself, reset to the sync attempt `fromBranch` (the PR head plus any pre-merge tip cure; a
 *  local `prBranch` with commits origin lacks was already refused, exit 6), with MERGE_HEAD kept. `fromBranch` is
 *  deleted. → { conflicted, merged, lines }. Throws when the merge refuses to start. `readGit`, `tipRef` injectable. */
export function leaveConflict(prBranch, fromBranch, readGit = git, tipRef = `${REMOTE}/${DEPLOY_BRANCH}`, { cwd = ROOT, generated = wholeGeneratedDocs(cwd), issue = issueOfBranch(prBranch) } = {}) {
  must(readGit(["checkout", "-q", "-B", prBranch, fromBranch]), `check out ${prBranch}`);
  readGit(["branch", "-q", "--set-upstream-to", `${REMOTE}/${prBranch}`]);   // best effort: the fixture has no remote
  if (fromBranch !== prBranch) readGit(["branch", "-q", "-D", fromBranch]);
  const r = readGit([...DIFF3, "merge", "--no-edit", tipRef]);
  if (r.code === 0) return { conflicted: [], merged: true, lines: [`merged ${tipRef} into ${prBranch} cleanly this time — verify, then git push -u ${REMOTE} ${prBranch}`] };
  if (readGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code !== 0)
    throw new Error(`git merge refused to start on ${prBranch} (exit ${r.code}): ${(r.err || r.out || "no output").split("\n")[0]}`);
  // The mechanical cures first (C-R10): the owner gets only the files that need a choice.
  const plan = planConflictCures(conflictedFiles(readGit, cwd), { deployCureable: (f) => cureableConflicts([f]).cureable, wholeGenerated: (f) => generated.has(f), issue });
  const cites = plan.cured.length ? applyCures(plan, { readGit, cwd }) : [];
  const conflicted = readGit(["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean);
  const pre = [...cureReport(plan), ...cites.map((c) => `rewrote ${c.changed} citation line(s) in ${c.path}`)];
  if (plan.cured.some((c) => c.regen)) pre.push("a generated part was taken from the tip: run npm run gen before the commit");
  return { conflicted, merged: false, lines: [...pre, ...conflictHandback(prBranch, conflicted)] };
}

const DIFF3 = ["-c", "merge.conflictStyle=diff3"];
// rerere keys a conflict by its hunk text, and diff3 hunks differ from merge-style ones: the replay merge uses diff3 too.
const RERERE_CONFIG = [["rerere.enabled", "true"], ["rerere.autoUpdate", "true"], ["merge.conflictStyle", "diff3"]];

/** Append `pairs` to the process's GIT_CONFIG_COUNT/KEY_n/VALUE_n (the cloud container already sets some: url
 *  rewrites, credential.interactive), so a child git sees both. → restore(), which puts every touched var back. */
export function pushGitConfigEnv(pairs, env = process.env) {
  const n = Number.parseInt(env.GIT_CONFIG_COUNT || "0", 10) || 0;
  const touched = ["GIT_CONFIG_COUNT", ...pairs.flatMap((_, i) => [`GIT_CONFIG_KEY_${n + i}`, `GIT_CONFIG_VALUE_${n + i}`])];
  const saved = touched.map((k) => [k, env[k]]);
  pairs.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${n + i}`] = k; env[`GIT_CONFIG_VALUE_${n + i}`] = v; });
  env.GIT_CONFIG_COUNT = String(n + pairs.length);
  return () => { for (const [k, v] of saved) { if (v === undefined) delete env[k]; else env[k] = v; } };
}

/** The generator-owned docs (tools/gen/targets.mjs): a conflict in one is two stale renderings. Empty on failure. */
export function wholeGeneratedDocs(cwd = ROOT) {
  const r = spawnSync(process.execPath, ["tools/gen/targets.mjs", "--json"], { cwd, encoding: "utf8" });
  try { return new Set(r.status === 0 ? JSON.parse(r.stdout) : []); } catch { return new Set(); }
}

/** True only for a regular file: lstat never follows a symlink, so a link to a directory (mode 120000, e.g.
 *  .agents/skills/<name>) is never read; existsSync + readFileSync threw EISDIR on one (#13469). */
export function isPlainFile(p) {
  try { return fs.lstatSync(p).isFile(); } catch { return false; }
}

/** The conflicted paths of the merge in progress, each with its diff3 text, or text null when it is not a plain
 *  content conflict (modify/delete, binary). */
export function conflictedFiles(readGit, cwd) {
  const files = readGit(["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean);
  return files.map((f) => {
    const stages = new Set(readGit(["ls-files", "-u", "--", f]).out.split("\n").filter(Boolean).map((l) => l.split(/\s+/)[2]));
    const p = path.join(cwd, f);
    const text = stages.has("2") && stages.has("3") && isPlainFile(p) ? fs.readFileSync(p, "utf8") : null;
    return { path: f, text: text != null && !text.includes("\0") ? text : null };
  });
}

/** Write each fully cured file of `plan` and stage it; a DECISIONS.md renumber also rewrites the lines the branch
 *  itself added elsewhere that cite the old id. → [{ path, changed }] of the rewritten citations. */
export function applyCures(plan, { readGit = git, cwd = ROOT } = {}) {
  for (const c of plan.cured) {
    fs.writeFileSync(path.join(cwd, c.path), c.text);
    must(readGit(["add", "--", c.path]), `stage the cured ${c.path}`);
  }
  const renumbered = plan.cured.flatMap((c) => c.renumbered);
  return renumbered.length ? rewriteBranchCitations(renumbered, { readGit, cwd, branchRef: "HEAD", tipRef: "MERGE_HEAD" }) : [];
}

/** The lines the branch (`branchRef`) added since its merge base with `tipRef` that cite a renumbered D-id follow
 *  the new id in the work tree, outside DECISIONS.md. Each rewritten file is staged unless it is still unmerged (a
 *  hand file keeps its markers; staging it would mark it resolved). → [{ path, changed, unmerged }]. */
export function rewriteBranchCitations(renumbered, { readGit = git, cwd = ROOT, branchRef = "HEAD", tipRef = "MERGE_HEAD" } = {}) {
  const mb = must(readGit(["merge-base", branchRef, tipRef]), "merge base");
  const out = [];
  for (const f of readGit(["diff", "--name-only", mb, branchRef]).out.split("\n").filter(Boolean)) {
    const p = path.join(cwd, f);
    if (f === DECISIONS || !isPlainFile(p)) continue; // a symlink carries no D-id citation (#13469)
    const added = readGit(["diff", "-U0", mb, branchRef, "--", f], { trim: false }).out.split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    const r = rewriteCitations(fs.readFileSync(p, "utf8"), added, renumbered);
    if (!r.changed) continue;
    fs.writeFileSync(p, r.text);
    const unmerged = readGit(["ls-files", "-u", "--", f]).out !== "";
    if (!unmerged) must(readGit(["add", "--", f]), `stage ${f}`);
    out.push({ path: f, changed: r.changed, unmerged });
  }
  return out;
}

/** THE HAND-FILE CURE (retro #13082 C-R10, follow-up #3). mergeDeployTip refused because a file outside the
 *  generated set conflicted. Re-merge with diff3 and sort the conflicts (tools/ci/lib/conflict-hunks.mjs):
 *  - any hand hunk left: abort, → { merged: false, plan, lines } (the HAND rows say which and why);
 *  - all cured and none of deploy's: commit the merge here, after `npm run gen` when a generated part was taken;
 *  - cured plus deploy-cureable files: record the cures with git rerere, abort, and let `deployMerge` (mergeDeployTip)
 *    redo the merge with rerere.autoUpdate, so git replays the hand cures and deploy cures the generated rest.
 *  Injectable for tests: readGit, cwd, tipRef, deployMerge, gen (the `npm run gen` runner), generated (Set). */
export async function cureMerge({ readGit = git, cwd = ROOT, tipRef = `${REMOTE}/${DEPLOY_BRANCH}`, deployMerge = mergeDeployTip,
  gen = () => spawnSync("npm", ["run", "gen"], { cwd, stdio: "inherit" }).status === 0, generated = null, finish = null, issue = null } = {}) {
  const before = must(readGit(["rev-parse", "HEAD"]), "read HEAD");
  // rerere turns itself on for every later merge in a clone once .git/rr-cache exists: remove a cache this cure made.
  const rrCache = path.resolve(cwd, must(readGit(["rev-parse", "--git-common-dir"]), "git dir"), "rr-cache");
  const hadCache = fs.existsSync(rrCache);
  try { return await cureMergeIn({ readGit, cwd, tipRef, deployMerge, gen, generated, finish, before, issue }); }
  finally { if (!hadCache) fs.rmSync(rrCache, { recursive: true, force: true }); }
}

async function cureMergeIn({ readGit, cwd, tipRef, deployMerge, gen, generated, finish, before, issue }) {
  const r = readGit([...DIFF3, "-c", "rerere.enabled=true", "merge", "--no-edit", tipRef]);
  if (r.code === 0) return { merged: true, plan: null, lines: [`merged ${tipRef} cleanly on the retry`], summary: "merged (clean on the cure retry)" };
  if (readGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code !== 0)
    throw new Error(`git merge refused to start (exit ${r.code}): ${(r.err || r.out || "no output").split("\n")[0]}`);
  const gens = generated || wholeGeneratedDocs(cwd);
  const plan = planConflictCures(conflictedFiles(readGit, cwd), { deployCureable: (f) => cureableConflicts([f]).cureable, wholeGenerated: (f) => gens.has(f), issue });
  const lines = cureReport(plan);
  if (plan.hand.length || !plan.cured.length) {
    readGit(["merge", "--abort"]);
    return { merged: false, plan, lines };
  }
  const cites = applyCures(plan, { readGit, cwd });
  for (const c of cites) lines.push(`rewrote ${c.changed} citation line(s) of the branch in ${c.path} to the renumbered id`);
  const shapes = [...new Set(plan.cured.flatMap((c) => c.cures.map((x) => x.shape)))].join(", ");
  if (!plan.deploy.length) {
    if (plan.cured.some((c) => c.regen) && !gen()) {
      readGit(["merge", "--abort"]);
      throw new Error("npm run gen failed on the cured merge — aborted; a generator's source did not merge into something it can read");
    }
    if (finish) await finish();
    else {
      commitMerge({ cwd });
      await installIfLockMoved(before);
      const regen = await regenerateDerived(cwd);
      if (regen) lines.push(`regenerated ${regen.join(", ")}`);
    }
    return { merged: true, plan, lines, summary: `merged (hand-file cures: ${shapes} in ${plan.cured.map((c) => c.path).join(", ")})` };
  }
  must(readGit(["-c", "rerere.enabled=true", "rerere"]), "record the cures (git rerere)");
  readGit(["merge", "--abort"]);
  const restore = pushGitConfigEnv(RERERE_CONFIG);
  let msg;
  try { msg = await deployMerge(); } finally { restore(); }
  // rerere replays only the conflicted files: a citation rewrite in a file that merged cleanly went with the abort.
  const renumbered = plan.cured.flatMap((c) => c.renumbered);
  const again = renumbered.length ? rewriteBranchCitations(renumbered, { readGit, cwd, branchRef: before, tipRef }) : [];
  if (again.length) must(readGit(["commit", "-q", "-m", `sync-pr: the branch's citations follow its renumbered D-ids (${renumbered.map((x) => `${x.from}→${x.to}`).join(", ")})`]), "commit the citation rewrite");
  return { merged: true, plan, lines, summary: `${msg}; hand-file cures replayed by rerere: ${shapes} in ${plan.cured.map((c) => c.path).join(", ")}` };
}

/** mergeDeployTip, then the hand-file cure when it refuses on real conflicts. Throws "real conflicts …" with the
 *  HAND list when a hand merge is left (main's --leave-conflict path matches that text). */
async function mergeWithCures(branch) {
  try { return await mergeDeployTip(); } catch (e) {
    if (!/real conflicts/.test(e.message)) throw e;
    log(`deploy cure refused (${e.message.split(" — ")[0]}); trying the hand-file cures`);
    const c = await cureMerge({ issue: issueOfBranch(branch) });
    for (const l of c.lines) log(l);
    if (c.merged) return c.summary;
    throw new Error(`real conflicts left for a hand merge: ${c.plan.hand.map((h) => h.path).join(", ")} — re-run with --leave-conflict (it applies the cures above first), then --resolve=ours|theirs|union <path> or edit the HAND files`);
  }
}

/** --resolve=<mode> <path>… on a merge in progress (the retro's take-ours|take-theirs|union): resolves every marker
 *  hunk of each path as it stands in the work tree (so the citation rewrites --leave-conflict made survive) and
 *  stages it. A path with no markers left is refused with the start-over command, never silently re-conflicted.
 *  → exit code. `readGit`, `cwd`, `report` injectable. */
export function resolvePaths(mode, paths, { readGit = git, cwd = ROOT, report = log } = {}) {
  if (!RESOLVE_MODES.includes(mode)) { report(`--resolve takes ${RESOLVE_MODES.join("|")}`); return 2; }
  if (!paths.length) { report("--resolve needs at least one <path>"); return 2; }
  if (readGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code !== 0) { report("--resolve needs a merge in progress (sync-pr <branch> --leave-conflict hands one back)"); return 3; }
  let code = 0;
  for (const f of paths) {
    const p = path.join(cwd, f);
    const r = isPlainFile(p) ? resolveText(fs.readFileSync(p, "utf8"), mode, f) : { error: "no such regular file in the work tree (missing, a directory or a symlink)" };
    if (r.error) { report(`${f}: ${r.error}`); code = 1; continue; }
    if (!r.hunks) { report(`${f}: no conflict markers left (resolved already?); to start this file over: git checkout --merge --conflict=diff3 -- ${f}`); code = 1; continue; }
    fs.writeFileSync(p, r.text);
    must(readGit(["add", "--", f]), `stage ${f}`);
    report(`${f}: ${r.hunks} hunk(s) resolved ${mode}${mode === "union" ? " (the tip's lines first)" : ""}; staged`);
  }
  if (!code) report("then: git commit --no-edit (timeout 300000) once no path is unmerged (git diff --name-only --diff-filter=U)");
  return code;
}

/** THE HAND HUNK, SHOWN (retro K5, #13552). #13445 cured a re-wrapped HAND file with a hand python re.sub and a hand
 *  merge commit. --show-hand prints both sides and the cure; --take-tip is that cure for a branch that only re-wrapped. */
const words = (t) => String(t).split(/\s+/).filter(Boolean).join(" ");
/** Did `ours` change only line breaks and spacing of `base`? Pure. */
export const onlyRewrapped = (base, ours) => base != null && ours != null && base !== ours && words(base) === words(ours);

/** The --show-hand lines for one conflicted file's work-tree `text`; `rewrap` = the branch only re-wrapped it
 *  (onlyRewrapped of its stage-1 and stage-2 blobs). → { lines } or { error }. Pure. */
export function handLines(f, text, { rewrap = false } = {}) {
  const parsed = parseConflicts(text);
  if (parsed.error) return { error: parsed.error };
  const hunks = parsed.parts.filter((p) => !p.text);
  if (!hunks.length) return { error: `no conflict markers left (resolved already?); to start this file over: git checkout --merge --conflict=diff3 -- ${f}` };
  const lines = [];
  hunks.forEach((h, k) => {
    const bw = h.base && words(h.base.join("\n")) === words(h.ours.join("\n"));
    lines.push(`HAND ${f} hunk ${k + 1}/${hunks.length} line ${h.line}${bw ? " (branch side: re-wrap only)" : ""}`);
    lines.push("  branch (ours):", ...h.ours.map((l) => `  < ${l}`));
    if (h.base) lines.push("  base:", ...h.base.map((l) => `  | ${l}`));
    lines.push("  tip (theirs):", ...h.theirs.map((l) => `  > ${l}`));
  });
  lines.push(rewrap
    ? `cure ${f}: node tools/ci/sync-pr.mjs --take-tip ${f}   (the branch only re-wrapped it)`
    : `cure ${f}: edit the hunk(s) above, then git add -- ${f}   (the branch changed words; a whole side: --resolve=ours|theirs|union ${f})`);
  return { lines };
}

const stageBlob = (readGit, n, f) => { const r = readGit(["show", `:${n}:${f}`], { trim: false }); return r.code === 0 ? r.out : null; };
const needMerge = (readGit, report, what) => {
  if (readGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code === 0) return true;
  report(`${what} needs a merge in progress (sync-pr <branch> --leave-conflict hands one back)`); return false;
};

/** --show-hand [<path>…]: read-only. → exit code. */
export function showHand(paths, { readGit = git, cwd = ROOT, report = log } = {}) {
  if (!needMerge(readGit, report, "--show-hand")) return 3;
  const list = paths.length ? paths : readGit(["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean);
  if (!list.length) { report("no unmerged path: git commit --no-edit (timeout 300000)"); return 0; }
  let code = 0;
  for (const f of list) {
    const p = path.join(cwd, f);
    if (!isPlainFile(p)) { report(`${f}: no such regular file in the work tree`); code = 1; continue; }
    const r = handLines(f, fs.readFileSync(p, "utf8"), { rewrap: onlyRewrapped(stageBlob(readGit, 1, f), stageBlob(readGit, 2, f)) });
    if (r.error) { report(`${f}: ${r.error}`); code = 1; continue; }
    r.lines.forEach((l) => report(l));
  }
  return code;
}

/** --take-tip <path>…: the tip's (stage 3) file for each path whose branch side (stage 2) only re-wrapped the base
 *  (stage 1), then git add; a word change is refused with --show-hand. → exit code. */
export function takeTip(paths, { readGit = git, cwd = ROOT, report = log } = {}) {
  if (!paths.length) { report("--take-tip needs at least one <path>"); return 2; }
  if (!needMerge(readGit, report, "--take-tip")) return 3;
  let code = 0;
  for (const f of paths) {
    const [base, ours, tip] = [1, 2, 3].map((n) => stageBlob(readGit, n, f));
    if (tip == null || ours == null) { report(`${f}: not an unmerged content conflict (no stage 2/3); see git status`); code = 1; continue; }
    if (!onlyRewrapped(base, ours)) { report(`${f}: the branch changed words, not only line breaks — refused; see node tools/ci/sync-pr.mjs --show-hand ${f}`); code = 1; continue; }
    fs.writeFileSync(path.join(cwd, f), tip);
    must(readGit(["add", "--", f]), `stage ${f}`);
    report(`${f}: took the tip's file (the branch only re-wrapped it); staged`);
  }
  if (!code) report("then: git commit --no-edit (timeout 300000) once no path is unmerged (git diff --name-only --diff-filter=U)");
  return code;
}

/** The ABOARD refusal for `branch` from ONE open-pulls read (sync-step readAboard) → { code, line } | null (sync on).
 *  An unreadable list refuses too (exit 3). `override` (--override-train, orchestrator only) skips the read. */
export function trainCheck(branch, { override = false, request = null, report = log } = {}) {
  if (override) { report("WARNING: --override-train: the open-train check is skipped (orchestrator only)"); return null; }
  const snap = request ? null : createSnapshot();
  const a = readAboard(request || snap.get, { branch });
  snap?.save();
  if (a.error) return { code: 3, line: `REFUSED: ${a.error}; cannot tell whether ${branch} rides an open train — re-run (exit 3)` };
  return a.aboard ? { code: ABOARD_EXIT, line: `REFUSED: ${aboardLine(a.aboard)} (exit ${ABOARD_EXIT}; orchestrator only: --override-train)` } : null;
}

export async function main() {
  if (flag("--help") || flag("-h")) { usage(); return 0; }
  if (opt("--resolve") !== null) return resolvePaths(opt("--resolve"), argv.filter((a) => !a.startsWith("-")));
  if (flag("--show-hand")) return showHand(argv.filter((a) => !a.startsWith("-")));
  if (flag("--take-tip")) return takeTip(argv.filter((a) => !a.startsWith("-")));
  if (!branch) { usage(); return 1; }
  const unknown = argv.find((a) => a.startsWith("-") && !["--plan", "--push", "--resume", "--force-clean-behind", "--onto-red-tip", "--leave-conflict", "--stop", "--override-train"].includes(a) && !/^--(verify|from|wait-load)=/.test(a));
  if (unknown || argv.filter((a) => !a.startsWith("-")).length !== 1) throw new Error(`Invalid arguments${unknown ? ": " + unknown : ""}`);
  if (flag("--plan") && flag("--push")) throw new Error("--plan cannot be combined with --push");
  let verify = opt("--verify") ?? "fast";
  if (!VERIFY_MODES.includes(verify)) throw new Error(`--verify must be one of ${VERIFY_MODES.join("|")}`);
  const from = opt("--from");
  if (from && !flag("--resume")) throw new Error("--from needs --resume");
  if (branch === DEPLOY_BRANCH) { log(`REFUSED: ${branch} is the deploy branch itself — use deploy.mjs, not sync-pr.mjs`); return 3; }

  if (flag("--plan")) { console.log(JSON.stringify(cachedPlan(branch), null, 2)); return 0; }
  const lockName = `sync-pr-${branch}`;
  if (flag("--stop")) {
    return stopRun(lockName).then((r) => { log(r.state === "stopped" ? `stopped pid ${r.pid} (${r.killed} processes)` : r.state === "stale" ? `the registered sync (pid ${r.pid}) is already gone` : `no registered sync for ${branch}`); return 0; });
  }
  // #13464: never sync a car of an open train, on any host: its push drops the car and can stale the whole train.
  const train = trainCheck(branch, { override: flag("--override-train") });
  if (train) { log(train.line); return train.code; }
  const waitMin = loadWaitMinutes(opt("--wait-load"));
  const lock = register(lockName);
  if (!lock.ok) { log(`REFUSED: another sync of ${branch} is running here (pid ${lock.pid}); wait, or stop it with: node tools/ci/sync-pr.mjs ${branch} --stop`); return 3; }
  process.on("exit", () => release(lockName));
  // The merge commit's hook books ratchet growth into the PR branch's fragment, not one named after sync-pr-<branch>.
  // The verify stages must not see it: runStage strips it (stageEnv).
  process.env.APEX_RATCHET_BRANCH = branch;
  // A busy box is a reason to wait, not to refuse (#2663: refused at 4.14 on a box that was idle seconds later).
  const loadWait = waitForLoad(waitMin);
  if (!loadWait.ok) { log(`REFUSED: ${loadWait.error}`); return 3; }

  let resume = flag("--resume");
  if (!resume) must(git(["fetch", "--no-tags", REMOTE, branch, DEPLOY_BRANCH]), "fetch");
  if (!resume) {
    // AGENTS.md "sync only when you must": ask the predicate before any merge or push.
    const v = needsSync(branch, { fetch: false, mergeCheck: localMergeGenCheck });
    const forceClean = flag("--force-clean-behind");
    const refusal = syncRefusal(v, { forceCleanBehind: forceClean, ontoRedTip: flag("--onto-red-tip") });
    verdictReport(v).forEach((l) => log(l));
    if (refusal) { log(`REFUSED: ${refusal.why}`); return refusal.code; }
    const ahead = localAheadRefusal(branch);
    if (ahead) { log(`REFUSED: ${ahead.refusal}`); return 6; }
    if (forceClean) {
      const warn = forceCleanBehindWarning(v);
      if (warn) for (const line of warn) log(line);
    }
  }
  const problems = preflight();
  if (problems.length) { for (const x of problems) log("REFUSED: " + x); return 3; }

  const startedOn = git(["branch", "--show-current"]).out || git(["rev-parse", "HEAD"]).out;
  const localBranch = `sync-pr-${branch.replace(/[^\w.-]/g, "-")}`;
  const exists = git(["show-ref", "--verify", "--quiet", `refs/heads/${localBranch}`]).code === 0;
  if (!resume && exists) {
    const lo = leftoverAction(localBranch, branch);
    if (lo.action === "resume") { log(`${localBranch}: ${lo.why}`); resume = true; }
  }
  const headAtStart = must(git(["rev-parse", "--verify", `refs/remotes/${REMOTE}/${branch}^{commit}`]), "read starting PR head");
  if (resume) {
    if (!exists) throw new Error(`--resume: no local ${localBranch} to resume (run without --resume)`);
    if (startedOn !== localBranch) must(git(["checkout", localBranch]), `checkout ${localBranch}`);
  } else {
    if (exists) {
      const st = staleSyncBranch(localBranch, branch);
      if (!st.stale) throw new Error(`Local branch ${localBranch} already exists (${st.why})`);
      log(`removing stale ${localBranch} (${st.why})`);
      if (startedOn === localBranch) must(git(["checkout", "--detach"]), "leave the stale sync branch");
      must(git(["branch", "-D", localBranch]), "delete stale sync branch");
    }
    must(git(["checkout", "-b", localBranch, `${REMOTE}/${branch}`]), "checkout PR branch");
  }

  // Re-fetch right before the merge: the first fetch is minutes old by now and other sessions land commits continuously.
  if (!resume) must(git(["fetch", "--no-tags", REMOTE, DEPLOY_BRANCH]), "re-fetch deploy tip");
  const p = resume ? null : plan();
  const tip = p ? p.tip : must(git(["rev-parse", `${REMOTE}/${DEPLOY_BRANCH}`]), "deploy tip");
  const resumeCmd = (stage) => `node tools/ci/sync-pr.mjs ${branch} --resume${stage ? ` --from=${stage}` : ""}${verify !== "fast" ? ` --verify=${verify}` : ""}${flag("--push") ? " --push" : ""}`;
  try {
    if (!resume) {
      const fastForward = p.fastForward;
      const pre = fastForward ? null : preCureTipPaths(tip);
      if (pre) log(`pre-merge: took the tip's cure on the branch (${[...pre.remove.map((f) => `${f} deleted`), ...pre.takeTip.map((f) => `${f} from the tip`)].join(", ")}) in ${pre.commit.slice(0, 8)}`);
      const merged = fastForward ? "already caught up" : await mergeWithCures(branch);
      log(fastForward ? "already caught up with the deploy tip — nothing to merge" : `merge: ${merged}`);
      if (verify === "none" && !(fastForward || merged === "merged")) {
        log(`--verify=none needs a clean merge that regenerated nothing (got: ${merged}) — verifying fast instead`);
        verify = "fast";
      }
    } else if (verify === "none") throw new Error("--resume --verify=none verifies nothing; drop --resume and push by hand");
    // A sync merge is verified for what the MERGE decided, not for the branch's whole diff again (2026-11-10).
    const scope = verify === "fast" ? syncMergeScope() : null;
    if (scope) log(`verify=fast scoped to the merge: ${scope.paths.length} path(s) came from the tip, ${scope.impure.length} decided by the merge${scope.impure.length ? ` (${scope.impure.slice(0, 6).join(", ")}${scope.impure.length > 6 ? ", …" : ""})` : ""}; --verify=full runs the whole ladder`);
    const stages = verifyStages({ verify, changed: changedPaths(tip), circuits: touchedCircuits(tip), suites: verify === "none" ? [] : gateNodeSuites(), mergeOnly: scope ? scope.impure : null });
    log(`verify=${verify}: ${stages.map((st) => st.name).join(" → ") || "nothing"}; if it stops, resume with: ${resumeCmd(stages[0]?.name || null)}`);
    if (stages[0]?.skipped.length) log(`verify=${verify}: node-plan skips ${stages[0].skipped.join(", ")} for this diff (CI re-gates the pushed head)`);
    if (!stages.length) log("verify=none: clean merge, nothing regenerated — CI gates the pushed head");
    const r = runStages(stages, { from });
    if (!r.ok) {
      const e = new Error(r.error);
      e.resume = r.failedAt ? resumeCmd(r.failedAt) : null;
      throw e;
    }
  } catch (e) {
    log(`STOPPED: ${e.message}`);
    if (e.keepMerge) {
      const kept = keepBranchFragment(branch, localBranch, headAtStart);
      if (kept.length) log(`ratchet fragment as the branch had it: ${kept.join(", ")}; finish the merge with APEX_RATCHET_BRANCH=${branch} so the hook books into it`);
    }
    if (flag("--leave-conflict") && !resume && /real conflicts/.test(e.message)) {
      try {
        const h = leaveConflict(branch, localBranch);
        for (const line of h.lines) log(line);
        return h.merged ? 0 : 1;
      } catch (e2) { log(`--leave-conflict could not hand the merge back: ${e2.message}`); }
    }
    log(returnTo(startedOn, localBranch, git, { keepMerge: !!e.keepMerge }).line + (e.keepMerge ? "" : " — fix, then either re-run or push it yourself."));
    if (e.resume) log(`resume from the stopped stage: ${e.resume}`);
    return 1;
  }

  if (flag("--push")) {
    // Structural guards before any push: --verify=fast alone skipped them and left Structural CI red.
    const guards = pushGuardsStage();
    const guardsCode = runStage(guards);
    if (guardsCode !== 0) {
      log(`STOPPED: Structural guards ${guardsCode === 124 ? `timed out after ${Math.round(guards.timeoutMs / 60000)} min` : `failed (exit ${guardsCode})`} — nothing pushed; fix, then re-run with --push`);
      log(returnTo(startedOn, localBranch).line);
      return 1;
    }
    try {
      publishSync(localBranch, branch, headAtStart);
    } catch (e) {
      log(`STOPPED: ${e.message}`);
      log(returnTo(startedOn, localBranch).line);
      return 1;
    }
    log(`pushed to origin/${branch}`);
    const back = returnTo(startedOn, localBranch);
    log(back.line);
    if (back.ok) git(["branch", "-D", localBranch]);
  } else {
    must(git(["fetch", "--no-tags", REMOTE, `refs/heads/${branch}`]), "refresh PR head");
    if (headMoved(headAtStart, must(git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]), "read refreshed PR head")))
      log(`WARNING: origin/${branch} moved during this run; re-run sync-pr to merge the new commits before publishing`);
    log(`verified on ${localBranch} — review, then re-run with --push to publish after Structural guards`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  strictFlags(argv, KNOWN_FLAGS, USAGE);
  // A PID 1 that never reaps (Codex: `tail`): the merge + verify stages run under tools/env/with-subreaper.py.
  if (!["--help", "-h", "--plan", "--stop", "--show-hand", "--take-tip"].some((f) => argv.includes(f)) && opt("--resolve") === null) await ensureSubreaper("sync-pr");
  try { const r = main(); if (r && typeof r.then === "function") r.then((c) => process.exit(c), (e) => { log("ERROR " + e.message); process.exit(1); }); else process.exit(r); }
  catch (e) { log("ERROR " + (e && e.message ? e.message : e)); process.exit(1); }
}
