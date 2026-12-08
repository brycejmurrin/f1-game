#!/usr/bin/env node
// pr-line.mjs — one line per PR, in ANY state (open, draft, merged, closed), one REST read each.
// @doc One line per PR in any state (head, draft/ready/merged/closed, mergeable, labels, merged_at), `--files` its paths.
// @skill steward
//
//   node tools/ci/pr-line.mjs 9444 9428            # one `PR #n head=… <state> mergeable=… labels=… — title` line each
//   node tools/ci/pr-line.mjs 9444,9428 --files    # plus each PR's changed files (`+adds -dels path`)
//   node tools/ci/pr-line.mjs 9444 --json          # json keys: { prs: [{ number, head, sha, ref, state, draft, merged, mergedAt, mergeCommit, mergeable, labels, title, files? }], errors }
//
// Why (bash-mining 2026-12-08, docs/notes/bash-mining-2026-12-08.md row 1): `gh api pulls/<n> --jq '<hand-written>'`
// was the most repeated read in 40 sessions (120 calls, ~50 distinct jq programs for the same seven fields).
// pr-board.mjs --pr skips a merged or closed PR and ci-watch.mjs --pr also resolves the head's CI; this reads only
// the pull, so "did it merge, at which head, with which labels" is one call for any number of PRs.
// The line is ci-watch's `prLine` (imported, one format), with ` merged=<ISO> as <sha8>` appended on a merged PR.
// Read-only. Exit: 0 every PR read, 2 usage, 3 at least one PR could not be read (the others still print).
import { pathToFileURL } from "node:url";
import { api, prLine, fetchPr } from "./ci-watch.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--files", "--json", "--help"];
const USAGE = "usage: node tools/ci/pr-line.mjs <n>[,<n>…] [<n>…] [--files] [--json]\n" +
  "  <n>        PR numbers, space or comma separated (a leading # is fine); any state: draft, ready, merged, closed\n" +
  "  --files    also list each PR's changed files (`+adds -dels path`, first 100)\n" +
  "  --json     json keys: { prs: [{ number, head, sha, ref, state, draft, merged, mergedAt, mergeCommit, mergeable, labels, title, files? }], errors }\n" +
  "exit: 0 ok, 2 usage, 3 a PR could not be read";

/** `9444,9428 #9399` → [9444, 9428, 9399] (order kept, duplicates dropped) | null when a token is not a PR number. Pure. */
export function prNumbers(tokens) {
  const out = [];
  for (const t of tokens.flatMap((a) => String(a).split(","))) {
    const s = t.trim().replace(/^#/, "");
    if (!s) continue;
    if (!/^[1-9]\d*$/.test(s)) return null;
    if (!out.includes(Number(s))) out.push(Number(s));
  }
  return out;
}

/** The fields sessions asked `--jq` for, from a REST pull. Pure. */
export function prRow(pr) {
  return {
    number: pr.number, head: String(pr.head?.sha || "").slice(0, 8), sha: pr.head?.sha || null, ref: pr.head?.ref || null,
    state: pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready",
    draft: !!pr.draft, merged: !!pr.merged_at, mergedAt: pr.merged_at || null, mergeCommit: pr.merged_at ? pr.merge_commit_sha || null : null,
    mergeable: pr.mergeable_state || "unknown", labels: (pr.labels || []).map((l) => l?.name || l).filter(Boolean), title: pr.title || "",
  };
}

/** The text line: ci-watch's prLine, plus the merge time and merge commit on a merged PR. Pure. */
export function line(pr) {
  const base = prLine(pr);
  if (!pr.merged_at) return base;
  const at = ` merged=${pr.merged_at}${pr.merge_commit_sha ? ` as ${String(pr.merge_commit_sha).slice(0, 8)}` : ""}`;
  const i = base.indexOf(" — ");
  return i < 0 ? base + at : base.slice(0, i) + at + base.slice(i);
}

export function main(argv, { log = console.log, request = api } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  const nums = prNumbers(argv.filter((a) => !a.startsWith("--")));
  if (!nums || !nums.length) { log(`${nums ? "no PR number given" : "a PR number is digits (9444, #9444 or 9444,9428)"}\n${USAGE}`); return 2; }
  const prs = [], errors = [], text = [];
  for (const n of nums) {
    const r = fetchPr(n, request);
    if (r.error) { errors.push(r.error); text.push(`PR #${n} unreadable — ${r.error}`); continue; }
    const row = prRow(r.pr);
    text.push(line(r.pr));
    if (F.has("--files")) {
      const f = request(`pulls/${n}/files?per_page=100`);
      if (f?.error || !Array.isArray(f?.json)) { errors.push(`PR #${n} files: ${f?.error || "no list"}`); text.push(`  files unreadable — ${f?.error || "no list"}`); }
      else {
        row.files = f.json.map((x) => ({ file: x.filename, status: x.status, additions: x.additions, deletions: x.deletions }));
        for (const x of row.files) text.push(`  +${x.additions} -${x.deletions} ${x.file}${x.status === "modified" ? "" : ` (${x.status})`}`);
        if (r.pr.changed_files > row.files.length) text.push(`  … ${r.pr.changed_files - row.files.length} more (the first 100 shown)`);
      }
    }
    prs.push(row);
  }
  if (F.has("--json")) log(JSON.stringify({ prs, errors }, null, 1));
  else text.forEach((l) => log(l));
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
