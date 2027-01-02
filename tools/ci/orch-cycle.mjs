#!/usr/bin/env node
// orch-cycle.mjs — the orchestrator's cycle reads, all at once, as ONE background job.
// @doc Cycle reads in parallel: one log per step, one filtered summary when all are done.
// @skill dispatcher
//
//   node tools/ci/orch-cycle.mjs [--sessions <list_sessions page>[,<page>…] [<page>…]]… [--only a,b] [--timeout <s>] [--dir <d>]
//   (every page of list_sessions {mine:true}: repeat the flag, list pages after it, or comma-join them; each one
//   reaches every step that reads sessions, #12827 T3)
//   node tools/ci/orch-cycle.mjs --list
//   node tools/ci/orch-cycle.mjs --host codex [--only a,b] [--timeout <s>] [--dir <d>]   (D-083, #12917)
//   node tools/ci/orch-cycle.mjs --train [--timeout <s>] [--dir <d>]   (Bryce's /train, #13328)
//   node tools/ci/orch-cycle.mjs --routine full|light --sessions <page>… [--triggers <list_triggers page>] [--blocks <#1780 comments>]
//   node tools/ci/orch-cycle.mjs --save-sessions <list_sessions page>…   (merge + dedupe → artifacts/tmp/orch/launch/)
//
// --train: only the tip, train, stall and status steps (status with `--since <dir>/train-since.json`, so a repeat ask
// reads "unchanged since HH:MM"), then `### train card`: at most 6 lines, the first a URL (trainCard). Still read-only;
// any act on a stall line is the routines' (skill dispatcher references/commands.md §/train).
//
// --routine (retro R10 B5, #15579): a FULL / LIGHT cycle's ONE job: every plain cycle step plus the routine's own
// (reap, child-health, ready-sweep, queue-depth; LIGHT drops reap and ready-sweep), then a numbered `### act list`
// (routineActs). FULL needs --triggers (the saved list_triggers {enabled:true} page): without it reap prints no act.
// --save-sessions (R10 B11): every list_sessions page merged and deduped by id into one file, then one counts line,
// so a cycle reads one saved page instead of each page's full JSON in context.
// Each step's stdout goes to `<step>.log` and its stderr to `<step>.err.log` (R10 B8: a degraded-read note on stderr
// holding a `{` broke the gates JSON read); act lines read both, the gates JSON only stdout.
//
// --host codex: one checkpoint of a Codex orchestrator, still ONE background job (Bryce types `tick` in the Codex
// thread to run one). A Codex thread has no routines, create_session, send_message or send_later: GitHub is the whole
// bus. The steps are the board, the land gates, admit N, ready-sweep, the #8679 requests addressed to codex, and the #7148
// Needs list (codexSteps); after the summaries it prints `### codex checkpoint`, the actions for that checkpoint
// (codexActions): ACK on the bus, steer on GitHub, launch through `node tools/ci/codex-launch.mjs`, one Needs list.
//
// Why (Bryce, 2026-12-14 21:26Z: "I feel like the orchestrator is blocked too much by commands, can we try running
// more commands in background?"): run one after another in the foreground, the FULL/LIGHT reads (pr-board,
// land-stall, needs-sync, status-board) each take 1 to 5 minutes, and two of them hit the 2-minute foreground
// limit in one cycle. These reads are independent GETs, so this runs them in parallel, writes each one's full
// output to `<dir>/<step>.log` and prints only the lines a routine acts on. Run it with Bash `run_in_background`
// and act on its completion notice. Read-only: every step is a read (orch-restore --bus-only writes only its
// scratch/ cache, status-board its scratch/ page).
// Exit: 0 every step ran (exit 0, or 1 with its `= ` verdict line: "lines to act on") and the deploy tip is green,
// 1 every step ran and the tip was read whole but holds a check that is not green (`= tip HOLD …`), 2 usage, 3 a step
// failed (exit > 1, exit 1 with no verdict line: a crash or a gh HTTP error, or a tip read that was cut) or timed out.
// Steps run from the repo root whatever the cwd; a relative --dir is under the repo root too.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { mergeLabel } from "./lib/merge-status.mjs";
import { fleetRole } from "./lib/roles.mjs";
import { api } from "./github-api.mjs";
import { admitFromBoard } from "./codex-launch.mjs";
import { DEPLOY_JOB } from "./lib/deploy-tip.mjs";
import { readPages } from "./pr-review-read.mjs";

export const DEFAULT_DIR = "artifacts/logs/orch-cycle";
export const DEFAULT_TIMEOUT_S = 900;
/** Seconds between the timeout's SIGTERM and the SIGKILL that follows if the step is still alive. */
export const KILL_GRACE_S = 10;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const HOSTS = Object.freeze(["claude", "codex"]);
/** The Codex launch tool (D-083 (1)): one Codex Cloud task per claimed issue. */
export const CODEX_LAUNCH = "node tools/ci/codex-launch.mjs";
export const ROUTINES = Object.freeze(["full", "light"]);
export const SESSIONS_DIR = "artifacts/tmp/orch/launch";
const USAGE = "usage: node tools/ci/orch-cycle.mjs [--host claude|codex | --routine full|light [--triggers <page>] [--blocks <file>] | --train] [--sessions <page>…] [--only a,b] [--timeout <s>] [--dir <d>] | --list [--host codex | --routine full|light] | --save-sessions <page>… | --help\n" +
  "  runs the orchestrator cycle reads in parallel (run it with Bash run_in_background); one log per step under --dir,\n" +
  "  then one summary block per step with only the lines a routine acts on. Exit 0 ran, 1 ran but the deploy tip is not green, 2 usage, 3 a step failed.";
