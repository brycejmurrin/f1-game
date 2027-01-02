#!/usr/bin/env node
/**
 * @doc Orchestrator status page: one HTML board of open PRs, changes to try, live sessions and what to launch now.
 * @section runner
 * @skill dispatcher
 *
 * Why (Bryce, 2026-11-30 ~10:40-10:50Z: "Yes, hourly"; "a section that breaks down what recent things have merged
 * that I should try"; "more session breakdown also when should we launch workers vs hunters vs gardeners"): the
 * orchestrator's overnight board lived only in its scratch/, so a successor or a dead container lost it. This is that
 * builder, committed. Skill `dispatcher` references/orchestrator-brief.md §Status page is the one home of when it is
 * rebuilt and published; this header says only how to run it.
 *
 *   node tools/ci/pr-board.mjs --json > scratch/orch/pr-board.json
 *   node tools/ci/status-board.mjs [--dir scratch/orch] [--out <file>]   # writes <dir>/status/board.html
 *   node tools/ci/status-board.mjs --since scratch/orch/board-rows.json    # the same, printing only rows changed since
 *                                                       # that snapshot (then rewritten), plus the admit line
 *
 * Every run first prints the status card (#13328, statusCard): `TRAIN …`, `BLOCKER …`, `NEXT … · asks N` (plus
 * `STALE <input>` past 40 min), the same three lines at the top of the page; with --since and nothing moved it adds
 * `unchanged since <time> Pacific` (the previous snapshot's time), which answers a repeat `/train`.
 *
 * Then publish the file with the Artifact tool (same file path, so the same URL; a successor passes `url`).
 *
 * Inputs in --dir (default scratch/orch): state.json (the orchestrator's: needs[], screens, orchestrator, rotation,
 * handoff, routines[], notes[]; required; optional `lineage` "<n>/8" from the newest ```orchestrator block and `ctx`,
 * the orchestrator's context in tokens, else its sessions.json row's ctx — #8019 B1/B2 print both), sessions.json (list_sessions rows with optional doing/ctx/model; the
 * sessions list only arrives through the claude-code-remote MCP, so the orchestrator saves it), pr-board.json
 * (`pr-board.mjs --json`), try-cache.json (read and rewritten: per merged PR its merge sha, files, changelog entries
 * and whether the deployed sha contains it). Read-only on GitHub: `gh api` GETs only (Pages runs, merged PRs, batch
 * issues, changelog fragments, compare). The page is a view; GitHub is the record.
 *
 * Spend (#1780 c7405520684 rank 9): a "Spend by role" row per Orchestrator, Sentinel and Workers (every other role),
 * from each session's saved cumulative cost: a sessions.json row's `cost`, else its `external_metadata.usage.cost_usd`
 * or `usage.cost_usd` (the get_session shape), plus optional costs.json in --dir: an array of get_session results or
 * `{id, cost, title?, tags?, updated_at?}` rows for sessions the live list no longer shows (archived workers, a rotated
 * orchestrator; a costs.json row wins over a sessions.json one). A session is Orchestrator when it is state.json's
 * `orchestrator` or one of `orchestrators` (the block chain), or its title or tags say orchestrator. The row counts
 * sessions with no saved cost as unpriced, never as $0, and prints state.json `quota` (the rate-limit status, e.g.
 * allowed_warning) beside it. Nothing reaches the API: the costs come from the claude-code-remote MCP, saved by the
 * orchestrator.
 *
 * Playbook size (#8019 D2): state.json `playbook: {comment, bytes}` (orch-restore.mjs writes it) names the living-playbook
 * mirror on #1780; collect() re-reads that comment's size, and the page and stderr warn when it is over
 * PLAYBOOK_MAX_BYTES (8 KB): stable rules belong in skill dispatcher references/orchestrator-brief.md, the mirror keeps
 * dated state only (a 35 KB mirror started each successor near 560k context on 2026-12-01).
 *
 * Readers (#8022 m-a, m-b): an unread tip waits instead of stopping; a conflicting PR (`mergeableState` dirty) counts
 * red; archived sessions never count as live owners; a failed GET is recorded and the footer prints every input's
 * age; a claimed batch whose claim `ready-sweep --claims` reads stale (or label-only) counts as launchable.
 *
 * Archive pass (#9173 F15: 19 hand-picked archive_session calls in one wave, and a correction turn for a miscount): stdout
 * ends with an `archive:` row naming each live, non-working worker session whose PR merged in the last 24 h (its title
 * `PR <n>`, an `apex:pr-<n>` tag, or the merged PR's Hand-off owner) or whose open PR sits at `land` (label or
 * `owner: landing …`) with that session as owner: it ended at land (steward §Land 4). The orchestrator, its block chain
 * and the sentinel are never listed. archive_session is still the orchestrator's act, one per row.
 *
 * Exits: 0 written (no state.json or pr-board.json only warns, before any GET: their sections are blank); 4 written,
 * but the open batch or merged list read failed: those counts print `?` (#15021 R26).
 */
import { snapshot, openLaunches } from "./codex-admission.mjs";
import { ghExec } from "../lib/gh-cli.mjs";
import { strictFlags } from "../lib/cli-args.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FRESH_ROOT_AT, isArchived, fleetRole } from "./lib/roles.mjs";
import { staleClaims } from "./ready-sweep.mjs";
import { OWNER_LEASE_QUIET_MIN, handoffLease, ownerLiveness } from "./lib/lease.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { POOL, batchGet } from "../lib/pr-snapshot.mjs";
import { labelWaits, mayWaitOnLabel } from "./land-stall.mjs";
import { isProtectedConfigPath } from "./merge-gate.mjs";
import { ownerSession, sessionDeath, sessionKey } from "./child-health.mjs";

/** Parallel GETs per collect() round (#13117 m2; #13684: twice pr-snapshot POOL, far under GitHub's 100 concurrent). */
export const TRY_CACHE_FETCH_CONCURRENCY = 2 * POOL;
/** Merged-search pages read in the first round (#13684: a 200-merge day is 3 pages; a page past the end is empty). */
export const MERGED_PREFETCH_PAGES = 3;

const REPO = "brycejmurrin/f1-game";
const BRANCH = DEPLOY_BRANCH;

/** The living-playbook mirror's ceiling (#8019 D2; orch-restore.mjs MIRROR_MAX_BYTES). */
export const PLAYBOOK_MAX_BYTES = 8192;
/** The over-size warning for state.playbook, else "". Pure. */
export function playbookWarning(playbook, max = PLAYBOOK_MAX_BYTES) {
  const b = Number(playbook?.bytes) || 0;
  return b > max ? `Playbook mirror is ${Math.round(b / 102.4) / 10} KB, over ${max / 1024} KB: move stable rules to skill dispatcher references/orchestrator-brief.md, keep the newest 24 h of dated state` : "";
}

/** HTML-escape any value (titles, notes and session names are untrusted text). */
/** Quarantine rows whose `expires` falls within `days` of `now` (inclusive UTC days), as one warning, else "". Pure.
 *  flaky-quarantine.test.mjs reds every commit made after the deadline; this gives the fix or delete PR two days. */
export function quarantineExpiryWarning(rows = [], now = Date.now(), days = 2) {
  const horizon = new Date(now + days * 864e5).toISOString().slice(0, 10);
  const due = (rows || []).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r?.expires || "") && r.expires <= horizon)
    .map((r) => `${String(r.spec).replace(/^tests\/specs\/|\.spec\.js$/g, "")} (expires ${r.expires})`);
  return due.length ? `quarantine rows due within ${days} days: ${due.join(", ")} — fix and delete, or renew on fresh failed-run evidence, before the commit after the deadline goes red (tests/data/flaky-quarantine.json)` : "";
}

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** An href only for https URLs; anything else (javascript:, data:, relative) becomes "#". */
export const safeUrl = (u) => /^https:\/\//.test(String(u || "")) ? esc(u) : "#";
const pt = (iso) => { if (!iso) return ""; try { return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return iso; } };
const ago = (iso, now) => { const m = Math.round((now - Date.parse(iso)) / 60000); return !isFinite(m) ? "" : m < 60 ? `${m} min ago` : `${Math.round(m / 6) / 10} h ago`; };
const pr = (n) => `<a href="https://github.com/${REPO}/pull/${Number(n)}">#${Number(n)}</a>`;
const iss = (n) => `<a href="https://github.com/${REPO}/issues/${Number(n)}">#${Number(n)}</a>`;

/** `New|Improved|Fixed|Removed: text` lines of a docs/changelog.d fragment → [{kind, text}]. */
export function parseChangelog(text) {
  const entries = [];
  for (const line of String(text || "").split("\n").map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(New|Improved|Fixed|Removed):\s*(.+)$/);
    if (m) entries.push({ kind: m[1], text: m[2] });
  }
  return entries;
}

