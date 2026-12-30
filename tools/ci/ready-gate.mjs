#!/usr/bin/env node
// ready-gate.mjs — the worker's local pre-flip check: refuse draft→ready unless the draft tip is proven green.
// @doc Pre-flip gate: open draft, Plan closed, Structural guards or the local tooling-fast stamp green on the tip, memory ok.
// @skill steward
//
// Tip-green without tooling-fast is how #1111 burned a Structural guards red that a local suite would have caught
// first. docs/plans/2026-10-27-orchestration-redesign.md §4.2: the worker runs it, flips ready, adds `land`; the
// landing gate is merge-gate.mjs, run by CI as the `gate` check. A `--pr` run still writes the ready receipt
// (artifacts/ready-gate/<pr>.json, tools/lib/gate-receipt.mjs) as a local record of the verdict, but NO hook reads
// it: merge_policy.py left with the hook reset of 2026-11-03 and github-mcp-guard.sh allows the draft→ready flip
// (tests/unit/agent-scope-hooks.test.mjs). Running this gate before the flip is the worker's discipline, not a hook.
//
//   node tools/ci/ready-gate.mjs                 # HEAD
//   node tools/ci/ready-gate.mjs --sha <sha>
//   node tools/ci/ready-gate.mjs --pr <n>        # that PR: open draft, Plan closed, head green, memory marker
//   node tools/ci/ready-gate.mjs <n>             # the same: a bare PR number is --pr (prArg, #13315)
//   node tools/ci/ready-gate.mjs --json
//   node tools/ci/ready-gate.mjs --local         # local stamp only (no API)
//
// With --pr it also prints one `advisory:` line from the pre-flip probe (preflip-probe.mjs): never a block.
// And one `flag: ratchet-raise` line when the diff adds or grows a tests/data/ratchets.d value with no `ratchet-raise`
// label (ratchetRaiseFlag, #13182 R3): never a block, never a label.
//
// With --pr the body's `## Plan` checklist (AGENTS.md rule 12) must be closed: an item neither ticked nor struck is
// work the PR says is not done, so a green tip still reads `plan-open`. An item starting `land:` (or the older
// `READY to`) is the landing step itself and never blocks. A body with no Plan section only warns.
//
// Exit: 0 green, 1 red / pending / no evidence / Plan open / not a draft, 3 no token / API error (unless --local).
// Prints one `= ready-gate <state>` line.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, REPO } from "./github-api.mjs";
import { exitIfHelp, prArg } from "../lib/cli-args.mjs";
import { commitTreeId } from "../lib/work-tree-id.mjs";
import { writeReceipt } from "../lib/gate-receipt.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Sidecar written by a full green tooling-fast suite (see tooling-fast.mjs). */
const LOCAL_STAMP = path.join(ROOT, "artifacts/logs/tooling-fast-ready.sha");
const LOCAL_LOG = path.join(ROOT, "artifacts/logs/tooling-fast-suite.log");
/** Aggregator job name in ci.yml; its shards are tooling A–D (four since 2026-10-24). */
export const GUARDS_JOB = "Structural guards";
export const GUARDS_A = "Structural guards (tooling A)";
export const GUARDS_B = "Structural guards (tooling B)";
export const GUARDS_C = "Structural guards (tooling C)";
export const GUARDS_D = "Structural guards (tooling D)";

/** Newest check-run per name (by attempt id, with started_at as the fallback). */
export function newestByName(checkRuns) {
  const by = new Map();
  for (const c of checkRuns || []) {
    if (!c || !c.name) continue;
    const cur = by.get(c.name);
    const t = Date.parse(c.started_at || "") || 0;
    const ct = cur ? (Date.parse(cur.started_at || "") || 0) : -Infinity;
    const hasIds = c.id > 0 && cur?.id > 0;
    // A skipped run (a `CI ignored:` edit/label event on the same head) is never evidence over a real one.
    const skipped = (r) => r.conclusion === "skipped";
    if (cur && skipped(c) !== skipped(cur)) { if (skipped(cur)) by.set(c.name, c); continue; }
    if (!cur || (hasIds ? c.id > cur.id : t > ct)) by.set(c.name, c);
  }
  return by;
}

/**
 * Pure verdict from check-runs for one tip SHA.
 * @returns {{ state: "passed"|"failed"|"pending"|"none", evidence: string, code: number }}
 */
export function guardsVerdict(checkRuns) {
  const by = newestByName(checkRuns);
  const agg = by.get(GUARDS_JOB);
  if (agg) {
    if (agg.status && agg.status !== "completed") return { state: "pending", evidence: `${GUARDS_JOB} ${agg.status}`, code: 1 };
    if (agg.conclusion === "success") return { state: "passed", evidence: `${GUARDS_JOB} success`, code: 0 };
    if (agg.conclusion === "failure" || agg.conclusion === "timed_out") return { state: "failed", evidence: `${GUARDS_JOB} ${agg.conclusion}`, code: 1 };
    // cancelled / skipped / neutral — fall through to the shards (reuse-draft path)
  }
  // Every shard must report (review 2026-10-27 WP-L8): A+B green with C/D missing or never started is NOT green.
  const names = [GUARDS_A, GUARDS_B, GUARDS_C, GUARDS_D];
  const shards = names.map((n) => by.get(n)).filter(Boolean);
  if (shards.length) {
    const bad = shards.filter((j) => j.status === "completed" && (j.conclusion === "failure" || j.conclusion === "timed_out"));
    if (bad.length) return { state: "failed", evidence: bad.map((j) => `${j.name} ${j.conclusion}`).join("; "), code: 1 };
    const running = shards.filter((j) => j.status && j.status !== "completed");
    if (running.length) return { state: "pending", evidence: `${running.map((j) => j.name).join("/")} still running`, code: 1 };
    const missing = names.filter((n) => !by.get(n));
    if (missing.length) return { state: "pending", evidence: `${missing.join(", ")} missing (all four tooling shards must report)`, code: 1 };
    if (shards.every((j) => j.conclusion === "success")) return { state: "passed", evidence: `${shards.map((j) => j.name).join(" + ")} success`, code: 0 };
  }
  if (!agg && !shards.length) return { state: "none", evidence: "no Structural guards check-run on tip", code: 1 };
  return { state: "pending", evidence: `Structural guards inconclusive (agg=${agg?.conclusion || "—"}; ${names.map((n) => `${n.slice(-2, -1)}=${by.get(n)?.conclusion || "—"}`).join(" ")})`, code: 1 };
}

