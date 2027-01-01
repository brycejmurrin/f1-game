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
 *   node tools/ci/tooling-fast.mjs --changed        # vs origin/<deploy> (else local <deploy>; neither, a stale one HEAD passed or a shallow cut: exit 4 naming the fetch), untracked files included: affected files only
 *     (an uncommitted merge, MERGE_HEAD present: exit 5, "commit the merge first"; a widened or full local run starts
 *     the test:guards tier first and stops on its red, naming the skipped count)
 *   node tools/ci/tooling-fast.mjs --changed --no-sync-shortcut  # a HEAD that is a pure deploy-tip merge selects gen:check + docs only; this selects the branch diff (preflip-probe)
 *   node tools/ci/tooling-fast.mjs --changed --with-vm  # also the gate-only game-vm suites that name a changed path (minutes each)
 *   node tools/ci/tooling-fast.mjs --jobs=3         # …three at a time
 *   node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg  # detached: pid + the ONE wait-for line to arm; log artifacts/logs/floor-<branch>.log (#8052)
 *   node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await  # ONE background call: start (or attach to the live run), block, print the verdict (#10554)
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
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { gitTry } from "../lib/git-run.mjs";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const require = createRequire(import.meta.url);
const { augmentNodeCompileCache } = require("../lib/node-compile-cache.cjs");
import { changedWithUntracked, noDeployBaseMessage, resolveDeployBase } from "../lib/changed-files.mjs";
import { loadGroups } from "../gen/gen-test-groups.mjs";
import { workTreeId } from "../lib/work-tree-id.mjs";
import { ensureSubreaper, nodeMajorCheck, readCiNodeMajor } from "../lib/reaper.mjs";
import { verificationIdentity, beginVerification, finishVerification, guardRuntime, verificationMarker } from "./verification-receipt.mjs";
import { DEPLOY_BRANCH } from "./pick-tests.mjs";
import { seedGuardsCache } from "./guards-verdict.mjs";
// The floor's data and the --changed selection live in their own modules (#7935 m6): this file runs the floor.
// Every name they export is re-exported below, so callers of tooling-fast.mjs are unchanged.
import { TOOLING_FAST_FILES, TIMINGS_FILE, LOCAL_TIMINGS_FILE, loadTimings, mergeMeasuredTimings, ciShardFiles } from "./lib/node-floor.mjs";
import { syncMergePaths, syncMergeScope, selectSyncMerge, selectToolingFastChanged, guardsSeedRoster, TRAIN_HEAD_RE, guardsScope, mergeInProgress, mergeInProgressMessage }
  from "./tooling-fast-select.mjs";
export { TOOLING_FAST_FILES, TIMINGS_FILE, loadTimings, mergeMeasuredTimings, capTimingSample, TIMING_OUTLIER_FACTOR, CI_SHARDS, shardsCoveringFiles, topicalPool, isPlanNeutralData,
  applyFileShard, ciShardFiles } from "./lib/node-floor.mjs";
export { buildToolingFastPinIndex, guardsRanFiles, NARROWABLE_INFRA, NARROW_INFRA_TESTS, GENERATED_FILES,
  GENERATOR_SOURCE_TESTS, generatorSourceTests, GENERATED_SEED_TESTS, stripGenShellBlocks, isGenShellOnlyChange,
  generatedOnlyPaths, syncMergePaths, SYNC_REGEN_SUBJECT, syncMergeScope, mergeInProgress, mergeInProgressMessage, cleanAutoMerged, selectSyncMerge,
  unifiedDiffContentLines, isScriptTagOnlyIndexHtmlDiff, isScriptsOnlyPackageJsonDiff, isVersionOnlySwJsDiff,
  GROUPS_JSON, groupsMembershipDelta, classifyNarrowableInfra, GATE_VM_GROUP, gateVmPool, gateVmMatches,
  CSS_SCAN_TEST_RE, CSS_TREE_SCAN_VIA_TOOL, cssTreeScanners, ROSTER_SOURCE_RE, ROSTER_READER_MAX_MS, rosterReaders,
  buildDataDirReaders, selectToolingFastChanged, selectAlwaysForChanged, TOOLING_FAST_ALWAYS_TESTS, filterAlwaysFiles, guardsSeedRoster,
  HELPER_ROUTE_MAX, helperRoute, groupsRowDelta, GROUPS_READER_KEYS, GUARDS_FULL_PATHS, GUARDS_HARD_FULL, TRAIN_HEAD_RE, guardsScope, testsPinning,
  PIN_IGNORE_RE, pinIgnorePrefixes, PIN_INDEX_CACHE_FILE, pinIndexStamp, loadCachedPinIndex } from "./tooling-fast-select.mjs";
import { waiterCommand } from "./wait-for.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOGDIR = path.join(ROOT, "artifacts/logs");
// NOT "tooling-fast.log": that is the path tools/ci/test-bg.mjs gives the
// tooling-fast GROUP log, and writing the suite summary there truncated the
// group's START header out from under the child's appends.
const LOGFILE = path.join(LOGDIR, "tooling-fast-suite.log");

const loadavgLine = () => {
  try {
    const [a, b, c] = os.loadavg().map((n) => n.toFixed(2));
    return `loadavg=${a} ${b} ${c}`;
  } catch (_) {
    return "loadavg=?";
  }
};

const fmtDur = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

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
  // process.exit(0) at import — is counted by `node --test` as ONE passing test named after the file it was given:
  // the unit file itself, or the entry file this runner starts it through (UNIT_ENTRY).
  if (s.tests === 1 && file) {
    const only = /^(?:not )?ok \d+ - (.+)$/m.exec(String(text || "").replace(/\r/g, ""));
    const base = file.split("/").pop();
    if (only && [base, path.basename(UNIT_ENTRY)].some((name) => only[1].trim().endsWith(name))) return "registered no tests (node counted the file itself as the one test; an empty module or process.exit(0) at import)";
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
/** Each file starts through this entry: under isolation "none" Node 22 drops a load error once a test is registered (#16409 r1). */
export const UNIT_ENTRY = path.join(ROOT, "tools/ci/unit-entry.mjs");

const PER_TEST_TIMEOUT_MS = (Number(process.env.APEX_TOOLING_TEST_TIMEOUT_S) || 540) * 1000;
const PER_FILE_TIMEOUT_MS = (Number(process.env.APEX_TOOLING_FILE_TIMEOUT_S) || 600) * 1000;
const FLOOR_PROGRESS_INTERVAL_MS = 1000;
const FLOOR_PROGRESS_LIMIT = 8;
const LOCAL_PREFLIGHT_FILES = [
  "tests/unit/docs-integrity.test.mjs",
  "tests/unit/git-fixture-env.test.mjs",
  "tests/unit/test-helper-ratchets.test.mjs",
];

/* GROWTH THE COMMIT HOOK BOOKS IS NOT A RED FLOOR (#15300, retro #15290 R4). The hook runs `ratchets.mjs --auto-raise`
 * BEFORE the guards, so growth inside its budget is booked by the time these tests run there; the floor ran them on the
 * unbooked tree (16 of 38 red floors). Only the tests named here can be forgiven, each only when it is the file's sole
 * failure and the hook's own dry run accepts the whole tree. The floor books nothing. File -> { test name: metric it
 * judges, "*" = every one }. */
export const HOOK_GROWTH_TESTS = Object.freeze({
  "tests/unit/ratchets.test.mjs": { "every ratcheted metric is at or under its ceiling": "*" },
  "tests/unit/assert-match-ratchet.test.mjs": { "pin-shaped asserts under tests/unit never grow (convert source pins to behaviour)": "assertPins" },
  "tests/unit/boot-load-budget.test.mjs": { "the eager shell stays inside its script budget (count and code bytes)": "eagerCodeBytes" },
});

/** The hook's bare `--auto-raise` budget, read from ratchets.mjs so the two cannot drift; null = unreadable. */
export function hookAbsorb(root = ROOT) {
  try { return Number(/auto\.includes\("="\) \? raiseArg\(auto\) : (\d+)/.exec(fs.readFileSync(path.join(root, "tools/check/ratchets.mjs"), "utf8"))[1]); }
  catch { return null; }
}

const HOOK_GROWTH_SCRIPT = `
const m = await import(process.argv[1]);
const r = await m.autoRaise({ maxRaise: Number(process.argv[2]), dryRun: true });
const rows = r.ok && r.raised.length ? m.verdict(await m.relativize(await m.measure())).over : [];
console.log("HOOK-GROWTH " + JSON.stringify({ ok: r.ok && rows.length > 0, raise: rows.map((x) => ({ metric: x.metric, line: m.overLine(x) })) }));
`;

/** What the commit hook would do with this tree's growth: `{ ok, raise: [{ metric, line }] }`; ok = it would book all of
 *  it. A dry run, so nothing tracked is written; its own process, because ratchets.mjs patches fs while it measures.
 *  Any error is ok: false (the floor stays red). */
export function hookGrowth({ root = ROOT, env = process.env, timeoutMs = 240_000 } = {}) {
  const absorb = hookAbsorb(root);
  if (absorb === null) return Promise.resolve({ ok: false, raise: [] });
  const args = ["--input-type=module", "-e", HOOK_GROWTH_SCRIPT, pathToFileURL(path.join(root, "tools/check/ratchets.mjs")).href, String(absorb)];
  return new Promise((resolve) => {
    execFile(process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      try { resolve(err ? { ok: false, raise: [] } : JSON.parse(/^HOOK-GROWTH (.*)$/m.exec(stdout)[1])); }
      catch { resolve({ ok: false, raise: [] }); }
    });
  });
}

