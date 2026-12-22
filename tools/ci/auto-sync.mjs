#!/usr/bin/env node
// auto-sync.mjs — CI syncs a `land` PR on a real needs-sync verdict (#13303, D-090).
// @doc auto-sync.yml's logic: plan (needs-sync sweep + scope), sync (sync-pr, no push), act (validate, push, label).
// @skill steward
//
//   node tools/ci/auto-sync.mjs plan [--out <file>] [--dry-run]     # read-only: which `land` PRs sync, wait or clear
//   node tools/ci/auto-sync.mjs sync --pr <n> --branch <b> --head <sha> --out <dir>   # sync-pr, no push; a bundle
//   node tools/ci/auto-sync.mjs act --plan <file> --results <dir> [--dry-run]         # push, or label + comment
//
// WHY (Bryce, 2026-12-17 19:08Z: "automatically run a sync when and if needed", picked "CI auto-sync"). A `land` PR
// that needs a sync waited for the orchestrator's hourly LIGHT step 4 and a live sync worker session. This runs on
// every deploy push, a cron backstop and dispatch. It syncs only on a REAL verdict (needs-sync SYNC_VERDICTS): a
// merely-behind PR reads `no` and is never touched (land.yml's NO AUTO-SYNC stays true: no distance syncs).
//
// SCOPE (scopeOf): an open, ready `land` PR of this repository, no `hold`, not a `train/` PR, not armed, not a car
// of an open train at its current head (merge-train openTrainCarIds), and no live owner: the Hand-off lease reads
// `landing`, `released`, none, or a lapsed lease (lib/lease.mjs ownerLiveness `gone`). A cloud lease ownerLiveness
// cannot settle here (`session`: no get_session in CI) counts as live: skipped (fail safe).
//
// TRUST. Three jobs, so PR code never runs beside a write token:
//   plan  read-only token, deploy-branch code; the sweep runs without the local merge (mergeCheck null), so it runs
//         no PR code (an in-scope PR is a train car, whose merge the sweep skips anyway: the train's screen has it).
//   sync  read-only token, no secret: sync-pr.mjs merges the tip and verifies (gen, tooling-fast: PR code), never
//         pushes; the merged commit leaves as a git bundle artifact with result.json.
//   act   the `land` environment's app token, deploy-branch code only, no PR checkout: re-reads each PR (scope, head
//         unchanged), checks the bundle adds only the sync's own commits (committer AUTO_SYNC_NAME) on the PR head and
//         a deploy-tip commit, then pushes with a lease on the head it planned. A hand-written conflict or a failed
//         verify pushes nothing: it adds `needs-sync` and ONE comment (verdict, paths), which the PR sentinel forwards.
// An app-token push starts CI (a GITHUB_TOKEN push would not); with no app token nothing is pushed (handed back).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, DEPLOY, REPO } from "./github-api.mjs";
import { handoffLease, ownerLiveness } from "./lib/lease.mjs";
import { getAll } from "./lib/gh-rows.mjs";
import { missingRemoteRef } from "./needs-sync.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const LABEL = "needs-sync";
export const LABEL_COLOR = "d93f0b";
export const LABEL_DESC = "auto-sync could not sync this land PR by itself: a hand-written conflict or a failed verify";
/** At most this many syncs per run (one at a time; the next run takes the rest). */
export const MAX_SYNCS = 4;
/** The committer every commit the sync adds must carry (set by the sync job's git config). */
export const AUTO_SYNC_NAME = "apex-auto-sync";
/** A sync adds the merge, the gen commit and a pre-merge cure commit at most; more is not a sync. */
export const MAX_SYNC_COMMITS = 4;
/** The comment marker: the head the hand-back was made at. A new head retries. */
export const MARK = (head) => `<!-- auto-sync head=${head} -->`;
const MARK_RE = /<!-- auto-sync head=([0-9a-f]{40}) -->/;
const SYNC_VERDICTS = ["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed"];

const names = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

/** Whether CI may sync this PR: { ok: true } or { ok: false, why }. `trainCarIds` from merge-train openTrainCarIds.
 *  Pure apart from the clock. */
