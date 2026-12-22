#!/usr/bin/env node
// @doc Run isolated Node benchmarks before the ordinary pool, forwarding npm arguments to every phase.
// @section runner
// Forwarded options use --flag or --flag=value (including values with spaces).
// Extra test paths, separate option values and a second -- are refused before
// spawning, so a forwarded file cannot repeat or bypass benchmark isolation.
//
// A CLEAN EXIT IS CHECKED PER FILE (audit W6, 2026-11-10): `node --test` exits
// 0 when a file calls process.exit(0) before or between its tests, so every
// phase also runs file-verdict-reporter.mjs and a file that reported no test,
// lost enqueued tests, or skipped everything fails the phase (fileVerdicts;
// tooling-fast's emptyRunReason is the one-file-per-child twin). A caller that
// forwards its own --test-reporter keeps the bare exit code.
//
// QUIET FOR AGENTS (#14088 R8): off a terminal and off CI the stream is `dot` (each failed test with its error), not
// one TAP block per test. The full TAP goes to a file beside the summary: a green phase deletes it, a red or killed
// one keeps it and checkPhase prints its path, a FAIL line per red file, a crashed file's own output (dot drops a
// load-time throw) and one count line
// (never in TAP's `# pass N` form: tooling-fast would read it as the footer of a test that calls runGroup in-process).
// CI keeps TAP: tip-alarm, ci-watch and merge-gate read test names from it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadGroups, nodeFlags } from "../gen/gen-test-groups.mjs";
import { ALL_SKIP_OK } from "./tooling-fast.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPORTER = pathToFileURL(path.join(ROOT, "tools/ci/file-verdict-reporter.mjs")).href;

/** The human stream's reporter: spec on a terminal, TAP on CI, dot for an agent's captured run. Pure over its arguments. */
export function streamReporter({ isTTY = !!process.stdout.isTTY, env = process.env } = {}) {
  if (isTTY) return "spec";
  return env.CI || env.GITHUB_ACTIONS ? "tap" : "dot";
}

/** Add the per-file verdict reporter to one phase's `node --test` argv (the human stream stays on stdout).
 *  Null when the caller forwarded its own reporter: destinations pair with reporters by position. */
export function withFileVerdict(args, dest, reporter = streamReporter()) {
  if (args[0] !== "--test" || args.some((a) => a.startsWith("--test-reporter"))) return null;
  return ["--test", `--test-reporter=${reporter}`, "--test-reporter-destination=stdout",
    ...(reporter === "dot" ? ["--test-reporter=tap", `--test-reporter-destination=${tapPath(dest)}`] : []),
    `--test-reporter=${REPORTER}`, `--test-reporter-destination=${dest}`, ...args.slice(1)];
}

/** The reason each file's clean exit verified nothing, from file-verdict-reporter's summary; [] when all is well.
 *  @returns {{file: string, reason: string}[]} */
export function fileVerdicts(summary, files, { root = ROOT, allSkipOk = ALL_SKIP_OK } = {}) {
  const out = [];
  for (const file of files) {
    const c = summary && summary[path.resolve(root, file)];
    let reason = null;
    if (!c) reason = "no test events at all (the file never reached the runner)";
    else if (c.done === 0 && c.fileMarker) reason = "registered no tests, or exited before reporting any (process.exit(0)?)";
    else if (c.done < c.enqueued) reason = `only ${c.done} of ${c.enqueued} enqueued tests reported (process.exit(0) mid-run?)`;
    else if (c.pass === 0 && c.fail === 0 && !Object.hasOwn(allSkipOk, file)) {
      reason = `no test passed (${c.skipped} skipped, ${c.todo} todo) — a file that skips everything verifies nothing; `
        + "list it in tooling-fast.mjs ALL_SKIP_OK with the reason if the skip is legitimately conditional";
    }
    if (reason) out.push({ file, reason });
  }
  return out;
}

