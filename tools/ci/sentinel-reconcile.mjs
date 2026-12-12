#!/usr/bin/env node
// sentinel-reconcile.mjs — the PR sentinel's one reconcile route: one line per watched PR, GET-only.
// @doc PR sentinel reconcile: one line per PR (head, state, labels, CI verdict, merged_at) from one pull GET + ci-watch.
// @skill pr-sentinel
//
//   node tools/ci/sentinel-reconcile.mjs 10198 10211          # one `PR #n head=… <state> labels=… ci=<verdict> merged=…` line each
//   node tools/ci/sentinel-reconcile.mjs --watch-file scratch/sentinel/watch.txt   # the PR numbers in that file (`#n` tokens)
//   node tools/ci/sentinel-reconcile.mjs 10198 --json         # { rows: [{ number, head, sha, state, draft, labels, ci, ciLine, merged, mergedAt }], errors }
//
// Why (#10549, fleet transcript review 2026-12-10 finding 3): 11 of 19 sentinel Bash calls were hand
// `for … gh api pulls/N` loops. This reads each pull ONCE (ci-watch's fetchPr) and, for an open PR only, its CI
// through ci-watch's own `--once` path (watchSha: the trigger floor, the newest run per workflow, the tier's
// aggregator), so the verdict word is the one `ci-watch.mjs --pr <n> --once` prints. A merged or closed PR reads no
// CI (`ci=-`). Failed jobs' annotations and logs are NOT read here: a red goes to ci-red-triage (skill pr-sentinel HOW 2b).
// Read-only. Exit: 0 every PR read, 2 usage, 3 at least one PR or its CI could not be read (the others still print).
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { api, fetchPr, triggerFloor, watchSha } from "./ci-watch.mjs";
import { prNumbers } from "./pr-line.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--watch-file", "--json", "--help"];
const USAGE = "usage: node tools/ci/sentinel-reconcile.mjs [<n>[,<n>…] …] [--watch-file <file>] [--json]\n" +
  "  <n>            PR numbers, space or comma separated (a leading # is fine)\n" +
  "  --watch-file   also every `#<n>` / bare number in that file (the sentinel's scratch/sentinel/watch.txt)\n" +
  "  --json         { rows: [{ number, head, sha, state, draft, labels, ci, ciLine, merged, mergedAt }], errors }\n" +
  "exit: 0 ok, 2 usage, 3 a PR or its CI could not be read";

/** PR numbers named in a watch-list file's text: `#123` or a bare number at a token start; order kept, repeats
 *  dropped; `#` comments to end of line are skipped when the `#` is followed by a space. Pure. */
export function watchFileNumbers(text) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    const lineText = raw.replace(/(^|\s)# .*$/, "");
    for (const m of lineText.matchAll(/(?:^|[\s,])#?([1-9]\d*)\b/g)) if (!out.includes(Number(m[1]))) out.push(Number(m[1]));
  }
  return out;
}

/** `= ci passed (…) sha=…` → "passed"; `= ci none-yet — …` → "none-yet"; no `= ci` line → "unknown". Pure. */
export function ciWord(ciLine) {
  const m = /^= ci ([a-z-]+)/.exec(String(ciLine || ""));
  return m ? m[1] : "unknown";
}

/** The row and the text line for one pull and its CI line (null for a closed or merged PR). Pure. */
export function row(pr, ciLine) {
  const labels = (pr.labels || []).map((l) => l?.name || l).filter(Boolean);
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready";
  const ci = ciLine == null ? "-" : ciWord(ciLine);
  const r = { number: pr.number, head: String(pr.head?.sha || "").slice(0, 8), sha: pr.head?.sha || null, state, draft: !!pr.draft,
    labels, ci, ciLine: ciLine ?? null, merged: !!pr.merged_at, mergedAt: pr.merged_at || null };
  const text = `PR #${r.number} head=${r.head} ${state} labels=${labels.join(",") || "-"} ci=${ci} merged=${r.mergedAt || "no"}`;
  return { row: r, text };
}

// Every job key reads as already reported, so watchSha's --once pass prints no per-job line and reads no
// annotation or log for a failed job: the reconcile wants the verdict only (HOW 2b triages a red).
const QUIET_STATE = { has: () => true, add() {} };

/** The `= ci …` line for an open pull, through ci-watch's own --once path. Async; `request` is injectable. */
export async function ciLineFor(pr, request = api) {
  const f = triggerFloor(pr, request);
  if (f.error) return `= ci unknown — trigger floor: ${f.error}`;
  const lines = [];
  await watchSha(pr.head.sha, { once: true, since: f.floor, tier: pr.draft ? "draft/fast tier" : "ready/full tier", openPull: pr,
    request, report: (l) => lines.push(l), failuresOnly: true, state: QUIET_STATE, interval: 0, deadline: 0, wait: async () => {} });
  return lines.reverse().find((l) => l.startsWith("= ci ")) || "= ci unknown — ci-watch printed no verdict";
}

export async function main(argv, { log = console.log, request = api, readFile = (f) => fs.readFileSync(f, "utf8") } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  const wf = F.flag("--watch-file");
  if (F.has("--watch-file") && !wf) { log(`--watch-file needs a file\n${USAGE}`); return 2; }
  const fileArg = argv.indexOf("--watch-file");
  const rest = argv.filter((a, i) => !a.startsWith("--") && !(fileArg >= 0 && i === fileArg + 1));
  const nums = prNumbers(rest);
  if (!nums) { log(`a PR number is digits (10198, #10198 or 10198,10211)\n${USAGE}`); return 2; }
  if (wf) {
    let text;
    try { text = readFile(wf); } catch (e) { log(`--watch-file ${wf}: ${e.code || e.message}\n${USAGE}`); return 2; }
    for (const n of watchFileNumbers(text)) if (!nums.includes(n)) nums.push(n);
  }
  if (!nums.length) { log(`no PR number given\n${USAGE}`); return 2; }
  const rows = [], errors = [];
  for (const n of nums) {
    const got = fetchPr(n, request);
    if (got.error) { errors.push(got.error); if (!F.has("--json")) log(`PR #${n} unreadable — ${got.error}`); continue; }
    const ciLine = got.pr.state === "open" ? await ciLineFor(got.pr, request) : null;
    const { row: r, text } = row(got.pr, ciLine);
    if (r.ci === "unknown") errors.push(`PR #${n} CI: ${ciLine}`);
    rows.push(r);
    if (!F.has("--json")) log(text);
  }
  if (F.has("--json")) log(JSON.stringify({ rows, errors }, null, 1));
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
