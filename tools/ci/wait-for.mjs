#!/usr/bin/env node
// @doc The generic background waiter: block until the 1-min load drops, a file is non-empty, or a pid is gone (exit 0 / 124).
//
// Replaces hand-rolled `until pgrep …; sleep` / `timeout N bash -c 'until awk … /proc/loadavg'` loops, which
// were killed with their worker and whose exit codes were misread (issue #2386). Run it as ONE background
// task (AGENTS.md rule 4); a foreground wait up to 9 minutes is fine, longer is `--background`. Conditions combine with AND;
// `--any` makes them OR and names the one(s) met, so N floor logs are ONE waiter (#12857 m2). Polling is in-process.
//
// --timeout is in MINUTES and defaults to DEFAULT_TIMEOUT_MIN (9 = 540 s, under the 590 s foreground cap), so a
// bare call is never refused; a longer wait is a run_in_background task and says --background:
//
//   node tools/ci/wait-for.mjs --load-below 2.8 --timeout 40 --background
//   node tools/ci/wait-for.mjs --file-nonempty artifacts/logs/x.log --timeout 9
//   node tools/ci/wait-for.mjs --pid-gone 12345 --timeout 30 --background
//   node tools/ci/wait-for.mjs --log-matches artifacts/logs/x.log '^= (run|bg exit)' --timeout 45 --background
//   node tools/ci/wait-for.mjs --merged <sha> --timeout 240 --background   # the sanctioned merge watch (steward §7)
//   node tools/ci/wait-for.mjs --any --log-matches a.log '^= ' --log-matches b.log '^= ' --background --timeout 45
//
// On a hold, a --log-matches file that is a tooling-fast floor log prints its verdict lines after `= wait held`
// (the FAIL lines, `failing files:` and the closing `= tooling-fast …`), so no separate `tooling-fast --last` call;
// --print-tail <n> prints the last n lines of any --log-matches file instead (#9587).
//
// Exit 0 every condition held (with --any: one did) · 124 timeout (nothing is killed) · 2 usage error (an unknown flag, or a foreground --timeout over the cap).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gitRun } from "../lib/git-run.mjs";
import { pidAlive } from "../lib/deploy-status.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

/** Repo root — `--merged` must not inherit a foreign `process.cwd()` (from /tmp it
 *  falsely answered "not yet on deploy" because git had no repository). */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The deploy branch a `--merged` wait reads (fetched each poll). */
export { DEPLOY_BRANCH };
export const MERGED_POLL_MIN_SEC = 30;

/** Bash kills a foreground command at 600 s; a waiter that outlives that is killed with a confusing exit. */
export const FOREGROUND_CAP_SEC = 590;
/** The --timeout default, in minutes: foreground-safe (9 min = 540 s ≤ the cap). It was 30, so a bare call
 *  — and every header example without --background — was refused with exit 2 (W25 row 13). */
export const DEFAULT_TIMEOUT_MIN = 9;

export const FLAGS = ["--load-below", "--file-nonempty", "--log-matches", "--pid-gone", "--merged", "--timeout", "--poll", "--background", "--print-tail", "--any", "--help"];
export const USAGE = `usage: node tools/ci/wait-for.mjs <condition>... [--timeout <min, default ${DEFAULT_TIMEOUT_MIN}>] [--poll <sec>] [--background]
  --load-below <n>        1-min loadavg < n
  --file-nonempty <path>  file exists with size > 0
  --log-matches <path> <re>  a line of <path> matches the regex (the verdict line; never pgrep -f, which matches its own shell)
  --pid-gone <pid>        process <pid> no longer exists
  --merged <sha>          <sha> is an ancestor of origin/${DEPLOY_BRANCH} (fetched each poll, ≥ 30 s apart):
                          the one sanctioned merge watch — never a hand-rolled 'while … sleep' loop (AGENTS.md rules 4, 13)
  --print-tail <n>        on a hold, print the last n lines of each --log-matches file (a tooling-fast log
                          prints its verdict lines without it)
  --any                   return when ANY condition holds (default: ALL); "= wait held (any)" names each one met.
                          Repeat --log-matches to watch N floor logs with ONE waiter, never a cat/date poll loop
  --background            this waiter IS the run_in_background task: no cap on --timeout
  a foreground --timeout over ${FOREGROUND_CAP_SEC} s exits 2 (Bash's own limit is 600 s); longer ones belong in run_in_background with --background.
  conditions combine with AND unless --any; exit 0 held / 124 timeout / 2 usage. Run it as one background task.`;

