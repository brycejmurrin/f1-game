#!/usr/bin/env node
// closing-refs.mjs — find GitHub closing keywords in a PR body that would close another OPEN pull request on merge.
// @doc Lists closing keywords (fix/close/resolve #N) in a PR body whose target is an open PR; ship-pr refuses on any (#5929).
// @skill steward
//
// GitHub closes the referenced issue OR PULL REQUEST when a PR whose body says `<keyword> #N` merges into the default
// branch. Keywords (docs "Linking a pull request to an issue", read 2026-11-20): close, closes, closed, fix, fixes,
// fixed, resolve, resolves, resolved; "The keywords can be followed by colons or in uppercase" (`Closes: #10`,
// `CLOSES #10`). Targets: `#N`, `owner/repo#N`, or the issue/PR URL. Only the ref right after the keyword closes
// (`Fixes #1, #2` closes #1 only). #5750's "#5599 (fix #5800)" and #5904's "fix #5800 in flight" closed open PR #5800
// twice on 2026-11-19. Safe wording: "fixed by #5800", "see #5800", "#5800 (in flight)".
// #8584 m2 (retro R P1): a closing keyword aimed at an OPEN ISSUE is refused too when its line hedges it
// ("does not close #N", "Closes #N is NOT claimed", "fix #N's open rows except …": not, n't, never, except, remain,
// stays/left open, judged in the ref's own clause, #11250) or another line says the issue stays open ("Refs #N —
// stays open"): GitHub closes it all the same.
// Safe wording: `Refs #N`, `part of #N`. An unhedged "Closes #N" on an issue passes.
// This module is NOT in merge-gate's import closure (ready-gate is PROTECTED): ship-pr runs it before ready-gate.
//
//   node tools/ci/closing-refs.mjs --pr <n>        # exit 1 when the body would close an open PR
//   node tools/ci/closing-refs.mjs --open           # scan every open PR's body (read-only report)
//
// Exit: 0 clean, 1 an offending ref, 3 no token / API error.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, REPO } from "./github-api.mjs";
import { exitIfHelp, prArg } from "../lib/cli-args.mjs";
import { getAll, proseLines } from "./lib/gh-rows.mjs";

const USAGE = "usage: node tools/ci/closing-refs.mjs <n> | --pr <n> | --open\n  Lists closing keywords in a PR body that target an OPEN pull request (they would close it on merge).";

// A keyword not glued to a preceding letter/digit/underscore, then a colon and/or whitespace, then the target.
const KEYWORD = String.raw`(?<![A-Za-z0-9_])(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:\s*:\s*|\s+)`;
const TARGET = String.raw`(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#(\d+)|https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d+)|GH-(\d+))(?![A-Za-z0-9_])`;
const RE = new RegExp(KEYWORD + TARGET, "gi");

/** Every OPEN pull request, all pages (one page of 100 silently dropped the rest, #7505 R6): { json } | { error }. */
export const listOpenPulls = (client = api) => {
  try { return { json: getAll(client, "pulls?state=open") }; } catch (e) { return { error: e.message }; }
};

/** Every closing-keyword ref in `body`'s prose that targets `repo`: [{ lineNo, line, keyword, number, text }]. A
 *  keyword inside an HTML comment, a code block or an inline code span closes nothing on GitHub, so it is not a ref
 *  (proseLines, the stripper closingIssues reads, #10729 C2); `line` is the source line. Pure. */
export function closingRefs(body, repo = REPO) {
  const want = String(repo).toLowerCase(), out = [], src = String(body || "").split(/\r?\n/);
  proseLines(body).forEach((prose, i) => {
    const line = src[i] ?? "";
    for (const m of prose.matchAll(RE)) {
      const target = (m[2] || m[4] || "").toLowerCase();
      if (target && target !== want) continue;   // another repository's issue: not ours to judge
      out.push({ lineNo: i + 1, line: line.trim(), keyword: m[1], number: Number(m[3] || m[5] || m[6]), text: m[0] });
    }
  });
  return out;
}

/** Words in a closing ref's clause that say the keyword does not mean "close" (#8584 m2). */
export const HEDGE = /\b(?:not|never|except|remain(?:s|ing)?|stays? open|left open)\b|n't\b/i;
const STAYS_OPEN = /\b(?:stays?|remains?|left|keep(?:s|ing)?)\s+(?:it\s+)?open\b/i;
/** A clause break: a dash, a semicolon, a colon, or a full stop that ends a sentence (not "v1.2"). */
const BREAK = /[—–;:]|\.(?=\s|$)/g;

/** The clause that governs `ref` on its line: the words since the last break before the keyword ("does not close")
 *  plus the words after the ref up to the next break ("(not yet; …", "except item 3"). A "not" further along the line
 *  ("Closes #N — X never does Y") describes something else (#11250). The whole line when the ref is not found. Pure. */
