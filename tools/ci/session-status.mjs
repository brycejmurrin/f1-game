#!/usr/bin/env node
// session-status.mjs — the session's handoff block, GENERATED from git and the logs, never hand-kept.
// @doc Prints the branch's handoff block (sessions, commits, dirty/unpushed, verdicts, live run); `--pr` adds live PR state.
// Full description: Prints this branch's handoff block (sessions from `Claude-Session:` trailers, commits vs the deploy branch, dirty/unpushed state, each test log's verdict, a live run) as Markdown for the draft PR body, or `--json`.
// @skill check-changes
//
// AGENTS.md §The loop: every session pushes its claude/<topic> branch and keeps
// a DRAFT PR open, and the PR description is the handoff another agent reads.
// Half of a handoff is facts git already holds — which sessions worked here
// (the `Claude-Session:` trailer every commit carries), what landed, what is
// uncommitted or unpushed, what each test log concluded. A hand-maintained
// session log re-types those facts, drifts from them, and on a shared branch
// conflicts with every other session's log. So this prints them; the agent
// writes only what git cannot know (goal, next step, open question) around it.
//
//   node tools/ci/session-status.mjs            # Markdown block for the PR body
//   node tools/ci/session-status.mjs --json     # the same, as data
//   node tools/ci/session-status.mjs --summary  # bounded routine Markdown; --json still returns full data
//
// Reads only: local git (no fetch — run `git fetch origin <deploy>` first for a
// fresh ahead/behind), artifacts/logs/*.log, and test-bg's state file (liveSpecRun).
// Exit 0; exit 2 on an unknown flag (strictFlags).
//
//   --pr [<number>]  appends the PR's LIVE state (head sha, draft/ready,
//   mergeable_state, newest CI conclusion), each line stamped with the UTC time
//   it was read: the lines agents used to hand-type and let go stale. No token
//   or an API error: one "unavailable" line, same exit 0. Without --pr the
//   output is unchanged.
//
//   --issue <n>  appends issue #<n>'s title, state, labels, body (first 4000 chars) and its LAST comment (#13988):
//   the brief's step 0 read and the status in one call. Two reads (issues/<n>, then only the last comment's page);
//   an API error prints one "unavailable" line, same exit 0. Exit 2 when <n> is not a number.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gitRun, gitTry } from "../lib/git-run.mjs";
import { branchPrPath } from "./lib/gh-rows.mjs";
import { verificationIdentity, readVerification } from "./verification-receipt.mjs";
import { liveSpecRun } from "./test-bg.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DEPLOY = DEPLOY_BRANCH;

// Porcelain's first space is the index status column, not padding: trim the end only.
const git = (...args) => gitTry(args, { cwd: ROOT, trim: "end" });   // "" on failure (tools/lib/git-run.mjs)

/** Unpushed commit count vs origin for `branch` at `head` ({ unpushed, originVerified }). When ls-remote
 *  succeeds, it wins over a stale local tracking ref; on failure `originVerified` is false and `unpushed` stays the
 *  tracking-based count (may be null without upstream). Pure over injected git reads. */
export function pushedVsOrigin({ branch, head, trackingUnpushed, lsRemoteSha }) {
  if (!branch || branch === "HEAD" || !/^[0-9a-f]{40}$/i.test(String(head || ""))) {
    return { unpushed: trackingUnpushed, originVerified: false };
  }
  if (lsRemoteSha === null) return { unpushed: trackingUnpushed, originVerified: false };
  const remote = String(lsRemoteSha || "").trim().toLowerCase();
  if (!remote) return { unpushed: trackingUnpushed ?? null, originVerified: true };
  const h = String(head).toLowerCase();
  if (remote === h) return { unpushed: 0, originVerified: true };
  const ahead = Number(gitTry(["rev-list", "--count", `${remote}..${h}`], { cwd: ROOT })) || 0;
  return { unpushed: ahead, originVerified: true };
}

