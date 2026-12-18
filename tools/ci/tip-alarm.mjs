#!/usr/bin/env node
// @doc Tip alarm: a red deploy-branch Pages / nightly CI run posts ONE tip-red: on the Board; tip-green: on the next pass.
//
//   node tools/ci/tip-alarm.mjs            # print the decision for RUN_ID (writes nothing)
//   node tools/ci/tip-alarm.mjs --apply    # and post the bulletin / set or clear the label (tip-alarm.yml)
//   node tools/ci/tip-alarm.mjs --sweep    # the scheduled read of the tip's newest Pages run (GITHUB_EVENT_NAME=schedule)
//
// WHY (retro 2026-11-25, item 3). The deploy tip went red at 01:00Z (scheduled CI run 45521203604, the
// perf-idle-pipeline-churn spec) and nobody saw it until 02:01Z: the dispatcher that labels the Board is off while an
// orchestrator launches workers by hand, and nothing else speaks when the tip turns red. tip-alarm.yml runs this on
// every completed pages.yml run and every SCHEDULED ci.yml run on the deploy branch (a dispatched ci.yml run is
// someone's group opt-in, not the tip's verdict), and every tip-sweep.yml run (#7907), judged by its `sweep <group>`
// jobs alone.
//
// One bulletin per incident, per workflow: the newest `tip-red:` / `tip-green:` comment on the Board that names the
// workflow is its open state. A red while that workflow's bulletin is already `tip-red:` posts nothing (the label is
// still re-asserted); a green posts `tip-green:` only over an open `tip-red:` from an OLDER run (run ids grow), so a
// late green of an earlier commit never closes a newer red. A pages.yml green closes its red only when that attempt's
// live job verified the published bytes (#9710): a "Nothing new" tick is green with every publish and live job
// skipped. A bulletin counts only from the authors that post them: this job (github-actions[bot]) and the repository owner (an orchestrator's hand-posted `tip-red:` is not
// duplicated); a line in the same form from anyone else is chatter. Only runs of this repository's own branch count
// (head_repository), and a pages.yml run only from its own triggers (push, schedule, workflow_dispatch). `deploy:red` follows pages.yml only: the label means "pages.yml's latest
// run failed on the tip" (.github/labels.json) and merge-gate's fixer escape reads it that way; a scheduled-CI red
// gets the comment alone.
//
// THE SCHEDULED SWEEP (#10273 2): GitHub fires no workflow_run for a run that fails at startup, so tip-alarm.yml's cron
// reads the deploy tip's newest pages.yml run itself (sweepDecide) and judges a red, startup_failure included.
//
// NEVER A SILENT GREEN (#10273 1): reads ride READ_TOKEN (the apex26-ci app token) when set; a failed read or write
// waits once (a rate limit until its reset, at most WAIT_CAP_MS) and retries; what still fails exits 1, so the run is
// red. A missing job log or test list still only thins the bulletin.
// Env: GITHUB_REPOSITORY, RUN_ID (the finished run; none on the schedule), DEPLOY_BRANCH, BOARD_ISSUE, GH_TOKEN
// (issues: write, actions: read; the writes), READ_TOKEN (optional; the reads), GITHUB_EVENT_NAME.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { completeSweepGroup, JOB_PREFIX, sweepJobsByGroup } from "./lib/tip-sweep-jobs.mjs";