export function scopeOf(pull, { trainCarIds = new Set(), now = Date.now() } = {}) {
  const l = names(pull?.labels);
  const head = String(pull?.head?.sha || "").toLowerCase();
  if (pull?.state && pull.state !== "open") return { ok: false, why: "not open" };
  if (!l.includes("land")) return { ok: false, why: "no land label" };
  if (l.includes("hold")) return { ok: false, why: "hold" };
  if (pull?.draft) return { ok: false, why: "draft" };
  if (String(pull?.head?.ref || "").startsWith("train/")) return { ok: false, why: "a train PR" };
  if (pull?.head?.repo?.full_name && pull.head.repo.full_name !== REPO) return { ok: false, why: "a fork head" };
  if (pull?.base?.ref && pull.base.ref !== DEPLOY) return { ok: false, why: `base ${pull.base.ref}` };
  if (pull?.auto_merge) return { ok: false, why: "armed" };
  if (trainCarIds.has(`${pull?.number}@${head}`)) return { ok: false, why: "a car of an open train" };
  const { owner, until } = handoffLease(pull?.body);
  const live = ownerLiveness({ owner, until }, now);
  if (live.verdict !== "gone") return { ok: false, why: `owner ${live.verdict === "session" ? "unsettled" : "live"} (${live.why})` };
  return { ok: true, why: `owner gone (${live.why})` };
}

/** The act for one sweep row: sync | handed | wait | clear | skip | unknown. `handedAt` is the head of the newest
 *  auto-sync hand-back comment (null when none). Pure. */
export function actFor({ verdict = null, ok = true, error = "" } = {}, { inScope, why = "", labelled = false, head = "", handedAt = null } = {}) {
  if (!inScope) return { act: "skip", why };
  if (!ok) return { act: "unknown", why: `needs-sync could not decide: ${error}` };
  if (SYNC_VERDICTS.includes(verdict)) {
    if (labelled && handedAt && handedAt === head) return { act: "handed", why: `${verdict}: handed back at this head already` };
    return { act: "sync", why: verdict };
  }
  if (verdict === "tip-red") return { act: "wait", why: "tip-red: waits for the tip fix" };
  return labelled ? { act: "clear", why: `${verdict}: the label comes off` } : { act: "none", why: verdict };
}

/** The plan rows from the open pulls and a needs-sync sweep. `comments(n)` → the PR's issue comments (read only for a
 *  labelled PR; null when unreadable, which makes the row `unknown`). Pure given its inputs. */
export function planRows({ pulls = [], sweep = [], trainCarIds = new Set(), comments = (_n) => [], now = Date.now() }) {
  const byPr = new Map(sweep.map((v) => [v.pr, v]));
  const rows = [];
  for (const p of pulls) {
    if (!names(p.labels).includes("land")) continue;
    const s = scopeOf(p, { trainCarIds, now });
    const v = byPr.get(p.number) || { ok: false, error: "not in the sweep" };
    const labelled = names(p.labels).includes(LABEL);
    const head = String(p.head?.sha || "").toLowerCase();
    const list = labelled && s.ok ? comments(p.number) : [];
    const handedAt = list ? newestMark(list) : null;
    const a = list ? actFor(v, { inScope: s.ok, why: s.why, labelled, head, handedAt }) : { act: "unknown", why: "its comments were unreadable: the hand-back marker is unknown" };
    rows.push({ pr: p.number, branch: p.head?.ref || "", head, verdict: v.ok ? v.verdict : "unknown", vwhy: v.ok ? v.why : v.error, labelled, ...a });
  }
  return rows.sort((a, b) => a.pr - b.pr);
}

/** The head named by the newest auto-sync comment, else null. Pure. */
export function newestMark(list) {
  let best = null;
  for (const c of list || []) {
    const m = MARK_RE.exec(String(c?.body || ""));
    if (m && (!best || Date.parse(c.created_at || 0) >= Date.parse(best.at || 0))) best = { head: m[1], at: c.created_at };
  }
  return best?.head || null;
}

