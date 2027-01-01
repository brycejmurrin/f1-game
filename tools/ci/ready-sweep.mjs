#!/usr/bin/env node
// ready-sweep.mjs — the stale-`ready` sweep: which open `ready` issues still cite code that exists, and whether the
// backlog is larger than what a week lands. READ-ONLY: GETs only, no label, comment or close.
// @doc Stale-`ready` sweep (reads only): each ready issue's `file:line` cites against the tree, and the "ready over cap" row.
// @section runner
// @skill dispatcher
//
// Why (issue #5212, row D16 of docs/notes/ORCHESTRATION-REVIEW-2026-11-09.md): 115 of 150 open issues carried `ready`
// with a median age of 5.1 days, and only 24 were real unclaimed work. A `ready` issue is a claim about the tree on the
// day it was filed; this tool re-reads that claim so a person or agent `finding-verifier` judges a short list, not 122.
//
// What it can and cannot tell. A cite is a repository path, with an optional `:line` or `:line-line`, whose first segment
// exists at the repository root (so a URL or `and/or.x` is not one). Only a cite WITH a line number is a claim about
// existing code; a bare path that is absent is usually a file the issue proposes to add, so it is listed and never judged.
//   stale    every line-cite points at a missing file or past its end: nothing the issue cites is where it said
//   drifted  some do: hand the issue's rows to agent `finding-verifier` (`--issue <n>` prints them in its input format)
//   ok       every line-cite still lands inside its file (the text there may still have changed: that is the verifier's)
//   none     no line-cite to check
// A verdict here is evidence for a decision, never the decision: this tool closes nothing. Closing a `stale` issue is
// the caller's write, with the row quoted in the closing comment.
//
// The cap row is one line, the same on every surface: launchable `ready` units against PRs merged into the repository in
// the last `--days` (7). A unit is what one worker launch would take, by the launch rule (skill `dispatcher`): `ready`
// without `claimed`, `blocked`, `needs-decision`, `epic`, `tracking` or `needs-device` (no worker can do a tracker or
// a device step, #8022 m-a), not waiting on an open issue or PR its body names in `dependsOn: #<n>` (WAITING, #13441 B3, #16557), not reserved for another host by `lane:cursor|codex|grok|antigravity` (`RESERVED #n`, #10803), not a
// batch member, and with no open PR that closes it. Each one prints `LAUNCHABLE #n`
// (`--json`: `launchable: [{number, title}]`; `counts.launchable` stays the count).
//
// QUEUE HOLD (#7916 m8, #7517 phase 8, D6 A). The sweep reads the runner queue first (tools/ci/queue-depth.mjs
// `measure`). Above QUEUE_HOLD_LINUX queued Linux jobs it prints `= ready-sweep: hold …` FIRST (`--json`: `hold: true`):
// launch nothing, a wave launched into that queue only waits. The sweep still prints in full, so a hold never reads as
// "absent from the launchable list" (skill dispatcher step 2). An unreadable queue is a note, never a hold.
//
// STALE CLAIMS (`--claims [--hours 2]`, #8502 row 9: 21 claims older than 2 h with no PR in one day). For every open
// issue labelled `claimed` it reads the comments with open-pr's claim grammar (claimState: releases void, `m1 only`
// scopes) and prints one STALE-CLAIM row per live claim older than --hours whose issue no open PR names (`Closes`,
// `Fixes`, `Resolves` or `Refs #n`), and one LABEL-ONLY row for a `claimed` label with no live claim left. Still
// read-only: the orchestrator decides whether to release (`releases #<n> — <owner>`) after reading the owner's session.
//
// DEAD CLAIMS (`--sessions <list_sessions.json>`, retro 2026-12-08 r2 row 4: "0 launchable of 6 ready" twice while no
// worker lived on any of them, 91 min idle). A `ready` unit whose only bar is `claimed` is listed `LAUNCHABLE #n
// dead-claim` when no open PR names it and every live claim has affirmative terminal Claude evidence in the saved
// pages (or GitHub has no live claim left). The launch still posts `releases #<n> — <owner>` for each live claim first.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api as githubApi, REPO } from "./github-api.mjs";
import { getAll, labelsOf, batchMembers, linkedIssues } from "./lib/gh-rows.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { measure as measureQueue } from "./queue-depth.mjs";
import { claimState, refsIssue, pendingLaunch } from "./open-pr.mjs";
import { leaseOwnerKey } from "./lib/lease.mjs";
import { normalizeSessionBucket } from "./lib/roles.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CITE_RE = /(?<![\w/.@-])((?:\.?[A-Za-z_][\w.-]*\/)+[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,4}|[A-Za-z_][\w-]*\.(?:html|js|mjs|cjs|json|md|css))(?::(\d{1,6})(?:[-–](\d{1,6}))?)?(?![\w/])/g;
const has = (x, name) => labelsOf(x).includes(name);