/** The runner options only a local `--changed` floor takes. CI and --shard runs (`local` false) get none of them. Pure. */
export function localFloorOptions(changedMeta, { local, mutation, topUp = [], guardRoster = [], seedRoster = guardRoster, files = null } = {}) {
  const floor = Boolean(changedMeta) && local && !mutation;
  return {
    // The quick guards run first whenever they are selected, widened or not (#15300, retro #15290 R6).
    preflightFiles: changedMeta && local ? LOCAL_PREFLIGHT_FILES : undefined,
    // A local whole-floor run (widened --changed, or no selection at all) runs the guards tier first and stops on its red;
    // so does a local --changed run that topped the roster up (guards seed).
    guardsFirst: (changedMeta ? changedMeta.widened || topUp.length : !files) && local && !mutation ? guardRoster : undefined,
    guardsSeed: floor,
    guardsSeedRoster: floor ? seedRoster : undefined,
    hookGrowth: floor ? { tests: HOOK_GROWTH_TESTS } : undefined,
  };
}

/**
 * Run the structural suites one file at a time.
 * @param {string[]} [files]
 * @param {{ logPath?: string, preflightFiles?: string[], isolatedFiles?: string[], workflowAnnotations?: boolean, progress?: Function,
 *   hookGrowth?: { root?: string, tests: Record<string, Record<string, string>> } }} [opts]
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
  const loadSensitive = new Set((opts.loadSensitiveFiles || LOAD_SENSITIVE_FILES).map(rel));
  const readLoad = opts.readLoad1 || readLoad1;
  const skipLoadBackoff = opts.skipLoadBackoff ?? Boolean(process.env.CI || process.env.GITHUB_ACTIONS);
  const pickJobs = () => effectiveJobs(jobs, readLoad(), JOBS_BACKOFF_LOAD, { skipBackoff: skipLoadBackoff });
  const preflight = new Set((opts.preflightFiles || []).map(rel));
  // GUARDS FIRST (#8584 row 2): the guards tier runs as its own phase and a red there stops the run before the rest
  // start, so a structural red on a widened floor reports in ~1 min instead of after ~1150 more files. Only when
  // something follows it: a selection that is all guards runs as one pool, as before.
  const guardSet = new Set((opts.guardsFirst || []).map(rel));
  const preflightFiles = files.filter((file) => preflight.has(rel(file)));
  let guardFirstFiles = files.filter((file) => !preflight.has(rel(file)) && guardSet.has(rel(file)));
  if (guardFirstFiles.length + preflightFiles.length >= files.length) guardFirstFiles = [];
  const first = new Set([...preflightFiles, ...guardFirstFiles].map(rel));
  const isolatedFiles = files.filter((file) => !first.has(rel(file)) && isolated.has(rel(file)));
  files = [...preflightFiles, ...guardFirstFiles, ...isolatedFiles,
    ...files.filter((file) => !first.has(rel(file)) && !isolated.has(rel(file)))];
  const ran = new Set(files.map(rel));
  const fullSuite = ran.size === TOOLING_FAST_FILES.length && TOOLING_FAST_FILES.every((f) => ran.has(f));
  const source = opts.verification ? verificationIdentity(ROOT) : null;
  const evidenceLog = opts.verification ? path.join(path.dirname(logPath), `verification-${randomUUID()}.log`) : null;
  const runtime = evidenceLog ? guardRuntime(ROOT) : null;
  const guardFiles = new Set(runtime ? loadGroups().groups?.["test:guards"]?.files : []);
  const fullPasses = [];
  // The guards seed (below) reads its own roster: the hook's cache write needs no guard runtime, so neither does the seed.
  const seedRoster = new Set(opts.guardsSeed ? (opts.guardsSeedRoster || loadGroups().groups?.["test:guards"]?.files || []) : []);
  const seedPasses = [];
  const evidence = evidenceLog ? beginVerification({ logPath: evidenceLog, files: files.map(rel), source, runtime }) : null;
  if (evidence) emit(verificationMarker(evidence).replace(/^\[tooling-fast\] /, ""));
  const startHead = source?.head || (fullSuite ? gitTry(["rev-parse", "HEAD"]) : "");
  const startTree = source?.tree || (fullSuite ? workTreeId(ROOT) : null);

  const suiteStart = Date.now();
  const startedAt = new Date(suiteStart).toISOString();
  emit(`suite start at=${startedAt} files=${files.length} concurrency=${jobs} ${loadavgLine()}`);
  const unmeasured = files.filter((f) => typeof timings[path.isAbsolute(f) ? path.relative(ROOT, f) : f] !== "number").length;
  emit(opts.order === "list" ? "order=list" :
    `order=longest-first (${files.length - unmeasured} with a recorded duration, ${unmeasured} unmeasured scheduled first) ` +
    `test-timeout=${fmtDur(testTimeoutMs)} file-timeout=${fmtDur(fileTimeoutMs)}`);

  if (preflightFiles.length) emit(`preflight prefix=${preflightFiles.map(rel).join(",")} node=${process.version}`);
  if (guardFirstFiles.length) emit(`guards-first: ${guardFirstFiles.length} guards file(s) before the other ${files.length - preflightFiles.length - guardFirstFiles.length}; a red there stops the run`);
  if (isolatedFiles.length) emit(`isolated prefix=${isolatedFiles.map(rel).join(",")} before parallel pool; order applies within each phase`);
  const loadSensitiveInRun = files.filter((f) => loadSensitive.has(rel(f)));
  if (loadSensitiveInRun.length) emit(`load-sensitive serial: ${loadSensitiveInRun.map(rel).join(",")} each run alone; jobs back off to 1 when 1-min loadavg > ${JOBS_BACKOFF_LOAD}`);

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
  // A kill is the box, not a test (#12858 row 1): agents re-ran killed floors as if a file were red. The floor's own
  // SIGINT/SIGTERM, and a child killed by a signal the floor did not send, end on killedLine, never a bare exit.
  let reaping = false;
  let foreignSignal = null;
  const reap = (sig) => {
    reaping = true;
    for (const c of live) { try { process.kill(-c.pid, "SIGKILL"); } catch (_) { /* already gone */ } }
    const line = killedLine(sig);
    lines.push(`[tooling-fast] ${line}`);
    try { fs.writeFileSync(logPath, lines.join("\n") + "\n"); } catch (_) { /* the console line below is the verdict */ }
    console.log(line);
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  const onSig = { SIGINT: () => reap("SIGINT"), SIGTERM: () => reap("SIGTERM") };
  for (const [s, fn] of Object.entries(onSig)) process.on(s, fn);

  // #15300: is this red only growth the commit hook would book? One dry run per floor, and only after such a red.
  let growth = null;
  let growthAccepted = 0;
  const raisesNamed = new Set();
  const growthOnly = async (file, text) => {
    const tests = opts.hookGrowth?.tests?.[file];
    if (!tests) return null;
    const names = [...text.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1].trim());
    if (!names.length || !names.every((n) => Object.hasOwn(tests, n))) return null;
    const s = tapSummary(text);
    if (s.fail !== names.length || s.cancelled !== 0 || s.pass + s.fail + s.skipped + s.todo !== s.tests) return null;
    const g = await (growth ??= hookGrowth({ root: opts.hookGrowth.root, env: childEnv }));
    return g.ok && names.every((n) => tests[n] === "*" || g.raise.some((r) => r.metric === tests[n])) ? g.raise.map((r) => r.line) : null;
  };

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
                        ["--test", TEST_ISOLATION_FLAG, "--test-reporter=tap", "--test-concurrency=1", `--test-timeout=${testTimeoutMs}`, UNIT_ENTRY],
                        { cwd: ROOT, env: { ...childEnv, APEX_UNIT_FILE: abs }, detached: true });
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
    child.on("close", async (status, signal) => {
    clearTimeout(timer);
    const r = { status, stdout: out, stderr: err };
    if (signal && !timedOut && !reaping && !foreignSignal) foreignSignal = signal;
    const dur = Date.now() - t0;
    const cleanExit = r.status === 0 && !timedOut;
    const empty = cleanExit ? emptyRunReason((r.stdout || "") + (r.stderr || ""), rel) : null;
    // Still in `active`/`live` while the dry run judges it; an accepted file is never a full pass, so it seeds no cache.
    const accepted = r.status === 1 && !timedOut && !signal ? await growthOnly(rel, out.replace(/\r/g, "")) : null;
    const ok = (cleanExit && !empty) || accepted !== null;
    if (accepted) growthAccepted++;
    // The line-count half passes in ratchets.test.mjs itself (#11895 m2), which names each raise as a diagnostic.
    const raises = accepted || (ok && opts.hookGrowth?.tests?.[rel]
      ? [...out.matchAll(/^\s*# absorbed at commit: (.*?)\r?$/gm)].map((m) => m[1]) : []);
    if (ok && !accepted && guardFiles.has(rel) && eligibleGuardPass(rel, r.stdout)) fullPasses.push(rel);
    if (ok && !accepted && seedRoster.has(rel) && eligibleGuardPass(rel, r.stdout)) seedPasses.push(rel);
    if (ok) passed++; else failed++;
    const verdict = ok ? "PASS" : "FAIL";
    live.delete(child);
    active.delete(n);
    emit(`${verdict}  ${n}/${files.length} ${rel} duration=${fmtDur(dur)} exit=${r.status ?? signal}` +
      `${timedOut ? ` reason=timeout (no exit within ${fmtDur(fileTimeoutMs)}; process group killed)` : ""}` +
      `${empty ? ` reason=empty-run (${empty})` : ""}${accepted ? " accepted=hook-growth" : ""} ${loadavgLine()}`);
    for (const l of raises) {
      if (raisesNamed.has(l)) continue;   // two guards can judge one metric
      raisesNamed.add(l);
      emit(`hook-growth: the commit hook would raise ${l}; nothing written here`);
    }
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
  let cut = 0;
  const take = (n) => entries.slice(cut, (cut += n));
  const preflightEntries = take(preflightFiles.length);
  const guardEntries = take(guardFirstFiles.length);
  const isolatedEntries = take(isolatedFiles.length);
  const parallelEntries = entries.slice(cut);
  let started = 0;
  let stopped = false;
  const halt = () => stopped || (bail && failed > 0);
  const serial = async (list) => {
    for (const entry of list) {
      if (halt()) return;
      started++;
      await runOne(entry.file, entry.index + 1);
    }
  };
  let lastBackoffLine = null;
  const logBackoff = (pick) => {
    if (!pick.backedOff || pick.requested <= 1) return;
    const line = `jobs=1 (load backoff: 1-min loadavg ${pick.load1.toFixed(2)} > ${pick.maxLoad}; --jobs=${pick.requested} requested)`;
    if (line !== lastBackoffLine) { emit(line); lastBackoffLine = line; }
  };
  const runEntries = async (list) => {
    let cursor = 0;
    const inFlight = new Set();
    const waitEmpty = async () => {
      while (inFlight.size > 0) await Promise.race(inFlight);
    };
    const startEntry = (entry) => {
      started++;
      const run = runOne(entry.file, entry.index + 1).finally(() => inFlight.delete(run));
      inFlight.add(run);
      return run;
    };
    while (cursor < list.length || inFlight.size > 0) {
      if (halt()) break;
      if (cursor >= list.length) {
        await Promise.race(inFlight);
        continue;
      }
      const pick = pickJobs();
      logBackoff(pick);
      const entry = list[cursor];
      if (loadSensitive.has(rel(entry.file))) {
        await waitEmpty();
        if (halt()) break;
        cursor++;
        await startEntry(entry);
        continue;
      }
      if (inFlight.size >= pick.jobs) {
        await Promise.race(inFlight);
        continue;
      }
      cursor++;
      startEntry(entry);
    }
    await waitEmpty();
  };
  await serial(preflightEntries);
  await runEntries(guardEntries);
  const guardsRed = guardEntries.length > 0 && failed > 0;
  if (guardsRed) stopped = true;
  await serial(isolatedEntries);
  await runEntries(parallelEntries);
  const notStarted = halt() ? files.length - started : 0;
  if (progressTimer) clearInterval(progressTimer);
  if (guardsRed) {
    const red = results.filter((r) => !r.ok).map((r) => r.file);
    emit(`guards-first: ${red.length} red in the guards tier (${red.join(" ")}); ${notStarted} of ${files.length} file(s) skipped - fix the red, then re-run`);
  } else if (notStarted) emit(`bail: stopped starting files after the first failure; ${notStarted} of ${files.length} file(s) not started`);

  const suiteDur = Date.now() - suiteStart;
  const ok = failed === 0;
  emit(`suite end at=${new Date().toISOString()} duration=${fmtDur(suiteDur)} ` +
    `passed=${passed} failed=${failed} ${loadavgLine()}`);
  // The tree must be the same before and after the run: an edit made while
  // the suite ran (the edit hook blocks only a live BROWSER run) means the
  // verdict is about neither tree.
  const endSource = opts.verification ? verificationIdentity(ROOT) : null;
  const endTree = endSource?.tree || (fullSuite && startTree ? workTreeId(ROOT) : null);
  const stampTree = ok && !growthAccepted && fullSuite && startTree && startTree === endTree ? startTree : null;
  if (stampTree) emit(`= tree ${stampTree} head ${startHead}`);
  // Seed the pre-commit guards cache for the tree this run just proved (retro 2026-12-08 r2 row 7).
  const seedTree = opts.guardsSeed ? guardsSeedTree({ ok, startTree: source?.tree, endTree: endSource?.tree,
    roster: [...seedRoster], fullPasses: seedPasses, notStarted }) : null;
  if (seedTree) {
    try {
      for (const l of (await (opts.seedGuards || seedGuardsCache)(seedTree)).lines) emit(l);
    } catch (_) { /* a cache; the hook runs the guards itself */ }
  }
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
  if (foreignSignal) emit(`a test process died by ${foreignSignal}, a signal this floor did not send: environment, not a test`);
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
  const measured = Object.fromEntries(results.filter((r) => r.ok).map((r) => [r.file, r.durationMs]));
  const committedMs = loadTimings([TIMINGS_FILE]);
  const merge = (file, note) => {
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(file, "utf8")).ms || {}; } catch (_) { /* first run */ }
    const ms = mergeMeasuredTimings(prev, measured, committedMs);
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
  return { ok, passed, failed, results, logPath, notStarted, ...(foreignSignal ? { killedBy: foreignSignal } : {}) };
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

/** Unit suites that time out under floor parallelism and must run with no other selected file in flight. */
export const LOAD_SENSITIVE_FILES = Object.freeze([
  "tests/unit/test-groups-generated.test.mjs",
  "tests/unit/change-driver-tools.test.mjs",
  "tests/unit/apex-tools-mcp-args.test.mjs",
  "tests/unit/merge-gate.test.mjs",
  "tests/unit/lsp-mcp.test.mjs",
  "tests/unit/lazy-audio-yield.test.mjs",
  "tests/unit/cli-args.test.mjs",
]);

/** Above this 1-min loadavg, an explicit `--jobs=N` backs off to 1 (checked before each file starts). */
export const JOBS_BACKOFF_LOAD = 6;

/** Default reader for effectiveJobs / the floor scheduler (injectable in tests). */
export const readLoad1 = () => os.loadavg()[0];

/** Cap requested width when the box is hot; at or below JOBS_BACKOFF_LOAD the requested jobs are kept. */
export function effectiveJobs(requested, load1, maxLoad = JOBS_BACKOFF_LOAD, { skipBackoff = false } = {}) {
  const want = Math.max(1, Number(requested) || 1);
  const load = Number(load1);
  if (!skipBackoff && Number.isFinite(load) && load > maxLoad && want > 1) {
    return { jobs: 1, backedOff: true, load1: load, requested: want, maxLoad };
  }
  return { jobs: want, backedOff: false, load1: load, requested: want, maxLoad };
}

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
  return { base: { ...base, ...baseStaleness(base, gitOpts) }, paths: changedWithUntracked(base.sha, gitOpts) };
}

/** #11895 m3: how old the deploy base is, and whether the local `ref` is STALE — HEAD already merged a NEWER deploy
 *  tip than `ref` holds (a sync merged the live tip, then this clone's origin/<deploy> was never re-fetched), so the
 *  diff against it carries every commit landed since and `--changed` balloons (3 of 10 sessions: "1167 files"). The
 *  sign: `ref`'s tip IS the merge-base, and a merge in base..HEAD has a non-first parent that strictly descends from
 *  it. #11996 adds the fast-forward form: a fresh cloud clone checks out a branch cut from a NEWER deploy tip than
 *  its origin/<deploy> ref, so HEAD's FIRST-PARENT chain past the base carries GitHub's own `Merge pull request #N`
 *  landings (a worker's first-parent chain holds only its commits and its sync merges); newer = the newest of them.
 *  And `shallowCut`: on a shallow clone, a parentless commit inside base..HEAD is the clone's cut, so the merge-base
 *  may not be the fork point. {ageSec, newer, shallowCut?}; {} when git cannot tell.
 *  No fetch here: changedSelection runs the one fetch a stale base names (fetchDeployBase), then refuses only if the
 *  base is still stale (retro #13401 C1). */
export function baseStaleness(base, { cwd = ROOT, run = execFileSync } = {}) {
  const git = (...a) => String(run("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }) ?? "").trim();
  try {
    const ageSec = Math.max(0, Math.round(Date.now() / 1000) - Number(git("log", "-1", "--format=%ct", base.sha)));
    let newer = null;
    const range = `${base.sha}..HEAD`;
    if (git("rev-parse", "--verify", "-q", `${base.ref}^{commit}`) === base.sha) {
      const landed = git("rev-list", "--first-parent", "--merges", "-n", "200", "--format=%H %s", range).split("\n")
        .find((l) => /^[0-9a-f]{40} Merge pull request #\d+ /.test(l));
      newer = landed ? landed.slice(0, 40) : null;
      const merges = newer ? [] : git("rev-list", "--merges", "--parents", "-n", "50", range).split("\n").filter(Boolean);
      const isAnc = (a, b) => { try { git("merge-base", "--is-ancestor", a, b); return true; } catch { return false; } };
      for (const line of merges) {
        newer = line.split(" ").slice(2).find((p) => p !== base.sha && isAnc(base.sha, p)) || null;
        if (newer) break;
      }
    }
    const out = Number.isFinite(ageSec) ? { ageSec, newer } : { newer };
    let shallow = false;
    try { shallow = git("rev-parse", "--is-shallow-repository") === "true"; } catch { /* old git: not shallow */ }
    if (shallow) {
      const cut = git("rev-list", "--max-parents=0", "-n", "1", range);
      if (cut) out.shallowCut = cut;
    }
    return out;
  } catch { return {}; }
}

/** #11996: the refusal for a deploy base a LOCAL `--changed` floor must not diff against, else null: a newer tip
 *  already in HEAD (always: the diff carries every landing since), or a shallow cut inside base..HEAD when the
 *  selection WIDENED (a cut under a narrow diff is usually a sync merge over deep branch commits, and harmless). Its
 *  first line names the one fetch that cures it, so the caller learns it at once, not after minutes. Pure. */
export function staleBaseRefusal(base, { widened } = {}) {
  if (!base || (!base.newer && !(base.shallowCut && widened))) return null;
  const branch = base.ref.startsWith("origin/") ? base.ref.slice(7) : base.ref;
  const at = `${base.ref}@${String(base.sha).slice(0, 12)}${Number.isFinite(base.ageSec) ? ` (${ageText(base.ageSec)} old)` : ""}`;
  if (!base.newer) {
    return `[tooling-fast] --changed refused (exit 4): shallow clone — base..HEAD is cut at ${String(base.shallowCut).slice(0, 12)}, ` +
      `so ${at} may not be this branch's fork point and the selection widened. Deepen it, then re-run: git fetch --deepen=200 origin ${branch}\n` +
      "  Nothing selected, nothing verified. Still cut: `git fetch --unshallow origin`; or name the files explicitly.";
  }
  const fetch = base.ref.startsWith("origin/") ? `git fetch origin ${branch}` : `git fetch origin ${branch}:${branch}`;
  return `[tooling-fast] --changed refused (exit 4): stale deploy base ${at} — HEAD already holds a newer tip ` +
    `${String(base.newer).slice(0, 12)}, so the diff carries every commit landed since. Fetch it, then re-run: ${fetch}\n` +
    "  Nothing selected, nothing verified. Or name the files explicitly.";
}

/** The one fetch that cures a stale deploy base (the command staleBaseRefusal names), as git argv. An origin/<b>
 *  ref takes an explicit refspec, so a clone whose remote.origin.fetch is narrowed still moves the ref. Pure. */
export function deployBaseFetchArgs(base) {
  const branch = base.ref.startsWith("origin/") ? base.ref.slice(7) : base.ref;
  return base.ref.startsWith("origin/")
    ? ["fetch", "-q", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]
    : ["fetch", "-q", "origin", `${branch}:${branch}`];
}

/** Run that fetch (a read of the remote; retro #13401 C1: 4 of 38 sessions re-ran an 18-24m floor by hand after the
 *  refusal). true on exit 0; a failure (offline, a checked-out local branch) returns false and the caller refuses.
 *  `APEX_FLOOR_NO_FETCH=1` keeps the floor offline. */
export function fetchDeployBase(base, { cwd = ROOT, run = spawnSync, env = process.env } = {}) {
  if (env.APEX_FLOOR_NO_FETCH === "1") return false;
  const r = run("git", deployBaseFetchArgs(base), { cwd, encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 120_000 });
  return r?.status === 0;
}

/** "3d", "5h", "12m": a base's age for the plan line. Pure. */
export const ageText = (sec) => sec >= 86400 ? `${Math.floor(sec / 86400)}d` : sec >= 3600 ? `${Math.floor(sec / 3600)}h` : `${Math.floor(sec / 60)}m`;

/** The WARNING line for a stale deploy base (baseStaleness), else null: the stale sha, the newer one HEAD merged and
 *  the one fetch that cures it. Pure. */
export function staleBaseLine(base) {
  if (!base?.newer) return null;
  const branch = base.ref.startsWith("origin/") ? base.ref.slice(7) : base.ref;
  return `[tooling-fast] WARNING: stale deploy base ${base.ref}@${String(base.sha).slice(0, 12)}` +
    `${Number.isFinite(base.ageSec) ? ` (${ageText(base.ageSec)} old)` : ""}: HEAD already merged a newer tip ` +
    `${String(base.newer).slice(0, 12)}, so this diff carries every commit landed since. Fetch it, then re-run: ` +
    (base.ref.startsWith("origin/") ? `git fetch origin ${branch}` : `git fetch origin ${branch}:${branch}`);
}

/** Wall-time estimate above which --changed prints the background-with-log hint. */
export const LONG_RUN_MS = 120_000;
export const LONG_RUN_HINT =
  "Long run: run it as ONE background task logging to artifacts/logs/ (AGENTS.md rule 4), e.g. node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await (starts or attaches, blocks, prints the verdict) (tool cap is 600 s)";

/* GUARDS SEED (friction retro 2026-12-08 r2 row 7: "guards: cache miss" right after a green floor). The pre-commit
 * hook's cache (tools/ci/guards-verdict.mjs) holds the `git write-tree` of a tree that passed test:guards; a
 * `--changed` floor rarely ran the whole guards roster, and its receipt route (APEX_FLOOR_GUARD_LOG) is read only
 * when a caller sets that variable, which nothing does. So a local `--changed` floor tops up the roster files it did
 * not select, and a green run on an unchanged tree in which every roster file passed in full writes the cache for
 * its add -A tree: the index tree once every change is staged. An OVER per-file ceiling writes nothing (#14833,
 * guards-verdict.mjs seedGuardsCache). */

/** Guard roster files a local `--changed` selection lacks (none for an empty or docs-only diff). Pure. */
export function guardsTopUp(files, roster, meta) {
  if (!meta || !Array.isArray(roster) || !roster.length || meta.reason === "empty" || meta.reason === "docs-only") return [];
  const have = new Set(files || []);
  return roster.filter((f) => !have.has(f));
}

/** The tree to write into the pre-commit guards cache, or null: a green run with nothing left unstarted, the same
 *  tree at start and end, and every roster file among the full passes. Like the hook's own cache write
 *  (guards-verdict.mjs runGuards), no guard runtime is required: NODE_OPTIONS is set in every cloud container. Pure. */
export function guardsSeedTree({ ok, startTree, endTree, roster, fullPasses, notStarted } = {}) {
  if (!ok || notStarted || !startTree || startTree !== endTree || !Array.isArray(roster) || !roster.length) return null;
  const passed = new Set(fullPasses || []);
  return roster.every((f) => passed.has(f)) ? endTree : null;
}

/** The `--changed` lines that say what was routed instead of widened and which unnamed coupled tests were added. */
export function routeLines(meta) {
  if (!meta) return [];
  const out = [];
  if (meta.routes?.length) out.push(`[tooling-fast] routed (not widened): ${meta.routes.join("; ")}`);
  if (meta.coupled?.length) {
    const names = meta.coupled.map((r) => path.basename(r.file)).slice(0, 6).join(", ") + (meta.coupled.length > 6 ? ", …" : "");
    out.push(`[tooling-fast] coupled: +${meta.coupled.length} test(s) no changed path names (${names}): ${meta.coupled[0].why}`);
  }
  for (const s of meta.coupledSkipped || []) out.push(`[tooling-fast] coupled: ${s.member} is named by ${s.tests} tests (over the cap); CI's full tiers judge them`);
  return out;
}

/** A base older than this is named on the WIDENED: line (#11996): an old base is the usual cause of a wide diff. */
export const OLD_BASE_SEC = 6 * 3600;

/** First output line when --changed falls back to the full suite (#2890); an old deploy base is named on it, with
 *  the fetch, so a widen caused by the base is read at start (#11996). */
export function widenedLine(meta, fileCount) {
  if (!meta || !meta.widened) return null;
  const b = meta.base;
  const old = b && Number.isFinite(b.ageSec) && b.ageSec >= OLD_BASE_SEC
    ? ` — base ${b.ref}@${String(b.sha).slice(0, 12)} is ${ageText(b.ageSec)} old; if that is not this branch's fork point: ` +
      `git fetch origin ${b.ref.startsWith("origin/") ? b.ref.slice(7) : b.ref}, then re-run`
    : "";
  return `WIDENED: ${meta.widened} (${fileCount} files)${old}`;
}

/** The `--changed` header line: reason, the REAL diff size, the files chosen, and the path that forced a fallback. */
export function changedHeader(meta, fileCount) {
  return `[tooling-fast] --changed reason=${meta.reason} changed=${meta.changed ?? 0} files=${fileCount}` +
    `${meta.because ? ` because=${meta.because}` : ""} shards=${(meta.shards || []).join(",") || "none"}` +
    `${meta.base ? ` base=${meta.base.ref}@${String(meta.base.sha).slice(0, 12)}` +
      `${Number.isFinite(meta.base.ageSec) ? ` age=${ageText(meta.base.ageSec)}` : ""}` : ""}`;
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
  "--jobs", "--order", "--record", "--test-timeout", "--file-timeout", "--shard", "--changed", "--bail", "--quiet", "--stop", "--print-scope", "--no-sync-shortcut", "--with-vm", "--mutation", "--bg", "--await", "--last", "--help", "-h",
]);

export const TOOLING_FAST_USAGE = `usage: node tools/ci/tooling-fast.mjs [--stop] [--jobs=N] [--changed] [--with-vm] [--mutation] [--no-sync-shortcut] [--bail] [--quiet] [--shard=i/n] [--order=list|longest-first] [--record] [--test-timeout=S] [--file-timeout=S] [file…]
       node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg   # detached; logs to artifacts/logs/floor-<branch>.log, prints the pid and ONE wait-for line to arm
       node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await   # ONE background call: starts (or attaches to the live run), blocks, prints the verdict; exit = --last's
       node tools/ci/tooling-fast.mjs --last          # re-print the last --bg run's verdict and FAIL blocks (exit 0 pass, 1 fail, 2 no log, 3 still running)
       node tools/ci/tooling-fast.mjs --changed --mutation --jobs=3 --quiet --await   # a planted break or mutation: no size ratchets, no guards-first stop, no receipt (docs/TESTING.md §Mutation audits)
       node tools/ci/tooling-fast.mjs --print-scope   # CI guards: mode=full|changed for this event and diff
       node tools/ci/tooling-fast.mjs --help`;

/* --mutation (retro #13401 D2): 3 of 6 planted-break or mutation audits stopped on a byte-size ratchet before the
 * behaviour tests ran ("guards tier stopped on a file-size ratchet (+6 bytes) … 209 files skipped"). A mutation is a
 * throwaway tree, so its run drops the test:guards ratchet files (a planted line moves bytes, never behaviour), runs no
 * guards-first phase and no guards top-up, and writes no source receipt or guards seed: its verdict is the audit's,
 * never a floor. */
export const MUTATION_SKIP_RE = /(^|\/)[^/]*ratchet[^/]*\.test\.mjs$/;

/** Split a selection for a --mutation run: `{ files, skipped }`, skipped = the guards-roster ratchet files. Pure. */
export function mutationSelection(files, guardRoster) {
  const roster = new Set(guardRoster);
  const skip = (f) => roster.has(f) && MUTATION_SKIP_RE.test(f);
  return { files: files.filter((f) => !skip(f)), skipped: files.filter(skip) };
}

/** The last line of every CLI run (efficiency review finding 4): a verdict a `| tail` cannot hide behind exit 0. */
export function closingLine(ok, nFiles, nFailed) {
  return `= tooling-fast ${ok ? "passed" : "failed"} (${nFiles} files, ${nFailed} failed)`;
}

/** The verdict of a floor ended by a signal (#12858 row 1): the floor's own SIGINT/SIGTERM, or a test process killed
 *  by a signal the floor did not send (OOM killer, a stage timeout, a host reaper). Not a test result: re-run the
 *  floor on a quieter box, never "fix" a file for it. `sig` is a name or a number. */
export function killedLine(sig) {
  const n = typeof sig === "number" ? sig : os.constants.signals[sig] ?? sig;
  return `= tooling-fast killed by signal ${n}: environment, not a test`;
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
    mutation: argv.includes("--mutation"),
    stop: argv.includes("--stop"),
    bg: argv.includes("--bg"),
    await: argv.includes("--await"),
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
  return gitTry(["rev-parse", "--abbrev-ref", "HEAD"]) || "HEAD";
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
export function lastReport(text, log = "artifacts/logs/floor-<branch>.log", livePid = null, progress = null, { repeat = false } = {}) {
  if (text == null) return { code: 2, lines: [`[tooling-fast] --last: no floor log at ${log}; start one with: node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg`] };
  const all = String(text).split("\n");
  const keep = all.filter((l) => /^\[tooling-fast\] (--changed |--bg start|routed |coupled: |guards-seed: |hook-growth: |FAIL |guards-first: \d+ red|merge in progress|  \| |failing files:|log:|source receipt:|gen:check FAILED|= run )/.test(l)
    || /^(WIDENED:|= tooling-fast |= bg exit )/.test(l));
  const closing = all.find((l) => /^= tooling-fast (passed|failed|killed by signal)/.test(l));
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
  const still = `[tooling-fast] --last: no verdict yet (still running${livePid ? `, pid ${livePid}` : ""});`;
  // A repeat --last on the same live run is a hand poll (#12857 m1: 1,022 calls in one Codex batch): name only the
  // one call that blocks on it, never the waiter again.
  if (repeat) return { code: 3, lines: [...lines, `${still} polled again: block on it in ONE call (attaches to the live run): ${AWAIT_COMMAND}`] };
  return { code: 3, lines: [...lines, `${still} arm: ${waiterCommand(log, FLOOR_VERDICT_RE)}`] };
}

/** The one-call floor wait a repeat --last names (#12857 m1). */
export const AWAIT_COMMAND = "node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await";
/** --await used to poll every 2 s, so a 0-test empty diff still waited ~2 s after the child had already exited. */
export const AWAIT_POLL_MS = 250;
/** A second --last on the same live run within this window counts as a repeat. */
export const LAST_REPEAT_MS = 5 * 60_000;

/** The live run a floor log holds: its `--bg start` line (unique per start: time + progress id), else null. Pure. */
export const floorRunKey = (text) => /^\[tooling-fast\] --bg start .*$/m.exec(String(text || ""))?.[0] ?? null;

/** Is this --last a repeat on the same live run? Reads, then rewrites, the marker `{ log, run, at }`. A run with a
 *  verdict, or no live pid, is never a repeat (and clears nothing: the next live run has a new key). → boolean.
 *  `read`/`write`/`now` are seams for the unit test. */
export function lastRepeat(text, log, livePid, { marker = path.join(ROOT, "artifacts/run/tooling-fast-last.json"), now = Date.now(),
  read = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } },
  write = (p, v) => { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); } catch { /* best effort */ } } } = {}) {
  const run = floorRunKey(text);
  if (!livePid || !run || hasVerdict(text)) return false;
  const prev = read(marker);
  const repeat = Boolean(prev && prev.log === log && prev.run === run && Number.isFinite(prev.at) && now - prev.at < LAST_REPEAT_MS);
  write(marker, { log, run, at: now });
  return repeat;
}

/** A floor log that names a --bg start and no verdict, written to in the last `freshMs`: a run being started. */
export const AWAIT_FRESH_MS = 30_000;
/** How long --await sees no live pid before it calls the run dead: the wrapper writes `= bg exit N` just after the runner goes. */
export const AWAIT_GONE_MS = 2_000;
const hasVerdict = (text) => /^= (tooling-fast (passed|failed|killed by signal)|bg exit \d+)/m.test(text || "");

/** Retro #13401 K4: a backgrounded --await caller reached for `sleep` or a tail of the task's .output (the poll guard
 *  refused it 4x in 3 sessions). Printed once the run is started or attached: the wake is the task notification. */
export const AWAIT_WAIT_BANNER = "next: the task notification wakes you; end the turn (never sleep, never tail the task's .output)";

/** --await (#10554): start the floor (or attach to the live one: never a second), block until its verdict, then
 *  print the --last report. → { code, lines, attached }: lastReport's code; 1 when the run is gone with no verdict
 *  (#16087: a group kill takes the `= bg exit` wrapper too; a missing log counts as unfinished); 124 at the timeout; 2
 *  when the live run logs elsewhere (a foreground run). Every effect is injectable for the unit test. */
export async function awaitFloor(argv, { log = floorLogPath(), livePid = () => liveFloorPid(), start = (a) => startBg(a), alive = pidAlive,
  read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } },
  mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } },
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, pollMs = AWAIT_POLL_MS, timeoutMs = 45 * 60_000, out = () => {} } = {}) {
  const rel = path.isAbsolute(log) ? path.relative(ROOT, log) : log;
  const began = now();
  const first = read(log);
  const starting = first != null && /^\[tooling-fast\] --bg start /.test(first) && !hasVerdict(first) && now() - mtime(log) < AWAIT_FRESH_MS;
  const pid = livePid();
  const attached = Boolean(pid || starting);
  if (attached && pid && hasVerdict(first)) {
    // The live run is not the one this log holds (a foreground run): wait it out, then say so; never start another.
    while (livePid() && now() - began < timeoutMs) await sleep(pollMs);
    return { code: 2, attached, lines: [`[tooling-fast] --await: the live run (pid ${pid}) did not log to ${rel}; it has ended: start the floor again with --await`] };
  }
  if (attached) out(`[tooling-fast] --await: attached to the live run${pid ? ` (pid ${pid})` : ""}; log=${rel}`);
  let wrapper = null;   // the sh this call started: alive before the runner registers its pid, until its trailer
  if (!attached) { wrapper = start(argv.filter((a) => a !== "--await")).pid; out(`[tooling-fast] --await pid=${wrapper} log=${rel}`); }
  out(AWAIT_WAIT_BANNER);
  let seen = Boolean(pid || wrapper), goneAt = null;   // attached to a start with no pid yet: allow it AWAIT_FRESH_MS to register
  for (;;) {
    const text = read(log);
    if (hasVerdict(text)) return { ...lastReport(text, rel), attached };
    if (livePid() || (wrapper && alive(wrapper))) { seen = true; goneAt = null; }
    else if (now() - (goneAt ??= now()) >= (seen ? AWAIT_GONE_MS : AWAIT_FRESH_MS)) {
      const kept = text == null ? [`[tooling-fast] --await: no floor log at ${rel}`]
        : lastReport(text, rel).lines.filter((l) => !l.includes("--last: no verdict yet"));
      return { code: 1, attached, lines: [...kept, "[tooling-fast] --await: the run is gone (no live pid) and left no verdict: start the floor again with --await"] };
    }
    if (now() - began >= timeoutMs) {
      const r = lastReport(text, rel, livePid());
      return { code: 124, attached, lines: [...r.lines, `[tooling-fast] --await: no verdict in ${Math.round(timeoutMs / 60_000)} min; run --await again to keep waiting`] };
    }
    await sleep(pollMs);
  }
}