export const LABEL = "deploy:red";
/** The workflows the alarm judges, by file name, and the run events that judge the tip. */
export const WATCHED = Object.freeze({
  // A Pages green closes a red only with byte proof in that attempt (#9710 D1): a "Nothing new" tick or a
  // superseded live check succeeds with the byte step skipped, which proves nothing about the bytes players get.
  "pages.yml": { events: ["push", "schedule", "workflow_dispatch"], label: true, byteProof: true },
  "ci.yml": { events: ["schedule"], label: false },
  // The tip sweep (#7907): its verdict is its `sweep <group>` jobs, not the run's conclusion (a sweep that planned
  // nothing ran no group and says nothing; a failed plan job is the sweep's own fault, not the tip's).
  "tip-sweep.yml": { events: ["schedule", "workflow_dispatch"], label: false, sweepJobs: JOB_PREFIX },
  // Scheduled housekeeping (#10273 3): nothing else reads their reds (flake-tally filters ci|pages). The weekly WebKit
  // leg went red on its first scheduled run 48050453177 unseen; changelog-fold was red on 11-02 and 11-09. A
  // scheduled red gets one bulletin, never `deploy:red` (the tip's code is not what failed); a dispatch is someone's
  // own run and says nothing.
  "browser-group.yml": { events: ["schedule"], label: false },
  "changelog-fold.yml": { events: ["schedule"], label: false },
  "knowledge-gc.yml": { events: ["schedule"], label: false },
  "ratchets-fold.yml": { events: ["schedule"], label: false },
});
/** The bot login this job posts as; with the repository owner, the only authors whose bulletins count. */
export const BULLETIN_BOT = "github-actions[bot]";
/** The apex26-ci app's bot login (`apex26-ci-7341[bot]`): merge-train.mjs posts its base-red `tip-red:` with LAND_TOKEN,
 *  that app (Board 1780: 12 bulletins since 2026-11-20, #12072 row 1). An app login ends in `[bot]`, which no user can
 *  take. land-stall.mjs isCiApp is the same test; this job checks out only this file, so it is inlined. Pure. */
export const isCiApp = (login) => /^apex26-ci(-\d+)?\[bot\]$/.test(String(login || ""));
/** Who may post a bulletin for `repo` ("owner/name"): this job, the repository owner and the apex26-ci app (each
 *  app login seen in `comments`), so a CI-posted tip-red is open until a later tip-green closes it. Pure. */
export const bulletinAuthors = (repo, comments = []) => [BULLETIN_BOT, String(repo || "").split("/")[0],
  ...new Set((comments || []).map((c) => c?.user?.login).filter(isCiApp))].filter(Boolean);
/** First line of a bulletin: `tip-red: <workflow> run <id> ...` / `tip-green: <workflow> run <id> ...`. */
export const BULLETIN_RE = /^(tip-red|tip-green):\s*(\S+\.ya?ml)\s+run\s+(\d+)/;
// lib/conclusions.mjs RED, inlined: this job checks out only this file (tests/unit/ci-conclusions.test.mjs pins the copy).
const RED = new Set(["failure", "timed_out", "startup_failure"]);
/** pages.yml's live job and its byte step (the names tools/ci/pages-verified-base.mjs reads, inlined: sparse checkout). */
export const PAGES_LIVE_JOB = "Live shell matches the published commit and build";
export const PAGES_BYTES_STEP = "Verify published runtime bytes and lazy assets";
/** Did this attempt's jobs verify the live bytes? Pure: the live job and its byte step both concluded success. */
export const hasByteProof = (jobs) => (jobs || []).some((j) => j?.name === PAGES_LIVE_JOB && j.conclusion === "success"
  && (j.steps || []).some((s) => s?.name === PAGES_BYTES_STEP && s.conclusion === "success"));

/** run-playwright's closing line when the run hit Playwright's globalTimeout with nothing failed (#9366: the circuits
 *  sweep, job 147188342729, `= run timedout  (121/225 done, 0 failed, 0 skipped)`). */