function originHeadSha(branch) {
  if (!branch || branch === "HEAD") return { sha: null, ok: false };
  const r = gitRun(["ls-remote", "-h", "origin", `refs/heads/${branch}`], { cwd: ROOT, timeout: 15000 });
  if (r.code !== 0) return { sha: null, ok: false };
  const sha = (r.out.split(/\s+/)[0] || "").trim();
  return { sha: /^[0-9a-f]{40}$/i.test(sha) ? sha : "", ok: true };
}

/** The LAST verdict line a runner wrote: the Playwright reporter's `= run <s>`,
 *  tooling-fast's `[tooling-fast] = run <s>`, or test-bg's `= bg exit N` trailer
 *  (the only line a run that died before its reporter's summary still has). */
export function parseVerdict(text) {
  // Deploy owns a larger run than its nested tooling/browser summaries. Only
  // its own terminal metadata or final gate result can establish a full pass.
  if (/^(?:\[deploy\] |= deploy (?:start|done) )/m.test(String(text))) return deployVerdict(text);
  let last = null, bgExit = null;
  for (const line of String(text).split("\n")) {
    const m = line.match(/^(?:\[(?:tooling-fast|\d{2}:\d{2}:\d{2})\] )?= run (passed|failed|timedout|interrupted)\b(.*)$/);
    if (m) {
      last = `${m[1]}${m[2].trim() ? " " + m[2].trim() : ""}`;
      bgExit = null; // An appended re-run's summary supersedes earlier trailers.
      continue;
    }
    // tooling-fast's closing line (`= tooling-fast passed|failed (N files, M failed)`) also covers gen:check and the
    // other non-test steps: a failed one overrides an earlier `= run passed`; a passed one keeps the `= run` detail.
    const tf = line.match(/^= tooling-fast (passed|failed)\b(.*)$/);
    if (tf) {
      const own = `${tf[1]}${tf[2].trim() ? " " + tf[2].trim() : ""}`;
      const runPassed = !!last && /^passed\b/.test(last);
      if (tf[1] === "failed") last = runPassed ? `${own}; last summary: ${last}` : own;
      else if (!runPassed) last = own;
      bgExit = null;
      continue;
    }
    // preflip-probe's one line: `= preflip passed|failed|timeout|conflict|unknown - …` (preflipLine).
    const pf = line.match(/^= preflip (passed|failed|timeout|conflict|unknown)\b\s*-?\s*(.*)$/);
    if (pf) {
      const word = pf[1] === "passed" ? "passed" : pf[1] === "timeout" ? "timedout" : "failed";
      last = `${word} (preflip${pf[1] === word ? "" : " " + pf[1]}${pf[2].trim() ? ": " + pf[2].trim() : ""})`;
      bgExit = null;
      continue;
    }
    const b = line.match(/^= bg exit (\d+)\s*$/);
    if (b) bgExit = b[1];
  }
  // Compound groups can pass their first half and die in the second. Match
  // test-bg's exit-code precedence rather than reporting that partial pass.
  if (bgExit !== null && bgExit !== "0") return `failed (exit ${bgExit}${last ? `; last summary: ${last}` : "; no reporter summary"})`;
  if (!last && bgExit !== null) return "exited 0 (no reporter summary)";
  return last || "no verdict yet (running, or died before its summary)";
}