const shQuote = (v) => /^[\w./=:@%+,-]+$/.test(String(v)) ? String(v) : `'${String(v).replace(/'/g, `'\\''`)}'`;

/** A foreground --timeout over the cap is REFUSED, never silently shortened (the clamp let a caller wait ~8 times
 *  as long as it asked for, believing one wait held). `background` lifts the cap. The refusal names the unit
 *  (callers sent `--timeout 300` meaning seconds, #9587) and, given the argv, the exact `--background` resend. Pure. */
export function capForeground(timeoutMin, background, argv = null) {
  if (background || timeoutMin * 60 <= FOREGROUND_CAP_SEC) return { timeoutMin, note: "" };
  const resend = `node tools/ci/wait-for.mjs --background ${(argv || [`--timeout`, String(timeoutMin), "<condition>..."]).map((a) => a === "<condition>..." ? a : shQuote(a)).join(" ")}`;
  return {
    timeoutMin,
    error: `wait-for: --timeout is in minutes; the foreground cap is ${Math.floor(FOREGROUND_CAP_SEC / 60)} ` +
      `(--timeout ${timeoutMin} = ${Math.round(timeoutMin * 60)} s > ${FOREGROUND_CAP_SEC} s) — refused, nothing waited.\n` +
      `resend as a Bash run_in_background task:\n  ${resend}`,
  };
}

/** The verdict-bearing lines of a tooling-fast floor log (null when `text` is not one): each FAIL line, the
 *  `failing files:` line, a gen:check failure, the closing `= tooling-fast passed|failed (…)` and a `= bg exit N`. Pure. */
export function floorVerdictLines(text) {
  const all = String(text ?? "").split("\n");
  if (!all.some((l) => /^(\[tooling-fast\] |= tooling-fast )/.test(l))) return null;
  return all.filter((l) => /^\[tooling-fast\] (FAIL |failing files:|gen:check FAILED)/.test(l) || /^(= tooling-fast |= bg exit )/.test(l));
}

/** What a hold prints after `= wait held`, per --log-matches file: its last `printTail` lines when asked, else a
 *  floor log's verdict lines, else nothing. Pure over `read`. */
export function heldReport(conds, { printTail = 0, read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } } } = {}) {
  const out = [];
  for (const c of conds.filter((x) => x.kind === "log")) {
    const text = read(c.path);
    const lines = printTail > 0 ? text.replace(/\n$/, "").split("\n").slice(-printTail) : floorVerdictLines(text);
    if (lines?.length) out.push(`-- ${c.path}${printTail > 0 ? ` (last ${printTail} lines)` : " (floor verdict)"}`, ...lines);
  }
  return out;
}

/** The ONE waiter line a launcher prints (tooling-fast --bg, test-bg --spec): arm it instead of hand-rolling
 *  pgrep / tail / sleep loops (#8052 R1). `log` is repo-relative or absolute.
 *  Claude arms the `--background` form as a run_in_background task. A Cursor worker (`CURSOR_AGENT` set) or a Codex
 *  worker (`CODEX_THREAD_ID` set) gets the 9-minute foreground form: neither host has Claude's background-task
 *  wake (Cursor's shell guard denies `--background`; #12798 L1). Exit 124 means run that command once more, then report. */
export function waiterCommand(log, re, { timeoutMin = 45 } = {}) {
  const rel = path.isAbsolute(log) ? path.relative(ROOT, log) || log : log;
  const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const logArg = /^[\w./-]+$/.test(rel) ? rel : q(rel);
  const quotedRe = q(re);
  if (process.env.CURSOR_AGENT || process.env.CODEX_THREAD_ID) {
    return `node tools/ci/wait-for.mjs --log-matches ${logArg} ${quotedRe} --timeout 9 # exit 124: run once more, then report`;
  }
  return `node tools/ci/wait-for.mjs --background --timeout ${timeoutMin} --log-matches ${logArg} ${quotedRe}`;
}