/* FLOOR SLOTS (#12858 row 2). --jobs caps one run; nothing capped the box: six worktree floors on a 4-CPU container
 * stretched floors to 30-100 min and turned timing tests red. A local CLI floor takes one of
 * max(1, floor(cores / 2)) host-wide slots, a lock file per slot under the git common dir (shared by every worktree of
 * the clone) holding its PID. A slot whose PID is dead is reclaimed; a floor with no slot prints one waiting line per
 * change in the busy count and polls. A run inside a slot (a test that runs a nested floor) inherits FLOOR_SLOT_ENV and
 * takes none, or a 1-slot box would deadlock on itself. CI and --shard runs take none. */
export const FLOOR_SLOT_ENV = "APEX_FLOOR_SLOT";
export const FLOOR_SLOT_POLL_MS = 2000;
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

/** max(1, floor(cores / 2)); APEX_FLOOR_SLOTS=N overrides (a positive integer). Pure. */
export function floorSlotCount(cores = os.availableParallelism(), env = process.env) {
  const o = Number(env.APEX_FLOOR_SLOTS);
  if (Number.isInteger(o) && o > 0) return o;
  return Math.max(1, Math.floor((Number(cores) || 1) / 2));
}

/** <git common dir>/apex-floor-slots: one directory for every worktree of this clone. */
export function floorSlotDir(root = ROOT) {
  const common = gitTry(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root });
  return path.join(common || path.join(root, ".git"), "apex-floor-slots");
}