/** The sync job's matrix: the `sync` rows, oldest PR first, at most MAX_SYNCS. Pure. */
export const syncMatrix = (rows, max = MAX_SYNCS) => rows.filter((r) => r.act === "sync").slice(0, max)
  .map((r) => ({ pr: r.pr, branch: r.branch, head: r.head }));

/** The paths of a hand-written conflict named in sync-pr's log (deploy.mjs "real conflicts …: a, b — resolve by hand"). */
export function conflictPaths(log) {
  const m = /real conflicts \(not just generated files\): (.+?) — resolve by hand/.exec(String(log || ""));
  return m ? m[1].split(/,\s*/).map((s) => s.trim()).filter(Boolean) : [];
}

/** sync-pr's exit code and log → the outcome. 0 synced; 4 no longer needed; 5 tip-red; 1 with "real conflicts" a
 *  hand-written conflict; 1 otherwise a failed merge or verify; anything else refused. Pure. */
export function syncOutcome({ code, log = "" }) {
  if (code === 0) return { outcome: "synced", paths: [] };
  if (code === 4) return { outcome: "not-needed", paths: [] };
  if (code === 5) return { outcome: "tip-red", paths: [] };
  if (code === 1 && /real conflicts/.test(log)) return { outcome: "conflict", paths: conflictPaths(log) };
  if (code === 1) {
    const stop = /STOPPED: (.+)/.exec(log)?.[1] || /ERROR (.+)/.exec(log)?.[1] || "sync-pr failed";
    return { outcome: "verify-failed", paths: [], stop: stop.slice(0, 300) };
  }
  return { outcome: "refused", paths: [], stop: (/REFUSED: (.+)/.exec(log)?.[1] || `sync-pr exit ${code}`).slice(0, 300) };
}

/** The bundle's commits on top of the PR head and the deploy tip may only be the sync's own. Pure.
 *  @param {{ added: {sha: string, committer: string}[], headIsAncestor: boolean, tipIsAncestor: boolean }} f */
export function checkSynced({ added = [], headIsAncestor = false, tipIsAncestor = false } = {}) {
  if (!headIsAncestor) return { ok: false, why: "the planned PR head is not under the synced commit" };
  if (!tipIsAncestor) return { ok: false, why: "the synced commit carries no deploy-tip commit" };
  if (!added.length) return { ok: false, why: "the sync added no commit" };
  if (added.length > MAX_SYNC_COMMITS) return { ok: false, why: `the sync added ${added.length} commits (at most ${MAX_SYNC_COMMITS})` };
  const foreign = added.filter((c) => c.committer !== AUTO_SYNC_NAME);
  if (foreign.length) return { ok: false, why: `commit ${foreign[0].sha.slice(0, 8)} is not the sync's (committer ${foreign[0].committer})` };
  return { ok: true, why: `${added.length} sync commit(s)` };
}

/** The one hand-back comment. Pure. */
export function commentBody({ head, verdict, outcome, paths = [], stop = "", runUrl = "" }) {
  const what = outcome === "conflict" ? `a hand-written conflict${paths.length ? ` in ${paths.map((p) => `\`${p}\``).join(", ")}` : ""}`
    : outcome === "verify-failed" ? `a sync whose verify failed (${stop || "see the run"})`
      : outcome === "unsafe" ? `a sync commit the push side refused (${stop})`
        : `a sync that could not run (${stop || outcome})`;
  return [
    `auto-sync: needs-sync reads \`${verdict}\` at head ${head.slice(0, 7)}; CI found ${what}, so it pushed nothing and added \`${LABEL}\`.`,
    `Next: the owner, else the orchestrator's sync worker (\`SYNC #<n>\`), runs \`node tools/ci/sync-pr.mjs <branch> --leave-conflict\`. The label comes off when needs-sync reads \`no\`.${runUrl ? ` Run: ${runUrl}` : ""}`,
    "",
    MARK(head),
    "",
    "---",
    "_Generated by [Claude Code](https://claude.ai/code)_",
  ].join("\n");
}

/** One job-summary line. Pure. */
export const summaryLine = (r) => `- #${r.pr} \`${r.verdict}\` → ${r.done || r.act}${r.why ? ` (${r.why})` : ""}`;

