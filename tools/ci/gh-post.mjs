#!/usr/bin/env node
// gh-post.mjs — post one issue/PR comment in ONE call, the standard footer appended once (#8053 R2).
// @doc Posts an issue/PR comment from a file or stdin with the Claude Code footer once; prints its URL.
// @section runner
// @skill steward
//
//   node tools/ci/gh-post.mjs --pr <n> --body-file <file> [--dry-run]
//   printf '%s\n' 'claims #123 — cloud:session_…' | node tools/ci/gh-post.mjs --issue 123
//
// Replaces the two-call post (a body-file Write, then `gh api … -F body=@file`). It writes through github-api.mjs,
// which bash-guard.py never sees, so it refuses what the guard refuses (lib/write-guard.mjs): a body starting
// `decision:`. An empty body is refused. Exit: 0 posted (or --dry-run printed), 1 refused / usage, 3 API error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { bodyRefusal, parseArgs, withFooter } from "./lib/write-guard.mjs";

const USAGE = `usage: node tools/ci/gh-post.mjs (--issue <n> | --pr <n>) [--body-file <file>] [--dry-run]
  Posts one comment (body from --body-file, else stdin), appends the standard footer once, prints the comment URL.`;

const readStdin = () => { try { return fs.readFileSync(0, "utf8"); } catch { return ""; } };

export function main(argv, { post = (n, body) => api(`issues/${n}/comments`, { method: "POST", body: { body } }),
  stdin = readStdin, readFile = (f) => fs.readFileSync(f, "utf8"), log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const a = parseArgs(argv, { values: ["--issue", "--pr", "--body-file"], bools: ["--dry-run"] });
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  const n = a.values["--issue"] ?? a.values["--pr"];
  if (("--issue" in a.values) === ("--pr" in a.values) || !/^\d{1,7}$/.test(n || "")) { log(USAGE); return 1; }
  let raw;
  try { raw = a.values["--body-file"] !== undefined ? readFile(a.values["--body-file"]) : stdin(); }
  catch (e) { log(`gh-post: cannot read ${a.values["--body-file"]}: ${e.message}`); return 1; }
  if (!String(raw || "").trim()) { log("gh-post refused: empty body (pass --body-file or pipe it on stdin)"); return 1; }
  const why = bodyRefusal(raw);
  if (why) { log(`gh-post ${why}`); return 1; }
  const body = withFooter(raw);
  if (a.flags.has("--dry-run")) { log(`gh-post --dry-run: would post on #${n}:\n${body}`); return 0; }
  const r = post(Number(n), body);
  if (r.error) { log(`gh-post: posting on #${n} failed: ${r.error}`); return 3; }
  log(r.json?.html_url || `posted on #${n}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