function deployVerdict(text) {
  let verdict = null, failure = null, jsonLines = null;
  for (const line of String(text).split("\n")) {
    if (/^= deploy start\b/.test(line) || /^\[deploy\] guard suite:/.test(line)) {
      verdict = failure = null; jsonLines = null;
    }
    const done = line.match(/^= deploy done exit=(\d+)\b/);
    if (done) { verdict = Number(done[1]) === 0 ? "passed (deploy exit 0)" : `failed (deploy exit ${done[1]})`; continue; }
    if (/^\[deploy\] (?:ERROR|REFUSED:|FAILED\b)/.test(line)) failure = line.replace(/^\[deploy\] /, "");
    const nested = line.match(/^(?:\[(?:tooling-fast|\d{2}:\d{2}:\d{2})\] )?= run (failed|timedout|interrupted)\b(.*)$/);
    if (nested) failure = `${nested[1]} ${nested[2].trim()}`.trim();
    const exit = line.match(/^= bg exit ([1-9]\d*)\s*$/);
    if (exit) failure = `exit ${exit[1]}`;
    const clean = line.replace(/^\[deploy\] /, "");
    if (!jsonLines && /^\{/.test(clean)) jsonLines = [];
    if (jsonLines) {
      jsonLines.push(clean);
      try {
        const result = JSON.parse(jsonLines.join("\n"));
        if (result.gate === "only" && Array.isArray(result.verified) && result.verified.includes("tooling-fast")
          && result.pushed === false && Array.isArray(result.notCovered) && Number.isFinite(result.seconds)) {
          verdict = "passed (deploy gate only)";
        }
        jsonLines = null;
      } catch (_) { if (jsonLines.length > 1000) jsonLines = null; /* incomplete pretty JSON is not a verdict */ }
    }
  }
  if (failure) return `failed (deploy: ${failure})`;
  return verdict || "no deploy verdict yet (running, or died before its summary)";
}

export function collect() {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD") || "?";
  const base = git("rev-parse", "--verify", "-q", `origin/${DEPLOY}`) ? `origin/${DEPLOY}` : "";
  const [behind, ahead] = base
    ? (git("rev-list", "--left-right", "--count", `${base}...HEAD`).split(/\s+/).map(Number))
    : [null, null];
  const range = base ? `${base}..HEAD` : "HEAD~10..HEAD";
  const commits = git("log", "--format=%h%x09%s", range).split("\n").filter(Boolean)
    .map((l) => { const [sha, ...s] = l.split("\t"); return { sha, subject: s.join("\t") }; });
  const sessions = [...new Set(git("log", "--format=%(trailers:key=Claude-Session,valueonly)", range)
    .split("\n").map((s) => s.trim()).filter(Boolean))];
  const headSha = git("rev-parse", "HEAD");
  const upstream = git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}");
  const trackingUnpushed = upstream ? Number(git("rev-list", "--count", `${upstream}..HEAD`)) || 0 : null;
  const remote = originHeadSha(branch);
  const { unpushed, originVerified } = pushedVsOrigin({
    branch, head: headSha, trackingUnpushed, lsRemoteSha: remote.ok ? (remote.sha ?? "") : null,
  });
  const dirty = git("status", "--porcelain").split("\n").filter(Boolean);
  const logDir = path.join(ROOT, "artifacts/logs");
  const source = verificationIdentity(ROOT);
  const logs = fs.existsSync(logDir)
    ? fs.readdirSync(logDir).filter((f) => f.endsWith(".log")).map((f) => {
        const abs = path.join(logDir, f);
        const st = fs.statSync(abs);
        return { log: `artifacts/logs/${f}`, verdict: parseVerdict(fs.readFileSync(abs, "utf8")), evidence: readVerification(abs, source),
                 ageMin: Math.round((Date.now() - st.mtimeMs) / 60000) };
      }).sort((a, b) => a.ageMin - b.ageMin)
    : [];
  let live = null;
  try { live = liveSpecRun(); } catch (_) { live = null; }
  return { at: new Date().toISOString(), branch, base: base || null, ahead, behind, unpushed,
           upstream: upstream || null, originVerified, sessions, commits, dirty, logs, live };
}