/** Tip and stamp match when either is a prefix of the other (min 7 hex). */
export function shaPrefixMatch(tip, stamped) {
  const a = String(tip || "").toLowerCase();
  const b = String(stamped || "").toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(a) || !/^[0-9a-f]{7,40}$/.test(b)) return false;
  return a.startsWith(b) || b.startsWith(a);
}

/** Local evidence: suite log terminal passed AND the stamp matches the tip. A stamp written since 2026-10-09
 *  carries `tree=<hash>`: the tree the suite MEASURED (possibly dirty). It matches when that hash is the tip
 *  commit's tree, i.e. exactly what was verified is what was committed (ledger M36). A legacy bare-sha stamp
 *  still matches by sha. */
export function localVerdict(tipSha, { stampPath = LOCAL_STAMP, logPath = LOCAL_LOG, read = fs.readFileSync, exists = fs.existsSync, treeOf = commitTreeId } = {}) {
  if (!tipSha || !/^[0-9a-f]{7,40}$/i.test(tipSha)) return { state: "none", evidence: "invalid tip sha for local stamp", code: 1 };
  if (!exists(stampPath)) return { state: "none", evidence: `no local stamp (${path.relative(ROOT, stampPath)}); run tooling-fast full suite`, code: 1 };
  let stamped = "", stampTree = "";
  try {
    const text = String(read(stampPath, "utf8")).trim();
    stamped = text.split(/\s+/)[0] || "";
    stampTree = (text.match(/\btree=([0-9a-f]{40,64})\b/) || [])[1] || "";
  } catch { return { state: "none", evidence: "unreadable local stamp", code: 1 }; }
  if (stampTree) {
    const tipTree = treeOf(tipSha);
    if (!tipTree) return { state: "none", evidence: `cannot resolve the tree of ${tipSha.slice(0, 7)} in this clone`, code: 1 };
    if (tipTree !== stampTree) {
      return { state: "failed", evidence: `the suite measured tree ${stampTree.slice(0, 7)}, tip ${tipSha.slice(0, 7)} is tree ${tipTree.slice(0, 7)} — HEAD moved or the verified edits are not what was committed; re-run tooling-fast on this tip`, code: 1 };
    }
  } else if (!shaPrefixMatch(tipSha, stamped)) {
    return { state: "failed", evidence: `local stamp ${stamped.slice(0, 7)} ≠ tip ${tipSha.slice(0, 7)} — re-run tooling-fast on this tip`, code: 1 };
  }
  if (!exists(logPath)) return { state: "none", evidence: "stamp present but tooling-fast-suite.log missing", code: 1 };
  let log = "";
  try { log = String(read(logPath, "utf8")); }
  catch { return { state: "none", evidence: "unreadable tooling-fast-suite.log", code: 1 }; }
  let last = null, logTree = "";
  for (const line of log.split("\n")) {
    const m = line.match(/=\s*run (passed|failed)\b/);
    if (m) last = m[1];
    const t = line.match(/=\s*tree ([0-9a-f]{40,64})\b/);
    if (t) logTree = t[1];
  }
  // Every subset run overwrites the suite log; the stamp and the log must be the same run.
  if (stampTree && logTree !== stampTree) return { state: "none", evidence: "tooling-fast-suite.log is from a different run than the stamp (tree differs or missing) — re-run the full suite", code: 1 };
  if (last === "passed") return { state: "passed", evidence: `local tooling-fast passed on ${stamped.slice(0, 7)}`, code: 0 };
  if (last === "failed") return { state: "failed", evidence: "local tooling-fast-suite.log = run failed", code: 1 };
  return { state: "none", evidence: "local suite log has no = run verdict", code: 1 };
}

/**
 * A ready flip on a PR GitHub already considers conflicting starts NO run (2026-10-26: #3785 flipped seconds after
 * #3737 landed; `= ci blocked`). `dirty` refuses; `unknown` means not computed yet: re-read, then refuse. Pure.
 * @returns {null | { state: "dirty"|"unknown", evidence: string }}
 */
export function mergeableProblem(state) {
  if (state === "dirty") return { state: "dirty", evidence: "GitHub reports mergeable_state dirty: sync first (node tools/ci/sync-pr.mjs <branch>); a ready flip on a conflicting PR starts no CI" };
  if (state === "unknown") return { state: "unknown", evidence: "GitHub has not computed mergeability yet (mergeable_state unknown): re-read before flipping" };
  return null;
}

/** Whether the PR already carries `land` (labels as names or {name}). Pure. */
export const hasLand = (labels) => (labels || []).some((l) => (typeof l === "string" ? l : l?.name) === "land");