// ---- I/O ------------------------------------------------------------------------------------------------------

const log = (m) => process.stderr.write(`[auto-sync] ${m}\n`);
const runGit = (args, opts = {}) => {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, ...opts });
  return { code: r.status ?? 1, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
};
const git = runGit;
const ghOut = (lines) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n"); };
const ghSummary = (lines) => { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n"); };
const runUrl = () => process.env.GITHUB_RUN_ID ? `https://github.com/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";

function openPulls() {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const r = api(`pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100&page=${page}`);
    if (r.error) throw new Error(`open PRs unreadable: ${r.error}`);
    all.push(...r.json);
    if (r.json.length < 100) return all;
  }
  throw new Error("more than 5 pages of open PRs");
}
/** Every issue comment of PR n, page by page (page 1 is the OLDEST 100: tools-ci-01 F5); null when unreadable. */
export const issueComments = (n, request = api) => {
  try { return getAll(request, `issues/${n}/comments`); } catch { return null; }
};

/** The plan job. `readPulls`, `sweepOf` and `comments` are injectable for tests. */
export async function cmdPlan(flags, { readPulls = openPulls, sweepOf = null, comments = issueComments } = {}) {
  const { needsSyncSweep, createMergeCache } = await import("./needs-sync.mjs");
  const { openTrainCarIds } = await import("./merge-train.mjs");
  const pulls = readPulls();
  // No local merge: it runs PR code (gen) and is skipped for train cars, which every in-scope PR is (see TRUST).
  const s = (sweepOf || needsSyncSweep)([], { allLand: true, mergeCheck: null, mergeCache: createMergeCache() });
  if (!s.ok) throw new Error(`needs-sync sweep: ${s.error}`);
  const rows = planRows({ pulls, sweep: s.results, trainCarIds: openTrainCarIds(pulls), comments });
  const plan = { tip: s.tip, at: new Date().toISOString(), dryRun: flags.dryRun, rows };
  if (flags.out) fs.writeFileSync(flags.out, JSON.stringify(plan, null, 2) + "\n");
  const matrix = flags.dryRun ? [] : syncMatrix(rows);
  for (const r of rows) console.log(`= auto-sync ${r.act}: #${r.pr} ${r.verdict} (${r.why})${flags.dryRun && r.act === "sync" ? " [dry run: would sync]" : ""}`);
  console.log(`= auto-sync plan: ${rows.length} land PR(s) on tip ${String(s.tip).slice(0, 8)}; sync ${rows.filter((r) => r.act === "sync").length}${matrix.length < rows.filter((r) => r.act === "sync").length && !flags.dryRun ? ` (this run takes ${matrix.length})` : ""}`);
  ghOut([`matrix=${JSON.stringify({ include: matrix })}`, `count=${matrix.length}`]);
  return 0;
}

function cmdSync(flags) {
  const { pr, branch, head, out } = flags;
  if (!pr || !branch || !/^[0-9a-f]{40}$/.test(head || "") || !out) throw new Error("sync needs --pr --branch --head <40-hex> --out");
  fs.mkdirSync(out, { recursive: true });
  const r = spawnSync(process.execPath, ["tools/ci/sync-pr.mjs", branch, "--verify=fast"], { cwd: ROOT, encoding: "utf8", maxBuffer: 256 << 20, env: process.env });
  const text = `${r.stdout || ""}${r.stderr || ""}`;
  process.stderr.write(text);
  fs.writeFileSync(path.join(out, "sync.log"), text);
  const o = syncOutcome({ code: r.status ?? 1, log: text });
  const result = { pr: Number(pr), branch, head, ...o };
  if (o.outcome === "synced") {
    const local = `sync-pr-${branch.replace(/[^\w.-]/g, "-")}`;
    const commit = git(["rev-parse", "--verify", `refs/heads/${local}^{commit}`]);
    const tip = git(["rev-parse", "--verify", `origin/${DEPLOY}`]);
    const ref = `refs/auto-sync/${pr}`;
    if (commit.code || tip.code || git(["update-ref", ref, commit.out]).code
      || git(["bundle", "create", path.join(out, "sync.bundle"), ref, `^${head}`, `^${tip.out}`]).code) {
      Object.assign(result, { outcome: "refused", stop: "the synced commit could not be bundled" });
    } else Object.assign(result, { commit: commit.out, tip: tip.out });
  }
  fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(`= auto-sync sync #${pr}: ${result.outcome}${result.stop ? ` (${result.stop})` : ""}`);
  return 0;
}