export function clauseOf(ref) {
  const line = String(ref.line || ""), at = line.indexOf(ref.text);
  if (at < 0) return line;
  const before = line.slice(0, at), after = line.slice(at + ref.text.length);
  const lastBreak = Math.max(-1, ...[...before.matchAll(BREAK)].map((m) => m.index + m[0].length - 1));
  const next = after.search(BREAK);   // search() ignores lastIndex
  return before.slice(lastBreak + 1) + ref.text + (next < 0 ? after : after.slice(0, next));
}

/** Why a closing ref to an open issue is hedged: a hedge word in its clause (clauseOf), a "stays open" anywhere on its
 *  own line ("Closes #N; stays open for item 3"), or a "stays open" line about the same issue elsewhere in the body;
 *  else null. Pure. */
export function hedgeOf(ref, body) {
  const own = HEDGE.exec(clauseOf(ref)) || STAYS_OPEN.exec(ref.line);
  if (own) return `its line says "${own[0]}"`;
  const num = new RegExp(String.raw`#${ref.number}(?![0-9])`);
  const other = String(body || "").split(/\r?\n/).find((l, i) => i + 1 !== ref.lineNo && num.test(l) && STAYS_OPEN.test(l));
  return other ? `another line says it stays open ("${other.trim().slice(0, 80)}")` : null;
}

/** The refs that would close an OPEN pull request other than `self`, or a hedged open issue (hedgeOf). `lookup(n)` → { pr: bool, open: bool } | { error }. */
export function offendingRefs(body, { self = 0, repo = REPO, lookup }) {
  const seen = new Map(), bad = [];
  for (const r of closingRefs(body, repo)) {
    if (r.number === Number(self)) continue;
    if (!seen.has(r.number)) seen.set(r.number, lookup(r.number));
    const t = seen.get(r.number);
    if (t?.error) return { error: `#${r.number}: ${t.error}` };
    if (t.pr && t.open) bad.push(r);
    else if (!t.pr && t.open) { const hedge = hedgeOf(r, body); if (hedge) bad.push({ ...r, issue: true, hedge }); }
  }
  return { bad };
}

/** One `issues/<n>` read: the issues endpoint answers for PRs too (a `pull_request` key). */
export const ghLookup = (n) => {
  const r = api(`issues/${n}`);
  if (r.error) return r.error === "HTTP 404" ? { pr: false, open: false } : { error: r.error };
  return { pr: !!r.json?.pull_request, open: r.json?.state === "open" };
};

/** Report lines for one PR's offenders. Pure. */
export const describe = (pr, bad) => bad.map((r) => r.issue
  ? `#${pr} line ${r.lineNo}: "${r.text.trim()}" would CLOSE open issue #${r.number} on merge, but ${r.hedge} — write "Refs #${r.number}" or "part of #${r.number}" instead\n    > ${r.line}`
  : `#${pr} line ${r.lineNo}: "${r.text.trim()}" would CLOSE open PR #${r.number} on merge — reword (e.g. "fixed by #${r.number}", "see #${r.number}"); a colon does not defuse it\n    > ${r.line}`);

/** ship-pr's check: { ok, lines } or { error }. */
export function checkPr(pr, { getPr = (n) => api(`pulls/${n}`), lookup = ghLookup } = {}) {
  const r = getPr(pr);
  if (r.error) return { error: `pulls/${pr}: ${r.error}` };
  const o = offendingRefs(r.json?.body || "", { self: pr, lookup });
  if (o.error) return o;
  return { ok: o.bad.length === 0, lines: describe(pr, o.bad) };
}

export function main(argv, { log = console.log, getPr, lookup, listOpen = listOpenPulls } = {}) {
  exitIfHelp(argv, USAGE);
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, an unknown flag is refused.
  const parsed = prArg(argv, { bools: ["--open"] });
  if (parsed.error) { log(`${parsed.error}\n${USAGE}`); return 1; }
  if (parsed.pr && argv.includes("--open")) { log(`--pr and --open: give one\n${USAGE}`); return 1; }
  if (argv.includes("--open")) {
    const l = listOpen();
    if (l.error) { log(`= closing-refs error: ${l.error}`); return 3; }
    const openPrs = new Set((l.json || []).map((p) => p.number));
    const look = lookup || ((n) => openPrs.has(n) ? { pr: true, open: true } : ghLookup(n));
    let hits = 0;
    for (const p of l.json || []) {
      const o = offendingRefs(p.body || "", { self: p.number, lookup: look });
      if (o.error) { log(`= closing-refs error: ${o.error}`); return 3; }
      hits += o.bad.length;
      describe(p.number, o.bad).forEach((x) => log(x));
    }
    log(`= closing-refs ${hits ? "found" : "clean"}: ${hits} ref(s) across ${(l.json || []).length} open PR(s)`);
    return hits ? 1 : 0;
  }
  const pr = parsed.pr;
  if (!/^\d{1,7}$/.test(pr || "")) { log(USAGE); return 1; }
  const c = checkPr(Number(pr), { ...(getPr && { getPr }), ...(lookup && { lookup }) });
  if (c.error) { log(`= closing-refs error: ${c.error}`); return 3; }
  c.lines.forEach((x) => log(x));
  log(`= closing-refs ${c.ok ? "clean" : "refused"}: #${pr}`);
  return c.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