const DEPLOY = DEPLOY_BRANCH;
/** Deploy-tip check-runs: page with per_page=100 until short or total_count (#13085 m1: one page hid failures past 100). */
export const TIP_CHECK_MAX_PAGES = 50;

/** A check-run line the tip step acts on (same filter as the old --jq). Pure. */
export function tipRunActs(r) {
  const c = r?.conclusion;
  return c !== "success" && c !== "skipped" && c !== "neutral";
}

/** Whole-read attempts for the tip: a check that starts between two pages shifts them, and the tip can move. */
export const TIP_READ_TRIES = 3;
const SHA40 = /^[0-9a-f]{40}$/;

/** Why a check-run cannot be judged, or "". An off-head, unnamed or status-less run is no evidence for `sha`. Pure. */
function badRun(r, sha, seen) {
  if (!Number.isSafeInteger(r?.id)) return "a check run without an id";
  if (seen.has(r.id)) return `check run ${r.id} twice (the list moved)`;
  if (r.head_sha !== sha) return `check run ${r.id} is not on ${sha.slice(0, 8)}`;
  if (typeof r.name !== "string" || !r.name.trim() || typeof r.status !== "string" || !r.status) return `check run ${r.id} has no name or status`;
  if (r.status === "completed" ? typeof r.conclusion !== "string" : r.conclusion != null) return `check run ${r.id} is ${r.status} with conclusion ${r.conclusion}`;
  return "";
}

/** Why a workflow run cannot be judged, or "". Pure. */
function badWorkflowRun(r, sha, seen) {
  if (!Number.isSafeInteger(r?.id)) return "a workflow run without an id";
  if (seen.has(r.id)) return `workflow run ${r.id} twice (the list moved)`;
  if (r.head_sha !== sha) return `workflow run ${r.id} is not on ${sha.slice(0, 8)}`;
  if (![r.workflow_id, r.check_suite_id, r.run_number].every(Number.isSafeInteger) || !r.status || Number.isNaN(Date.parse(r.run_started_at))) return `workflow run ${r.id} is malformed`;
  return "";
}

/** Did a newer run of the SAME workflow on this commit replace cancelled check `c` with a success (#16363)? Its suite must
 *  name exactly one run. The newest later run that was not skipped decides: it must have succeeded, and started no earlier
 *  than the cancelled run's last attempt, which must be over. A same-named check proves nothing. The jobs inside are not
 *  compared (a green Land run skips most of its jobs), except `deploy`, which green rests on: the newer run must have
 *  deployed, as `checks` shows. Pure. */
export function cancelReplaced(c, runs, checks) {
  const own = runs.filter((r) => r.check_suite_id === c.check_suite?.id);
  if (c.conclusion !== "cancelled" || own.length !== 1 || own[0].status !== "completed") return false;
  const newest = runs.filter((r) => r.workflow_id === own[0].workflow_id && r.run_number > own[0].run_number && r.conclusion !== "skipped")
    .reduce((a, r) => (a && a.run_number > r.run_number ? a : r), null);
  if (newest?.status !== "completed" || newest.conclusion !== "success" || Date.parse(newest.run_started_at) < Date.parse(own[0].run_started_at)) return false;
  return c.name !== DEPLOY_JOB || checks.some((r) => r.name === DEPLOY_JOB && r.conclusion === "success" && r.check_suite?.id === newest.check_suite_id);
}

/** Every workflow run on `sha`, whole or `error` (then every cancelled check stays a hold). Pure aside from I/O. */
function readTipWorkflowRuns(request, sha, max) {
  const { items, count, error } = readWhole(request, `actions/runs?head_sha=${sha}`, { key: "workflow_runs", what: "workflow-run", bad: (r, seen) => badWorkflowRun(r, sha, seen), max });
  return { runs: items, error: error || (items.length !== count ? `read ${items.length} of ${count} workflow run(s)` : "") };
}

/** Page one GitHub list; an error, a moved total, a malformed page or a row `bad` names ends it with `error`. */
function readWhole(request, url, { key, what, bad, max }) {
  const seen = new Set();
  let count;
  const checked = (p) => {
    const r = request(p);
    if (r?.error) return { error: r.error };
    const total = r?.json?.total_count, rows = r?.json?.[key];
    if (!Number.isSafeInteger(total) || !Array.isArray(rows)) return { error: `malformed ${what} page` };
    count ??= total;
    if (total !== count) return { error: `the ${what} total moved from ${count} to ${total}` };
    for (const row of rows) {
      const why = bad(row, seen);
      if (why) return { error: why };
      seen.add(row.id);
    }
    return r;
  };
  const { items, error } = readPages(checked, url, { pick: (j) => j?.[key], total: (j) => j?.total_count, max });
  return { items, count, error };
}

/** Page every check-run on commit `sha`; `request` matches pr-review-read (tests inject a stub). `filter=latest` leaves
 *  re-run selection to GitHub, per suite: two suites that share a name both count, so a green one never hides the
 *  other's cancel; only `cancelReplaced` drops one. Any doubt (an error, a moved total, a duplicate, no check at all) is `truncated`. Pure aside from I/O. */
export function readDeployTipCheckRuns(request, { sha, maxPages = TIP_CHECK_MAX_PAGES } = {}) {
  const { items, count, error: readError } = readWhole(request, `commits/${sha}/check-runs?filter=latest`, { key: "check_runs", what: "check-run", bad: (r, seen) => badRun(r, sha, seen), max: maxPages });
  const error = readError || (items.length !== count ? `read ${items.length} of ${count} check run(s)` : count ? "" : "no check run on the tip yet");
  const look = !error && items.some((r) => r.conclusion === "cancelled") ? readTipWorkflowRuns(request, sha, maxPages) : { runs: [], error: "" };
  const kept = look.error ? items : items.filter((r) => !cancelReplaced(r, look.runs, items));
  // A new tip's checks register one by one: until pages.yml's `deploy` job has one, "all green" is only "so far".
  const bad = [...kept.filter(tipRunActs), ...(items.some((r) => r.name === DEPLOY_JOB) ? [] : [{ name: DEPLOY_JOB, status: "unregistered", conclusion: null }])]
    .sort((a, b) => TIP_WAIT(a) - TIP_WAIT(b));
  const act = bad.map((r) => `${r.name.replace(/\s+/g, " ")} ${r.status} ${r.conclusion ?? "null"}`);
  return { act, bad, truncated: Boolean(error), error, lookupError: look.error };
}

