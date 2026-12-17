#!/usr/bin/env node
// push.mjs — push the current branch to origin alone, with the network retries AGENTS.md names, and one verdict line.
// @doc Pushes the current branch alone (`git push -u origin <b>`), retries a network error 4× with backoff, ends `= push`.
// @section runner
// @skill steward
//
//   node tools/ci/push.mjs [--tail <n>] [--dry-run]
//
// Retro 2026-12-17 (A-R6, B-R2): `git push -u origin <b> 2>&1 | tail -N` meets the settings.json deny rule
// `git push -u origin <branch> <anything>` every time. This is the route for a push whose output you want trimmed:
// it runs the plain push itself (the pre-push hook still runs: never --no-verify, never --force, no extra refspec),
// keeps the last --tail lines (default 8) of its output, and ends with ONE line:
//   = push ok <branch> <sha7> (attempt k/5)
//   = push failed <branch> exit <code>: <first error line>          (a rejection or a hook: no retry)
//   = push failed <branch> network: <first error line> after 5 attempts
// A network error (DNS, reset, RPC failed, unexpected disconnect, 5xx, timeout) retries after 2, 4, 8, 16 s
// (AGENTS.md §Git Operations / the session's push guidance). The deploy branch, a detached HEAD and any branch
// outside claude/ cursor/ codex/ are refused before any push. It never watches CI: after `= push ok`, watch the PR
// (skill steward §Push). Exit: 0 pushed (or --dry-run), 1 refused / usage, 2 push failed, 3 network retries spent.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

export { DEPLOY_BRANCH };

export const BRANCH_PREFIXES = ["claude/", "cursor/", "codex/"];
export const BACKOFF_S = [2, 4, 8, 16];
const NETWORK = /could not resolve host|connection (reset|refused|timed out)|timed? ?out|rpc failed|unexpected disconnect|early eof|remote end hung up|the requested url returned error: 5\d\d|\b50[234]\b|gnutls|ssl_read|operation too slow|failed to connect/i;

/**
 * True when a failed push's output reads as a transient network error (retry), not a rejection or a hook. Pure.
 * Only git's own `fatal:` / `error:` lines are read: the output also carries the pre-push hook's, and a hook test
 * that prints "timed out" or "502" is a hook failure (no retry), not the network.
 */
export function isNetworkError(text) {
  return String(text || "").split("\n").some((l) => /^\s*(fatal|error):/i.test(l) && NETWORK.test(l));
}

/** Why `branch` must not be pushed by this tool, or null. Pure. */
export function branchRefusal(branch) {
  if (!branch || branch === "HEAD") return "detached HEAD: name a branch first (git switch -c <prefix>/<topic>)";
  if (branch === DEPLOY_BRANCH) return `${DEPLOY_BRANCH} is the deploy branch: it lands by PR through the gate ruleset`;
  if (!BRANCH_PREFIXES.some((p) => branch.startsWith(p) && branch.length > p.length))
    return `${branch} is not a session branch (${BRANCH_PREFIXES.join(" ")}); push it by hand if it is yours`;
  if (/[\s:+^~?*[\\]|\.\.|@\{/.test(branch)) return `${branch} is not a plain branch name`;
  return null;
}

/** argv → { tail, dryRun } or { error }. Pure. */
export function parseArgs(argv) {
  const out = { tail: 8, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--tail" || a.startsWith("--tail=")) {
      const v = a.includes("=") ? a.slice(7) : argv[++i];
      if (!/^\d+$/.test(v || "")) return { error: "--tail takes a whole number" };
      out.tail = Number(v);
    } else if (a === "--help" || a === "-h") return { help: true };
    else return { error: `unknown argument ${a} (push.mjs pushes the current branch only; no refspec, no force)` };
  }
  return out;
}

const lastLines = (text, n) => (n ? String(text || "").trimEnd().split("\n").filter(Boolean).slice(-n) : []);
const firstError = (text) =>
  (String(text || "").split("\n").find((l) => /error|fatal|rejected|denied|refused|BLOCKED/i.test(l)) || String(text || "").trim().split("\n")[0] || "").trim().slice(0, 200);

/**
 * Push with retries. `run(args)` → { status, output }; `sleep(s)` waits. Returns { code, lines } where lines are the
 * output tail then the verdict line. Injectable for tests; no I/O of its own.
 */
export async function pushWithRetry({ branch, tail = 8, run, sleep, sha = () => "" }) {
  const attempts = BACKOFF_S.length + 1;
  let last = { status: 1, output: "" };
  for (let k = 1; k <= attempts; k++) {
    last = run(["push", "-u", "origin", branch]);
    if (last.status === 0) return { code: 0, lines: [...lastLines(last.output, tail), `= push ok ${branch} ${sha()} (attempt ${k}/${attempts})`] };
    if (!isNetworkError(last.output))
      return { code: 2, lines: [...lastLines(last.output, tail), `= push failed ${branch} exit ${last.status}: ${firstError(last.output)}`] };
    if (k < attempts) await sleep(BACKOFF_S[k - 1]);
  }
  return { code: 3, lines: [...lastLines(last.output, tail), `= push failed ${branch} network: ${firstError(last.output)} after ${attempts} attempts`] };
}

function git(args) {
  // The pre-push hook's output rides along: a 64 MB buffer, so a long hook log is not cut off as ENOBUFS (exit 1).
  const r = spawnSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, output: `${r.stdout || ""}${r.stderr || ""}` };
}

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) { console.log("usage: node tools/ci/push.mjs [--tail <n>] [--dry-run]"); return 0; }
  if (opts.error) { console.error(`= push refused: ${opts.error}`); return 1; }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).output.trim();
  const why = branchRefusal(branch);
  if (why) { console.error(`= push refused: ${why}`); return 1; }
  const sha = () => git(["rev-parse", "--short=7", "HEAD"]).output.trim();
  if (opts.dryRun) { console.log(`= push dry-run ${branch} ${sha()}: would run git push -u origin ${branch}`); return 0; }
  const { code, lines } = await pushWithRetry({
    branch, tail: opts.tail, run: git, sha,
    sleep: (s) => new Promise((r) => setTimeout(r, s * 1000)),
  });
  for (const l of lines) console.log(l);
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