export function toMarkdown(s) {
  const out = [];
  out.push(`### Status (generated by \`node tools/ci/session-status.mjs\` at ${s.at})`);
  out.push("");
  out.push(`- **Branch** \`${s.branch}\`` + (s.base ? ` — ${s.ahead} ahead / ${s.behind} behind \`${s.base}\`` : " — deploy branch not fetched"));
  // A DETACHED HEAD has no branch to push: `--abbrev-ref HEAD` answers the
  // literal "HEAD", and `git push -u origin HEAD` fails or makes a branch
  // called HEAD (2026-10-04). Name the branch first.
  const pushHint = s.branch === "HEAD" ? "detached HEAD — name a branch first: `git switch -c claude/<topic>`"
    : "no upstream — `git push -u origin " + s.branch + "`";
  const pushed = s.upstream == null ? pushHint
    : s.unpushed ? `${s.unpushed} commit(s) NOT pushed${s.originVerified === false ? " (tracking ref; origin unverified)" : ""}`
      : s.originVerified === false ? "yes (tracking ref only; origin unverified)" : "yes";
  out.push(`- **Pushed** ${pushed}`);
  out.push(`- **Working tree** ${s.dirty.length ? `${s.dirty.length} uncommitted: ${s.dirty.slice(0, 8).map((d) => "`" + d.slice(3) + "`").join(", ")}${s.dirty.length > 8 ? ", …" : ""}` : "clean"}`);
  out.push(`- **Live browser run** ${s.live ? "`" + s.live + "` — its verdict is NOT read yet" : "none"}`);
  out.push(`- **Ready gate** before draft→ready: \`node tools/ci/ready-gate.mjs\` must exit 0 (tooling-fast / Structural guards on tip; #1111)`);
  out.push(`- **Sessions** ${s.sessions.length ? s.sessions.join(", ") : "none recorded (no Claude-Session trailers)"}`);
  out.push("");
  out.push(`**Commits** (${s.commits.length})`);
  for (const c of s.commits.slice(0, 20)) out.push(`- \`${c.sha}\` ${c.subject}`);
  if (s.commits.length > 20) out.push(`- … ${s.commits.length - 20} more`);
  out.push("");
  out.push("**Test logs** (newest first; a log is this container's, gone with it)");
  if (!s.logs.length) out.push("- none in artifacts/logs/");
  for (const l of s.logs.slice(0, 10)) out.push(`- \`${l.log}\` — ${l.verdict} (${l.ageMin} min ago); source: ${l.evidence?.status || "unknown"}${l.evidence ? ` (${l.evidence.reason}; ${l.evidence.files?.length || 0} listed suites)` : " (no source receipt)"}`);
  return out.join("\n");
}

/** Routine status without the commit/session/log inventories. Logs are local
 * historical evidence, not a green verdict for the current tip or ready gate. */
export function toSummary(s) {
  const out = [
    `### Status summary (generated at ${s.at})`,
    `- **Branch** \`${s.branch}\`` + (s.base ? ` — ${s.ahead} ahead / ${s.behind} behind \`${s.base}\`` : " — deploy branch not fetched; ahead/behind unknown"),
  ];
  const unv = s.originVerified === false ? " (tracking ref; origin unverified)" : "";
  const push = s.upstream == null
    ? (s.branch === "HEAD" ? "detached HEAD — name a branch before pushing" : "unknown (no resolvable upstream)")
    : s.unpushed == null ? "unknown (unpushed count unavailable)"
      : s.unpushed ? `${s.unpushed} commit(s) NOT pushed${unv}` : (s.originVerified === false ? `yes (tracking ref only; origin unverified)` : "yes");
  out.push(`- **Pushed** ${push}`);
  out.push(`- **Working tree** ${s.dirty.length ? `${s.dirty.length} uncommitted (paths omitted)` : "clean"}`);
  out.push(`- **Live browser run** ${s.live ? "`" + s.live + "` — its verdict is NOT read yet" : "none"}`);
  out.push(`- **Inventories omitted** ${s.commits.length} commits; ${s.sessions.length} sessions`);
  const passed = [], failed = [], unresolved = [];
  for (const log of s.logs) {
    if (/^passed\b/.test(log.verdict)) passed.push(log);
    else if (/^(?:failed|timedout|interrupted)\b/.test(log.verdict)) failed.push(log);
    else unresolved.push(log);
  }
  out.push(`- **Local test logs** ${s.logs.length}: ${passed.length} passed; ${failed.length} failed/timedout/interrupted; ${unresolved.length} unresolved (historical logs, not current-tip verification)`);
  const current = s.logs.filter((l) => l.evidence?.status === "current" && l.evidence.verdict === "passed");
  out.push(`- **Source-bound verification** ${current.length} current passing receipt(s); ${s.logs.filter((l) => l.evidence?.status === "stale").length} stale; each receipt covers only its listed suites`);
  const selected = [...failed, ...unresolved].slice(0, 3);
  for (const l of selected) {
    const verdict = l.verdict.length > 240 ? l.verdict.slice(0, 240) + "… (truncated)" : l.verdict;
    out.push(`  - \`${l.log}\` — ${verdict} (${l.ageMin} min ago)`);
  }
  out.push(`- **Log details omitted** ${s.logs.length - selected.length}; full inventories/verdicts: \`node tools/ci/session-status.mjs --json\`; raw logs: \`artifacts/logs/\``);
  out.push("- **Ready gate** not evaluated here; run `node tools/ci/ready-gate.mjs` before draft→ready");
  if (!s.livePr) out.push("- **Live PR / CI** not queried; add `--pr [N]` for a snapshot");
  return out.join("\n");
}

