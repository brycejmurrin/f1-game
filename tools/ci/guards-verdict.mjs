#!/usr/bin/env node
/**
 * @doc Commit-gate verdict cache for test:guards (#2889 slice 1).
 *
 *   node tools/ci/guards-verdict.mjs check
 *   node tools/ci/guards-verdict.mjs run [-- file.mjs…]
 *
 * `run` executes the test:guards file list (from tests/groups.json, or the
 * paths after `--`). Only a green COMPLETE roster whose worktree matched the
 * same verdict tree at start and end (no unstaged tracked changes) writes that
 * tree hash to artifacts/pre-commit-guards.ok (format unchanged: a raw tree
 * hash, 10-minute freshness). The verdict tree is the index tree plus every
 * untracked, non-ignored file (#10441 H5): a guard can import an untracked
 * helper, so editing one must miss. With no untracked files it is exactly
 * `git write-tree`. Red, timed-out or dirty-tree runs never write; any re-stage
 * changes the tree hash and misses.
 *
 * Exit 0 is not enough (#10441 L3): a second reporter counts each file's
 * executed tests, and a roster file that ran none (empty, or all skipped/todo)
 * turns the run red with a TAP `not ok` line guards-report.mjs lists.
 *
 * `check` exits 0 on a fresh green match for the current verdict tree and
 * prints `guards: cache hit <tree>`.
 */
import { spawnSync } from "node:child_process";
import { gitOut, gitRun } from "../lib/git-run.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { guardRuntime, readVerification, verificationIdentity, verificationPath } from "./verification-receipt.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Same file bash-guard.sh reads/writes (slice 2 will call `check` too). */
export const OK_REL = "artifacts/pre-commit-guards.ok";
/** Match bash-guard's `find … -mmin -10` window. */
export const FRESH_MS = 10 * 60 * 1000;

const git = (cwd, args, opts = {}) => gitOut(args, { cwd, ...opts });

/** Current index tree hash (`git write-tree`). */
export function writeTree(cwd = ROOT) {
  return git(cwd, ["write-tree"]);
}