function ensureLabel() {
  if (!api(`labels/${LABEL}`).error) return;
  api("labels", { method: "POST", body: { name: LABEL, color: LABEL_COLOR, description: LABEL_DESC } });
}

function handBack(row, res, dry) {
  if (dry) return `would label ${LABEL} + comment (${res.outcome})`;
  ensureLabel();
  const l = api(`issues/${row.pr}/labels`, { method: "POST", body: { labels: [LABEL] } });
  const c = api(`issues/${row.pr}/comments`, { method: "POST", body: { body: commentBody({ head: row.head, verdict: row.verdict, outcome: res.outcome, paths: res.paths, stop: res.stop, runUrl: runUrl() }) } });
  return `handed back (${res.outcome})${l.error || c.error ? `; write error: ${l.error || c.error}` : ""}`;
}

/** Check the sync job's bundle on fresh refs, then push it. `git` is injectable for tests. */
export function pushSynced(row, res, bundle, dry, git = runGit) {
  const token = process.env.APP_TOKEN || "";
  const ref = `refs/auto-sync/${row.pr}`;
  const pullRef = `refs/pull/${row.pr}/head`;
  const fetchHead = (from) => git(["fetch", "--no-tags", "origin", `+refs/heads/${DEPLOY}:refs/remotes/origin/${DEPLOY}`, `+${from}:refs/auto-sync/head-${row.pr}`]);
  let f = fetchHead(pullRef);
  // GitHub can lack an open PR's pull ref (#14204). An in-scope PR's branch is in this repo; the checks below still hold.
  if (f.code && missingRemoteRef(f) === pullRef) f = fetchHead(`refs/heads/${row.branch}`);
  if (f.code) return { unsafe: `fetch failed: ${f.err}` };
  if (git(["fetch", bundle, `+${ref}:${ref}`]).code) return { unsafe: "the bundle does not apply on the PR head and the tip" };
  const commit = git(["rev-parse", "--verify", `${ref}^{commit}`]).out;
  if (commit !== res.commit) return { unsafe: "the bundle names another commit than result.json" };
  const list = git(["log", "--format=%H %cn", commit, `^${row.head}`, `^origin/${DEPLOY}`]).out.split("\n").filter(Boolean)
    .map((l) => ({ sha: l.slice(0, 40), committer: l.slice(41) }));
  const anc = (a, b) => git(["merge-base", "--is-ancestor", a, b]).code === 0;
  const chk = checkSynced({ added: list, headIsAncestor: anc(row.head, commit), tipIsAncestor: anc(res.tip, `origin/${DEPLOY}`) && anc(res.tip, commit) });
  if (!chk.ok) return { unsafe: chk.why };
  if (dry) return { done: `would push ${commit.slice(0, 8)} (${chk.why})` };
  if (!token) return { unsafe: "no app token: a GITHUB_TOKEN push starts no CI" };
  const auth = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  const p = git(["-c", "core.hooksPath=/dev/null", "-c", `http.https://github.com/.extraheader=${auth}`, "push", "--no-verify",
    `--force-with-lease=refs/heads/${row.branch}:${row.head}`, "origin", `${commit}:refs/heads/${row.branch}`]);
  if (p.code) return { unsafe: `push refused: ${p.err.split("\n").slice(-1)[0]}` };
  return { done: `pushed ${commit.slice(0, 8)} (${chk.why})` };
}

/** The plan file act reads. download-artifact puts a LONE pattern match straight into `path`, not a subdirectory, so a
 * zero-sync run (only `auto-sync-plan` uploaded) leaves `<in>/plan.json`, not `<in>/auto-sync-plan/plan.json`
 * (#13516): fall back to `plan.json` two levels up beside the named directory. */