/** One verdict over a head sha's workflow runs: only the NEWEST run per workflow counts. */
export function ciSummary(runs) {
  const by = new Map();
  for (const r of runs || []) {
    // A label-noise run (#2184: ci-watch.mjs labelNoiseRun) tested nothing.
    if (/^CI ignored: /.test(String(r.display_title || ""))) continue;
    const c = by.get(r.name), t = Date.parse(r.created_at), ct = c ? Date.parse(c.created_at) : -Infinity;
    if (!c || t > ct || (t === ct && r.id > c.id)) by.set(r.name, r);
  }
  const L = [...by.values()];
  if (!L.length) return "no CI run for this sha";
  if (L.some((r) => r.status !== "completed")) return "running";
  const bad = L.find((r) => !["success", "skipped", "neutral"].includes(r.conclusion));
  return bad ? (bad.conclusion === "cancelled" ? "cancelled (rule 8: a timeout or dedupe until proven otherwise)" : "failure") : "success";
}

/** Live PR state from `request(pathQs) -> {json}|{error}`; never throws. */
export function fetchLivePr({ prArg, branch, request }) {
  try {
    let n = /^\d+$/.test(prArg) ? prArg : null;
    if (!n) {
      const l = request(branchPrPath(branch, { owner: "brycejmurrin", order: "state", encodeHead: "pair" }));
      if (l.error) return { error: l.error };
      if (!Array.isArray(l.json) || !l.json.length) return { error: `no open PR for branch ${branch}` };
      n = l.json[0].number;
    }
    const p = request(`pulls/${n}`);
    if (p.error) return { error: `PR #${n}: ${p.error}` };
    const r = request(`actions/runs?head_sha=${p.json.head.sha}&per_page=50`);
    return { pr: p.json, ci: r.error ? `unknown (${r.error})` : ciSummary(r.json.workflow_runs) };
  } catch (e) { return { error: String(e.message || e) }; }
}

export function livePrLines({ at, pr, ci, localHead, error }) {
  if (error || !pr) return [`- **Live PR state** unavailable: ${error || "no PR"} (checked ${at})`];
  const snap = `(snapshot read ${at}; stale once anything moves)`;
  const out = [
    `- **PR #${pr.number} head** \`${pr.head.sha}\` — ${pr.draft ? "draft" : "ready"} ${snap}`,
    `- **Mergeable** mergeable_state \`${pr.mergeable_state}\` ${snap}`,
    `- **CI on that head** ${ci} ${snap}; gate: run \`node tools/ci/ready-gate.mjs\``,
  ];
  if (localHead && localHead !== pr.head.sha) out.unshift(`- **LOCAL HEAD != PR HEAD** — local \`${localHead}\`, PR \`${pr.head.sha}\`: push or sync before trusting anything below`);
  return out;
}

/** Issue #n and its last comment from `request(pathQs) -> {json}|{error}`: two reads (the issue's `comments` count
 *  picks the last page of one). Never throws. → { issue, last } | { error } */
export function fetchIssue({ n, request }) {
  try {
    const i = request(`issues/${n}`);
    if (i.error || !i.json) return { error: `#${n}: ${i.error || "no reply"}` };
    const count = Number(i.json.comments) || 0;
    if (!count) return { issue: i.json, last: null };
    const c = request(`issues/${n}/comments?per_page=1&page=${count}`);
    return { issue: i.json, last: c.error || !Array.isArray(c.json) ? { error: c.error || "no reply" } : c.json[0] || null };
  } catch (e) { return { error: String(e.message || e) }; }
}

