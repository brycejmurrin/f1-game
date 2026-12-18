#!/usr/bin/env node
// issue-read.mjs — read one issue or PR in ONE call: title, state, labels, body, claim line, last comments (#13553 I1).
// @doc Prints an issue or PR's title, state, labels, body, newest claim/release line and its last 5 comments (bounded).
// @section runner
// @skill steward
//
//   node tools/ci/issue-read.mjs <n> [--comments 5] [--body-max 6000] [--comment-max 1500]
//
// Replaces the hand-rolled `gh api issues/N --jq … | head` plus a second comments call (Retro I1: 4 of 8 sessions).
// Two reads: issues/<n> (a PR is an issue too) and its comments, paged. The claim line is the newest `claims #<n>` or
// `releases #<n>` comment's first line, so a released claim reads as released. Comments print oldest to newest, the
// newest last, each cut to --comment-max chars; the body to --body-max. Footers are dropped from comment text.
// Read-only. Exit: 0 printed, 1 usage, 3 API error.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api as githubApi } from "./github-api.mjs";
import { getAll } from "./lib/gh-rows.mjs";
import { parseArgs } from "./lib/write-guard.mjs";

const USAGE = `usage: node tools/ci/issue-read.mjs <n> [--comments <k>] [--body-max <chars>] [--comment-max <chars>]
  Prints #<n>'s title, state, labels, body, newest claim/release line and its last <k> comments (default 5, max 20),
  newest last. Works for an issue or a PR. Read-only.`;

const FOOTER_RE = /\n*---\n_Generated (?:by|with) [^\n]*_\s*$/;

/** A string cut to `max` chars with a marker naming what was dropped. Pure. */
export function clip(text, max) {
  const s = String(text ?? "").replace(/\s+$/, "");
  return s.length <= max ? s : `${s.slice(0, max)}\n… (${s.length - max} more chars)`;
}

/** The newest `claims #n` / `releases #n` comment's first line with its author and date, else null. Pure. */
export function claimLine(comments, n) {
  const re = new RegExp(`^(?:claims|releases) #${n}\\b.*$`, "m");
  for (let i = comments.length - 1; i >= 0; i--) {
    const m = re.exec(String(comments[i]?.body || ""));
    if (m) return `${m[0].trim()} (${comments[i].user?.login || "?"}, ${String(comments[i].created_at || "").slice(0, 16)})`;
  }
  return null;
}

/** The printed lines for one issue and its comments. Pure. */
export function render(n, issue, comments, { k = 5, bodyMax = 6000, commentMax = 1500 } = {}) {
  const kind = issue.pull_request ? "PR" : "issue";
  const state = issue.state === "closed" ? `closed${issue.pull_request?.merged_at ? ":merged" : issue.state_reason ? `:${issue.state_reason}` : ""}` : issue.state || "?";
  const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
  const out = [
    `#${n} ${kind} ${state} — ${String(issue.title || "").trim()}`,
    `labels: ${labels.length ? labels.join(", ") : "-"}`,
    `author: ${issue.user?.login || "-"} · updated ${String(issue.updated_at || "-").slice(0, 16)} · ${issue.html_url || ""}`.trim(),
    `claim: ${claimLine(comments, n) || "none"}`,
    "",
    "## Body",
    clip(issue.body || "(empty)", bodyMax),
    "",
  ];
  const tail = comments.slice(-k);
  out.push(`## Comments (last ${tail.length} of ${comments.length}, newest last)`);
  for (const c of tail) {
    out.push("", `### ${c.user?.login || "?"} · ${String(c.created_at || "").slice(0, 16)} · id ${c.id ?? "?"}`);
    out.push(clip(String(c.body || "").replace(FOOTER_RE, ""), commentMax));
  }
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
  const a = parseArgs(args, { values: ["--comments", "--body-max", "--comment-max"] });
  if (a.error || !pos) { log(`${a.error ? `${a.error}\n` : ""}${USAGE}`); return 1; }
  const k = intArg(a.values["--comments"], 5, 0, 20);
  const bodyMax = intArg(a.values["--body-max"], 6000, 200, 100000);
  const commentMax = intArg(a.values["--comment-max"], 1500, 100, 20000);
  if (k === null || bodyMax === null || commentMax === null) { log(`issue-read: a bound is out of range\n${USAGE}`); return 1; }
  const issue = api(`issues/${pos}`);
  if (issue.error || !issue.json) { log(`issue-read: reading #${pos} failed: ${issue.error || "no reply"}`); return 3; }
  let comments;
  try { comments = getAll(api, `issues/${pos}/comments`, { maxPages: 20 }); }
  catch (e) { log(`issue-read: reading #${pos}'s comments failed: ${e.message}`); return 3; }
  for (const l of render(pos, issue.json, comments, { k, bodyMax, commentMax })) log(l);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
