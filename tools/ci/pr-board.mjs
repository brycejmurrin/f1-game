#!/usr/bin/env node
/**
 * @doc One read-only table of every open PR into the deploy branch, with a SUGGESTION per row for a Claude-run CI Watch.
 * @section runner
 * @skill steward
 *
 * CI Watch (AGENTS.md §Coordination) needs five facts per PR before it may act:
 * draft or ready, mergeable_state, whether auto-merge is armed and with which
 * method, the newest `ci.yml` state on the head sha, the ready-gate verdict
 * (READY: the `Structural guards` check-run, read through ready-gate.mjs's own
 * guardsVerdict) and the merge-gate verdict (MERGE: the `gate` commit status land.yml posts, the check the
 * ruleset requires; lib/merge-status.mjs, #7837 F1). This gathers them with GET requests only and prints one table;
 * the `ci-watch` skill turns each SUGGESTION into a GitHub MCP call. The tool
 * itself never writes: it has no way to issue anything but a GET.
 *
 * SUGGESTION, first match wins (AGENTS.md MERGE-COMMIT-ONLY, 2026-10-13; landing per skill `steward` §Land, 2026-10-27):
 *   FOREIGN-ARM  auto-merge armed with a method other than MERGE (squash, rebase)
 *   SYNC         mergeable_state dirty (merge conflict with the deploy branch)
 *   FIX          ci.yml failed on the head, or the Structural guards check failed
 *   RETRIGGER    labelled `land`, not armed, no ci.yml run live on the head and no CI credit: merge-gate's own ci row
 *                (ciVerdict: a successful `CI` check-run from ci.yml on the head; a draft run posts only `CI (draft
 *                fast tier)`) fails, so every train screen discards it ("no CI credit") and NONE hid it for 16 h
 *                (#8259, #8263; CI review #8353 row 1) → start the ready run (re-flip or a fresh push). Not
 *                fullTier: a docs-only ready run has a green `CI` and no browser legs, and trains take it.
 *   NONE         armed (MERGE), or labelled `land`: land.yml gates and arms it, the ruleset merges. NONE is not
 *                "fine": --brief flags the MERGE gate STALE (passed/waiting > 45 min, or measured on a moved tip),
 *                REFUSED <rows>, ARM-RACE (passed, unarmed > 5 min) or CLEAN-UNARMED (passed, clean, unarmed > 30 min or
 *                on a moved tip) or STALE-GATE <age> (the gate is parked behind a train, none open that long; land-stall.mjs) on
 *                these rows (#7837: 34 hid behind NONE)
 *   LAND         ready, Structural guards passed, ci.yml completed with success on
 *                the head plus full-tier job evidence, no `hold` label, Plan
 *                closed, no `land` label yet → add `land`
 *   READY        draft, ci.yml completed+success, Structural guards passed,
 *                no `hold` label, Plan closed
 *   WAIT         anything else: ci queued/running/absent, gate pending/absent, the
 *                `hold` label, Plan items open
 * Sessions never arm or merge (land.yml does), so there is no ARM suggestion and no armed-PR cap (review M6,
 * 2026-10-27). The veto is the `hold` LABEL (AGENTS.md §Coordination; merge-gate's hold row); a body line
 * `MERGE-HOLD:` is legacy and only DISPLAYED ("(MERGE-HOLD: legacy)"): merge-gate ignores it, so it vetoes nothing.
 * LAND and READY never fire on a row ready-gate.mjs --pr would refuse (plan-open) (#2737, 2026-10-18).
 * There is no ready-PR cap: since 2026-10-16 (CI/CD review #2333 finding 7)
 * GitHub's own `queue: max` lanes bound the browser legs; the cap tool was
 * deleted in #3013. STATE reads `ready+land` for a PR labelled `land`. The
 * PLAN column is ready-gate.mjs's planVerdict of the PR body: done/items, or "-"
 * for a body with no ## Plan checklist (AGENTS.md rule 12).
 * LANE is the PR's `lane:<host>` label and OWNER the `owner:` line of the body's ```handoff block (skill `steward` §Open).
 * LEASE reads that line's `until <ISO>` (skill `steward` §Lane 3, the owner lease, #5847): `live` until then, `lapsed`
 * after, `parked` while the PR carries `needs-decision` or `blocked` (up to PARK_GRACE_HOURS past the until-time),
 * `none` with no owner or `owner: none`, `open` for an owner line with no until-time, `landing` for `owner: landing …`
 * or a `land` PR (`lapsed` once its until-time has passed, #7837 F2), `released` for `owner: released …` or a `releases PR #<n>` comment newer than every adoption
 * (lib/lease.mjs, #7050). ADOPTED counts the distinct
 * sessions in the PR's `adopts PR #<n> — <host>:<session>` comments (lib/gh-rows.mjs ADOPT_RE); CHURN_ADOPTIONS or more
 * flags the row `churn` (#5303, #5296, #5491: PRs that change owners do not land), and `unleased` when the newest
 * adoption's session is not on the owner line yet (adopted-unleased, #6887 phase 4: ship-pr refuses its push).
 * Incomplete comment history leaves those ownership results unknown on the affected row.
 *
 *   node tools/ci/pr-board.mjs              # the table
 *   node tools/ci/pr-board.mjs --json       # rows, for the skill
 *   node tools/ci/pr-board.mjs --brief      # one line per PR: what an orchestrator acts on
 *   node tools/ci/pr-board.mjs --pr 1234    # one PR (a list: --pr 7949,7958 --brief, #8055 S2)
 *   node tools/ci/pr-board.mjs --merged-since 3h [--json]   # PRs merged into the deploy branch since T (ISO or 30m/3h/2d)
 *   node tools/ci/pr-board.mjs --alarm      # only the stall alarm: READY > 12 h, green, no hold, no push
 *   node tools/ci/pr-board.mjs --taps [--json]   # ready + land PRs refused ONLY on config / raise: the taps due (#7739 R6)
 *   node tools/ci/pr-board.mjs --brief --sessions <saved list_sessions mine:true page> [--sessions <next page> …]
 *
 * OWNER-GONE (#8019 C1): with --sessions, one `OWNER-GONE #n <owner> (<why>) → WATCH #n` line per open PR whose
 * Hand-off has no owner (`none`: no owner line, `owner: none`, `owner: released …`);
 * `OWNER-UNKNOWN #n …` when saved pages do not list the owner; `UNOWNED-DEAD #n …` when the pages show the session archived, failed or disconnected
 * (child-health sessionDeath; #1780 c7405520684 rank 4). --json's `ownerless` joins both with the owner words
 * (`landing`, `released`, `none`, `bot:`, empty) into the sentinel's one reconcile test (also true for a train/ PR and a ready `land`
 * cursor:/codex:/grok: row, #10886; `ownerlessDraft` names a draft's dead owner). A cursor:/codex:/grok: owner's liveness is unknown here and is skipped. The LIGHT routine
 * sends each one to the PR sentinel as `WATCH #n` (skill `dispatcher` orchestrator-brief §Standing routines): on
 * 2026-12-01 nine open PRs named an archived owner and their events reached nobody. --json adds `ownerGone` per row.
 * AT-LAND (2026-12-08 00:19Z: 18 OWNER-GONE lines a cycle for landing PRs whose owners were archived by design): a
 * `land` PR, or an `owner: landing …` lease, whose owner is archived or none ended at `land` as steward §Land 4
 * says; its rows fold into ONE `AT-LAND …` line, which names the live sentinel (a tagged session on the pages, or
 * a recorded sentinel observed on the pages) that reconciles them itself (HOW 4b). An unlisted recorded id requires verification.
 *
 * FOREIGN-LAPSED (#8075 row 3): one `FOREIGN-LAPSED #n <owner> (<why>) → <runner>` line per open PR whose owner is on
 * another host (cursor:, codex:, grok:) and whose lease lapsed, which carries `land` with a refused merge gate, or whose
 * head ci.yml has been red FOREIGN_RED_HOURS or longer, whatever its lease (#10510 F2-3: a live-lease red Cursor/Codex/Grok
 * draft waited about 5 h on #8597 with no report listing it). Its liveness is unknown here, so the orchestrator routes it to that host's runner (DAD for cursor/grok, #7854) and never
 * re-owns it on silence. --brief and the table print them; --json adds `foreignLapsed` per row.
 * NEEDS-ORCH (#8075 row 9): --brief (without --pr) adds one `NEEDS-ORCH #n <age> acked|pending|STALE` line per open issue
 * or PR carrying `needs-orchestrator`: the age of its oldest unanswered request, matched by comment ID or nonce,
 * STALE past ACK_DEADLINE_MIN (one LIGHT cycle).
 *
 * Exit: 0 printed (--alarm: none stalled), 1 --alarm found a stalled PR, 2 bad args (or --pr is not open
 * into the deploy branch), 3 no token / the open-PR LIST read failed (no rows), 4 printed every row but at least one
 * is DEGRADED: one PR's own read (detail, runs, check-runs, jobs) failed (a GitHub 5xx on one run's jobs, #7824
 * 2026-12-01), so that row carries `readError`, ci/gate `unknown` where unread, suggests WAIT and never counts as
 * stalled or green; stderr names each (`pr-board: degraded #n (<read>: <error>)`). --alarm: 1 beats 4.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY } from "./github-api.mjs";
import { createSnapshot, runsByHead, paths, CHECK_RUN_PAGES } from "../lib/pr-snapshot.mjs";
import { guardsVerdict, planVerdict } from "./ready-gate.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { parseSince } from "./gh-comments.mjs";
import { needsSync, verdictLine, ciState } from "./needs-sync.mjs";
import { ADOPT_RE, RELEASE_RE, closingIssues, linkedIssues, dropStuckRuns } from "./lib/gh-rows.mjs";
import { handoffField, handoffLease, leaseState, adoptedUnleased } from "./lib/lease.mjs";
import { mergeStatus, mergeFlags, mergeLabel, trainBoardable, ageWord } from "./lib/merge-status.mjs";
import { isArchived, fleetRole, trustedAuthor, blockScope, loadAccount } from "./lib/roles.mjs";
import { sessionsFrom, ownerSession, sessionDeath, sessionKey, isSentinel, recordedSentinels, unlistedSentinel, readState } from "./child-health.mjs";
import fs from "node:fs";
import { RED } from "./lib/conclusions.mjs";
import { pausedRun } from "./ci-freeze.mjs";
import { staleGate, parkedGate, lastTrainClose, openTrainCars, RECENT_PULLS, BOARD } from "./land-stall.mjs";
import { ciVerdict, REQUIRED_CHECK, CI_APP, listAll } from "./merge-gate.mjs";

export { DEPLOY };
/** ciState lives in needs-sync.mjs since #7935 m6 (the two modules imported each other); the board re-exports it. */
export { ciState };
/** The one merge method allowed (AGENTS.md MERGE-COMMIT-ONLY). */
const MERGE_METHOD = "merge";
const labelNames = (pr) => (pr.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

/** A PR-body line that STARTS with `MERGE-HOLD:`, outside an HTML comment: the LEGACY veto, displayed only (the
 *  `hold` label is the veto now; merge-gate ignores this line). A mid-sentence mention is not one. */
export function hasMergeHold(body) {
  return /^MERGE-HOLD:/m.test(String(body || "").replace(/<!--[\s\S]*?-->/g, ""));
}
/** The `lane:<host>` label of a PR, else "-". Pure. */
export function laneOf(pr) {
  const l = (pr.labels || []).map((x) => (typeof x === "string" ? x : x.name)).find((n) => /^lane:/.test(n || ""));
  return l ? l.slice(5) : "-";
}
/** The owner lease lives in lib/lease.mjs (shared with child-health and ship-pr); re-exported for old readers. */
export { handoffLease, leaseState, adoptedUnleased, PARK_GRACE_HOURS, PARK_LABELS } from "./lib/lease.mjs";
/** The owner alone, else "-". Pure. */
export const handoffOwner = (body) => handoffLease(body).owner;

/** Distinct adopting sessions at which a row is flagged `churn` (#5847). */
export const CHURN_ADOPTIONS = 3;

/** The distinct sessions that posted `adopts PR #<number>` comments, oldest first. Pure. */
export function adopters(comments, number) {
  const seen = [];
  for (const c of [...(comments || [])].sort((a, b) => Date.parse(a?.created_at || 0) - Date.parse(b?.created_at || 0))) {
    const m = ADOPT_RE.exec(String(c?.body || ""));
    if (m && Number(m[1]) === Number(number) && !seen.includes(m[2])) seen.push(m[2]);
  }
  return seen;
}

/** "45m", "3h", "2d" since `at` (ISO), or "?" without a time. */
export function ageLabel(at, now = Date.now()) {
  const ms = now - Date.parse(at || "");
  if (!Number.isFinite(ms)) return "?";
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

export const SUGGESTIONS = ["LAND", "READY", "SYNC", "FIX", "FOREIGN-ARM", "RETRIGGER", "WAIT", "NONE"];
const BAD_JOB = RED;


/** The check-suite ids of the ci.yml runs on a head (merge-gate ciSuitesFor's pin), or null when none carries one. */
function ciSuites(runs) {
  const ids = (runs || []).filter((r) => r && (r.path ? r.path.endsWith("/ci.yml") : true)).map((r) => r.check_suite_id).filter((x) => x != null);
  return ids.length ? new Set(ids) : null;
}

/** The board's ci column: the raw state, except a retried pass reads `retried` (red, never LAND/READY). */
const ciColumn = (ci) => (ci.retried ? "retried" : ci.state);

/** ready-gate.mjs's planVerdict says open: the same rule `ready-gate --pr` exits 1 on. */
const planOpen = (row) => !!(row.plan && row.plan.state === "open");

/**
 * The decision for one row. Pure.
 * @param {{ draft:boolean, armed:boolean, land?:boolean, hold?:boolean, mergeMethod?:string|null, mergeableState?:string|null, ci:string, gate:string }} row
 *   hold = the `hold` LABEL (the one veto); land = the `land` label.
 * @returns {{ action: string, why: string }}
 */
export function decide(row) {
  // A row whose own read failed is never green: what was not read cannot vote for LAND/READY (#7824, 2026-12-01).
  if (row.readError) return { action: "WAIT", why: `read failed (${row.readError}): CI state unknown, re-run the board` };
  const method = String(row.mergeMethod || "").toLowerCase();
  if (row.armed && method !== MERGE_METHOD) {
    return { action: "FOREIGN-ARM", why: `auto-merge armed with ${method || "an unknown method"}; only MERGE is allowed` };
  }
  if (row.ownershipReadError) return { action: "WAIT", why: `ownership unknown (${row.ownershipReadError}): re-run the board` };
  if (row.mergeableState === "dirty") return { action: "SYNC", why: "merge conflict with the deploy branch" };
  if (row.ci === "paused") return { action: "WAIT", why: "ci.yml paused by ci-freeze (tip red or dispatch:ci-pause): not green, nothing to fix; ci-resume.yml re-runs it when the brake lifts" };
  if (row.ci === "failure") return { action: "FIX", why: "ci.yml failed on the head" };
  if (row.ci === "retried") return { action: "FIX", why: "ci.yml passed only on a re-run: a red (rule 9), push a fresh commit" };
  if (row.ready === "failed") return { action: "FIX", why: "Structural guards failed on the head" };
  const gateOk = row.ready === "passed";
  if (!row.draft) {
    if (row.armed) return { action: "NONE", why: "armed (MERGE): the ruleset merges when CI and gate are green" };
    if (row.land && row.ci !== "queued" && row.ci !== "in_progress" && row.ciCredit === false) {
      return { action: "RETRIGGER", why: `labelled land, ci ${row.ci}, no CI credit (merge gate ci row: ${row.ciCreditWhy || "no CI check-run"}): no train boards it; start the ready run (ccr/convert_to_draft then ccr/ready_for_review, or a fresh push)` };
    }
    if (row.land) return { action: "NONE", why: landWhy(row) };
    if (row.ci !== "success") return { action: "WAIT", why: `ready, ci ${row.ci}: the full tier is not green on the head` };
    if (row.fullTier !== true) return { action: "WAIT", why: "ready, no successful full-tier job evidence on this CI run" };
    if (row.hold) return { action: "WAIT", why: "ready and green, but it carries the hold label (the one veto)" };
    if (planOpen(row)) return { action: "WAIT", why: `ready and green, but ${row.plan.open.length} Plan item(s) are open (ready-gate exits 1: plan-open)` };
    if (gateOk) return { action: "LAND", why: "ready, Structural guards passed, ci succeeded: add the land label" };
    return { action: "WAIT", why: `ready, Structural guards ${row.ready}` };
  }
  if (row.ci === "queued" || row.ci === "in_progress") return { action: "WAIT", why: `draft, ci ${row.ci}` };
  if (!gateOk) return { action: "WAIT", why: `draft, Structural guards ${row.ready}` };
  if (row.ci !== "success") return { action: "WAIT", why: `draft, ci ${row.ci}: the fast tier is not green on the head` };
  if (row.hold) return { action: "WAIT", why: "draft is green, but it carries the hold label (the one veto)" };
  if (planOpen(row)) {
    return { action: "WAIT", why: `draft is green but ${row.plan.open.length} Plan item(s) are open (ready-gate refuses)` };
  }
  return { action: "READY", why: `draft, ci green, Structural guards passed` };
}

/** The why of a NONE `land` row: what the merge gate says, not what land.yml is assumed to do (#7837 root cause 2). */
function landWhy(row) {
  const m = row.merge;
  if (!m || m.state === "none") return "labelled land: no merge gate posted on this head yet";
  if (m.state === "refused" && m.rows.length === 1 && m.rows[0] === "retest" && row.boardable) {
    return "labelled land: merge gate refused retest only; the next train re-tests it on the fold (not a sync reason)";
  }
  return `labelled land: merge gate ${m.state}${m.rows?.length ? ` ${m.rows.map((r) => `${r}=FAIL`).join(" ")}` : ""}`;
}

/** Just the verb. */
export const suggest = (row) => decide(row).action;

/** Required full-tier jobs must all have run successfully in the selected run. */
export function fullTierPassed(jobs = []) {
  const required = ["CI", "Selected specs (verdict)", "Per-circuit geometry sweeps"];
  const passed = (rows) => rows.length > 0 && rows.every((j) => j.conclusion === "success");
  return required.every((name) => passed(jobs.filter((j) => j?.name === name)))
    && passed(jobs.filter((j) => String(j?.name || "").startsWith("Smoke (page boots, __apex responds)")));
}

/**
 * Rows from collected facts. Pure: inject what the API returned.
 * @param {Array<{ pr: object, runs?: object[], ci?: ReturnType<typeof ciState>, jobs?: object[], jobsRunId?: number, checkRuns?: object[], statuses?: object[], comments?: object[]|{error:string} }>} items
 *   ci = ciState with the run's earlier attempts read (measure: a paused-then-resumed run is no retry, #15704).
 *   pr = the pulls/{n} object (needs number, title, draft, head.sha/ref, auto_merge, mergeable_state, labels);
 *   statuses = the head's commits/<sha>/statuses page (the merge gate). deployTip = the deploy branch's head sha.
 *   openTrains = a Set of open train/ PR numbers (from the full open list; null skips the STALE-GATE flag);
 *   trainClosedAt = when the newest train/ PR closed (null: none known, the park's own age counts);
 *   trainCars = land-stall's openTrainCars map (car PR → open train): a car gets no STALE / STALE-GATE flag.
 */
export function evaluate(items, { now = Date.now(), deployTip = null, openTrains = null, trainClosedAt = null, trainCars = null } = {}) {
  const rows = [];
  for (const it of [...(items || [])].sort((a, b) => a.pr.number - b.pr.number)) {
    const pr = it.pr;
    const unread = it.unread || {};
    const ci = unread.runs ? { state: "unknown", runId: null } : it.ci || ciState(it.runs);
    const gate = unread.checks ? { state: "unknown", evidence: "check-runs unread" } : guardsVerdict(it.checkRuns || []);
    // The train's CI credit, by merge-gate's own ci row (ciVerdict pinned to ci.yml's suites on the head). Unread
    // check-runs or runs leave it null: never RETRIGGER on what was not read.
    const credit = unread.checks || unread.runs ? null
      : ciVerdict(it.checkRuns || [], REQUIRED_CHECK, CI_APP, ciSuites(it.runs));
    // A run ci-freeze paused (#13305) failed only at its aggregator's paused step: `paused`, never a red to fix.
    const paused = ci.state === "failure" && it.jobsRunId === ci.runId && pausedRun(it.jobs);
    const failing = paused ? [] : [...new Set((it.jobs || []).filter((j) => BAD_JOB.has(j.conclusion)).map((j) => j.name))].sort();
    const handoff = handoffLease(pr.body);
    const ownershipReadError = it.comments?.error;
    const adopted = ownershipReadError ? null : adopters(it.comments, pr.number).length;
    const row = {
      number: pr.number,
      lane: laneOf(pr),
      title: pr.title || "",
      branch: pr.head?.ref || "",
      draft: pr.draft === true,
      sha: pr.head?.sha || "",
      mergeableState: pr.mergeable_state ?? null,
      armed: !!pr.auto_merge,
      mergeMethod: pr.auto_merge?.merge_method ?? null,
      ci: paused ? "paused" : ciColumn(ci),
      ciRunId: ci.runId,
      ciAt: (it.runs || []).find((r) => r && r.id === ci.runId)?.created_at || null,
      fullTier: ci.green === true && it.jobsRunId === ci.runId && fullTierPassed(it.jobs),
      ciCredit: credit ? credit.ok : null,
      ciCreditWhy: credit ? credit.evidence : null,
      failing,
      ready: gate.state,
      readyEvidence: gate.evidence,
      merge: mergeStatus(it.statuses),
      plan: planVerdict(pr.body),
      hold: labelNames(pr).includes("hold"),
      mergeHold: hasMergeHold(pr.body),
      land: labelNames(pr).includes("land"),
      needsOrch: labelNames(pr).includes("needs-orchestrator"),
      owner: handoff.owner,
      next: handoffField(pr.body, "next"),
      afterMerge: handoffField(pr.body, "after-merge"),
      leaseUntil: handoff.until,
      lease: ownershipReadError ? "unknown" : leaseState({ ...handoff, labels: labelNames(pr), comments: it.comments, number: pr.number }, now),
      adopted,
      adoptedUnleased: ownershipReadError ? null : adoptedUnleased(pr.body, it.comments, pr.number)?.session || null,
      ...(ownershipReadError ? { ownershipReadError } : {}),
      url: pr.html_url || "",
      issues: linkedIssues(pr.body).sort((a, b) => a - b),
      closes: closingIssues(pr.body).sort((a, b) => a - b),
      ...(it.readError ? { readError: it.readError } : {}),
    };
    row.churn = adopted === null ? null : adopted >= CHURN_ADOPTIONS;
    row.boardable = trainBoardable(row);
    row.mergeFlags = mergeFlags(row.merge, { deployTip, armed: row.armed, land: row.land, boardable: row.boardable, mergeableState: row.mergeableState, now });
    // A car of an open train is measured by the train, never by its own gate text: no STALE, no STALE-GATE (land-stall's
    // openTrainCars, the one predicate; surface audit S9: 8 STALE rows while #9178 ran).
    row.trainCar = trainCars?.get(row.number) ?? null;
    if (row.trainCar != null) row.mergeFlags = row.mergeFlags.filter((f) => !/^STALE\b/.test(f));
    row.staleGateMin = row.land && !row.draft && row.trainCar == null ? staleGate(row.merge, { openTrains, trainClosedAt, now }) : null;
    if (row.staleGateMin != null) row.mergeFlags.push(`STALE-GATE ${ageWord(row.staleGateMin)} (parked behind a train, none open that long; nothing measures it)`);
    const d = decide(row);
    rows.push({ ...row, suggest: d.action, why: d.why });
  }
  return { rows };
}

/** Rows whose own GitHub read failed (exit 4). Pure. */
export const degraded = (result) => (result?.rows || []).filter((r) => r.readError);

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** `live 1h`, `parked`, `lapsed 3h`, `open`, `-`: the lease state, with the time left or past its until-time. */
export function leaseLabel(r, now = Date.now()) {
  if (!r.lease || r.lease === "none") return "-";
  if (!r.leaseUntil || ["open", "parked", "landing", "released", "unknown"].includes(r.lease)) return r.lease;
  const ms = Math.abs(Date.parse(r.leaseUntil) - now); // time left (live) or past the until-time (lapsed)
  return `${r.lease} ${ageLabel(new Date(now - ms).toISOString(), now)}`;
}

/** The table plus a one-line footer. */
export function render(result, { now = Date.now() } = {}) {
  const { rows } = result;
  const head = ["PR", "LANE", "OWNER", "LEASE", "ADOPTED", "TITLE", "STATE", "HEAD", "MERGEABLE", "AUTO-MERGE", "CI", "FAILING JOBS", "READY", "MERGE", "PLAN", "SUGGEST"];
  const plan = (p) => (!p || p.state === "none" ? "-" : `${p.items - p.open.length}/${p.items}`);
  const body = rows.map((r) => [
    `#${r.number}`, r.lane || "-", clip(r.owner || "-", 18), leaseLabel(r, now), r.ownershipReadError ? "unknown" : `${r.adopted ?? 0}${r.churn ? " churn" : ""}${r.adoptedUnleased ? " unleased" : ""}`, clip(r.title, 40), `${r.draft ? "draft" : "ready"}${r.land ? "+land" : ""}`, r.sha || "-",
    r.mergeableState || "-", r.armed ? (r.mergeMethod || "armed") : "-", r.ci,
    clip(r.failing.join(", "), 36) || "-", r.ready, `${mergeLabel(r.merge, now)}${r.mergeFlags?.length ? ` ${r.mergeFlags.map((f) => f.split(" ")[0]).join(",")}` : ""}`, plan(r.plan),
    `${r.suggest}${r.readError ? " (READ-ERROR)" : ""}${r.hold ? " (HOLD)" : ""}${r.mergeHold ? " (MERGE-HOLD: legacy)" : ""}`,
  ]);
  const all = [head, ...body];
  const w = head.map((_, i) => Math.max(...all.map((row) => row[i].length)));
  const fmt = (row) => row.map((c, i) => c.padEnd(w[i])).join("  ").trimEnd();
  const out = rows.length ? all.map(fmt) : ["no open PRs into " + DEPLOY];
  const bad = degraded(result);
  out.push(`pr-board: ${rows.length} open PR(s)${bad.length ? `, ${bad.length} degraded (${bad.map((r) => `#${r.number}`).join(", ")}: a read failed)` : ""}`);
  return out.join("\n");
}

/**
 * `--brief`: one line per PR, the fields an orchestrator acts on and nothing else (2026-11-10: it piped `--json`
 * through an ad-hoc `node -e` on every cycle). `#n STATE ci=… ready=… merge=… → SUGGEST | sha7 | plan d/n | owner |
 * flags | why | now: …`. ready = the Structural guards check-run (ready-gate); merge = the `gate` commit status (merge-gate,
 * the required check) with its age and measured tip; the flags carry its STALE / REFUSED / ARM-RACE (#7837 F1).
 * `sync` is the optional { [number]: needsSync verdict } the CLI gathers for SYNC/FIX rows.
 */
export function brief(result, { sync = {}, now = Date.now(), needsOrch = null } = {}) {
  const lines = result.rows.map((r) => {
    const plan = !r.plan || r.plan.state === "none" ? "-" : `${r.plan.items - r.plan.open.length}/${r.plan.items}`;
    const nowItem = (r.plan?.open || []).find((t) => /^\*\*now:\*\*/.test(t));
    const sv = sync[r.number];
    const flags = [r.readError && `read error: ${r.readError}`, ...(r.mergeFlags || []), r.hold && "HOLD", r.mergeHold && "MERGE-HOLD", r.armed && "armed", r.mergeableState === "dirty" && "conflict", r.failing?.length && `red: ${clip(r.failing.join(", "), 60)}`,
      sv && (sv.ok ? `sync ${sv.verdict}` : "sync unknown"), r.lease && r.lease !== "none" && `lease ${leaseLabel(r, now)}`,
      r.churn && `churn: adopted ${r.adopted}x`, r.adoptedUnleased && `adopted-unleased: ${r.adoptedUnleased}`].filter(Boolean);
    return [`#${r.number} ${r.draft ? "draft" : "ready"}${r.land ? "+land" : ""} ci=${r.ci} ready=${r.ready} merge=${mergeLabel(r.merge, now).replace(/ /g, "/")} → ${r.suggest}`,
      (r.sha || "").slice(0, 7) || "-", `plan ${plan}`, clip(String(r.owner || "-").replace(/^claude:/, ""), 44), clip(String(r.title || ""), 48),
      ...(flags.length ? [flags.join("; ")] : []), ...(r.why ? [clip(String(r.why), 80)] : []),
      ...(nowItem ? [clip(nowItem.replace(/^\*\*now:\*\*\s*/, "now: "), 110)] : r.next ? [clip(`next: ${r.next}`, 85)] : []),
      ...(r.land && r.afterMerge ? [clip(`after merge: ${r.afterMerge}`, 95)] : [])].join(" | ");
  });
  const count = (k) => result.rows.filter((r) => r.suggest === k).length;
  const tally = SUGGESTIONS.filter((k) => count(k)).map((k) => `${count(k)} ${k}`).join(", ");
  const bad = degraded(result).length;
  const flagged = (w) => result.rows.filter((r) => (r.mergeFlags || []).some((f) => f.startsWith(w))).length;
  const merge = ["STALE", "REFUSED", "ARM-RACE", "CLEAN-UNARMED"].filter((w) => flagged(w)).map((w) => `${flagged(w)} ${w}`).join(", ");
  lines.push(...foreignLapsedLines(foreignLapsed(result.rows, { now })));
  if (needsOrch) lines.push(...(needsOrch.error ? [`NEEDS-ORCH unknown (read error: ${needsOrch.error})`] : needsOrchLines(needsOrch.rows)));
  lines.push(`= pr-board: ${result.rows.length} open${tally ? ` (${tally})` : ""}${merge ? `; merge gate: ${merge}` : ""}${bad ? `, ${bad} degraded (a read failed)` : ""}`);
  return lines.join("\n");
}

const COMMENT_PAGE_SIZE = 100;
const MAX_COMMENT_PAGES = 10;
/** The Board issue alone gets a longer, still bounded, history (#16207): 2,402 comments on 2026-12-31, ~60 a day. An old
 *  request may be acked months later, so its history is read whole, never as a recent tail. */
export const MAX_BOARD_COMMENT_PAGES = 100;
const isBoard = (item) => item?.number === BOARD && !item.pull_request;

/** Comment-page paths `ownershipComments` reads, or the error it returns before any GET.
 *  https://docs.github.com/en/rest/issues/comments#list-issue-comments */
function commentPlan(pr) {
  const total = pr?.comments ?? 0;
  if (!Number.isSafeInteger(total) || total < 0) return { error: "comments: invalid comment count" };
  const pages = Math.ceil(total / COMMENT_PAGE_SIZE);
  const max = isBoard(pr) ? MAX_BOARD_COMMENT_PAGES : MAX_COMMENT_PAGES;
  if (pages > max) return { error: `comments: ${pages} pages exceed the ${max}-page limit` };
  const list = [];
  for (let page = 1; page <= pages; page++) list.push(paths.comments(pr.number, Math.min(total, page * COMMENT_PAGE_SIZE)));
  return { total, list };
}

/** Read all ownership events or mark the history incomplete. The PR's count catches short pages. */
function ownershipComments(snap, pr) {
  const plan = commentPlan(pr);
  if (plan.error) return { error: plan.error };
  const { total } = plan;
  const comments = [];
  for (let page = 1; page <= plan.list.length; page++) {
    const r = snap.comments(pr.number, Math.min(total, page * COMMENT_PAGE_SIZE));
    if (r?.error) return { error: `comments page ${page}: ${r.error}` };
    const batch = r?.json;
    if (!Array.isArray(batch) || batch.some((c) => typeof c?.body !== "string"
        || ((ADOPT_RE.test(c.body) || RELEASE_RE.test(c.body)) && !Number.isFinite(Date.parse(c.created_at))))) {
      return { error: `comments page ${page}: malformed comment data` };
    }
    if (batch.length < Math.min(COMMENT_PAGE_SIZE, total - (page - 1) * COMMENT_PAGE_SIZE)) {
      return { error: `comments page ${page}: short page for ${total} comments` };
    }
    comments.push(...batch);
  }
  return isBoard(pr) ? boardHistory(snap, pr, comments) : comments;
}

/** Check the Board's pages before they count as its whole history: unique ids and readable dates (needsOrchRow orders
 *  and matches on both), then the count read again. Comments added while the pages were read come from one `since`
 *  page (the snapshot memoises the numbered pages). A deletion shifts the later pages by one, so a comment can be
 *  skipped while an addition keeps the total right: the comments no newer than the listing (`updated_at`, which every
 *  new comment moves) must number exactly what the listing counted. */
function boardHistory(snap, item, comments) {
  const bad = (list) => list.some((c) => !Number.isSafeInteger(c?.id) || c.id < 1 || typeof c.body !== "string" || !Number.isFinite(Date.parse(c.created_at)));
  if (bad(comments)) return { error: "comments: malformed comment id or date" };
  const byId = new Map(comments.map((c) => [c.id, c]));
  if (byId.size !== comments.length) return { error: "comments: duplicate comment id across pages" };
  const again = snap.get(`issues/${item.number}`);
  if (again?.error) return { error: `comments recount: ${again.error}` };
  const count = again?.json?.comments;
  if (!Number.isSafeInteger(count)) return { error: "comments recount: invalid comment count" };
  const listed = Date.parse(item.updated_at);
  if (!Number.isFinite(listed)) return { error: "comments: the listing has no updated_at to check the read against" };
  if (count < byId.size) return { error: `comments: read ${byId.size}, GitHub now counts ${count}` };
  if (count > byId.size) {
    const newest = comments.reduce((a, c) => Math.max(a, Date.parse(c.created_at)), 0);
    const since = new Date(newest).toISOString().replace(".000Z", "Z");
    const tail = snap.get(`issues/${item.number}/comments?since=${since}&per_page=${COMMENT_PAGE_SIZE}&page=1`);
    if (tail?.error) return { error: `comments added during the read: ${tail.error}` };
    if (!Array.isArray(tail?.json) || bad(tail.json)) return { error: "comments added during the read: malformed comment data" };
    for (const c of tail.json) byId.set(c.id, c);
    if (byId.size !== count) return { error: `comments: read ${byId.size}, GitHub now counts ${count}` };
  }
  const known = [...byId.values()].filter((c) => Date.parse(c.created_at) <= listed).length;
  if (known !== item.comments) return { error: `comments: ${known} of the ${item.comments} listed were read (one was deleted during the read)` };
  return [...byId.values()];
}

/** Jobs are read for a failed or cancelled head run, and for a ready green run (full-tier evidence). */
function wantsJobs(ci, pr) {
  return !!(ci?.runId && (ci.state === "failure" || ci.state === "cancelled"
    || (ci.state === "success" && !pr.draft && !pr.auto_merge)));
}

/** checkRuns() page 1 keeps paths.checkRuns; later pages append `&page=`. */
function checkRunsPage(sha, page) {
  const first = paths.checkRuns(sha);
  return page === 1 ? first : `${first}&page=${page}`;
}

/** Length of a page the loop will read. A memo hit adds no request; a miss is that read, memoised on success. */
function pageLen(snap, pathQs, pick) {
  const r = snap.get(pathQs);
  if (r?.error) return -1;
  const batch = pick(r?.json);
  return Array.isArray(batch) ? batch.length : -1;
}

/**
 * Pool the reads that used to walk the board one PR at a time: later check-run pages (a full page
 * of 100 means another), and every jobs page for a run `wantsJobs` names. Comment pages ride the
 * second prefetch, from the detail's `comments` count. A prefetch that does not run (one URL, or
 * no batch) leaves the URL for the serial loop, which asks once.
 * `details` is the pulls/{n} object already read for each number (the same object the loop uses).
 */
function prefetchFollowUps(snap, details, byHead) {
  const jobIds = new Set();
  const checkShas = new Set();
  for (const pr of details.values()) {
    const sha = pr?.head?.sha;
    if (!sha) continue;
    checkShas.add(sha);
    const known = byHead.get(sha);
    let runList = known || null;
    let unread = false;
    if (!known) {
      const runsR = snap.ciRuns(sha);
      if (runsR?.error) unread = true;
      else runList = dropStuckRuns(runsR?.json?.workflow_runs || []);
    }
    if (unread) continue;
    const ci = ciState(runList || [], snap.get);
    if (wantsJobs(ci, pr)) jobIds.add(ci.runId);
  }
  const jobPage = new Map([...jobIds].map((id) => [id, 0]));
  const checkPage = new Map([...checkShas].map((sha) => [sha, 1]));
  for (let wave = 0; wave < CHECK_RUN_PAGES; wave++) {
    const urls = [];
    for (const [id, page] of jobPage) {
      if (page === 0) { urls.push(paths.jobs(id, 1)); jobPage.set(id, 1); continue; }
      if (page < CHECK_RUN_PAGES && pageLen(snap, paths.jobs(id, page), (j) => j?.jobs) === 100) {
        urls.push(paths.jobs(id, page + 1));
        jobPage.set(id, page + 1);
      }
    }
    for (const [sha, page] of checkPage) {
      if (page < CHECK_RUN_PAGES && pageLen(snap, checkRunsPage(sha, page), (j) => j?.check_runs) === 100) {
        urls.push(checkRunsPage(sha, page + 1));
        checkPage.set(sha, page + 1);
      }
    }
    if (!urls.length || !snap.prefetch(urls)) break;
  }
}

/**
 * Gather every open PR into the deploy branch and evaluate. GET requests only,
 * through tools/lib/pr-snapshot.mjs (conditional GETs: a 304 on an unchanged
 * PR is free against the rate limit). Injectable `request` (a `pathQs` ->
 * `{json}|{error}` function) for tests.
 *
 * REST budget at N open PRs (request sites, 2026-10-26, follow-ups pooled 2026-12-14):
 * 1 list page + 1 recent-ci.yml-runs page + N pulls/{n} + N check-run page-1s, plus a
 * per-head runs read only for heads absent from the recent page, later check-run pages
 * when a page comes back full, jobs for red/ready-green heads, and each comment page.
 * The follow-ups are the same URLs as the serial loop, sent through prefetch (pool 6).
 * Before the pool: 1 + 3N plus the same extras, every one unconditional.
 * @param {{ request?: Function, run?: Function, env?: object, gh?: Function, only?: number|null, snapshot?: ReturnType<typeof createSnapshot> }} [opts]
 */
export function measure(opts = {}) {
  const snap = opts.snapshot || createSnapshot({ request: opts.request, run: opts.run, env: opts.env, gh: opts.gh });
  const fail = (error) => ({ ok: false, error, rows: [] });

  // --pr limits the detail/CI reads to one PR. https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
  const list = snap.openPrs();
  if (list.error) return fail(list.error);
  const nums = opts.only != null ? [].concat(opts.only) : list.json.map((pr) => pr.number);
  // One page of the newest ci.yml runs answers most heads (advisory: a failed
  // or empty page only means every head is read on its own). A single --pr
  // read skips it: one per-head call is cheaper than a 100-run page.
  const recent = opts.only == null && nums.length > 1 ? snap.recentCiRuns() : { json: null };
  // Deny-listed stuck runs (tests/data/stuck-runs.json, #13805) never count as a head's CI.
  const byHead = runsByHead(recent.error ? [] : dropStuckRuns(recent.json?.workflow_runs));
  // Two parallel rounds instead of 3N sequential GETs (#6501 row 11): every PR, then every
  // head's check-runs, comment pages and (when the recent page missed it) ci.yml runs.
  // prefetchFollowUps pools later check-run pages and the jobs pages. A failure is not
  // memoised, so the serial reads below ask again with their own error handling.
  snap.prefetch(nums.map(paths.pr));
  const details = new Map();
  snap.prefetch([`branches/${encodeURIComponent(DEPLOY)}`, ...nums.flatMap((n) => {
    const pr = snap.pr(n).json;
    if (pr) details.set(n, pr);
    const sha = pr?.head?.sha;
    const comments = pr ? (commentPlan(pr).list || []) : [];
    return [
      ...comments,
      ...(!sha ? [] : [paths.checkRuns(sha), statusPath(sha), ...(byHead.get(sha) ? [] : [paths.ciRuns(sha)])]),
    ];
  })]);
  prefetchFollowUps(snap, details, byHead);
  // The deploy tip, for the merge gate's measured-tip test; advisory (unreadable: STALE by age only).
  const tipR = snap.get(`branches/${encodeURIComponent(DEPLOY)}`);
  const deployTip = tipR.error ? null : tipR.json?.commit?.sha || null;
  // One PR's failed read (detail, runs, check-runs, jobs) degrades THAT row only: it keeps what was read, carries
  // `readError` and suggests WAIT (decide). Only the LIST read above fails the board (#7824, 2026-12-01).
  const listed = new Map((list.json || []).map((p) => [p.number, p]));
  const items = [];
  // A comma list (--pr a,b) skips a closed/merged number (the CLI notes it on stderr); a single --pr refuses it.
  const skipped = [];
  for (const n of nums) {
    const one = snap.pr(n);
    const errs = [];
    const unread = {};
    let pr = one.json || {};
    if (one.error) {
      // The list entry has every field but mergeable_state; with no list entry (a --pr off the list) there is no row.
      if (!listed.has(n)) return fail(`PR #${n}: ${one.error}`);
      pr = listed.get(n);
      errs.push(`detail: ${one.error}`);
    }
    if (opts.only != null && (pr.state !== "open" || pr.base?.ref !== DEPLOY)) {
      if (Array.isArray(opts.only)) { skipped.push(n); continue; }
      return { ok: false, badArgs: true, error: `PR #${n} is not open into ${DEPLOY}`, rows: [] };
    }
    const sha = pr.head?.sha;
    let runs = sha ? byHead.get(sha) : null;
    if (!sha) { errs.push("no head sha"); unread.runs = unread.checks = true; }
    if (sha && !runs) {
      const runsR = snap.ciRuns(sha);
      if (runsR.error) { errs.push(`runs: ${runsR.error}`); unread.runs = true; }
      runs = dropStuckRuns(runsR.json?.workflow_runs || []);
    }
    const checks = sha ? snap.checkRuns(sha) : { json: null };
    if (checks.error) { errs.push(`check-runs: ${checks.error}`); unread.checks = true; }
    let jobs = [];
    const ci = unread.runs ? { state: "unknown", runId: null } : ciState(runs, snap.get);
    if (wantsJobs(ci, pr)) {
      const j = snap.jobs(ci.runId);
      if (j.error) errs.push(`jobs: ${j.error}`);
      else jobs = j.json;
    }
    const comments = ownershipComments(snap, pr);
    // The merge gate (land.yml's `gate` commit status); advisory: an unreadable page reads as no gate posted.
    const st = sha ? snap.get(statusPath(sha)) : { error: "no head sha" };
    items.push({ pr, runs: runs || [], ci, jobs, jobsRunId: ci.runId, checkRuns: checks.json?.check_runs || [], comments,
      statuses: st.error ? [] : st.json, ...(errs.length ? { readError: errs.join("; "), unread } : {}) });
  }
  // The open trains come from the full list, even under --pr. STALE-GATE (land-stall.mjs): a parked gate with no
  // train open for PARK_IDLE_MIN. The newest train close is read only when a row could be flagged (no train open and
  // a parked row); unreadable, nothing is flagged.
  let openTrains = new Set((list.json || []).filter((p) => String(p.head?.ref || "").startsWith("train/")).map((p) => p.number));
  let trainClosedAt = null;
  if (!openTrains.size && items.some((it) => parkedGate(mergeStatus(it.statuses)))) {
    const recent = snap.get(RECENT_PULLS);
    if (recent.error) openTrains = null;
    else trainClosedAt = lastTrainClose(recent.json || []);
  }
  snap.save();
  const result = evaluate(items, { deployTip, openTrains, trainClosedAt, trainCars: openTrainCars(list.json || []) });
  return { ok: true, ...result, ...(skipped.length ? { skipped } : {}), requests: snap.stats() };
}

/** The head's commit statuses, newest first (the merge gate is context `gate`).
 *  https://docs.github.com/en/rest/commits/statuses#list-commit-statuses-for-a-reference */
const statusPath = (sha) => `commits/${sha}/statuses?per_page=100`;

/** Hours a ready, green, unheld PR may sit with no push before it is a stall (audit 2026-10-26 Top 10 #3). */
export const ALARM_HOURS = 12;

/**
 * The stall alarm: ready (not draft), ci.yml green on the head, Structural
 * guards passed, no `hold` label, and the head's newest ci.yml run created
 * ≥ ALARM_HOURS ago (a push or a draft→ready flip starts a run, so this is
 * "nothing has happened for 12 h"). Pure.
 */
export function stalled(rows, { now = Date.now(), hours = ALARM_HOURS } = {}) {
  return (rows || []).filter((r) => !r.readError && !r.draft && r.ci === "success" && r.ready === "passed" && !r.hold
    && r.ciAt && now - Date.parse(r.ciAt) >= hours * 3600e3);
}
export function alarmLines(rows, opts = {}) {
  const now = opts.now ?? Date.now();
  const hit = stalled(rows, opts);
  return [
    ...hit.map((r) => `#${r.number} STALLED ${ageLabel(r.ciAt, now)} ready+green, no hold, no push`
      + ` (lane ${r.lane || "-"}${r.armed ? `, armed ${r.mergeMethod}` : ""}): ${clip(r.title, 60)} ${r.url}`),
    `= alarm ${hit.length ? `${hit.length} stalled` : "none"} (ready > ${opts.hours ?? ALARM_HOURS} h, green, no hold, no push)`,
  ];
}

// parseSince has one home, gh-comments.mjs (#8079 review F9); re-exported for callers of pr-board.
export { parseSince };

/** PRs merged into the deploy branch at/after `since` (#8055 S2): closed PRs newest-updated first, paged until a
 *  page ends before `since` (a merge also updates the PR, so nothing merged since T sorts after it). → { prs } | { error } */
export function mergedSince(since, { request, maxPages = 10 } = {}) {
  const t = Date.parse(since), prs = [];
  let capped = true;
  for (let page = 1; page <= maxPages; page++) {
    const r = request(`pulls?state=closed&base=${encodeURIComponent(DEPLOY)}&sort=updated&direction=desc&per_page=100&page=${page}`);
    if (r.error) return { error: `closed PR list: ${r.error}` };
    const rows = Array.isArray(r.json) ? r.json : [];
    for (const p of rows) if (p.merged_at && Date.parse(p.merged_at) >= t)
      prs.push({ number: p.number, title: p.title || "", mergedAt: p.merged_at, head: p.head?.ref || "", url: p.html_url || "" });
    if (rows.length < 100 || Date.parse(rows.at(-1)?.updated_at) < t) { capped = false; break; }
  }
  return { prs: prs.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)), ...(capped ? { capped: maxPages } : {}) };
}
export const mergedLines = (since, prs) => [...prs.map((p) => `#${p.number}  ${p.mergedAt}  ${p.title}`), `= merged since ${since}: ${prs.length}`];