/** Untracked paths outside the ignore rules: runtime output (artifacts/, the live memory dir) never counts. */
export function untrackedFiles(cwd = ROOT) {
  const out = gitRun(["ls-files", "-z", "--others", "--exclude-standard"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  if (out.code !== 0) throw new Error("Cannot list untracked files");
  return out.out.split("\0").filter((f) => f && !f.startsWith("artifacts/") && !f.startsWith(".claude/memory/"));
}

/**
 * The tree the cache is keyed on: the index tree with every untracked file
 * added (#10441 H5), hashed in a throwaway copy of the active index (it honours
 * GIT_INDEX_FILE), never touching the real one. No untracked files: `git write-tree`.
 */
export function verdictTree(cwd = ROOT) {
  const untracked = untrackedFiles(cwd);
  if (!untracked.length) return writeTree(cwd);
  const real = path.resolve(cwd, git(cwd, ["rev-parse", "--git-path", "index"]).trim());
  const tmp = `${real}.guards-${process.pid}`;
  try {
    fs.copyFileSync(real, tmp);
    // Keep the real index's mtime so git re-hashes racily-clean entries (see tools/lib/work-tree-id.mjs).
    const st = fs.statSync(real);
    fs.utimesSync(tmp, st.atimeMs / 1000, st.mtimeMs / 1000);
    const env = { ...process.env, GIT_INDEX_FILE: tmp };
    git(cwd, ["add", "--pathspec-from-file=-", "--pathspec-file-nul", "--"], { env, input: untracked.join("\0"), stdio: ["pipe", "pipe", "pipe"] });
    return git(cwd, ["write-tree"], { env });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Tracked paths whose worktree differs from the index (unstaged changes).
 * Mirrors bash-guard's "guards measure the working tree" gate; ignores
 * `.claude/memory/*` the same way.
 */
export function unstagedTracked(cwd = ROOT) {
  const out = gitRun(["diff", "--name-only"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  if (out.code !== 0) throw new Error("Cannot inspect unstaged tracked changes");
  return out.out
    .split("\n")
    .map((s) => s.trim())
    .filter((f) => f && !f.startsWith(".claude/memory/"));
}

export function okPath(root = ROOT) {
  return path.join(root, OK_REL);
}

/** True when OKF holds `tree` and its mtime is within `freshMs`. */
export function isFreshHit(okFile, tree, { now = Date.now(), freshMs = FRESH_MS } = {}) {
  if (!tree || !fs.existsSync(okFile)) return false;
  let body;
  try {
    body = fs.readFileSync(okFile, "utf8");
  } catch {
    return false;
  }
  if (body !== tree) return false;
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(okFile).mtimeMs;
  } catch {
    return false;
  }
  return now - mtimeMs <= freshMs;
}

/** Load the curated test:guards file list from groups.json (source of truth). */
export function loadGuardFiles(root = ROOT) {
  const doc = JSON.parse(fs.readFileSync(path.join(root, "tests/groups.json"), "utf8"));
  const files = doc?.groups?.["test:guards"]?.files;
  if (!Array.isArray(files) || !files.length) {
    throw new Error("tests/groups.json has no test:guards.files list");
  }
  return files.slice();
}

/**
 * Write the cache file the way bash-guard does: raw tree hash, no trailing newline.
 * Never call this for a red / dirty / timed-out run.
 */
export function writeOk(okFile, tree) {
  fs.mkdirSync(path.dirname(okFile), { recursive: true });
  fs.writeFileSync(okFile, tree);
}

/** The pre-commit hook's `ratchets.mjs --auto-raise` budget: a per-file line growth up to it is booked at commit. */
const HOOK_ABSORB = 20;

/**
 * One line, with its fix, per per-file ceiling the worktree at `root` is OVER (#14833), by that checkout's own
 * ratchets.mjs. Tree-wide rows are left out: their verdict needs the merge base, and the ratchet test judges them.
 */
export async function overCeilingLines(root = ROOT) {
  const { load, measure, verdict, overLine, overCliLine, autoRaiseBlockReason } =
    await import(pathToFileURL(path.join(root, "tools/check/ratchets.mjs")).href);
  const { over } = verdict(await measure({ files: load().files, tree: {} }));
  return over.map((r) => (autoRaiseBlockReason(r, HOOK_ABSORB) === null
    ? `OVER   ${overLine(r)} — fix: just commit, the hook books this raise (ratchets.mjs --auto-raise); or shrink the file`
    : overCliLine(r)));
}

/**
 * The floor's cache write (tooling-fast.mjs). The hook exits on a cache hit before its --auto-raise step, so a tree
 * with an OVER per-file ceiling gets no verdict (#14833): the commit then books the raise or refuses. A ceiling check
 * that cannot run writes nothing either. → { wrote, lines }, the lines the floor prints.
 */
export async function seedGuardsCache(tree, { root = ROOT } = {}) {
  let over;
  try { over = await overCeilingLines(root); } catch (e) {
    return { wrote: false, lines: [`guards-seed: not written, the per-file ceilings could not be read (${String(e?.message || e).split("\n")[0]}); the commit hook runs the guards itself`] };
  }
  if (over.length) {
    return { wrote: false, lines: [`guards-seed: not written, ${over.length} per-file ceiling(s) OVER; the commit hook runs its ratchet step and the guards itself`,
      ...over.map((l) => `guards-seed: ${l}`)] };
  }
  writeOk(okPath(root), tree);
  return { wrote: true, lines: [`guards-seed: ${tree.slice(0, 12)} - commit this exact tree (stage every change) within ${FRESH_MS / 60000} min and the hook reuses this run's test:guards`] };
}

/**
 * @returns {{ hit: boolean, tree: string, message: string }}
 */
export function checkVerdict({ root = ROOT, freshMs = FRESH_MS, now = Date.now() } = {}) {
  let tree;
  try { tree = verdictTree(root); } catch { return { hit: false, tree: null, message: "guards: cache miss (Git state unreadable)" }; }
  const okFile = okPath(root);
  if (isFreshHit(okFile, tree, { now, freshMs })) {
    return { hit: true, tree, message: `guards: cache hit ${tree}` };
  }
  return { hit: false, tree, message: `guards: cache miss ${tree}` };
}

/** Accept local floor evidence only when every staged-tree guard ran fully. */
export function checkFloorVerdict({ root = ROOT, log, now = Date.now() } = {}) {
  const miss = { hit: false, message: "guards: local floor receipt did not certify the complete staged-tree guards" };
  try {
    const checkout = fs.realpathSync(root);
    const file = path.resolve(checkout, log);
    if (path.dirname(file) !== path.join(checkout, "artifacts/logs") ||
        !/^verification-[a-f0-9-]{36}\.log$/.test(path.basename(file)) ||
        ![file, verificationPath(file)].every((entry) => fs.realpathSync(entry) === entry && fs.statSync(entry).isFile())) return miss;
    const runtime = guardRuntime(checkout);
    if (!runtime) return miss;
    const source = verificationIdentity(checkout);
    if (!source.tree || source.tree !== verdictTree(checkout)) return miss;
    const evidence = readVerification(file, source, { includeGuards: true });
    const details = evidence.guards;
    if (evidence.status !== "current" || evidence.verdict !== "passed" || !details ||
        details.runtime !== runtime || details.notStarted !== 0 || !Array.isArray(details.fullPasses)) return miss;
    const age = now - Date.parse(details.finishedAt);
    if (!(age >= 0 && age <= FRESH_MS)) return miss;
    const selected = new Set(evidence.files);
    const fullyPassed = new Set(details.fullPasses);
    const roster = loadGuardFiles(checkout);
    if (selected.size !== evidence.files.length || fullyPassed.size !== details.fullPasses.length ||
        fullyPassed.size !== roster.length || !roster.every((test) => selected.has(test) && fullyPassed.has(test))) return miss;
    return { hit: true, tree: source.tree, message: `guards: verified local floor receipt for ${source.tree}` };
  } catch { return miss; }
}

/**
 * Per-file test tally, written as JSON when the run ends. runGuards loads this
 * module as a second `node --test` reporter (#10441 L3): exit status alone
 * passes a guard file that registers no tests or skips them all.
 * Shape: { "<path relative to cwd>": { pass, skip, todo, fail } }; suites and file wrappers are not tests.
 */
export default async function* countsReporter(source) {
  const counts = {};
  for await (const event of source) {
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const data = event.data || {};
    if (!data.file || data.details?.type === "suite") continue;
    // The per-file wrapper node reports for a file that registered no test is named after the file: not a test.
    if (data.nesting === 0 && path.resolve(String(data.name)) === data.file) continue;
    const rel = path.relative(process.cwd(), data.file).split(path.sep).join("/");
    const c = (counts[rel] ||= { pass: 0, skip: 0, todo: 0, fail: 0 });
    if (event.type === "test:fail") c.fail++;
    else if (data.skip !== undefined) c.skip++;
    else if (data.todo !== undefined) c.todo++;
    else c.pass++;
  }
  yield JSON.stringify(counts);
}

/** Roster files (in `list`) whose tally shows no executed passing test; every file when the tally is missing. */
export function emptyGuards(list, counts, root = ROOT) {
  if (!counts || typeof counts !== "object") return list.slice();
  const key = (file) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
  return list.filter((file) => !(counts[key(file)]?.pass > 0));
}

/** The `node --test` arguments: TAP on stdout (what guards-report.mjs parses) plus the per-file tally. */
export function guardArgs(list, countsFile) {
  return ["--test-reporter=tap", "--test-reporter-destination=stdout",
    `--test-reporter=${import.meta.url}`, `--test-reporter-destination=${countsFile}`, ...list];
}

/** TAP-shaped report lines, so guards-report.mjs (the hook's red report) names each empty file. */
export function emptyLines(empty) {
  return (empty || []).map((file) => `not ok 0 - guards-verdict: ${file} ran no tests (none registered, or every test skipped/todo)`);
}

function readCounts(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } finally { fs.rmSync(file, { force: true }); }
}

/**
 * Run the guard suite. Writes the cache only when green, every listed file ran
 * a test, and the worktree was clean (matched the index) both before and after.
 * `spawn(args, cwd)` receives the full `node --test` argument list after `--test`.
 *
 * @param {{ root?: string, files?: string[], spawn?: Function }} opts
 * @returns {{ status: number, wrote: boolean, tree: string|null, dirty: boolean, reason: string, empty?: string[] }}
 */
export function runGuards({
  root = ROOT,
  files,
  spawn = (args, cwd) =>
    spawnSync(process.execPath, ["--test", ...args], {
      cwd,
      encoding: "utf8",
      stdio: "inherit",
      // Node treats inherited test context as recursion and skips all files.
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT")),
    }),
} = {}) {
  const roster = loadGuardFiles(root);
  const list = files && files.length ? files : roster;
  const complete = list.length === roster.length && new Set(list).size === roster.length
    && roster.every((file) => list.includes(file));
  // A new attempt supersedes an earlier verdict, including on red or interruption.
  fs.rmSync(okPath(root), { force: true });
  let startTree = null, dirtyStart = null;
  try {
    startTree = verdictTree(root);
    dirtyStart = unstagedTracked(root);
  } catch { /* Unknown Git state cannot authorize a cache write. */ }
  const countsFile = path.join(root, "artifacts", `pre-commit-guards.counts-${process.pid}.json`);
  fs.mkdirSync(path.dirname(countsFile), { recursive: true });
  fs.rmSync(countsFile, { force: true });
  const r = spawn(guardArgs(list, countsFile), root);
  const counts = readCounts(countsFile);
  const status = r.status == null ? 1 : r.status;
  let tree = null, dirtyEnd = null;
  try {
    tree = verdictTree(root);
    dirtyEnd = unstagedTracked(root);
  } catch { /* Keep the suite's status, but refuse to cache unknown provenance. */ }
  const dirty = !!(dirtyStart?.length || dirtyEnd?.length);
  if (status !== 0) return { status, wrote: false, tree, dirty, reason: "red" };
  const empty = emptyGuards(list, counts, root);
  if (empty.length) return { status: 1, wrote: false, tree, dirty, reason: "empty-guard", empty };
  if (!complete) return { status: 0, wrote: false, tree, dirty, reason: "partial-suite" };
  if (!startTree || !tree || !dirtyStart || !dirtyEnd) {
    return { status: 0, wrote: false, tree, dirty, reason: "git-inspection" };
  }
  if (dirty) return { status: 0, wrote: false, tree, dirty: true, reason: "dirty-tree" };
  if (tree !== startTree) return { status: 0, wrote: false, tree, dirty: false, reason: "changed-tree" };
  writeOk(okPath(root), tree);
  return { status: 0, wrote: true, tree, dirty: false, reason: "green" };
}

async function main(argv) {
  const usage = "usage: node tools/ci/guards-verdict.mjs check [--floor-log LOG] | run [-- file.mjs…]";
  exitIfHelp(argv, usage);
  const cmd = argv[0];
  if (cmd !== "check" && cmd !== "run") {
    console.error(`guards-verdict: unknown command ${cmd || "(none)"}\n${usage}`);
    process.exit(2);
  }
  const dash = argv.indexOf("--");
  const files = dash >= 0 ? argv.slice(dash + 1).filter(Boolean) : [];
  if (cmd === "check") {
    const floorLog = argv.length === 3 && argv[1] === "--floor-log" && argv[2];
    if (argv.length !== 1 && !floorLog) { console.error(usage); process.exit(2); }
    const v = floorLog ? checkFloorVerdict({ root: ROOT, log: floorLog }) : checkVerdict({ root: ROOT });
    if (v.hit) {
      console.log(v.message);
      process.exit(0);
    }
    console.error(v.message);
    process.exit(1);
  }
  // The served generated files are gitignored (docs/notes/DEPLOY-TIME-GEN-2026-10-28.md); load-order and
  // global-registry read every FULL file, so build what is missing or stale first. They are ignored, so the
  // tree hash this verdict caches is unchanged. A fixture checkout without the generator skips it.
  const ensureMod = path.join(ROOT, "tools/gen/ensure-built.mjs");
  if (fs.existsSync(ensureMod)) {
    const { ensureBuilt, builtLine } = await import(pathToFileURL(ensureMod).href);
    const line = builtLine(ensureBuilt());
    if (line) console.error(`guards: ${line}`);
  }
  const result = runGuards({ root: ROOT, files: files.length ? files : undefined });
  for (const line of emptyLines(result.empty)) console.log(line);
  if (result.wrote) {
    console.error(`guards: cached green ${result.tree}`);
  } else if (result.status === 0) {
    const reason = { "dirty-tree": "dirty worktree (stage or stash unstaged tracked files)",
      "partial-suite": "only a subset of the guards roster ran", "changed-tree": "the index tree changed during execution",
      "git-inspection": "Git provenance could not be inspected" }[result.reason];
    console.error(`guards: green but ${reason} — cache not written`);
  }
  process.exit(result.status);
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) await main(process.argv.slice(2));