const FOOTER = /\n*---\n_Generated (?:by|with) [^\n]*_\s*$/;
const cut = (t, max) => { const x = String(t ?? "").replace(FOOTER, "").replace(/\s+$/, ""); return x.length <= max ? x : `${x.slice(0, max)}\n… (${x.length - max} more chars)`; };

/** `--issue`'s Markdown lines: title line, labels, body, last comment (footer dropped). Pure. */
export function issueLines({ n, at, issue, last, error }, { bodyMax = 4000, commentMax = 1500 } = {}) {
  if (error || !issue) return [`- **Issue #${n}** unavailable: ${error || "no issue"} (checked ${at})`];
  const kind = issue.pull_request ? "PR" : "issue";
  const state = issue.state === "closed" ? `closed${issue.state_reason ? `:${issue.state_reason}` : ""}` : issue.state || "?";
  const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean).join(", ") || "-";
  const out = [`## Issue #${n} (${kind} ${state}, read ${at}) — ${String(issue.title || "").trim()}`, `labels: ${labels}`, "", "### Body", cut(issue.body || "(empty)", bodyMax), ""];
  const total = Number(issue.comments) || 0;
  if (!total) out.push("### Last comment: none");
  else if (!last || last.error) out.push(`### Last comment (of ${total}): unavailable${last?.error ? ` (${last.error})` : ""}`);
  else out.push(`### Last comment (of ${total}) — ${last.user?.login || "?"} · ${String(last.created_at || "").slice(0, 16)} · id ${last.id ?? "?"}`, cut(last.body, commentMax));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { strictFlags } = await import("../lib/cli-args.mjs");
  strictFlags(process.argv.slice(2), ["--summary", "--json", "--pr", "--issue"],
    "usage: node tools/ci/session-status.mjs [--summary] [--json] [--pr [N]] [--issue N]   # default: full handoff Markdown; --summary: bounded routine Markdown; --json: full data (takes precedence over --summary); --issue: the issue's title, labels, body, last comment");
  const ii = process.argv.indexOf("--issue");
  const issueArg = ii >= 0 ? String(process.argv[ii + 1] || "").replace(/^#/, "") : null;
  if (issueArg !== null && !/^[1-9]\d{0,6}$/.test(issueArg)) { console.error("session-status: --issue needs an issue number"); process.exit(2); }
  const s = collect();
  const i = process.argv.indexOf("--pr");
  if (i >= 0) {
    const arg = process.argv[i + 1] || "";
    const at = new Date().toISOString();
    let live;
    try {
      // The shared ETag-cached snapshot (tools/lib/pr-snapshot.mjs): a re-run on
      // an unchanged PR costs 304s, which GitHub does not count against the limit.
      const { createSnapshot } = await import("../lib/pr-snapshot.mjs");
      const snap = createSnapshot();
      live = fetchLivePr({ prArg: arg, branch: s.branch, request: snap.get });
      snap.save();
    } catch (e) { live = { error: String(e.message || e) }; }
    s.livePr = { at, ...live, localHead: git("rev-parse", "HEAD") };
  }
  if (issueArg !== null) {
    const at = new Date().toISOString();
    let got;
    try {
      const { createSnapshot } = await import("../lib/pr-snapshot.mjs");
      const snap = createSnapshot();
      got = fetchIssue({ n: issueArg, request: snap.get });
      snap.save();
    } catch (e) { got = { error: String(e.message || e) }; }
    s.issue = { n: issueArg, at, ...got };
  }
  console.log(process.argv.includes("--json") ? JSON.stringify(s, null, 2)
    : (process.argv.includes("--summary") ? toSummary(s) : toMarkdown(s)) + (s.livePr ? "\n\n" + livePrLines(s.livePr).join("\n") : "")
    + (s.issue ? "\n\n" + issueLines(s.issue).join("\n") : ""));
}
