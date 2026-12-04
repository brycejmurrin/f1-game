#!/usr/bin/env node
// @doc Structural floor or `--changed` edit loop, `--jobs=N`; `--bg` detaches, prints a waiter; `--last` re-reads; exports it.
// @section runner
/**
 * tooling-fast.mjs — run the structural unit suites with per-file progress.
 *
 * `npm run test:tooling-fast` used to dump ~80 files into one `node --test`
 * invocation, which parallelises by default and floods the terminal. This
 * runner owns the scheduling instead, and BUFFERS each file's output to emit it
 * whole on completion. The buffering is what made the log readable; running one
 * file at a time was never the part that fixed it.
 *
 * So `--jobs=N` runs N files at once and the log reads exactly as before: one
 * START and one PASS/FAIL per file, each with its own index and duration.
 * DEFAULT 1, so every existing caller is byte-identical; local runs pass --jobs=3
 * (AGENTS.md rule 4: a CPU-wide default is the box load that times runs out).
 *
 * WHY, measured here: the serial suite is ~230 s and the deploy pays it once per
 * push ATTEMPT. With five or six agent sessions landing on the deploy branch at
 * a median gap of 165 s, a 230 s window loses the race often — two of one
 * session's deploys were rejected once each and paid a full re-verify. Shrinking
 * the window shrinks the race for EVERY attempt, and it is the only lever left:
 * deploy.mjs cannot narrow a shipped-code retry, because pick-tests maps any
 * js/ or css/ edit to the whole tooling-fast group (see its RULES).
 *
 *   node tools/ci/tooling-fast.mjs                  # full suite, serial
 *   node tools/ci/tooling-fast.mjs --changed        # vs origin/<deploy> (else local <deploy>; neither: exit 4), untracked files included: affected files only
 *   node tools/ci/tooling-fast.mjs --changed --no-sync-shortcut  # a HEAD that is a pure deploy-tip merge selects gen:check + docs only; this selects the branch diff (preflip-probe)
 *   node tools/ci/tooling-fast.mjs --changed --with-vm  # also the gate-only game-vm suites that name a changed path (minutes each)
 *   node tools/ci/tooling-fast.mjs --jobs=3         # …three at a time
 *   node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg  # detached: pid + the ONE wait-for line to arm; log artifacts/logs/floor-<branch>.log (#8052)
 *   node tools/ci/tooling-fast.mjs --last           # that log's verdict and FAIL blocks again (never pgrep, never tail a task .output)
 *   node tools/ci/tooling-fast.mjs --stop           # stop the registered run's whole process tree (artifacts/run/tooling-fast.json); never pkill -f / a PID kill
 *   node tools/ci/tooling-fast.mjs --print-scope    # CI guards shards: mode=full|changed (see guardsScope)
 *   node tools/ci/tooling-fast.mjs --bail           # stop STARTING files after the first failure (CI guard shards)
 *   node tools/ci/tooling-fast.mjs --changed --quiet  # console: FAIL lines, their detail and the verdict only (the log keeps START/PASS)
 *   node tools/ci/tooling-fast.mjs tests/unit/x…    # subset (same logging)
 *   … --order=list                                   # list order, not longest-first
 *   … --record                                       # rewrite tests/data/tooling-fast-timings.json
 *   … --test-timeout=S --file-timeout=S              # per-test / per-file bounds (seconds)
 *
 * `--jobs=N`, never `--jobs N`: a flag whose value is a bare positional gets
 * swallowed into the file list by the `!a.startsWith("--")` filter below. This
 * repo has shipped that bug once already — tools/ci/pick-tests.mjs documents
 * `--since HEAD~3` being read as a changed FILE. The `=` form cannot do it.
 *
 * The file list is the source of truth for coverage (test-coverage-audit
 * imports TOOLING_FAST_FILES). Keep package.json as `node tools/ci/tooling-fast.mjs`.
 *
 * NOT IN THE FLOOR, ON PURPOSE (audit4 E1, 2026-10-26): the files of node-plan's
 * ALWAYS_ON_TOPICAL groups (net-unit, state-unit, audio-unit, garage-unit, mcp …).
 * Those groups run on EVERY CI run as their own job, so CI's always-on node groups
 * are their gate; 199 of them used to sit here too and ran twice (−470 s local /
 * −599 s CI CPU per floor run once removed). `--changed` still selects them from
 * that pool when the diff's pins point at them, so the edit loop keeps them.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const require = createRequire(import.meta.url);
const { augmentNodeCompileCache } = require("../lib/node-compile-cache.cjs");
import { changedPaths, changedWithUntracked, noDeployBaseMessage, resolveDeployBase } from "../lib/changed-files.mjs";
import { loadGroups, filesOnly } from "../gen/gen-test-groups.mjs";
import { workTreeId } from "../lib/work-tree-id.mjs";
import { verificationIdentity, beginVerification, finishVerification, guardRuntime, verificationMarker } from "./verification-receipt.mjs";
import { DEPLOY_BRANCH, selectionReceipt } from "./pick-tests.mjs";
import { TRACKED, circuitsOf, circuitsTouched, isDocsOnly } from "./select-specs.mjs";
// Cycle-safe: node-plan reads TOOLING_FAST_FILES only inside functions, and this
// module reads ALWAYS_ON_TOPICAL only inside topicalPool().
import { ALWAYS_ON_TOPICAL } from "./node-plan.mjs";
import { DOCS_FAST_TEST_FILES } from "./docs-fast-tests.mjs";
import { waiterCommand } from "./wait-for.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOGDIR = path.join(ROOT, "artifacts/logs");
// NOT "tooling-fast.log": that is the path tools/ci/test-bg.mjs gives the
// tooling-fast GROUP log, and writing the suite summary there truncated the
// group's START header out from under the child's appends.
const LOGFILE = path.join(LOGDIR, "tooling-fast-suite.log");

/**
 * The file list, read from tests/groups.json's `toolingFast` at import time
 * (2026-10-26). It used to be a 1,512-line block generated INTO this module,
 * which made this file a merge-conflict hot spot (5 conflicts / 228 two-sided
 * merges in one week; docs/notes/TOOLING-CONSOLIDATION-2026-10-26.md): every
 * PR that added a unit test edited both groups.json and this file. The `//`
 * note entries (why a file earns its place) stay beside their file in
 * groups.json and are dropped here.
 * @type {readonly string[]}
 */
export const TOOLING_FAST_FILES = Object.freeze(filesOnly(loadGroups().toolingFast));

const loadavgLine = () => {
  try {
    const [a, b, c] = os.loadavg().map((n) => n.toFixed(2));
    return `loadavg=${a} ${b} ${c}`;
  } catch (_) {
    return "loadavg=?";
  }
};

const fmtDur = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

/* LONGEST FIRST (2026-09-25). The pool used to start files in LIST order, and
 * the list is ordered by when a file was added, so the ~30-60 s files (game-vm,
 * parts-distinct-mesh, car-mesh-anchors, session-entry-vm …) started wherever
 * they happened to sit — one of them starting last leaves the other workers
 * idle while it runs alone. Scheduling longest-processing-time first is the
 * textbook fix for that tail (Graham's LPT bound: within 4/3 of optimal).
 *
 * The durations come from the last full run on THIS box when there is one
 * (artifacts/logs/tooling-fast-timings.json, written at the end of every full
 * run) and otherwise from the committed tests/data/tooling-fast-timings.json,
 * which is what a fresh CI runner reads. A file with no recorded duration is
 * scheduled FIRST: an unmeasured file is the one that may be slow, and a few
 * fast files started early cost nothing. `--order=list` restores list order;
 * `--record` rewrites the committed table from this run. */
export const TIMINGS_FILE = path.join(ROOT, "tests/data/tooling-fast-timings.json");
const LOCAL_TIMINGS_FILE = path.join(LOGDIR, "tooling-fast-timings.json");

/** { <repo-relative file>: ms } — local measurements override committed ones. */
export function loadTimings(files = [TIMINGS_FILE, LOCAL_TIMINGS_FILE]) {
  const out = {};
  for (const f of files) {
    try { Object.assign(out, JSON.parse(fs.readFileSync(f, "utf8")).ms || {}); } catch (_) { /* absent or unreadable: no hint */ }
  }
  return out;
}

/** Longest recorded duration first; unmeasured files ahead of all of them, in
 *  list order; ties keep list order (the sort is stable). Pure. */
export function scheduleLongestFirst(files, timings = {}) {
  const key = (f) => { const v = timings[path.isAbsolute(f) ? path.relative(ROOT, f) : f]; return typeof v === "number" ? v : Infinity; };
  return files.map((f, i) => ({ f, i, ms: key(f) }))
    .sort((a, b) => (b.ms - a.ms) || (a.i - b.i)).map((x) => x.f);
}

/** Estimate the local worker critical path for a selected file set. The real
 * runner uses the same longest-first order and assigns each file to the least
 * loaded worker, so this is a useful pre-PR wall-time estimate rather than a
 * misleading sum. Unknown files remain visible in `unmeasured`; their cost is
 * intentionally not invented. */
export function estimateToolingFast(files, timings = loadTimings(), jobs = 1) {
  const workerCount = Math.max(1, Number(jobs) || 1);
  const loads = Array(workerCount).fill(0);
  const rows = files.map((file, index) => ({
    file,
    index,
    ms: typeof timings[file] === "number" ? timings[file] : null,
  })).sort((a, b) => (b.ms ?? -1) - (a.ms ?? -1) || a.index - b.index);
  const unmeasured = [];
  for (const row of rows) {
    if (row.ms === null) unmeasured.push(row.file);
    const worker = loads.indexOf(Math.min(...loads));
    loads[worker] += row.ms ?? 0;
  }
  return {
    totalMs: loads.reduce((sum, ms) => sum + ms, 0),
    criticalPathMs: Math.max(...loads),
    workerMs: loads,
    unmeasured,
  };
}

/** The `# tests / # pass / # fail / # skipped / # todo / # cancelled` footer of a TAP run (null for a missing one). */
export function tapSummary(text) {
  const out = {};
  for (const k of ["tests", "pass", "fail", "cancelled", "skipped", "todo"]) {
    const m = new RegExp(`^# ${k} (\\d+)\\s*$`, "m").exec(String(text || "").replace(/\r/g, ""));
    out[k] = m ? Number(m[1]) : null;
  }
  return out;
}

/** Account for the one optional E2E probe that the ordinary local guard command skips. */
export function eligibleGuardPass(file, stdout) {
  const tap = tapSummary(stdout);
  const optionalE2e = process.env.APEX_RUNNER_E2E !== "1" && file === "tests/unit/twinned-specs.test.mjs" &&
    /^ok \d+ - run-playwright on a fully twinned spec runs only the node twin \(E2E, APEX_RUNNER_E2E=1\) # SKIP set APEX_RUNNER_E2E=1 \(by hand or in a serial lane\): spawns the real runner\r?$/m.test(stdout);
  return tap.pass > 0 && tap.tests === tap.pass + tap.skipped && tap.fail === 0 && tap.cancelled === 0 && tap.todo === 0 &&
    (tap.skipped === 0 || (tap.skipped === 1 && optionalE2e));
}

/** Files whose tests are LEGITIMATELY all-skipped on some machines (a precondition the runner cannot
 *  provide). Row = repo-relative file -> why. Empty by default: a skip-everything file is a red until
 *  somebody writes the reason down. */
export const ALL_SKIP_OK = Object.freeze({});

/**
 * Exit 0 is not a verdict: a file that registers no test, skips every test, or calls
 * `process.exit(0)` before its tests run all exit 0 with a green-looking TAP footer.
 * Returns the reason a CLEAN exit does not count as a pass, or null.
 * @param {string} text  the child's stdout+stderr
 * @param {string} [file] repo-relative path (for the ALL_SKIP_OK opt-out)
 */
export function emptyRunReason(text, file = "") {
  const s = tapSummary(text);
  if (s.tests === null) return "no TAP footer (the file exited before the runner finished; process.exit(0)?)";
  if (s.tests === 0) return "ran zero tests (an empty file, or process.exit(0) before the tests ran)";
  // Measured (node v-current): a file that registers no test — an empty module, or one that calls
  // process.exit(0) at import — is counted by `node --test` as ONE passing test named after the file.
  if (s.tests === 1 && file) {
    const only = /^(?:not )?ok \d+ - (.+)$/m.exec(String(text || "").replace(/\r/g, ""));
    const base = file.split("/").pop();
    if (only && only[1].trim().endsWith(base)) return "registered no tests (node counted the file itself as the one test; an empty module or process.exit(0) at import)";
  }
  const done = s.pass + s.fail + s.skipped + s.todo + s.cancelled;
  if (done !== s.tests) return `only ${done} of ${s.tests} registered tests reported (process.exit(0) mid-run?)`;
  if (s.pass === 0 && !Object.hasOwn(ALL_SKIP_OK, file)) {
    return `no test passed (${s.skipped} skipped, ${s.todo} todo) — a file that skips everything verifies nothing; `
      + "list it in ALL_SKIP_OK with the reason if the skip is legitimately conditional";
  }
  return null;
}

/** Pull the diagnosable TAP failure lines from a child's stdout+stderr.
 *  Node's TAP puts deepEqual diffs under `error: |-` and array members under
 *  `actual:` / `expected:` as `0: …` rows — keeping only the bare keys left
 *  Structural guards red on 2026-10-04 with empty Expected/Received
 *  (run 37171017859, ratchets.test.mjs). */
export function tapFailureDetail(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const out = [];
  let inError = false;
  for (const L of lines) {
    if (/^\s+(error:|name: 'AssertionError'|expected:|actual:|operator:)/.test(L)) {
      out.push(L);
      inError = /^\s+error:/.test(L);
      continue;
    }
    // Indexed actual/expected members: `    0: 'js/net/lobby.js lines: …'`
    if (/^\s+\d+:/.test(L)) { out.push(L); inError = false; continue; }
    // YAML block-scalar body under `error: |-` (the deepEqual +/- dump).
    if (inError && /^\s{4,}\S/.test(L)) { out.push(L); continue; }
    if (inError && /^\s*$/.test(L)) { out.push(L); continue; }
    inError = false;
  }
  return out;
}

/** Workflow commands use different escaping for data and properties.
 * https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-error-message */