const readHolder = (file) => { try { return Number(fs.readFileSync(file, "utf8").trim()); } catch { return NaN; } };

/** One pass over the slots: → { slot, file } when one was taken (or this pid already holds one), else { busy }.
 *  A lock appears whole (written aside, then hard-linked into place) so a reader never sees a half-written PID. */
export function tryFloorSlot({ dir, slots, pid = process.pid, alive = pidAlive }) {
  fs.mkdirSync(dir, { recursive: true });
  let busy = 0;
  for (let i = 0; i < slots; i++) {
    const file = path.join(dir, `slot-${i}.lock`);
    for (let attempt = 0; attempt < 2; attempt++) {
      const temp = `${file}.${pid}.${randomUUID()}.tmp`;
      fs.writeFileSync(temp, String(pid));
      try { fs.linkSync(temp, file); return { slot: i, file }; }
      catch (e) { if (e.code !== "EEXIST") throw e; }
      finally { fs.rmSync(temp, { force: true }); }
      const holder = readHolder(file);
      if (holder === pid) return { slot: i, file };
      if (Number.isInteger(holder) && holder > 0 && alive(holder)) { busy++; break; }
      // A dead (or unreadable) holder: move the lock aside, so only one reclaimer wins, then try the slot again.
      const aside = `${file}.${pid}.reclaim`;
      try { fs.renameSync(file, aside); } catch { continue; }
      const moved = readHolder(aside);
      if (moved !== holder && !(Number.isNaN(moved) && Number.isNaN(holder))) {
        // A live floor took the slot between the read and the rename: put its lock back and count it busy.
        try { fs.linkSync(aside, file); } catch { /* another floor took the slot meanwhile */ }
        fs.rmSync(aside, { force: true });
        busy++;
        break;
      }
      fs.rmSync(aside, { force: true });
    }
  }
  return { busy };
}