/** A scratch path for one phase's summary (artifacts/, never /tmp). */
export function verdictPath(root = ROOT) {
  const dir = path.join(root, "artifacts/run");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `file-verdict-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
}

/** The full TAP a dot phase writes beside its summary. Pure. */
export const tapPath = (dest) => dest.replace(/\.json$/, "") + ".tap";

/** What a file that failed outside any test printed: the `# ` lines TAP puts just before that file's own entry, at most
 *  `max`. [] when the entry is not found. Pure. */
export function crashOutput(tap, file, max = 40) {
  const lines = String(tap || "").split(/\r?\n/), base = path.basename(file);
  const at = lines.findIndex((l) => l.startsWith("# Subtest: ") && l.endsWith(base));
  let from = at;
  while (from > 0 && lines[from - 1].startsWith("# ") && !lines[from - 1].startsWith("# Subtest: ")) from--;
  return at < 0 ? [] : lines.slice(from, at).slice(-max).map((l) => `  | ${l.slice(2)}`);
}

/** The lines a dot stream leaves out: one FAIL per file with a red test, then the phase's counts. Pure. */
export function quietLines(summary, { root = ROOT, tap = "" } = {}) {
  const rows = Object.entries(summary || {}), total = { pass: 0, fail: 0, skipped: 0, todo: 0 }, out = [];
  for (const [file, c] of rows) {
    const fail = c.fail + (c.fileMarker === "fail" && !c.fail ? 1 : 0);
    if (fail) out.push(`FAIL ${path.relative(root, file)}: ${fail} failed, ${c.pass} passed`, ...(c.fileMarker === "fail" ? crashOutput(tap, file) : []));
    total.pass += c.pass; total.fail += fail; total.skipped += c.skipped; total.todo += c.todo;
  }
  return [...out, `= node phase: ${rows.length} files, ${total.pass} passed, ${total.fail} failed, ${total.skipped} skipped, ${total.todo} todo`];
}

/** After a phase ended: read and delete its summary; print the quiet lines of a dot stream and one FAIL line per empty
 *  file. True = verified. A red phase passes `files` = [] (its exit code is the verdict already). */
export function checkPhase(files, dest, { root = ROOT, log = console.error, reporter = streamReporter(), say = console.log } = {}) {
  let summary = null;
  try { summary = JSON.parse(fs.readFileSync(dest, "utf8")); } catch (_) { /* missing: every file fails below */ }
  try { fs.rmSync(dest, { force: true }); } catch (_) { /* best effort */ }
  const tapFile = tapPath(dest);
  let tap = null;
  if (reporter === "dot") try { tap = fs.readFileSync(tapFile, "utf8"); } catch (_) { /* a forwarded reporter wrote none */ }
  if (summary && reporter === "dot") for (const l of quietLines(summary, { root, tap })) say(l);
  const bad = fileVerdicts(summary, files, { root });
  if (tap !== null) {
    if (bad.length || !files.length) say(`full TAP: ${path.relative(root, tapFile)}`);
    else fs.rmSync(tapFile, { force: true });
  }
  for (const b of bad) log(`FAIL ${b.file}: exit 0 but ${b.reason}`);
  return bad.length === 0;
}

/** The test files of one phase's argv (everything after the flags). */
export function phaseFiles(args) { return args.filter((a, i) => i > 0 && !a.startsWith("--")); }

/** tests/groups.json `poolHeadFiles`, read when a caller passes none (run-group.mjs passes only isolatedFiles). */
function rosterPoolHead() {
  try { return loadGroups().poolHeadFiles || []; } catch (_) { return []; }
}

/** One group's `node --test` argvs, in order: each ISOLATED file alone, then the pool.
 *  POOL HEAD (#13901 m2): a long single-file race listed in `poolHeadFiles` leads the pool's file list instead
 *  of taking a serial phase of its own. `node --test` starts files in argv order, so it holds ONE slot from
 *  t=0 while the rest of the pool shares the others (the pool at concurrency − 1 beside it), and its slot
 *  rejoins the pool when it ends: no phase where one file runs with the other cores idle. */
export function nodeGroupPhases(def, isolatedFiles = [], extraArgs = [], poolHeadFiles = rosterPoolHead()) {
  if (!def || def.kind !== "node" || !def.files?.length) throw new Error("expected a nonempty Node test group");
  if (extraArgs.some(arg => !arg.startsWith("--") || arg === "--")) {
    throw new Error("extra test paths and separate option values unsupported; use --option=value");
  }
  const isolated = new Set(isolatedFiles), head = new Set(poolHeadFiles);
  const phases = def.files.filter(file => isolated.has(file)).map(file => [file]);
  const rest = def.files.filter(file => !isolated.has(file));
  const ordinary = [...rest.filter(file => head.has(file)), ...rest.filter(file => !head.has(file))];
  if (ordinary.length) phases.push(ordinary);
  return phases.map(files => ["--test", ...nodeFlags(def), ...extraArgs, ...files]);
}

export async function runNodeGroup(name, extraArgs = [], { doc = loadGroups(), stdio = "inherit" } = {}) {
  const phases = nodeGroupPhases(doc.groups[name], doc.isolatedFiles, extraArgs);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  let child = null, interrupted = null;
  const forward = signal => {
    interrupted = signal;
    if (!child) return;
    try {
      if (process.platform !== "win32") process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (_) { /* the phase has already exited */ }
  };
  const onInt = () => forward("SIGINT"), onTerm = () => forward("SIGTERM");
  process.on("SIGINT", onInt); process.on("SIGTERM", onTerm);
  try {
    for (const phase of phases) {
      if (interrupted) return { code: null, signal: interrupted };
      const dest = verdictPath();
      const args = withFileVerdict(phase, dest) || phase;
      const result = await new Promise(resolve => {
        child = spawn(process.execPath, args, { env, stdio, detached: process.platform !== "win32" });
        child.on("error", error => { console.error(error.message); });
        child.on("close", (code, signal) => { child = null; resolve({ code, signal }); });
      });
      if (interrupted) { checkPhase([], dest); return { code: null, signal: interrupted }; }
      if (result.signal || result.code !== 0) { checkPhase([], dest); return result; }
      if (args !== phase && !checkPhase(phaseFiles(phase), dest)) return { code: 1, signal: null };
    }
    return { code: 0, signal: null };
  } finally {
    process.off("SIGINT", onInt); process.off("SIGTERM", onTerm);
  }
}

export const USAGE = `usage: node tools/ci/run-node-group.mjs <group> <file>... -- [node --test args]
Runs one generated Node test group (isolated benchmarks first, then the pool). The group and its files must match the
generated roster (npm run gen).`;

async function main() {
  exitIfHelp(process.argv.slice(2), USAGE);
  const [name, ...args] = process.argv.slice(2), boundary = args.indexOf("--");
  const doc = loadGroups(), files = doc.groups[name]?.files;
  if (boundary < 0 || !files || JSON.stringify(args.slice(0, boundary)) !== JSON.stringify(files)) {
    throw new Error("generated Node group roster is stale or missing; run npm run gen");
  }
  const result = await runNodeGroup(name, args.slice(boundary + 1), { doc });
  if (result.signal) process.kill(process.pid, result.signal);
  else process.exitCode = result.code ?? 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
