#!/usr/bin/env node
// push.mjs — push the current branch to origin alone, with the network retries AGENTS.md names, and one verdict line.
// @doc Pushes the current branch alone (`git push -u origin <b>`), retries a network error 4× with backoff, ends `= push`.
// @section runner
// @skill steward
//
//   node tools/ci/push.mjs [--tail <n>] [--dry-run] [--open [--issue <n>] [--title "…"] [--goal "…"] [--plan "a;b"]]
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
// outside claude/ cursor/ codex/ are refused before any push. So is a car of an open merge train (#16660 m2: a push to
// #16240 closed train #16284 after 34 minutes), by sync-pr's own trainCheck with its message and exit code; an
// unreadable open-pulls list refuses too. There is no override here. It never watches CI: after `= push ok`, watch the PR
// (skill steward §Push). Exit: 0 pushed (or --dry-run), 1 refused / usage, 2 push failed, 3 network retries spent,
// 4 pushed but the --open PR step failed, 7 the branch is aboard an open train (3 also: the train list is unreadable).
//
// --open (#13989 m1, #13151 B1-R6: `git push` then `open-pr | tail` was retyped in 51/51 sessions; --issue <n> implies
// it): after `= push ok`, the branch's draft PR in the same call. No open PR → open-pr.mjs with the forwarded
// --issue/--title/--goal/--plan (it claims and labels; --title is needed to open one); an open PR → gh-body.mjs
// --pr <n> --lease 4h --head (lease renewed, head: = the pushed sha). The push tail is dropped and it prints 3 lines:
//   = push ok <branch> <sha7> (attempt k/5)
//   = pr #<n> opened|refreshed <url>          (or `= pr failed: <why>` with the step's output tail above it)
//   next: subscribe_pr_activity #<n> and one send_later backstop (steward §Push); gh-body --pr <n> --set "next: …"
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { api, REPO } from "./github-api.mjs";
import { branchPrPath } from "./lib/gh-rows.mjs";

export { DEPLOY_BRANCH };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

/** The values --open forwards to open-pr.mjs. */
export const OPEN_VALUES = ["--issue", "--title", "--goal", "--plan"];

/** argv → { tail, dryRun, open, fwd } or { error }. Pure. */
export function parseArgs(argv) {
  const out = { tail: 8, dryRun: false, open: false, fwd: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--open") out.open = true;
    else if (OPEN_VALUES.some((k) => a === k || a.startsWith(`${k}=`))) {
      const k = OPEN_VALUES.find((x) => a === x || a.startsWith(`${x}=`));
      const v = a.includes("=") ? a.slice(k.length + 1) : argv[++i];
      if (v === undefined || v.startsWith("--")) return { error: `${k} takes a value` };
      if (k === "--issue" && !/^\d{1,7}$/.test(v)) return { error: "--issue takes an issue number" };
      out.fwd[k] = v;
      if (k === "--issue") out.open = true;
    }
    else if (a === "--tail" || a.startsWith("--tail=")) {
      const v = a.includes("=") ? a.slice(7) : argv[++i];
      if (!/^\d+$/.test(v || "")) return { error: "--tail takes a whole number" };
      out.tail = Number(v);
    } else if (a === "--help" || a === "-h") return { help: true };
    else return { error: `unknown argument ${a} (push.mjs pushes the current branch only; no refspec, no force)` };
  }
  if (!out.open && Object.keys(out.fwd).length) return { error: `${Object.keys(out.fwd).join(" ")} needs --open (or --issue <n>)` };
  return out;
}

const urlOf = (text) => (/https:\/\/github\.com\/\S+\/pull\/\d+/.exec(String(text || "")) || [""])[0];

/**
 * The --open step after a pushed branch: open the draft PR (open-pr.mjs) or refresh an open one (gh-body.mjs
 * --lease 4h --head). `call(path)` → { json, error } (the PR lookup); `node(script, args)` → { status, output }.
 * Returns { code, lines }: the tail of a failed step's output, then the `= pr` line and the `next:` line. No I/O of its own.
 */