const workflowEscape = (value, property = false) => {
  const escaped = String(value).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  return property ? escaped.replace(/:/g, "%3A").replace(/,/g, "%2C") : escaped;
};

/** Only structured terminal failures become commands; TAP remains ordinary log data.
 * Nine file errors leave one of Actions' ten per-step errors for the omission count. */
export function workflowFailureAnnotations(results, env = process.env) {
  if (env.GITHUB_ACTIONS !== "true") return [];
  const failed = results.filter((r) => r.ok === false);
  const annotation = (file, message) => `::error file=${workflowEscape(file, true)},title=Tooling-fast failure::${workflowEscape(message.slice(0, 1024))}`;
  const commands = failed.slice(0, 9).map((r) => {
    const safe = typeof r.file === "string" && r.file.length <= 256
      && /^(?:[A-Za-z0-9_.%, -]+\/)*[A-Za-z0-9_.%, -]+$/.test(r.file)
      && r.file.split("/").every((part) => part !== "." && part !== "..");
    const file = safe ? r.file : "tools/ci/tooling-fast.mjs";
    const exit = Number.isInteger(r.exit) ? r.exit : "unknown";
    const signal = typeof r.signal === "string" && /^[A-Z0-9]{1,24}$/.test(r.signal) ? r.signal : "none";
    const duration = Number.isFinite(r.durationMs) && r.durationMs >= 0 ? Math.round(r.durationMs) : "unknown";
    const reason = r.missing ? "missing-file" : r.timedOut ? "timeout" : r.empty ? "empty-run" : "exit";
    return annotation(file, `${safe ? r.file : "Unavailable or unsafe test path"}: ${reason}; exit=${exit}; signal=${signal}; durationMs=${duration}`);
  });
  if (failed.length > 9) commands.push(annotation("tools/ci/tooling-fast.mjs", `${failed.length - 9} additional failed files omitted from annotations; see the tooling-fast log.`));
  return commands;
}

/* A HUNG FILE FAILS BY NAME. Without a bound a file that never exits (an open
 * handle, a never-settled await) runs until the CI job's timeout-minutes, and
 * the job reports `cancelled` with every START line but no verdict — the shape
 * AGENTS.md rule 8 teaches everyone to read as a busy runner. Two layers:
 *   --test-timeout   node's own bound (ms, default Infinity:
 *                    https://nodejs.org/api/cli.html#--test-timeout). It bounds
 *                    each test (isolation "none", below: the file is no longer
 *                    a test of its own) — a stuck one fails as
 *                    `not ok … test timed out after Nms` with its name;
 *   the file timer   a hard wall per FILE, a minute later, because the
 *                    timeout cannot see work outside a test (a handle that
 *                    keeps the process alive after the last test). SIGKILLs
 *                    the child's whole process group, logs FAIL reason=timeout.
 * SIZED FOR A LOADED BOX: flyby-shots, the slowest file, measured 370 s at
 * loadavg ~15 on 4 cores (2026-09-25) and hit a 300 s bound at loadavg 20, so
 * 540 s; the 600 s wall still lands inside ci.yml's 15-minute guards job for a
 * file that starts first, which longest-first makes the slow ones do.
 * APEX_TOOLING_TEST_TIMEOUT_S / APEX_TOOLING_FILE_TIMEOUT_S override both. */
/* NO SECOND PROCESS PER FILE (#3885). This runner already gives each file its
 * own process, so node's default `--test-isolation=process` only adds a
 * grandchild whose results reach `node --test` as a v8-serialized stream on
 * stdout. Node 22's parser of that stream (lib/internal/test_runner/runner.js,
 * FileTest.parseMessage) defers a chunk's trailing 0xFF as a possible header
 * byte, then re-appends it AFTER the next chunk whenever the buffer head is
 * shorter than a frame header — a pipe read that ends 5 bytes into a frame
 * whose next byte is 0xFF scrambles the frame, and #drainRawBuffer then loops
 * forever on a message that can never complete: 100 % of one core, SIGTERM
 * unhandled (the handler is JS), no --test-timeout (the tests already ended).
 * Read sizes follow load, so it struck at random: perf-governor.test.mjs,
 * loadavg 7, ok 64 then silence until the 600 s wall (run 40411198783).
 * Repro: a test whose last stdout bytes are FF 0F 00 hangs `node --test`;
 * tooling-fast-runner.test.mjs pins it. Fixed upstream on main
 * (#pendingPartialV8Header), in no release as of v26.0.0. Isolation "none"
 * runs the file inside the runner, so no stream exists to misparse; the
 * per-test timeout still names a stuck test. Spelled --experimental-test-isolation
 * before v23.6 (https://nodejs.org/api/cli.html#--test-isolationmode). */
const [NODE_MAJOR, NODE_MINOR] = process.versions.node.split(".").map(Number);
export const TEST_ISOLATION_FLAG = NODE_MAJOR > 23 || (NODE_MAJOR === 23 && NODE_MINOR >= 6)
  ? "--test-isolation=none" : "--experimental-test-isolation=none";

const PER_TEST_TIMEOUT_MS = (Number(process.env.APEX_TOOLING_TEST_TIMEOUT_S) || 540) * 1000;
const PER_FILE_TIMEOUT_MS = (Number(process.env.APEX_TOOLING_FILE_TIMEOUT_S) || 600) * 1000;
const FLOOR_PROGRESS_INTERVAL_MS = 1000;
const FLOOR_PROGRESS_LIMIT = 8;
const LOCAL_PREFLIGHT_FILES = [
  "tests/unit/docs-integrity.test.mjs",
  "tests/unit/git-fixture-env.test.mjs",
  "tests/unit/test-helper-ratchets.test.mjs",
];

/**
 * Run the structural suites one file at a time.
 * @param {string[]} [files]
 * @param {{ logPath?: string, preflightFiles?: string[], isolatedFiles?: string[], workflowAnnotations?: boolean, progress?: Function }} [opts]
 * @returns {{ ok: boolean, passed: number, failed: number, results: object[], notStarted: number }}
 */
export async function runToolingFast(files = [...TOOLING_FAST_FILES], opts = {}) {
  const jobs = Math.max(1, Number(opts.jobs) || 1);
  const logPath = opts.logPath || LOGFILE;
  const testTimeoutMs = Number(opts.testTimeoutMs) || PER_TEST_TIMEOUT_MS;
  const fileTimeoutMs = Number(opts.fileTimeoutMs) || PER_FILE_TIMEOUT_MS;
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const timings = opts.order === "list" ? {} : (opts.timings || loadTimings());
  if (opts.order !== "list") files = scheduleLongestFirst(files, timings);
  const lines = [];
  // --quiet keeps START/PASS lines in the log only: a 13-57K console was measured in Cursor agents' context (2026-10-21).
  const emit = (msg) => {
    const line = `[tooling-fast] ${msg}`;
    if (!opts.quiet || !/^(START|PASS) /.test(msg)) console.log(line);
    lines.push(line);
  };

  // The ready stamp names the tree this run MEASURED (tools/lib/work-tree-id.mjs),
  // not HEAD read afterwards: the edit loop runs the suite on a dirty tree, and
  // a stamp of HEAD blessed a committed tip the suite never saw (ledger M36).
  // CLI subset runs also retain source-bound evidence; only a full suite stamps.
  const rel = (f) => (path.isAbsolute(f) ? path.relative(ROOT, f) : f).replace(/\\/g, "/");
  // car-shade's unchanged CPU benchmark measured 1875 ms alongside other
  // files versus 293–562 ms alone. game-vm's unchanged 12 s boot/race wall
  // measured 40.5 s alongside other VM files versus 8.03 s alone. Run these
  // performance contracts exclusively; assertions, deadlines and pool limits stay intact.
  const isolated = new Set((opts.isolatedFiles || loadGroups().isolatedFiles || []).map(rel));
  const preflight = new Set((opts.preflightFiles || []).map(rel));
  const preflightFiles = files.filter((file) => preflight.has(rel(file)));
  const isolatedFiles = files.filter((file) => !preflight.has(rel(file)) && isolated.has(rel(file)));
  const serialCount = preflightFiles.length + isolatedFiles.length;
  files = [...preflightFiles, ...isolatedFiles, ...files.filter((file) => !preflight.has(rel(file)) && !isolated.has(rel(file)))];
  const ran = new Set(files.map(rel));
  const fullSuite = ran.size === TOOLING_FAST_FILES.length && TOOLING_FAST_FILES.every((f) => ran.has(f));
  const source = opts.verification ? verificationIdentity(ROOT) : null;
  const evidenceLog = opts.verification ? path.join(path.dirname(logPath), `verification-${randomUUID()}.log`) : null;
  const runtime = evidenceLog ? guardRuntime(ROOT) : null;
  const guardFiles = new Set(runtime ? loadGroups().groups?.["test:guards"]?.files : []);
  const fullPasses = [];
  const evidence = evidenceLog ? beginVerification({ logPath: evidenceLog, files: files.map(rel), source, runtime }) : null;
  if (evidence) emit(verificationMarker(evidence).replace(/^\[tooling-fast\] /, ""));
  const startHead = source?.head || (fullSuite ? spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim() : "");
  const startTree = source?.tree || (fullSuite ? workTreeId(ROOT) : null);

  const suiteStart = Date.now();
  const startedAt = new Date(suiteStart).toISOString();
  emit(`suite start at=${startedAt} files=${files.length} concurrency=${jobs} ${loadavgLine()}`);
  const unmeasured = files.filter((f) => typeof timings[path.isAbsolute(f) ? path.relative(ROOT, f) : f] !== "number").length;
  emit(opts.order === "list" ? "order=list" :
    `order=longest-first (${files.length - unmeasured} with a recorded duration, ${unmeasured} unmeasured scheduled first) ` +
    `test-timeout=${fmtDur(testTimeoutMs)} file-timeout=${fmtDur(fileTimeoutMs)}`);

  if (preflightFiles.length) emit(`preflight prefix=${preflightFiles.map(rel).join(",")} node=${process.version}`);
  if (isolatedFiles.length) emit(`isolated prefix=${isolatedFiles.map(rel).join(",")} before parallel pool; order applies within each phase`);

  const results = [];
  let passed = 0;
  let failed = 0;
  const active = new Map();
  const reportProgress = () => opts.progress({ phase: "testing", total: files.length, completed: passed + failed, failed,
    active: [...active.values()].slice(0, FLOOR_PROGRESS_LIMIT), activeCount: active.size });
  const progressTimer = opts.progress && setInterval(reportProgress, FLOOR_PROGRESS_INTERVAL_MS);
  if (progressTimer) {
    progressTimer.unref();
    reportProgress();
  }
  // Each child leads its own process group (see runOne), so a signal to THIS
  // process no longer reaches them by itself: forward it, then exit, or an
  // interrupted run (Ctrl-C, test-bg --stop) would orphan every file in flight.
  const live = new Set();
  // NODE_TEST_CONTEXT is how node's runner marks the process it spawned for a
  // test file. Inherited by a nested `node --test` (this runner called from a
  // test, e.g. tooling-fast-runner.test.mjs), it switches that child into
  // report-to-parent mode, where a failing or hung file exits 0 — measured:
  // both hang tests "passed" until this line. Each child is a fresh runner.
  const childEnv = { ...process.env, ...augmentNodeCompileCache(process.env, ROOT) };
  delete childEnv.NODE_TEST_CONTEXT;
  delete childEnv.APEX_TOOLING_PROGRESS_ID;
  const reap = (sig) => {
    for (const c of live) { try { process.kill(-c.pid, "SIGKILL"); } catch (_) { /* already gone */ } }
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  const onSig = { SIGINT: () => reap("SIGINT"), SIGTERM: () => reap("SIGTERM") };
  for (const [s, fn] of Object.entries(onSig)) process.on(s, fn);

  // One file, start to verdict. spawnSync CANNOT be pooled — it blocks the only
  // thread, so N of them still run strictly one after another; the first draft of
  // this did exactly that and was serial with extra ceremony. Async spawn, awaited.
  const runOne = (file, n) => new Promise((resolve) => {
    const abs = path.isAbsolute(file) ? file : path.join(ROOT, file);
    const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
    const t0 = Date.now();
    emit(`START ${n}/${files.length} ${rel} at=${new Date(t0).toISOString()} ${loadavgLine()}`);

    if (!fs.existsSync(abs)) {
      failed++;
      const dur = Date.now() - t0;
      emit(`FAIL  ${n}/${files.length} ${rel} duration=${fmtDur(dur)} reason=missing-file`);
      results.push({ file: rel, ok: false, durationMs: dur, exit: null, missing: true });
      return resolve();
    }

    // detached: the child leads its own process group, so the file timer can
    // kill `node --test` and anything the file spawned in one signal.
    // The failure parser below consumes TAP. Node 23+ defaults to spec even
    // when stdout is piped, so the wire format must be explicit.
    // https://nodejs.org/api/test.html#test-reporters
    const child = spawn(process.execPath,
                        ["--test", TEST_ISOLATION_FLAG, "--test-reporter=tap", "--test-concurrency=1", `--test-timeout=${testTimeoutMs}`, abs],
                        { cwd: ROOT, env: childEnv, detached: true });
    live.add(child);
    if (progressTimer) active.set(n, rel.slice(0, 200));
    let out = "", err = "", timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, "SIGKILL"); } catch (_) { try { child.kill("SIGKILL"); } catch (_) { /* gone */ } }
    }, fileTimeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => { err += String(e && e.message || e); });
    child.on("close", (status, signal) => {
    clearTimeout(timer);
    const r = { status, stdout: out, stderr: err };
    const dur = Date.now() - t0;
    const cleanExit = r.status === 0 && !timedOut;
    const empty = cleanExit ? emptyRunReason((r.stdout || "") + (r.stderr || ""), rel) : null;
    const ok = cleanExit && !empty;
    if (ok && guardFiles.has(rel) && eligibleGuardPass(rel, r.stdout)) fullPasses.push(rel);
    if (ok) passed++; else failed++;
    const verdict = ok ? "PASS" : "FAIL";
    live.delete(child);
    active.delete(n);
    emit(`${verdict}  ${n}/${files.length} ${rel} duration=${fmtDur(dur)} exit=${r.status ?? signal}` +
      `${timedOut ? ` reason=timeout (no exit within ${fmtDur(fileTimeoutMs)}; process group killed)` : ""}` +
      `${empty ? ` reason=empty-run (${empty})` : ""} ${loadavgLine()}`);
    if (!ok) {
      const text = ((r.stdout || "") + (r.stderr || "")).replace(/\r/g, "");
      const notoks = text.split("\n").filter((L) => /^not ok /.test(L));
      if (notoks.length) {
        emit(`  | failed ${notoks.length} subtest(s):`);
        for (const L of notoks) emit(`  | ${L}`);
      }
      // Assertion bodies sit under each `not ok` TAP block. Keep them short
      // (name/error/expected/actual + deepEqual body) so a FAIL is diagnosable
      // without dumping the whole TAP stream into the sequential log.
      const detail = tapFailureDetail(text);
      for (const L of detail.slice(0, 40)) emit(`  | ${L.trimEnd()}`);
      if (detail.length > 40) emit(`  | … ${detail.length - 40} more assertion lines`);
      if (!notoks.length && !detail.length) {
        const tail = text.trim().split("\n").slice(-20);
        for (const L of tail) emit(`  | ${L}`);
      }
    }
    results.push({ file: rel, ok, durationMs: dur, exit: r.status,
      ...(signal ? { signal } : {}), ...(timedOut ? { timedOut: true } : {}), ...(empty ? { empty: true } : {}) });
      resolve();
    });
  });

  // N in flight, each worker pulling the next index off a shared cursor. Node's
  // own --test-concurrency stays 1 INSIDE each child: the parallel unit is one
  // FILE per process, which is what these suites are isolated at. Two files
  // sharing a fixed path or port would surface here, which is why this was
  // measured against a serial run rather than assumed equivalent.
  // --bail (CI guard shards, 2026-10-16 CI jobs review): once any file has
  // failed, no further file STARTS; the files already in flight finish, so the
  // log still names every failure that was running. A red shard used to run a
  // mean 5.9 min after its first failure. The verdict line is unchanged.
  const bail = opts.bail === true;
  const entries = files.map((file, index) => ({ file, index }));
  const serialEntries = entries.slice(0, serialCount);
  const parallelEntries = entries.slice(serialCount);
  let started = 0;
  for (const entry of serialEntries) {
    if (bail && failed > 0) break;
    started++;
    await runOne(entry.file, entry.index + 1);
  }
  let next = 0;
  const worker = async () => {
    while (true) {
      if (bail && failed > 0) return;
      const entry = parallelEntries[next++];
      if (!entry) return;
      started++;
      await runOne(entry.file, entry.index + 1);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, parallelEntries.length) }, worker));
  const notStarted = bail && failed > 0 ? files.length - started : 0;
  if (progressTimer) clearInterval(progressTimer);
  if (notStarted) emit(`bail: stopped starting files after the first failure; ${notStarted} of ${files.length} file(s) not started`);

  const suiteDur = Date.now() - suiteStart;
  const ok = failed === 0;
  emit(`suite end at=${new Date().toISOString()} duration=${fmtDur(suiteDur)} ` +
    `passed=${passed} failed=${failed} ${loadavgLine()}`);
  // The tree must be the same before and after the run: an edit made while
  // the suite ran (the edit hook blocks only a live BROWSER run) means the
  // verdict is about neither tree.
  const endSource = opts.verification ? verificationIdentity(ROOT) : null;
  const endTree = endSource?.tree || (fullSuite && startTree ? workTreeId(ROOT) : null);
  const stampTree = ok && fullSuite && startTree && startTree === endTree ? startTree : null;
  if (stampTree) emit(`= tree ${stampTree} head ${startHead}`);
  // --quiet drops PASS lines, so a red run names its files and its log here, always, before the verdict.
  if (!ok) {
    const bad = results.filter((r) => !r.ok).map((r) => r.file);
    emit(`failing files: ${bad.join(" ") || "(none finished)"}`);
    emit(`log: ${path.relative(ROOT, logPath) || logPath}`);
    // Imported runners often exercise intentional failure fixtures inside a
    // passing unit suite. Only the CLI opts into publishing their outcomes.
    if (opts.workflowAnnotations === true) for (const command of workflowFailureAnnotations(results)) console.log(command);
  }
  emit(`= run ${ok ? "passed" : "failed"} (${passed} passed, ${failed} failed)`);
  for (const [s, fn] of Object.entries(onSig)) process.off(s, fn);

  fs.writeFileSync(logPath, lines.join("\n") + "\n");
  if (evidenceLog) {
    fs.writeFileSync(evidenceLog, lines.join("\n") + "\n");
    if (!finishVerification(evidence, { logPath: evidenceLog, source: endSource, ok, notStarted,
      runtime: runtime ? guardRuntime(ROOT) : null, fullPasses })) {
      console.warn("[tooling-fast] source receipt unavailable; verdict remains historical evidence only");
    } else console.log(`[tooling-fast] source receipt: ${path.relative(ROOT, evidenceLog)}.receipt.json`);
  }
  // Full-suite green on an UNCHANGED tree → stamp it for ready-gate.mjs
  // (draft→ready must not flip without tooling-fast evidence; #1111
  // designer-canvas). The stamp is the START head plus the tree hash the suite
  // measured; ready-gate compares that hash with the tip commit's tree, and
  // the `= tree` line above ties the log to the same run. Subset / shard runs
  // and failures leave any prior stamp alone so a partial re-run cannot bless
  // a tip that never passed the full suite. (`ran` is a set: longest-first
  // reorders `files`.)
  if (stampTree) {
    try {
      const { stampReadySha } = await import("./ready-gate.mjs");
      if (startHead) stampReadySha(startHead, { tree: stampTree });
    } catch (_) { /* stamp is advisory for ready-gate; never fail the suite */ }
  }
  // Every run teaches the next one: the passing files' durations go to the
  // local table (a timed-out or failed file's duration says nothing about its
  // normal cost). --record also rewrites the committed table CI reads.
  const measured = Object.fromEntries(results.filter((r) => r.ok).map((r) => [r.file, Math.round(r.durationMs / 10) * 10]));
  const merge = (file, note) => {
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(file, "utf8")).ms || {}; } catch (_) { /* first run */ }
    const ms = Object.fromEntries(Object.entries({ ...prev, ...measured }).sort(([a], [b]) => a.localeCompare(b)));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ _doc: note, jobs, ms }, null, 2) + "\n");
  };
  if (opts.localTimingsPath !== null) {
    try { merge(opts.localTimingsPath || LOCAL_TIMINGS_FILE, "local per-file durations from the last tooling-fast run on this box (ms); overrides tests/data/tooling-fast-timings.json"); }
    catch (_) { /* a hint cache; never fail a run over it */ }
  }
  if (opts.record) {
    merge(TIMINGS_FILE, "Per-file tooling-fast durations (ms) for longest-first scheduling (tools/ci/tooling-fast.mjs). " +
      "Rewritten by `node tools/ci/tooling-fast.mjs --jobs=3 --record`; order hints only — a missing or stale entry never fails anything.");
  }
  return { ok, passed, failed, results, logPath, notStarted };
}

