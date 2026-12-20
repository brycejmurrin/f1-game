#!/usr/bin/env node
// pr-view.mjs — read one PR in ONE call: its line, head, diff stat, linked issue(s) and body (#13988 member 2).
// @doc Prints a PR's state line, head and base, diff stat (per file, bounded), linked issues with their titles, and body.
// @section runner
// @skill steward
//
//   node tools/ci/pr-view.mjs <n> [--files 40] [--body-max 6000] [--json]
//
// Replaces the hand-chained `gh api pulls/<n>` + `pulls/<n>/files` + `issues/<linked>` reads (#13081 Script cand 4):
// issue-read.mjs has no head or diff stat, pr-line.mjs no body or linked issue. Reads: pulls/<n>, its files (paged,
// up to 3000 paths, GitHub's cap), and each linked issue (`Closes|Fixes|Resolves #<k>` in the body, first 3). The state line is
// ci-watch's `prLine`, the one format. Read-only. Exit: 0 printed, 1 usage, 3 the PR could not be read (a linked
// issue that cannot be read prints as `unreadable` and does not fail the call).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api as githubApi } from "./github-api.mjs";
import { getAll } from "./lib/gh-rows.mjs";
import { parseArgs } from "./lib/write-guard.mjs";
import { prLine } from "./ci-watch.mjs";
import { clip } from "./issue-read.mjs";

export const USAGE = `usage: node tools/ci/pr-view.mjs <n> [--files <k>] [--body-max <chars>] [--json]
  Prints PR #<n>'s state line (head, draft/ready/merged/closed, mergeable, labels, title), head and base refs,
  diff stat (+adds -dels, files changed; the first <k> files, default 40, max 300), each linked issue
  (Closes/Fixes/Resolves #k, first 3) with its state and title, then the body (default 6000 chars). Read-only.
  --json: { pr: { number, title, state, head, ref, base, labels, additions, deletions, changedFiles }, files, linked, body }`;

const LINK_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d{1,7})\b/gi;
const MAX_LINKED = 3;

/** The issue numbers a PR body closes (`Closes #n`, `Fixes #n`, `Resolves #n`; any case), unique, in order. Pure. */
export function linkedIssues(body, max = MAX_LINKED) {
  const out = [];
  for (const m of String(body || "").matchAll(LINK_RE)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
    if (out.length >= max) break;
  }
  return out;
}

/** `+adds -dels path` per file, the first `k`, then a `… N more` line. Pure. */
export function fileLines(files, k = 40) {
  const rows = files.slice(0, k).map((f) => `  +${f.additions ?? 0} -${f.deletions ?? 0} ${f.filename}${f.status === "renamed" && f.previous_filename ? ` (from ${f.previous_filename})` : ""}`);
  if (files.length > k) rows.push(`  … ${files.length - k} more file(s)`);
  return rows;
}

/** One linked issue's line from its issues/<k> read (`{ json } | { error }`). Pure. */
export function linkedLine(k, r) {
  if (!r || r.error || !r.json) return `  #${k} unreadable${r?.error ? ` (${r.error})` : ""}`;
  const i = r.json;
  const state = i.state === "closed" ? `closed${i.state_reason ? `:${i.state_reason}` : ""}` : i.state || "?";
  const labels = (i.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean).join(",") || "-";
  return `  #${k} ${state} labels=${labels} — ${String(i.title || "").trim().slice(0, 100)}`;
}

/** The printed lines for one PR. Pure. */
export function render(pull, files, linked, { k = 40, bodyMax = 6000 } = {}) {
  const out = [
    prLine(pull),
    `head: ${pull.head?.ref || "-"} @ ${String(pull.head?.sha || "").slice(0, 8)} → base ${pull.base?.ref || "-"} · author ${pull.user?.login || "-"} · updated ${String(pull.updated_at || "-").slice(0, 16)}`,
    `diff: +${pull.additions ?? 0} -${pull.deletions ?? 0} in ${pull.changed_files ?? files.length} file(s)`,
    ...fileLines(files, k),
    `linked: ${linked.length ? "" : "none"}`.trimEnd(),
    ...linked.map(({ n, r }) => linkedLine(n, r)),
    "",
    "## Body",
    clip(pull.body || "(empty)", bodyMax),
  ];
  return out;
}

const intArg = (v, def, lo, hi) => {
  if (v === undefined) return def;
  const x = Number(v);
  return Number.isInteger(x) && x >= lo && x <= hi ? x : null;
};

export function main(argv, { api = githubApi, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const args = [...argv];
  const pos = /^#?\d{1,7}$/.test(args[0] || "") ? args.shift().replace("#", "") : null;
  const a = parseArgs(args, { values: ["--files", "--body-max"], bools: ["--json"] });
  if (a.error || !pos) { log(`${a.error ? `${a.error}\n` : ""}${USAGE}`); return 1; }
  const k = intArg(a.values["--files"], 40, 0, 300);
  const bodyMax = intArg(a.values["--body-max"], 6000, 200, 100000);
  if (k === null || bodyMax === null) { log(`pr-view: a bound is out of range\n${USAGE}`); return 1; }
  const pr = api(`pulls/${pos}`);
  if (pr.error || !pr.json?.head) { log(`pr-view: reading PR #${pos} failed: ${pr.error || "not a pull request"}`); return 3; }
  let files;
  try { files = getAll(api, `pulls/${pos}/files`, { maxPages: 30 }); }
  catch (e) { log(`pr-view: reading PR #${pos}'s files failed: ${e.message}`); return 3; }
  const linked = linkedIssues(pr.json.body).map((n) => ({ n, r: api(`issues/${n}`) }));
  if (a.flags.has("--json")) {
    const p = pr.json;
    log(JSON.stringify({
      pr: { number: p.number, title: p.title, state: p.merged_at ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "ready",
        head: p.head.sha, ref: p.head.ref, base: p.base?.ref, labels: (p.labels || []).map((l) => l?.name || l),
        additions: p.additions, deletions: p.deletions, changedFiles: p.changed_files },
      files: files.map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions, status: f.status })),
      linked: linked.map(({ n, r }) => ({ number: n, ok: !r?.error && !!r?.json, state: r?.json?.state, title: r?.json?.title })),
      body: p.body || "",
    }, null, 2));
    return 0;
  }
  for (const l of render(pr.json, files, linked, { k, bodyMax })) log(l);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