/** The pre-flip PR shape: open and still a draft. Pure. @returns {null | { state: "not-draft"|"closed", evidence }} */
export function draftProblem(pull) {
  if (!pull) return null;
  if (pull.state && pull.state !== "open") return { state: "closed", evidence: `PR is ${pull.state}${pull.merged ? " (merged)" : ""}: nothing to flip` };
  if (pull.draft === false) {
    return { state: "not-draft", evidence: hasLand(pull.labels)
      ? "PR is already ready for review and carries `land`: let the gate check run"
      : "PR is already ready for review: add the `land` label and let the gate check run" };
  }
  return null;
}

/** One clear next-step line for the agent after a --pr verdict. Pure.
 *  Draft+green → flip ready then add `land`; already ready (`not-draft`) → add `land` only (do not flip again).
 *  A PR that already carries `land` (`labels`) gets no add-land line: nothing to do on not-draft, the flip alone on passed. */
export function nextAction(state, pr, repo = "brycejmurrin/f1-game", { labels = [] } = {}) {
  const n = Number(pr);
  if (!Number.isInteger(n) || n < 1) return null;
  // The gh api REST recipe (the GitHub MCP write route retired 2026-11-30, bash-guard.py): one POST per issue (several labels[] may share it), never a
  // whole-list replace, and the flip is the ccr ready_for_review endpoint (#8056 P4).
  const land = `next: gh api -X POST repos/${repo}/issues/${n}/labels -f 'labels[]=land'   (one POST per issue, several labels[] allowed; skill steward references/labels.md)`;
  const landed = hasLand(labels);
  if (state === "passed") {
    const flip = `next: gh api -X POST repos/${repo}/pulls/${n}/ccr/ready_for_review`;
    return landed ? [flip] : [flip, land];
  }
  if (state === "not-draft") {
    return landed ? null : [`${land}   (already ready: flip nothing; add land only)`];
  }
  return null;
}

/** --max-behind was the old distance-row knob; name its replacement in one line. Pure. */
/** The verdicts that call for a sync: needs-sync.mjs SYNC_VERDICTS, copied (#10509 H7-3). Not imported: needs-sync's
 *  imports would join merge-gate's protected import closure (merge-gate.test.mjs #5467); ready-gate.test.mjs pins the
 *  copy to SYNC_VERDICTS, so a new verdict fails that test until it is named here. */
export const SYNC_HINT_VERDICTS = Object.freeze(["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed"]);
export const SYNC_HINT = `sync only when needs-sync.mjs says ${SYNC_HINT_VERDICTS.join("|")}`;
export const MAX_BEHIND_GONE =
  `= ready-gate error — --max-behind is gone: the distance row was retired 2026-11-03; ${SYNC_HINT} (node tools/ci/needs-sync.mjs <branch>)`;