export const DEFAULT_JOBS = 1;

/** THE CLI'S OWN WIDTH WHEN NO --jobs IS GIVEN (2026-10-24, BUILD-HUNT B4).
 *  Serial, the full floor is ~47 min of file time on a 4-core container; at
 *  --jobs=3 it measured 16.1 min. deploy.mjs's gate measured --jobs=2 peaking
 *  at loadavg 2.57, under the >= 3 line this repo calls too busy to measure.
 *  So `npm run test:tooling-fast` takes AUTO_JOBS only on a quiet box: no live
 *  Playwright suite or host browser (rule 4: no node suite on top of a browser
 *  run) and 1-min loadavg under AUTO_JOBS_MAX_LOAD; otherwise DEFAULT_JOBS.
 *  An explicit --jobs (CI's 4, the deploy gate's 2) and the programmatic
 *  runToolingFast() default are unchanged. */
export const AUTO_JOBS = 2;
export const AUTO_JOBS_MAX_LOAD = 2;

/** Pick the CLI width from the box's state: `{ busy, load1 }` → `{ jobs, why }`. Unknown state is treated as busy. */
export function autoJobs({ busy, load1 } = {}) {
  if (busy !== false) return { jobs: DEFAULT_JOBS, why: busy ? "a Playwright suite or host browser is live" : "browser occupancy unknown" };
  if (!(Number(load1) < AUTO_JOBS_MAX_LOAD)) return { jobs: DEFAULT_JOBS, why: `loadavg ${Number(load1).toFixed(2)} >= ${AUTO_JOBS_MAX_LOAD}` };
  return { jobs: AUTO_JOBS, why: `no live browser run, loadavg ${Number(load1).toFixed(2)} < ${AUTO_JOBS_MAX_LOAD}` };
}

async function probeAutoJobs() {
  let busy = null;
  try {
    const { PLAYWRIGHT_PS_COLUMNS, scanPlaywrightLines } = await import("./playwright-occupancy.mjs");
    busy = scanPlaywrightLines(execFileSync("ps", ["-eo", PLAYWRIGHT_PS_COLUMNS], { encoding: "utf8" })).busy;
  } catch (_) { /* no ps: stay serial */ }
  return autoJobs({ busy, load1: os.loadavg()[0] });
}

/** Paths that force a full tooling-fast run in --changed mode (fail-safe). */
const TOOLING_FAST_CHANGED_RUN_ALL = [
  /^tests\/groups\.json$/,
  /^package(-lock)?\.json$/,
  /^playwright\.config\.js$/,
  /^tools\/gen\/gen-test-groups\.mjs$/,
  /^tools\/manifest\.cjs$/,
  /^index\.html$/,
  /^sw\.js$/,
  /^version\.json$/,
  /^\.github\/workflows\//,
  /^tests\/helpers\//,
  /^tools\/lib\//,
];

const PATH_PIN_RE = /["'`]((?:js|css|tools|types|desktop|docs|tests\/|index\.html|AGENTS\.md|CLAUDE\.md|README\.md|\.claude\/|\.cursor\/|sw\.js|version\.json)[^"'`]+)["'`]/g;

// The docs-only set is tools/ci/docs-fast-tests.mjs, the list the pre-commit hook's docs-only branch also runs (#5461).
// environment-json left it with the audit4 E1 floor carve (2026-10-26): its always-on topical group runs it on every
// CI run, and a docs-only change cannot touch .cursor/environment.json.
const DOCS_FAST_TESTS = new Set(DOCS_FAST_TEST_FILES);

// Relative import specifiers ("../../tools/ci/x.mjs"): resolved against the importing file, indexed by exact path (#3907).
const REL_PIN_RE = /["'`](\.{1,2}\/[^"'`\s]+)["'`]/g;

let _pinIndex = null;

function indexPathKey(map, key, testFile, exact = false) {
  const norm = key.replace(/\\/g, "/");
  let cur = norm;
  while (cur) {
    if (!map.has(cur)) map.set(cur, new Set());
    map.get(cur).add(testFile);
    const slash = cur.lastIndexOf("/");
    if (slash < 0) break;
    cur = cur.slice(0, slash);
    if (exact) break;
  }
}

/** Map repo-relative paths → tooling-fast unit files that pin them in source. */
export function buildToolingFastPinIndex(files = TOOLING_FAST_FILES, root = ROOT) {
  const map = new Map();
  for (const f of files) {
    if (f.startsWith("//")) continue;
    const abs = path.join(root, f);
    let src = "";
    try { src = fs.readFileSync(abs, "utf8"); } catch (_) { continue; }
    PATH_PIN_RE.lastIndex = 0;
    let m;
    while ((m = PATH_PIN_RE.exec(src))) indexPathKey(map, m[1], f);
    REL_PIN_RE.lastIndex = 0;
    while ((m = REL_PIN_RE.exec(src))) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f.replace(/\\/g, "/")), m[1]));
      if (!rel.startsWith("../")) indexPathKey(map, rel, f, true);
    }
  }
  return map;
}