export function openStep({ branch, fwd = {}, call, node, owner = "brycejmurrin" }) {
  const found = call(branchPrPath(branch, { owner, perPage: 10, order: "state", encodeHead: "pair" }));
  if (found.error) return { code: 4, lines: [`= pr failed: listing open PRs for ${branch}: ${found.error}`] };
  const pr = (found.json || [])[0];
  let n, url, verb, r;
  if (pr) {
    ({ number: n, html_url: url } = pr);
    verb = "refreshed (lease 4h, head: pushed sha)";
    r = node("tools/ci/gh-body.mjs", ["--pr", String(n), "--lease", "4h", "--head"]);
  } else {
    if (!String(fwd["--title"] || "").trim()) return { code: 4, lines: [`= pr failed: no open PR for ${branch}; add --title "…" (and --issue <n>, --goal, --plan) to open it`] };
    const args = fwd["--issue"] ? [] : ["--no-issue"];
    for (const k of OPEN_VALUES) if (fwd[k] !== undefined) args.push(k, fwd[k]);
    r = node("tools/ci/open-pr.mjs", args);
    url = urlOf(r.output);
    n = (/\/pull\/(\d+)/.exec(url) || [])[1];
    verb = /already open/.test(r.output) ? "found (already open)" : "opened";
  }
  if (r.status !== 0 || !n) return { code: 4, lines: [...lastLines(r.output, 6), `= pr failed: ${pr ? "gh-body" : "open-pr"} exit ${r.status}${n ? ` on #${n}` : ""}`] };
  return { code: 0, lines: [`= pr #${n} ${verb} ${url}`, `next: subscribe_pr_activity #${n} and one send_later backstop (steward §Push); node tools/ci/gh-body.mjs --pr ${n} --set "next: …"`] };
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

/** sync-pr's trainCheck → { code, line } | null. Loaded only for a real push: its import graph is the merge gate's. A
 *  check that cannot run (no node_modules, a throwing read) refuses like an unreadable list. */
async function aboardRefusal(branch, request) {
  try { return (await import("./sync-pr.mjs")).trainCheck(branch, { request }); }
  catch (e) { return { code: 3, line: `REFUSED: the open-train check could not run: ${String(e?.message || e).split("\n")[0]} (exit 3)` }; }
}

/** `run` (git) and `request` (the open-pulls read) are injectable for tests. */
export async function main(argv, { run = git, request = null } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) { console.log('usage: node tools/ci/push.mjs [--tail <n>] [--dry-run] [--open [--issue <n>] [--title "…"] [--goal "…"] [--plan "a;b"]]'); return 0; }
  if (opts.error) { console.error(`= push refused: ${opts.error}`); return 1; }
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]).output.trim();
  const why = branchRefusal(branch);
  if (why) { console.error(`= push refused: ${why}`); return 1; }
  const sha = () => run(["rev-parse", "--short=7", "HEAD"]).output.trim();
  if (opts.dryRun) { console.log(`= push dry-run ${branch} ${sha()}: would run git push -u origin ${branch}${opts.open ? ", then open or refresh its draft PR" : ""}`); return 0; }
  const aboard = await aboardRefusal(branch, request);
  if (aboard) {
    console.error(aboard.line);
    console.error(`= push refused: ${branch} was not pushed (push.mjs takes no --override-train)`);
    return aboard.code;
  }
  const { code, lines } = await pushWithRetry({
    branch, tail: opts.open ? 0 : opts.tail, run, sha,
    sleep: (s) => new Promise((r) => setTimeout(r, s * 1000)),
  });
  for (const l of lines) console.log(l);
  if (code !== 0 || !opts.open) return code;
  const step = openStep({ branch, fwd: opts.fwd, call: api, owner: REPO.split("/")[0], node: (script, args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
    return { status: r.status ?? 1, output: `${r.stdout || ""}${r.stderr || ""}` };
  } });
  for (const l of step.lines) console.log(l);
  return step.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