export const CLEAN_TIMEOUT_RE = /= run timedout\s+\(\d+\/\d+ done, 0 failed\b/;
/** Did this job log end in a timeout with zero failed tests? Pure. Such a job is red on GitHub but says nothing about
 *  the tip: the sweep reports it INCONCLUSIVE, never RED (#9366). */
export const timedOutClean = (log) => {
  const lines = String(log || "").split(/\r?\n/);
  return lines.some((l) => CLEAN_TIMEOUT_RE.test(l)) && !lines.some((l) => /= run (failed|interrupted)\b|\bx FAIL\b/.test(l));
};

export const workflowFile = (p) => String(p || "").split("/").pop();
const sha8 = (s) => String(s || "").slice(0, 8);

/** Newest bulletin per workflow from Board comments (REST shape: id, body, created_at, html_url, user.login), read only
 *  from `authors` (default: this job's bot alone). Pure. */
export function openBulletins(comments, authors = [BULLETIN_BOT]) {
  const ok = new Set(authors);
  const out = {};
  const rows = [...(comments || [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || Number(a.id) - Number(b.id));
  for (const c of rows) {
    if (!ok.has(c?.user?.login)) continue;
    const m = BULLETIN_RE.exec(String(c.body || "").trimStart());
    if (m) out[m[2]] = { kind: m[1], runId: Number(m[3]), commentId: c.id, url: c.html_url || "" };
  }
  return out;
}

/**
 * The decision, pure. `run` is the finished run (REST: id, path, event, head_branch, head_repository, head_sha,
 * conclusion, html_url); `repo` this repository ("owner/name"); `comments` the Board's comments; `labels` the Board's
 * label names; `jobs` the run attempt's jobs (a sweep job marked `timedOutClean: true` timed out with 0 failed; for
 * pages.yml, `steps` carry the byte proof a green needs to close a red).
 * @returns {{ action: "red"|"green"|"inconclusive"|"none", reason: string, label: "add"|"remove"|null, workflow: string }}
 */
export function decide({ run, deployBranch, repo, comments = [], labels = [], jobs = [] }) {
  const wf = workflowFile(run?.path);
  const none = (reason, label = null) => ({ action: "none", reason, label, workflow: wf });
  const spec = WATCHED[wf];
  if (!run || !spec) return none(`not a watched workflow (${wf || "?"})`);
  if (run.head_branch !== deployBranch) return none(`run ${run.id} is on ${run.head_branch}, not the deploy branch`);
  if (!repo || run.head_repository?.full_name !== repo) return none(`run ${run.id} is not on this repository's branch (${run.head_repository?.full_name || "?"})`);
  if (spec.events && !spec.events.includes(run.event)) return none(`${wf} run ${run.id} is a ${run.event} run; only ${spec.events.join("/")} runs judge the tip`);
  const open = openBulletins(comments, bulletinAuthors(repo, comments));
  const mine = open[wf];
  let conclusion = run.conclusion;
  if (spec.sweepJobs) {
    const named = (jobs || []).filter((j) => String(j.name || "").startsWith(spec.sweepJobs));
    const swept = named.filter((j) => RED.has(j.conclusion) || j.conclusion === "success");
    if (!swept.length) return none(`${wf} run ${run.id} swept no group: not a verdict`);
    const red = swept.filter((j) => RED.has(j.conclusion));
    // A job that ran out of time with 0 failed is red on GitHub but no verdict on the tip (#9366): only a real red
    // reds the tip, and a clean timeout keeps a green from closing an open red.
    if (red.length && red.every((j) => j.timedOutClean)) {
      return { action: "inconclusive", label: null, workflow: wf,
        reason: `INCONCLUSIVE: ${wf} run ${run.id} on ${sha8(run.head_sha)}: ${red.map((j) => j.name).join(", ")} timed out with 0 failed (not a tip verdict)` };
    }
    const complete = [...sweepJobsByGroup(named)].every(([group, rows]) => completeSweepGroup(group, rows));
    conclusion = red.length ? "failure" : complete && swept.length === named.length ? "success" : "cancelled";
  }
  const hasLabel = (labels || []).includes(LABEL);
  if (RED.has(conclusion)) {
    const label = spec.label && !hasLabel ? "add" : null;
    if (mine?.kind === "tip-red") return none(`${wf} already has an open tip-red bulletin (run ${mine.runId}, comment ${mine.commentId}); not duplicating`, label);
    return { action: "red", reason: `${wf} run ${run.id} on ${sha8(run.head_sha)} concluded ${conclusion}`, label, workflow: wf };
  }
  if (conclusion !== "success") return none(`${wf} run ${run.id} concluded ${conclusion || run.status || "?"}: not a verdict`);
  if (mine?.kind !== "tip-red") return none(`${wf} run ${run.id} is green and no tip-red bulletin is open`);
  if (Number(run.id) <= mine.runId) return none(`${wf} run ${run.id} is green but older than the red run ${mine.runId}: the red stands`);
  if (spec.byteProof && !hasByteProof(jobs)) return none(`${wf} run ${run.id} is green but verified no live bytes (no-op, superseded or byte check skipped): the red of run ${mine.runId} stands`);
  const otherRed = Object.entries(open).some(([w, b]) => w !== wf && b.kind === "tip-red" && WATCHED[w]?.label);
  const label = spec.label && hasLabel && !otherRed ? "remove" : null;
  return { action: "green", reason: `${wf} run ${run.id} on ${sha8(run.head_sha)} passed after red run ${mine.runId}`, label, workflow: wf };
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m|\[[0-9;]*m(?=\S)/g;
/** The failing tests (and the first assertion line after each) from a job log. Pure; at most `max` rows. */
export function failingTests(log, max = 3) {
  const lines = String(log || "").split(/\r?\n/).map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, "").replace(ANSI, ""));
  const out = [];
  const seen = new Set();
  const PATTERNS = [
    /^\[[\d:]+\]\s+x FAIL\s+\d+\/\d+\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/,   // run-playwright.mjs
    /^\s*\d+\)\s+(\[[^\]]+\]\s+›\s+.+?)\s*─*\s*$/,                        // Playwright list reporter
    /^\s*not ok \d+ - (.+?)\s*$/,                                       // node:test TAP
    /^\s*✖\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/,                            // node:test spec reporter
  ];
  for (let i = 0; i < lines.length && out.length < max; i++) {
    let name = null;
    for (const re of PATTERNS) { const m = re.exec(lines[i]); if (m) { name = m[1].trim(); break; } }
    if (!name || seen.has(name) || /^(failing tests|tests? failed)/i.test(name)) continue;
    seen.add(name);
    const err = lines.slice(i + 1, i + 8).map((l) => l.trim()).find((l) => /^(Error|AssertionError|TypeError|expect\()/.test(l) || /^error:/i.test(l));
    out.push({ test: name, error: err || "" });
  }
  if (out.length) return out;
  return suiteTimeoutTests(lines, max);
}

/** Live-reporter suite kill: RUN ERROR / UNFINISHED when no FAIL row matched. */
function suiteTimeoutTests(lines, max) {
  let runError = "";
  for (const line of lines) {
    const m = line.match(/x RUN ERROR:\s*(.+?)\s*$/);
    if (m) runError = m[1].trim();
  }
  let inflight = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/= UNFINISHED\s+\d+\s+\(killed mid-test\):/.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j];
      const m = row.match(/^\s+w\d+\s+\d+s\s+(.+?)\s*$/);
      if (m) { inflight.push(m[1].trim()); continue; }
      if (/^\s+\S/.test(row) && !/^\[/.test(row.trim())) continue;
      break;
    }
  }
  if (!runError && !inflight.length) return [];
  let done = null;
  let total = null;
  let failed = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    let m = lines[i].match(/\. running\s+(\d+)\/(\d+)\s+done,\s*(\d+)\s+failed/);
    if (m) { done = +m[1]; total = +m[2]; failed = +m[3]; break; }
    m = lines[i].match(/= run \w+\s+\((\d+)\/(\d+)\s+done,\s*(\d+)\s+failed/);
    if (m) { done = +m[1]; total = +m[2]; failed = +m[3]; break; }
    m = lines[i].match(/(?:x FAIL|\+ pass|~ skip)\s+(\d+)\/(\d+)/);
    if (m) { done = +m[1]; total = +m[2]; break; }
  }
  const head = done != null && total != null
    ? `suite timeout at ${done}/${total} (${failed} failed)${runError ? `: ${runError}` : ""}`
    : `suite timeout${runError ? `: ${runError}` : ""}`;
  const out = [{ test: head, error: "" }];
  for (const name of inflight) {
    if (out.length >= max) break;
    out.push({ test: name, error: "" });
  }
  return out.slice(0, max);
}