/** Drop this pid's lock; a lock another pid holds is left alone. */
export function releaseFloorSlot(file, pid = process.pid) {
  if (readHolder(file) === pid) fs.rmSync(file, { force: true });
}

/** Wait for a slot: → { slot, file, waitedMs }. Prints `waiting for a floor slot (k/N busy)` when the count changes. */
export async function acquireFloorSlot({ dir = floorSlotDir(), slots = floorSlotCount(), pid = process.pid, alive = pidAlive,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = FLOOR_SLOT_POLL_MS, out = () => {}, now = Date.now } = {}) {
  const t0 = now();
  let said = -1;
  for (;;) {
    const r = tryFloorSlot({ dir, slots, pid, alive });
    if (r.file) return { ...r, waitedMs: now() - t0 };
    if (r.busy !== said) { out(`[tooling-fast] waiting for a floor slot (${r.busy}/${slots} busy)`); said = r.busy; }
    await sleep(pollMs);
  }
}

/** The `--changed` selection for this checkout: a sync merge's scope, else the diff against the deploy base.
 *  Throws NO_DEPLOY_BASE like changedVsDeploy, and locally STALE_DEPLOY_BASE (staleBaseRefusal, #11996) when the
 *  base is still stale after the one fetch it names (fetchDeployBase, #13401 C1). `vsDeploy`, `fetchBase`, `out`
 *  and `env` are seams for tests. */