/** Is this check only unfinished or cancelled (a wait), not a check that ended badly (a red)? Pure. */
const TIP_WAIT = (r) => Number(r.status !== "completed" || r.conclusion === "cancelled");

/** `2 failure, 7 cancelled, 1 running`: reds first, as `bad` is sorted. Every other conclusion keeps its own word. Pure. */
function tipTally(bad) {
  const n = new Map();
  for (const r of bad) { const k = r.status === "completed" ? r.conclusion : r.status === "in_progress" ? "running" : r.status; n.set(k, (n.get(k) || 0) + 1); }
  return [...n].map(([k, c]) => `${c} ${k}`).join(", ");
}

/** The tip step's last line after a COMPLETE read of a tip that is not green; `failed` accepts exit 1 only with it. */
const TIP_HOLD = /^= tip HOLD [0-9a-f]{8}: [1-9]\d* not green \(.+\)$/;
/** The tip step's verdict: "" (not run), "unread", "hold" (read whole, not green) or "green". Pure. */
export function tipState(results) {
  const r = results.find((x) => x.name === "tip");
  if (!r) return "";
  if (failed(r)) return "unread";
  return r.code || String(r.text || "").trim() ? "hold" : "green";
}
const tipHoldLine = (results) => String(results.find((r) => r.name === "tip")?.text || "").trimEnd().split("\n").at(-1).slice(2);

/** The reads a Claude routine's launch rests on (`status` prints admit); Codex needs its whole checkpoint. */
export const LAUNCH_EVIDENCE = Object.freeze(["tip", "prboard", "gates", "sweep", "status"]);
/** Why no launch may be offered from these results: a `need` step that failed, or that this run did not read (a partial
 *  `--only`); "" when all were read (#16207). The exit code comes too late for a reader of the act list. Pure. */
export function launchGap(results, need = LAUNCH_EVIDENCE) {
  const bad = need.filter((n) => results.some((r) => r.name === n && failed(r)));
  const absent = need.filter((n) => !results.some((r) => r.name === n));
  return [bad.length && `failed: ${bad.join(",")}`, absent.length && `not read: ${absent.join(",")}`].filter(Boolean).join("; ");
}

/** Print the deploy tip's check lines. Exit 0 with no line: green. Exit 1: one line per check that is not green, then
 *  `= tip HOLD …` when the read was complete, or `= tip unknown: …` when it was not. Injectable for tests. */
export function tipReadMain({ request = api, log = console.log } = {}) {
  const head = () => {
    const r = request(`git/ref/heads/${DEPLOY}`);
    const sha = r?.json?.object?.sha;
    return r?.error ? { error: r.error } : SHA40.test(sha) ? { sha } : { error: "the deploy ref has no sha" };
  };
  let read, sha;
  for (let i = 0; i < TIP_READ_TRIES; i++) {
    const at = head();
    if (at.error) { read = { act: [], error: at.error }; continue; }
    sha = at.sha;
    read = readDeployTipCheckRuns(request, { sha });
    if (read.error || (read.lookupError && i < TIP_READ_TRIES - 1)) continue;
    const now = head();
    if (now.sha === sha) break;
    read = { ...read, error: now.error || `the tip moved from ${sha.slice(0, 8)} to ${now.sha.slice(0, 8)}` };
  }
  for (const line of read.act) log(line);
  if (read.error) { log(`= tip unknown: ${read.error}`); return 1; }
  if (!read.bad.length) return 0;
  log(`= tip HOLD ${sha.slice(0, 8)}: ${read.bad.length} not green (${tipTally(read.bad)}${read.lookupError ? `; replacements unread: ${read.lookupError.replace(/\s+/g, " ")}` : ""})`);
  return 1;
}

/** The steps, in routines.md order. `sessions` are saved list_sessions pages; every pr-board read gets all of them
 *  (prboard: OWNER-GONE and coverage; gates: ownerlessDraft). Pure. */
export function cycleSteps(sessions = []) {
  const s = sessions.flatMap((f) => ["--sessions", f]);
  return [
    { name: "tip", cmd: "node", args: ["tools/ci/orch-cycle.mjs", "--tip-read"] },
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only"] },
    { name: "prboard", cmd: "node", args: ["tools/ci/pr-board.mjs", "--brief", ...s] },
    { name: "stall", cmd: "node", args: ["tools/ci/land-stall.mjs"] },
    // Each land PR's merge gate, from the `gate` commit status pr-board reads (one board read for every PR), never a
    // per-PR `merge-gate --pr` (60–163 s each; 3 reads lost to exit 143 in one cycle, retro #11889 R14).
    { name: "gates", cmd: "node", args: ["tools/ci/pr-board.mjs", "--json", ...s] },
    { name: "carry", cmd: "node", args: ["tools/ci/config-carry.mjs"] },
    { name: "sync", cmd: "node", args: ["tools/ci/needs-sync.mjs", "--all-land"] },
    { name: "deploy", cmd: "node", args: ["tools/ci/deploy.mjs", "--train"] },
    { name: "train", cmd: "node", args: ["tools/ci/train-status.mjs"] },
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs"] },
  ];
}