/** The bulletin bodies. Pure. `jobs`: [{ name, step, tests: [{test, error}] }]. */
export function redBody({ run, workflow, jobs = [] }) {
  const lines = [`tip-red: ${workflow} run ${run.id} on ${sha8(run.head_sha)} ${run.conclusion}`, "", `- sha: \`${run.head_sha}\``];
  if (!jobs.length) lines.push("- job: (no failed job listed; read the run)");
  for (const j of jobs.slice(0, 3)) {
    lines.push(`- job: ${j.name}${j.step ? ` (step "${j.step}")` : ""}`);
    if (!j.tests?.length) lines.push("  - test: (none found in the log tail; read the job log)");
    for (const t of j.tests || []) lines.push(`  - test: \`${t.test}\`${t.error ? ` — ${t.error.slice(0, 200)}` : ""}`);
  }
  if (jobs.length > 3) lines.push(`- … and ${jobs.length - 3} more failed job(s)`);
  lines.push(`- run: ${run.html_url}`, "",
    `Posted by tip-alarm.yml (tools/ci/tip-alarm.mjs). Fix through a PR labelled \`deploy:red\` (skill steward §Red 3); the next green ${workflow} run on the deploy branch posts \`tip-green:\`.`);
  return lines.join("\n");
}
export const greenBody = ({ run, workflow, redRunId }) =>
  `tip-green: ${workflow} run ${run.id} on ${sha8(run.head_sha)} passed (closes the tip-red bulletin of run ${redRunId})\n\n- sha: \`${run.head_sha}\`\n- run: ${run.html_url}\n\nPosted by tip-alarm.yml (tools/ci/tip-alarm.mjs).`;