export function changedSelection(parsed, { vsDeploy = changedVsDeploy, fetchBase = fetchDeployBase, out = (l) => console.error(l),
  env = process.env } = {}) {
  // CI keeps the strict all-or-nothing shortcut; a local run (sync-pr.mjs's verify) scopes an impure sync to the merge.
  const scoped = parsed.noSyncShortcut || env.GITHUB_ACTIONS ? null : syncMergeScope();
  const synced = parsed.noSyncShortcut || scoped ? null : syncMergePaths();
  let diff = !scoped && !synced ? vsDeploy() : null;
  // #11996: a local floor never diffs against a base HEAD has already passed, or one a shallow cut hides. #13401 C1:
  // it runs the one fetch the refusal names, re-diffs, and refuses only if the base is still stale. CI checks out a
  // fresh base; its run keeps the WARNING line only.
  const local = diff && !env.GITHUB_ACTIONS;
  if (local && diff.base.newer) {
    const stale = diff.base;
    const fetched = fetchBase(stale);
    if (fetched) diff = vsDeploy();
    out(`[tooling-fast] stale deploy base ${stale.ref}@${String(stale.sha).slice(0, 12)}: ` + (fetched
      ? `fetched (git ${deployBaseFetchArgs(stale).join(" ")}), now @${String(diff.base.sha).slice(0, 12)}; re-diffed (${diff.paths.length} path(s))`
      : "the fetch failed (offline, or APEX_FLOOR_NO_FETCH=1)"));
    if (diff.base.newer) throw staleBaseError(diff.base);
  }
  const meta = scoped ? selectSyncMerge(scoped.paths, { impure: scoped.impure })
    : synced ? selectSyncMerge(synced)
    : { ...selectToolingFastChanged(diff.paths, { diffBase: diff.base.ref }), base: diff.base };
  if (local && staleBaseRefusal(diff.base, meta)) throw staleBaseError(diff.base, meta);
  const paths = scoped?.paths ?? synced ?? diff?.paths ?? [];
  return { meta, scoped, paths };
}