function pinIndex() {
  // The floor plus the always-on topical pool: --changed may select either.
  if (!_pinIndex) _pinIndex = buildToolingFastPinIndex([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _pinIndex;
}

/** CI tooling-fast shards: ci.yml guards-a..d run --shard=1/4 .. 4/4 (BUILD-HUNT B2, 2026-10-24). */
export const CI_SHARDS = 4;

/** Which CI tooling-fast shards (1/4 .. 4/4, ci.yml guards-a/b/c/d) touch any of `files`. */
export function shardsCoveringFiles(files, allFiles = TOOLING_FAST_FILES, shardCount = CI_SHARDS) {
  const want = new Set(files);
  const out = [];
  for (let i = 1; i <= shardCount; i++) {
    const spec = `${i}/${shardCount}`;
    if (ciShardFiles(allFiles, spec).some((f) => want.has(f))) out.push(spec);
  }
  return out;
}

/** Changed paths vs the deploy branch: the merge-base with origin/DEPLOY_BRANCH (else the local DEPLOY_BRANCH),
 *  working tree included, untracked files too (a new file is invisible to `git diff` before `git add`, and the
 *  AGENTS.md loop runs `--changed` before staging). Throws `code: "NO_DEPLOY_BASE"` when neither ref resolves: the
 *  old HEAD~1 fallback selected the LAST COMMIT's files on a shallow clone and reported green for the branch
 *  (audit W6, 2026-11-10). @returns {{ base: { ref: string, sha: string }, paths: string[] }} */
export function changedVsDeploy(root = ROOT, { branch = DEPLOY_BRANCH, run } = {}) {
  const gitOpts = run ? { cwd: root, run } : { cwd: root };
  const base = resolveDeployBase(branch, gitOpts);
  if (!base) {
    const err = new Error(noDeployBaseMessage(branch, "tooling-fast"));
    err.code = "NO_DEPLOY_BASE";
    throw err;
  }
  return { base, paths: changedWithUntracked(base.sha, gitOpts) };
}

/** The tooling-fast files ci.yml's four Structural guards shards ran for this diff: the whole floor when
 *  guardsScope says full, else exactly the `--changed` selection (sync-merge shortcut included). run-group.mjs
 *  `--skip-tf` subtracts THIS, not the whole floor: subtracting every tooling-fast member while guards ran a
 *  selection left game-vm, physics-characterization-vm, real-replay-vm (and more) in no PR job (audit W6).
 *  @returns {{ mode: "full" | "changed", reason: string, files: string[] }} */
export function guardsRanFiles(changed, eventName, opts = {}) {
  const scope = guardsScope(changed, eventName, opts.headRef === undefined ? {} : { headRef: opts.headRef });
  const floor = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  if (scope.mode === "full") return { ...scope, files: floor };
  const meta = opts.synced ? selectSyncMerge(opts.synced, opts) : selectToolingFastChanged(changed, opts);
  return { ...scope, files: meta.files, selection: meta.reason };
}

/**
 * #2890 — TRACKED / RUN_ALL paths that may stay narrow when their DIFF content
 * is benign (script-tag-only index.html, scripts/version-only package.json,
 * cache-version-only sw.js). select-specs TRACKED is unchanged: CI browser
 * selection still fail-safes on the path alone.
 */
export const NARROWABLE_INFRA = Object.freeze(["index.html", "package.json", "sw.js"]);

/** Unit tests seeded when a narrowable infra path is benign (#2890). */
export const NARROW_INFRA_TESTS = Object.freeze({
  "index.html": Object.freeze([
    "tests/unit/load-order.test.mjs",
    "tests/unit/shell-ids.test.mjs",
    "tests/unit/circuit-count-shell.test.mjs",
  ]),
  "package.json": Object.freeze([
    "tests/unit/change-driver-tools.test.mjs",
    "tests/unit/docs-integrity.test.mjs",
    "tests/unit/generated-docs.test.mjs",
  ]),
  "sw.js": Object.freeze([
    "tests/unit/service-worker.test.mjs",
    "tests/unit/sw-build-meta.test.mjs",
    "tests/unit/a11y-pwa-pass.test.mjs",
    "tests/unit/load-order.test.mjs",
  ]),
});

/**
 * GENERATED FILES -> their SOURCE (orchestration review 2026-10-29, Part 1 finding 2). A generated file is the
 * output of a generator, so a diff in it proves nothing the generator's `gen:check` does not: widening to the
 * whole floor on it measured 630-1261 s per run. These are dropped from the selection and replaced by
 * `genCheck` (the runner executes `npm run gen:check`, which regenerates each from its source and compares) plus
 * the tests that pin the generated file. `source` is the authored input; when it is ALSO in the diff it widens
 * (or not) on its own merits, so the mapping never hides an authored change.
 *   always: the whole file is generator output.   blocks: only its `@gen-shell` regions are (the rest is authored).
 */
export const GENERATED_FILES = Object.freeze({
  "js/roster.js": { source: "js/circuits/*.js", always: true },
  "tests/data/impact-map.json": { source: "tests/specs/*", always: true },
  "tests/data/ratchets.json": { source: "tests/data/ratchets.d/*.json", always: true },
  "docs/agent-index.json": { source: "tools/docs/gen-agent-index.mjs", always: true },
  "docs/agent-output/catalog.json": { source: "tools/gen/gen-output-surface.mjs", always: true },
  "docs/AGENT-HOOKS.md": { source: ".claude/hooks/*", always: true },
  "tools/README.md": { source: "tools/**/@doc headers", always: true },
  "CHANGELOG.md": { source: "docs/changelog.d/*", always: true },
  "version.json": { source: "tools/ci/bump-cache.mjs", always: true },
  "index.html": { source: "tools/manifest.cjs", blocks: true },
  "sw.js": { source: "tools/manifest.cjs", blocks: true },
  "tools/carview.html": { source: "tools/manifest.cjs", blocks: true },
});

/**
 * GENERATOR SOURCES -> the test that runs that generator's `--check` (#6380). Some committed docs are generated from
 * a comment inside authored files, so an edit to that comment makes the doc stale while the doc itself is not in the
 * diff: GENERATED_FILES above never sees it and no test names the edited file, so the pin index selects nothing that
 * runs the check. #6368's `c3a4ef4b` changed js/camera/cam-picker.js's header line, `--changed` selected 219 files
 * without gen-arch-table.test.mjs, and CI's guards-d shard caught docs/ARCHITECTURE.md stale (run 45480555321).
 * An authored path matching `source` seeds `test` into every narrowed selection.
 */
export const GENERATOR_SOURCE_TESTS = Object.freeze([
  // docs/ARCHITECTURE.md module index: the first sentence of each js/ file's header (tools/gen/gen-arch-table.mjs).
  Object.freeze({ source: /^js\/.+\.js$/, test: "tests/unit/gen-arch-table.test.mjs" }),
  // tools/README.md: each tools/ script's `@doc` header line (tools/gen/gen-tools-readme.mjs).
  Object.freeze({ source: /^tools\/.+\.(mjs|cjs|js)$/, test: "tests/unit/generated-docs.test.mjs" }),
]);

/** The generator-check tests that `changed` (authored paths) makes due. */
export function generatorSourceTests(changed) {
  const out = new Set();
  for (const f of changed) {
    const norm = String(f).replace(/\\/g, "/");
    for (const { source, test } of GENERATOR_SOURCE_TESTS) if (source.test(norm)) out.add(test);
  }
  return out;
}

/** Tests every generated-only diff runs beside `gen:check`. */
export const GENERATED_SEED_TESTS = Object.freeze([
  "tests/unit/generated-docs.test.mjs",
  "tests/unit/docs-integrity.test.mjs",
]);

/** `text` with every `@gen-shell:NAME` ... `/@gen-shell:NAME` region (markers included) removed. */
export function stripGenShellBlocks(text) {
  const out = [];
  let open = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /(\/?)@gen-shell:([\w:-]+)/.exec(line);
    if (open) {
      if (m && m[1] === "/" && m[2] === open) open = null;
      continue;
    }
    if (m && m[1] !== "/") { open = m[2]; continue; }
    out.push(line);
  }
  return out.join("\n");
}

/** True when two texts differ only inside `@gen-shell` regions. */
export function isGenShellOnlyChange(before, after) {
  return stripGenShellBlocks(before) === stripGenShellBlocks(after);
}

function readGenPair(file, opts = {}) {
  if (opts.filePairs && opts.filePairs[file]) return opts.filePairs[file];
  // An injected diff with no before/after pair is authoritative and unprovable here: authored (fail-safe).
  if (opts.fileDiffs && Object.prototype.hasOwnProperty.call(opts.fileDiffs, file)) return null;
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = execFileSync("git", ["merge-base", "HEAD", ref], { cwd: root, encoding: "utf8" }).trim();
    const before = execFileSync("git", ["show", `${base}:${file}`], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    return { before, after: fs.readFileSync(path.join(root, file), "utf8") };
  } catch (_) {
    return null;
  }
}

/** The changed paths that are generator output only (see GENERATED_FILES); fail-safe: unreadable -> authored. */
export function generatedOnlyPaths(changed, opts = {}) {
  const out = [];
  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    const g = GENERATED_FILES[norm];
    if (!g) continue;
    if (g.always) { out.push(norm); continue; }
    const pair = readGenPair(norm, opts);
    if (pair && isGenShellOnlyChange(pair.before, pair.after)) out.push(norm);
  }
  return out;
}

/**
 * A deploy-tip SYNC: HEAD is a merge and every path it changed against the first parent holds the second
 * parent's content (no hand-resolved conflict, nothing authored). The branch's own commits were verified by the
 * push before it, so the merge needs `gen:check` and docs-integrity, not the floor.
 * Also null: a dirty tree, a second parent that is not on the deploy branch, a HEAD already on it (`opts.tipRef` overrides the ref, null skips).
 * @returns {string[]|null} the paths the merge brought, or null when HEAD is not a pure sync
 */
export function syncMergePaths(root = ROOT, opts = {}) {
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const parents = git("rev-list", "--parents", "-n", "1", "HEAD").split(/\s+/).slice(1);
    if (parents.length !== 2) return null;
    const [p1, p2] = parents;
    // Uncommitted edits are authored work the merge says nothing about.
    if (git("status", "--porcelain")) return null;
    // The second parent must BE deploy history and HEAD must not be (the deploy tip is itself a merge commit).
    const reach = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: root, stdio: "ignore" }); return true; } catch (_) { return false; } };
    const tipRef = `origin/${DEPLOY_BRANCH}`;
    if (opts.tipRef !== null && (!reach(p2, opts.tipRef || tipRef) || reach("HEAD", opts.tipRef || tipRef))) return null;
    const paths = git("diff", "--name-only", p1, "HEAD").split("\n").filter(Boolean);
    if (!paths.length) return null;
    const blob = (rev, f) => { try { return git("rev-parse", "--verify", "-q", `${rev}:${f}`); } catch (_) { return ""; } };
    for (const f of paths) if (blob("HEAD", f) !== blob(p2, f)) return null;
    return paths;
  } catch (_) {
    return null;
  }
}

/** deploy.mjs's `REGEN_MESSAGE`: the commit `regenerateDerived` adds on top of a sync merge (prepush-floor.test.mjs pins them equal). */
export const SYNC_REGEN_SUBJECT = "merge: regenerate derived files on the union (npm run gen)";

/**
 * A deploy-tip sync, pure or not, with the paths the MERGE itself decided (2026-11-10, docs/notes/TOOLING-HUNT-2026-11-09.md).
 * `syncMergePaths` is all-or-nothing: one regenerated digest (tools/shot/scenery-locations.json on 8 of 14 real syncs)
 * or one auto-merged file sent the sync back to the whole branch diff, which the push before it had already verified.
 * Here HEAD is the sync merge, or deploy.mjs's regen commit right on top of it, and `impure` is every path whose merged
 * content neither side verified: a path BOTH sides changed since the merge base (auto-merged, hand-resolved, or one
 * side dropped) and a path whose content is not the tip's (regenerated or hand-edited in the merge).
 * Same refusals as syncMergePaths: a dirty tree, a second parent off the deploy branch, a HEAD already on it.
 * LOCAL ONLY: the CLI ignores it under GITHUB_ACTIONS, so CI's proof of the pushed head is unchanged.
 * @returns {{ paths: string[], impure: string[] }|null}
 */
export function syncMergeScope(root = ROOT, opts = {}) {
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    if (git("status", "--porcelain")) return null;
    let merge = "HEAD";
    let parents = git("rev-list", "--parents", "-n", "1", merge).split(/\s+/).slice(1);
    if (parents.length === 1 && git("log", "-1", "--format=%s", "HEAD") === SYNC_REGEN_SUBJECT) {
      merge = parents[0];
      parents = git("rev-list", "--parents", "-n", "1", merge).split(/\s+/).slice(1);
    }
    if (parents.length !== 2) return null;
    const [p1, p2] = parents;
    const reach = (a, b) => { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: root, stdio: "ignore" }); return true; } catch (_) { return false; } };
    const tipRef = `origin/${DEPLOY_BRANCH}`;
    if (opts.tipRef !== null && (!reach(p2, opts.tipRef || tipRef) || reach("HEAD", opts.tipRef || tipRef))) return null;
    const names = (...a) => git("diff", "--name-only", ...a).split("\n").filter(Boolean);
    const paths = names(p1, "HEAD");
    if (!paths.length) return null;
    const base = git("merge-base", p1, p2);
    const mine = new Set(names(base, p1));
    const both = names(base, p2).filter((f) => mine.has(f));
    const blob = (rev, f) => { try { return git("rev-parse", "--verify", "-q", `${rev}:${f}`); } catch (_) { return ""; } };
    const notTips = paths.filter((f) => blob("HEAD", f) !== blob(p2, f));
    return { paths, impure: [...new Set([...both, ...notTips])].sort() };
  } catch (_) {
    return null;
  }
}

/**
 * Selection for a sync merge: `gen:check` plus the docs tests, plus — when `opts.impure` names paths the merge itself
 * decided (syncMergeScope) — what `--changed` selects for THOSE paths alone. An impure path that forces the whole floor
 * still forces it (the returned `widened` says which).
 */
export function selectSyncMerge(paths, opts = {}) {
  const allFiles = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  const seeds = allFiles.filter((f) => GENERATED_SEED_TESTS.includes(f));
  const impure = opts.impure || [];
  if (!impure.length) return { files: seeds, reason: "sync-merge", genCheck: true, shards: shardsCoveringFiles(seeds, allFiles), changed: paths.length };
  const { impure: _drop, ...inner } = opts;
  const sel = selectToolingFastChanged(impure, inner);
  const pool = [...allFiles, ...sel.files.filter((f) => !allFiles.includes(f))];
  const want = new Set([...seeds, ...sel.files]);
  const files = pool.filter((f) => want.has(f));
  return { ...sel, files, reason: `sync-merge+${sel.reason}`, genCheck: true, shards: shardsCoveringFiles(files.filter((f) => allFiles.includes(f)), allFiles), changed: paths.length, impure: impure.length };
}

/** Wall-time estimate above which --changed prints the background-with-log hint. */
export const LONG_RUN_MS = 120_000;
export const LONG_RUN_HINT =
  "Long run: run it as ONE background task logging to artifacts/logs/ (AGENTS.md rule 4), e.g. node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg (prints the waiter to arm; then --last) (tool cap is 600 s)";

/** Content lines of a unified diff (added/removed only; ignores ---/+++ headers). */
export function unifiedDiffContentLines(diffText) {
  const out = [];
  for (const line of String(diffText || "").split(/\r?\n/)) {
    if (!line.length) continue;
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") ||
        line.startsWith("index ") || line.startsWith("@@") || line.startsWith("\\")) continue;
    if (line[0] === "+" || line[0] === "-") out.push(line.slice(1));
  }
  return out;
}

/** True when every changed line is a single-line `<script …></script>` (or blank / gen-shell scripts marker). */
export function isScriptTagOnlyIndexHtmlDiff(diffText) {
  const lines = unifiedDiffContentLines(diffText);
  if (!lines.length) return false;
  return lines.every((raw) => {
    const t = raw.trim();
    if (!t) return true;
    if (/^<!--\s*\/?@gen-shell:scripts\s*-->$/.test(t)) return true;
    if (/^<!--\s*@gen-shell:\/scripts\s*-->$/.test(t)) return true;
    if (/^<script\b[^>]*>\s*<\/script>$/i.test(t)) return true;
    if (/^<script\b[^>]*\/>$/i.test(t)) return true;
    return false;
  });
}