export function resolvePlanPath(file, exists = fs.existsSync) {
  if (!file || exists(file)) return file;
  const flat = path.join(path.dirname(path.dirname(file)), path.basename(file));
  return exists(flat) ? flat : file;
}

async function cmdAct(flags) {
  const { openTrainCarIds } = await import("./merge-train.mjs");
  // A train built while the sync ran must not lose its car to our push (#12055): re-read the trains per PR.
  const carIds = () => { try { return openTrainCarIds(openPulls()); } catch { return null; } };
  const plan = JSON.parse(fs.readFileSync(resolvePlanPath(flags.plan), "utf8"));
  const dry = flags.dryRun || plan.dryRun;
  const done = [];
  for (const row of plan.rows) {
    let msg = row.act;
    if (row.act === "clear") {
      msg = dry ? `would remove ${LABEL}` : (api(`issues/${row.pr}/labels/${LABEL}`, { method: "DELETE" }).error ? `${LABEL} removal failed` : `removed ${LABEL}`);
    } else if (row.act === "sync") {
      const dir = path.join(flags.results || "", `sync-${row.pr}`);
      const file = path.join(dir, "result.json");
      if (dry && !fs.existsSync(file)) msg = "would sync (dry run: no sync job)";
      else if (!fs.existsSync(file)) msg = "no sync result (not in this run's batch, or the job failed): the next run retries";
      else {
        const res = JSON.parse(fs.readFileSync(file, "utf8"));
        // Re-read the PR: its owner, labels or head may have changed while the sync ran.
        const now = api(`pulls/${row.pr}`);
        const ids = now.error ? null : carIds();
        const s = now.error ? { ok: false, why: now.error } : !ids ? { ok: false, why: "open trains unreadable" } : scopeOf(now.json, { trainCarIds: ids });
        if (!s.ok) msg = `left alone: ${s.why}`;
        else if (String(now.json.head?.sha).toLowerCase() !== row.head) msg = "left alone: the head moved since the plan";
        else if (res.outcome === "synced") {
          const r = pushSynced(row, res, path.join(dir, "sync.bundle"), dry);
          msg = r.done || handBack(row, { outcome: "unsafe", stop: r.unsafe }, dry);
        } else if (res.outcome === "not-needed") msg = row.labelled ? (dry ? `would remove ${LABEL}` : (api(`issues/${row.pr}/labels/${LABEL}`, { method: "DELETE" }), `no longer needed; removed ${LABEL}`)) : "no longer needed";
        else if (res.outcome === "tip-red") msg = "tip-red: waits";
        else msg = handBack(row, res, dry);
      }
    }
    done.push({ ...row, done: msg });
    console.log(`= auto-sync act: #${row.pr} ${row.verdict} → ${msg}`);
  }
  ghSummary([`### auto-sync${dry ? " (dry run)" : ""} on tip \`${String(plan.tip).slice(0, 8)}\``, "", ...(done.length ? done.map(summaryLine) : ["- no open `land` PR"])]);
  return 0;
}

export function parseArgs(argv) {
  const cmd = argv[0];
  const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  return { cmd, dryRun: argv.includes("--dry-run"), out: val("--out"), pr: val("--pr"), branch: val("--branch"), head: val("--head"), plan: val("--plan"), results: val("--results"), help: argv.includes("--help") };
}

const USAGE = `usage: node tools/ci/auto-sync.mjs plan [--out <file>] [--dry-run]
       node tools/ci/auto-sync.mjs sync --pr <n> --branch <b> --head <sha> --out <dir>
       node tools/ci/auto-sync.mjs act --plan <file> --results <dir> [--dry-run]
plan is read-only; sync runs sync-pr without --push; act pushes a checked bundle (APP_TOKEN) or labels ${LABEL}.`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const f = parseArgs(process.argv.slice(2));
  if (f.help) { console.log(USAGE); process.exit(0); }
  const run = { plan: cmdPlan, sync: cmdSync, act: cmdAct }[f.cmd];
  if (!run) { console.error(USAGE); process.exit(2); }
  try { process.exit(await run(f)); } catch (e) { log(`ERROR ${e.message}`); process.exit(1); }
}