/** The STALE_DEPLOY_BASE error changedSelection throws (staleBaseRefusal's text). */
function staleBaseError(base, meta) {
  const err = new Error(staleBaseRefusal(base, meta));
  err.code = "STALE_DEPLOY_BASE";
  return err;
}

/** The exit-4 refusal for a deploy base `--changed` cannot use (no base, a stale one, a shallow cut), on the caller's
 *  console before any run starts (a --bg or --await caller included, #11996); any other error returns to the caller. */
function refuseBase(e) {
  if (e?.code !== "NO_DEPLOY_BASE" && e?.code !== "STALE_DEPLOY_BASE") return;
  console.error(e.message);
  console.log(closingLine(false, 0, 0));
  process.exit(4);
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
    const rel = path.relative(ROOT, log);
    const r = lastReport(text, rel, pid, readFloorProgress(text, pid), { repeat: lastRepeat(text, rel, pid) });
    for (const l of r.lines) console.log(l);
    process.exit(r.code);
  }
  if (parsed.changed && !process.env.GITHUB_ACTIONS) {
    // Before --bg too: a refusal belongs in the caller's console, not a background log.
    const m = mergeInProgress();
    if (m) {
      console.error(mergeInProgressMessage(m));
      console.log(closingLine(false, 0, 0));
      process.exit(5);
    }
  }
  if (!parsed.stop && process.env.APEX_SUBREAPER !== "1") {
    // Codex shells run Node 24 while CI runs 22: snapshot hashes differ, so say it loudly before any run starts.
    // APEX_NODE_STRICT=1 refuses (exit 6); Claude and CI match the major and see nothing. Skipped for --stop and in
    // the subreaper's re-exec'd child, which already passed it (one WARN per run, shepherd #12769 nits 2-3).
    const nm = nodeMajorCheck(process.version, readCiNodeMajor(), { strict: process.env.APEX_NODE_STRICT === "1" });
    if (nm.line) console.error(`[tooling-fast] ${nm.line}`);
    if (nm.fail) { console.log(closingLine(false, 0, 0)); process.exit(6); }
  }
  if (parsed.await) {
    if (!liveFloorPid() && parsed.changed) {
      try {
        const { meta } = changedSelection(parsed);
        const n = meta.files.length + (parsed.withVm ? (meta.vm || []).filter((f) => !meta.files.includes(f)).length : 0);
        for (const l of [widenedLine(meta, n), changedHeader(meta, n), staleBaseLine(meta.base), ...routeLines(meta)]) if (l) console.log(l);
      } catch (e) { refuseBase(e); /* anything else: the background run reports it */ }
    }
    const r = await awaitFloor(process.argv.slice(2).filter((a) => a !== "--bg"), { out: (l) => console.log(l) });
    for (const l of r.lines) console.log(l);
    process.exit(r.code);
  }
  if (parsed.bg) {
    // One floor at a time (AGENTS.md rule 4): a second detached run would only race the first for the box.
    const live = liveFloorPid();
    if (live) { console.error(`[tooling-fast] --bg: a run is live (pid ${live}); wait for it (--last) or stop it (--stop)`); process.exit(2); }
    // The reason a --changed floor widened, or what it routed, belongs on the caller's console at start, not only
    // in the log after it (retro 2026-12-08 r2, R1-1). The child selects again; a failure here prints nothing.
    if (parsed.changed) {
      try {
        const { meta } = changedSelection(parsed);
        const n = meta.files.length + (parsed.withVm ? (meta.vm || []).filter((f) => !meta.files.includes(f)).length : 0);
        for (const l of [widenedLine(meta, n), changedHeader(meta, n), staleBaseLine(meta.base), ...routeLines(meta)]) if (l) console.log(l);
      } catch (e) { refuseBase(e); /* anything else: the background run reports it */ }
    }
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
  // A container whose PID 1 never reaps (Codex: `tail`) piles up zombie test children until fork fails: the run
  // itself re-execs under tools/env/with-subreaper.py (a --bg/--await child lands here too). No-op elsewhere.
  await ensureSubreaper("tooling-fast");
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
  let changedPaths = [];
  if (parsed.changed) {
    let scoped;
    try { ({ meta: changedMeta, scoped, paths: changedPaths } = changedSelection(parsed)); }
    catch (e) {
      refuseBase(e);
      throw e;
    }
    files0 = changedMeta.files;
    const vm = (changedMeta.vm || []).filter((f) => !files0.includes(f));
    if (vm.length && parsed.withVm) files0 = [...files0, ...vm];
    const wide = widenedLine(changedMeta, files0.length);
    if (wide) console.log(wide);
    if (scoped?.clean?.length) console.log(`[tooling-fast] sync merge: ${scoped.clean.length} both-sides path(s) git merged cleanly (${scoped.clean.slice(0, 6).join(", ")}${scoped.clean.length > 6 ? ", …" : ""}): CI proves them on the pushed head`);
    if (scoped?.impure.length) console.log(`[tooling-fast] sync merge: ${scoped.paths.length} path(s) from the tip, ${scoped.impure.length} decided by the merge (${scoped.impure.slice(0, 6).join(", ")}${scoped.impure.length > 6 ? ", …" : ""}); --no-sync-shortcut selects the branch diff`);
    console.log(changedHeader(changedMeta, files0.length));
    const staleLine = staleBaseLine(changedMeta.base);
    if (staleLine) console.log(staleLine);
    const vmLine = gateVmLine(vm, parsed.withVm);
    if (vmLine) console.log(vmLine);
    for (const l of routeLines(changedMeta)) console.log(l);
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
  const local = !parsed.shard && !process.env.CI && !process.env.GITHUB_ACTIONS;
  const guardRoster = loadGroups().groups?.["test:guards"]?.files || [];
  if (parsed.mutation) {
    const m = mutationSelection(files0, guardRoster);
    files0 = m.files;
    console.log(`[tooling-fast] --mutation: ${m.skipped.length} size-ratchet file(s) skipped${m.skipped.length ? ` (${m.skipped.map((f) => path.basename(f)).join(", ")})` : ""}; ` +
      "no guards-first stop, no guards seed, no source receipt: an audit verdict, never a floor");
  }
  // Guards seed (row 7): a local --changed floor tops up test:guards files the selection lacks; path-gated always tests
  // (ratchets, docs-integrity, …) only seed when the diff touches their scope (#13754 fix1).
  const seedRoster = changedMeta && local && !parsed.mutation
    ? guardsSeedRoster(guardRoster, changedPaths, changedMeta) : guardRoster;
  const topUp = changedMeta && local && !parsed.mutation ? guardsTopUp(files0, seedRoster, changedMeta) : [];
  if (topUp.length) {
    files0 = [...files0, ...topUp];
    console.log(`[tooling-fast] guards-seed: +${topUp.length} test:guards file(s) so a green run seeds the pre-commit cache`);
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
  if (local && !process.env[FLOOR_SLOT_ENV]) {
    const slots = floorSlotCount();
    const held = await acquireFloorSlot({ slots, out: (l) => console.log(l) });
    process.env[FLOOR_SLOT_ENV] = String(held.slot);
    process.on("exit", () => { try { releaseFloorSlot(held.file); } catch { /* best effort: a dead PID's slot is reclaimed */ } });
    console.log(`[tooling-fast] floor slot ${held.slot + 1}/${slots}${held.waitedMs >= 1000 ? ` after ${fmtDur(held.waitedMs)} queued` : ""}`);
  }
  if (!parsed.jobsExplicit) {
    const pick = await probeAutoJobs();
    parsed.jobs = pick.jobs;
    console.log(`[tooling-fast] jobs=${pick.jobs} (auto: ${pick.why}; pass --jobs=N to choose)`);
  }
  const { ok, failed: nFailed, killedBy } = await runToolingFast(files, {
    verification: !parsed.mutation,
    progress,
    workflowAnnotations: true,
    ...localFloorOptions(changedMeta, { local, mutation: parsed.mutation, topUp, guardRoster, seedRoster, files: parsed.files }),
    jobs: parsed.jobs,
    bail: parsed.bail,
    quiet: parsed.quiet,
    order: parsed.order,
    record: parsed.record,
    testTimeoutMs: parsed.testTimeoutMs,
    fileTimeoutMs: parsed.fileTimeoutMs,
  });
  console.log(killedBy ? killedLine(killedBy) : closingLine(ok, files.length, nFailed));
  process.exit(ok ? 0 : 1);
}