const nice = (id) => id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
/** Where in the game a player tries a merge, from the files it touched (at most two hints). */
export function whereOf(files) {
  const w = []; const has = (re) => files.some((f) => re.test(f));
  const circ = [...new Set(files.map((f) => (f.match(/^js\/circuits\/(?:scenery\/)?([a-z0-9_]+)\.js$/) || [])[1]).filter(Boolean))];
  if (circ.length) w.push(circ.length > 4 ? `${circ.length} circuits (e.g. ${circ.slice(0, 3).map(nice).join(", ")})` : `Race at ${circ.map(nice).join(", ")}`);
  if (has(/^js\/(physics|car)\//)) w.push("Any race, assists off, to feel the handling");
  if (has(/^js\/race\//)) w.push("A full race weekend (pit stops, tyres, flags)");
  if (has(/^js\/(render|lighting|fx)\//) || has(/^assets\//)) w.push("On track: look at the scene, day and night");
  if (has(/^js\/camera\//)) w.push("Cycle the cameras, and watch a replay");
  if (has(/^js\/(ui|overlay)\//) || has(/^css\//) || has(/^index\.html$/)) w.push("Menus and the race HUD on the phone");
  if (has(/^js\/input\//)) w.push("Controls: touch, buttons and tilt steering");
  if (has(/^js\/audio\//)) w.push("With sound on");
  if (has(/^js\/career\//)) w.push("Career mode");
  if (has(/^js\/garage\//)) w.push("Garage and car studio");
  if (has(/^js\/net\//)) w.push("VS FRIEND (two devices)");
  if (has(/^js\/data\//)) w.push("Data Hub");
  if (has(/^js\/(editor|track)\//) && !circ.length) w.push("Any circuit; the track designer");
  if (has(/^js\/(perf|core)\//) || has(/^js\/game\.js$/)) w.push("A few races back to back on the phone (speed, recovery)");
  return w.length ? w.slice(0, 2).join(" · ") : "Anywhere in the game";
}

const KIND_ORDER = ["New", "Improved", "Fixed", "Removed"];
const isTrain = (t) => /^merge train/i.test(t.title);
/**
 * One card per distinct changelog entry. A merge train re-carries its members' fragments, so the member PR (not the
 * train) is credited: non-train merges are read first and the first claim of an entry's text wins. Sorted New,
 * Improved, Fixed, Removed, newest first within a kind. `tries`: [{n, title, at, entries, live, where}].
 */
export function dedupeTries(tries) {
  const seen = new Map();
  for (const t of tries.slice().sort((a, b) => isTrain(a) - isTrain(b))) for (const e of t.entries) if (!seen.has(e.text)) seen.set(e.text, { ...e, t });
  return [...seen.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || String(b.t.at).localeCompare(String(a.t.at)));
}

/** A session's role from its `apex:*` tags and title (the brief.mjs launch tags). Sentinel and Shepherd by tag prefix
 *  (lib/roles.mjs fleetRole, #10211: `apex:task-pr-sentinel-2`, `apex:task-pr-shepherd`). */
export function roleOf(x) {
  const t = (x.tags || []).join(" "); const tt = t + " " + (x.title || "");
  const fleet = fleetRole(x);
  if (fleet) return fleet;
  if (/task-ui-survey/.test(t)) return "Surveyor";
  if (/task-hunt|hunter/.test(tt)) return "Hunter";
  if (/task-plan|planner/.test(tt)) return "Planner";
  if (/task-arch|architect/.test(tt)) return "Architect";
  if (/gardener|task-garden/.test(tt)) return "Gardener";
  if (/apex:pr-/.test(t) || /^CONTINUE PR/.test(x.title || "")) return "PR owner";
  if (/apex:issue-/.test(t)) return "Worker";
  if (/apex:deploy-red/.test(t)) return "Fixer";
  return "Task";
}
/** Whether `owner` (a Hand-off owner line or merged PR owner) names session `sessionId` (#13117 m1: sessionKey, not substring). Pure. */
export function ownerMatchesSession(owner, sessionId) {
  const sid = ownerSession(owner);
  if (sid) return sessionKey(sid) === sessionKey(sessionId);
  return String(owner || "").includes(sessionId);
}

/** Drop try-cache keys outside the current merged-PR read window (#13117 m2). Pure. */
export function pruneTryCache(cache, mergedNumbers) {
  const keep = new Set((mergedNumbers || []).map((n) => Number(n)));
  for (const key of Object.keys(cache || {})) if (!keep.has(Number(key))) delete cache[key];
}

/** A docs/changelog.d fragment (not its README). */
const CHANGELOG_RE = /^docs\/changelog\.d\/(?!README).+\.md$/;
/** The contents read of a fragment at the PR's merge sha (the deploy branch when unknown). */
const fragmentPath = (f, mergeSha) => `repos/${REPO}/contents/${f}?ref=${mergeSha || BRANCH}`;
/** One merged PR's try-cache row (`ok` false when a read failed; not written). `base` is the branch it merged into
 *  (collect()'s one-compare live test). Pure. */
export function readTryCacheEntry(n, gh, pages, prjPrefetch = null) {
  const prj = prjPrefetch ?? gh(`repos/${REPO}/pulls/${n}`);
  const read = pages(`repos/${REPO}/pulls/${n}/files?per_page=100`, 30); // GitHub lists at most 3000 files
  let ok = prj != null && read.complete;
  const files = read.rows.filter((f) => f.status !== "removed").map((f) => f.filename);
  const entries = [];
  for (const f of files.filter((x) => CHANGELOG_RE.test(x))) {
    const raw = gh(fragmentPath(f, prj?.merge_commit_sha));
    if (raw == null) ok = false;
    entries.push(...parseChangelog(raw?.content ? Buffer.from(raw.content, "base64").toString("utf8") : ""));
  }
  return {
    ok,
    entry: { mergeSha: prj?.merge_commit_sha || null, base: prj?.base?.ref || null, files, entries, live: false, owner: handoffLease(prj?.body).owner || "" },
  };
}

/** #9173 F15: the live sessions done with their PR (merged, or ended at land), one { id, title, why } each. `merged`
 *  rows may carry `owner` (the merged PR's Hand-off owner line). Pure. */
export function archiveRows({ sessions = [], board = [], merged = [], state = {} } = {}) {
  const orch = new Set([state.orchestrator, ...(state.orchestrators || [])].filter(Boolean));
  const out = [];
  for (const x of sessions) {
    if (!x?.id || isArchived(x) || orch.has(x.id) || ["Sentinel", "Shepherd"].includes(roleOf(x)) || /orchestrator/i.test(`${x.title || ""} ${(x.tags || []).join(" ")}`)) continue;
    if (bucketOf(x) === "working") continue;
    const named = new Set([...String(x.title || "").matchAll(/\bPR\s*#?(\d+)/gi), ...(x.tags || []).join(" ").matchAll(/apex:pr-(\d+)/g)].map((m) => Number(m[1])));
    const why = [];
    for (const m of merged) if (named.has(Number(m.n)) || ownerMatchesSession(m.owner, x.id)) why.push(`#${Number(m.n)} merged`);
    for (const r of board) if (ownerMatchesSession(r.owner, x.id) && (r.land || /^landing\b/i.test(String(r.owner)))) why.push(`#${Number(r.number)} at land`);
    if (why.length) out.push({ id: x.id, title: String(x.title || ""), why: [...new Set(why)].join(", ") });
  }
  return out;
}
/** The stdout `archive:` row for archiveRows. Pure. */
export const archiveLine = (rows) => rows.length
  ? `archive: ${rows.length} — ${rows.map((r) => `${r.id} (${r.why})`).join("; ")} → archive_session each (log each act)`
  : "archive: none";

export const bucketOf = (x) => String(x.status_bucket || "").replace("SESSION_STATUS_BUCKET_", "").toLowerCase().replace(/_/g, " ") || "unknown";
export const isRed = (r) => r.ci === "failure" || r.suggest === "FIX" || r.mergeableState === "dirty" || (r.failing || []).length > 0;

/** A session's saved cumulative cost in USD, else null (row `cost`, or the get_session usage shapes). Pure. */
export function costOf(x) {
  const v = [x?.cost, x?.external_metadata?.usage?.cost_usd, x?.usage?.cost_usd].filter((n) => n != null && n !== "").map(Number).find((n) => Number.isFinite(n) && n >= 0);
  return v ?? null;
}
/** The spend bucket of a session: Orchestrator, Sentinel or Workers (every other role). Pure. */
export function spendRoleOf(x, state = {}) {
  const orch = new Set([state.orchestrator, ...(state.orchestrators || [])].filter(Boolean));
  if (orch.has(x.id) || /orchestrator/i.test([...(x.tags || []), x.title || ""].join(" "))) return "Orchestrator";
  return roleOf(x) === "Sentinel" ? "Sentinel" : "Workers";
}
export const SPEND_ROLES = Object.freeze(["Orchestrator", "Sentinel", "Workers"]);
/** Spend per role (#1780 c7405520684 rank 9) from sessions.json rows and costs.json rows (costs win by id): total,
 *  the part updated in the last 24 h, sessions priced and unpriced. Pure.
 *  @returns {{ role: string, total: number, day: number, priced: number, unpriced: number }[]} */
export function spendByRole({ sessions = [], costs = [], state = {}, now = Date.now() } = {}) {
  const byId = new Map();
  for (const x of [...(sessions || []), ...(costs || [])]) if (x && x.id) byId.set(x.id, { ...(byId.get(x.id) || {}), ...x });
  const rows = SPEND_ROLES.map((role) => ({ role, total: 0, day: 0, priced: 0, unpriced: 0 }));
  for (const x of byId.values()) {
    const r = rows[SPEND_ROLES.indexOf(spendRoleOf(x, state))];
    const c = costOf(x);
    if (c == null) { r.unpriced++; continue; }
    r.priced++; r.total += c;
    if (now - Date.parse(x.updated_at || "") <= 24 * 3600e3) r.day += c;
  }
  return rows;
}
const usd = (n) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
/** The spend table's rows plus a total row, HTML-escaped. Pure. */
export function spendRows(spend) {
  const all = spend.reduce((a, r) => ({ total: a.total + r.total, day: a.day + r.day, priced: a.priced + r.priced, unpriced: a.unpriced + r.unpriced }), { total: 0, day: 0, priced: 0, unpriced: 0 });
  return [...spend, { role: "All", ...all }].map((r) => `<tr><td>${r.role === "All" ? "<b>All</b>" : esc(r.role)}</td><td>${usd(r.day)}</td><td>${usd(r.total)}</td><td>${r.priced}</td><td>${r.unpriced ? `<span class="is-red">${r.unpriced}</span>` : "0"}</td></tr>`).join("");
}

/** The deploy tip's state from the newest pages.yml run: unknown | running | <conclusion>. */
export const tipStateOf = (tipRun) => !tipRun ? "unknown" : tipRun.status !== "completed" ? "running" : tipRun.conclusion;

/**
 * Merges per hour over the last `hours` (default 6) from collect()'s merged rows ({at}); merge-train PRs are left out:
 * a train and its members both read merged, and the members are the throughput. Pure.
 */
export function mergeRate(merged = [], now = Date.now(), hours = 6) {
  const from = now - hours * 3600e3;
  const n = (merged || []).filter((m) => !/^merge train\b/i.test(String(m.title || "")) && Date.parse(m.at) >= from && Date.parse(m.at) <= now).length;
  return n / hours;
}

/**
 * Launch admission (transcript review 2026-12-03 item 2, PR #8502: waves at 19:36–23:02Z merged 4 of 25 while the
 * queue held 18–28 at 5.4 merges/h): admit = clamp(round(2 h × R) − landQ − activeDrafts, 0, 5), where R is
 * mergeRate, landQ the ready+land PRs (not a `train/` branch, whose cars are already counted, #16727; not one waitsOnBryce, #16210: it holds no merge slot; `waiting` lists those) and activeDrafts the drafts whose lease is not `parked` (a park waits on Bryce
 * or another PR, so it holds no merge slot) and not quietDraft (#16210: nobody works on it; `skipped` lists those by
 * number). An empty pipe (landQ + activeDrafts = 0) admits at least 1, so a fleet
 * with no merges in 6 h can restart. `boardRead` false (pr-board.json missing or unreadable) gives admit null, printed
 * `admit ?`: an unread pipe is not an empty one (#14153); so do `mergedRead` false (the merged list GET failed or was
 * cut: no rate) and `boardStale` (pr-board.json older than CARD_STALE_MIN), #15021 R26/R27. Advice only: Bryce's own N wins. Pure.
 */
/** D-#13312 (#13312): the verdict line for hunters, surveyors and planners, which the queue level never launches. */
export const ON_REQUEST = "Hunters, surveyors, planners: on request (Bryce, or an orchestrator citing a signal: a tip red, a quarantined flaky test, phone telemetry; D-#13312); hunters and planners also from the night list, 22:00 to 07:00 Pacific (D-#16076)";
export const LAUNCH = Object.freeze({ admitHours: 2, admitMax: 5, inFlightMax: 10, huntBelow: 20, intakePause: 30 });
/** An owner value quietDraft can judge: none (`-`, `none`, `released …`, the template's unfilled `<host>:<…>`) or `<host>:<id>`. */
const READABLE_OWNER = /^(?:-$|<host>:|(?:none|released)\b|(?:landing\s+)?[a-z][a-z-]*:[\w-]+(?=\s|$))/i;
/**
 * True when nobody works on this draft (#16210: nine such drafts held `admit 0` for 1 h 40 min on 2026-12-31): its head
 * commit is at least OWNER_LEASE_QUIET_MIN old and its owner reads gone, by sessionDeath for a listed Claude session,
 * else by lib/lease.mjs ownerLiveness. Fails closed: a row, head time, comments, owner line or owner session that was
 * not read is no proof, nor is an owner line a newer adoption has not reached yet, so the draft still counts. `r.headAt` and `r.comments` come from collect(). Pure.
 */
export function quietDraft(r, { sessions = [], now = Date.now() } = {}) {
  const head = Date.parse(r?.headAt || "");
  if (!r?.draft || !r.owner || r.readError || r.ownershipReadError || r.lease === "unknown" || r.adoptedUnleased) return false;
  if (!READABLE_OWNER.test(r.owner) && !ownerSession(r.owner)) return false;
  if (/^<host>:/i.test(r.owner)) r = { ...r, owner: "-" };
  if (!Number.isFinite(head) || now - head < OWNER_LEASE_QUIET_MIN * 60e3 || !Array.isArray(r.comments)) return false;
  const id = ownerSession(r.owner);
  const row = id ? sessions.find((x) => x?.id && sessionKey(x.id) === sessionKey(id)) : null;
  if (sessionDeath(row)) return true;
  const sessionStatus = row && bucketOf(row) !== "unknown" ? bucketOf(row) : undefined;
  // ownerSession reads every Claude host spelling, leaseOwnerKey not all: hand ownerLiveness the canonical one.
  const owner = id && !/^(?:landing|released)\b/i.test(r.owner) ? `cloud:${id}` : r.owner;
  return ownerLiveness({ owner, until: r.leaseUntil, headAt: r.headAt, comments: r.comments, sessionStatus }, now).verdict === "gone";
}
/** land-stall still names Bryce on every config-ok wait (#16334 interim, while issue-labels refused the add). D-042:
 *  a routine path waits on the orchestrator; only a PROTECTED path waits on Bryce. Pure. */
export function remapConfigWait(w) {
  if (w?.label !== "config-ok") return w;
  return (w.files || []).some(isProtectedConfigPath) ? { ...w, who: "Bryce" } : { ...w, who: "orchestrator" };
}
/** Does this `land` PR wait on Bryce's own tap (land-stall labelWaits, set by collect as `r.labelWaits`)? An unread row
 *  is no proof, and a ratchet-raise, which the orchestrator adds, is no such wait: both still count. A routine
 *  config-ok wait is the orchestrator's (D-042) and keeps its slot. Pure. */
export const waitsOnBryce = (r) => (r?.labelWaits || []).some((w) => w.who === "Bryce");
/** `, 2 quiet drafts skipped: #1 #2`, then `, 1 land PR waiting on Bryce not counted: #3`; "" with none. Pure. */
const skippedNote = ({ skipped = [], waiting = [] }) => [[skipped, "quiet draft", "skipped"], [waiting, "land PR", "waiting on Bryce not counted"]]
  .map(([a, what, why]) => a.length ? `, ${a.length} ${what}${a.length === 1 ? "" : "s"} ${why}: ${a.map((n) => `#${n}`).join(" ")}` : "").join("");
export function admitOf({ board = [], sessions = [], reservations = 0, boardRead = true, mergedRead = true, boardStale = false, merged = [], now = Date.now() } = {}) {
  const rate = mergeRate(merged, now);
  // #16727 m1: a merge train lands the PRs it carries, and each car has its own row: counting both counts one fix twice.
  const landing = board.filter((r) => !r.draft && r.land && !String(r.branch || "").startsWith("train/"));
  const waiting = landing.filter(waitsOnBryce).map((r) => Number(r.number));
  const landQ = landing.length - waiting.length;
  const unparked = board.filter((r) => r.draft && r.lease !== "parked");
  const skipped = unparked.filter((r) => quietDraft(r, { sessions, now })).map((r) => Number(r.number));
  const activeDrafts = unparked.length - skipped.length;
  const raw = Math.round(LAUNCH.admitHours * rate) - landQ - activeDrafts;
  // #15021 R26/R27: a failed merged list is no merge rate, and a board past CARD_STALE_MIN is last hour's pipe.
  const capacity = !boardRead || !mergedRead || boardStale ? null : Math.max(landQ + activeDrafts === 0 ? 1 : 0, Math.min(LAUNCH.admitMax, raw));
  // reservations null = the Codex ledger is missing or unread: that stops Codex launches only (codex-launch.mjs needs the
  // `ledger <sha>` line); Claude and Cursor keep their number (#14153).
  const admit = capacity == null ? null : Math.max(0, capacity - (reservations || 0));
  return { admit, rate: Math.round(rate * 10) / 10, landQ, activeDrafts, skipped, waiting };
}

/**
 * What to launch now, as [["go"|"wait"|"stop", text]] — the §Launch precedence of the orchestrator brief applied to
 * this build's numbers: a non-green tip stops everything but its fixer; then a CONTINUE PR per red PR with no live
 * owner; then workers (at most admitOf's `admit`, fewer than 10 in flight, only for unclaimed batches); then a gardener
 * (under 20 open batches and no red); 30+ open batches is the intake pause. Hunters, surveyors and planners are never
 * proposed on queue level: they launch on request only (D-#13312, #13312).
 */
export function launchVerdict({ tipState, board = [], reservations = 0, boardRead = true, mergedRead = true, batchesRead = true, boardStale = false, batches = [], live = [], merged = [], now = Date.now() }) {
  const verdict = [];
  if (tipState !== "success") {
    verdict.push(tipState === "running" ? ["wait", "Hold launches until the deploy tip finishes building"]
      : tipState === "unknown" ? ["wait", "Deploy tip state unread (the pages.yml GET failed): hold launches until it reads"]
      : ["stop", "Deploy tip red: launch ONE fixer, nothing else"]);
    return verdict;
  }
  const sessions = new Map(live.filter((x) => ownerSession(x.id)).map((x) => [sessionKey(x.id), x]));
  const reds = board.filter(isRed);
  const drafts = board.filter((r) => r.draft);
  for (const r of reds) {
    const owner = String(r.owner || "").trim();
    const id = ownerSession(owner);
    const known = id && sessions.get(sessionKey(id));
    if (!owner || owner === "-" || /^(?:none|released)\b/i.test(owner) || sessionDeath(known)) {
      verdict.push(["go", `CONTINUE PR worker for #${r.number} (red, no live owner)`]);
    } else if (!known) {
      verdict.push(["wait", `PR #${r.number} is red and its owner is unverified; reconcile the current head and lease before dispatch`]);
    }
  }
  const unclaimed = batches.filter((b) => !b.claimed).length;
  const a = admitOf({ board, sessions: live, reservations, boardRead, mergedRead, boardStale, merged, now });
  const inFlight = Math.max(drafts.length - a.skipped.length, live.filter((x) => x.role === "Worker").length);
  const nW = Math.max(0, Math.min(a.admit, LAUNCH.inFlightMax - inFlight, unclaimed));
  const admitWhy = `admit ${a.admit} = round(${LAUNCH.admitHours} h × ${a.rate}/h) − ${a.landQ} landing − ${a.activeDrafts} active drafts` + (reservations ? ` − ${reservations} Codex reservation${reservations === 1 ? "" : "s"}` : "") + skippedNote(a);
  if (a.admit === null) verdict.push(["wait", `No new workers: admit ?, ${!boardRead ? "pr-board.json is missing or unreadable (node tools/ci/orch-restore.mjs writes it)" : boardStale ? `pr-board.json is over ${CARD_STALE_MIN} min old (node tools/ci/orch-restore.mjs rewrites it)` : "the merged list read failed (re-run)"}`]);
  else if (!batchesRead) verdict.push(["wait", "No new workers: the open batch list read failed (re-run)"]);
  else if (a.admit === 0) verdict.push(["wait", `No new workers: ${admitWhy}; only red-fix CONTINUE PRs and read-only TASKs`]);
  else if (nW > 0) verdict.push(["go", `Launch ${nW} batch worker${nW === 1 ? "" : "s"} (${admitWhy}; ${inFlight} in flight, ${unclaimed} unclaimed batches)`]);
  else verdict.push(["wait", unclaimed ? `Workers at the in-flight limit (${inFlight} of ${LAUNCH.inFlightMax})` : "No unclaimed batches for workers"]);
  if (!batchesRead) verdict.push(["wait", "Open batch count unread: no intake either"]);
  else if (batches.length >= LAUNCH.intakePause) verdict.push(["stop", `Intake pause: ${LAUNCH.intakePause}+ batches open, no hunters, gardeners or planners`]);
  else verdict.push(["wait", ON_REQUEST]);
  if (batchesRead && batches.length < LAUNCH.huntBelow && !reds.length) verdict.push(["go", "One gardener survey if none ran tonight"]);
  return verdict;
}

/** Adds data-l column labels to each `<table class="stack">` cell for the phone stack layout. */
export function labelStackTables(html) {
  return html.replace(/<table class="stack"><thead><tr>(.*?)<\/tr><\/thead><tbody>(.*?)<\/tbody>/gs, (m, head, body) => {
    const labels = [...head.matchAll(/<th>(.*?)<\/th>/g)].map((x) => x[1]);
    const b = body.replace(/<tr([^>]*)>(.*?)<\/tr>/gs, (mm, attrs, cells) => { let i = 0; return `<tr${attrs}>` + cells.replace(/<td([^>]*)>/g, (t, a) => `<td${a} data-l="${labels[i++] || ""}">`) + "</tr>"; });
    return `<table class="stack"><thead><tr>${head}</tr></thead><tbody>${b}</tbody>`;
  });
}

/**
 * The page from collected data; pure apart from formatting `now`. Model: {state, board, sessions, merged, batches,
 * tries, quietMerges, tipRun, deployedSha, since, now}.
 */
/**
 * The status card (#13328): TRAIN · BLOCKER · NEXT plus the open-asks count, the three lines Bryce's `/train` reads
 * first and the top of the page. `board`: pr-board rows (a `train/` branch is the train); `inputs`: collect()'s, any
 * input older than CARD_STALE_MIN (or missing) marks the card stale. Pure: returns
 * { train, blocker, next, asks, stale: [names], text }.
 */
export const CARD_STALE_MIN = 40;
export function statusCard({ state = {}, board = [], tipRun = null, inputs = [], now = Date.now() } = {}) {
  const tipState = tipStateOf(tipRun);
  const train = board.find((r) => String(r.branch || "").startsWith("train/"));
  const landQ = board.filter((r) => !r.draft && r.land && !String(r.branch || "").startsWith("train/"));
  const reds = board.filter((r) => isRed(r) && !String(r.branch || "").startsWith("train/"));
  const asks = (state.needs || []).length;
  const trainLine = train ? `train #${train.number} ci=${train.ci || "?"}${isRed(train) ? " RED" : ""}, ${landQ.length} land PR(s) queued`
    : `no open train, ${landQ.length} land PR(s) queued`;
  const blocker = tipState !== "success" && tipState !== "running" ? `deploy tip ${tipState}: landings paused (DEPLOY-RED fixer)`
    : train && isRed(train) ? `train #${train.number} red (node tools/ci/train-status.mjs names the car)`
      : reds.length ? `${reds.length} red PR(s), first #${reds[0].number}` : "none";
  const next = asks ? `${asks} ask(s) wait for you: /needs`
    : blocker !== "none" ? "orchestrator acts on the blocker; nothing for you"
      : landQ.length && !train ? "the next train forms from the land queue" : "nothing for you";
  const stale = inputs.filter((x) => x.name !== "GitHub" && (!x.at || now - (typeof x.at === "number" ? x.at : Date.parse(x.at)) > CARD_STALE_MIN * 60000)).map((x) => x.name);
  const text = [`TRAIN ${trainLine}`, `BLOCKER ${blocker}`, `NEXT ${next} · asks ${asks}${stale.length ? ` · STALE ${stale.join(",")}` : ""}`];
  return { train: trainLine, blocker, next, asks, stale, text };
}

export function renderBoard({ state = {}, board = [], reservations = 0, boardRead = true, mergedRead = true, batchesRead = true, boardStale = false, sessions = [], costs = [], merged = [], batches = [], tries = [], quietMerges = 0, tipRun = null, deployedSha = null, since = "", now = Date.now(), quarantine = [], inputs = [] }) {
  const tipState = tipStateOf(tipRun);
  const tipOk = tipState === "success";
  const cards = dedupeTries(tries);
  const seen = { size: cards.length };
  const tryCards = cards.map(({ kind, text, t }) => `<article class="try k-${esc(kind.toLowerCase())}"><div class="try-h"><span class="kind">${esc(kind)}</span><span class="${t.live ? "live" : "soon"}">${t.live ? "Live now" : "Deploying"}</span></div><p>${esc(text)}</p><p class="where"><b>Try it:</b> ${esc(t.where)}</p><p class="meta">${pr(t.n)} · merged ${esc(pt(t.at))}</p></article>`).join("");
  const liveCards = cards.filter((x) => x.t.live).length;

  const lane = (r) => r.draft ? "draft" : r.land ? "land" : "ready";
  const reds = board.filter(isRed);
  const landing = board.filter((r) => !r.draft && r.land && !isRed(r));
  const drafts = board.filter((r) => r.draft);
  const readyOnly = board.filter((r) => !r.draft && !r.land && !isRed(r));
  const live = sessions.map((x) => ({ ...x, role: roleOf(x), bucket: bucketOf(x) }));
  const ROLES = ["Worker", "PR owner", "Hunter", "Planner", "Gardener", "Architect", "Surveyor", "Sentinel", "Shepherd", "Fixer", "Task"];
  const verdict = launchVerdict({ tipState, board, reservations, boardRead, mergedRead, batchesRead, boardStale, batches, live, merged, now });
  const adm = admitOf({ board, sessions, reservations, boardRead, mergedRead, boardStale, merged, now });
  const needs = state.needs || [];
  const claimedN = batches.filter((b) => b.claimed).length;
  const card = statusCard({ state, board, tipRun, inputs, now });

  const headline = !tipRun ? "Deploy tip state unknown"
    : !tipOk ? (tipState === "running" ? "Deploy tip is building; landings wait for it" : "Deploy tip is red: landings paused, a fixer owns it")
    : reds.length ? `Tip green, ${landing.length} PR${landing.length === 1 ? "" : "s"} landing, ${reds.length} red with an owner`
    : `Tip green, ${landing.length} PR${landing.length === 1 ? "" : "s"} in the landing queue`;

  const figs = [
    ["Landing", landing.length, "ready + land, gate green"],
    ["Red", reds.length, "PRs with a failing head"],
    ["Drafts", drafts.length, "target 8–14"],
    ["Admit", adm.admit ?? "?", `${adm.rate} merges/h over 6 h`],
    ["Merged 24 h", mergedRead ? merged.length : "?", mergedRead ? "since " + pt(since) : "list read failed"],
    ["Open batches", batchesRead ? batches.length : "?", batchesRead ? `${claimedN} claimed, cap 30` : "list read failed"],
    ["Live sessions", live.length, `${live.filter((x) => x.bucket === "working").length} working`],
  ];

  const chip = (r) => `<a class="chip ${isRed(r) ? "red" : ""}" href="${safeUrl(r.url)}" title="${esc(r.title)}"><b>#${esc(r.number)}</b><span>${esc(String(r.title || "").slice(0, 46))}</span></a>`;
  const col = (name, rows, note) => `<div class="col"><h3>${name} <span class="n">${rows.length}</span></h3><p class="note">${note}</p>${rows.map(chip).join("") || '<p class="empty">none</p>'}</div>`;
  const mergedChips = merged.slice(0, 8).map((m) => `<a class="chip done" href="https://github.com/${REPO}/pull/${Number(m.n)}" title="${esc(m.title)}"><b>#${Number(m.n)}</b><span>${esc(String(m.title || "").slice(0, 46))}</span></a>`).join("");

  const prRows = board.map((r) => `<tr class="${isRed(r) ? "is-red" : ""}"><td>${pr(r.number)}</td><td class="t">${esc(r.title)}</td><td>${esc(lane(r))}</td><td>${esc(r.ci)}</td><td>${esc(r.gate)}</td><td class="t">${esc(r.why || "")}</td></tr>`).join("");
  const batchCells = batches.map((b) => `<a class="cell ${b.claimed ? "on" : ""}" href="https://github.com/${REPO}/issues/${Number(b.n)}" title="#${Number(b.n)} ${esc(b.title)}"></a>`).join("") + Array.from({ length: Math.max(0, 30 - batches.length) }, () => '<span class="cell free"></span>').join("");
  const batchRows = batches.map((b) => `<tr><td>${iss(b.n)}</td><td class="t">${esc(b.title)}</td><td>${esc(String(b.area || "").replace("area:", ""))}</td><td>${b.claimed ? "claimed" : b.staleClaim ? `open (stale claim: ${esc(b.staleClaim)})` : "open"}</td></tr>`).join("");
  const quiet = (x) => x.bucket === "working" && now - Date.parse(x.updated_at) > 45 * 60000;
  const cls = (b) => esc(b.replace(/ /g, "-"));
  const liveRows = live.slice().sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role)).map((x) => `<tr class="${quiet(x) || x.bucket === "failed" ? "is-red" : ""}"><td>${esc(x.role)}</td><td class="t">${esc(x.title)}</td><td><span class="dot b-${cls(x.bucket)}"></span>${esc(x.bucket)}</td><td class="t">${esc(x.doing || "")}</td><td>${esc(ago(x.created_at, now))}</td><td>${esc(ago(x.updated_at, now))}${quiet(x) ? " (quiet)" : ""}</td><td>${x.ctx ? Math.round(x.ctx / 1000) + "k" : "–"}</td><td>${esc(x.model || "")}</td></tr>`).join("");
  const roleCounts = ROLES.map((r) => [r, live.filter((x) => x.role === r)]).filter(([, l]) => l.length);
  const sessStrip = roleCounts.map(([r, l]) => `<div class="rc"><b>${l.length}</b><span>${esc(r)}${l.length === 1 ? "" : "s"}</span><div class="bar">${l.map((x) => `<i class="b-${cls(x.bucket)}" title="${esc(x.title)}"></i>`).join("")}</div></div>`).join("");
  const verdictRows = verdict.map(([k, t]) => `<li class="v-${k}"><b>${k === "go" ? "Launch" : k === "wait" ? "Wait" : "Stop"}</b>${esc(t)}</li>`).join("");
  const needRows = needs.map((x) => `<li><a href="${safeUrl(x.link)}">${esc(x.what)}</a><code>${esc(x.decision)}</code></li>`).join("");
  const scr = state.screens;
  const upd = esc(pt(new Date(now).toISOString()));
  const tipLine = tipRun ? `<a href="${safeUrl(tipRun.html_url)}">${esc(String(tipRun.head_sha).slice(0, 9))}</a> ${esc(tipState)}, ${esc(ago(tipRun.updated_at, now))}` : "unknown";

  const html = `<title>Apex Overnight Board</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
/* VOICE work: an ops board read on a phone at night and in the morning
   IDEA the pit wall timing board: every PR is a car moving draft → ready → land → merged
   PICTURE the four-column pit lane of PR chips, reds in orange, merged at the end
   COLOUR sky #4fb3e8 band, white, ink #10223a, orange #ff7a1a for reds; night #0b1726
   TYPE Outfit 600 display + Inter text
   LAYOUT band with finding and six figures, pit lane full width, then needs, tables; phone stacks columns */
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#0b1726);--ink:light-dark(#10223a,#e8f0f8);--mute:light-dark(#4a5d75,#9fb3c8);--sky:light-dark(#4fb3e8,#1d5f8a);--skyink:light-dark(#0b1f33,#f2f8fd);--line:light-dark(#d6e2ee,#24384f);--card:light-dark(#f2f8fd,#12233a);--hot:#ff7a1a;--ok:light-dark(#1d7a46,#5fd18f)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;margin:0;overflow-x:clip}
a{color:inherit}
.band{padding-block:clamp(24px,4vw,48px);padding-left:max(5vw,16px,env(safe-area-inset-left,0px));padding-right:max(5vw,16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1240px;margin:0 auto}
.top{background:var(--sky);color:var(--skyink);margin-top:calc(-1*env(safe-area-inset-top,0px));padding-top:calc(env(safe-area-inset-top,0px) + 32px)}
h1{font:600 clamp(30px,4.6vw,48px)/1.05 Outfit,Inter,sans-serif;letter-spacing:-.02em;margin:0 0 6px;max-width:22ch}
.sub{margin:0;font-size:15px}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5em,1fr));gap:2px;margin-top:22px;background:color-mix(in srgb,var(--skyink) 18%,transparent)}
.fig{background:var(--sky);padding:10px 12px 12px}
.fig b{display:block;font:600 clamp(30px,4vw,40px)/1 Outfit,Inter,sans-serif;font-variant-numeric:tabular-nums}
.fig span{display:block;font-size:14px;font-weight:600;margin-top:4px}
.fig small{display:block;font-size:13px;opacity:.85}
h2{font:600 26px/1.15 Outfit,Inter,sans-serif;letter-spacing:-.01em;margin:0 0 14px}
.pit{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.col{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px}
.col h3{font:600 17px/1.2 Outfit,Inter,sans-serif;margin:0;display:flex;justify-content:space-between}
.n{font-variant-numeric:tabular-nums}
.note{font-size:13px;color:var(--mute);margin:2px 0 10px}
.chip{display:flex;gap:8px;align-items:baseline;text-decoration:none;background:var(--bg);border:1px solid var(--line);border-left:4px solid var(--sky);border-radius:6px;padding:6px 8px;margin-bottom:6px;font-size:14px}
.chip b{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums}
.chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mute)}
.chip.red{border-left-color:var(--hot)}
.chip.done{border-left-color:var(--ok)}
.empty{font-size:14px;color:var(--mute);margin:0}
.needs{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.needs li{border-left:4px solid var(--hot);padding:8px 12px;background:var(--card);border-radius:0 6px 6px 0}
.needs code{display:block;margin-top:4px;font-size:14px;color:var(--mute);overflow-wrap:anywhere}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:left;font-weight:600;color:var(--mute);border-bottom:1px solid var(--ink);padding:6px 8px 6px 0}
td{border-bottom:1px solid var(--line);padding:7px 8px 7px 0;vertical-align:top;white-space:nowrap}
td.t{white-space:normal}
span.is-red{color:var(--hot);font-weight:600}
.card{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:12px}.card p{margin:2px 0;font-weight:600}.card p.is-red{color:var(--hot)}
tr.is-red td:first-child{box-shadow:inset 4px 0 var(--hot);padding-left:8px}
.mono{font-family:ui-monospace,monospace;font-size:13px}
.cells{display:grid;grid-template-columns:repeat(15,minmax(0,1fr));gap:4px;margin:0 0 14px;max-width:520px}
.cell{aspect-ratio:1;border-radius:3px;background:var(--sky);display:block}
.cell.on{background:var(--ink)}
.cell.free{background:transparent;border:1px dashed var(--line)}
.legend{font-size:13px;color:var(--mute);margin:0 0 12px}
.meta{font-size:14px;color:var(--mute)}
.meta li{margin-bottom:4px}
.shots{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.btn{display:inline-block;background:var(--ink);color:var(--bg);text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:600}
.rcs{display:grid;grid-template-columns:repeat(auto-fit,minmax(8.5em,1fr));gap:10px;margin-bottom:16px}
.rc{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
.rc b{font:600 28px/1 Outfit,Inter,sans-serif;display:block}
.rc span{font-size:14px;font-weight:600}
.bar{display:flex;gap:3px;margin-top:8px;flex-wrap:wrap}
.bar i{width:14px;height:8px;border-radius:2px;display:block}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}
.b-working{background:var(--sky)}.b-review-ready{background:var(--ok)}.b-blocked,.b-failed{background:var(--hot)}.b-completed,.b-unknown{background:var(--line)}
.legend2{font-size:13px;color:var(--mute);margin:-6px 0 14px;display:flex;gap:14px;flex-wrap:wrap}
.verdict{list-style:none;padding:0;margin:0 0 18px;display:grid;gap:8px}
.verdict li{padding:10px 12px;border-radius:6px;background:var(--card);border-left:4px solid var(--line);font-size:15px}
.verdict li b{display:inline-block;min-width:4.6em;font-weight:600}
.v-go{border-left-color:var(--ok)!important}.v-wait{border-left-color:var(--sky)!important}.v-stop{border-left-color:var(--hot)!important}
.policy td:first-child{font-weight:600}
.tries{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px}
.try{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--sky);border-radius:8px;padding:12px 14px;display:flex;flex-direction:column}
.try p{margin:6px 0 0;font-size:15px}
.try .where{font-size:14px}
.try .meta{margin-top:auto;padding-top:8px;font-size:13px;color:var(--mute)}
.try-h{display:flex;justify-content:space-between;align-items:center;gap:8px}
.kind{font:600 14px/1 Outfit,Inter,sans-serif}
.live,.soon{font-size:12px;font-weight:600;padding:3px 8px;border-radius:999px;white-space:nowrap}
.live{background:color-mix(in srgb,var(--ok) 18%,transparent);color:var(--ok)}
.soon{background:color-mix(in srgb,var(--sky) 22%,transparent)}
.k-new{border-top-color:var(--hot)}.k-improved{border-top-color:var(--sky)}.k-fixed{border-top-color:var(--ok)}.k-removed{border-top-color:var(--line)}
@media(max-width:1000px){.pit{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:720px){.two{grid-template-columns:minmax(0,1fr)}}
@media(max-width:600px){.pit{grid-template-columns:minmax(0,1fr)}table{font-size:13px}.stack thead{display:none}.stack tr{display:grid;padding-block:8px;border-bottom:1px solid var(--line)}.stack td{display:flex;justify-content:space-between;gap:12px;border:0;padding:2px 0;white-space:normal}.stack td::before{content:attr(data-l);color:var(--mute)}}
</style>

<header class="band top"><div class="wrap">
<div class="card" id="card">${card.text.map((l, i) => `<p${(i === 1 && card.blocker !== "none") || (i === 2 && card.stale.length) ? ' class="is-red"' : ""}>${esc(l)}</p>`).join("")}</div>
<h1>${esc(headline)}</h1>
<p class="sub">Updated ${upd} Pacific · deploy tip ${tipLine} · GitHub is the record; this page is a view of it.</p>
<div class="figs">${figs.map(([l, v, s]) => `<div class="fig"><b>${v}</b><span>${esc(l)}</span><small>${esc(s)}</small></div>`).join("")}</div>
</div></header>

<section class="band" id="pit"><div class="wrap">
<h2>Pit lane: where every open PR is</h2>
<div class="pit">
${col("Draft", drafts, "worker still building")}
${col("Ready", readyOnly, "flipped, no land label")}
${col("Red", reds, "failing head, owner fixing")}
${col("Landing", landing, "land.yml merges these")}
<div class="col"><h3>Merged <span class="n">${merged.length}</span></h3><p class="note">last 24 hours</p>${mergedChips || '<p class="empty">none yet</p>'}</div>
</div>
</div></section>

<section class="band" id="try" style="padding-top:0"><div class="wrap">
<h2>Try these: ${seen.size ? `${seen.size} player-facing changes from the last 24 h` : "nothing player-facing merged in the last 24 h"}</h2>
<p class="meta" style="margin:-8px 0 14px">${liveCards} of ${seen.size} are live on the site${deployedSha ? ` (deployed ${esc(String(deployedSha).slice(0, 9))})` : ""}; reload the app, twice if it is installed, to pick them up. ${quietMerges} other merges were tooling, tests or docs with nothing to try.</p>
<div class="tries">${tryCards}</div>
</div></section>

<section class="band" id="needs" style="padding-top:0"><div class="wrap two">
<div><h2>Needs Bryce (${needs.length})</h2><p class="meta" style="margin:-6px 0 12px">On your phone, in the GitHub app: a <b>config-ok</b> is the PR → Labels → tick config-ok (only on the head the item names; a later push voids it). A <b>decision</b> is a comment on the issue starting with <code>decision:</code>. Agents can't do either for you.</p>${needs.length ? `<ul class="needs">${needRows}</ul>` : '<p class="empty">Nothing waiting on you.</p>'}</div>
<div id="batches"><h2>Batches: ${batches.length} of 30 open</h2>
<div class="cells">${batchCells}</div>
<p class="legend">Dark: claimed by a worker. Blue: open. Dashed: free slot under the intake cap.</p>
</div>
</div></section>

<section class="band" id="prs" style="padding-top:0"><div class="wrap">
<h2>Open PRs</h2>
<div class="scroll"><table class="stack"><thead><tr><th>PR</th><th>Title</th><th>Lane</th><th>CI</th><th>Gate</th><th>Next</th></tr></thead><tbody>${prRows}</tbody></table></div>
</div></section>

<section class="band" id="sessions" style="padding-top:0"><div class="wrap">
<h2>Sessions: ${live.length} live</h2>
<div class="rcs">${sessStrip}</div>
<p class="legend2"><span><span class="dot b-working"></span>working</span><span><span class="dot b-review-ready"></span>waiting on CI or a merge</span><span><span class="dot b-blocked"></span>blocked, failed or quiet 45+ min</span></p>
<div class="scroll"><table class="stack"><thead><tr><th>Role</th><th>On</th><th>Status</th><th>Doing now</th><th>Started</th><th>Last activity</th><th>Context</th><th>Model</th></tr></thead><tbody>${liveRows}</tbody></table></div>
<h3 id="spend">Spend by role${state.quota ? ` · quota <span class="${/warning|rejected/i.test(state.quota) ? "is-red" : ""}">${esc(state.quota)}</span>` : ""}</h3>
<p class="meta">Saved cumulative session costs (sessions.json, costs.json); a session with no saved cost is unpriced, not free.</p>
<div class="scroll"><table class="stack"><thead><tr><th>Role</th><th>Last 24 h</th><th>All saved</th><th>Priced</th><th>Unpriced</th></tr></thead><tbody>${spendRows(spendByRole({ sessions, costs, state, now }))}</tbody></table></div>
</div></section>

<section class="band" id="launch" style="padding-top:0"><div class="wrap two">
<div><h2>What to launch now</h2><ul class="verdict">${verdictRows}</ul>
<p class="meta">Worked out from this page's numbers at build time. The :19 cycle launches; the :49 check only fixes reds.</p></div>
<div><h2>Launch rules</h2><div class="scroll"><table class="stack policy"><thead><tr><th>Session</th><th>Launch when</th><th>Limit</th></tr></thead><tbody>
<tr><td>Fixer</td><td class="t">The deploy tip is red. Everything else waits.</td><td>1</td></tr>
<tr><td>PR owner</td><td class="t">A PR is red or conflicting and its owner is archived.</td><td>1 per PR</td></tr>
<tr><td>Worker</td><td class="t">Tip green, an unclaimed batch whose merge-order deps have landed, and fewer than ${LAUNCH.inFlightMax} in flight (drafts plus workers still building).</td><td>${LAUNCH.admitMax} a cycle</td></tr>
<tr><td>Hunter</td><td class="t">On request: Bryce, or an orchestrator citing a signal (a tip red, a quarantined flaky test, phone telemetry), on a slice no recent hunt covered (D-#13312); or the night list (D-#16076).</td><td>On request, 2 a night</td></tr>
<tr><td>Gardener</td><td class="t">Fewer than ${LAUNCH.huntBelow} batches and nothing red: one structure survey. A carve only on Bryce's ready or decision.</td><td>1 a night</td></tr>
<tr><td>Architect</td><td class="t">A systemic problem shows up in more than one bug (tonight: cold start, landing speed). Read-only design review, ending in batch rows.</td><td>On request</td></tr>
<tr><td>Planner</td><td class="t">On request (D-#13312): Bryce, or an orchestrator citing a signal, for a named hunt staging issue; or the night list (D-#16076).</td><td>On request, 4 a night</td></tr>
<tr><td>Surveyor</td><td class="t">On request only (D-#13312): Bryce, or an orchestrator citing a signal (e.g. a UI PR merged since the last gallery).</td><td>On request</td></tr>
<tr><td>Nothing new</td><td class="t">${LAUNCH.intakePause}+ batches open (intake pause), or admit is 0: round(${LAUNCH.admitHours} h × merges/h) minus PRs landing and active drafts (a parked or quiet draft does not count, nor a land PR waiting on Bryce's PROTECTED config-ok).</td><td>–</td></tr>
</tbody></table></div></div>
</div></section>

<section class="band" id="batchlist" style="padding-top:0"><div class="wrap">
<details><summary><h2 style="display:inline">Open batch issues (${batches.length})</h2></summary>
<div class="scroll"><table class="stack"><thead><tr><th>Issue</th><th>Batch</th><th>Area</th><th>State</th></tr></thead><tbody>${batchRows}</tbody></table></div>
</details>
</div></section>

<section class="band" id="shots" style="padding-top:0"><div class="wrap">
<h2>Menus and HUD on the tip</h2>
${scr && scr.url ? `<div class="shots"><a class="btn" href="${safeUrl(scr.url)}">Open the screenshot gallery</a><span class="meta">${esc(scr.note || "")}</span></div>` : '<p class="empty">The survey worker is taking iPhone-size (852×393) shots of the tip; its gallery link appears here when it reports.</p>'}
</div></section>

<footer class="band" id="handoff" style="padding-top:0"><div class="wrap">
<h2>Orchestration</h2>
<ul class="meta">
<li>Orchestrator <span class="mono">${esc(state.orchestrator)}</span> · ${orchHealth(state, sessions)} · <a href="${safeUrl(state.rotation)}">rotation block</a> · <a href="${safeUrl(state.handoff)}">hand-off and playbook</a></li>
${(state.routines || []).map((r) => `<li>${esc(r.what)} ${esc(r.when)} · <span class="mono">${esc(r.id)}</span></li>`).join("")}
${(state.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}
${playbookWarning(state.playbook) ? `<li class="warn"><b>${esc(playbookWarning(state.playbook))}</b></li>` : ""}
${quarantineExpiryWarning(quarantine, now) ? `<li class="warn"><b>${esc(quarantineExpiryWarning(quarantine, now))}</b></li>` : ""}
${inputs.length ? `<li${inputs.some((x) => x.error || !x.at) ? ' class="warn"' : ""}>${esc(inputsLine(inputs, now))}</li>` : ""}
</ul>
</div></footer>
`;
  return labelStackTables(html);
}

/** The orchestrator's lineage depth and context; only the depth is flagged, at lib/roles.mjs FRESH_ROOT_AT (#8019 B1, B2). HTML-escaped. Pure. */
export function orchHealth(state, sessions = []) {
  const lin = /^(\d+)\s*\/\s*(\d+)$/.exec(String(state?.lineage || ""));
  const row = (sessions || []).find((x) => x && x.id === state?.orchestrator);
  const ctx = Number(state?.ctx ?? row?.ctx) || 0;
  const parts = [lin ? `lineage ${lin[1]}/${lin[2]}${Number(lin[1]) >= FRESH_ROOT_AT ? " (fresh root due)" : ""}` : "lineage ?",
    ctx ? `context ${Math.round(ctx / 1000)}k` : "context ?"];
  const hot = lin && Number(lin[1]) >= FRESH_ROOT_AT;
  return `<span${hot ? ' class="is-red"' : ""}>${esc(parts.join(" · "))}</span>`;
}
/**
 * Each input's age, one line: `Inputs: state.json 3 min ago · sessions.json missing · GitHub read now (2 failed: …)`.
 * `inputs`: [{name, at (ISO or ms, absent = missing), error}]. Pure.
 */
export function inputsLine(inputs = [], now = Date.now()) {
  const one = (x) => {
    const at = typeof x.at === "number" ? new Date(x.at).toISOString() : x.at;
    const age = !at ? "missing" : now - Date.parse(at) < 60000 ? "read now" : ago(at, now);
    return `${x.name} ${age}${x.error ? ` (${x.error})` : ""}`;
  };
  return `Inputs: ${inputs.map(one).join(" · ")}`;
}

/**
 * Batches with a stale claim freed (#8022 m-b): a `claimed` batch whose EVERY live claim `ready-sweep --claims`
 * reads STALE-CLAIM (older than its hours, no open PR names the issue; each row carries the issue's `live` count) or
 * whose label is LABEL-ONLY counts as unclaimed, so launchVerdict may launch it. One fresh claim keeps it claimed.
 * `claimRows`: staleClaims().rows. Pure.
 */
export function freeStaleClaims(batches = [], claimRows = []) {
  const stale = new Map();
  for (const r of claimRows || []) {
    if (r?.kind === "label-only") stale.set(Number(r.number), { why: ["label only"], n: Infinity, live: 0 });
    else if (r?.kind === "stale") {
      const s = stale.get(Number(r.number)) || { why: [], n: 0, live: Number(r.live) || 1 };
      s.why.push(`${r.owner} ${r.ageH} h`); s.n++; stale.set(Number(r.number), s);
    }
  }
  const freed = (b) => { const s = stale.get(Number(b.n)); return s && s.n >= s.live ? s.why.join(", ") : ""; };
  return batches.map((b) => b.claimed && freed(b) ? { ...b, claimed: false, staleClaim: freed(b) } : b);
}

/** spawnSync's default 1 MiB maxBuffer overflowed (ENOBUFS) on compare responses over a 100-merge day (#9072). */
export const GH_MAX_BUFFER = 64 * 1024 * 1024;
/** One `gh api` GET: the parsed JSON, or `{error}` (first stderr line) when it failed; collect() records each error. */
export const ghGet = (p) => {
  try { return JSON.parse(ghExec(["api", p], { stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: GH_MAX_BUFFER })); }
  catch (e) { return { error: String(e?.stderr || e?.message || "gh failed").trim().split("\n")[0].slice(0, 160) || "gh failed" }; }
};
/** A failed read from ghGet (or an injected gh): null, or an object whose only key is `error`. */
const failed = (r) => r == null || (typeof r === "object" && !Array.isArray(r) && typeof r.error === "string" && Object.keys(r).length === 1);
const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
/** A saved list: a bare array, or the `{data: [...]}` / `{sessions: [...]}` wrapper list_sessions returns (#9072; brief.mjs unwraps the same). */
export const rowsOf = (j) => Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.sessions) ? j.sessions : [];

/** The ahead-set compare's page cap (100 commits a page); a deploy lagging further falls back to per-PR compares. */
export const COMPARE_PAGES = 10;
/** The pages.yml runs read once for both the tip and the deployed sha (#13684 P5). */
export const RUNS_PER_PAGE = 20;
/** The default round reader: batchGet over api.github.com, Map(path → json) of the 200s only, or null (no token or curl). */
export function batchPaths(paths, { pool = TRY_CACHE_FETCH_CONCURRENCY, get = batchGet } = {}) {
  const urlOf = (p) => `https://api.github.com/${p}`;
  const got = get(paths.map(urlOf), { pool });
  if (!got) return null;
  const out = new Map();
  for (const p of paths) { const hit = got.get(urlOf(p)); if (hit && hit.json != null) out.set(p, hit.json); }
  return out;
}

/**
 * Whether each merged PR is live from ONE `compare/<deployedSha>...<deploy branch>` (#13684 P1): read after the merged
 * search, the tip holds every PR merged into the deploy branch, so such a PR is live unless its merge sha is among the
 * commits ahead of the deployed sha. `ahead`: Set of those shas, or null when the list was not read whole. A PR merged
 * into another base (a train member) or a cache row without `base` returns null: only a per-PR compare can tell. Pure.
 */
export function liveFromAhead(entry, ahead, deployedSha, branch = BRANCH) {
  if (!entry?.mergeSha || !deployedSha) return false;
  if (entry.mergeSha === deployedSha) return true;
  if (!ahead || entry.base !== branch) return null;
  return !ahead.has(entry.mergeSha);
}

/**
 * Everything the page shows, from --dir and GitHub GETs (`gh` is injectable). Rewrites try-cache.json.
 * #13684: the GETs go in rounds through `batch(paths)` (default batchPaths, only when `gh` is the real ghGet; an injected
 * `gh` alone reads one by one); a path a round missed falls back to `gh`, which records the error. Round 1: pages.yml
 * runs, the merged search's first MERGED_PREFETCH_PAGES pages and the batch search, open pulls, the playbook comment. Round 2: claimed-batch comments, the ahead-set
 * compare, each unparked draft's head commit, and per try-cache miss its pull and first files page. Round 3: the comments
 * of each draft whose head is an hour old (quietDraft, #16210), changelog fragments, compare pages past the
 * first, per-PR compares for rows the ahead set cannot decide.
 */
export function collect(dir, { gh: rawGh = ghGet, batch = rawGh === ghGet ? batchPaths : null, now = Date.now() } = {}) {
  const errors = [];
  const memo = new Map();
  const gh = (p) => {
    const r = memo.has(p) ? memo.get(p) : rawGh(p);
    memo.delete(p);
    if (!failed(r)) return r;
    errors.push(`${p.split("?")[0]}: ${r?.error || "no response"}`); return null;
  };
  /** One parallel round: fills the memo gh() reads first; a miss is read again by gh() alone. */
  const round = (paths) => {
    const want = [...new Set(paths.filter(Boolean))].filter((p) => !memo.has(p));
    if (!want.length || !batch) return;
    const got = batch(want);
    if (got) for (const [p, json] of got) if (!failed(json)) memo.set(p, json);
  };
  const state = readJson(path.join(dir, "state.json"), {}) || {};
  const boardJson = readJson(path.join(dir, "pr-board.json"), null);
  const boardRead = Array.isArray(boardJson?.rows) && boardJson.ok !== false; // ok: false is a failed board read, never an empty pipe
  const board = boardRead ? boardJson.rows : [];
  const sessions = rowsOf(readJson(path.join(dir, "sessions.json"), []));
  const costs = rowsOf(readJson(path.join(dir, "costs.json"), []));
  const since = new Date(now - 24 * 3600e3).toISOString().slice(0, 19) + "Z";
  const runsPath = `repos/${REPO}/actions/workflows/pages.yml/runs?branch=${BRANCH}&per_page=${RUNS_PER_PAGE}`;
  const mergedPath = `search/issues?q=${encodeURIComponent(`repo:${REPO} is:pr is:merged merged:>=${since}`)}&sort=updated&per_page=100`;
  const batchPath = `search/issues?q=${encodeURIComponent(`repo:${REPO} is:issue is:open label:batch`)}&sort=created&order=asc&per_page=100`;
  const openPath = `repos/${REPO}/pulls?state=open&per_page=100`;
  const playPath = state.playbook?.comment ? `repos/${REPO}/issues/comments/${Number(state.playbook.comment)}` : null;
  round([runsPath, ...Array.from({ length: MERGED_PREFETCH_PAGES }, (_, i) => `${mergedPath}&page=${i + 1}`), `${batchPath}&page=1`, openPath, playPath]);

  const runs = gh(runsPath)?.workflow_runs || [];
  const tipRun = runs[0] || null;
  // #11419 m2: every list read pages until a short page or total_count, so a 100+ day drops no row silently.
  const pages = (p, max = 10) => {
    const rows = [];
    for (let page = 1; page <= max; page++) {
      const r = gh(`${p}&page=${page}`);
      if (r == null) return { rows, complete: false };
      const items = Array.isArray(r) ? r : (r.items || []);
      rows.push(...items);
      if (items.length < 100 || (!Array.isArray(r) && rows.length >= (Number(r.total_count) || 0))) return { rows, complete: true };
    }
    errors.push(`${p.split("?")[0]}: truncated at ${rows.length} rows (${max} pages)`);
    return { rows, complete: false };
  };
  // #15021 R26: a failed or cut list is `complete: false`; main() prints `?` for it and exits 4, never a 0 count.
  const mergedList = pages(mergedPath), batchList = pages(batchPath);
  const merged = mergedList.rows
    .map((i) => ({ n: i.number, title: i.title, at: i.pull_request?.merged_at || i.closed_at }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const batchesRaw = batchList.rows
    .map((i) => ({ n: i.number, title: i.title.replace(/^batch:\s*/i, ""), claimed: i.labels.some((l) => l.name === "claimed"), area: (i.labels.find((l) => l.name.startsWith("area:")) || {}).name || "" }));
  const claimedRaw = batchesRaw.filter((b) => b.claimed);
  // The deployed sha: the newest successful run of the 20; past them (or a failed read) its own status=success read.
  const deployedSha = runs.find((r) => r.status === "completed" && r.conclusion === "success")?.head_sha
    || gh(`repos/${REPO}/actions/workflows/pages.yml/runs?branch=${BRANCH}&status=success&per_page=1`)?.workflow_runs?.[0]?.head_sha || null;
  const prs = claimedRaw.length ? gh(openPath) : null;
  const cachePath = path.join(dir, "try-cache.json");
  const cache = readJson(cachePath, {});
  pruneTryCache(cache, merged.map((m) => m.n));
  const misses = merged.filter((m) => !cache[m.n]).map((m) => m.n);
  const needLive = deployedSha && merged.some((m) => !cache[m.n] || (!cache[m.n].live && cache[m.n].mergeSha));
  const cmpPath = (page) => `repos/${REPO}/compare/${deployedSha}...${BRANCH}?per_page=100&page=${page}`;
  const freeable = Array.isArray(prs) && prs.length < 100; // a full page may hide the PR that names a batch: free nothing
  const commentsPath = (n) => `repos/${REPO}/issues/${n}/comments?per_page=100`;
  const drafts = board.filter((r) => r.draft && r.sha && r.lease !== "parked" && !r.readError);
  const headPath = (r) => `repos/${REPO}/git/commits/${r.sha}`;
  round([...drafts.map(headPath), ...(freeable ? claimedRaw.map((b) => commentsPath(b.n)) : []), needLive ? cmpPath(1) : null,
    ...misses.flatMap((n) => [`repos/${REPO}/pulls/${n}`, `repos/${REPO}/pulls/${n}/files?per_page=100&page=1`])]);

  // #8022 m-b: read each claimed batch's claim comments (ready-sweep --claims grammar) and free the stale ones.
  let batches = batchesRaw;
  if (freeable) {
    const issues = claimedRaw.map((b) => ({ number: b.n, title: b.title, comments: gh(commentsPath(b.n)) }))
      .filter((i) => Array.isArray(i.comments) && i.comments.length < 100); // a full page (oldest first) may hide a newer claim: such a batch stays claimed here; read it with ready-sweep --claims
    batches = freeStaleClaims(batchesRaw, staleClaims({ issues, prs: prs.map((p) => ({ number: p.number, body: p.body || "" })), now }).rows);
  }
  if (playPath) {
    const c = gh(playPath);
    if (c?.body != null) state.playbook = { ...state.playbook, bytes: Buffer.byteLength(String(c.body)) };
  }

  // Round 3: compare pages past the first, and each miss's changelog fragments (its first files page is read).
  const cmp1 = needLive ? gh(cmpPath(1)) : null;
  const cmpTotal = Number(cmp1?.total_commits ?? cmp1?.ahead_by) || 0;
  const cmpLast = Math.min(COMPARE_PAGES, Math.ceil(cmpTotal / 100));
  const pulls = new Map(misses.map((n) => [n, memo.get(`repos/${REPO}/pulls/${n}`)]).filter(([, j]) => j && !failed(j)));
  const fragPaths = misses.flatMap((n) => {
    const f = memo.get(`repos/${REPO}/pulls/${n}/files?per_page=100&page=1`);
    return Array.isArray(f) ? f.filter((x) => x.status !== "removed" && CHANGELOG_RE.test(x.filename))
      .map((x) => fragmentPath(x.filename, pulls.get(n)?.merge_commit_sha)) : [];
  });
  // #16210: what quietDraft reads. A failed or full (oldest-first) comments page stays unread: the draft then counts.
  for (const r of drafts) r.headAt = gh(headPath(r))?.committer?.date || null;
  const oldHeads = drafts.filter((r) => now - Date.parse(r.headAt || "") >= OWNER_LEASE_QUIET_MIN * 60e3);
  round([...oldHeads.map((r) => commentsPath(r.number)), ...Array.from({ length: Math.max(0, cmpLast - 1) }, (_, i) => cmpPath(i + 2)), ...fragPaths]);
  for (const r of oldHeads) {
    const c = gh(commentsPath(r.number));
    if (Array.isArray(c) && c.length < 100) r.comments = c;
  }
  // #16210: a `land` PR waiting on Bryce's tap holds no admit slot; an unread one keeps it.
  const maybe = board.filter((r) => r.land && !r.draft && !r.hold && r.trainCar == null && r.sha && !r.readError && mayWaitOnLabel(r.merge));
  round(maybe.flatMap((r) => [`repos/${REPO}/issues/${r.number}/labels?per_page=100`, `repos/${REPO}/pulls/${r.number}/files?per_page=100&page=1`]));
  const get = (p) => { const json = gh(`repos/${REPO}/${p}`); return json == null ? { error: "unread" } : { json }; };
  for (const r of maybe) {
    const labels = get(`issues/${r.number}/labels?per_page=100`);
    const w = labels.error ? labels : labelWaits({ number: r.number, head: { sha: r.sha, ref: r.branch }, labels: labels.json }, get);
    if (!w.error) r.labelWaits = w.waits.map(remapConfigWait);
  }
  let ahead = null;
  if (cmp1) {
    const shas = (cmp1.commits || []).map((c) => c.sha);
    let whole = cmpTotal <= COMPARE_PAGES * 100;
    for (let page = 2; whole && page <= cmpLast; page++) {
      const r = gh(cmpPath(page));
      if (!r) whole = false; else shas.push(...(r.commits || []).map((c) => c.sha));
    }
    if (whole && shas.length >= cmpTotal) ahead = new Set(shas);
  }

  const tries = [];
  let quietMerges = 0;
  const rows = [];
  for (const m of merged) {
    let c = cache[m.n];
    if (!c) {
      const read = readTryCacheEntry(m.n, gh, pages, pulls.get(m.n) ?? null);
      c = read.entry;
      // #11419 m1: a failed read is this run's row only; caching it would count the PR quiet forever.
      if (read.ok) cache[m.n] = c;
    }
    if (c.owner) m.owner = c.owner;
    rows.push([m, c]);
  }
  // A row the ahead set cannot decide keeps its per-PR compare, pooled in one round (per_page=1: #9072's buffer).
  const prCmp = (c) => `repos/${REPO}/compare/${c.mergeSha}...${deployedSha}?per_page=1`;
  const undecided = rows.filter(([, c]) => !c.live && c.mergeSha && deployedSha && liveFromAhead(c, ahead, deployedSha) == null);
  round(undecided.map(([, c]) => prCmp(c)));
  for (const [m, c] of rows) {
    if (!c.live && c.mergeSha && deployedSha) {
      const v = liveFromAhead(c, ahead, deployedSha);
      if (v != null) c.live = v;
      else { const cmp = gh(prCmp(c)); c.live = !!cmp && (cmp.status === "ahead" || cmp.status === "identical"); }
    }
    if (c.entries.length) tries.push({ ...m, ...c, where: whereOf(c.files) }); else quietMerges++;
  }
  try { fs.writeFileSync(cachePath, JSON.stringify(cache)); } catch {}
  const quarantine = readJson(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "data", "flaky-quarantine.json"), {}).quarantine || [];
  const inputs = [...["state.json", "sessions.json", "pr-board.json"].map((name) => ({ name, at: mtimeOf(path.join(dir, name)) })),
    { name: "GitHub", at: now, error: errors.length ? `${errors.length} GET${errors.length === 1 ? "" : "s"} failed: ${errors.slice(0, 2).join("; ")}${errors.length > 2 ? "; …" : ""}` : "" }];
  // #15021 R27: admit from a pr-board.json older than CARD_STALE_MIN is last hour's landing and draft count.
  const boardAt = inputs.find((x) => x.name === "pr-board.json")?.at;
  const boardStale = boardRead && !!boardAt && now - boardAt > CARD_STALE_MIN * 60000;
  return { state, board, boardRead, boardStale, mergedRead: mergedList.complete, batchesRead: batchList.complete, sessions, costs, merged, batches, tries, quietMerges, tipRun, deployedSha, since, now, quarantine, inputs };
}

/* --since <file> (#9551 m3): an orchestrator rotation re-ran the board 3x and re-read every row each time. The
 * snapshot is {key: state} per row (PRs, batches, sessions); the file is the previous run's snapshot, rewritten
 * with this run's, so each call prints only what moved since the last one. */
const prState = (r) => `${r.draft ? "draft" : r.land ? "land" : "ready"} ci=${r.ci || "?"}${isRed(r) ? " red" : ""}`;
/** model → {"#<n>": state, "batch #<n>": state, "session <id>": state}. Pure. */
export function boardSnapshot({ board = [], batches = [], sessions = [], card = null } = {}) {
  const snap = {};
  if (card) snap.card = card.text.join(" | ");
  for (const r of board) snap[`#${r.number}`] = `${prState(r)} · ${String(r.title || "").slice(0, 60)}`;
  for (const b of batches) snap[`batch #${b.n}`] = `${b.claimed ? "claimed" : "open"} · ${String(b.title || "").slice(0, 60)}`;
  for (const x of sessions) if (x?.id) snap[`session ${x.id}`] = `${bucketOf(x)} · ${String(x.title || "").slice(0, 60)}`;
  return snap;
}
/** Rows whose state differs between two snapshots, as printable lines: `+` new, `~` changed, `-` gone. Pure. */
export function changedRows(prev = {}, next = {}) {
  const out = [];
  for (const [k, v] of Object.entries(next)) {
    if (!(k in prev)) out.push(`+ ${k} ${v}`);
    else if (prev[k] !== v) out.push(`~ ${k} ${prev[k]} -> ${v}`);
  }
  for (const [k, v] of Object.entries(prev)) if (!(k in next)) out.push(`- ${k} ${v}`);
  return out;
}

const USAGE = "usage: node tools/ci/status-board.mjs [--dir scratch/orch] [--out <dir>/status/board.html] [--since <snapshot.json>] [--codex-snapshot]\n"
  + "  --since <file>  print only rows (PRs, batches, sessions) whose state changed since the snapshot in <file>, plus the admit line;\n"
  + "                  then rewrite <file> with this run's snapshot (a missing file counts every row as new)\n"
  + "  --codex-snapshot  also print \`ledger <sha>\`, the admission ledger tip this admit was computed from (codex-launch.mjs)";

/** Codex launches that still use a slot: open on the ledger, with no open PR of their own on this board. Pure. */
export function uncovered(ledger, board) {
  return openLaunches(ledger).filter(l => !(l.state === "delivered" && l.task && board.some(r =>
    !r.readError && !r.ownershipReadError && r.owner === "codex:" + l.task &&
    r.branch?.startsWith("codex/") && r.closes?.includes(l.issue)))).length;
}

export function main(argv, { gh, now, admission = snapshot, log = console.log, warn = console.error } = {}) {
  const { flag: flags } = strictFlags(argv, ["--dir", "--out", "--since", "--codex-snapshot"], USAGE, { exit: (c) => { throw Object.assign(new Error("exit"), { exitCode: c }); } });
  const dir = flags("--dir") || path.join("scratch", "orch");
  const out = flags("--out") || path.join(dir, "status", "board.html");
  const since = flags("--since");
  // No state.json degrades (surface audit S17): the page builds without Needs, lineage and quota, and says so.
  if (!fs.existsSync(path.join(dir, "state.json"))) warn(`status-board: warning: no ${path.join(dir, "state.json")} (the orchestrator's state file; node tools/ci/orch-restore.mjs writes it): Needs, lineage and quota are blank`);
  // Before collect(), whose GitHub GETs can outlast a 2-minute foreground call (skill-audit 2026-12-14): without the
  // board, admitOf() has no landing or draft count, so it prints `admit ?` and codex-launch.mjs refuses.
  if (!fs.existsSync(path.join(dir, "pr-board.json"))) warn(`status-board: warning: no ${path.join(dir, "pr-board.json")} (node tools/ci/orch-restore.mjs, or node tools/ci/pr-board.mjs --json > it, writes it): no open PRs, and admit reads ?`);
  const model = collect(dir, { ...(gh ? { gh } : {}), ...(now != null ? { now } : {}) });
  try {
    const { ledger, tip } = admission();
    model.reservations = uncovered(ledger, model.board);
    if (argv.includes("--codex-snapshot")) log("ledger " + tip);
  } catch (e) {
    model.reservations = null;
    warn("status-board: " + e.message);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderBoard(model));
  const pw = playbookWarning(model.state.playbook);
  if (pw) warn(`status-board: warning: ${pw}`);
  const qw = quarantineExpiryWarning(model.quarantine, model.now);
  if (qw) warn(`status-board: warning: ${qw}`);
  if ((model.inputs || []).some((x) => x.error || !x.at)) warn(`status-board: warning: ${inputsLine(model.inputs, model.now)}`);
  const adm = admitOf(model);
  // #15021 R26: a failed batch or merged list is `?` on stdout and exit 4, never `0 batches` at exit 0.
  const listsRead = model.batchesRead && model.mergedRead;
  if (!listsRead) log(`= status-board: ${[!model.batchesRead && "open batch list", !model.mergedRead && "merged list"].filter(Boolean).join(" and ")} unread (GET failed or cut): counts print ?, exit 4; re-run`);
  const boardFile = path.join(dir, "pr-board.json");
  const admitLine = !model.boardRead ? `admit ? (${boardFile} is missing or unreadable: landing and active drafts unknown)`
    : model.boardStale ? `admit ? (${boardFile} is over ${CARD_STALE_MIN} min old: node tools/ci/orch-restore.mjs rewrites it)`
    : adm.admit === null ? "admit ? (the merged list read failed: merge rate unknown; re-run)"
    : `admit ${adm.admit} (${adm.rate} merges/h over 6 h, ${adm.landQ} landing, ${adm.activeDrafts} active drafts${model.reservations ? `, ${model.reservations} Codex reserved` : ""}${skippedNote(adm)})`;
  const admitLines = [admitLine, ...(model.reservations === null ? ["codex admit ? (admission ledger missing or unread): no Codex launch; Claude and Cursor use the admit line"] : [])];
  if (since) {
    const prev = readJson(since, {}) || {};
    const card = statusCard(model);
    const next = boardSnapshot({ ...model, card });
    const rows = changedRows(prev, next);
    const prevAt = mtimeOf(since);
    for (const l of card.text) log(l);
    if (!rows.length && prevAt) log(`unchanged since ${pt(new Date(prevAt).toISOString())} Pacific`);
    log(`${out}: ${rows.length} changed row${rows.length === 1 ? "" : "s"} since ${since}, tip ${tipStateOf(model.tipRun)}`);
    for (const r of rows) log(r);
    for (const l of admitLines) log(l);
    fs.mkdirSync(path.dirname(path.resolve(since)), { recursive: true });
    fs.writeFileSync(since, JSON.stringify(next, null, 1));
    return listsRead ? 0 : 4;
  }
  for (const l of statusCard(model).text) log(l);
  log(`${out}: ${model.board.length} PRs, ${model.batchesRead ? model.batches.length : "?"} batches, ${model.mergedRead ? model.merged.length : "?"} merged 24h, tip ${tipStateOf(model.tipRun)}`);
  for (const l of admitLines) log(l);
  log(archiveLine(archiveRows(model)));
  return listsRead ? 0 : 4;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { if (e?.exitCode == null) throw e; process.exitCode = e.exitCode; }
}