/** The Pages events that speak for the tip (deploy-tip.mjs TIP_EVENTS, inlined: sparse checkout; the test pins it). */
export const TIP_EVENTS = Object.freeze(["push", "schedule", "workflow_dispatch"]);
/** Run conclusions that say nothing about the tip (deploy-tip.mjs SILENT_RUN, inlined). */
const SILENT = new Set(["cancelled", "skipped", "neutral", "stale"]);
/** A tip with no Pages run at all is alarmed only past this age: pages.yml ignores prose-only pushes and its cron is
 *  daily (10:53 UTC), so a tip younger than a day and a bit can lawfully have no run. */
export const MISSING_GRACE_MS = 26 * 3600_000;

/**
 * THE SCHEDULED SWEEP (#10273 2), pure. GitHub fires no `workflow_run` for a run that failed at startup (2026-12-08:
 * pages.yml runs 48098914892 and 48102138715 were `startup_failure` on c9c7924f, Revert-red had 0 runs, Pages was
 * down 93 min), so the tip-alarm cron reads the tip's newest Pages run itself. `tipSha`/`tipAt` the deploy tip and
 * its commit time, `runs` pages.yml's newest runs on the branch (any status). A red (startup_failure included) is
 * judged by decide() like a workflow_run callback (one bulletin per incident, `deploy:red`); no run at all on a tip
 * older than MISSING_GRACE_MS is `missing` (a comment, no label: no run failed). Greens close nothing here: a green
 * closes its red through its own workflow_run callback, with the byte proof decide() asks for.
 * @returns {{ action: "red"|"missing"|"none"|"inconclusive"|"green", reason: string, label: "add"|"remove"|null, workflow: string, run?: object }}
 */