/** A Codex orchestrator's checkpoint steps (D-083, #12917): no list_sessions pages exist on Codex, so no step reads
 *  sessions; the bus step reads the requests to `codex`, and `sweep` / `needs` add the launch and Bryce lists. Pure. */
export function codexSteps() {
  const byName = new Map(cycleSteps().map((s) => [s.name, s]));
  return [
    byName.get("tip"),
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only", "--host", "codex"] },
    byName.get("prboard"),
    byName.get("gates"),
    byName.get("stall"),
    byName.get("sync"),
    byName.get("status"),
    { name: "sweep", cmd: "node", args: ["tools/ci/ready-sweep.mjs"] },
    { name: "needs", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--needs-only"] },
  ];
}

/** Bryce's `/train` (#13328): the tip, the train, its stalls and the status card, nothing else. `dir` holds the
 *  --since snapshot. Pure. */
export function trainSteps(dir = DEFAULT_DIR) {
  const byName = new Map(cycleSteps().map((s) => [s.name, s]));
  return [byName.get("tip"), byName.get("train"), byName.get("stall"),
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs", "--since", path.join(dir, "train-since.json")] }];
}

const REPO_URL = "https://github.com/brycejmurrin/f1-game";
/** The stall verbs /train surfaces, at most three lines. */
const STALL = /\b(TIP-RED|LAND-STALL|TRAIN-IDLE|STALE-GATE)\b/;
/** `### train card`: ≤ 6 lines, the first a URL (the train PR, else the deploy tip's checks): tip, train + CI, ≤ 3
 *  stall lines, then the status card's NEXT line or "unchanged since". `results`: run() results. Pure. */
export function trainCard(results) {
  const text = (n) => String(results.find((r) => r.name === n)?.text || "");
  const lines = (n) => text(n).split("\n").map((l) => l.trim()).filter(Boolean);
  const tip = lines("tip"), train = lines("train"), status = lines("status");
  const num = /^train #(\d+)/.exec(train.find((l) => /^train #\d+/.test(l)) || "")?.[1];
  const url = num ? `${REPO_URL}/pull/${num}` : `${REPO_URL}/commits/${DEPLOY}`;
  // #15021 R25: green is a tip step that RAN and printed nothing; a timeout or failure with empty stdout is unread.
  const tipRes = results.find((r) => r.name === "tip");
  const cut = !tipRes || (tipRes.code !== undefined && failed(tipRes));
  const checks = tip.filter((l, i) => !(i === tip.length - 1 && TIP_HOLD.test(l)));
  // #16207: only a check that ended badly is RED; a tip whose checks are all running or cancelled is a HOLD.
  const waiting = checks.length && checks.every((l) => / (completed cancelled|\S+ null)$/.test(l));
  const tipLine = !cut && tip.length ? `tip ${waiting ? "HOLD" : "RED"}: ${checks.slice(0, 2).join("; ")}${checks.length > 2 ? ` (+${checks.length - 2})` : ""}`
    : cut ? `tip unread${tipRes ? ` (exit ${tipRes.timedOut ? "TIMEOUT" : tipRes.code})` : ""}` : "tip green";
  const head = train.find((l) => /^(train #|no train)/.test(l)) || "train: unread";
  const ci = train.find((l) => /^CI on head:/.test(l));
  const probes = train.find((l) => l.startsWith("probes ["));
  const stalls = lines("stall").filter((l) => STALL.test(l)).slice(0, 3);
  const next = status.find((l) => /^unchanged since /.test(l)) || status.find((l) => /^NEXT /.test(l)) || "status: unread";
  return [url, tipLine, `${head}${ci ? ` · ${ci.replace(/^CI on head: /, "ci ")}` : ""}${probes ? ` · ${probes}` : ""}`, ...stalls, next].slice(0, 6);
}

/** The steps for a host. Pure. */
export const stepsFor = (host, sessions = []) => (host === "codex" ? codexSteps() : cycleSteps(sessions));

/** A FULL / LIGHT cycle's steps (R10 B5; routines.md FULL 0, 2, 4, 6): cycleSteps plus reap (FULL), child-health,
 *  ready-sweep (FULL) and queue-depth. A superset, so `status` always has this job's `gates` board to wait for
 *  (#15579: a second job without gates read the previous cycle's board). `sessions` reach child-health (and reap: its first page), `triggers`
 *  reap and child-health, `blocks` both. Pure. */
export function routineSteps(kind, { sessions = [], triggers = "", blocks = "" } = {}) {
  const s = sessions.flatMap((f) => ["--sessions", f]);
  const b = blocks ? ["--blocks", blocks] : [], t = triggers ? ["--triggers", triggers] : [];
  const own = [
    { name: "reap", cmd: "node", args: ["tools/ci/brief.mjs", "reap", ...t, ...b, ...(sessions[0] ? ["--sessions", sessions[0]] : [])], full: true },
    { name: "health", cmd: "node", args: ["tools/ci/child-health.mjs", ...s, ...b, ...t] },
    { name: "sweep", cmd: "node", args: ["tools/ci/ready-sweep.mjs"], full: true },
    { name: "queue", cmd: "node", args: ["tools/ci/queue-depth.mjs"] },
  ];
  return [...cycleSteps(sessions), ...own.filter((x) => kind === "full" || !x.full).map(({ full, ...x }) => x)];
}

/** child-health's act rows (child-health.mjs header). */
const HEALTH_ACT = /^(DEAD|WAITING|PARK|RELAUNCH|NUDGE|RECONCILE|LAND-RED|UNOWNED-UNWATCHED|UNOWNED-DEAD|SENTINEL-[A-Z]+|SHEPHERD-[A-Z]+|ANCHOR-GONE)\b/;

/** The `### act list` of a --routine run: one numbered act per thing to do, in routines.md order. `results` are
 *  run() results; a step that is absent or failed says so instead of acting on a partial read. Pure. */
export function routineActs(results, kind = "full") {
  const by = (n) => results.find((r) => r.name === n);
  const lines = (n, re) => outText(by(n)).split("\n").map((l) => l.trim()).filter((l) => re.test(l));
  const acts = [];
  const gone = (n) => { const r = by(n); return !r ? "not run" : failed(r) ? `FAILED (exit ${r.timedOut ? "TIMEOUT" : r.code}; read ${r.log})` : ""; };
  if (kind === "full") {
    if (gone("reap")) acts.push(`reap ${gone("reap")}`);
    else {
      for (const l of lines("reap", /^disable trig_/)) acts.push(`update_trigger enabled:false ${l.split(/\s/)[1]} (log it) — ${l}`);
      const armed = lines("reap", /^= routines \d+\/\d+ armed/)[0];
      if (armed && !/^= routines (\d+)\/\1 /.test(armed)) acts.push(`${armed.slice(2)}: re-create the missing routine(s) (routines.md), then record their ids in the block`);
      if (lines("reap", /^candidate trig_/).length) acts.push("reap printed only candidates: save list_triggers {enabled:true} and pass --triggers");
    }
  }
  const tip = tipState(results);
  if (tip === "unread") acts.push(`deploy tip ${gone("tip")}: unknown, not green`);
  else if (tip === "hold") acts.push(`${tipHoldLine(results)}: routines.md step 4 (a red gets one fixer; running or cancelled is not green)`);
  if (gone("health")) acts.push(`child-health ${gone("health")}`);
  else for (const l of lines("health", HEALTH_ACT)) acts.push(l);
  if (kind === "full") {
    if (gone("sweep")) acts.push(`ready-sweep ${gone("sweep")}`);
    else if (lines("sweep", /^= ready-sweep: hold\b/).length) acts.push("launch nothing: ready-sweep reads a queue hold");
    else if (launchGap(results)) acts.push(`launch nothing: admission unknown (${launchGap(results)})`);
    else if (tip === "hold") { const n = lines("sweep", /^LAUNCHABLE #\d+/).length; if (n) acts.push(`${n} issue(s) held by the tip above: orchestrator-brief §Launch precedence row 1 (a red: its fixer and nothing else; a building tip: wait)`); }
    else { const n = lines("sweep", /^LAUNCHABLE #\d+/).length; if (n) acts.push(`${n} launchable issue(s): launch per orchestrator-brief §Launch precedence, each logged with board-log.mjs --launch`); }
  }
  const q = lines("queue", /^= queue (hold|unknown)\b/)[0];
  if (gone("queue")) acts.push(`queue-depth ${gone("queue")}`);
  else if (q) acts.push(`${q.slice(2)} — informational: nothing holds a push on it`);
  acts.push(gone("status") ? `status-board ${gone("status")}` : "publish scratch/orch/status/board.html to the status page URL (orchestrator-brief §Status page)");
  return [`### act list (--routine ${kind})`, ...acts.map((a, i) => `${i + 1}. ${a}`)];
}

/** Merge saved list_sessions pages (`{data:[…]}`, `{sessions:[…]}` or an array), deduped by id (the first copy wins: pages
 *  are newest first). Returns { rows, dup, bad, more }: `bad` the indexes of pages that are no list (an error object,
 *  null), `more` true when every page says `has_more` (no saved page is the last one), #15021 R29. Pure. */
export function mergeSessionPages(pages) {
  const seen = new Map(), bad = [];
  let dup = 0;
  pages.forEach((p, i) => {
    const rows = Array.isArray(p) ? p : Array.isArray(p?.data) ? p.data : Array.isArray(p?.sessions) ? p.sessions : null;
    if (!rows) { bad.push(i); return; }
    for (const r of rows) { if (!r?.id) continue; if (seen.has(r.id)) dup++; else seen.set(r.id, r); }
  });
  const more = pages.length > 0 && pages.every((p) => p && !Array.isArray(p) && p.has_more === true);
  return { rows: [...seen.values()], dup, bad, more };
}

/** The counts line for merged sessions: total, each status_bucket, and the fleet roles. Pure. */
export function sessionCounts(rows, { dup = 0, pages = 1, more = false } = {}) {
  const tally = (f) => { const m = new Map(); for (const r of rows) { const k = f(r); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", "); };
  const buckets = tally((r) => r.status_bucket || r.status || "unknown"), roles = tally((r) => fleetRole(r));
  return `= sessions ${rows.length} from ${pages} page(s), ${dup} duplicate(s) dropped: ${buckets || "none"}${roles ? `; fleet ${roles}` : ""}${more ? "; has_more: older page(s) NOT saved (a session past them reads as gone)" : ""}`;
}

/** Why this checkpoint's `status` step admits no Codex launch (an unread ledger, `admit ?`, `admit 0`), else "". Pure. */
function codexAdmitStop(status) {
  if (/^codex admit \?/m.test(status)) return "codex admit ? (admission ledger missing or unread)";
  const n = admitFromBoard(status);
  return n > 0 ? "" : n === 0 ? "admit 0" : "admit ? (status-board printed no number)";
}

/** The `### codex checkpoint` block: what a Codex orchestrator does with this checkpoint's results, GitHub only
 *  (other-hosts.md §Codex as orchestrator). `results` are run() results (name, text). Pure. */
export function codexActions(results) {
  const text = (n) => String(results.find((r) => r.name === n)?.text || "");
  const lines = (n, re) => text(n).split("\n").filter((l) => re.test(l));
  const bus = lines("bus", /^BUS-PENDING /), launch = lines("sweep", /^RESERVED #\d+ lane:codex\b/).map((l) => l.split(" ")[1]), needs = lines("needs", /^NEEDS /);
  const hold = lines("sweep", /^= ready-sweep: hold\b/).length > 0;
  const prs = new Set(["prboard", "stall", "sync"].flatMap((n) => actLines(n, text(n), 1e9)).filter((l) => !l.startsWith("= ")));
  const gated = lines("gates", /^GATE #\d+ .*\|/);
  const out = ["### codex checkpoint (D-083: GitHub is the bus; no create_session, send_message or send_later)"];
  out.push(bus.length ? `1. ACK ${bus.length} bus request(s) on #8679: one \`\`\`bus block each (FROM: codex:<this thread>, KIND: ACK, an \`ACK-ID: <id>\` line), after acting on it`
    : "1. bus #8679: no request to codex awaits an ACK");
  out.push(prs.size || gated.length ? `2. ${prs.size + gated.length} PR line(s) above: a red on a live owner's head is the owner's; steer on GitHub (an \`orchestrator:\` PR comment or the Hand-off \`next:\`), adopt only by steward lease.md`
    : "2. PRs: nothing to act on");
  const tip = tipState(results), gap = launchGap(results, codexSteps().map((s) => s.name));
  const stop = codexAdmitStop(text("status")), admit = admitFromBoard(text("status"));
  out.push(gap ? `3. launch nothing: admission unknown (${gap})`
    : tip === "hold" ? `3. launch nothing: ${tipHoldLine(results)}`
    : hold ? "3. launch nothing: ready-sweep reads a queue hold"
    : stop ? `3. launch nothing: ${stop}`
    : launch.length ? `3. ${launch.length} \`lane:codex\` issue(s) (${launch.join(", ")}), admit ${admit}: launch up to ${Math.min(admit, launch.length)}, attended or not (D-#16371), each through \`${CODEX_LAUNCH} reserve\`, then park, bind and deliver once. Verify before edits and pushes. Never retry an unclear result`
      : "3. launch: no `lane:codex` issue ready");
  out.push(needs.length ? `4. ${needs.length} Needs item(s): ONE list in Bryce's chat while he is chatting here (links + the exact \`decision:\` line), else \`needs-decision\` + one comment`
    : "4. Needs: none listed");
  out.push("5. next checkpoint: Bryce types `tick` (no timer on Codex)");
  return out;
}

/** Lines a routine acts on (the verbs routines.md names), plus `= ` tallies. Pure. */
const ACT = /\b(RED|LAND-STALL|TRAIN-IDLE|LAND-QUEUE|STALE-GATE|CONFIG-VOID|NEEDS-ORCH|OWNER-GONE|OWNER-UNKNOWN|UNOWNED-DEAD|UNCOVERED|RETRIGGER|REFUSED|ARM-RACE|FOREIGN-LAPSED|tip-crossed|conflict|carry (routine|protected)|re-read|admit \d+|failure|in_progress|pending|BUS-PENDING|LAUNCHABLE|NEEDS)\b|\badmit \?/;
export function actLines(name, text, max = 20, err = "") {
  if (name === "gates") return gateLines(text, { max });
  if (name === "train") return String(text).split("\n").filter((l) => /^(train #|why:|cars \(|probes \[|CI on head:|gate:|no train|= train)/.test(l));
  if (err) text = `${text}\n${err}`;
  const lines = String(text).split("\n").filter((l) => l.trim());
  // The tip step prints only non-green checks: every line counts.
  const keep = name === "tip" ? lines : lines.filter((l) => l.startsWith("= ") || ACT.test(l));
  if (keep.length <= max) return keep;
  // #15021 R28: the `= ` tallies end a step's output (pr-board's `= coverage` is its last line): the cap never cuts them.
  const head = keep.slice(0, max), tallies = keep.slice(max).filter((l) => l.startsWith("= "));
  return [...head, `… ${keep.length - max - tallies.length} more in the log`, ...tallies];
}

/** The `gates` step: `pr-board --json` → one `GATE #n <state age @tip> [flags]` line per `land` PR (its newest `gate`
 *  status and merge flags: STALE, REFUSED, ARM-RACE, CLEAN-UNARMED), then `= gates <k> land PR(s) (<j> flagged)`.
 *  The pr-board row carries the same mergeStatus/mergeFlags its --brief `merge=` column prints. Unparsable output → one `= gates unreadable: …` line, which `failed` counts as a failure. Pure. */
export function gateLines(text, { max = 20, now = Date.now() } = {}) {
  let rows;
  // stdout only (R10 B8): run() keeps stderr in its own log, so the text is the JSON document and nothing else.
  try { rows = JSON.parse(String(text)).rows; } catch (e) { return [`= gates unreadable: ${String(e?.message || e).slice(0, 80)}`]; }
  if (!Array.isArray(rows)) return ["= gates unreadable: no rows[]"];
  const land = rows.filter((r) => r?.land);
  const lines = land.map((r) => {
    const flags = [r.readError && `read error: ${r.readError}`, ...(r.mergeFlags || []), r.hold && "HOLD", r.armed && "armed"].filter(Boolean);
    return `GATE #${r.number} ${mergeLabel(r.merge, now)}${r.merge?.rows?.length ? ` rows=${r.merge.rows.join(",")}` : ""}${flags.length ? ` | ${flags.join("; ")}` : ""}`;
  });
  const flagged = land.filter((r) => r.readError || (r.mergeFlags || []).length).length;
  const kept = lines.length > max ? [...lines.slice(0, max), `… ${lines.length - max} more in the log`] : lines;
  return [...kept, `= gates ${land.length} land PR(s) (${flagged} flagged)`];
}

/** A result's stdout and stderr, for the act-line and verdict reads (gates reads `text`, stdout, alone). Pure. */
const outText = (r) => (r ? `${r.text || ""}${r.err ? `\n${r.err}` : ""}` : "");

/** One step's summary block; a failed step adds its stderr tail. Pure. */
export function summarize(r) {
  const { name, code, secs, timedOut, text, err = "", log, errLog } = r;
  const head = `### ${name} exit=${timedOut ? "TIMEOUT" : code} ${secs}s → ${log}`;
  const body = actLines(name, text, 20, err);
  const tail = failed(r) && err.trim() ? [`stderr (${errLog || "err log"}):`, ...err.trim().split("\n").slice(-3).map((l) => `  ${l}`)] : [];
  // #15021 R25: `(tip green)` only for a tip step that ran; a timeout with both streams empty is unread.
  const tipNote = failed(r) ? `(tip unread: ${timedOut ? "timed out" : `exit ${code}`} with no output)` : "(tip green)";
  return [head, ...(body.length ? body : name === "tip" ? [tipNote] : []), ...tail].join("\n");
}

/** Did a step fail? Exit 1 is "lines to act on" only when the step printed its `= ` verdict line; for the
 *  tip read that line is `= tip HOLD …`, printed last and only after a complete read (#16207). Pure. */
export function failed({ name, code, timedOut, text, err = "" }) {
  if (timedOut || code > 1) return true;
  if (name === "gates") return code !== 0 || /^= gates unreadable/.test(gateLines(text).at(-1));
  if (code !== 1) return false;
  if (name === "tip") return !TIP_HOLD.test(String(text).trimEnd().split("\n").at(-1));
  return !/^= /m.test(`${text}\n${err}`);
}

/** Run one step, its stdout to `<dir>/<name>.log` and its stderr to `<dir>/<name>.err.log` (R10 B8); resolves
 *  exactly once (a failed spawn fires both `error` and `close`) with { text: stdout, err: stderr }. */
export function run(step, dir, timeoutS, { graceS = KILL_GRACE_S } = {}) {
  return new Promise((resolve) => {
    const log = path.join(dir, `${step.name}.log`), errLog = path.join(dir, `${step.name}.err.log`);
    const out = fs.openSync(log, "w"), errFd = fs.openSync(errLog, "w");
    const t0 = Date.now();
    const child = spawn(step.cmd, step.args, { cwd: ROOT, stdio: ["ignore", out, errFd] });
    let timedOut = false, settled = false, killer = null;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killer = setTimeout(() => child.kill("SIGKILL"), graceS * 1000);
    }, timeoutS * 1000);
    const done = (code, note) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(killer);
      if (note) fs.writeSync(errFd, note);
      fs.closeSync(out); fs.closeSync(errFd);
      resolve({ name: step.name, code, timedOut, secs: Math.round((Date.now() - t0) / 1000), log, errLog,
        text: fs.readFileSync(log, "utf8"), err: fs.readFileSync(errLog, "utf8") });
    };
    child.on("error", (e) => done(127, `orch-cycle: ${e.message}\n`));
    child.on("close", (code) => done(code ?? 1));
  });
}

/** The file status-board reads its landing and draft counts from (its default --dir). */
export const BOARD_FILE = "scratch/orch/pr-board.json";
/** #15021 R27: save the `gates` step's `pr-board --json` document as status-board's pr-board.json, so each cycle's
 *  admit is this cycle's board. Only a document with rows[] is written (a timeout's cut JSON is not). Returns true when written. */
export function saveBoard(gates, file = path.resolve(ROOT, BOARD_FILE)) {
  if (!gates || gates.timedOut) return false;
  try { if (!Array.isArray(JSON.parse(String(gates.text)).rows)) return false; } catch { return false; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, gates.text);
  return true;
}

/** Run the steps in parallel; when both `gates` and `status` run, status starts after gates has saved its board
 *  (#15021 R27). Results keep the steps' order. `runStep` and `boardFile` are injectable for tests. */
export async function runAll(steps, dir, timeoutS, { runStep = run, boardFile } = {}) {
  const chained = steps.some((s) => s.name === "gates") && steps.some((s) => s.name === "status");
  const jobs = new Map();
  for (const s of steps) if (!(chained && s.name === "status")) jobs.set(s.name, runStep(s, dir, timeoutS));
  if (chained) jobs.set("status", jobs.get("gates").then((g) => { saveBoard(g, boardFile); return runStep(steps.find((s) => s.name === "status"), dir, timeoutS); }));
  return Promise.all(steps.map((s) => jobs.get(s.name)));
}

/** The saved pages one `--sessions` takes at argv[i]: `--sessions=a,b`, or the value after it plus every following
 *  non-flag argument, each split on commas. Returns { pages, next } (next = the last index consumed); a flag with
 *  no value gives pages [""] so the caller's usage check fires. Pure. */
export function sessionPages(argv, i) {
  const a = argv[i];
  const split = (v) => String(v).split(",").map((p) => p.trim());
  if (a.startsWith("--sessions=")) return { pages: split(a.slice(11)), next: i };
  const vals = [];
  let j = i + 1;
  for (; j < argv.length && !argv[j].startsWith("--"); j++) vals.push(...split(argv[j]));
  return { pages: vals.length ? vals : [""], next: j - 1 };
}

/** --save-sessions: merge + dedupe the pages into SESSIONS_DIR/sessions-<ts>.json and print the counts line. */
export function saveSessions(files, { now = new Date(), outDir = path.resolve(ROOT, SESSIONS_DIR), log = console.log } = {}) {
  if (files.some((f) => !f)) { console.error("orch-cycle: bad --save-sessions"); return 2; }
  let pages;
  try { pages = files.map((f) => JSON.parse(fs.readFileSync(f, "utf8"))); } catch (e) { console.error(`orch-cycle: --save-sessions: ${e.message}`); return 2; }
  const { rows, dup, bad, more } = mergeSessionPages(pages);
  // #15021 R29: an error object saved as a page is a failed read, not zero sessions: write nothing.
  if (bad.length) { console.error(`orch-cycle: --save-sessions: ${bad.map((i) => files[i]).join(", ")}: not a list_sessions page (no data[] or sessions[]${pages[bad[0]]?.error ? `; error: ${String(typeof pages[bad[0]].error === "string" ? pages[bad[0]].error : JSON.stringify(pages[bad[0]].error)).slice(0, 120)}` : ""}); nothing saved`); return 3; }
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `sessions-${now.toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(out, `${JSON.stringify({ data: rows, ...(more ? { has_more: true } : {}) }, null, 1)}\n`);
  log(`saved ${path.relative(ROOT, out)} (pass it as --sessions)`);
  log(sessionCounts(rows, { dup, pages: files.length, more }));
  return 0;
}

/** The cycle's last line and exit code: 3 a step failed, 1 the tip is held, 0 neither. Pure. */
export function cycleVerdict(results, secs = 0) {
  const bad = results.filter(failed), held = tipState(results) === "hold";
  return { code: bad.length ? 3 : held ? 1 : 0,
    line: `= orch-cycle ${results.length} step(s) in ${secs}s; ${bad.length ? `failed: ${bad.map((r) => r.name).join(",")}` : "all ran"}${held ? `; ${tipHoldLine(results)}` : ""}` };
}

export async function main(argv) {
  const sessions = [], save = [];
  let only = null, dir = DEFAULT_DIR, timeoutS = DEFAULT_TIMEOUT_S, host = "claude", list = false, routine = "", triggers = "", blocks = "", train = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sessions" || a.startsWith("--sessions=")) { const { pages, next } = sessionPages(argv, i); sessions.push(...pages); i = next; }
    else if (a === "--only") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --only requires a comma-separated step list\n" + USAGE); return 2; }
      only = new Set(String(v).split(",").map((s) => s.trim()).filter(Boolean));
    }
    else if (a === "--dir") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --dir requires a value\n" + USAGE); return 2; }
      dir = v;
    }
    else if (a === "--timeout") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --timeout requires a value\n" + USAGE); return 2; }
      timeoutS = Number(v);
    }
    else if (a === "--host" || a.startsWith("--host=")) { host = a.includes("=") ? a.slice(7) : argv[++i]; if (!HOSTS.includes(host)) { console.error(USAGE); return 2; } }
    else if (a === "--routine" || a.startsWith("--routine=")) { routine = a.includes("=") ? a.slice(10) : argv[++i]; if (!ROUTINES.includes(routine)) { console.error(USAGE); return 2; } }
    else if (a === "--triggers") triggers = argv[++i] || "";
    else if (a === "--blocks") blocks = argv[++i] || "";
    else if (a === "--save-sessions") { const { pages, next } = sessionPages(argv, i); save.push(...pages); i = next; }
    else if (a === "--list") list = true;
    else if (a === "--train") train = true;
    else if (a === "--help" || a === "-h") { console.log(USAGE); return 0; }
    else { console.error(USAGE); return 2; }
  }
  if (save.length) return saveSessions(save);
  const all = (ss) => (routine ? routineSteps(routine, { sessions: ss, triggers, blocks }) : stepsFor(host, ss));
  if (list) { console.log(all(sessions).map((s) => `${s.name}: ${s.cmd} ${s.args.join(" ")}`).join("\n")); return 0; }
  if (!(timeoutS > 0) || sessions.some((f) => !f)) { console.error("orch-cycle: bad --timeout or --sessions"); return 2; }
  if (host === "codex" && sessions.length) { console.error("orch-cycle: --host codex reads no list_sessions pages (a Codex thread has none)"); return 2; }
  if (routine && host === "codex") { console.error("orch-cycle: --routine is a Claude orchestrator's (a Codex thread has no routines, D-083)"); return 2; }
  if (routine && !sessions.length) { console.error("orch-cycle: --routine needs --sessions <each saved list_sessions {mine:true} page> (child-health reads them)"); return 2; }
  if (routine === "full" && !triggers) { console.error("orch-cycle: --routine full needs --triggers <saved list_triggers {enabled:true} page> (without it reap prints no act)"); return 2; }
  if (train && (host !== "claude" || sessions.length || only || routine)) { console.error("orch-cycle: --train takes no --host codex, --routine, --sessions or --only"); return 2; }
  const allSteps = train ? trainSteps(dir) : all(sessions);
  if (only) {
    const valid = new Set(allSteps.map((s) => s.name));
    const unknown = [...only].filter((n) => !valid.has(n));
    if (unknown.length) { console.error(`orch-cycle: unknown step name(s) in --only: ${unknown.join(",")}\n${USAGE}`); return 2; }
  }
  const steps = allSteps.filter((s) => !only || only.has(s.name));
  if (routine && steps.some((s) => s.name === "status") && !steps.some((s) => s.name === "gates")) { console.error("orch-cycle: --routine runs status only with gates in the same job (status reads the board gates saves): add gates to --only"); return 2; }
  if (!steps.length) { console.error(`orch-cycle: no step matches --only (steps: ${allSteps.map((s) => s.name).join(",")})`); return 2; }
  dir = path.resolve(ROOT, dir);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const results = await runAll(steps, dir, timeoutS);
  for (const r of results) console.log(summarize(r));
  if (host === "codex") console.log(codexActions(results).join("\n"));
  if (train) console.log(["### train card", ...trainCard(results)].join("\n"));
  if (routine) console.log(routineActs(results, routine).join("\n"));
  const { code, line } = cycleVerdict(results, Math.round((Date.now() - t0) / 1000));
  console.log(line);
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  process.exitCode = argv[0] === "--tip-read" ? tipReadMain() : await main(argv);
}
