#!/usr/bin/env node
// @doc Tip alarm: a red deploy-branch Pages / nightly CI run posts ONE tip-red: on the Board; tip-green: on the next pass.
//
//   node tools/ci/tip-alarm.mjs            # print the decision for RUN_ID (writes nothing)
//   node tools/ci/tip-alarm.mjs --apply    # and post the bulletin / set or clear the label (tip-alarm.yml)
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
// Exit 0 always: a lookup or write failure is a `::warning::` (an alarm job must never be a second red to triage).
// Env: GITHUB_REPOSITORY, RUN_ID (the finished run), DEPLOY_BRANCH, BOARD_ISSUE, GH_TOKEN (issues: write, actions: read).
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
});
/** The bot login this job posts as; with the repository owner, the only authors whose bulletins count. */
export const BULLETIN_BOT = "github-actions[bot]";
/** Who may post a bulletin for `repo` ("owner/name"): this job and the repository owner. Pure. */
export const bulletinAuthors = (repo) => [BULLETIN_BOT, String(repo || "").split("/")[0]].filter(Boolean);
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
  const open = openBulletins(comments, bulletinAuthors(repo));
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
  return out;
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

const gh = (args, input) => execFileSync("gh", ["api", ...args], { encoding: "utf8", input, maxBuffer: 64 << 20, stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
const first = (e) => String(e.stderr || e.message).trim().split("\n")[0];

function main(argv) {
  const apply = argv.includes("--apply");
  const { GITHUB_REPOSITORY: repo = "", RUN_ID: runId = "", DEPLOY_BRANCH: branch = "", BOARD_ISSUE: board = "" } = process.env;
  const out = (line) => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  if (!repo || !/^\d+$/.test(runId) || !branch || !/^\d+$/.test(board)) { console.log("::warning::tip-alarm: GITHUB_REPOSITORY, RUN_ID, DEPLOY_BRANCH and BOARD_ISSUE are required; nothing done"); return; }
  let run, comments, labels, verdict, allJobs = null;
  try {
    run = JSON.parse(gh([`repos/${repo}/actions/runs/${runId}`]));
    const { sweepJobs, byteProof } = WATCHED[workflowFile(run.path)] || {};
    if (byteProof && run.conclusion === "success") {
      // Bound to the attempt that concluded: a re-run can change the latest jobs between two reads.
      allJobs = JSON.parse(gh(["--paginate", "--slurp", `repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs?per_page=100`])).flatMap((p) => p.jobs || []);
    }
    if (sweepJobs) {
      allJobs = JSON.parse(gh([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`])).jobs || [];
      for (const j of allJobs) {
        if (!String(j.name || "").startsWith(sweepJobs) || !RED.has(j.conclusion)) continue;
        try { j.log = gh([`repos/${repo}/actions/jobs/${j.id}/logs`]); j.timedOutClean = timedOutClean(j.log); } catch { /* unreadable log: judged red */ }
      }
    }
    comments = JSON.parse(gh(["--paginate", "--slurp", `repos/${repo}/issues/${board}/comments?per_page=100`])).flat();
    labels = JSON.parse(gh([`repos/${repo}/issues/${board}`])).labels.map((l) => l.name);
    verdict = decide({ run, deployBranch: branch, repo, comments, labels, jobs: allJobs || [] });
  } catch (e) {
    console.log(`::warning::tip-alarm: lookup failed (${first(e)}); no bulletin posted`);
    return;
  }
  out(`**Tip alarm**: ${verdict.action}${verdict.label ? ` (label ${verdict.label} ${LABEL})` : ""}: ${verdict.reason}`);
  let body = null;
  if (verdict.action === "red") {
    let jobs = [];
    try {
      const all = allJobs || JSON.parse(gh([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`])).jobs || [];
      jobs = all.filter((j) => RED.has(j.conclusion) && !j.timedOutClean).map((j) => {
        let tests = [];
        try { tests = failingTests(j.log ?? gh([`repos/${repo}/actions/jobs/${j.id}/logs`])); } catch { /* log expired or unreadable: the bulletin says so */ }
        return { name: j.name, step: (j.steps || []).find((s) => RED.has(s.conclusion))?.name || "", tests };
      });
    } catch (e) { console.log(`::warning::tip-alarm: job lookup failed (${first(e)}); the bulletin names the run only`); }
    body = redBody({ run, workflow: verdict.workflow, jobs });
  } else if (verdict.action === "green") {
    body = greenBody({ run, workflow: verdict.workflow, redRunId: openBulletins(comments, bulletinAuthors(repo))[verdict.workflow].runId });
  }
  if (body) out(`\n${body}\n`);
  if (!apply) return;
  try {
    if (body) gh(["-X", "POST", `repos/${repo}/issues/${board}/comments`, "--input", "-"], JSON.stringify({ body }));
    if (verdict.label === "add") gh(["-X", "POST", `repos/${repo}/issues/${board}/labels`, "--input", "-"], JSON.stringify({ labels: [LABEL] }));
    if (verdict.label === "remove") gh(["-X", "DELETE", `repos/${repo}/issues/${board}/labels/${encodeURIComponent(LABEL)}`]);
    out(`applied on #${board}`);
  } catch (e) {
    console.log(`::warning::tip-alarm: write failed (${first(e)}); the next run retries`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main(process.argv.slice(2));