/** True when only top-level `scripts` and/or `version` differ between two package.json texts. */
export function isScriptsOnlyPackageJsonDiff(beforeText, afterText) {
  let before, after;
  try {
    before = JSON.parse(beforeText);
    after = JSON.parse(afterText);
  } catch (_) {
    return false;
  }
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return false;
  const keysB = Object.keys(before).sort();
  const keysA = Object.keys(after).sort();
  if (keysB.join("\0") !== keysA.join("\0")) return false;
  for (const k of keysB) {
    if (k === "scripts" || k === "version") continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) return false;
  }
  return true;
}

/** True when every changed sw.js line is a cache/version constant assignment or a comment. */
export function isVersionOnlySwJsDiff(diffText) {
  const lines = unifiedDiffContentLines(diffText);
  if (!lines.length) return false;
  return lines.every((raw) => {
    const t = raw.trim();
    if (!t) return true;
    if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("*/")) return true;
    return /^(?:const|let|var)\s+\w*(?:VERSION|CACHE|BUILD|PREFIX|STAMP)\w*\s*=/.test(t);
  });
}

/** Human reason fragment for a WIDENED line when a narrowable path is NOT benign. */
function narrowWidenReason(file) {
  if (file === "index.html") return "index.html non-script change";
  if (file === "package.json") return "package.json non-scripts change";
  if (file === "sw.js") return "sw.js non-version change";
  return `${file} infra change`;
}

/** Read a file's unified diff vs opts.diffBase (or origin/DEPLOY); opts.fileDiffs overrides. */
function readNarrowDiff(file, opts = {}) {
  if (opts.fileDiffs && Object.prototype.hasOwnProperty.call(opts.fileDiffs, file)) {
    return opts.fileDiffs[file];
  }
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = execFileSync("git", ["merge-base", "HEAD", ref], { cwd: root, encoding: "utf8" }).trim();
    return execFileSync("git", ["diff", "-U0", base, "--", file], {
      cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    });
  } catch (_) {
    return null;
  }
}

/** before/after text for package.json; opts.filePairs overrides. */
function readPackagePair(opts = {}) {
  if (opts.filePairs && opts.filePairs["package.json"]) return opts.filePairs["package.json"];
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = execFileSync("git", ["merge-base", "HEAD", ref], { cwd: root, encoding: "utf8" }).trim();
    const before = execFileSync("git", ["show", `${base}:package.json`], { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    const after = fs.readFileSync(path.join(root, "package.json"), "utf8");
    return { before, after };
  } catch (_) {
    return null;
  }
}

/** tests/groups.json, the one RUN_ALL path most PRs touch: every new unit test registers there (46 of 237 merged
 *  PRs ran the whole floor for it, lens 11 N7). */
export const GROUPS_JSON = "tests/groups.json";

/** What a tests/groups.json edit changed, from its two texts. `benign` when the ONLY difference is file entries that
 *  were ADDED to a list or MOVED between lists (`toolingFast` rows and each group's `files`): every other key, every
 *  comment row and the set of groups must be identical, and no file may leave every list (a removal un-registers a
 *  test, which only the whole floor's contract tests can judge). `files`: the entries whose membership changed. Pure. */
export function groupsMembershipDelta(beforeText, afterText) {
  let before, after;
  try { before = JSON.parse(beforeText); after = JSON.parse(afterText); } catch (_) { return { benign: false, files: [] }; }
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObj(before) || !isObj(after)) return { benign: false, files: [] };
  const isFileRow = (x) => typeof x === "string" && !x.startsWith("//");
  const member = new Map();   // file -> [lists before, lists after]
  const note = (file, list, side) => {
    if (!member.has(file)) member.set(file, [new Set(), new Set()]);
    member.get(file)[side].add(list);
  };
  // The document with every file row taken out: what is left must not have changed.
  const strip = (doc, side) => {
    const out = { ...doc };
    if (Array.isArray(doc.toolingFast)) {
      out.toolingFast = doc.toolingFast.filter((x) => !isFileRow(x));
      for (const f of doc.toolingFast.filter(isFileRow)) note(f, "toolingFast", side);
    }
    if (isObj(doc.groups)) {
      out.groups = {};
      for (const [name, entry] of Object.entries(doc.groups)) {
        if (isObj(entry) && Array.isArray(entry.files) && entry.files.every((x) => typeof x === "string")) {
          out.groups[name] = { ...entry, files: [] };
          for (const f of entry.files) note(f, name, side);
        } else out.groups[name] = entry;
      }
    }
    return JSON.stringify(out);
  };
  if (strip(before, 0) !== strip(after, 1)) return { benign: false, files: [] };
  const files = [];
  for (const [file, [b, a]] of member) {
    if (!a.size) return { benign: false, files: [] };   // left every list
    if (b.size !== a.size || [...b].some((l) => !a.has(l))) files.push(file);
  }
  return { benign: true, files: files.sort() };
}

/** before/after text of a tracked file vs the deploy merge-base; opts.filePairs overrides. null when unreadable. */
function readFilePair(file, opts = {}) {
  if (opts.filePairs && opts.filePairs[file]) return opts.filePairs[file];
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = execFileSync("git", ["merge-base", "HEAD", ref], { cwd: root, encoding: "utf8" }).trim();
    const before = execFileSync("git", ["show", `${base}:${file}`], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return { before, after: fs.readFileSync(path.join(root, file), "utf8") };
  } catch (_) {
    return null;
  }
}

/**
 * Classify a narrowable infra path. Returns { benign, widenReason } — benign
 * false (and widenReason set) when the diff cannot be proven narrow (fail-safe).
 */