export function sweepDecide({ tipSha, tipAt, runs = [], nowMs, deployBranch, repo, comments = [], labels = [] }) {
  const wf = "pages.yml";
  const none = (reason) => ({ action: "none", reason, label: null, workflow: wf });
  if (!/^[0-9a-f]{40}$/i.test(String(tipSha || ""))) return none("the deploy tip sha could not be read");
  const own = (runs || []).filter((r) => String(r?.head_sha || "").toLowerCase() === tipSha.toLowerCase() && TIP_EVENTS.includes(r.event)
    && r.head_repository?.full_name === repo && workflowFile(r.path) === wf).sort((a, b) => Number(b.id) - Number(a.id));
  if (own.some((r) => r.status !== "completed")) return none(`a pages.yml run on ${sha8(tipSha)} is still running`);
  const done = own.find((r) => !SILENT.has(r.conclusion));
  if (done) {
    if (!RED.has(done.conclusion)) return none(`pages.yml run ${done.id} on ${sha8(tipSha)} concluded ${done.conclusion}`);
    const v = decide({ run: done, deployBranch, repo, comments, labels });
    return v.action === "green" ? none(v.reason) : { ...v, run: done };
  }
  if (own.length) return none(`only cancelled or skipped pages.yml runs on ${sha8(tipSha)}: no verdict yet`);
  const age = nowMs - Date.parse(tipAt || "");
  if (!(age >= MISSING_GRACE_MS)) return none(`no pages.yml run on ${sha8(tipSha)} yet (tip ${Number.isFinite(age) ? `${Math.round(age / 60_000)} min` : "of unknown age"}, grace ${MISSING_GRACE_MS / 3600_000} h)`);
  if (openBulletins(comments, bulletinAuthors(repo, comments))[wf]?.kind === "tip-red") return none(`no pages.yml run on ${sha8(tipSha)}, and a tip-red bulletin is already open`);
  return { action: "missing", label: null, workflow: wf, reason: `no pages.yml run on the tip ${sha8(tipSha)} after ${Math.round(age / 3600_000)} h` };
}
/** The bulletin for a tip no Pages run ever judged. `run 0`: any later Pages green (with byte proof) closes it. Pure. */
export const missingBody = ({ tipSha, branch, repo }) => [`tip-red: pages.yml run 0 on ${sha8(tipSha)} missing`, "",
  `- sha: \`${tipSha}\``, "- job: (no pages.yml run on this sha: a push whose run never started, or a lost event)",
  `- runs: https://github.com/${repo}/actions/workflows/pages.yml?query=branch%3A${encodeURIComponent(branch)}`, "",
  "Posted by tip-alarm.yml's scheduled sweep (tools/ci/tip-alarm.mjs). Dispatch pages.yml on the deploy branch; its next green run posts `tip-green:`."].join("\n");

/** RATE LIMITS (#10273 1). 2026-12-09 02:45Z: Pages run 48215560379 went red, and all six responder runs read with an
 *  exhausted GITHUB_TOKEN ("API rate limit exceeded for installation", HTTP 403), printed a warning and concluded
 *  success; train #9631 merged onto the red tip. Now the reads ride the apex26-ci app token (READ_TOKEN), a failed
 *  read or write waits once and retries, and what still fails turns the run red. */
export const RATE_LIMIT_RE = /rate limit|HTTP 429/i;
/** The longest single wait for a quota reset (the job's timeout-minutes leaves room for two). */
export const WAIT_CAP_MS = 4 * 60_000;
/** A secondary limit with no reset to wait for: GitHub says wait at least a minute. */
export const SECONDARY_WAIT_MS = 60_000;
/** Any other failed read (5xx, network) gets one short retry. */
export const TRANSIENT_WAIT_MS = 5_000;
/** Milliseconds to wait before the one retry, or null for none. `core` is `rate_limit`'s resources.core (or null),
 *  `write` a write (retried only on a rate limit: a lost POST may have landed). Pure. */
