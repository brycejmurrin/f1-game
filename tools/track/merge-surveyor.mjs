#!/usr/bin/env node
/**
 * @doc The track-surveyor hand-back: scope check, merge --no-ff, verify-track, worktree remove; --dry-run prints the plan.
 * @skill survey-track
 *
 *   node tools/track/merge-surveyor.mjs <circuit-id> <base-sha> <surveyor-branch> [--dry-run] [--keep-worktree]
 *
 * Run from the PARENT checkout (the branch that will carry the circuit). Steps, each a
 * `= step …` line, stopping at the first red:
 *   1. scope   — tools/track/surveyor-scope.mjs <id> <base> <branch>: every file the branch
 *                changed is the circuit pair, scratch/ or artifacts/ (the per-agent hook
 *                tools/hooks/surveyor-scope.sh cannot bind the circuit id; this does).
 *   2. merge   — `git merge --no-ff --no-edit <branch>` (AGENTS.md §Coordination: merge
 *                commits only; a conflict leaves the merge in progress and exits 1).
 *   3. verify  — `node tools/track/verify-track.cjs <id>` on the merged tree.
 *   4. cleanup — `git worktree remove <path>` for the worktree checked out on <branch>
 *                (looked up in `git worktree list --porcelain`; --keep-worktree skips it).
 * Exit 0 only when every step is green. tools/shot/scenery-locations.json is built on demand (gitignored since
 * 2026-11-11): its next reader rebuilds it from the merged circuits, so a campaign commits nothing for it.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Whether `id` is a shipped circuit. The roster, not a character class: the
 *  old /^[a-z0-9-]+$/ refused the seven ids with an underscore (albert_park,
 *  brands_hatch, buenos_aires, magny_cours, mont_tremblant, paul_ricard,
 *  watkins_glen), so those surveyors could never be merged by this tool. */
export function isCircuitId(id) {
  return createRequire(import.meta.url)("../manifest.cjs").CIRCUITS.includes(id);
}

/** Whether `ref` is safe to hand git as a revision: not an option (`--upload-pack=…`,
 *  `-c…`; execFile has no shell, but git still parses a leading dash as a flag) and a
 *  well-formed ref name or sha per `git check-ref-format --allow-onelevel`. #10823 */
export function isSafeRef(ref) {
  if (typeof ref !== "string" || !ref || ref.startsWith("-")) return false;
  return spawnSync("git", ["check-ref-format", "--allow-onelevel", ref], { stdio: "ignore" }).status === 0;
}

/** The worktree path checked out on `branch`, or null. */
export function worktreeFor(branchName, porcelain) {
  let cur = null;
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) cur = line.slice(9);
    else if (line === `branch refs/heads/${branchName}` && cur) return cur;
  }
  return null;
}

/** The main checkout path — the first `worktree` line in porcelain output. */
export function mainWorktreePath(porcelain) {
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) return line.slice(9);
  }
  return null;
}

/** Worktree path safe to `git worktree remove`, or null when none or the branch is on the main checkout. */
export function cleanupWorktree(branchName, porcelain) {
  const wt = worktreeFor(branchName, porcelain);
  if (!wt) return null;
  const main = mainWorktreePath(porcelain);
  if (main && wt === main) return null;
  return wt;
}

/** The ordered plan, as [label, argv] pairs — what --dry-run prints and the real run executes. */
export function plan(circuit, baseSha, surveyorBranch, wt) {
  for (const ref of [baseSha, surveyorBranch]) if (!isSafeRef(ref)) throw Error(`not a safe git ref: ${JSON.stringify(ref)}`);
  const steps = [
    ["scope", ["node", "tools/track/surveyor-scope.mjs", circuit, baseSha, surveyorBranch]],
    ["merge", ["git", "merge", "--no-ff", "--no-edit", surveyorBranch]],
    ["verify", ["node", "tools/track/verify-track.cjs", circuit]],
  ];
  if (wt) steps.push(["cleanup", ["git", "worktree", "remove", "--", wt]]);
  return steps;
}

function main() {
  const argv = process.argv.slice(2);
  // `-h` is a flag too, so it reaches the usage path as help (#11442); any other single-dash
  // token stays positional for the safe-ref check to refuse by name.
  const isFlag = (a) => a.startsWith("--") || a === "-h";
  const flags = new Set(argv.filter(isFlag));
  const [id, base, branch] = argv.filter((a) => !isFlag(a));
  const unknown = [...flags].filter((f) => !["--dry-run", "--keep-worktree", "--help", "-h"].includes(f));
  if (unknown.length) {
    console.error(`merge-surveyor: unknown option ${unknown.join(" ")}`);
    process.exit(2);
  }
  if (flags.has("--help") || flags.has("-h") || !id || !base || !branch) {
    console.error("usage: merge-surveyor.mjs <circuit-id> <base-sha> <surveyor-branch> [--dry-run] [--keep-worktree]");
    process.exit(flags.has("--help") || flags.has("-h") ? 0 : 2);
  }
  for (const ref of [base, branch]) if (!isSafeRef(ref)) {
    console.error(`merge-surveyor: not a safe git ref ${JSON.stringify(ref)} (a leading dash or a malformed ref name)`);
    process.exit(2);
  }
  if (!isCircuitId(id)) {
    console.error(`merge-surveyor: unknown circuit id ${JSON.stringify(id)} (not in tools/manifest.cjs CIRCUITS)`);
    process.exit(2);
  }
  const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
  const porcelain = run("git", ["worktree", "list", "--porcelain"]).stdout || "";
  const branchWt = worktreeFor(branch, porcelain);
  const wt = flags.has("--keep-worktree") ? null : cleanupWorktree(branch, porcelain);
  const steps = plan(id, base, branch, wt);
  if (flags.has("--dry-run")) {
    for (const [label, cmd] of steps) console.log(`= plan ${label}: ${cmd.join(" ")}`);
    if (!flags.has("--keep-worktree")) {
      if (!branchWt) console.log(`= plan cleanup: (no worktree is checked out on ${branch})`);
      else if (!wt) console.log(`= plan cleanup: (skipped — ${branch} is on the main worktree)`);
    }
    return;
  }
  for (const [label, [cmd, ...args]] of steps) {
    const r = run(cmd, args, { stdio: ["ignore", "inherit", "inherit"] });
    console.log(`= step ${label}: ${r.status === 0 ? "ok" : `FAILED (exit ${r.status})`}`);
    if (r.status !== 0) {
      if (label === "merge") console.error("merge left in progress: resolve, `git commit`, then rerun from verify by hand (node tools/track/verify-track.cjs " + id + ")");
      process.exit(1);
    }
  }
  console.log(`= merge-surveyor ${id}: merged ${branch} into ${run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim()}; the scenery catalog rebuilds on demand (node tools/gen/ensure-built.mjs --with tools/shot/scenery-locations.json)`);
}

if (isMain(import.meta.url)) main();