export class UsageError extends Error {}

export function parseArgs(argv) {
  const conds = [];
  let timeoutMin = DEFAULT_TIMEOUT_MIN, pollSec = 3, background = false, printTail = 0, any = false;
  const num = (name, v, { positive = true } = {}) => {
    const n = Number(v);
    if (v === undefined || v.startsWith?.("-") || !Number.isFinite(n) || (positive && n <= 0)) throw new UsageError(`${name} needs a positive number, got ${JSON.stringify(v)}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    let [name, ...rest] = argv[i].split("=");
    let val = rest.length ? rest.join("=") : undefined;
    if (!name.startsWith("--")) throw new UsageError(`unexpected argument ${argv[i]}`);
    if (!FLAGS.includes(name)) throw new UsageError(`unknown flag ${name}\n  accepts: ${FLAGS.join(" ")}`);
    if (name === "--help") return { help: true };
    if (name === "--background") { background = true; continue; }
    if (name === "--any") { any = true; continue; }
    if (val === undefined) val = argv[++i];
    if (name === "--timeout") timeoutMin = num(name, val);
    else if (name === "--poll") pollSec = num(name, val);
    else if (name === "--print-tail") {
      printTail = num(name, val);
      if (!Number.isInteger(printTail)) throw new UsageError(`${name} needs a positive whole number of lines, got ${JSON.stringify(val)}`);
    }
    else if (name === "--load-below") conds.push({ kind: "load", max: num(name, val) });
    else if (name === "--pid-gone") {
      const pid = num(name, val);
      if (!Number.isInteger(pid) || pid > 2147483647) throw new UsageError(`${name} needs a positive 32-bit integer PID, got ${JSON.stringify(val)}`);
      conds.push({ kind: "pid", pid });
    }
    else if (name === "--merged") {
      if (!val || !/^[0-9a-f]{7,40}$/i.test(val)) throw new UsageError(`${name} needs a commit sha (7-40 hex), got ${JSON.stringify(val)}`);
      conds.push({ kind: "merged", sha: val.toLowerCase() });
    }
    else if (name === "--log-matches") {
      const re = argv[++i];
      if (!val || val.startsWith("-") || re === undefined) throw new UsageError(`${name} needs a path and a regex`);
      let rx;
      try { rx = new RegExp(re, "m"); } catch (e) { throw new UsageError(`${name} regex ${JSON.stringify(re)}: ${e.message}`); }
      conds.push({ kind: "log", path: val, re: rx });
    }
    else {
      if (!val || val.startsWith("-")) throw new UsageError(`${name} needs a path`);
      conds.push({ kind: "file", path: val });
    }
  }
  if (!conds.length) throw new UsageError("give at least one condition");
  // A --merged poll fetches from GitHub: never faster than every 30 s.
  if (conds.some((c) => c.kind === "merged") && pollSec < MERGED_POLL_MIN_SEC) pollSec = MERGED_POLL_MIN_SEC;
  if (printTail && !conds.some((c) => c.kind === "log")) throw new UsageError("--print-tail needs a --log-matches condition");
  return { conds, timeoutMin, pollSec, background, printTail, any };
}

/** Is `sha` on the deploy tip? Fetches first so a stale clone never answers "no" forever. */
export function mergedOnDeploy(sha, { cwd = ROOT, run } = {}) {   // run: a spawnSync stand-in (tests); git-run defaults it
  gitRun(["fetch", "-q", "origin", DEPLOY_BRANCH], { cwd, run });
  return gitRun(["merge-base", "--is-ancestor", sha, `origin/${DEPLOY_BRANCH}`], { cwd, run }).code === 0;
}

/** Resolve relative `--file-nonempty` / `--log-matches` paths against the repo root
 *  so a waiter started from another cwd still sees `artifacts/logs/…`. Absolute paths stay. */
export function resolveCondPaths(conds, root = ROOT) {
  return conds.map((c) => {
    if ((c.kind === "file" || c.kind === "log") && c.path && !path.isAbsolute(c.path)) {
      return { ...c, path: path.resolve(root, c.path), arg: c.arg ?? c.path };
    }
    return c;
  });
}

export const load1 = () => {
  try { return Number(fs.readFileSync("/proc/loadavg", "utf8").split(" ")[0]); } catch { return os.loadavg()[0]; }
};

/** How a condition is named in a hold or a timeout: the path as the caller typed it. Pure. */
const condName = (c) => c.kind === "load" ? `load < ${c.max}` : c.kind === "pid" ? `pid ${c.pid} gone` :
  c.kind === "merged" ? `${c.sha.slice(0, 9)} merged` : c.kind === "log" ? `${c.arg ?? c.path} matches ${c.re.source}` : `${c.arg ?? c.path} non-empty`;

/** One evaluation: `{ ok, pending[], met[] }` — pending names what still blocks, met the conditions that hold.
 *  `any` (--any): ok once one condition holds; default ALL. */
export function check(conds, deps = {}, { any = false } = {}) {
  const { load = load1, alive = pidAlive, merged = mergedOnDeploy, read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } }, size = (p) => { try { return fs.statSync(p).size; } catch { return 0; } } } = deps;
  const pending = [], met = [];
  for (const c of conds) {
    let miss = null;
    if (c.kind === "load") { const l = load(); if (!(l < c.max)) miss = `load ${l.toFixed(2)} >= ${c.max}`; }
    else if (c.kind === "pid") { if (alive(c.pid)) miss = `pid ${c.pid} alive`; }
    else if (c.kind === "merged") { if (!merged(c.sha)) miss = `${c.sha.slice(0, 9)} not yet on origin/${DEPLOY_BRANCH}`; }
    else if (c.kind === "log") { if (!c.re.test(read(c.path))) miss = `${c.arg ?? c.path} has no line matching ${c.re.source}`; }
    else if (!(size(c.path) > 0)) miss = `${c.arg ?? c.path} empty or missing`;
    if (miss) pending.push(miss); else met.push(c);
  }
  return { ok: any ? met.length > 0 : !pending.length, pending, met };
}

export async function waitFor(conds, { timeoutMin, pollSec = 3, any = false, deps, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const deadline = now() + timeoutMin * 60_000;
  for (;;) {
    const r = check(conds, deps, { any });
    if (r.ok && any) return { code: 0, met: r.met, text: `= wait held (any) — met: ${r.met.map(condName).join("; ")}` };
    if (r.ok) return { code: 0, text: conds.some((c) => c.kind === "merged") ? `= wait held — merged: ${conds.filter((c) => c.kind === "merged").map((c) => c.sha.slice(0, 9)).join(" ")} on origin/${DEPLOY_BRANCH}` : "= wait held" };
    if (now() >= deadline) return { code: 124, text: `= wait timeout after ${timeoutMin} min — still: ${r.pending.join("; ")}` };
    // A long poll must not extend the user's deadline. Node also turns timer
    // delays above 2^31-1 into 1 ms, which would otherwise busy-poll.
    await sleep(Math.min(pollSec * 1000, Math.max(0, deadline - now()), 2147483647));
  }
}

async function main() {
  let a;
  try { a = parseArgs(process.argv.slice(2)); }
  catch (e) { if (!(e instanceof UsageError)) throw e; console.error(`wait-for: ${e.message}\n${USAGE}`); return 2; }
  if (a.help) { console.log(USAGE); return 0; }
  const argv = process.argv.slice(2);
  const cap = capForeground(a.timeoutMin, a.background || process.env.APEX_WAIT_BACKGROUND === "1", argv);
  if (cap.error) { console.error(cap.error); return 2; }
  const conds = resolveCondPaths(a.conds);
  const r = await waitFor(conds, a);
  console.log(r.text);
  // --any reports only the logs that matched: the others have no verdict yet.
  if (r.code === 0) for (const l of heldReport(a.any ? r.met : conds, { printTail: a.printTail })) console.log(l);
  return r.code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(await main());