/** Owner liveness for each open row against saved list_sessions rows (#8019 C1; #1780 c7405520684 rank 4). An owner
 *  whose session child-health's DEAD test (sessionDeath) reads archived, failed or disconnected → that word; a
 *  cloud/claude session absent from the pages → `missing`; no owner, `owner: none` or `owner: released …` → `none`.
 *  Other hosts (cursor:, codex:, grok:) are skipped: their liveness is unknown here (FOREIGN-LAPSED).
 *  Pure. @returns {{ number: number, owner: string, session: string|null, why: "archived"|"failed"|"disconnected"|"missing"|"none" }[]} */
export function ownerGone(rows, sessions) {
  const byId = new Map((sessions || []).filter((s) => s && s.id).map((s) => [sessionKey(s.id), s]));
  const out = [];
  for (const r of rows || []) {
    // A draft is its worker's; a train/ PR is the land machinery's (surface audit S8: 24 of 29 rows were these or #9180's cse_ id).
    if (r.draft || /^train\//.test(String(r.branch || ""))) continue;
    const owner = String(r.owner || "-").trim();
    const atLand = !!r.land || /^landing\b/i.test(owner);
    if (owner === "-" || /^none\b/i.test(owner) || /^released\b/i.test(owner)) { out.push({ number: r.number, owner, session: null, why: "none", atLand }); continue; }
    if (FOREIGN_OWNER.test(owner)) continue;
    const session = ownerSession(owner);
    if (!session) continue;
    const s = byId.get(sessionKey(session));
    if (!s) { out.push({ number: r.number, owner, session, why: "missing", atLand: false }); continue; }
    const death = sessionDeath(s);
    if (death) out.push({ number: r.number, owner, session, why: death, atLand: atLand && death === "archived" });
  }
  return out;
}
/** The DEAD words: an owner session that exists but cannot act. Printed as UNOWNED-DEAD, the rest as OWNER-GONE. */
export const DEAD_WHY = Object.freeze(["archived", "failed", "disconnected"]);
/** One line per gone owner: `UNOWNED-DEAD #n <owner> (<archived|failed|disconnected>) → WATCH #n` for a dead session,
 *  `OWNER-GONE #n <owner> (none) → WATCH #n` when unowned; the `atLand` rows (archived or no owner at
 *  `land`: the owner left by design) fold into one `AT-LAND` line naming `sentinel` (a session id) or asking for one. Pure. */
export function ownerGoneLines(gone, { sentinel = null } = {}) {
  const lines = gone.filter((g) => !g.atLand).map((g) => g.why === "missing"
    ? `OWNER-UNKNOWN #${g.number} ${g.owner} (missing from saved sessions) → reconcile owner and head`
    : `${DEAD_WHY.includes(g.why) ? "UNOWNED-DEAD" : "OWNER-GONE"} #${g.number} ${g.owner} (${g.why}) → WATCH #${g.number}`);
  const land = gone.filter((g) => g.atLand).map((g) => `#${g.number}`);
  if (land.length) {
    const next = sentinel?.live === false ? `verify recorded sentinel ${sentinel.id} with get_session before routing WATCH`
      : sentinel ? `sentinel ${sentinel} reconciles them (HOW 4b); send nothing`
      : `no live sentinel known: WATCH each, or launch one with SCOPE ${land.join(", ")}`;
    lines.push(`AT-LAND ${land.length} PR(s) whose owner left at land (expected): ${land.join(", ")} → ${next}`);
  }
  return lines;
}

/** The `OWNER-UNKNOWN` lines alone (#15012 R33). `--json` prints them on STDERR: the sentinel and shepherd pages save
 *  `--json` stdout to a file and fetch the next list_sessions page "when pr-board prints OWNER-UNKNOWN", and those
 *  lines were printed only without `--json`, so that rule could never fire. Pure. */
export const ownerUnknownLines = (gone) => ownerGoneLines((gone || []).filter((g) => g.why === "missing" && !g.atLand));
/** What a board run prints on stderr beside its stdout: the OWNER-UNKNOWN lines of a `--json --sessions` run. Pure. */
export const boardStderr = ({ json = false, sessions = null, gone = [] } = {}) => (json && sessions ? ownerUnknownLines(gone) : []);

/** A tagged or recorded sentinel with a non-dead row on the saved pages, or null. Pure. */
export function liveSentinel(sessions, recorded = new Set()) {
  const rows = sessions || [];
  const tagged = rows.find((s) => s && isSentinel(s) && !sessionDeath(s));
  if (tagged) return tagged.id;
  for (const id of recorded) { const s = rows.find((x) => x?.id && sessionKey(x.id) === sessionKey(id)); if (s && !sessionDeath(s)) return s.id; }
  return null;
}

/** The PR sentinel's reconcile test (skill fleet references/sentinel.md HOW 4b, §Reconcile): does this open row need a watcher?
 *  A train/ PR always (the land machinery owns it, nobody subscribes: #10886 scope add c). A ready `land` row leased
 *  to cursor:/codex:/grok: too (those hosts never subscribe here, skill fleet references/sentinel.md §Scope; #10886 a); their drafts and
 *  their ready rows without `land` stay null, as does any other draft (ownerlessDraft reports a dead one). True for an
 *  owner line that names no live owner by its words (`landing …`, `released …`, `none`, `bot:`, empty), and, with
 *  saved sessions (`gone` = this row's ownerGone entry), for a dead or archived owner session. An unlisted owner is unknown. A bare
 *  `cloud:session_…` is NOT proof of a live owner (retro #8584 D1). null when the row is a draft or foreign. Pure. */
export function ownerless(row, gone = null) {
  if (!row) return null;
  if (/^train\//.test(String(row.branch || ""))) return true;
  if (row.draft) return null;
  const owner = String(row.owner || "-").trim();
  if (FOREIGN_OWNER.test(owner)) return row.land ? true : null;
  // #15015 m3: the owner's own words come first, so a `landing` owner the saved pages do not list is still the sentinel's.
  if (owner === "-" || owner === "" || /^(?:landing|released|none)\b/i.test(owner) || /^bot:/i.test(owner)) return true;
  if (gone?.why === "missing") return null;
  return !!gone;
}

/** A draft whose Claude owner session the saved pages read archived, failed or disconnected → that word, else null
 *  (#10886 b): nobody subscribes to a draft, so the sentinel reports it once per head instead (skill fleet references/sentinel.md HOW 4b).
 *  Not a train/ PR, a foreign owner or an unlisted session. Pure. */
export function ownerlessDraft(row, sessions) {
  if (!row?.draft || !sessions || /^train\//.test(String(row.branch || ""))) return null;
  const owner = String(row.owner || "-").trim();
  if (FOREIGN_OWNER.test(owner)) return null;
  const session = ownerSession(owner);
  if (!session) return null;
  const s = (sessions || []).find((x) => x?.id && sessionKey(x.id) === sessionKey(session));
  return (s && sessionDeath(s)) || null;
}

/** A tagged PR shepherd with a non-dead row on the saved pages, or null. Pure. */
export function liveShepherd(sessions) {
  return (sessions || []).find((s) => s && fleetRole(s) === "Shepherd" && !sessionDeath(s))?.id ?? null;
}

/** Who covers each open PR (#12309: five PRs sat outside every list after hand-offs dropped them). One word per row:
 *  `sentinel` (an `ownerless` row while a sentinel lives), `shepherd` (a green draft with no live owner while a
 *  shepherd lives: its candidates, shepherd-state.mjs), `owner` (a Claude owner session listed and not dead),
 *  `foreign` (a cursor:/codex:/grok: row the sentinel does not take: FOREIGN-LAPSED routes it), `unlisted` (a Claude
 *  owner session the saved pages do not hold: another account or a later page, so neither covered nor uncovered; `why`
 *  carries its lease), else UNCOVERED with the reason. `sentinel`/`shepherd` are session ids or null. Pure. */
export function coverage(rows, sessions, { sentinel = null, shepherd = null } = {}) {
  const gone = new Map(ownerGone(rows, sessions).map((g) => [g.number, g]));
  const byId = new Map((sessions || []).filter((s) => s && s.id).map((s) => [sessionKey(s.id), s]));
  const out = [];
  for (const r of rows || []) {
    const owner = String(r.owner || "-").trim();
    const put = (by, why = null) => out.push({ number: r.number, by, why });
    if (ownerless(r, gone.get(r.number) || null) === true) { sentinel ? put("sentinel") : put(null, "ownerless, no live sentinel"); continue; }
    if (FOREIGN_OWNER.test(owner)) { put("foreign"); continue; }
    const session = ownerSession(owner);
    const s = session ? byId.get(sessionKey(session)) : null;
    if (s && !sessionDeath(s)) { put("owner"); continue; }
    // #15015 m3: a session the saved pages do not hold (another account, a later page) is unknown, not dead: its own
    // bucket, tested before the draft branch so a green draft is not handed to the shepherd without a lease check.
    if (session && !s) { put("unlisted", `other account or later page; lease ${r.lease && r.lease !== "none" ? r.lease : "none"}`); continue; }
    const why = !session ? `owner ${owner === "-" ? "none" : owner}` : `owner ${sessionDeath(s)}`;
    if (r.draft && r.ci === "success" && !r.hold && !/^train\//.test(String(r.branch || ""))) {
      shepherd ? put("shepherd") : put(null, `green draft, ${why}, no live shepherd`); continue;
    }
    put(null, `${r.draft ? "draft" : "ready"} ci=${r.ci || "?"}, ${why}`);
  }
  return out;
}

/** `UNCOVERED #n (<why>)` per row, `OWNER-UNLISTED #n (other account or later page; lease <state>)` per unlisted owner, then ONE `= coverage <n> open: owner a, sentinel b, shepherd c, foreign d; uncovered k` (a `= ` line, so orch-cycle's summary keeps it)
 *  line (the orchestrator's FULL and LIGHT routines act on it). Pure. */
export function coverageLines(cov) {
  const n = (by) => cov.filter((c) => c.by === by).length;
  const bad = cov.filter((c) => !c.by);
  return [...bad.map((c) => `UNCOVERED #${c.number} (${c.why}) → re-home: WATCH to the sentinel (ready) or REVIEW to the shepherd (green draft), else CONTINUE PR`),
    ...cov.filter((c) => c.by === "unlisted").map((c) => `OWNER-UNLISTED #${c.number} (${c.why})`),
    `= coverage ${cov.length} open: owner ${n("owner")}, sentinel ${n("sentinel")}, shepherd ${n("shepherd")}, foreign ${n("foreign")}, unlisted ${n("unlisted")}; uncovered ${bad.length}${bad.length ? `: ${bad.map((c) => `#${c.number}`).join(" ")}` : ""}`];
}

/** A Hand-off owner on another host (cursor:, codex:, grok:, antigravity:), with or without the `landing` word. */
const FOREIGN_OWNER = /^(?:landing\s+)?(cursor|codex|grok|antigravity):/i;
/** Where a FOREIGN-LAPSED line goes: the host's runner (steward/references/vendors.md; #7854). */
export const FOREIGN_ROUTE = { cursor: "DAD (Grok launcher)", grok: "DAD (Grok launcher)", codex: "scoped takeover", antigravity: "scoped takeover" };

/** How long a foreign-owned head may sit red on ci.yml before FOREIGN-LAPSED lists it whatever its lease (#10510 F2-3). */
export const FOREIGN_RED_HOURS = 2;

/** FOREIGN-LAPSED (#8075 row 3): rows owned on another host whose lease lapsed, a `land` PR whose merge gate refused
 *  it, or a head whose ci.yml run has been red FOREIGN_RED_HOURS or longer, live lease or not (#10510 F2-3). Their
 *  liveness cannot be read here (steward §Lane 3), so the orchestrator routes each to that host's runner;
 *  nobody re-owns it on silence. Pure. @returns {{ number: number, owner: string, host: string, why: string, route: string }[]} */
export function foreignLapsed(rows, { now = Date.now(), redHours = FOREIGN_RED_HOURS } = {}) {
  const out = [];
  for (const r of rows || []) {
    const owner = String(r.owner || "-").trim();
    const m = FOREIGN_OWNER.exec(owner);
    if (!m) continue;
    const redFor = r.ci === "failure" && r.ciAt ? now - Date.parse(r.ciAt) : NaN;
    const why = [r.lease === "lapsed" && "lease lapsed", r.land && r.merge?.state === "refused" && "land, gate refused",
      redFor >= redHours * 3600e3 && `ci red ${ageLabel(r.ciAt, now)}`].filter(Boolean);
    if (!why.length) continue;
    const host = m[1].toLowerCase();
    out.push({ number: r.number, owner, host, why: why.join("; "), route: FOREIGN_ROUTE[host] });
  }
  return out;
}
/** One line per foreignLapsed row: `FOREIGN-LAPSED #n <owner> (<why>) → <route>`. Pure. */
export const foreignLapsedLines = (rows) => rows.map((f) => `FOREIGN-LAPSED #${f.number} ${f.owner} (${f.why}) → ${f.route}`);

/** The gate rows a tap clears (#7739 R6, #7905 m2): the label each needs. merge-gate CONFIG_LABEL / RAISE_LABEL. */
export const TAP_ROWS = Object.freeze({ config: "config-ok", raise: "ratchet-raise" });

/**
 * TAPS (#7739 R6): the open ready + `land` PRs whose merge gate refused them on `config` and/or `raise` ONLY, so one
 * tap each (or two) lands them; the orchestrator asks for them in one batch. A row is out when its gate refused any
 * other row, its own ci.yml is red or a job failed, or it is a draft or carries `hold`. The `gate` description is cut
 * at 140 chars: a refusal whose line lost its last row (`retest=`) cannot prove "only", so it goes to `cut`, never to
 * `due`. Pure. @returns {{ due: {number:number, title:string, needs:string[], rows:string[], at:string|null}[], cut: {number:number, rows:string[]}[] }}
 */
export function taps(rows) {
  const due = [], cut = [];
  for (const r of rows || []) {
    if (r.draft || !r.land || r.hold || r.readError) continue;
    const m = r.merge;
    if (m?.state !== "refused" || !m.rows?.length) continue;
    if (!m.rows.every((x) => x in TAP_ROWS)) continue;
    if (["failure", "retried", "cancelled", "timed_out", "paused"].includes(r.ci) || (r.failing || []).length) continue;
    if (!/\bretest=/.test(m.description || "")) { cut.push({ number: r.number, rows: m.rows }); continue; }
    due.push({ number: r.number, title: r.title || "", needs: m.rows.map((x) => TAP_ROWS[x]), rows: m.rows, at: m.at || null });
  }
  return { due, cut };
}

/** `TAP #n <labels> — <title> (refused <age>)` per due PR, `TAP? #n` per cut line, then `= taps: <n> due`. Pure. */
export function tapLines(t, { now = Date.now() } = {}) {
  const lines = t.due.map((d) => `TAP #${d.number} ${d.needs.join(" + ")} — ${clip(d.title, 60)}${d.at ? ` (refused ${ageLabel(d.at, now)})` : ""}`);
  for (const c of t.cut) lines.push(`TAP? #${c.number} ${c.rows.map((x) => `${x}=FAIL`).join(" ")} (gate line cut before retest=: read it with --pr ${c.number})`);
  lines.push(`= taps: ${t.due.length} due${t.cut.length ? `, ${t.cut.length} unsure` : ""}`);
  return lines;
}

/** Minutes the orchestrator has to answer a `needs-orchestrator` request: one LIGHT cycle (skill `dispatcher`
 *  other-hosts.md §Cross-host requests and ownership, #8075 row 9). Kept at 30 on review (#12072 row 2): LIGHT (:04),
 *  REQUESTS (:19), FULL (:34) and REQUESTS (:49) each run the request scan (routines.md §REQUESTS), so the longest
 *  wait to the next scan is 15 min, and STALE means at least one scan passed the request by. */
export const ACK_DEADLINE_MIN = 30;
const ORCH_COMMENT = /^\s*orchestrator(?:-ack)?:/i;
// A request may follow the writer's host token on the same line (`DAD: request-id: dad-13164-hook`; R10 E2, #13426:
// 11 of 13 DAD asks led with `DAD:` and were invisible to this scan). lib/host-token.mjs is the token grammar.
const REQUEST_COMMENT = /^\s*(?:(?:DAD:|(?:cursor|codex|grok|antigravity):\S+)[ \t]+)?(?:request(?:[ -]id)?|nonce)(?:[ \t]*:[ \t]*|[ \t]+)([A-Za-z0-9][\w.-]*)(?=[ \t:\r\n]|$)/i;
// A later line may carry the nonce too, but only in the `request-id:` / `nonce:` colon form, at the line's start
// (#13465: the DAD hand-back on #13171 put `request-id: dad-13171-hook-…` on its LAST line and stayed STALE).
const REQUEST_LINE = /^[ \t]*(?:(?:DAD:|(?:cursor|codex|grok|antigravity):\S+)[ \t]+)?(?:request[ -]id|nonce)[ \t]*:[ \t]*([A-Za-z0-9][\w.-]*)(?=[ \t:\r]|$)/im;
// Examples are not a legacy unmarked ask, even if they're the sole comment: a marker inside a code fence, an inline
// code span or a `>` quote (#13465: prose outside those is a live line, never an example).
const REQUEST_EXAMPLE = /(?:request(?:[ -]id)?|nonce)(?:[ \t]*:|[ \t]+[A-Za-z0-9])/i;
const QUOTED = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))|`[^`\n]+`|^[ \t]*>[^\n]*$/gm;
/** The nonce a request comment carries, or `example` when its only marker is quoted. Pure. */
function requestNonce(body) {
  const first = REQUEST_COMMENT.exec(body)?.[1];
  if (first) return { nonce: first };
  const quoted = [];
  const live = body.replace(QUOTED, (m) => { quoted.push(m); return ""; });
  const later = REQUEST_LINE.exec(live)?.[1];
  if (later) return { nonce: later };
  return { nonce: null, example: quoted.some((q) => REQUEST_EXAMPLE.test(q)) };
}
const ACK_COMMENT = /^\s*orchestrator-ack:[ \t]+([A-Za-z0-9][\w.-]*)(?=[ \t:\r\n]|$)/i;
const ANY_ACK = /^\s*orchestrator-ack:/i;

/** Match ACKs on the same item by exact comment ID or unambiguous request nonce. Old single-request items may
 *  have an unmarked initial request. A bare ACK or unrelated comment cannot settle a marked request. An item whose
 *  request lives only in the label or the body (no comment but the orchestrator's) is settled by any
 *  `orchestrator-ack:` comment posted after the item was created: there is no ID or nonce to cite (#12072 row 5,
 *  #12065 printed `pending` after its 20:49Z ack). An ack counts only from a Board login (#13119). */
export function needsOrchRow(item, comments, now = Date.now()) {
  const list = [...(Array.isArray(comments) ? comments : [])]
    .sort((a, b) => Date.parse(a?.created_at || 0) - Date.parse(b?.created_at || 0) || Number(a.id ?? 0) - Number(b.id ?? 0));
  // Only a Board login's comment acks (#13119 m1), as orch-restore and brief read the bus; a comment with no
  // login (fixtures, a pre-filtered page) stays trusted, per trustedAuthor.
  const ackOf = (c) => (trustedAuthor(c?.user?.login) ? ACK_COMMENT.exec(String(c?.body || ""))?.[1] : undefined);
  const citedIds = new Set(list.map(ackOf).filter(Boolean));
  const candidates = list.flatMap((c, index) => {
    const body = String(c.body || "");
    if (ORCH_COMMENT.test(body)) return [];
    const { nonce, example } = requestNonce(body);
    if (example) return [];
    return [{ id: c.id == null ? null : String(c.id), nonce, at: c.created_at, index }];
  });
  const requests = candidates.filter((c) => c.nonce);
  if (!requests.length) {
    const cited = candidates.filter((c) => citedIds.has(c.id));
    if (cited.length === 1) requests.push(cited[0]);
    else if (candidates.length === 1) requests.push(candidates[0]);
  }
  const settled = new Set();
  list.forEach((c, index) => {
    const ref = ackOf(c);
    if (!ref) return;
    const exact = requests.find((r) => r.id === ref);
    const byNonce = exact ? [] : requests.filter((r) => r.nonce === ref);
    const request = exact ?? (byNonce.length === 1 ? byNonce[0] : null);
    if (request && request.index < index) settled.add(request.index);
  });
  const pending = requests.filter((r) => !settled.has(r.index));
  const labelAck = candidates.length ? null
    : list.find((c) => trustedAuthor(c?.user?.login) && ANY_ACK.test(String(c.body || "")) && !(Date.parse(c.created_at) < Date.parse(item.created_at || "")));
  const acked = requests.length > 0 ? !pending.length : Boolean(labelAck);
  const at = pending[0]?.at ?? requests.at(-1)?.at ?? item.created_at ?? null;
  const ageMin = (now - Date.parse(at || "")) / 60000;
  const state = acked ? "acked" : Number.isFinite(ageMin) && ageMin > ACK_DEADLINE_MIN ? "STALE" : "pending";
  return { number: item.number, kind: item.pull_request ? "PR" : "issue", title: String(item.title || ""), at, age: ageLabel(at, now), state,
    pending: pending.map(({ id, nonce, at }) => ({ id, nonce, at })),
    ...(Array.isArray(comments) ? {} : { readError: comments?.error || "comments unread" }) };
}
/** `NEEDS-ORCH #n <age> <state> (<kind>) — <title>` per open request. An acked item that still carries the label is
 *  no request: it folds into one `NEEDS-ORCH acked, still labelled` line naming the label to drop (R10 E2: 4 answered
 *  items kept the label and alarmed every scan). An unlabelled item's request (found by its `request-id:` comment)
 *  says `no label`. Pure. */