export function resolveSha({ sha, pr, git = spawnSync, request = api } = {}) {
  if (sha) {
    const r = git("git", ["rev-parse", "--verify", sha], { cwd: ROOT, encoding: "utf8" });
    if (r.status === 0) return { sha: r.stdout.trim(), error: null };
    if (/^[0-9a-f]{7,40}$/i.test(sha)) return { sha: sha.toLowerCase(), error: null };   // a CI head not in this clone
    return { sha: null, error: `cannot resolve --sha ${sha}` };
  }
  if (pr != null && pr !== "") {
    const n = Number(pr);
    if (!Number.isInteger(n) || n < 1) return { sha: null, error: `--pr expects a positive integer, got ${pr}` };
    const one = request(`pulls/${n}`);
    if (one.error) return { sha: null, error: `PR #${n}: ${one.error}` };
    const head = one.json?.head?.sha;
    if (!head || !/^[0-9a-f]{40}$/i.test(head)) return { sha: null, error: `PR #${n}: no head sha` };
    // File list for the memory gate (paginate; a big PR can exceed 100). A failed fetch must NOT look like an
    // empty diff (#2901 review): fail closed.
    const files = [], ratchetRows = [];
    let fileRows = 0, filesError = null, page = 1;
    for (;;) {
      const batch = request(`pulls/${n}/files?per_page=100${page > 1 ? `&page=${page}` : ""}`);
      if (batch.error) { filesError = batch.error; break; }
      const rows = Array.isArray(batch.json) ? batch.json : null;
      if (!rows) { filesError = "bad files payload"; break; }
      fileRows += rows.length;
      for (const row of rows) {
        if (row?.filename) files.push(row.filename);
        if (row?.previous_filename) files.push(row.previous_filename);   // a rename out of the store still removes memory
        if (RATCHET_FRAGMENT.test(row?.filename || "")) ratchetRows.push(row);   // #13182 R3: ratchetRaiseFlag
      }
      if (rows.length < 100) break;
      page++;
    }
    // GitHub caps this endpoint at 3000 files; an incomplete diff cannot clear the memory gate.
    const expectedFiles = one.json?.changed_files;
    if (!filesError && Number.isInteger(expectedFiles) && fileRows !== expectedFiles) filesError = `incomplete files list: received ${fileRows} of ${expectedFiles} changed files`;
    const labels = (one.json?.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
    return {
      sha: head, error: null, pr: n,
      pull: { number: n, head: one.json.head, base: one.json.base },
      state: one.json?.state || "open", draft: one.json?.draft !== false, merged: !!one.json?.merged,
      mergeableState: one.json?.mergeable_state ?? null,
      branch: one.json?.head?.ref || "", body: one.json?.body || "", title: one.json?.title || "",
      labels, files: filesError ? null : files, ratchetRows: filesError ? null : ratchetRows, filesError, author: one.json?.user?.login || "",
    };
  }
  const r = git("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) return { sha: null, error: "git rev-parse HEAD failed" };
  return { sha: r.stdout.trim(), error: null };
}

/** A bounded GitHub list read. A partial or malformed page must not clear the gate. */
function evidenceRows(endpoint, field, request) {
  const rows = [];
  const separator = endpoint.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const result = request(`${endpoint}${separator}per_page=100${page > 1 ? `&page=${page}` : ""}`);
    if (result.error) return { error: result.error };
    const batch = result.json?.[field];
    if (!Array.isArray(batch)) return { error: `unreadable ${field} payload` };
    rows.push(...batch);
    const total = result.json.total_count;
    if (Number.isInteger(total) && rows.length >= total) return { rows };
    if (batch.length < 100) return Number.isInteger(total) ? { error: `incomplete ${field} list` } : { rows };
  }
  return { error: `${field} exceeds the evidence page limit` };
}

function pullKey(pull) {
  const { number, head, base } = pull || {};
  if (!(number > 0 && head?.repo?.id > 0 && base?.repo?.id > 0 && head.ref && base.ref)) return null;
  return JSON.stringify([number, head.repo.id, head.ref, base.repo.id, base.ref]);
}

function scopedGuards(sha, pull, request) {
  const intended = pullKey(pull);
  if (pull && (!intended || pull.head.sha !== sha)) return { state: "none", evidence: "could not verify the intended PR and its tip", code: 1 };
  const { rows: workflows, error } = evidenceRows(`actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&event=pull_request`, "workflow_runs", request);
  if (error) return { error };
  const runs = [];
  for (const run of workflows) {
    if (run?.event !== "pull_request" || run.head_sha !== sha || String(run.path || "").replace(/@.*$/, "") !== ".github/workflows/ci.yml" ||
        !(run.id > 0 && run.check_suite_id > 0 && Number.isInteger(run.run_attempt) && run.run_attempt > 0) ||
        !Array.isArray(run.pull_requests) || run.pull_requests.length !== 1) continue;
    const [association] = run.pull_requests;
    const key = pullKey(association);
    if (!key || (pull && key !== intended) || association.head.sha !== sha || run.head_branch !== association.head.ref ||
        run.head_repository?.id !== association.head.repo.id || run.repository?.id !== association.base.repo.id) continue;
    runs.push({ run, key });
  }
  if (!runs.length) return { state: "none", evidence: "no ci.yml suite verified for the intended PR on tip", code: 1 };
  if (!pull && new Set(runs.map(({ key }) => key)).size > 1) {
    return { state: "none", evidence: "several PRs have ci.yml on this tip; pass --pr to identify the intended PR", code: 1 };
  }
  const names = new Set([GUARDS_JOB, GUARDS_A, GUARDS_B, GUARDS_C, GUARDS_D]);
  for (const { run } of runs.sort((a, b) => b.run.id - a.run.id)) {
    if (run.conclusion === "skipped") continue;
    const { rows: checks, error: checksError } = evidenceRows(`check-suites/${run.check_suite_id}/check-runs?filter=all`, "check_runs", request);
    if (checksError) return { error: checksError };
    let matches = checks.filter((c) => names.has(c?.name) && c.head_sha === sha && c.app?.slug === "github-actions" &&
      c.check_suite?.id === run.check_suite_id && c.details_url === `https://github.com/${REPO}/actions/runs/${run.id}/job/${c.id}`);
    // A rerun keeps its suite and run ID. Use GitHub's attempt-specific job list to exclude stale checks.
    if (run.run_attempt > 1 && matches.length) {
      const { rows: jobs, error: jobsError } = evidenceRows(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, "jobs", request);
      if (jobsError) return { error: jobsError };
      const ids = new Set(jobs.filter((j) => j?.run_id === run.id && j.run_attempt === run.run_attempt && j.head_sha === sha &&
        j.check_run_url === `https://api.github.com/repos/${REPO}/check-runs/${j.id}`).map((j) => j.id));
      matches = matches.filter((c) => ids.has(c.id));
    }
    // A CI-ignored edit/label event has only skipped guard checks. Unlike an incomplete suite it can be passed over.
    if (run.status === "completed" && matches.length && matches.every((c) => c.conclusion === "skipped")) continue;
    if (!matches.length) return { state: "pending", evidence: `no verified Structural guards from ci.yml run ${run.id} attempt ${run.run_attempt} yet`, code: 1 };
    return guardsVerdict(matches);
  }
  return { state: "none", evidence: "no Structural guards executed in the intended PR's ci.yml suites on tip", code: 1 };
}

/** Decide the tip: Structural guards in a verified PR CI suite; with no suite at all, the local stamp. A pending suite
 *  waits (D-046: the draft run finishes before the flip), whatever the stamp says. */
export function evaluate({ sha, pull, localOnly = false, request = api, localOpts } = {}) {
  if (!sha) return { state: "none", evidence: "no tip sha", code: 1, sha: null, source: null };
  const local = localVerdict(sha, localOpts);
  if (localOnly) return { ...local, sha, source: "local" };
  const remote = scopedGuards(sha, pull, request);
  if (remote.error) {
    if (local.state === "passed") return { ...local, sha, source: "local-fallback", apiError: remote.error };
    return { state: "unknown", evidence: remote.error, code: 3, sha, source: "api" };
  }
  if (remote.state === "passed" || remote.state === "failed") return { ...remote, sha, source: "ci" };
  // pending: the draft CI run on this head is still live, and D-046 (Bryce 2026-11-21 ~04:20Z) flips draft→ready only
  // after it finishes (the flip cancels the same head's draft run), so a local stamp never unblocks it (#10653-3);
  // --wait polls it to a verdict. none (no ci.yml run on the tip): a local green stamp stands in.
  if (remote.state === "pending") return { ...remote, sha, source: "ci", evidence: `${remote.evidence} — D-046: the draft CI run must finish before the ready flip${local.state === "passed" ? " (a local stamp does not stand in for a live run)" : ""}; re-run with --wait` };
  if (local.state === "passed") return { ...local, sha, source: "local" };
  return { ...remote, sha, source: "ci" };
}

/** The `= ready-gate …` line; sha is the FULL 40 chars (#2430). */
export function verdictLine(v) {
  return `= ready-gate ${v.state} — ${v.evidence} sha=${v.sha || ""} source=${v.source || "—"}`;
}

/** Plan checklist text. Cursor Cloud's ManagePullRequest writes only inside `<!-- CURSOR_AGENT_PR_BODY_* -->`:
 *  prefer that slice's Plan when it has checklist items; otherwise the body with HTML comments removed. */
export function planBodySource(body) {
  const raw = String(body || "");
  const agent = /<!--\s*CURSOR_AGENT_PR_BODY_BEGIN\s*-->([\s\S]*?)<!--\s*CURSOR_AGENT_PR_BODY_END\s*-->/i.exec(raw);
  if (agent) {
    const slice = agent[1];
    if (/^##[ \t]+Plan\b/m.test(slice) && /^[ \t]*[-*][ \t]+\[[ xX~]\]/m.test(slice)) return slice;
  }
  return raw.replace(/<!--[\s\S]*?-->/g, "");
}

/** An item starting `land:` is the landing step (ready → `land` label → the gate check): it never blocks.
 *  `READY to` is the pre-2026-10-27 template's terminal item, still accepted on older bodies. */
export const LAND_ITEM = /^(\*\*)?(land:|READY to\b)/i;

/** The one Plan-section rule, shared with gh-body.mjs `scan` (#10509 H1-4, H1-5): EVERY `## Plan` section counts
 *  (a later `## ` heading ends one), and a fenced block (``` or ~~~, closed CommonMark-style by the same character at
 *  least as long) is never Plan text, its marker lines included. */
export const PLAN_HEAD = /^##[ \t]+Plan\b/i;
export const PLAN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const PLAN_ITEM = /^[ \t]*[-*][ \t]+\[([ xX~])\][ \t]*(.*)$/;

/** Per line: in a `## Plan` section and outside a fence (PLAN_HEAD / PLAN_FENCE). null when no line is a Plan
 *  heading (the caller decides what a Plan-less body means). Lines are `\n`-split; a trailing `\r` is ignored. Pure. */
export function planMask(lines) {
  const ls = lines.map((l) => String(l).replace(/\r$/, ""));
  if (!ls.some((l) => PLAN_HEAD.test(l))) return null;
  let plan = false, fence = null;
  return ls.map((l) => {
    if (fence) {
      const f = PLAN_FENCE.exec(l);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      return false;
    }
    const f = PLAN_FENCE.exec(l);
    if (f) { fence = f[1]; return false; }
    if (/^##[ \t]/.test(l)) plan = PLAN_HEAD.test(l);
    return plan;
  });
}

/** The PR body's `## Plan` checklist (AGENTS.md rule 12). An item is OPEN when it is neither ticked (`[x]`), struck
 *  (`~~dropped~~ — why`), deferred (`[~]`, or text starting `Deferred:`) nor a landing item; an empty `- [ ]` (the
 *  template's placeholder) is open. @returns {{ state: "none"|"open"|"done", items: number, open: string[] }} */
export function planVerdict(body) {
  const lines = planBodySource(body).split("\n");
  const mask = planMask(lines);
  if (!mask) return { state: "none", items: 0, open: [] };
  const items = lines.filter((l, i) => mask[i]).map((l) => PLAN_ITEM.exec(l.replace(/\r$/, ""))).filter(Boolean);
  if (!items.length) return { state: "none", items: 0, open: [] };
  const open = items
    .filter(([, mark, t]) => mark === " " && !/^~~/.test(t.trim()) && !/^(\*\*)?Deferred:/i.test(t.trim()) && !LAND_ITEM.test(t.trim()))
    .map(([, , t]) => t.trim() || "(empty item)");
  return { state: open.length ? "open" : "done", items: items.length, open };
}

/** A `**now:**` item (the template's step in progress) is an open item like any other (#5404, option a: the gate is
 *  unchanged, the template and skill steward §Land say what to do with it). The refusal names that cure. Pure. */
export const NOW_ITEM = /^(\*\*)?now:/i;
export function nowHint(open) {
  return (open || []).some((t) => NOW_ITEM.test(String(t).trim()))
    ? "; the `**now:**` item counts: at the ready flip tick it with its evidence, or move what is left of it into the `land:` item (skill steward §Land)"
    : "";
}

/** Fold the Plan into a green verdict: open items refuse (exit 1); no Plan refuses too, as merge-gate.mjs planRow
 *  does (a fold bot's PR, `author` a `*[bot]` login, is exempt there and here). Pure. */
/** Plan checklist refusal from the body alone (no green CI required). Pure. */
export function planRefusal(body, author = "") {
  if (body == null) return null;
  const p = planVerdict(body);
  if (p.state === "open") {
    const shown = p.open.slice(0, 3).map((t) => `"${t}"`).join(", ");
    return { state: "plan-open", code: 1, plan: p,
      evidence: `${p.open.length} of ${p.items} Plan item(s) open: ${shown}${p.open.length > 3 ? ", ..." : ""} — tick each with its evidence or strike it with why (AGENTS.md rule 12)${nowHint(p.open)}` };
  }
  if (p.state === "none") {
    if (/\[bot\]$/.test(String(author || ""))) return null;
    return { state: "plan-missing", code: 1, plan: p,
      evidence: "PR body has no ## Plan checklist (skill steward §Open) — add the template's Plan and close it; the merge gate refuses it too" };
  }
  return null;
}

export function withPlan(v, body, author = "") {
  if (!v || v.code !== 0 || body == null) return v;
  const refusal = planRefusal(body, author);
  if (refusal) return { ...v, ...refusal };
  return { ...v, plan: planVerdict(body) };
}

/** `.claude/memory/` edits need an explicit intent marker: a body line `memory-change: <reason>` or the
 *  `memory-change` label (docs/notes/AGENT-MEMORY.md). A bare "memory" word never unlocks it (#2901 review).
 *  @returns {{ state: "ok"|"memory-leak", files: string[], evidence: string, code: number }} */
export function memoryVerdict(files, { body = "", labels = [] } = {}) {
  const list = (files || []).map((f) => String(f || "").replace(/^\.\//, ""));
  const mem = list.filter((f) => f === ".claude/memory" || f.startsWith(".claude/memory/"));
  if (!mem.length) return { state: "ok", files: [], evidence: "no .claude/memory/ edits", code: 0 };
  const marker = /^memory-change:[\t ]*\S+/mi.test(String(body || ""));
  const labelled = (labels || []).some((l) => String(l).toLowerCase() === "memory-change");
  if (marker || labelled) return { state: "ok", files: mem, evidence: marker ? "memory-change: body marker" : "memory-change label", code: 0 };
  const shown = mem.slice(0, 4).join(", ") + (mem.length > 4 ? ", ..." : "");
  return { state: "memory-leak", files: mem, code: 1,
    evidence: `.claude/memory/ edited without memory-change: marker or label (${shown}) — add \`memory-change: <reason>\` to the PR body (docs/notes/AGENT-MEMORY.md) or drop the paths` };
}

/** Fold memoryVerdict onto a green tip like withPlan. `meta.filesError` fails closed: a missing file list must not
 *  look like "no memory edits". */
/** Memory gate refusal from the PR file list (no green CI required). Pure. */
export function memoryRefusal(files, meta = {}) {
  if (meta.filesError) {
    return { state: "memory-unknown", code: 1, memory: { state: "unknown", filesError: meta.filesError, code: 1 },
      evidence: `cannot list PR files for the memory gate (${meta.filesError}) — re-run ready-gate when the API is up` };
  }
  if (files == null) return null;
  const m = memoryVerdict(files, meta);
  if (m.state === "memory-leak") return { state: "memory-leak", code: 1, memory: m, evidence: m.evidence };
  return null;
}

export function withMemory(v, files, meta = {}) {
  if (!v || v.code !== 0) return v;
  const refusal = memoryRefusal(files, meta);
  if (refusal) return { ...v, ...refusal };
  if (files == null) return v;
  return { ...v, memory: memoryVerdict(files, meta) };
}

/** Cheap --pr checks that never need Structural guards evidence (Plan, memory, already handled: draft, mergeable). */
export function pullShapeVerdict(resolved) {
  if (!resolved?.pr) return null;
  return planRefusal(resolved.body, resolved.author)
    || memoryRefusal(resolved.files, { body: resolved.body || "", labels: resolved.labels || [], filesError: resolved.filesError || null });
}

/** merge-gate.mjs RAISE_LABEL, inlined (merge-gate imports this module; ready-gate-ratchet-raise.test.mjs pins the copy). */
export const RAISE_LABEL = "ratchet-raise";
export const RATCHET_FRAGMENT = /^tests\/data\/ratchets\.d\/[^/]+\.json$/;

/**
 * #13182 R3: a FLAG, never a block and never a label. A PR whose diff adds or grows a tests/data/ratchets.d value
 * (the commit hook's auto-raise included: 153 of 336 merged PRs in 2026-12-15..17 raised one, 4 carried the label)
 * without `ratchet-raise` is named, so the raise is a decision, not a silent ride. merge-gate's raise row still
 * decides the landing (absorb-inside growth lands unlabelled there, B+D 2026-11-20). `rows`: pulls/<n>/files rows
 * of fragments ({ filename, status, patch }); a value grows when its `+` line exceeds its `-` line (0 when new);
 * a fragment with no patch (too large) counts as raised. → { flagged, raised: string[], evidence }. Pure.
 */
export function ratchetRaiseFlag(rows, labels = []) {
  const raised = [];
  for (const r of rows || []) {
    if (!RATCHET_FRAGMENT.test(r?.filename || "") || r.status === "removed") continue;
    const file = r.filename.split("/").pop();
    if (typeof r.patch !== "string") { raised.push(`${file} (no patch to read)`); continue; }
    const side = { "+": new Map(), "-": new Map() };
    for (const line of r.patch.split("\n")) {
      const m = /^([+-])\s*"([^"]+)"\s*:\s*(-?\d+(?:\.\d+)?)\s*,?\s*$/.exec(line);
      if (m) side[m[1]].set(m[2], Number(m[3]));
    }
    for (const [k, v] of side["+"]) {
      const was = side["-"].get(k) ?? 0;
      if (v > was) raised.push(`${k} +${+(v - was).toFixed(6)} (${file})`);
    }
  }
  const names = (labels || []).map((l) => (typeof l === "string" ? l : l?.name));
  if (!raised.length) return { flagged: false, raised, evidence: "no tests/data/ratchets.d value added or grown" };
  const shown = raised.slice(0, 4).join(", ") + (raised.length > 4 ? `, … (${raised.length})` : "");
  if (names.includes(RAISE_LABEL)) return { flagged: false, raised, evidence: `${RAISE_LABEL} labelled: ${shown}` };
  return { flagged: true, raised, evidence: `the diff raises ratchets.d ${shown} without \`${RAISE_LABEL}\`: lower the count, or add \`needs-decision\` + one comment naming the raise and why (never add the label yourself)` };
}

/** Write LOCAL_STAMP after a green full suite (called from tooling-fast): the head the run STARTED on, plus `tree`. */
export function stampReadySha(sha, { tree = "", stampPath = LOCAL_STAMP, write = fs.writeFileSync, mkdir = fs.mkdirSync } = {}) {
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return false;
  if (tree && !/^[0-9a-f]{40,64}$/i.test(tree)) return false;
  mkdir(path.dirname(stampPath), { recursive: true });
  write(stampPath, sha.trim() + (tree ? ` tree=${tree}` : "") + "\n");
  return true;
}

const USAGE = `usage: node tools/ci/ready-gate.mjs [<n> | --pr <n>] [--sha <sha|ref>] [--local] [--precheck] [--json] [--wait [--timeout <min>]]
  A bare PR number is --pr (#13315); --k=v reads as --k v; an unknown flag or stray argument is refused (exit 1).
  The worker's pre-flip check. Exit 0 only when the matching tooling-fast stamp or intended PR's ci.yml Structural guards is green on the
  tip and, with --pr: the PR is an open draft, not CONFLICTING (mergeable_state dirty: sync first), every item of
  the body's ## Plan checklist is ticked or struck (an item starting \`land:\` is the landing step and never blocks),
  and .claude/memory/ edits carry \`memory-change: <reason>\` in the body or the \`memory-change\` label.
  A failed PR-files fetch fails closed. --precheck skips Structural guards (shape + Plan + memory only): exit 0 when
  those pass; run again without it when draft CI is green. --wait polls a pending Structural guards every 30 s (default 30 min; a new
  head aborts). --local uses artifacts/logs/tooling-fast-ready.sha + tooling-fast-suite.log only (no GitHub API).
  A --pr run writes artifacts/ready-gate/<n>.json (pass or refuse): a local record; no hook gates the flip on it.
  On exit 0 (draft + green) prints \`next:\` flip ready then add \`land\`; on \`not-draft\` prints \`next:\` add \`land\` only.
  --max-behind is gone (distance row retired): ${SYNC_HINT}.
  Exit 1 refused, 3 no token / API error.`;

/** sha256 of the PR body's `## Plan` section, the half of the ready receipt's key that is not the head (the receipt
 *  stays valid while head and this hash are unchanged). Normalised so a CRLF body, trailing blanks or an edit outside
 *  the Plan hash alike: LF line ends, trailing spaces/tabs and blank lines dropped. No Plan section hashes "".
 *  (Its Python twin merge_policy.plan_hash left with the hook reset of 2026-11-03.) */
export function planHash(body) {
  const text = planBodySource(String(body || "").replace(/\r\n?/g, "\n")).replace(/\r\n?/g, "\n");
  // Every `## Plan` section's lines below its heading (the planMask section rule), fenced lines included, so an
  // edit to any Plan section moves the hash; a one-Plan body hashes exactly as before #10509.
  let plan = false;
  const section = text.split("\n").filter((l) => (/^##[ \t]/.test(l) ? ((plan = PLAN_HEAD.test(l)), false) : plan));
  const lines = section.map((l) => l.replace(/[ \t]+$/, "")).filter(Boolean);
  return crypto.createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** The CLI, with every side effect injectable: request (GitHub), resolve (git/PR), judge (the tip), receipt, sleep, now, log. */
export function main(argv, { request = api, resolve = resolveSha, judge = evaluate, receipt = (d) => writeReceipt(ROOT, "ready", d), sleep = (s) => spawnSync("sleep", [String(s)]), now = Date.now, log = console.log, advisory = null } = {}) {
  exitIfHelp(argv, USAGE);
  const say = (...a) => log("[ready-gate]", ...a);
  // The PR-argument contract (#13315): `ready-gate.mjs 13289` is `--pr 13289` (it used to judge the local HEAD),
  // `--k=v` reads as `--k v`, and an unknown flag or stray argument is refused before any read.
  const parsed = prArg(argv, { values: ["--sha", "--timeout", "--max-behind"], bools: ["--local", "--precheck", "--json", "--wait"] });
  if (parsed.error) { say(parsed.error); log(USAGE.split("\n")[0]); return 1; }
  argv = parsed.argv;
  if (argv.includes("--max-behind")) { say(MAX_BEHIND_GONE); return 1; }
  // The ready receipt: written for a --pr run only, pass or refuse, as the local record of WHY the last run passed or
  // refused. No hook reads it (the flip is not hook-gated since 2026-11-03).
  const record = (pr, head, ok, evidence) => { try { receipt({ pr, head, ok, evidence, planHash: planHash(resolved.body) }); } catch (e) { say(`warning: could not write the ready-gate receipt: ${e.message}`); } };
  const opt = (k) => { const i = argv.indexOf(k); return i < 0 ? null : argv[i + 1] && !argv[i + 1].startsWith("-") ? argv[i + 1] : null; };
  const localOnly = argv.includes("--local");
  const precheckOnly = argv.includes("--precheck");
  const asJson = argv.includes("--json");
  // --timeout reads its next arg raw (opt() drops a leading "-", which would turn `-5` into the default): a typo'd or
  // negative value (NaN, -5) skipped the wait loop silently (#11486 P2), so it is refused with the usage line.
  const tAt = argv.indexOf("--timeout"), tRaw = tAt < 0 ? null : (argv[tAt + 1] ?? "");
  const waitMin = argv.includes("--wait") ? (tRaw === null ? 30 : Number(tRaw)) : 0;
  if (tRaw !== null && (tRaw === "" || !Number.isFinite(Number(tRaw)) || Number(tRaw) < 0)) {
    say(`--timeout needs a finite, non-negative number of minutes (got ${JSON.stringify(tRaw)})`);
    log(USAGE.split("\n")[0]);
    return 1;
  }
  let resolved = resolve({ sha: opt("--sha"), pr: opt("--pr"), request });
  if (resolved.error) { say(`= ready-gate unknown — ${resolved.error}`); return 3; }
  const refreshPull = () => {
    const again = resolve({ pr: opt("--pr"), request });
    if (again.error) { say(`= ready-gate unknown — ${again.error}`); return 3; }
    if (again.sha !== resolved.sha) {
      say(`= ready-gate moved — head is now ${again.sha} (was ${resolved.sha}); re-run on the new head`);
      return 1;
    }
    resolved = again;
    return 0;
  };
  const checkPull = () => {
    for (let retry = 0; ; retry++) {
      const dp = draftProblem(resolved);
      if (dp) {
        say(`= ready-gate ${dp.state} — ${dp.evidence} sha=${resolved.sha}`);
        for (const line of nextAction(dp.state, resolved.pr, undefined, { labels: resolved.labels }) || []) say(line);
        record(resolved.pr, resolved.sha, false, `${dp.state}: ${dp.evidence}`);
        return 1;
      }
      const mp = mergeableProblem(resolved.mergeableState);
      if (!mp) return 0;
      if (mp.state !== "unknown" || retry === 3) {
        say(`= ready-gate conflicting — ${mp.evidence} sha=${resolved.sha}`);
        record(resolved.pr, resolved.sha, false, `conflicting: ${mp.evidence}`);
        return 1;
      }
      sleep(2 ** (retry + 1));
      const code = refreshPull();
      if (code) return code;
    }
  };
  if (resolved.pr) {
    const code = checkPull();
    if (code) return code;
    const shape = pullShapeVerdict(resolved);
    if (shape) {
      record(resolved.pr, resolved.sha, false, `${shape.state}: ${shape.evidence}`);
      if (asJson) log(JSON.stringify({ ...shape, sha: resolved.sha, pr: resolved.pr, source: "shape" }, null, 2));
      else say(verdictLine({ ...shape, sha: resolved.sha, source: "shape" }));
      return shape.code;
    }
    if (precheckOnly) {
      const ok = { state: "precheck-passed", code: 0, evidence: "open draft, mergeable, Plan closed, memory ok — re-run without --precheck when Structural guards is green on the tip", sha: resolved.sha, source: "shape" };
      record(resolved.pr, resolved.sha, true, "");
      if (asJson) log(JSON.stringify({ ...ok, pr: resolved.pr }, null, 2));
      else {
        say("note: --precheck only; draft CI not read — run without --precheck (or with --wait) when the draft run is green");
        say(verdictLine(ok));
      }
      return 0;
    }
  }
  let judged = judge({ sha: resolved.sha, pull: resolved.pull, localOnly, request });
  if (waitMin > 0) {
    const deadline = now() + waitMin * 60_000;
    let lastSaid = 0;
    while (judged.state === "pending" && now() < deadline) {
      if (now() - lastSaid > 5 * 60_000) { say(`= ready-gate waiting — ${judged.evidence} sha=${resolved.sha}`); lastSaid = now(); }
      sleep(30);
      if (resolved.pr) {
        const code = refreshPull() || checkPull();
        if (code) return code;
        const shapeAgain = pullShapeVerdict(resolved);
        if (shapeAgain) {
          record(resolved.pr, resolved.sha, false, `${shapeAgain.state}: ${shapeAgain.evidence}`);
          if (asJson) log(JSON.stringify({ ...shapeAgain, sha: resolved.sha, pr: resolved.pr, source: "shape" }, null, 2));
          else say(verdictLine({ ...shapeAgain, sha: resolved.sha, source: "shape" }));
          return shapeAgain.code;
        }
      }
      judged = judge({ sha: resolved.sha, pull: resolved.pull, localOnly, request });
    }
  }
  const v = withMemory(withPlan(judged, resolved.body, resolved.author), resolved.files,
    { body: resolved.body || "", labels: resolved.labels || [], filesError: resolved.filesError || null });
  // #13182 R3: printed and in --json, never a change to the exit code.
  const raise = resolved.pr && resolved.ratchetRows ? ratchetRaiseFlag(resolved.ratchetRows, resolved.labels) : null;
  if (resolved.pr) record(resolved.pr, v.sha, v.code === 0, v.code === 0 ? "" : `${v.state}: ${v.evidence}`);
  if (asJson) log(JSON.stringify({ ...v, pr: resolved.pr || null, ratchetRaise: raise, next: resolved.pr ? nextAction(v.code === 0 ? "passed" : v.state, resolved.pr, undefined, { labels: resolved.labels }) : null }, null, 2));
  else {
    if (resolved.pr && v.code === 0) say("note: this receipt is good for 10 min; flip ready and add `land` in one step (next: lines); if it ages out, re-run ready-gate");
    // ADVISORY, never a block: the probe merges the deploy tip and runs the ratchets (preflip-probe.mjs). The CLI
    // passes it in: merge-gate imports this module, and preflip-probe (with pick-tests) stays out of the gate's
    // import closure, so both are ROUTINE config paths (D-034).
    if (resolved.pr && advisory) say(advisory(resolved.pr, v.sha));
    if (raise?.flagged) say(`flag: ratchet-raise — ${raise.evidence}`);
    // next: before the `= ready-gate` verdict so the verdict stays the final line (ready-gate.test.mjs).
    if (resolved.pr && v.code === 0) for (const line of nextAction("passed", resolved.pr, undefined, { labels: resolved.labels }) || []) say(line);
    say(verdictLine(v));
  }
  return v.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { preflipAdvisory, readProbeReceipt } = await import("./preflip-probe.mjs");
  process.exitCode = main(process.argv.slice(2), { advisory: (pr, sha) => preflipAdvisory(readProbeReceipt(pr), sha, pr) });
}