export function retryDelayMs({ message, core = null, nowMs, write = false, capMs = WAIT_CAP_MS }) {
  let d;
  if (RATE_LIMIT_RE.test(String(message || ""))) {
    d = core?.remaining === 0 && core.reset > 0 ? Math.max(0, core.reset * 1000 - nowMs) + 1000 : SECONDARY_WAIT_MS;
  } else if (write) return null;
  else d = TRANSIENT_WAIT_MS;
  return d <= capMs ? d : null;
}

const first = (e) => String(e?.stderr || e?.message || e).trim().split("\n")[0];
const ghCli = (args, { input, token } = {}) => execFileSync("gh", ["api", ...args], { encoding: "utf8", input, maxBuffer: 64 << 20,
  env: token ? { ...process.env, GH_TOKEN: token } : process.env, stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
const napSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The job. argv `--apply` writes; GITHUB_EVENT_NAME `schedule` runs the sweep (no RUN_ID). Reads use READ_TOKEN (the
 * app token) when set, else GH_TOKEN; writes use GH_TOKEN (github-actions[bot], the author bulletins are read from).
 * Returns the exit code: 0 when the verdict was read (and, with --apply, written), 1 when it could not be after one
 * retry: an alarm that cannot read the tip must be red, never a green no-op (#10273 1).
 * `gh(args, { input, token })` returns stdout or throws; `sleep`/`now` are the clock (fakes in tests).
 */
export function runAlarm(argv, { env = process.env, gh = ghCli, sleep = napSync, now = Date.now, log = console.log } = {}) {
  const apply = argv.includes("--apply");
  const sweep = env.GITHUB_EVENT_NAME === "schedule" || argv.includes("--sweep");
  const { GITHUB_REPOSITORY: repo = "", RUN_ID: runId = "", DEPLOY_BRANCH: branch = "", BOARD_ISSUE: board = "" } = env;
  const readToken = env.READ_TOKEN || env.GH_TOKEN || undefined;
  const writeToken = env.GH_TOKEN || undefined;
  const out = (line) => {
    log(line);
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  if (!repo || (!sweep && !/^\d+$/.test(runId)) || !branch || !/^\d+$/.test(board)) {
    log("::error::tip-alarm: GITHUB_REPOSITORY, RUN_ID (not on the schedule), DEPLOY_BRANCH and BOARD_ISSUE are required; nothing done");
    return 1;
  }
  const read = (args) => JSON.parse(gh(args, { token: readToken }));
  /** Run `fn`; on a failure wait once (rate_limit says how long; it costs no quota) and run it again. */
  const twice = (what, fn, write = false) => {
    try { return fn(); } catch (e) {
      if (e?.code === "ENOENT") throw e;   // no gh at all: nothing a wait cures
      const message = first(e);
      let core = null;
      if (RATE_LIMIT_RE.test(message)) { try { core = read(["rate_limit"]).resources?.core || null; } catch { /* the secondary wait */ } }
      const d = retryDelayMs({ message, core, nowMs: now(), write });
      if (d === null) throw e;
      log(`tip-alarm: ${what} failed (${message}); waiting ${Math.ceil(d / 1000)} s, then one retry`);
      sleep(d);
      return fn();
    }
  };
  let run, comments, verdict, allJobs = null, missing = null;
  try {
    ({ run, comments, verdict, allJobs, missing } = twice("the lookup", () => {
      const comments = read(["--paginate", "--slurp", `repos/${repo}/issues/${board}/comments?per_page=100`]).flat();
      const labels = read([`repos/${repo}/issues/${board}`]).labels.map((l) => l.name);
      if (sweep) {
        const tip = read([`repos/${repo}/branches/${encodeURIComponent(branch)}`]).commit;
        const runs = read([`repos/${repo}/actions/workflows/pages.yml/runs?branch=${encodeURIComponent(branch)}&per_page=30`]).workflow_runs;
        if (!Array.isArray(runs)) throw new Error("pages.yml runs: no workflow_runs array in the response");
        const v = sweepDecide({ tipSha: tip?.sha, tipAt: tip?.commit?.committer?.date, runs, nowMs: now(), deployBranch: branch, repo, comments, labels });
        return { run: v.run || null, comments, verdict: v, allJobs: null, missing: v.action === "missing" ? tip.sha : null };
      }
      const run = read([`repos/${repo}/actions/runs/${runId}`]);
      const { sweepJobs, byteProof } = WATCHED[workflowFile(run.path)] || {};
      let allJobs = null;
      if (byteProof && run.conclusion === "success") {
        // Bound to the attempt that concluded: a re-run can change the latest jobs between two reads.
        allJobs = read(["--paginate", "--slurp", `repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs?per_page=100`]).flatMap((p) => p.jobs || []);
      }
      if (sweepJobs) {
        allJobs = read([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]).jobs || [];
        for (const j of allJobs) {
          if (!String(j.name || "").startsWith(sweepJobs) || !RED.has(j.conclusion)) continue;
          try { j.log = gh([`repos/${repo}/actions/jobs/${j.id}/logs`], { token: readToken }); j.timedOutClean = timedOutClean(j.log); } catch { /* unreadable log: judged red */ }
        }
      }
      return { run, comments, verdict: decide({ run, deployBranch: branch, repo, comments, labels, jobs: allJobs || [] }), allJobs, missing: null };
    }));
  } catch (e) {
    log(`::error::tip-alarm: lookup failed after one retry (${first(e)}); no verdict read, so this run is red (#10273)`);
    return 1;
  }
  out(`**Tip alarm${sweep ? " (scheduled sweep)" : ""}**: ${verdict.action}${verdict.label ? ` (label ${verdict.label} ${LABEL})` : ""}: ${verdict.reason}`);
  let body = null;
  if (verdict.action === "red") {
    let jobs = [];
    try {
      const all = allJobs || twice("the job lookup", () => read([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]).jobs || []);
      jobs = all.filter((j) => RED.has(j.conclusion) && !j.timedOutClean).map((j) => {
        let tests = [];
        try { tests = failingTests(j.log ?? gh([`repos/${repo}/actions/jobs/${j.id}/logs`], { token: readToken })); } catch { /* log expired or unreadable: the bulletin says so */ }
        return { name: j.name, step: (j.steps || []).find((s) => RED.has(s.conclusion))?.name || "", tests };
      });
    } catch (e) { log(`::warning::tip-alarm: job lookup failed (${first(e)}); the bulletin names the run only`); }
    body = redBody({ run, workflow: verdict.workflow, jobs });
  } else if (verdict.action === "green") {
    body = greenBody({ run, workflow: verdict.workflow, redRunId: openBulletins(comments, bulletinAuthors(repo, comments))[verdict.workflow].runId });
  } else if (verdict.action === "missing") {
    body = missingBody({ tipSha: missing, branch, repo });
  }
  if (body) out(`\n${body}\n`);
  if (!apply) return 0;
  const write = (args, input) => twice(`write ${args.at(-1)}`, () => gh(args, { input, token: writeToken }), true);
  try {
    if (body) write(["-X", "POST", `repos/${repo}/issues/${board}/comments`, "--input", "-"], JSON.stringify({ body }));
    if (verdict.label === "add") write(["-X", "POST", `repos/${repo}/issues/${board}/labels`, "--input", "-"], JSON.stringify({ labels: [LABEL] }));
    if (verdict.label === "remove") write(["-X", "DELETE", `repos/${repo}/issues/${board}/labels/${encodeURIComponent(LABEL)}`]);
    out(`applied on #${board}`);
  } catch (e) {
    log(`::error::tip-alarm: write failed (${first(e)}); the verdict above was not posted, so this run is red (#10273)`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exitCode = runAlarm(process.argv.slice(2));