export const needsOrchLines = (rows) => {
  const lines = [], acked = [];
  for (const r of rows) {
    if (r.readError) { lines.push(`NEEDS-ORCH #${r.number} ${r.age} unknown (${r.kind}) — ${clip(r.title, 60)} (read error: ${r.readError})`); continue; }
    if (r.state === "acked") { if (!r.unlabelled) acked.push(r.number); continue; }
    const ids = r.pending?.map(({ id, nonce }) => nonce || id).filter(Boolean) ?? [];
    const requests = ids.length ? ` [requests ${ids.slice(0, 4).join(",")}${ids.length > 4 ? `, +${ids.length - 4}` : ""}]` : "";
    lines.push(`NEEDS-ORCH #${r.number} ${r.age} ${r.state} (${r.kind}${r.unlabelled ? ", no label" : ""}) — ${clip(r.title, 60)}${requests}${r.state === "STALE" ? ` → orchestrator-ack: <request-id> · <ruling> within ${ACK_DEADLINE_MIN} min` : ""}`);
  }
  if (acked.length) lines.push(`NEEDS-ORCH acked, still labelled: ${acked.map((n) => `#${n}`).join(" ")} → remove needs-orchestrator (one DELETE each)`);
  return lines;
};

/** Days back an unlabelled `request-id:` ask is still scanned: older asks predate the E2 grammar (#13426). */
export const REQUEST_SCAN_DAYS = 3;

/** Open PRs that carry a `request-id:` comment but no `needs-orchestrator` label (R10 E2: 11 of 13 DAD asks had no
 *  label). Only a marked request counts here, never a legacy unmarked comment, and only one still pending and newer
 *  than REQUEST_SCAN_DAYS. Reads the PR and comment pages `measure` already cached. GET only. Pure over `snap`. */
export function unlabelledRequests(snap, skip = new Set(), now = Date.now(), unread = []) {
  if (typeof snap.openPrs !== "function" || typeof snap.pr !== "function") return [];
  const list = snap.openPrs();
  if (list?.error || !Array.isArray(list?.json)) { unread.push(`open PRs: ${list?.error || "malformed list"}`); return []; }
  if (list.truncated) unread.push(`open PRs: only the first ${list.json.length} were listed`);
  const rows = [];
  for (const it of list.json) {
    if (!Number.isSafeInteger(it?.number) || skip.has(it.number)) continue;
    const detail = snap.pr(it.number), pr = detail?.json;
    if (!pr) { unread.push(`#${it.number}: ${detail?.error || "PR unread"}`); continue; }
    const comments = ownershipComments(snap, pr);
    if (!Array.isArray(comments)) { unread.push(`#${it.number}: ${comments.error}`); continue; }
    const row = needsOrchRow({ ...pr, pull_request: pr.pull_request || {} }, comments, now);
    const marked = row.pending.filter((p) => p.nonce && now - Date.parse(p.at || "") < REQUEST_SCAN_DAYS * 86_400_000);
    if (row.state !== "acked" && marked.length) rows.push({ ...row, pending: marked, unlabelled: true });
  }
  return rows;
}

/** Every open issue and PR carrying `needs-orchestrator`, with its complete bounded comment history, plus every open
 *  PR whose pending `request-id:` comment has no label (unlabelledRequests). GET only.
 *  https://docs.github.com/en/rest/issues/issues#list-repository-issues */
export function measureNeedsOrch(snap, now = Date.now()) {
  const seen = new Set();
  const read = (p) => {
    const r = snap.get(p);
    const page = p.split("&page=").at(-1);
    if (r?.error) return { error: `labelled items page ${page}: ${r.error}` };
    if (!Array.isArray(r?.json) || r.json.length > 100) return { error: `labelled items page ${page}: malformed list` };
    for (const it of r.json) {
      if (!Number.isSafeInteger(it?.number) || it.number < 1 || seen.has(it.number))
        return { error: `labelled items page ${page}: invalid or duplicate item number` };
      seen.add(it.number);
    }
    return r;
  };
  const listed = listAll("issues?labels=needs-orchestrator&state=open", read, undefined, 10);
  if (listed.error) return { error: listed.error, rows: [] };
  const commentUrls = listed.rows.flatMap((it) => commentPlan(it).list || []);
  if (commentUrls.length && typeof snap.prefetch === "function") snap.prefetch(commentUrls);
  const rows = listed.rows.map((it) => needsOrchRow(it, ownershipComments(snap, it), now));
  const unread = [];
  rows.push(...unlabelledRequests(snap, seen, now, unread));
  return { rows: rows.sort((a, b) => a.number - b.number), ...(unread.length ? { unread } : {}) };
}

/** What the needs-orchestrator scan could not read, one string each; [] = a complete scan. --brief exits 4 on any, so
 *  orch-cycle reads the step as failed, not as "no request waits" (#16207). Pure. */
export const needsOrchUnread = (scan) => (scan?.error ? [scan.error]
  : [...(scan?.rows || []).filter((r) => r.readError).map((r) => `#${r.number}: ${r.readError}`), ...(scan?.unread || [])]);
/** The CLI's exit once it has printed: 4 when a row is degraded or the needs-orchestrator scan is incomplete. Pure. */
export const printedExit = (result, scan = null) => (degraded(result).length || needsOrchUnread(scan).length ? 4 : 0);

export function parseArgs(argv) {
  const out = { json: false, only: null, alarm: false, brief: false, sessions: [], state: null, blocks: null, account: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--alarm") out.alarm = true;
    else if (a === "--brief") out.brief = true;
    else if (a === "--taps") out.taps = true;
    else if (a === "--coverage") out.coverage = true;
    else if (a === "--sessions") {
      if (!argv[i + 1]) return { error: "--sessions needs a saved list_sessions page" };
      out.sessions.push(argv[++i]);
    }
    else if (a === "--state") {
      if (!argv[i + 1]) return { error: "--state needs the orchestrator's state.json" };
      out.state = argv[++i];
    }
    else if (a === "--blocks") {
      if (!argv[i + 1]) return { error: "--blocks needs a saved #1780 comments file" };
      out.blocks = argv[++i];
    }
    else if (a === "--account") {
      if (!argv[i + 1]) return { error: "--account needs a fleet-roles account key" };
      out.account = argv[++i];
    }
    else if (a === "--pr") {
      const ns = String(argv[++i] ?? "").split(",").map(Number);
      if (!ns.every((n) => Number.isInteger(n) && n > 0)) return { error: `--pr needs a positive integer or a comma list (got ${argv[i]})` };
      out.only = ns.length === 1 ? ns[0] : [...new Set(ns)];
    } else if (a === "--merged-since") {
      out.mergedSince = parseSince(argv[++i]);
      if (!out.mergedSince) return { error: `--merged-since needs an ISO time or 30m / 3h / 2d (got ${argv[i]})` };
    } else return { error: `unknown arg: ${a}` };
  }
  if (out.mergedSince && (out.only != null || out.alarm || out.brief)) return { error: "--merged-since is its own list; it takes --json only" };
  if (out.brief && (out.json || out.alarm)) return { error: "--brief is its own output; drop --json / --alarm" };
  if (out.taps && (out.brief || out.alarm || out.mergedSince)) return { error: "--taps is its own list; it takes --json and --pr only" };
  // --state only names the live sentinel on the --sessions text lines; anywhere else it was silently dropped (#13119 m2).
  if (out.state && (!out.sessions.length || out.json)) return { error: "--state names the sentinel for the --sessions text lines only; it needs --sessions and no --json" };
  if (out.coverage && (!out.sessions.length || out.json || out.brief || out.alarm || out.taps || out.mergedSince || out.only != null))
    return { error: "--coverage is its own list over every open PR; it needs --sessions (and takes --state, --blocks, --account) only" };
  if ((out.blocks || out.account) && !out.coverage && !out.sessions.length)
    return { error: "--blocks / --account name the coverage sentinel; they need --sessions or --coverage" };
  return out;
}

/** #15059: --coverage's recorded sentinel ids from state.json and the saved #1780 blocks, scoped to the caller's
 *  account (`--account`, else APEX_ACCOUNT, else APEX_ORCH_ENV). Pure given `blockText`. */
export function coverageRecorded({ state = null, blockText = "", account = "", env = process.env } = {}) {
  return recordedSentinels({ state, blockText, scope: blockScope({ account, env }) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `usage: node tools/ci/pr-board.mjs [--json | --brief] [--pr <n>[,<n>…]] [--alarm] [--sessions <saved list_sessions page> ... [--state scratch/orch/state.json]] | --merged-since <T> [--json]
       node tools/ci/pr-board.mjs --coverage --sessions <page> ... [--state scratch/orch/state.json] [--blocks <#1780 comments>] [--account <key>]

--coverage (#12309) prints one \`UNCOVERED #n (<why>) → re-home …\` line per open PR that neither a live owner, the live
sentinel (an ownerless row), the live shepherd (a green draft with no live owner) nor a foreign host covers, one
\`OWNER-UNLISTED #n (other account or later page; lease <state>)\` line per owner session the pages do not hold (unknown, not uncovered), then ONE
\`= coverage <n> open: owner a, sentinel b, shepherd c, foreign d, unlisted e; uncovered k: #x …\` line. --brief/table with --sessions print it too.

--pr takes one number or a comma list (--pr 7949,7958 --brief: one line each). --merged-since <ISO | 30m | 3h | 2d> lists the PRs
merged into the deploy branch at/after T, oldest first (\`#n  <merged_at>  <title>\`), train/ PRs included; json keys: { since, prs: [{ number, title, mergedAt, head, url }] }.
It reads at most 10 pages of 100 closed PRs; when that cap stops it, stderr says so (the list may be short). A comma --pr skips a
closed or merged number with a stderr note; a single --pr that is not open exits 2.

--sessions (repeatable: every page of list_sessions {mine:true}) adds one \`UNOWNED-DEAD #n <owner> (archived|failed|disconnected) → WATCH #n\`
line per open PR whose Hand-off owner session child-health's DEAD test reads dead, and one \`OWNER-GONE #n <owner> (none) → WATCH #n\`
per unowned PR. OWNER-UNKNOWN flags an unlisted owner for reconciliation (with --json: on stderr). --json adds ownerGone. A \`land\` PR whose owner is archived or none
folds into ONE \`AT-LAND …\` line naming the live sentinel (tagged on the pages, or --state's \`sentinel\` id): expected, no WATCH. --json always adds \`ownerless\` (true|false; true for a
train/ PR and a ready \`land\` cursor:/codex:/grok: row; null for a draft, another foreign row, or an unlisted owner): the PR sentinel's reconcile
test, which counts a dead owner only with --sessions; with --sessions also \`ownerlessDraft\` (archived|failed|disconnected for a draft whose owner session is dead, else null).

--brief prints ONE line per PR (state, ci, ready, merge, suggestion, sha7, plan done/total, owner session, flags, why, the Plan's now: item),
then one \`FOREIGN-LAPSED #n <owner> (<why>) → <runner>\` line per cursor:/codex:/grok:-owned PR whose lease lapsed, whose
land gate refused it, or whose head ci.yml has sat red ${FOREIGN_RED_HOURS} h or more (any lease) (the table prints them too; --json adds foreignLapsed), one \`NEEDS-ORCH #n <age> acked|pending|STALE\`
line per open issue or PR carrying needs-orchestrator (STALE: no orchestrator-ack: within ${ACK_DEADLINE_MIN} min; skipped with --pr),
and a \`= pr-board: <n> open (<tally>)\` line: what an orchestrator acts on, ~1 KB for 7 PRs against ~10 KB of --json.
Read-only board of every open PR into ${DEPLOY}: draft/ready, mergeable_state,
auto-merge (method), ci.yml state on the head, failing jobs, the ready-gate verdict (READY: Structural guards),
the merge-gate verdict (MERGE: land.yml's \`gate\` commit status, the required check: state, age, measured tip; flags
STALE > 45 min or a moved tip, REFUSED <rows>, ARM-RACE passed but unarmed > 5 min, CLEAN-UNARMED passed, clean,
unarmed > 30 min or on a moved tip),
the lane:<host> label (LANE)
and the Hand-off block's owner (OWNER), its lease (LEASE: live|parked|lapsed|open|landing|released, from \`owner: <id> until <ISO>\`),
the distinct adopting sessions (ADOPTED; \`churn\` at ${CHURN_ADOPTIONS}+), and a SUGGESTION (LAND READY SYNC FIX FOREIGN-ARM RETRIGGER WAIT NONE); STATE shows +land, SUGGEST (HOLD) for the hold label.
Each SYNC/FIX row also prints needs-sync.mjs's verdict (= sync needed: conflict|union-conflict|stale-red|retest-refused|gate-refused|tip-crossed|tip-red|no; git fetch, no writes; no local merge, so tip-crossed needs needs-sync.mjs itself).
--taps lists the ready + land PRs whose merge gate refused ONLY config and/or raise (#7739 R6): one \`TAP #n config-ok + ratchet-raise — <title>\`
line each, \`TAP? #n\` when the 140-char gate line was cut before retest=, then \`= taps: <n> due\`; a red ci.yml or failed job keeps a PR off it.
--alarm prints only the stall alarm: PRs ready > ${ALARM_HOURS} h, green, no hold label, no push
(\`= alarm none|<n> stalled\`; exit 1 when any). Requests go through tools/lib/pr-snapshot.mjs (ETag cache).
Exit 0 printed, 1 --alarm hit, 2 bad args, 3 token or the open-PR list read failed, 4 printed but a row is degraded
(one PR's own read failed: that row says READ-ERROR, suggests WAIT, and stderr names it) or --brief's NEEDS-ORCH scan is incomplete.`);
  const args = parseArgs(argv);
  if (args.error) {
    console.error(`pr-board: ${args.error}`);
    process.exit(2);
  }
  if (args.account) {
    try { loadAccount(undefined, { account: args.account }); }
    catch (e) { console.error(`pr-board: ${e.message}`); process.exit(2); }
  }
  let sessionRows = null;
  if (args.sessions.length) {
    try { sessionRows = args.sessions.flatMap((f) => sessionsFrom(fs.readFileSync(f, "utf8"))); } catch (e) {
      console.error(`pr-board: --sessions: ${e.message}`);
      process.exit(2);
    }
  }
  const snapshot = createSnapshot();
  if (args.mergedSince) {
    const m = mergedSince(args.mergedSince, { request: snapshot.get });
    if (m.error) { console.error(`pr-board: ${m.error}`); process.exit(3); }
    if (m.capped) console.error(`pr-board: --merged-since stopped at the ${m.capped}-page cap; older merges since T may be missing`);
    console.log(args.json ? JSON.stringify({ since: args.mergedSince, prs: m.prs }, null, 2) : mergedLines(args.mergedSince, m.prs).join("\n"));
    process.exit(0);
  }
  const v = measure({ only: args.only, snapshot });
  if (!v.ok) {
    console.error(`pr-board: ${v.error}`);
    process.exit(v.badArgs ? 2 : 3);
  }
  for (const n of v.skipped || []) console.error(`pr-board: skipped #${n} (not open into ${DEPLOY})`);
  const bad = degraded(v);
  for (const r of bad) console.error(`pr-board: degraded #${r.number} (${r.readError})`);
  const okExit = printedExit(v);
  if (args.alarm) {
    const lines = alarmLines(v.rows);
    if (args.json) console.log(JSON.stringify({ stalled: stalled(v.rows), requests: v.requests }, null, 2));
    else console.log(lines.join("\n"));
    process.exit(stalled(v.rows).length ? 1 : okExit);
  }
  if (args.taps) {
    snapshot.save();
    const t = taps(v.rows);
    console.log(args.json ? JSON.stringify(t, null, 2) : tapLines(t).join("\n"));
    process.exit(okExit);
  }
  // needs-sync.mjs runs FIRST for every row the board would send to SYNC or FIX
  // (a red may be stale, a "dirty" may be generated-file-only): one verdict line each.
  const sync = {};
  if (!args.coverage) for (const r of v.rows) if (r.suggest === "SYNC" || r.suggest === "FIX") sync[r.number] = needsSync(r.branch, { request: snapshot.get });
  const needsOrch = args.brief && args.only == null ? measureNeedsOrch(snapshot) : null;
  snapshot.save();
  const syncLine = (n) => (sync[n].ok ? `${verdictLine(sync[n])} (${sync[n].why})` : `= sync needed: unknown (${sync[n].error})`);
  const gone = sessionRows ? ownerGone(v.rows, sessionRows) : [];
  const goneBy = new Map(gone.map((g) => [g.number, g]));
  const foreign = foreignLapsed(v.rows);
  const foreignBy = new Map(foreign.map((f) => [f.number, f]));
  if (args.coverage) { /* only the coverage lines below */ }
  else if (args.brief) console.log(brief(v, { sync, needsOrch }));
  else if (args.json) console.log(JSON.stringify({ rows: v.rows.map((r) => ({ ...r, ...(sync[r.number] ? { sync: sync[r.number] } : {}), foreignLapsed: foreignBy.get(r.number) || null, ownerless: ownerless(r, goneBy.get(r.number) || null), ...(sessionRows ? { ownerGone: goneBy.get(r.number) || null, ownerlessDraft: ownerlessDraft(r, sessionRows) } : {}) })) }, null, 2));
  else {
    console.log(render(v));
    for (const n of Object.keys(sync)) console.log(`#${n} ${syncLine(n)}`);
    for (const l of foreignLapsedLines(foreign)) console.log(l);
  }
  for (const l of boardStderr({ json: args.json, sessions: sessionRows, gone })) console.error(l);
  if (sessionRows && !args.json) {
    let blockText = "";
    if (args.coverage && args.blocks) {
      try { blockText = fs.readFileSync(args.blocks, "utf8"); }
      catch (e) { console.error(`pr-board: --blocks: ${e.message}`); process.exit(2); }
    }
    const recorded = args.coverage
      ? coverageRecorded({ state: readState(args.state), blockText, account: args.account || "" })
      : recordedSentinels({ state: readState(args.state) });
    const live = liveSentinel(sessionRows, recorded);
    const unlisted = live ? null : unlistedSentinel(sessionRows, recorded);
    const sentinel = live || (unlisted && { id: unlisted, live: false });
    if (!args.coverage) {
      for (const l of ownerGoneLines(gone, { sentinel })) console.log(l);
      console.log(`= owner-gone: ${gone.length} of ${v.rows.length} open PR(s) (${sessionRows.length} saved session rows)`);
    }
    for (const l of coverageLines(coverage(v.rows, sessionRows, { sentinel: live, shepherd: liveShepherd(sessionRows) }))) console.log(l);
  }
  for (const why of needsOrchUnread(needsOrch)) console.error(`pr-board: NEEDS-ORCH unread (${why})`);
  process.exitCode = printedExit(v, needsOrch);
}