/** The tree a cite is checked against: `exists(rel)` and `lines(rel)` (line count, or -1 when unreadable). */
export const diskTree = (root = ROOT) => ({
  exists: (rel) => fs.existsSync(path.join(root, rel)),
  lines: (rel) => { try { return fs.readFileSync(path.join(root, rel), "utf8").split("\n").length; } catch { return -1; } },
});

/** Every distinct `path[:line[-line]]` cite in an issue body whose first segment exists at the root. URLs are dropped
 *  first (a github.com link is not a cite). Order of first appearance. Pure given `tree`. */
export function citesOf(body, tree) {
  const text = String(body || "").replace(/<!--[\s\S]*?-->/g, "").replace(/https?:\/\/\S+/g, " ");
  const seen = new Map();
  for (const m of text.matchAll(CITE_RE)) {
    const file = m[1].replace(/^\.\//, "");
    if (!tree.exists(file.split("/")[0])) continue;
    const line = m[2] ? Number(m[2]) : null;
    const key = `${file}:${line ?? ""}`;
    if (!seen.has(key)) seen.set(key, { file, line });
  }
  return [...seen.values()];
}

/** One cite's state on the tree: `gone` (no such file), `past-end` (the line is beyond the file), `ok`, or `absent`
 *  (a bare path that is not there: listed, never judged). Pure given `tree`. */
export function citeState(cite, tree) {
  if (!tree.exists(cite.file)) return cite.line == null ? "absent" : "gone";
  if (cite.line == null) return "ok";
  const n = tree.lines(cite.file);
  return n >= 0 && cite.line > n ? "past-end" : "ok";
}

/** An issue's verdict (header of this file): { number, title, verdict, cites: [{ file, line, state }], bad, judged }. Pure. */
export function sweepIssue(issue, tree) {
  const cites = citesOf(issue.body, tree).map((c) => ({ ...c, state: citeState(c, tree) }));
  const judged = cites.filter((c) => c.line != null);
  const bad = judged.filter((c) => c.state !== "ok");
  const verdict = !judged.length ? "none" : bad.length === judged.length ? "stale" : bad.length ? "drifted" : "ok";
  return { number: issue.number, title: issue.title, verdict, cites, bad: bad.length, judged: judged.length };
}

/** Labels that keep a `ready` issue out of the launch list (skill `dispatcher` launch rule; #8022 m-a). */
export const LAUNCH_SKIP = ["claimed", "blocked", "needs-decision", "epic", "batched", "tracking", "needs-device"];

/** The other host an issue's `lane:<host>` label reserves it for (`lane:cursor`, `lane:codex`, `lane:grok`, `lane:antigravity`), else null:
 *  `lane:*` on an issue is a host reservation, so the Claude orchestrator never launches it (#10803; labels.md). Pure. */
export const laneReserved = (i) => labelsOf(i).map((l) => /^lane:([a-z]+)$/.exec(l)?.[1]).find((h) => h && h !== "claude") || null;

/** Game-ship paths before fleet tooling in launch order (#13309 A3 / #13316). */
export const GAME_PATH = /^(?:js|css)\/|^index\.html$|^sw\.js$/;
const ROW_SEV_RE = /\bsev:(high|med|low)\b/;
const SEV_RANK = { high: 3, med: 2, low: 1 };

/** The `sev:high|med|low` on one issue body, else null. Pure. */
export function rowSev(body) {
  const m = ROW_SEV_RE.exec(String(body || "").replace(/<!--[\s\S]*?-->/g, ""));
  return m ? m[1] : null;
}

/** Backticked repo paths named in a body (first token of each). Pure. */
export function pathsInBody(body) {
  const out = [];
  for (const m of String(body || "").matchAll(/`([^`]+)`/g)) {
    const p = m[1].replace(/^\.\//, "").split(/[\s,;(]+/)[0];
    if (p) out.push(p);
  }
  return out;
}

/** Whether any named path is game code (js/, css/, index.html, sw.js). Pure. */
export function touchesGame(body) {
  return pathsInBody(body).some((p) => GAME_PATH.test(p));
}

/** The highest member `sev` rank on a batch, or this issue's own `sev`, else 0. Pure given `byNum`. */
export function launchSevRank(issue, byNum) {
  if (has(issue, "batch")) {
    let max = 0;
    for (const n of batchMembers(issue.body)) max = Math.max(max, SEV_RANK[rowSev(byNum.get(n)?.body)] || 0);
    return max;
  }
  return SEV_RANK[rowSev(issue.body)] || 0;
}

/** Game before tooling: the batch issue plus every member body. Pure given `byNum`. */
export function launchTouchesGame(issue, byNum) {
  const bodies = [issue.body];
  if (has(issue, "batch")) for (const n of batchMembers(issue.body)) bodies.push(byNum.get(n)?.body);
  return bodies.some((b) => touchesGame(b));
}

/** Each open batch's members: member number → the batch issue that holds it. `issues` are the open ones. Pure. */
export const batchHolders = (issues) => new Map(issues.filter((b) => has(b, "batch"))
  .flatMap((b) => batchMembers(b.body).map((n) => [n, Number(b.number)])));

/** The issues open PRs name (linkedIssues): issue number → the number of a PR that names it. Pure. */
export const prLinks = (prs, repo = REPO) => new Map(prs.flatMap((p) => linkedIssues(p.body, repo).map((n) => [n, p.number])));
/** What takes a unit: { issue, pr } when an open PR names the issue or, for a batch, one of its members, else null.
 *  `links` from prLinks. codex-launch.mjs reads this same rule (#16557). Pure. */
export function takenBy(issue, links) {
  const n = [Number(issue.number), ...(has(issue, "batch") ? batchMembers(issue.body) : [])].find((x) => links.has(x));
  return n === undefined ? null : { issue: n, pr: links.get(n) };
}

const launchSortKey = (issue, byNum) => [
  has(issue, "priority") ? 1 : 0,
  launchSevRank(issue, byNum),
  launchTouchesGame(issue, byNum) ? 1 : 0,
  -(Date.parse(issue.created_at || "") || Number(issue.number) || 0),
];

/** The `ready` issues one worker launch each would take (the launch rule, skill `dispatcher`). `issues` and
 *  `prs` are the OPEN ones. Sorted: `priority`, highest member `sev`, game paths before tooling, oldest first (#13316).
 *  `reserved`: the units another host may launch instead, by the same rule (one `lane:<host>` label, not Claude's; #16371).
 *  Pure. */
export function launchableReady(issues, prs, repo = REPO, { reserved = false } = {}) {
  const mine = (i) => (reserved ? laneReserved(i) && labelsOf(i).filter((l) => l.startsWith("lane:")).length === 1 : !laneReserved(i));
  const member = batchHolders(issues);
  // `Refs #n` counts too: open-pr writes it for a batch member, whose PR closes nothing (#10649 1).
  const links = prLinks(prs, repo);
  const byNum = new Map(issues.map((i) => [Number(i.number), i]));
  const list = issues.filter((i) => !i.pull_request && has(i, "ready") && !LAUNCH_SKIP.some((l) => has(i, l))
    && mine(i) && !member.has(Number(i.number)) && !takenBy(i, links));
  return list.sort((a, b) => {
    const ka = launchSortKey(a, byNum), kb = launchSortKey(b, byNum);
    for (let i = 0; i < ka.length; i++) { const d = kb[i] - ka[i]; if (d) return d; }
    return Number(a.number) - Number(b.number);
  });
}

function claudeSession(owner) {
  const match = /^cloud:(session_[A-Za-z0-9]+)$/.exec(leaseOwnerKey(owner));
  return match?.[1];
}

const terminalStatus = /^(?:SESSION_STATUS_)?(?:archived|completed|failed)$/i;
function terminalSession(row) {
  return row.archived === true || [row.status, row.session_status, row.status_bucket]
    .some((status) => /^(?:SESSION_STATUS_(?:BUCKET_)?)?archived$/i.test(status || ""))
    || terminalStatus.test(normalizeSessionBucket(row.status_bucket) || row.session_status || row.status || "");
}

/** Read explicitly supplied pages. A final continuation or an unread page leaves the inventory incomplete. Pure
 *  given read. Bare arrays and envelopes without a paging flag can still supply positive row evidence. */
function savedSessions(files, read) {
  const rows = [], unread = [];
  let lastHasMore;
  for (const file of files) {
    try {
      const page = JSON.parse(read(file));
      const data = Array.isArray(page) ? page : page?.data ?? page?.sessions;
      if (!Array.isArray(data) || data.some((row) => !row || typeof row !== "object" || Array.isArray(row)))
        throw new Error("expected session rows");
      if (page.has_more !== undefined && typeof page.has_more !== "boolean") throw new Error("invalid has_more flag");
      rows.push(...data);
      lastHasMore = page.has_more ?? lastHasMore;
    } catch (error) {
      unread.push(`${file}: ${error.message}`);
    }
  }
  const completeness = unread.length || lastHasMore === true ? "incomplete" : lastHasMore === false ? "complete" : "unspecified";
  return { rows, evidence: { pages: files.length, rows: rows.length, completeness, unread } };
}

/** `claimed` + `ready` issues (each with `comments`) whose every live claim has affirmative terminal evidence.
 *  Missing, unrecognized or conflicting rows and non-Claude claims all leave the issue held.
 *  @returns {Map<number, string>} number → why. Pure. */
export function deadClaims({ issues, prs, sessions }) {
  const terminal = new Map();
  for (const row of sessions || []) {
    const ids = new Set([claudeSession(row.id), claudeSession(row.session_id)].filter(Boolean));
    const ended = ids.size === 1 && terminalSession(row);
    for (const id of ids) terminal.set(id, ended && terminal.get(id) !== false);
  }
  const named = (n) => prs.some((p) => refsIssue(p.body, n));
  const out = new Map();
  for (const i of issues) {
    if (i.pull_request || !has(i, "ready") || !has(i, "claimed") || named(i.number)) continue;
    if (LAUNCH_SKIP.some((l) => l !== "claimed" && has(i, l)) || laneReserved(i)) continue;
    const st = claimState(i.comments || [], i.number);
    const ids = st.live.map((c) => claudeSession(c.owner));
    if (ids.some((id) => terminal.get(id) !== true)) continue;
    out.set(Number(i.number), ids.length ? `terminal sessions: ${ids.join(", ")}` : "label only, no live claim");
  }
  return out;
}

/** The one cap line. `landed` is the count of PRs merged in the last `days`. Pure. */
export function readyCapRow({ ready, launchable, landed, days = 7 }) {
  return `ready ${launchable > landed ? "over" : "within"} cap: ${launchable} launchable of ${ready} ready vs ${landed} PRs landed in ${days} d`;
}

/** Queued (runner-queued, not lane-waiting) Linux jobs above which the sweep holds (#7916 m8). */
export const QUEUE_HOLD_LINUX = 100;

/** The queue verdict from a queue-depth `measure` snapshot: { hold, line }. A truncated count is a lower bound, so it
 *  still holds when that bound is over the line; an error or a missing count never holds. Pure. */
export function queueHold(snapshot) {
  const queued = snapshot?.linux?.queued;
  if (!snapshot || snapshot.error || !Number.isInteger(queued) || queued < 0)
    return { hold: false, line: `queue unread (${snapshot?.error || "no Linux queued count"}): no hold` };
  const n = snapshot.truncated ? `≥${queued}` : `${queued}`;
  return queued > QUEUE_HOLD_LINUX
    ? { hold: true, queued, line: `= ready-sweep: hold — ${n} queued Linux jobs > ${QUEUE_HOLD_LINUX}; launch nothing until the queue drains (the list below is for reading)` }
    : { hold: false, queued, line: `queue ok: ${n} queued Linux jobs ≤ ${QUEUE_HOLD_LINUX}` };
}

/** The rows agent `finding-verifier` takes (`file:line — claim`), for one swept issue: its line-cites, bad ones first. Pure. */
export function verifierRows(swept) {
  const rank = { gone: 0, "past-end": 1, ok: 2 };
  return swept.cites.filter((c) => c.line != null).sort((a, b) => rank[a.state] - rank[b.state])
    .map((c) => `${c.file}:${c.line} — issue #${swept.number} cites this line (${c.state === "ok" ? "still inside the file" : c.state}): ${String(swept.title).slice(0, 90)}`);
}

/** The whole sweep over open issues and PRs. Pure given `tree`. */
/** #13441 B3: the issue and PR numbers a body's `dependsOn: #a, #b` (or `Depends on: #a`) line names, in order. Pure. */
export function dependsOnIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/^[\s>*-]*\**(?:depends\s*on)\**\s*:?\**\s*((?:#\d{1,7}(?:\s*(?:,|and)\s*)?)+)/gim))
    for (const n of m[1].matchAll(/#(\d{1,7})/g)) if (!out.includes(Number(n[1]))) out.push(Number(n[1]));
  return out;
}
/** The named numbers still open: `open` holds the open issues' and PRs' numbers. Pure. */
export const openDeps = (deps, open) => deps.filter((n) => open.has(Number(n)));

export function sweep({ issues, prs, landed, days = 7, dead = new Map() }, tree) {
  const ready = issues.filter((i) => !i.pull_request && has(i, "ready"));
  const rows = ready.map((i) => sweepIssue(i, tree));
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  const member = batchHolders(issues);
  const units = [...launchableReady(issues, prs).map((i) => ({ number: Number(i.number), title: String(i.title || "") })),
    ...issues.filter((i) => dead.has(Number(i.number)) && !member.has(Number(i.number)))
      .map((i) => ({ number: Number(i.number), title: String(i.title || ""), deadClaim: dead.get(Number(i.number)) }))];
  // #13441 B3: a unit whose body names an open issue or PR in `dependsOn:` waits for it (WAITING), never counts as launchable.
  const open = new Set([...issues, ...prs].map((x) => Number(x.number))), body = new Map(issues.map((i) => [Number(i.number), i.body]));
  const waitOn = (n) => openDeps(dependsOnIn(body.get(n)), open);
  const waiting = units.map((u) => ({ ...u, waitOn: waitOn(u.number) })).filter((u) => u.waitOn.length);
  units.splice(0, units.length, ...units.filter((u) => !waiting.some((w) => w.number === u.number)));
  const launchable = units.length;
  // #16371: an unattended Codex launches from these rows, so the launch rule binds them too; one that waits is dropped.
  const reserved = launchableReady(issues, prs, REPO, { reserved: true }).filter((i) => !waitOn(Number(i.number)).length).map((i) => ({ number: Number(i.number), title: String(i.title || ""), host: laneReserved(i) }));
  return { rows, launchable: units, waiting, reserved, counts: { ready: ready.length, stale: count("stale"), drifted: count("drifted"), ok: count("ok"), none: count("none"), launchable, waiting: waiting.length, landed },
    cap: readyCapRow({ ready: ready.length, launchable, landed, days }) };
}

export function render(result) {
  const out = [];
  const badOf = (r) => r.cites.filter((c) => c.line != null && c.state !== "ok").map((c) => `${c.file}:${c.line} ${c.state}`);
  for (const v of ["stale", "drifted"]) for (const r of result.rows.filter((x) => x.verdict === v))
    out.push(`${v.toUpperCase()} #${r.number} ${r.bad}/${r.judged} line-cites: ${badOf(r).slice(0, 4).join("; ")}${r.bad > 4 ? "; …" : ""}  — ${String(r.title).slice(0, 70)}`);
  for (const u of result.launchable || []) out.push(`LAUNCHABLE #${u.number}${u.deadClaim ? ` dead-claim (${u.deadClaim}; post the release first)` : ""} — ${u.title.slice(0, 70)}`);
  for (const u of result.waiting || []) out.push(`WAITING #${u.number} on ${u.waitOn.map((n) => `#${n}`).join(", ")} (dependsOn: launch once closed or merged, or brief.mjs render --no-wait) — ${u.title.slice(0, 70)}`);
  for (const u of result.reserved || []) out.push(`RESERVED #${u.number} lane:${u.host} (that host launches it, not Claude) — ${u.title.slice(0, 70)}`);
  const c = result.counts;
  out.push(result.cap);
  out.push(`= ready-sweep: ${c.ready} ready, ${c.stale} stale, ${c.drifted} drifted, ${c.ok} ok, ${c.none} with no line-cite`);
  return out;
}

/** Stale claims: `issues` are the open `claimed` ones, each with its `comments`; `prs` the open PRs. A live claim
 *  older than `hours` on an issue no open PR names is stale; a `claimed` label with no live claim is label-only.
 *  A Codex launch claim still carrying its launch UUID is `unresolved-launch`, never stale: its worker may be running (#14153). Pure. */
export function staleClaims({ issues, prs, now, hours = 2 }) {
  const named = (n) => prs.some((p) => refsIssue(p.body, n));
  const rows = [];
  for (const i of issues) {
    const st = claimState(i.comments || [], i.number);
    if (!st.live.length) { rows.push({ kind: "label-only", number: i.number, title: i.title }); continue; }
    if (named(i.number)) continue;
    for (const c of st.live) {
      const age = (now - Date.parse(c.at || "")) / 36e5;
      if (Number.isFinite(age) && age > hours) rows.push({ kind: pendingLaunch(c.owner) ? "unresolved-launch" : "stale", number: i.number, title: i.title, owner: c.owner, members: c.members, ageH: Math.round(age * 10) / 10, url: c.url, live: st.live.length });
    }
  }
  return { rows, claimed: issues.length, stale: rows.filter((r) => r.kind === "stale").length, labelOnly: rows.filter((r) => r.kind === "label-only").length,
    unresolved: rows.filter((r) => r.kind === "unresolved-launch").length, hours };
}

export function renderClaims(r) {
  const out = r.rows.map((x) => x.kind === "unresolved-launch"
    ? `UNRESOLVED-LAUNCH #${x.number} ${x.owner} ${x.ageH} h, no receipt: never stale, find its Codex task before any release — ${String(x.title).slice(0, 70)}`
    : x.kind === "stale"
    ? `STALE-CLAIM #${x.number}${x.members.length ? ` m${x.members.join(",m")}` : ""} ${x.owner} ${x.ageH} h, no open PR names it — ${String(x.title).slice(0, 70)}`
    : `LABEL-ONLY #${x.number} carries \`claimed\` with no live claim comment — ${String(x.title).slice(0, 70)}`);
  out.push(`= ready-sweep --claims: ${r.claimed} claimed, ${r.stale} stale (> ${r.hours} h, no PR), ${r.labelOnly} label-only${r.unresolved ? `, ${r.unresolved} unresolved launch` : ""}`);
  return out;
}

// ---- I/O (GETs only) -------------------------------------------------------------------------------------------
const slim = (x) => ({ number: x.number, title: x.title, body: x.body || "", labels: labelsOf(x), pull_request: x.pull_request || null });
/** The search query for PRs landed on the deploy branch since `now - days`: a full UTC timestamp (a bare date widens
 *  the window by up to 24 h) and the deploy base, with `train/*` PRs left out — a train re-lands cars already
 *  counted (#13116 m1). Pure. */
export function landedQuery({ now, days = 7, repo = REPO, base = DEPLOY_BRANCH }) {
  const since = new Date(now - days * 864e5).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `repo:${repo} is:pr is:merged base:${base} -head:train/ merged:>=${since}`;
}

export function readSweepState({ api = githubApi, now = Date.now(), days = 7, repo = REPO } = {}) {
  const issues = getAll(api, "issues?state=open").filter((i) => !i.pull_request).map(slim);
  const prs = getAll(api, "pulls?state=open").map(slim);
  const r = api(`https://api.github.com/search/issues?q=${encodeURIComponent(landedQuery({ now, days, repo }))}&per_page=1`);
  if (r.error) throw new Error(`search merged PRs: ${r.error}`);
  return { issues, prs, landed: Number(r.json?.total_count) || 0, days };
}

const USAGE = `usage: node tools/ci/ready-sweep.mjs [--json] [--days <n>] [--now <iso>] [--sessions <list_sessions.json> ...]
       node tools/ci/ready-sweep.mjs --issue <n>
       node tools/ci/ready-sweep.mjs --claims [--hours <h>] [--json] [--now <iso>]
  (no flag)    reads GitHub (GETs only) and the checked-out tree; prints one STALE / DRIFTED line per issue whose
               file:line cites no longer land, one LAUNCHABLE #n line per launchable unit (a unit whose body's
               \`dependsOn: #<n>\` names an open issue or PR prints WAITING #n on it instead), the "ready over|within cap" row,
               and a "= ready-sweep:" verdict line (--json: the same, launchable as [{number, title}])
  --issue <n>  prints that issue's line-cites as agent finding-verifier input rows (file:line — claim), bad ones first
  --sessions <f> repeat for every saved list_sessions {mine:true} page; owner recovery requires terminal evidence
               for every live claim and no open PR. Unread or truncated pages leave owner recovery unresolved.
  --days <n>   the landing window for the cap row (default 7): PRs merged into the deploy branch in the last
               <n> x 24 h, train/* PRs left out
  --claims     open \`claimed\` issues: STALE-CLAIM per live claim older than --hours (default 2) that no open PR names,
               UNRESOLVED-LAUNCH instead for a Codex launch claim with no receipt yet (never stale),
               LABEL-ONLY per \`claimed\` label with no live claim; releases nothing
  Before the sweep it reads the runner queue (queue-depth.mjs): above ${QUEUE_HOLD_LINUX} queued Linux jobs it prints
               "= ready-sweep: hold …" first and launches nothing (--json: hold: true); the sweep still prints. Unreadable: a note.
  Writes nothing: no label, comment or close. Run it on the deploy tip; a stale checkout judges the wrong tree.
  --hours goes only with --claims; --claims takes none of --issue, --sessions, --days; --issue takes neither
               --sessions nor --days (each would be ignored: exit 2 says which)
  exit 0 = swept; 1 = usage; 2 = a flag the chosen mode would ignore; 3 = GitHub could not be read.`;

const BOOL_FLAGS = new Set(["--json", "--claims"]);
const VALUE_FLAGS = new Set(["--days", "--now", "--issue", "--hours", "--sessions"]);
/** The reason `argv` names a flag its mode would silently ignore (#13116 m2), else null. Pure. */
export function deadCombo(argv) {
  const on = (f) => argv.includes(f);
  if (on("--claims")) {
    const dead = ["--issue", "--sessions", "--days"].find(on);
    return dead ? `${dead} does nothing with --claims (it reads only claimed issues and open PRs)` : null;
  }
  if (on("--hours")) return "--hours needs --claims (it is the stale-claim age; the sweep ignores it)";
  if (on("--issue")) {
    const dead = ["--sessions", "--days"].find(on);
    return dead ? `${dead} does nothing with --issue (it prints that issue's line-cites only)` : null;
  }
  return null;
}

/** The first argument that is not a known flag (or a known flag's value), else null. Pure. */
export function unknownFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (BOOL_FLAGS.has(argv[i])) continue;
    if (VALUE_FLAGS.has(argv[i])) { i++; continue; }
    return argv[i];
  }
  return null;
}

export function main(argv, { api = githubApi, log = console.log, now = Date.now, tree = diskTree(), queue = () => measureQueue({ request: api }), read = (f) => fs.readFileSync(f, "utf8") } = {}) {
  exitIfHelp(argv, USAGE);
  // An unknown or misspelt flag is a usage error, never a silent full sweep (#10649 2).
  const unknown = unknownFlag(argv);
  if (unknown) { log(`ready-sweep: unknown argument ${unknown}`); log(USAGE); return 1; }
  const ignored = deadCombo(argv);
  if (ignored) { log(`ready-sweep: ${ignored}`); return 2; }
  const val = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const days = val("--days") === undefined ? 7 : Number(val("--days"));
  const when = val("--now") ? Date.parse(val("--now")) : now();
  const one = argv.includes("--issue") ? Number(val("--issue")) : null;
  if (!(days > 0) || !Number.isFinite(when) || (one !== null && !(one > 0))) { log(USAGE); return 1; }
  if (argv.includes("--claims")) {
    const hours = val("--hours") === undefined ? 2 : Number(val("--hours"));
    if (!(hours > 0)) { log(USAGE); return 1; }
    let r;
    try {
      const issues = getAll(api, "issues?state=open&labels=claimed").filter((i) => !i.pull_request)
        .map((i) => ({ ...slim(i), comments: getAll(api, `issues/${i.number}/comments`) }));
      r = staleClaims({ issues, prs: getAll(api, "pulls?state=open").map(slim), now: when, hours });
    } catch (e) { log(`ready-sweep --claims: ${e.message}`); return 3; }
    if (argv.includes("--json")) log(JSON.stringify(r, null, 2));
    else for (const line of renderClaims(r)) log(line);
    return 0;
  }
  if (one !== null) {
    const r = api(`issues/${one}`);
    if (r.error) { log(`ready-sweep: issues/${one}: ${r.error}`); return 3; }
    const swept = sweepIssue(slim(r.json), tree);
    for (const line of verifierRows(swept)) log(line);
    log(`= ready-sweep: #${one} ${swept.verdict}, ${swept.bad}/${swept.judged} line-cites do not land`);
    return 0;
  }
  const json = argv.includes("--json");
  const sessionFiles = argv.flatMap((arg, index) => arg === "--sessions" ? [argv[index + 1]] : []);
  if (sessionFiles.some((file) => !file || file.startsWith("--"))) { log(USAGE); return 1; }
  let q;
  try { q = queueHold(queue()); } catch (e) { q = queueHold({ error: e.message }); }
  let state;
  try { state = readSweepState({ api, now: when, days }); } catch (e) { log(`ready-sweep: ${e.message}`); return 3; }
  const held = state.issues.filter((i) => has(i, "ready") && has(i, "claimed"));
  let dead = new Map(), note = held.length ? `note: ${held.length} claimed ready unit(s) not judged (pass --sessions <list_sessions page> to list dead claims)` : "";
  let sessionEvidence;
  if (sessionFiles.length) {
    const { rows, evidence } = savedSessions(sessionFiles, read);
    sessionEvidence = evidence;
    try {
      const claimed = held.map((i) => ({ ...i, comments: getAll(api, `issues/${i.number}/comments`) }));
      dead = deadClaims({ issues: claimed, prs: state.prs, sessions: evidence.completeness === "incomplete" ? [] : rows });
      note = `claims judged against ${evidence.rows} session row(s) across ${evidence.pages} saved page(s) (${evidence.completeness}): ${dead.size} recoverable, ${held.length - dead.size} held`;
    } catch (e) { log(`ready-sweep --sessions: ${e.message}`); return 3; }
  }
  const result = { ...sweep({ ...state, dead }, tree), hold: q.hold, queue: q };
  if (json) log(JSON.stringify({ ...result, sessionEvidence }, null, 2));
  else {
    log(q.line);
    if (note) log(note);
    for (const warning of sessionEvidence?.unread || []) log(`unread session page: ${warning}`);
    for (const line of render(result)) log(line);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