export function classifyNarrowableInfra(file, opts = {}) {
  const norm = String(file || "").replace(/\\/g, "/");
  if (norm === "index.html") {
    const diff = readNarrowDiff(norm, opts);
    if (diff == null) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isScriptTagOnlyIndexHtmlDiff(diff)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  if (norm === "package.json") {
    const pair = readPackagePair(opts);
    if (!pair) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isScriptsOnlyPackageJsonDiff(pair.before, pair.after)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  if (norm === "sw.js") {
    const diff = readNarrowDiff(norm, opts);
    if (diff == null) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isVersionOnlySwJsDiff(diff)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  return { benign: false, widenReason: `${norm} infra change` };
}

/** The always-on topical groups' files that are NOT in the floor: `--changed`
 *  may select them (edit loop), the full run never does (CI runs their groups). */
export function topicalPool(groups = loadGroups().groups, floor = TOOLING_FAST_FILES) {
  const tf = new Set(floor);
  const out = new Set();
  for (const g of ALWAYS_ON_TOPICAL) for (const f of groups[g]?.files || []) if (!tf.has(f)) out.add(f);
  return [...out].sort();
}

/** The CI-only VM group: test:game-vm (= vm-a ∪ vm-b1 ∪ vm-b2). Its suites boot the game and run for minutes, so
 *  the floor never runs them and before #8353 row 7 `--changed` could not reach them either: about half of the red
 *  unit jobs in the review's sample were these files, one branch red five times on ai-field-spread-vm. */
export const GATE_VM_GROUP = "test:game-vm";

/** test:game-vm files that are in neither the floor nor the topical pool. */
export function gateVmPool(groups = loadGroups().groups, floor = TOOLING_FAST_FILES, topical = topicalPool(groups, floor)) {
  const have = new Set([...floor, ...topical]);
  return [...new Set(groups[GATE_VM_GROUP]?.files || [])].filter((f) => !have.has(f)).sort();
}

let _vmPinIndex = null;
function vmPinIndex() {
  if (!_vmPinIndex) _vmPinIndex = buildToolingFastPinIndex(gateVmPool());
  return _vmPinIndex;
}

/** The gate-only VM suites a diff reaches: a changed path one of them names EXACTLY (no directory walk: a VM file
 *  that names one js/physics/ file is not evidence for every other one), or a changed VM file itself. Reported as
 *  `vm` beside the selection, never folded into `files`: the merge gate's retest and the CI guards shards read
 *  `files`, and these suites have their own CI jobs. `--with-vm` runs them locally. */
export function gateVmMatches(changed, { vmFiles, index } = {}) {
  const pool = vmFiles || gateVmPool();
  if (!pool.length) return [];
  const set = new Set(pool);
  const idx = index || (vmFiles ? buildToolingFastPinIndex(pool) : vmPinIndex());
  const out = new Set();
  for (const f of changed) {
    const norm = String(f).replace(/\\/g, "/");
    if (set.has(norm)) out.add(norm);
    if (!/\.[^/]+$/.test(norm)) continue;
    for (const t of idx.get(norm) || []) if (set.has(t)) out.add(t);
  }
  return [...out].sort();
}

/** Every css/ edit runs the floor's whole-tree CSS scans (tests/unit/css-*): they read css/ by directory, so no
 *  file pin names the edited sheet and a CSS-only change selected 0 of them (#8353 row 7, run 46819631368). */
export const CSS_SCAN_TEST_RE = /^tests\/unit\/css-[^/]+\.test\.mjs$/;

/** WHOLE-TREE CSS SCANNERS NOT NAMED css-* (lens 18, 2026-12-03). The css-* rule above missed the two files that
 *  failed #8351 on css/overlays.css (runs 47072087864, 47076774994): scroll-strips.test.mjs lists css/ itself and
 *  class-usage.test.mjs scans it through tools/check/class-usage.mjs, so neither names a sheet. Read from the files:
 *  a test whose source lists a directory and joins the bare `css` dir, or takes the all-sheets list (CSS_SOURCES).
 *  A scanner that reaches css/ only through a tool cannot be seen in its own source and is named in
 *  CSS_TREE_SCAN_VIA_TOOL. Capped like the roster readers (committed timing over ROSTER_READER_MAX_MS stays out:
 *  select-specs 192 s and stage-minify 70 s match the pattern and say nothing about a sheet). */
export const CSS_TREE_SCAN_VIA_TOOL = Object.freeze(["tests/unit/class-usage.test.mjs"]);
const CSS_TREE_READ_RE = /join\([^()]*["'`]css["'`]\s*\)|\bCSS_SOURCES\b/;
let _cssTreeScanners = null;
export function cssTreeScanners(files = null, { timings = loadTimings([TIMINGS_FILE]), maxMs = ROSTER_READER_MAX_MS, root = ROOT,
  read = (f) => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; } } } = {}) {
  const scans = (f) => {
    if (CSS_TREE_SCAN_VIA_TOOL.includes(f)) return true;
    const src = read(f);
    return /\bCSS_SOURCES\b/.test(src) || (/readdirSync\(/.test(src) && CSS_TREE_READ_RE.test(src));
  };
  const pick = (list) => list.filter((f) => !f.startsWith("//") && !(timings[f] > maxMs) && scans(f));
  if (files) return pick(files);
  if (!_cssTreeScanners) _cssTreeScanners = pick([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _cssTreeScanners;
}

/** WHOLE-ROSTER READERS (lens 11 N2, 2026-12-03). A unit test that walks every circuit (`Tracks.LIST`, the
 *  manifest's CIRCUITS, a readdir of js/circuits) names no circuit file, so the pin index never selected it for a
 *  circuit or track-engine edit: #8283 changed two circuit defs, `--changed` picked 89 files without
 *  track-def-factory.test.mjs, and train #8321 went red on it (run 47035649494). The detector is select-specs'
 *  own (`circuitsOf(file) === null`, its WHOLE_ROSTER list), so the floor and the browser plan agree on what
 *  "reads the whole roster" means. A reader whose COMMITTED timing is over ROSTER_READER_MAX_MS stays out: the full
 *  set costs 671 s of file time (select-specs 192 s, pit-lane 189 s, track-designer-dom 113 s, stage-minify 70 s,
 *  baked-model-instancing 34 s), which would push a two-circuit re-test past merge-gate's RETEST_REFUSE_MS; the
 *  capped set adds about 60 s of file time to a circuit edit. The committed table only (never a local measurement), so
 *  CI, the merge gate and every box select the same files; an unmeasured reader is kept. Additive: a path that
 *  matched no pin still fails safe to the whole floor first. */
export const ROSTER_SOURCE_RE = /^js\/(circuits|track)\//;
export const ROSTER_READER_MAX_MS = 15_000;
let _rosterReaders = null;
export function rosterReaders(files = null, { timings = loadTimings([TIMINGS_FILE]), maxMs = ROSTER_READER_MAX_MS, wholeRoster = (f) => circuitsOf(f) === null } = {}) {
  const pick = (list) => list.filter((f) => !f.startsWith("//") && !(timings[f] > maxMs) && wholeRoster(f));
  if (files) return pick(files);
  if (!_rosterReaders) _rosterReaders = pick([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _rosterReaders;
}

const RATCHET_FRAGMENT = /^tests\/data\/ratchets\.d\/[^/]+\.json$/;
/** tests/data paths that are NOT an infra change for a planner: a per-branch ratchet fragment (read only by the
 *  ratchet tests, which `--changed` selects through the fragment's pins) and the generated impact map (checked by
 *  `gen:check`). ONE predicate for guardsScope below and node-plan.mjs's TRACKED filter: node-plan ran every VM
 *  script for a fragment on 80 of 237 merged PRs while guards already narrowed on it (lens 11 N4, 2026-12-03). */
export const isPlanNeutralData = (f) => {
  const norm = String(f).replace(/\\/g, "/");
  return RATCHET_FRAGMENT.test(norm) || norm === "tests/data/impact-map.json";
};
const TESTS_DATA_RE = /^tests\/data\//;

/** tests/helpers/ files whose source names `rel`, as repo-relative paths. */
function helpersNaming(rel, root = ROOT) {
  const dir = path.join(root, "tests/helpers");
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names.filter((n) => {
    try { return fs.readFileSync(path.join(dir, n), "utf8").includes(rel); } catch (_) { return false; }
  }).map((n) => `tests/helpers/${n}`);
}

/* INDIRECT tests/data READERS (orchestrator review of #8526, finding 1, 2026-12-04). The pin index keys a test only
 * by the paths it spells out, so a test that reads a data file through its directory (a readdir or glob sweep,
 * `path.join(ROOT, "tests", "data", name)`, `"tests/data/ratchets.d/${n}.json"`) never pins that file: an edit
 * the index answers with ONE pinning test dropped the sweeps (facade-surface.test.mjs reads its pin by a split
 * join). Each such test is recorded against the deepest directory it names, and a tests/data edit selects every
 * reader of an ancestor directory beside the file's own pinners. Selected, not widened: the tests/data root alone
 * has about 18 such readers, so a widen would send every pinned data edit back to the whole floor. */
const DATA_DIR_JOIN_RE = /["'`]tests["'`]\s*,\s*["'`]data["'`]((?:\s*,\s*["'`][^"'`/$*{]+["'`])*)/g;
const DATA_DIR_UP_JOIN_RE = /["'`]\.\.["'`]\s*,\s*["'`]data["'`]/;
let _dataDirReaders = null;

/** The directory a data-path literal stands for, or null when it names one plain file: a glob or template segment
 *  is cut back to its directory, and a literal that is a directory on disk stays as it is. */
function dataDirKey(lit, root) {
  const norm = path.posix.normalize(String(lit).replace(/\\/g, "/")).replace(/\/+$/, "");
  if (!/^tests\/data(\/|$)/.test(norm)) return null;
  const segs = norm.split("/");
  const wild = segs.findIndex((s) => /[*?{}$[\]]/.test(s));
  if (wild >= 0) return segs.slice(0, wild).join("/");
  try { if (fs.statSync(path.join(root, norm)).isDirectory()) return norm; } catch (_) { /* a file, or not there */ }
  return null;
}

/** test file → the tests/data directories it reads without naming a file (deepest named directory each). */
export function buildDataDirReaders(files, root = ROOT) {
  const out = new Map();
  for (const f of files) {
    if (f.startsWith("//")) continue;
    let src = "";
    try { src = fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { continue; }
    const dirs = new Set();
    let m;
    PATH_PIN_RE.lastIndex = 0;
    while ((m = PATH_PIN_RE.exec(src))) { const k = dataDirKey(m[1], root); if (k) dirs.add(k); }
    REL_PIN_RE.lastIndex = 0;
    while ((m = REL_PIN_RE.exec(src))) {
      const k = dataDirKey(path.posix.join(path.posix.dirname(f.replace(/\\/g, "/")), m[1]), root);
      if (k) dirs.add(k);
    }
    DATA_DIR_JOIN_RE.lastIndex = 0;
    while ((m = DATA_DIR_JOIN_RE.exec(src))) {
      // "tests", "data", "sub", "x.json": the plain segments after "data" are the path; a trailing file name drops.
      const rest = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
      const k = dataDirKey(["tests/data", ...rest].join("/"), root) || dataDirKey(["tests/data", ...rest.slice(0, -1)].join("/"), root) || "tests/data";
      dirs.add(k);
    }
    if (f.startsWith("tests/unit/") && DATA_DIR_UP_JOIN_RE.test(src)) dirs.add("tests/data");
    if (dirs.size) out.set(f, [...dirs]);
  }
  return out;
}

/** Tests that read `rel` (a tests/data path) through one of its ancestor directories. */
function dataDirReadersOf(rel, opts, universe) {
  const map = opts.dataDirReaders || (opts.allFiles ? new Map()
    : (_dataDirReaders || (_dataDirReaders = buildDataDirReaders(universe, opts.root || ROOT))));
  const hits = new Set();
  for (const [test, dirs] of map) if (dirs.some((d) => rel.startsWith(d + "/"))) hits.add(test);
  return hits;
}

/** Select tooling-fast unit files for a changed-path list; fail-safe → full suite. `vm` beside `files` lists the
 *  gate-only VM suites the diff reaches (gateVmMatches; `--with-vm` runs them); a caller passing its own `allFiles`
 *  gets none unless it passes `vmFiles` too. */
export function selectToolingFastChanged(changed, opts = {}) {
  const sel = selectFloorChanged(changed, opts);
  if (!changed.length || (opts.allFiles && !opts.vmFiles)) return sel;
  return { ...sel, vm: gateVmMatches(changed, { vmFiles: opts.vmFiles }) };
}

function selectFloorChanged(changed, opts = {}) {
  const allFiles = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  const tfSet = new Set(allFiles);
  const pool = (opts.topicalFiles || (opts.allFiles ? [] : topicalPool())).filter((f) => !tfSet.has(f));
  const poolSet = new Set(pool);
  // One walk for the narrow selection and for a widened one's topical tests: the path's own key, then each parent
  // directory. A file edit has a precise dependency key and may also inherit its nearest directory pins, but never
  // the bare top-level `js`/`css`/`tools` key: those generic pins describe the whole tree and made one UI edit select
  // hundreds of unrelated structural tests. A directory edit still reaches its root and remains deliberately broad.
  const walkPins = (norm, index, add) => {
    const fileLike = /\.[^/]+$/.test(norm);
    let cur = norm;
    while (cur) {
      if (fileLike && !cur.includes("/")) break;
      const hits = index.get(cur);
      if (hits) for (const t of hits) add(t);
      const slash = cur.lastIndexOf("/");
      if (slash < 0) break;
      cur = cur.slice(0, slash);
    }
  };
  // WIDENING MUST NOT DROP COVERAGE (lens 18 N2, 2026-12-03). The "full" list is the floor, which holds none of the
  // always-on topical tests (net-unit, garage-unit, state-unit …) a narrow selection picks through its pins. So a
  // diff that also touched tests/groups.json ran 1,106 files and lost the one test its own source pinned: run
  // 47170975047 failed net-lobby-lifecycle, which `--changed` selected without groups.json and dropped with it.
  // A widened selection therefore keeps the topical tests the changed paths pin (and a changed topical test itself).
  const topicalPinned = () => {
    if (!pool.length) return [];
    const keep = new Set();
    const index = opts.pinIndex || pinIndex();
    for (const f of changed) {
      const norm = String(f).replace(/\\/g, "/");
      if (poolSet.has(norm)) keep.add(norm);
      walkPins(norm, index, (t) => { if (poolSet.has(t)) keep.add(t); });
    }
    return pool.filter((f) => keep.has(f));
  };
  // `changed` is the real diff size on EVERY path (it used to exist only on `empty`/`matched`, so a whole-floor
  // fallback printed `changed=0`); `because` names the first path that forced the fallback (#2663 follow-up).
  // `widened` is the human fragment for the first-line `WIDENED:` notice (#2890).
  const full = (reason, extra = {}) => {
    const because = extra.because;
    const widened = extra.widened || (because ? (
      NARROWABLE_INFRA.includes(because) ? narrowWidenReason(because) : `${because} forces full suite`
    ) : reason);
    const topical = topicalPinned();
    return {
      files: [...allFiles, ...topical],
      reason,
      shards: shardsCoveringFiles(allFiles, allFiles),
      changed: changed.length,
      widened,
      ...(topical.length ? { topical } : {}),
      ...extra,
    };
  };

  if (!changed.length) return { files: [], reason: "empty", shards: [], changed: 0 };

  // Generator output is checked by `gen:check`, not by widening: drop it, select from what is authored.
  const genOnly = opts.noGeneratedSplit ? [] : generatedOnlyPaths(changed, opts);
  if (genOnly.length) {
    const authored = changed.filter((f) => !genOnly.includes(f.replace(/\\/g, "/")));
    const gindex = opts.pinIndex || pinIndex();
    const seeds = new Set(GENERATED_SEED_TESTS);
    for (const g of genOnly) {
      for (const t of (NARROW_INFRA_TESTS[g] || [])) seeds.add(t);
      for (const t of (gindex.get(g) || [])) seeds.add(t);
    }
    const seedFiles = [...allFiles, ...pool].filter((f) => seeds.has(f));
    if (!authored.length) {
      return { files: seedFiles, reason: "generated-only", genCheck: true, generated: genOnly,
        shards: shardsCoveringFiles(seedFiles, allFiles), changed: changed.length };
    }
    const sub = selectToolingFastChanged(authored, { ...opts, noGeneratedSplit: true });
    const files = [...allFiles, ...pool].filter((f) => seeds.has(f) || sub.files.includes(f));
    return { ...sub, files, genCheck: true, generated: genOnly, changed: changed.length,
      shards: shardsCoveringFiles(files, allFiles) };
  }

  if (isDocsOnly(changed)) {
    const docsTests = allFiles.filter((f) => DOCS_FAST_TESTS.has(f));
    const files = docsTests.length ? docsTests : allFiles;
    return { files, reason: "docs-only", shards: shardsCoveringFiles(files, allFiles), changed: changed.length };
  }

  const circ = circuitsTouched(changed, opts.ref || "");
  const narrowSeeds = new Set();
  const benignNarrow = new Set();
  const classifyOnce = (norm) => {
    const r = classifyNarrowableInfra(norm, opts);
    if (r.benign) {
      benignNarrow.add(norm);
      for (const t of (NARROW_INFRA_TESTS[norm] || [])) narrowSeeds.add(t);
    }
    return r;
  };

  // tests/data/ is TRACKED for the CI browser selector ("no import graph sees these"), but the unit floor has the
  // pin index: a data file widens only when NO unit file names it (fail-safe), else exactly those files run. A
  // one-line flaky-quarantine.json edit selected all 733 files and timed the pre-flip probe out at 900 s.
  const dataPinned = new Map();
  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    if (!TESTS_DATA_RE.test(norm) || circ.dataResolved.includes(f)) continue;
    const idx = opts.pinIndex || pinIndex();
    const hits = new Set(idx.get(norm) || []);
    // readFragments enumerates these filenames. Include the directory, effective baseline and its loader's consumers.
    if (RATCHET_FRAGMENT.test(norm)) {
      for (const key of ["tests/data/ratchets.d", "tests/data/ratchets.json", "tools/check/ratchets.mjs"]) {
        for (const test of idx.get(key) || []) hits.add(test);
      }
      if (![...hits].some((test) => tfSet.has(test) || poolSet.has(test))) return full("tests-data-unpinned", { because: norm });
    }
    // A helper that names the file (tests/helpers/flaky-policy.mjs) is imported by relative path: its importers read it too.
    for (const h of helpersNaming(norm, opts.root)) for (const t of (idx.get(h) || [])) hits.add(t);
    if (!hits.size) return full("tests-data-unpinned", { because: norm });
    // After the unpinned test: a directory sweep alone never vouches for a file no test names (fail-safe stays full).
    for (const t of dataDirReadersOf(norm, opts, [...allFiles, ...pool])) hits.add(t);
    dataPinned.set(norm, hits);
  }
  const trackedRaw = changed.filter((f) => TRACKED.some((re) => re.test(f)) && !circ.dataResolved.includes(f)
    && !dataPinned.has(f.replace(/\\/g, "/")));
  const tracked = [];
  for (const f of trackedRaw) {
    const norm = f.replace(/\\/g, "/");
    if (NARROWABLE_INFRA.includes(norm)) {
      const { benign, widenReason } = classifyOnce(norm);
      if (benign) continue;
      return full("tracked", { tracked: trackedRaw, because: norm, widened: widenReason });
    }
    tracked.push(f);
  }
  if (tracked.length) return full("tracked", { tracked, because: tracked[0] });

  const runAllCand = changed.filter((f) => TOOLING_FAST_CHANGED_RUN_ALL.some((re) => re.test(f)));
  const groupSeeds = new Set();
  for (const f of runAllCand) {
    const norm = f.replace(/\\/g, "/");
    // A groups.json diff that only ADDS or MOVES file entries: those files run, with the tests that pin groups.json
    // (the membership contracts) through the walk below. Anything else in the diff, or an unreadable base, widens.
    if (norm === GROUPS_JSON && (!opts.allFiles || opts.filePairs?.[GROUPS_JSON])) {
      const pair = readFilePair(GROUPS_JSON, opts);
      const delta = pair ? groupsMembershipDelta(pair.before, pair.after) : { benign: false };
      if (!delta.benign) return full("run-all-path", { because: norm, widened: `${GROUPS_JSON} changed beyond added or moved file entries` });
      for (const t of delta.files) groupSeeds.add(t);
      continue;
    }
    if (NARROWABLE_INFRA.includes(norm)) {
      if (benignNarrow.has(norm)) continue;
      const { benign, widenReason } = classifyOnce(norm);
      if (benign) continue;
      return full("run-all-path", { because: norm, widened: widenReason });
    }
    return full("run-all-path", { because: norm });
  }

  let scripts = opts.scripts;
  if (!scripts) {
    try {
      scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
    } catch (_) {
      return full("no-package-json");
    }
  }
  // Benign narrowable infra must not count as "unmatched" against pick-tests RULES.
  const receiptChanged = changed.filter((f) => !benignNarrow.has(f.replace(/\\/g, "/")));
  if (receiptChanged.length) {
    const receipt = selectionReceipt(receiptChanged, scripts);
    const hasFragment = [...dataPinned.keys()].some((f) => RATCHET_FRAGMENT.test(f));
    if (receipt.reason === "unmatched" || (hasFragment && receipt.unclaimed.length)) return full("unmatched", { unclaimed: receipt.unclaimed, because: (receipt.unclaimed || [])[0] });
  }

  const selected = new Set([...narrowSeeds, ...groupSeeds]);
  const index = opts.pinIndex || pinIndex();

  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    if (benignNarrow.has(norm)) continue;
    if (dataPinned.has(norm)) { for (const t of dataPinned.get(norm)) selected.add(t); continue; }
    if (tfSet.has(norm) || poolSet.has(norm)) selected.add(norm);
    if (norm.startsWith("css/")) for (const t of [...allFiles, ...pool]) if (CSS_SCAN_TEST_RE.test(t)) selected.add(t);
    if (norm.startsWith("css/")) for (const t of opts.cssScanners || (opts.allFiles ? [] : cssTreeScanners())) selected.add(t);
    walkPins(norm, index, (t) => selected.add(t));
    if (/^tools\/ci\/tooling-fast\.mjs$/.test(norm)) selected.add("tests/unit/tooling-fast-runner.test.mjs");
  }

  if (!selected.size) return full("no-pin-match");
  // After the no-pin-match test too: additions never turn a fail-safe full run into a narrow one.
  if (changed.some((f) => ROSTER_SOURCE_RE.test(f.replace(/\\/g, "/")))) {
    for (const t of opts.rosterReaders || (opts.allFiles ? [] : rosterReaders())) selected.add(t);
  }
  // After the no-pin-match test: a generator seed must not turn an unpinned edit's fail-safe full run into a narrow one.
  for (const t of generatorSourceTests(changed.filter((f) => !benignNarrow.has(f.replace(/\\/g, "/"))))) selected.add(t);

  const files = [...allFiles, ...pool].filter((f) => selected.has(f));
  if (!files.length) return full("no-listed-match");
  return { files, reason: narrowSeeds.size && files.every((f) => narrowSeeds.has(f)) ? "narrow-infra" : "matched",
    shards: shardsCoveringFiles(files, allFiles), changed: changed.length,
    ...(narrowSeeds.size ? { narrow: [...narrowSeeds].filter((t) => tfSet.has(t)) } : {}) };
}

/* CI GUARDS SCOPE (#3951, #3117 F3). ci.yml's four Structural guards shards
 * run the WHOLE floor only when a pull request's diff reaches what the floor
 * mostly tests — tools/, tests/, .github/, package.json/-lock — and `--changed`
 * (still sharded 1/4..4/4) otherwise. Every other event (a deploy-branch push,
 * the pages.yml train via workflow_call, the nightly, a dispatch) stays full,
 * so a file a narrowed PR left out runs on the merged tip before it ships.
 * The JOBS always run and report: a path-filtered workflow leaves its required
 * checks "Pending" and blocks the merge for good
 * (https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks
 * §Handling skipped but required checks), and a job skipped by `if:` reads
 * `skipped`, which the `Structural guards` join rejects. Only the file list
 * narrows. An empty diff stays full: `--changed` exits 3 on one.
 *
 * OWN TESTS AND PINNED TOOLS NARROW TOO (lens 11 improvement 7, 2026-12-04). 207 of 237 merged PRs ran the whole
 * floor on the ready tier, 96 of them only because the diff carried its own unit test or a tool a test names. Such a
 * path adds no uncertainty to `--changed`: a listed tests/unit file is selected as itself (with every test that
 * scans tests/unit), a tools/ file by the tests that name it, a tests/data file by the tests that pin it. So a tooling
 * path keeps the whole floor only when it is one of GUARDS_HARD_FULL (shared helpers, harness, CI tooling, hooks,
 * workflows, package files, the ratchet base table, the manifest and tools/gen/), is not one of those three kinds, or makes `--changed` itself widen (tests/groups.json
 * rides the same call: added or moved file entries narrow, anything else widens). A `train/*` head
 * always runs the whole floor: the fold is the last check before the tip moves. */
export const GUARDS_FULL_PATHS = Object.freeze([/^tools\//, /^tests\//, /^\.github\//, /^package(-lock)?\.json$/]);
/** Tooling paths no pin can stand in for: they decide what every other test does or which tests run at all. The
 *  ratchet base table is here too: a direct edit moves every ceiling at once (a fold or a raise), and as a generated
 *  file `--changed` would answer it with 33 files (the replay's #8296 and #8425); a per-branch fragment still narrows. */
export const GUARDS_HARD_FULL = Object.freeze([/^tests\/helpers\//, /^tools\/lib\//, /^tools\/ci\//, /^tools\/hooks\//,
  /^\.github\//, /^package(-lock)?\.json$/, /^tests\/data\/ratchets\.json$/,
  // The module roster and its generators decide what every generated file and load-order test sees: a test that names
  // one exact generator is no stand-in for the outputs it rewrites (orchestrator review of #8526, finding 2).
  /^tools\/manifest\.cjs$/, /^tools\/gen\//]);
const LISTED_UNIT_TEST = /^tests\/unit\/[^/]+\.test\.mjs$/;
export const TRAIN_HEAD_RE = /^train\//;

/** `opts.headRef`: the PR's head branch. Pure: the CLI (`--print-scope`) passes GITHUB_HEAD_REF, which Actions sets
 *  on a pull_request run; a caller that passes none gets the path answer. `opts.listed` / `opts.pinIndex` /
 *  `opts.select` are injectable for tests.  @returns {{ mode: "full" | "changed", reason: string }} */
export function guardsScope(changed, eventName, opts = {}) {
  if (eventName !== "pull_request") return { mode: "full", reason: `event ${eventName || "local"}` };
  const headRef = String(opts.headRef ?? "");
  if (TRAIN_HEAD_RE.test(headRef)) return { mode: "full", reason: `train head ${headRef}` };
  const paths = changed.map((c) => String(c.path || c).replace(/\\/g, "/"));
  if (!paths.length) return { mode: "full", reason: "empty diff" };
  const infra = paths.filter((f) => GUARDS_FULL_PATHS.some((re) => re.test(f)) && !isPlanNeutralData(f));
  const narrow = { mode: "changed", reason: `${paths.length} path(s) covered by changed-file selection` };
  if (!infra.length) return narrow;
  const hard = infra.find((f) => GUARDS_HARD_FULL.some((re) => re.test(f)));
  if (hard) return { mode: "full", reason: `${hard} is tooling` };
  const listed = opts.listed || new Set([...TOOLING_FAST_FILES, ...topicalPool()]);
  const index = opts.pinIndex || pinIndex();
  const covered = (f) => {
    if (LISTED_UNIT_TEST.test(f)) return listed.has(f);           // --changed selects a listed unit file as itself
    if (TESTS_DATA_RE.test(f)) return true;                       // pinned or not is the selection's call, below
    if (f === GROUPS_JSON) return true;                           // added / moved entries only is the selection's call too
    if (/^tools\/.+\.[^/]+$/.test(f)) return [...(index.get(f) || [])].some((t) => listed.has(t));   // a test names this exact file
    return false;                                                 // specs, fixtures, groups.json, unlisted tests …
  };
  const hit = infra.find((f) => !covered(f));
  if (hit) return { mode: "full", reason: `${hit} is tooling` };
  // The narrow answer must really be narrow: an unpinned tests/data file, a TRACKED or run-all path or an unmatched
  // receipt makes `--changed` return the whole floor, and the scope says so instead of calling that "changed".
  const sel = (opts.select || selectFloorChanged)(paths, opts);
  if (sel.widened) return { mode: "full", reason: `${sel.because || sel.reason} widens the selection` };
  return narrow;
}

/** First output line when --changed falls back to the full suite (#2890). */
export function widenedLine(meta, fileCount) {
  if (!meta || !meta.widened) return null;
  return `WIDENED: ${meta.widened} (${fileCount} files)`;
}

/** The `--changed` header line: reason, the REAL diff size, the files chosen, and the path that forced a fallback. */
export function changedHeader(meta, fileCount) {
  return `[tooling-fast] --changed reason=${meta.reason} changed=${meta.changed ?? 0} files=${fileCount}` +
    `${meta.because ? ` because=${meta.because}` : ""} shards=${(meta.shards || []).join(",") || "none"}` +
    `${meta.base ? ` base=${meta.base.ref}@${String(meta.base.sha).slice(0, 12)}` : ""}`;
}
/** The `--changed` line naming the gate-only VM suites the diff reaches: run (`--with-vm`) or the command that runs
 *  them. CI runs them in the vm-a / vm-b jobs either way; this line is how a local floor learns they are in play. */
export function gateVmLine(vm, withVm) {
  if (!vm || !vm.length) return null;
  const names = vm.map((f) => path.basename(f)).slice(0, 6).join(", ") + (vm.length > 6 ? ", …" : "");
  return withVm
    ? `[tooling-fast] --with-vm: +${vm.length} gate-only VM suite(s) that name a changed path (${names})`
    : `[tooling-fast] ${vm.length} gate-only VM suite(s) name a changed path (${names}); CI runs them in vm-a/vm-b. ` +
      "Run them too: node tools/ci/tooling-fast.mjs --changed --with-vm --jobs=3 --quiet --bg";
}
export const EMPTY_DIFF_MESSAGE = `[tooling-fast] --changed: EMPTY diff against origin/${DEPLOY_BRANCH} — nothing was selected, nothing verified (exit 3).\n` +
  `  Commit or stage your edit, \`git fetch origin ${DEPLOY_BRANCH}\` if the ref is stale, or run without --changed for the whole floor.`;

/** Flags the CLI accepts. Anything else (incl. `--help` typo forms) must ERROR —
 *  never silently start the suite: `--help` used to launch all 300+ files. */
const TOOLING_FAST_FLAGS = Object.freeze([
  "--jobs", "--order", "--record", "--test-timeout", "--file-timeout", "--shard", "--changed", "--bail", "--quiet", "--stop", "--print-scope", "--no-sync-shortcut", "--with-vm", "--bg", "--last", "--help", "-h",
]);

export const TOOLING_FAST_USAGE = `usage: node tools/ci/tooling-fast.mjs [--stop] [--jobs=N] [--changed] [--with-vm] [--no-sync-shortcut] [--bail] [--quiet] [--shard=i/n] [--order=list|longest-first] [--record] [--test-timeout=S] [--file-timeout=S] [file…]
       node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg   # detached; logs to artifacts/logs/floor-<branch>.log, prints the pid and ONE wait-for line to arm
       node tools/ci/tooling-fast.mjs --last          # re-print the last --bg run's verdict and FAIL blocks (exit 0 pass, 1 fail, 2 no log, 3 still running)
       node tools/ci/tooling-fast.mjs --print-scope   # CI guards: mode=full|changed for this event and diff
       node tools/ci/tooling-fast.mjs --help`;

/** Split a file list across CI jobs (`--shard=1/2`).
 *
 *  Without `timings` the split is a stride (idx % n): cheap, but blind to cost. On 2026-10-20 the stride gave shard
 *  1/2 about 1407 s of recorded work and shard 2/2 about 770 s (1.8x), with the two slowest files (flyby-shots 217 s,
 *  real-replay-vm 186 s) in the same half; "Structural guards (tooling A)" ran 11.9 min against its 12 min cap and was
 *  cancelled twice that night (Pages #3864, #3230's run), while tooling B finished in 8.4 min.
 *
 *  With `timings` ({ file: ms }, the COMMITTED table) the files are packed longest first onto the least-loaded shard
 *  (Graham's LPT, the rule the runner and select-specs already use), unmeasured files costed at the table's median,
 *  ties broken by list order, so every shard computes the same plan from the same inputs. Pass the committed table
 *  only (`ciShardFiles`): a local measurement would make this box's split differ from CI's. Equal costs give the old
 *  stride. Each shard keeps list order. */
export function applyFileShard(files, spec, timings) {
  if (!spec) return files;
  const m = /^(\d+)\/(\d+)$/.exec(String(spec));
  if (!m) throw new Error(`bad --shard=${spec} (want i/n)`);
  const i = Number(m[1]), n = Number(m[2]);
  if (n < 1 || i < 1 || i > n) throw new Error(`bad --shard=${spec}`);
  const known = Object.values(timings || {}).filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!known.length) return files.filter((_, idx) => idx % n === i - 1);
  const fallback = known[known.length >> 1];
  const cost = (f) => { const v = timings[path.isAbsolute(f) ? path.relative(ROOT, f) : f]; return typeof v === "number" ? v : fallback; };
  const order = files.map((f, idx) => ({ idx, ms: cost(f) })).sort((a, b) => (b.ms - a.ms) || (a.idx - b.idx));
  const load = new Array(n).fill(0), owner = new Array(files.length);
  for (const x of order) {
    let k = 0;
    for (let j = 1; j < n; j++) if (load[j] < load[k]) k = j;
    load[k] += x.ms; owner[x.idx] = k;
  }
  return files.filter((_, idx) => owner[idx] === i - 1);
}

/** The CI split: applyFileShard with the committed timings table and nothing else. */
export function ciShardFiles(files, spec) {
  return applyFileShard(files, spec, loadTimings([TIMINGS_FILE]));
}

/** The last line of every CLI run (efficiency review finding 4): a verdict a `| tail` cannot hide behind exit 0. */
export function closingLine(ok, nFiles, nFailed) {
  return `= tooling-fast ${ok ? "passed" : "failed"} (${nFiles} files, ${nFailed} failed)`;
}

/** Parse argv for the CLI entry. Unknown flags throw; `--help`/`-h` set help. */
export function parseToolingFastArgv(argv) {
  const unknown = [];
  for (const a of argv) {
    if (!a.startsWith("--") && a !== "-h") continue;
    if (a === "--help" || a === "-h") continue;
    const name = a.includes("=") ? a.slice(0, a.indexOf("=")) : a;
    if (!TOOLING_FAST_FLAGS.includes(name)) unknown.push(name);
  }
  if (unknown.length) {
    throw new Error(`unknown flag ${unknown.join(", ")}\n${TOOLING_FAST_USAGE}`);
  }
  if (argv.includes("--help") || argv.includes("-h")) return { help: true };
  const args = argv.filter((a) => !a.startsWith("--") && a !== "-h");
  const val = (name) => {
    const a = argv.find((x) => x.startsWith(`--${name}=`));
    return a ? a.slice(name.length + 3) : undefined;
  };
  return {
    help: false,
    files: args.length ? args : null, // null = full TOOLING_FAST_FILES
    changed: argv.includes("--changed"),
    bail: argv.includes("--bail"),
    quiet: argv.includes("--quiet"),
    noSyncShortcut: argv.includes("--no-sync-shortcut"),
    withVm: argv.includes("--with-vm"),
    stop: argv.includes("--stop"),
    bg: argv.includes("--bg"),
    last: argv.includes("--last"),
    printScope: argv.includes("--print-scope"),
    jobs: val("jobs") ? Number(val("jobs")) : DEFAULT_JOBS,
    jobsExplicit: val("jobs") !== undefined,
    order: val("order"),
    record: argv.includes("--record"),
    shard: val("shard"),
    testTimeoutMs: val("test-timeout") ? Number(val("test-timeout")) * 1000 : undefined,
    fileTimeoutMs: val("file-timeout") ? Number(val("file-timeout")) * 1000 : undefined,
  };
}

/* --bg / --last (#8052 R1). Workers spent 113 calls in 12 sessions on `pgrep -f tooling-fast`, `tail` of a task's
 * .output file, sleep loops and broken Monitor calls just to learn whether the floor ended and what failed. --bg runs
 * the same selection detached into ONE log per branch and prints the waiter to arm; --last reads that log back. */
const SELF = fileURLToPath(import.meta.url);
const FLOOR_PROGRESS_ID = /^[a-f0-9-]{36}$/;
const floorProgressFile = (id, logDir) => path.join(logDir, `floor-progress-${id}.json`);
/** The waiter regex: the closing `= tooling-fast …` line, or the `= bg exit N` trailer of a run that died before it. */
export const FLOOR_VERDICT_RE = "^= ";

/** artifacts/logs/floor-<branch>.log, the branch made path-safe; `branch` defaults to the checked-out one. */
export function floorLogPath(branch = currentBranch(), logDir = LOGDIR) {
  return path.join(logDir, `floor-${String(branch || "HEAD").replace(/[^A-Za-z0-9._-]+/g, "-")}.log`);
}
function currentBranch() {
  const g = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return (g.status === 0 && g.stdout.trim()) || "HEAD";
}

/** The pid of a live registered tooling-fast run, else null (the run-pid record `--stop` reads). */
export function liveFloorPid(file = path.join(ROOT, "artifacts/run/tooling-fast.json"), alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } }) {
  try { const { pid } = JSON.parse(fs.readFileSync(file, "utf8")); return Number.isInteger(pid) && alive(pid) ? pid : null; } catch { return null; }
}

function writeFloorProgress(file, snapshot) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify({ ...snapshot, pid: process.pid, updatedAt: Date.now() }));
    fs.renameSync(temp, file);
  } catch { try { fs.rmSync(temp, { force: true }); } catch { /* best effort */ } }
}

/** Associate a small progress snapshot with this background log and live runner. */
export function readFloorProgress(text, livePid, { logDir = LOGDIR, now = Date.now() } = {}) {
  const id = /^\[tooling-fast\] --bg start at=\S+ progress=([a-f0-9-]{36}) argv=/.exec(text)?.[1];
  if (!id || !livePid) return null;
  try {
    const file = floorProgressFile(id, logDir);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 8192) return null;
    const snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
    const age = now - snapshot.updatedAt;
    if (snapshot.pid !== livePid || !(age >= 0 && age <= 10 * FLOOR_PROGRESS_INTERVAL_MS)) return null;
    if (snapshot.phase === "preparing") return snapshot;
    const { total, completed, failed, active, activeCount } = snapshot;
    if (snapshot.phase !== "testing" || ![total, completed, failed, activeCount].every(Number.isSafeInteger) ||
        failed < 0 || failed > completed || completed > total || !Array.isArray(active) ||
        active.length > FLOOR_PROGRESS_LIMIT || activeCount < active.length || activeCount > total - completed ||
        !active.every((label) => typeof label === "string" && label.length <= 200)) return null;
    return snapshot;
  } catch { return null; }
}

/** Start `tooling-fast <argv minus --bg>` detached, stdout+stderr into the branch's floor log, a `= bg exit N`
 *  trailer after it. Returns { pid, log, waiter }; never waits. `spawnChild` is injectable for tests. */
export function startBg(argv, { branch, logDir = LOGDIR, spawnChild = spawn } = {}) {
  const log = floorLogPath(branch, logDir);
  const progressId = randomUUID();
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, "w");   // truncate now, before the waiter is printed: an old verdict can never satisfy it
  let child;
  try {
    fs.writeSync(fd, `[tooling-fast] --bg start at=${new Date().toISOString()} progress=${progressId} argv=${argv.join(" ")}\n`);
    // "$0" is node and "$@" the script + flags: no argument is ever re-quoted through the shell.
    child = spawnChild("sh", ["-c", '"$0" "$@"; ec=$?; echo "= bg exit $ec"', process.execPath, SELF, ...argv.filter((a) => a !== "--bg")],
      { cwd: ROOT, detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, APEX_TOOLING_PROGRESS_ID: progressId } });
    child.unref?.();
  } finally { fs.closeSync(fd); }
  return { pid: child.pid, log, waiter: waiterCommand(log, FLOOR_VERDICT_RE) };
}

/** --last: the verdict-bearing lines of a floor log. → { code, lines }: 0 passed, 1 failed (or the run died),
 *  2 no log, 3 no verdict yet. Pure over the log text (null = no log). */
export function lastReport(text, log = "artifacts/logs/floor-<branch>.log", livePid = null, progress = null) {
  if (text == null) return { code: 2, lines: [`[tooling-fast] --last: no floor log at ${log}; start one with: node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg`] };
  const all = String(text).split("\n");
  const keep = all.filter((l) => /^\[tooling-fast\] (--changed |--bg start|FAIL |  \| |failing files:|log:|source receipt:|gen:check FAILED|= run )/.test(l)
    || /^(WIDENED:|= tooling-fast |= bg exit )/.test(l));
  const closing = all.find((l) => /^= tooling-fast (passed|failed)/.test(l));
  // Any trailer without a closing line ended before a verdict (a kill, a crash, or a mode that prints none): not green.
  const died = all.find((l) => /^= bg exit \d+/.test(l));
  const lines = [`[tooling-fast] --last ${log}`, ...keep];
  if (closing) return { code: /passed/.test(closing) ? 0 : 1, lines };
  if (died) return { code: 1, lines: [...lines, "[tooling-fast] --last: the run exited before its verdict line (see the log)"] };
  if (progress) {
    const summary = progress.phase === "preparing" ? "preparing tests" :
      `${progress.completed}/${progress.total} completed, ${progress.failed} failed, ${progress.activeCount} active${progress.active.length ? ` (${progress.active.map((file) => JSON.stringify(file)).join(", ")})` : ""}`;
    lines.push(`[tooling-fast] progress: ${summary} as of ${new Date(progress.updatedAt).toISOString()}`);
  }
  return { code: 3, lines: [...lines, `[tooling-fast] --last: no verdict yet (still running${livePid ? `, pid ${livePid}` : ""}); arm: ${waiterCommand(log, FLOOR_VERDICT_RE)}`] };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let parsed;
  try {
    parsed = parseToolingFastArgv(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (parsed.help) {
    console.log(TOOLING_FAST_USAGE);
    process.exit(0);
  }
  if (parsed.printScope) {
    // ci.yml's guards shards: `mode=` and `reason=` lines for $GITHUB_OUTPUT (see guardsScope).
    // No deploy base reads as FULL: the narrow answer needs a diff, and the full floor is the fail-safe one.
    let r;
    // A train head answers before any diff is read, so the fold's full floor never rests on a resolvable deploy base.
    const headRef = process.env.GITHUB_HEAD_REF || "";
    try { r = guardsScope(TRAIN_HEAD_RE.test(headRef) ? [] : changedVsDeploy().paths, process.env.GITHUB_EVENT_NAME, { headRef }); }
    catch (e) { if (e.code !== "NO_DEPLOY_BASE") throw e; r = { mode: "full", reason: "no deploy base (shallow or unfetched clone)" }; }
    console.log(`mode=${r.mode}\nreason=${r.reason}`);
    process.exit(0);
  }
  if (parsed.last) {
    const log = floorLogPath();
    let text = null;
    try { text = fs.readFileSync(log, "utf8"); } catch { /* no log: exit 2 with the hint */ }
    const pid = liveFloorPid();
    const r = lastReport(text, path.relative(ROOT, log), pid, readFloorProgress(text, pid));
    for (const l of r.lines) console.log(l);
    process.exit(r.code);
  }
  if (parsed.bg) {
    // One floor at a time (AGENTS.md rule 4): a second detached run would only race the first for the box.
    const live = liveFloorPid();
    if (live) { console.error(`[tooling-fast] --bg: a run is live (pid ${live}); wait for it (--last) or stop it (--stop)`); process.exit(2); }
    const r = startBg(process.argv.slice(2));
    console.log(`[tooling-fast] --bg pid=${r.pid} log=${path.relative(ROOT, r.log)}`);
    console.log(`wait: ${r.waiter}`);
    console.log("then: node tools/ci/tooling-fast.mjs --last   # the verdict and FAIL blocks; never pgrep, never tail a task .output");
    process.exit(0);
  }
  if (parsed.stop) {
    // The sanctioned stop (#2663): the registered run's whole process tree, never `pkill -f` or a hand-typed PID.
    const { stop } = await import("../lib/run-pid.mjs");
    const r = await stop("tooling-fast");
    console.log(r.state === "stopped" ? `[tooling-fast] stopped pid ${r.pid} (${r.killed} processes${r.forced ? `, ${r.forced} killed hard` : ""})`
      : r.state === "stale" ? `[tooling-fast] the registered run (pid ${r.pid}) is already gone` : "[tooling-fast] no registered run");
    process.exit(0);
  }
  let progress;
  {
    const { register, release } = await import("../lib/run-pid.mjs");
    // A nested run (a test) leaves the outer's record and progress alone.
    if (register("tooling-fast").ok) {
      process.on("exit", () => release("tooling-fast"));
      const id = process.env.APEX_TOOLING_PROGRESS_ID;
      if (FLOOR_PROGRESS_ID.test(id || "")) {
        const file = floorProgressFile(id, LOGDIR);
        progress = (snapshot) => writeFloorProgress(file, snapshot);
        progress({ phase: "preparing" });
        process.on("exit", () => { try { fs.rmSync(file, { force: true }); } catch { /* best effort */ } });
      }
    }
  }
  let files0 = parsed.files;
  let changedMeta = null;
  if (parsed.changed) {
    // CI keeps the strict all-or-nothing shortcut; a local run (sync-pr.mjs's verify) scopes an impure sync to the merge.
    const scoped = parsed.noSyncShortcut || process.env.GITHUB_ACTIONS ? null : syncMergeScope();
    const synced = parsed.noSyncShortcut || scoped ? null : syncMergePaths();
    let diff = null;
    if (!scoped && !synced) {
      try { diff = changedVsDeploy(); }
      catch (e) {
        if (e.code !== "NO_DEPLOY_BASE") throw e;
        console.error(e.message);
        console.log(closingLine(false, 0, 0));
        process.exit(4);
      }
    }
    changedMeta = scoped ? selectSyncMerge(scoped.paths, { impure: scoped.impure })
      : synced ? selectSyncMerge(synced)
      : { ...selectToolingFastChanged(diff.paths, { diffBase: diff.base.ref }), base: diff.base };
    if (scoped?.impure.length) console.log(`[tooling-fast] sync merge: ${scoped.paths.length} path(s) from the tip, ${scoped.impure.length} decided by the merge (${scoped.impure.slice(0, 6).join(", ")}${scoped.impure.length > 6 ? ", …" : ""}); --no-sync-shortcut selects the branch diff`);
    files0 = changedMeta.files;
    const vm = (changedMeta.vm || []).filter((f) => !files0.includes(f));
    if (vm.length && parsed.withVm) files0 = [...files0, ...vm];
    const wide = widenedLine(changedMeta, files0.length);
    if (wide) console.log(wide);
    console.log(changedHeader(changedMeta, files0.length));
    const vmLine = gateVmLine(vm, parsed.withVm);
    if (vmLine) console.log(vmLine);
    if (changedMeta.reason === "empty") {
      // An empty diff selects zero files and the runner printed `= run passed (0 passed, 0 failed)` with exit 0: a
      // vacuous green that read as proof. Nothing was verified, so say so and fail (exit 3, distinct from a test failure).
      console.error(EMPTY_DIFF_MESSAGE);
      console.log(closingLine(false, 0, 0));
      process.exit(3);
    }
    // #2890: selections estimated over ~2 min print the background-with-log hint (edit-loop jobs=3).
    try {
      const est = estimateToolingFast(files0, loadTimings(), Math.max(parsed.jobs || DEFAULT_JOBS, 3));
      if ((est.criticalPathMs || 0) >= LONG_RUN_MS) console.log(LONG_RUN_HINT);
    } catch (_) { /* timings absent: no hint */ }
  } else if (!files0) {
    files0 = [...TOOLING_FAST_FILES];
  }
  const files = ciShardFiles(files0, parsed.shard);
  if (changedMeta?.genCheck) {
    // Generated files were not run through the floor; their generators prove them (`npm run gen:check`).
    const t0 = Date.now();
    const g = spawnSync("npm", ["run", "gen:check", "--silent"], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    if (g.status !== 0) {
      console.log(`[tooling-fast] gen:check FAILED after ${sec}s - run \`npm run gen\` and commit the result`);
      console.log(`${String(g.stdout || "").trim().split("\n").slice(-15).join("\n")}\n${String(g.stderr || "").trim().split("\n").slice(-15).join("\n")}`);
      console.log("[tooling-fast] = run failed (gen:check)");
      console.log(closingLine(false, files.length, 1));
      process.exit(1);
    }
    console.log(`[tooling-fast] gen:check ok (${sec}s)`);
  }
  {
    // The served generated files are gitignored (docs/notes/DEPLOY-TIME-GEN-2026-10-28.md): build what is missing or
    // stale before any suite reads js/ (the game VM, load-order, global-registry read every FULL file).
    const { ensureBuilt, builtLine } = await import("../gen/ensure-built.mjs");
    const line = builtLine(ensureBuilt());
    if (line) console.log(`[tooling-fast] ${line}`);
  }
  if (!parsed.jobsExplicit) {
    const pick = await probeAutoJobs();
    parsed.jobs = pick.jobs;
    console.log(`[tooling-fast] jobs=${pick.jobs} (auto: ${pick.why}; pass --jobs=N to choose)`);
  }
  const { ok, failed: nFailed } = await runToolingFast(files, {
    verification: true,
    progress,
    workflowAnnotations: true,
    preflightFiles: changedMeta?.widened && !parsed.shard && !process.env.CI && !process.env.GITHUB_ACTIONS
      ? LOCAL_PREFLIGHT_FILES : undefined,
    jobs: parsed.jobs,
    bail: parsed.bail,
    quiet: parsed.quiet,
    order: parsed.order,
    record: parsed.record,
    testTimeoutMs: parsed.testTimeoutMs,
    fileTimeoutMs: parsed.fileTimeoutMs,
  });
  console.log(closingLine(ok, files.length, nFailed));
  process.exit(ok ? 0 : 1);
}
