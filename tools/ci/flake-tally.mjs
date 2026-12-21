#!/usr/bin/env node
/**
 * @doc Nightly flake tally — first-try fails and pass-on-retry by spec+title across recent scheduled CI runs.
 * @section runner
 *
 * Read-only. Pulls the last N scheduled `ci.yml` runs on the deploy branch,
 * prefers Playwright HTML-report JSON (embedded `report.json`) from
 * `playwright-artifacts-*`, else parses job logs for live-reporter `= FLAKY` /
 * `x FAIL` lines. Tallies fails vs flaky-passes for deflake / quarantine targets.
 *
 * API: per-run artifact lists, or exact `?name=` lookups — never a repo-wide
 * artifact page scan (those 500 here). Auth: `GITHUB_TOKEN` / `GH_TOKEN` /
 * `gh auth token` via github-token.mjs.
 *
 *   node tools/ci/flake-tally.mjs              # last 14 scheduled runs
 *   node tools/ci/flake-tally.mjs --events all --days 7        # every ci.yml / pages.yml run of the week
 *   node tools/ci/flake-tally.mjs --events all --days 7 --propose   # + quarantine rows (JSON) for the repeat offenders
 *   node tools/ci/flake-tally.mjs --events all --days 7 --issue     # upsert the `Flaky tests (last 7 days)` issue
 *   node tools/ci/flake-tally.mjs --base-red --hours 3 --issue      # open/refresh/close the `base-red` suspects issue
 *   node tools/ci/flake-tally.mjs --base-red --since-last-success --issue   # window = since the last successful base-red run (the workflow's call)
 *
 * DAILY (2026-10-16, the CI/CD review #2333, flaky-test question): the nightly
 * is one run a day; the fleet's PR runs and the Pages train are hundreds, and
 * their junit says which tests pass on retry or fail on one branch and not
 * another. `--events all` reads every FAILED ci.yml and pages.yml run of the last N
 * days — under APEX_FAIL_ON_FLAKY=1 a pass-on-retry reds the run unless the
 * spec is already in the ledger, so a green run holds no news; a cancelled
 * run tested nothing to the end — and only the logs of its failed browser
 * jobs (one jobs call + one log per red browser job, not an artifact per
 * leg: a day is ~1,300 runs and the token has ~1,000 requests an hour), and
 * `proposeRows()` names the repeat offenders — a test that passed on retry in
 * ≥ 2 runs, or failed on ≥ 3 distinct branches and passed on retry at least
 * once. One that failed on ≥ 3 branches with no pass on retry is a bug, not a
 * flake: `bugRows()` lists it apart, never as a quarantine row (#14325).
 * GREEN runs hide only a QUARANTINED test's retries; `collectQuarantinedRetries()`
 * counts those while the ledger has rows. `.github/workflows/flake-tally.yml` runs it daily and keeps
 * one open issue; the quarantine file itself stays a human/agent commit, so
 * the ledger keeps an owner and an evidence URL (AGENTS.md §Coordination).
 *   node tools/ci/flake-tally.mjs --runs 7
 *   node tools/ci/flake-tally.mjs --runs 3 --json
 *   node tools/ci/flake-tally.mjs --help
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { githubToken, NO_TOKEN_HINT } from "./github-token.mjs";
import { normaliseSpec, isSpecFile, testcases } from "../lib/junit.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";   // #2188: Node fetch ignores HTTPS_PROXY
import { API_ROOT, REPO, githubHeaders, retryingFetch } from "./lib/github-fetch.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

export { REPO, DEPLOY_BRANCH };
export const WORKFLOW_FILE = "ci.yml";
const DEFAULT_RUNS = 14;
const DEFAULT_DAYS = 2;
/** --events all reads at most this many runs (newest first): ~1,000 GITHUB_TOKEN requests/hour is the budget. */
const MAX_ALL_RUNS = 400;
/** Runs listed per page for --events all; at most MAX_ALL_PAGES pages (1,500 runs). */
const MAX_ALL_PAGES = 15;
/** proposeRows: a test that passed only on retry in this many runs is a flake. */
export const PROPOSE_FLAKY_RUNS = 2;
/** proposeRows / bugRows: a test that failed on this many distinct branches follows the test, not the change. */
export const PROPOSE_FAIL_BRANCHES = 3;
export const ISSUE_TITLE = "Flaky tests (daily tally)";
const ISSUE_LABEL = "flaky";
export const ISSUE_MARKER = "<!-- flake-tally: rewritten daily by .github/workflows/flake-tally.yml -->";
export const ARTIFACT_PREFIX = "playwright-artifacts-";
/** --base-red (2026-10-16 CI jobs review): a spec red on UNRELATED diffs within a short window is the base's, not a branch's. */
const BASE_RED_HOURS = 3;
/** #14325: most API requests one daily run spends on green runs (quarantined retries); a retried request counts once. */
export const GREEN_CALL_CAP = 200;
/** The sweep workflow: its green runs can hold a quarantined retry (playwright.config.js gives CI one retry). */
const SWEEP_WORKFLOW_FILE = "tip-sweep.yml";
/** This workflow's file: --since-last-success reads its own run history. */
export const TALLY_WORKFLOW_FILE = "flake-tally.yml";
/** --since-last-success: the window when no earlier successful base-red run is found (or the lookup fails). */
export const BASE_RED_FALLBACK_HOURS = 24;
/** --since-last-success: the widest window read, whatever the gap since the last success (API budget). */
export const BASE_RED_MAX_HOURS = 24;
/** --since-last-success: the window reaches this far before the last success's start, for runs that ended after it read. */
export const BASE_RED_OVERLAP_HOURS = 1;
/** #9848 m1: the workflow step that runs only when the base-red scan read its whole window (the checkpoint receipt). */
export const BASE_RED_RECEIPT_STEP = "Base-red scan complete (checkpoint receipt)";
/** --since-last-success: at most this many successful base-red runs are checked for the receipt (API budget). */
export const BASE_RED_RECEIPT_CANDIDATES = 5;
/** A first-try failure on this many distinct branches in the window (the deploy branch counts as one). */
const BASE_RED_BRANCHES = 3;
export const BASE_RED_TITLE = "Base red suspects (auto)";
const BASE_RED_LABEL = "base-red";
export const BASE_RED_MARKER = "<!-- flake-tally base-red: rewritten every 2 h by .github/workflows/flake-tally.yml -->";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const API = API_ROOT;

/** @typedef {{ spec: string, title: string, kind: "fail"|"flaky", runId: number|string, branch?: string, retried?: boolean }} FlakeEvent */
/** `retried` (a `fail` only): true = a retry ran and failed too, false = no retry was tried; absent = the source does not say. */
/** `branches`: every branch the test failed first-try or passed only on retry on (display); `failBranches`: only the
 *  branches where it stayed red (#9848 m2: the first-try failure thresholds count these, never a retry-pass). */
/** @typedef {{ test: string, spec: string, fails: number, flakyPasses: number, runsSeen: number, lastSeenRunId: number|string, branches: string[], failBranches: string[], noRetryFails: number }} TallyRow */

// ── pure parsers (unit-tested) ─────────────────────────────────────────────

/** `specs/smoke.spec.js` → `tests/specs/smoke.spec.js` (tools/lib/junit.mjs owns it). */
export { normaliseSpec };

/** Join Playwright report path + title the way live-reporter's key() does. */
export function reportTitle(pathParts, title) {
  const parts = [...(pathParts || []), title].filter(Boolean).map(String);
  return parts.join(" › ");
}

/**
 * Events from a Playwright HTML `report.json` (files[].tests[].outcome).
 * `flaky` → pass-on-retry; `unexpected` → first-try failure that stayed red.
 */
export function parseReportJson(report, runId) {
  /** @type {FlakeEvent[]} */
  const out = [];
  if (!report || typeof report !== "object") return out;
  const files = report.files || [];
  for (const file of files) {
    const spec = normaliseSpec(file.fileName || file.file || "");
    if (!/\.spec\.js$/.test(spec)) continue;
    for (const t of file.tests || []) {
      const title = reportTitle(t.path, t.title);
      if (!title) continue;
      const outcome = t.outcome || t.status;
      if (outcome === "flaky") out.push({ spec, title, kind: "flaky", runId });
      else if (outcome === "unexpected") {
        out.push({ spec, title, kind: "fail", runId, ...(Array.isArray(t.results) ? { retried: t.results.length > 1 } : {}) });
      }
    }
  }
  return out;
}

/**
 * Pull the embedded zip (`data:application/zip;base64,…`) out of an HTML
 * report's index.html and return parsed `report.json`, or null.
 */
export function extractReportJsonFromHtml(html) {
  const m = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/.exec(String(html || ""));
  if (!m) return null;
  try {
    const buf = Buffer.from(m[1], "base64");
    // Prefer Node's zlib only for gzip; the payload is a zip. Use `unzip -p`
    // via a temp file when available — callers in tests pass report.json
    // directly. Here we decode with a minimal zip central-directory walk so
    // unit tests need no unzip binary for the HTML path.
    const json = readZipEntry(buf, "report.json");
    if (!json) return null;
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Minimal zip reader for a single stored/deflated entry (no external unzip). */
export function readZipEntry(buf, entryName) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  // End of central directory
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = b.readUInt16LE(eocd + 10);
  let cd = b.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (b[cd] !== 0x50 || b[cd + 1] !== 0x4b || b[cd + 2] !== 0x01 || b[cd + 3] !== 0x02) return null;
    const method = b.readUInt16LE(cd + 10);
    const comp = b.readUInt32LE(cd + 20);
    const nameLen = b.readUInt16LE(cd + 28);
    const extraLen = b.readUInt16LE(cd + 30);
    const commentLen = b.readUInt16LE(cd + 32);
    const localOff = b.readUInt32LE(cd + 42);
    const name = b.slice(cd + 46, cd + 46 + nameLen).toString("utf8");
    cd += 46 + nameLen + extraLen + commentLen;
    if (name !== entryName) continue;
    const locNameLen = b.readUInt16LE(localOff + 26);
    const locExtra = b.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + locNameLen + locExtra;
    const data = b.slice(dataStart, dataStart + comp);
    if (method === 0) return data.toString("utf8");
    if (method === 8) return inflateRawSync(data).toString("utf8");
    return null;
  }
  return null;
}

/**
 * live-reporter log lines → events.
 *   = FLAKY: … then "BLOCKING|quarantined|unlisted  spec › title"
 *   x FAIL   N/M spec › title (1.2s)
 * Only that terminal duration is dropped: a title may hold parentheses of its
 * own ("… (large)" / "… (larger)"), and cutting at the first one merged them (#14112).
 * A failed attempt with a retry queued prints `! retry` first, so an `x FAIL` with none before it had no retry.
 */
export function parseLiveLogFlakes(text, runId) {
  /** @type {FlakeEvent[]} */
  const out = [];
  const lines = String(text || "").split("\n");
  let inFlaky = false;
  const queued = new Set();   // "spec › title" of every `! retry` line so far
  for (const raw of lines) {
    const line = raw.replace(/^\S+Z\s/, ""); // Actions timestamp prefix
    if (/=\s*FLAKY:/i.test(line)) {
      inFlaky = true;
      continue;
    }
    if (inFlaky) {
      const m = /^\s*(?:BLOCKING|quarantined|unlisted)\s+(\S.*?)\s+›\s+(.+?)\s*$/i.exec(line);
      if (m) {
        out.push({ spec: normaliseSpec(m[1]), title: m[2].trim(), kind: "flaky", runId });
        continue;
      }
      // Leave the block on the next = summary / run line.
      if (/^\s*\[?\d|^\[?\d{2}:|=\s*\w/.test(line) && !/^\s*(?:BLOCKING|quarantined|unlisted)/i.test(line)) {
        inFlaky = false;
      }
    }
    const again = /!\s+retry\s+\d+\/\d+\s+(\S.*?\s+›\s+.+)\s+\(\d+(?:\.\d+)?s\)\s*$/.exec(line);
    if (again) queued.add(again[1]);
    const fail = /x\s+FAIL\s+\d+\/\d+\s+(\S.*?)\s+›\s+(.+)\s+\(\d+(?:\.\d+)?s\)\s*$/.exec(line);
    if (fail) {
      const spec = normaliseSpec(fail[1]);
      // The reporter's name() is the last two titlePath() parts, so a test with no
      // describe repeats its file; its FLAKY row does not. Drop it so both join.
      const [first, ...rest] = fail[2].trim().split(" › ");
      const repeated = rest.length > 0 && isSpecFile(first) && normaliseSpec(first) === spec;
      out.push({ spec, title: repeated ? rest.join(" › ") : fail[2].trim(), kind: "fail", runId,
        retried: queued.has(`${fail[1]} › ${fail[2]}`) });
    }
  }
  return out;
}

/** The `quarantined  spec › title` rows of a log's `= FLAKY` blocks: retries the ledger excused. */
export function parseQuarantinedRetries(text) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    const m = /^\s+quarantined\s+(\S.*?)\s+›\s+(.+?)\s*$/.exec(raw.replace(/^\S+Z\s/, ""));
    if (m) out.push({ spec: normaliseSpec(m[1]), title: m[2] });
  }
  return out;
}

/**
 * NODE JOBS (audit4 D1 / audit3 #35, 2026-10-26): the tally read browser legs
 * only, so a unit-test flake (census-verdict ENOTEMPTY, safety-bans-hook at
 * load, agent-output.test x2 in 7 d) never reached the table. tooling-fast and
 * run-node-group print one `[<tag>] FAIL  n/m <file> …` line per red file and
 * echo its TAP as `[<tag>]   | not ok k - <title>`; each such pair is a
 * first-try `fail` on that unit file. Node tests have no retry, so a node
 * "flake" shows up the way base-red does: the same title failing on several
 * branches (bugRows).
 */
export function parseNodeLogFails(text, runId) {
  /** @type {FlakeEvent[]} */
  const out = [];
  let file = null;
  for (const raw of String(text || "").split("\n")) {
    const line = raw.replace(/^\S+Z\s/, "");
    const head = /^\[[\w:-]+\]\s+FAIL\s+\d+\/\d+\s+(tests\/\S+\.test\.[cm]?js)\b/.exec(line);
    if (head) { file = head[1]; continue; }
    const sub = /^\[[\w:-]+\]\s+\|\s+not ok \d+ - (.+?)\s*$/.exec(line);
    if (sub && file) { out.push({ spec: file, title: sub[1], kind: "fail", runId, retried: false }); continue; }
    if (/^\[[\w:-]+\]\s+(PASS|FAIL|ok)\b/.test(line)) file = null;
  }
  return out;
}

/** Job names whose logs carry node-test output (parseNodeLogFails). */
export const NODE_JOB = /structural guards|pure-node|unit suites|tooling|sweeps|census|lints/i;
/** Job names whose logs carry live-reporter (Playwright) output. */
export const BROWSER_JOB = /smoke|selected|driving|renderer|playwright|browser|gfx|xr|staged/i;

/**
 * Junit with one <testcase> per attempt: first failed + last passed → flaky;
 * last still failed → fail. (Playwright often omits attempts; report/log preferred.)
 */
export function parseJunitAttempts(xml, runId) {
  /** @type {FlakeEvent[]} */
  const out = [];
  /** @type {Map<string, boolean[]>} */
  const by = new Map();
  for (const tc of testcases(xml)) {
    if (tc.skipped || !tc.name || !tc.classname || !isSpecFile(tc.spec)) continue;
    const key = JSON.stringify([tc.spec, tc.name]);
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(tc.failed);
  }
  for (const [key, attempts] of by) {
    if (attempts.length < 2) {
      if (attempts.length === 1 && attempts[0]) {
        const [spec, title] = JSON.parse(key);
        out.push({ spec, title, kind: "fail", runId });
      }
      continue;
    }
    const [spec, title] = JSON.parse(key);
    const firstFailed = attempts[0];
    const lastFailed = attempts[attempts.length - 1];
    if (firstFailed && !lastFailed) out.push({ spec, title, kind: "flaky", runId });
    else if (lastFailed) out.push({ spec, title, kind: "fail", runId });
  }
  return out;
}

/** Aggregate events → sorted tally rows. */
export function tallyEvents(events) {
  /** @type {Map<string, { spec: string, title: string, fails: number, flakyPasses: number, runs: Set<string>, last: number|string }>} */
  const map = new Map();
  for (const e of events || []) {
    if (!e?.spec || !e?.title) continue;
    const key = JSON.stringify([e.spec, e.title]);
    let row = map.get(key);
    if (!row) {
      row = { spec: e.spec, title: e.title, fails: 0, flakyPasses: 0, runs: new Set(), branches: new Set(), failBranches: new Set(), noRetryFails: 0, last: e.runId };
      map.set(key, row);
    }
    if (e.kind === "flaky") row.flakyPasses++;
    else if (e.kind === "fail") { row.fails++; if (e.retried === false) row.noRetryFails++; }
    else continue;
    row.runs.add(String(e.runId));
    if (e.branch) row.branches.add(String(e.branch));
    if (e.branch && e.kind === "fail") row.failBranches.add(String(e.branch));
    // Prefer the numerically newer run id when both are numbers.
    const a = Number(row.last);
    const b = Number(e.runId);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (b >= a) row.last = e.runId;
    } else {
      row.last = e.runId;
    }
  }
  /** @type {TallyRow[]} */
  const rows = [...map.values()].map((r) => ({
    test: r.title,
    spec: r.spec,
    fails: r.fails,
    flakyPasses: r.flakyPasses,
    runsSeen: r.runs.size,
    lastSeenRunId: r.last,
    branches: [...r.branches].sort(),
    failBranches: [...r.failBranches].sort(),
    noRetryFails: r.noRetryFails,
  }));
  rows.sort((a, b) =>
    (b.fails + b.flakyPasses) - (a.fails + a.flakyPasses)
    || b.flakyPasses - a.flakyPasses
    || b.fails - a.fails
    || a.spec.localeCompare(b.spec)
    || a.test.localeCompare(b.test));
  return rows;
}

/**
 * The repeat offenders: rows worth a quarantine proposal. A pass-on-retry in
 * PROPOSE_FLAKY_RUNS runs is a flake by definition; a first-try failure on
 * PROPOSE_FAIL_BRANCHES distinct branches follows the test, not any one
 * change, and is a flake only when a retry also passed in the window (#14325:
 * phone-shipped-defaults failed the same way on 5 trains, a real layout bug).
 * A row that only fails on one branch is that branch's regression and is NOT
 * proposed.
 * @param {TallyRow[]} rows
 */
export function proposeRows(rows, { flakyRuns = PROPOSE_FLAKY_RUNS, failBranches = PROPOSE_FAIL_BRANCHES } = {}) {
  return (rows || []).filter((r) => r.flakyPasses >= flakyRuns || (r.flakyPasses > 0 && (r.failBranches || []).length >= failBranches))
    .map((r) => ({ ...r, reason: r.flakyPasses >= flakyRuns
      ? `passed only on retry in ${r.flakyPasses} run(s)`
      : `failed first-try on ${failedOn(r)} and passed on retry in ${r.flakyPasses} run(s)` }));
}

const failedOn = (r) => `${r.failBranches.length} branches (${r.failBranches.slice(0, 4).join(", ")})`;

/**
 * "Fails every time, treat as a bug" (#14325): red on PROPOSE_FAIL_BRANCHES or
 * more branches with no pass on retry in the window. Never a quarantine row.
 * Most legs run --retries=0, so the reason says when no retry was tried.
 * @param {TallyRow[]} rows
 */
export function bugRows(rows, { failBranches = PROPOSE_FAIL_BRANCHES } = {}) {
  return (rows || []).filter((r) => !r.flakyPasses && (r.failBranches || []).length >= failBranches)
    .map((r) => ({ ...r, reason: `failed on ${failedOn(r)}, no pass on retry`
      + (!r.noRetryFails ? "" : r.noRetryFails >= r.fails ? "; no retry was tried" : `; no retry was tried in ${r.noRetryFails} of ${r.fails} failures`) }));
}

/** Markdown for the bug list (issue body and stdout share it). */
function formatBugSection(bugs) {
  return [`## Fails every time, treat as a bug (${bugs.length})`, "",
    ...(bugs.length ? bugs.map((b) => `- \`${b.spec}\` › ${b.test} — ${b.reason}`)
      : [`None: no test failed on ≥ ${PROPOSE_FAIL_BRANCHES} branches without a pass on retry.`])];
}

/** Markdown for the green-run read, or [] when it was not made (no quarantine rows). */
function formatGreenSection(green) {
  if (!green || !green.rows.length) return [];
  return ["## Quarantined retries on green runs", "",
    `Green \`tip-sweep.yml\` runs and green train / deploy-branch \`ci.yml\` runs: ${green.runsRead} run(s), ${green.legs} leg log(s), ${green.calls} API call(s). Green PR-branch runs are not read.`, "",
    ...green.rows.map((r) => `- \`${r.spec}\` › ${r.title} — ${r.retries} pass(es) on retry in ${r.legs} green leg(s) read`),
    ...(green.capped ? ["", `**Partial read:** the ${green.cap}-call cap was reached, so each count is a minimum.`] : []),
    ...(green.notes.length ? ["", `**Partial read:** ${green.notes.length} read(s) failed, so each count is a minimum: ${green.notes.slice(0, 5).join("; ")}.`] : [])];
}

/**
 * Base-red suspects: a spec that failed first-try on BASE_RED_BRANCHES distinct
 * branches, or on two branches one of which is the deploy branch (a train),
 * inside the window. Unrelated diffs failing the same test is the signature of
 * a red on the base (menu-keyboard data-esc-close, 2026-10-16: 7 PR runs and 3
 * trains, about 1,000 job-min, triaged ten times). Retries that passed are the
 * daily tally's business, not this one's. Advisory: a label and an issue.
 * @param {TallyRow[]} rows
 */
export function baseRedRows(rows, { deployBranch = DEPLOY_BRANCH, branches = BASE_RED_BRANCHES } = {}) {
  return (rows || []).filter((r) => {
    const b = r.failBranches || [];
    return r.fails > 0 && (b.length >= branches || (b.length >= 2 && b.includes(deployBranch)));
  }).map((r) => ({ ...r, reason: `failed first-try on ${r.failBranches.length} branches${r.failBranches.includes(deployBranch) ? " including a train" : ""} (${r.failBranches.slice(0, 4).join(", ")})` }));
}

export function formatBaseRedBody(suspects, { runsExamined = 0, hours = BASE_RED_HOURS, now = new Date() } = {}) {
  const lines = [BASE_RED_MARKER, "",
    `Specs that failed first-try on unrelated branches in the last ${hours} h, read ${now.toISOString().slice(0, 16)}Z (${runsExamined} failed ci.yml / pages.yml runs). ` +
    "Two or more branches including a train, or three or more branches, is a red on the base, not on any one diff: look at the deploy branch before fixing a PR.",
    "", "| test | spec | fails | fail branches | last seen run id |", "|---|---|---|---|---|"];
  for (const r of suspects.slice(0, 30)) {
    lines.push(`| ${r.test.replace(/\|/g, "\\|")} | ${r.spec} | ${r.fails} | ${(r.failBranches || []).length} | ${r.lastSeenRunId} |`);
  }
  lines.push("", "Advisory only: this issue and its `base-red` label block nothing. It is rewritten every 2 h and closed when no spec qualifies. Daily detail: the `Flaky tests (daily tally)` issue.");
  return lines.join("\n");
}

/**
 * What to do with the one `base-red` issue. Suspects: refresh the open issue
 * or create one. No suspects: close the open issue only when every examined
 * run was read in full; when any run produced a note (an API error, an
 * unreadable job log) the window is not known to be clean, so the issue is
 * kept open and untouched.
 * @param {{ suspects: number, hasOpen: boolean, incomplete?: boolean }} state
 * @returns {"update"|"create"|"close"|"keep"|"none"}
 */
export function baseRedIssueAction({ suspects, hasOpen, incomplete = false }) {
  if (suspects > 0) return hasOpen ? "update" : "create";
  if (!hasOpen) return "none";
  return incomplete ? "keep" : "close";
}

/**
 * Keep ONE open `base-red` issue: refresh it while suspects exist, create it
 * when the first appears, close it when the window is clean and was read in
 * full (`incomplete` is true when any run's read produced a note).
 */
export async function syncBaseRedIssue(suspects, body, { token, incomplete = false } = {}) {
  const list = await githubApi("GET", `issues?state=open&labels=${encodeURIComponent(BASE_RED_LABEL)}&per_page=50`, { token });
  if (list.error) return { error: list.error };
  const hit = (list.json || []).find((i) => !i.pull_request && String(i.body || "").startsWith(BASE_RED_MARKER));
  const action = baseRedIssueAction({ suspects: suspects.length, hasOpen: !!hit, incomplete });
  if (action === "update") {
    const r = await githubApi("PATCH", `issues/${hit.number}`, { token, body: JSON.stringify({ body, title: BASE_RED_TITLE }) });
    return r.error ? { error: r.error } : { number: hit.number, updated: true };
  }
  if (action === "create") {
    const r = await githubApi("POST", "issues", { token, body: JSON.stringify({ title: BASE_RED_TITLE, body, labels: [BASE_RED_LABEL] }) });
    return r.error ? { error: r.error } : { number: r.json?.number, created: true };
  }
  if (action === "none") return { none: true };
  if (action === "keep") return { number: hit.number, kept: true };
  const r = await githubApi("PATCH", `issues/${hit.number}`, { token, body: JSON.stringify({ state: "closed", state_reason: "completed", body }) });
  return r.error ? { error: r.error } : { number: hit.number, closed: true };
}

/**
 * The newest successful base-red run of this workflow, from a page of its runs
 * (newest first). The workflow's run-name carries the mode ("Flake tally
 * (base-red)"), so a daily run's success does not shorten the base-red window.
 * The current run is excluded by id.
 */
export function pickLastBaseRedRun(runs, { currentRunId = null } = {}) {
  return baseRedCandidates(runs, { currentRunId, max: 1 })[0] || null;
}

/** The newest successful base-red runs (current run excluded), at most `max`: the receipt lookup's candidates. */
export function baseRedCandidates(runs, { currentRunId = null, max = BASE_RED_RECEIPT_CANDIDATES } = {}) {
  return (runs || []).filter((r) => r && r.conclusion === "success"
    && /\(base-red\)/.test(String(r.display_title || r.name || ""))
    && (currentRunId == null || String(r.id) !== String(currentRunId))).slice(0, max);
}

/**
 * #9848 m1: a successful run is a checkpoint only when its receipt step
 * succeeded in that exact attempt. A quota-deferred no-op, an incomplete read
 * (a failed job page or log, a window cap, a malformed page) and every run from
 * before the receipt existed skip the step, so they never move the window.
 */
export function hasBaseRedReceipt(jobs) {
  return (jobs || []).some((j) => (j?.steps || []).some((st) => st?.name === BASE_RED_RECEIPT_STEP && st.conclusion === "success"));
}

/**
 * The base-red window in hours: from BASE_RED_OVERLAP_HOURS before the last
 * successful base-red run's start until now, at least `minHours` and at most
 * `maxHours`. With no earlier success (or an unparseable time) it is
 * `fallbackHours`. A dropped or failed cron slot therefore widens the next
 * read instead of leaving its runs unread.
 */
export function baseRedWindowHours({ lastSuccessAt = null, now = new Date(), minHours = BASE_RED_HOURS,
  maxHours = BASE_RED_MAX_HOURS, fallbackHours = BASE_RED_FALLBACK_HOURS, overlapHours = BASE_RED_OVERLAP_HOURS } = {}) {
  const t = lastSuccessAt ? Date.parse(lastSuccessAt) : NaN;
  if (!Number.isFinite(t)) return { hours: Math.min(maxHours, fallbackHours), source: "fallback" };
  const gap = (now.getTime() - t) / 36e5 + overlapHours;
  return { hours: Math.min(maxHours, Math.max(minHours, Math.ceil(gap * 100) / 100)), source: "last-success" };
}

/**
 * The newest successful base-red run of this workflow whose exact attempt
 * carries the completion receipt -> { run, skipped } (run null when none of the
 * newest BASE_RED_RECEIPT_CANDIDATES has one: the fallback window) or { error }.
 */
export async function lastSuccessfulBaseRedRun({ token, currentRunId = process.env.GITHUB_RUN_ID || null, max = BASE_RED_RECEIPT_CANDIDATES } = {}) {
  const r = await githubApi("GET", `actions/workflows/${TALLY_WORKFLOW_FILE}/runs?status=success&per_page=50`, { token });
  if (r.error) return { error: r.error };
  if (!Array.isArray(r.json?.workflow_runs)) return { error: "workflow runs: malformed response" };
  let skipped = 0;
  for (const run of baseRedCandidates(r.json.workflow_runs, { currentRunId, max })) {
    const jobs = await githubApi("GET", `actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs?per_page=${JOBS_PAGE}`, { token });
    if (jobs.error) return { error: `run ${run.id} attempt ${run.run_attempt || 1} jobs: ${jobs.error}` };
    if (!Array.isArray(jobs.json?.jobs)) return { error: `run ${run.id} attempt ${run.run_attempt || 1} jobs: malformed response` };
    if (hasBaseRedReceipt(jobs.json.jobs)) return { run, skipped };
    skipped++;
  }
  return { run: null, skipped };
}

/**
 * Quarantine rows in the shape tests/data/flaky-quarantine.json carries NOW:
 * the legacy spec-level row (spec, since, owner, why) or the exact-title row
 * (#2280: + title, evidence, expires, review). The shape is read from the
 * file's first entry so this tool never writes a row the ledger's test would
 * refuse; it prints them, a person or agent commits them (AGENTS.md rule 9).
 * @param {ReturnType<typeof proposeRows>} proposals
 */
export function quarantineRows(proposals, { schemaKeys = ["spec", "since", "owner", "why"], today = new Date(), owner = "brycejmurrin", repo = REPO, expireDays = 30 } = {}) {
  const day = (d) => d.toISOString().slice(0, 10);
  const exact = schemaKeys.includes("title");
  // The ledger quarantines Playwright specs only; a unit file's repeat
  // failure is a fix, never a row (its proposal still prints in the table).
  return (proposals || []).filter((r) => /^tests\/specs\//.test(r.spec)).map((r) => {
    const evidence = `https://github.com/${repo}/actions/runs/${r.lastSeenRunId}`;
    const row = { spec: r.spec, since: day(today), owner,
      why: `flake-tally ${day(today)}: ${r.reason}; fails ${r.fails}, flaky-passes ${r.flakyPasses}, runs seen ${r.runsSeen}; last ${evidence}` };
    if (exact) Object.assign(row, { title: r.test, evidence, expires: day(new Date(today.getTime() + expireDays * 864e5)),
      review: `Fix the cause and delete this row once the exact test passes without retry on three CI runs; never extend without fresh evidence.` });
    return row;
  });
}

/** Read the quarantine ledger's row shape (keys of its first entry, or the legacy keys). */
export function quarantineSchemaKeys(file = path.join(ROOT, "tests/data/flaky-quarantine.json")) {
  try {
    const q = JSON.parse(fs.readFileSync(file, "utf8"));
    const first = (q.quarantine || [])[0];
    if (first && typeof first === "object") return Object.keys(first);
  } catch { /* fall through */ }
  return ["spec", "since", "owner", "why", "title", "evidence", "expires", "review"];
}

/** The issue body: marker, the table, the proposals, how to act. */
export function formatIssueBody(rows, { runsExamined = 0, days = DEFAULT_DAYS, proposals = [], bugs = [], quarantine = [], green = null, now = new Date(), unread = 0 } = {}) {
  const lines = [ISSUE_MARKER, "",
    `Every FAILED \`ci.yml\` and \`pages.yml\` run of the last ${days} day(s), read ${now.toISOString().slice(0, 16)}Z: **${runsExamined}** runs (a green run holds no unquarantined flake under APEX_FAIL_ON_FLAKY=1; cancelled runs skipped; at most ${MAX_ALL_RUNS}).`,
    ...(unread ? [`**Partial read:** ${unread} run(s) or run-list page(s) were not read in full (notes in the workflow log), so this table is not an exhaustive scan of the window.`] : []),
    "A row is a test that failed first-try or passed only on retry; `fail branches` says on how many branches it stayed red (a retry-pass is not counted there), so a red that follows the test shows up and a branch's own regression does not.",
    "",
    "| test | spec | fails | flaky-passes | runs seen | fail branches | last seen run id |",
    "|---|---|---|---|---|---|---|"];
  for (const r of rows.slice(0, 60)) {
    lines.push(`| ${r.test.replace(/\|/g, "\\|")} | ${r.spec} | ${r.fails} | ${r.flakyPasses} | ${r.runsSeen} | ${(r.failBranches || []).length} | ${r.lastSeenRunId} |`);
  }
  if (!rows.length) lines.push("| (no failures or retries in the window) | | | | | | |");
  lines.push("", `## Proposed quarantine rows (${proposals.length})`, "");
  if (!proposals.length) lines.push("None: no test passed only on retry in ≥ 2 runs, or failed first-try on ≥ 3 branches and passed on a retry.");
  for (const p of proposals) lines.push(`- \`${p.spec}\` › ${p.test} — ${p.reason}`);
  if (quarantine.length) {
    lines.push("", "Rows in the ledger's current shape (`tests/data/flaky-quarantine.json`; a PR adds them with an owner and the evidence run — never a silent add, AGENTS.md rule 9):", "", "```json", JSON.stringify(quarantine, null, 2), "```");
  }
  lines.push("", ...formatBugSection(bugs));
  const greenLines = formatGreenSection(green);
  if (greenLines.length) lines.push("", ...greenLines);
  lines.push("", `Re-run by hand: \`node tools/ci/flake-tally.mjs --events all --days ${days} --propose\`. A row that fails on ONE branch only is that branch's regression: fix it there.`);
  return lines.join("\n");
}

/**
 * Every FAILED ci.yml / pages.yml run created in the last `days` days, any
 * event, any branch, newest first, at most `maxRuns`. Green runs hold no
 * first-try failure or unquarantined retry (APEX_FAIL_ON_FLAKY=1 reds the run);
 * cancelled runs tested nothing to the end. Paged at 100 with the REST
 * `status=failure` filter (a conclusion value is accepted there).
 */
export async function listAllRuns({ days = DEFAULT_DAYS, token, now = new Date(), maxPages = MAX_ALL_PAGES, maxRuns = MAX_ALL_RUNS } = {}) {
  const since = new Date(now.getTime() - days * 864e5).toISOString().slice(0, 19) + "Z";
  const runs = [];
  // #9848 m1: a cap reached before the last page, or a page that is not a run list, leaves the window
  // unread: `incomplete` says so, and the caller neither closes an incident nor writes a receipt.
  for (let page = 1; page <= maxPages && runs.length < maxRuns; page++) {
    const r = await githubApi("GET", `actions/runs?status=failure&created=${encodeURIComponent(">=" + since)}&per_page=100&page=${page}`, { token });
    if (r.error) return { error: r.error, code: r.code };
    if (!Array.isArray(r.json?.workflow_runs)) return { runs, incomplete: `runs page ${page}: malformed response` };
    const batch = r.json.workflow_runs;
    let over = false;
    for (const x of batch) {
      if (!/\/(ci|pages)\.yml$/.test(String(x.path || ""))) continue;
      if (x.conclusion !== "failure") continue;
      if (runs.length < maxRuns) runs.push(x); else over = true;
    }
    if (over) return { runs, incomplete: `runs: ${maxRuns}-run cap reached` };
    if (batch.length < 100) return { runs };
  }
  return { runs, incomplete: runs.length >= maxRuns ? `runs: ${maxRuns}-run cap reached` : `runs: ${maxPages}-page cap reached` };
}

/** The rows of tests/data/flaky-quarantine.json, one per exact spec + title (expired rows too: their count is read at review). */
export function readQuarantineRows(file = path.join(ROOT, "tests/data/flaky-quarantine.json")) {
  try {
    const seen = new Map();
    for (const r of JSON.parse(fs.readFileSync(file, "utf8")).quarantine || []) {
      if (r?.spec && r?.title) seen.set(JSON.stringify([r.spec, r.title]), { spec: r.spec, title: r.title });
    }
    return [...seen.values()];
  } catch { return []; }
}

const reEscape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Names (without `test:`) of the browser groups in tests/groups.json that hold any of `specs`; `*` is the only glob used there. */
export function groupsHolding(specs, groups) {
  return Object.entries(groups || {}).filter(([, g]) => g?.kind === "browser" && (g.files || []).some((f) => {
    const re = new RegExp(`^${String(f).split("*").map(reEscape).join("[^/]*")}$`);
    return specs.some((s) => re.test(s));
  })).map(([name]) => name.replace(/^test:/, ""));
}

/**
 * Where a quarantined spec's retry can hide in a green ci.yml run: its own `oversize-<spec>` leg (select-specs
 * shards(): the only `selected` leg with a retry), or the smoke job when the smoke group holds the spec.
 * `artifact` matches the junit a green leg uploads, `job` the leg's job name.
 */
export function greenCiLanes(specs, smoke = false) {
  const bases = [...new Set(specs.map((s) => reEscape(path.basename(s, ".spec.js"))))].join("|");
  const lanes = [{ artifact: new RegExp(`^spec-timings-junit-selected-oversize-(?:${bases})(?:-\\d+of\\d+)?(?:-\\d+)?-\\d+$`),
    job: new RegExp(`\\(oversize-(?:${bases})(?:-\\d+of\\d+)?(?:-\\d+)?,`) }];
  if (smoke) lanes.push({ artifact: /^spec-timings-junit-smoke-\d+$/, job: /^(?:ci \/ )?Smoke\b/ });
  return lanes;
}

/**
 * #14325: a quarantined test's passes on retry on GREEN runs. APEX_FAIL_ON_FLAKY=1 reds a run on any other retry, so
 * these are the only ones a green run hides. Playwright's junit does not record a retry that passed, so the source is
 * the `quarantined` line of the leg's log; the artifact list (one call a run) says which runs have such a leg.
 * Read: tip-sweep.yml runs, then ci.yml runs of trains and the deploy branch, newest first. PR-branch runs are not
 * read (0 of 310 held a quarantined leg on 2026-12-21, against 9 of 41 here). At most `cap` requests; none with no rows.
 * -> { rows: [{ spec, title, retries, legs }], runsRead, legs, calls, cap, capped, notes }
 */
export async function collectQuarantinedRetries({ token, days = DEFAULT_DAYS, now = new Date(), cap = GREEN_CALL_CAP,
  quarantine = readQuarantineRows(), groups = null } = {}) {
  const out = { rows: quarantine.map((r) => ({ ...r, retries: 0, legs: 0 })), runsRead: 0, legs: 0, calls: 0, cap, capped: false, notes: [] };
  if (!quarantine.length) return out;
  if (!groups) {
    try { groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups; }
    catch (e) { out.notes.push(`tests/groups.json: ${e.message}`); groups = {}; }
  }
  const specs = [...new Set(quarantine.map((r) => r.spec))];
  const since = encodeURIComponent(">=" + new Date(now.getTime() - days * 864e5).toISOString().slice(0, 19) + "Z");
  /** One budgeted GET; null when the cap is reached or the read failed (noted). `key`: the list the answer must hold. */
  const get = async (what, pathQs, key) => {
    if (out.calls >= cap) { out.capped = true; return null; }
    out.calls++;
    const r = await githubApi("GET", pathQs, { token, raw: !key });
    const why = r.error || (key && !Array.isArray(r.json?.[key]) ? "malformed response" : null);
    if (why) { out.notes.push(`${what}: ${why}`); return null; }
    return key ? r.json[key] : r.text || "";
  };
  /** Every page of a list, until a short page or `done(items)`. */
  const pages = async (what, pathQs, key, per, done = () => false) => {
    const items = [];
    for (let page = 1; ; page++) {
      const got = await get(`${what} page ${page}`, `${pathQs}per_page=${per}&page=${page}`, key);
      if (got) items.push(...got);
      if (!got || got.length < per || done(items)) return items;
    }
  };
  const readLegs = async (run, jobs, specsOf) => {
    for (const job of jobs) {
      const text = await get(`log ${job.id}`, `actions/jobs/${job.id}/logs`, null);
      if (text === null) continue;
      out.legs++;
      const hits = new Set(parseQuarantinedRetries(text).map((h) => JSON.stringify([h.spec, h.title])));
      for (const row of out.rows) {
        if (!specsOf(job).includes(row.spec)) continue;
        row.legs++;
        if (hits.has(JSON.stringify([row.spec, row.title]))) row.retries++;
      }
    }
  };

  const swept = groupsHolding(specs, groups);
  if (swept.length) {
    const sweepJob = new RegExp(`^sweep (${swept.map(reEscape).join("|")})(?: \\d+/\\d+)?$`);
    const inGroup = new Map(swept.map((g) => [g, specs.filter((s) => groupsHolding([s], { [`test:${g}`]: groups[`test:${g}`] }).length)]));
    for (const run of await pages("tip-sweep runs", `actions/workflows/${SWEEP_WORKFLOW_FILE}/runs?status=success&created=${since}&`, "workflow_runs", 100)) {
      if (out.capped) break;
      const jobs = await pages(`run ${run.id} jobs`, `actions/runs/${run.id}/jobs?`, "jobs", JOBS_PAGE);
      out.runsRead++;
      await readLegs(run, jobs.filter((j) => j.conclusion === "success" && sweepJob.test(j.name)), (j) => inGroup.get(sweepJob.exec(j.name)[1]));
    }
  }

  const smokeSpecs = specs.filter((s) => groupsHolding([s], { "test:smoke": groups["test:smoke"] }).length);
  const lanes = greenCiLanes(specs, smokeSpecs.length > 0);
  const ci = out.capped ? [] : await pages("ci runs", `actions/workflows/${WORKFLOW_FILE}/runs?status=success&created=${since}&`, "workflow_runs", 100);
  for (const run of ci.filter((r) => r.head_branch === DEPLOY_BRANCH || /^train\//.test(String(r.head_branch || "")))) {
    if (out.capped) break;
    const arts = await pages(`run ${run.id} artifacts`, `actions/runs/${run.id}/artifacts?`, "artifacts", 100);
    out.runsRead++;
    const want = new Set(arts.map((a) => String(a.name)).filter((n) => lanes.some((l) => l.artifact.test(n)))).size;
    if (!want) continue;
    const isLeg = (j) => j.conclusion === "success" && lanes.some((l) => l.job.test(j.name));
    const jobs = (await pages(`run ${run.id} jobs`, `actions/runs/${run.id}/jobs?`, "jobs", JOBS_PAGE, (js) => js.filter(isLeg).length >= want)).filter(isLeg);
    await readLegs(run, jobs, (j) => lanes[1]?.job.test(j.name) ? smokeSpecs : specs.filter((s) => greenCiLanes([s])[0].job.test(j.name)));
  }
  return out;
}

/** Create or rewrite the one open `flaky`-labelled issue whose body starts with ISSUE_MARKER. */
export async function upsertIssue(body, { token, title = ISSUE_TITLE, label = ISSUE_LABEL } = {}) {
  const list = await githubApi("GET", `issues?state=open&labels=${encodeURIComponent(label)}&per_page=50`, { token });
  if (list.error) return { error: list.error };
  const hit = (list.json || []).find((i) => !i.pull_request && String(i.body || "").startsWith(ISSUE_MARKER));
  if (hit) {
    const r = await githubApi("PATCH", `issues/${hit.number}`, { token, body: JSON.stringify({ body, title }) });
    return r.error ? { error: r.error } : { number: hit.number, updated: true };
  }
  const r = await githubApi("POST", "issues", { token, body: JSON.stringify({ title, body, labels: [label] }) });
  return r.error ? { error: r.error } : { number: r.json?.number, created: true };
}

export function formatMarkdownTable(rows, { runsExamined = 0, days = null } = {}) {
  const lines = [];
  lines.push(days ? `# Flake tally (last ${days} days, every ci.yml / pages.yml run)` : `# Nightly flake tally`);
  lines.push("");
  lines.push(days ? `Failed runs examined: **${runsExamined}** (any event, any branch; green and cancelled runs skipped).`
    : `Scheduled CI runs examined: **${runsExamined}** (branch \`${DEPLOY_BRANCH}\`).`);
  lines.push("");
  lines.push("| test | spec | fails | flaky-passes | runs seen | last seen run id |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  if (!rows.length) {
    lines.push("| _(none)_ | — | 0 | 0 | 0 | — |");
  } else {
    for (const r of rows) {
      const test = String(r.test).replace(/\|/g, "\\|");
      const spec = String(r.spec).replace(/\|/g, "\\|");
      lines.push(`| ${test} | ${spec} | ${r.fails} | ${r.flakyPasses} | ${r.runsSeen} | ${r.lastSeenRunId} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function isPlaywrightArtifactName(name) {
  return String(name || "").startsWith(ARTIFACT_PREFIX);
}

/** Exact-name URL path (never a bare repo-wide page scan). */
export function artifactNamePath(name) {
  return `actions/artifacts?per_page=100&name=${encodeURIComponent(name)}`;
}

/** Pick the artifact whose workflow_run.id matches `runId` from a name= list. */
export function pickArtifactForRun(artifacts, runId) {
  const want = String(runId);
  return (artifacts || []).find((a) => !a.expired && String(a.workflow_run?.id ?? a.workflow_run_id ?? "") === want)
    || null;
}

// ── GitHub API (injectable) ────────────────────────────────────────────────

/** Append `key=value` to $GITHUB_OUTPUT (the workflow's receipt step reads it); a no-op outside Actions. */
function writeStepOutput(key, value) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  try { fs.appendFileSync(file, `${key}=${value}\n`); } catch (e) {
    process.stderr.write(`[flake-tally] GITHUB_OUTPUT write failed: ${e.message}\n`);
  }
}

let _fetch = proxyFetch;
let _delay = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** @param {{ fetch?: typeof fetch, delay?: (ms: number) => Promise<void> }} [hooks] */
export function setFlakeTallyTestHooks(hooks = {}) {
  _fetch = hooks.fetch || proxyFetch;
  _delay = hooks.delay || ((ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()));
}

/** Every job of a run, 30 per page. `jobs?per_page=100` answers HTTP 502 on large runs (38570932657, 38514313174;
 *  #2233) while per_page=30 with paging works. -> { jobs }, { jobs, incomplete } (a later page failed or was not a
 *  job list, or the page cap came first: the prefix read is kept, #9848 m1) or { error }. */
export const JOBS_PAGE = 30;
export const MAX_JOB_PAGES = 12;
export async function listRunJobs(runId, { token, maxPages = MAX_JOB_PAGES } = {}) {
  const jobs = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await githubApi("GET", `actions/runs/${runId}/jobs?per_page=${JOBS_PAGE}&page=${page}`, { token });
    const why = r.error || (Array.isArray(r.json?.jobs) ? null : "malformed response");
    if (why) return jobs.length ? { jobs, incomplete: `jobs page ${page}: ${why}` } : { error: why };
    const got = r.json.jobs;
    jobs.push(...got);
    if (got.length < JOBS_PAGE || (r.json.total_count != null && jobs.length >= r.json.total_count)) return { jobs };
  }
  return { jobs, incomplete: `jobs: ${maxPages}-page cap reached before the last job` };
}

export async function githubApi(method, pathQs, { token, raw = false, absUrl = null, body = undefined } = {}) {
  const auth = token || githubToken();
  if (!auth) return { error: NO_TOKEN_HINT };
  const url = absUrl || `${API}/${pathQs}`;
  let res;
  try {
    // 4 attempts, 1 s / 2 s / 4 s apart (github-api's RETRY_DELAYS_MS), on a network error, a 429 or a 5xx.
    res = await retryingFetch(url, { method, headers: githubHeaders(auth), body }, { fetch: _fetch, delay: _delay, timeoutMs: 90_000 });
  } catch (err) {
    return { error: String(err?.message || err) };
  }
  const code = res.status;
  if (code === 204) return { code, text: "" };
  const buf = Buffer.from(await res.arrayBuffer());
  if (code >= 200 && code <= 299) {
    if (raw) return { code, buffer: buf, text: buf.toString("utf8") };
    const text = buf.toString("utf8");
    if (!text.trim()) return { code, text };
    try { return { code, json: JSON.parse(text) }; } catch { return { code, text }; }
  }
  return { error: `HTTP ${code} ${buf.toString("utf8").slice(0, 240)}`, code };
}

/** Last N completed scheduled workflow runs on the deploy branch. */
async function listScheduledRuns({ n = DEFAULT_RUNS, branch = DEPLOY_BRANCH, token } = {}) {
  const qs = `actions/workflows/${WORKFLOW_FILE}/runs?branch=${encodeURIComponent(branch)}&event=schedule&per_page=${Math.min(100, Math.max(1, n))}`;
  const r = await githubApi("GET", qs, { token });
  if (r.error) return { error: r.error, code: r.code };
  const runs = (r.json?.workflow_runs || []).slice(0, n);
  return { runs };
}

/**
 * Playwright artifact names for one run — per-run list (not repo-wide),
 * filtered to `playwright-artifacts-*`.
 */
async function listRunPlaywrightArtifacts(runId, { token } = {}) {
  const r = await githubApi("GET", `actions/runs/${runId}/artifacts?per_page=100`, { token });
  if (r.error) return { error: r.error, code: r.code };
  const arts = (r.json?.artifacts || [])
    .filter((a) => !a.expired && isPlaywrightArtifactName(a.name));
  return { artifacts: arts };
}

async function downloadArtifactZip(artifactId, destZip, { token } = {}) {
  const auth = token || githubToken();
  if (!auth) return { error: NO_TOKEN_HINT };
  const url = `${API}/actions/artifacts/${artifactId}/zip`;
  const r = await githubApi("GET", "", { token: auth, raw: true, absUrl: url });
  if (r.error) return r;
  fs.mkdirSync(path.dirname(destZip), { recursive: true });
  fs.writeFileSync(destZip, r.buffer);
  return { ok: true, bytes: r.buffer.length };
}

async function fetchJobLogText(jobId, { token } = {}) {
  const r = await githubApi("GET", `actions/jobs/${jobId}/logs`, { token, raw: true });
  if (r.error) return r;
  return { text: r.text || "" };
}

/** Extract report HTML + junit XML paths from an unzipped artifact dir. */
function collectArtifactSources(dir) {
  const htmls = [];
  const junits = [];
  const walk = (d) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "index.html" && /report-/i.test(p)) htmls.push(p);
      else if (e.name === "junit.xml") junits.push(p);
    }
  };
  walk(dir);
  return { htmls, junits };
}

function unzipSelect(zipPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  // Prefer selective extract of report HTML + junit (keeps traces on disk out).
  const r = spawnSync("unzip", ["-o", "-q", zipPath, "*/index.html", "*/junit.xml", "-d", outDir], {
    encoding: "utf8",
  });
  // unzip returns 11 when some patterns miss; still OK if anything landed.
  if (r.status !== 0 && r.status !== 11) {
    const r2 = spawnSync("unzip", ["-o", "-q", zipPath, "-d", outDir], { encoding: "utf8" });
    if (r2.status !== 0) return { error: (r2.stderr || r.stderr || "unzip failed").trim() };
  }
  return { ok: true };
}

/**
 * Collect flake/fail events for one run. Prefers report.json from artifacts;
 * falls back to job logs when no report yields events.
 */
async function collectRunEvents(run, {
  token,
  workDir,
  maxArtifactBytes = 80 * 1024 * 1024,
  preferLogs = false,
  failedJobsOnly = false,
} = {}) {
  const runId = run.id;
  /** @type {FlakeEvent[]} */
  let events = [];
  const notes = [];

  if (!preferLogs && !failedJobsOnly) {
    const listed = await listRunPlaywrightArtifacts(runId, { token });
    if (listed.error) {
      notes.push(`artifacts: ${listed.error}`);
    } else {
      for (const art of listed.artifacts || []) {
        if (art.size_in_bytes > maxArtifactBytes) {
          notes.push(`skip ${art.name} (${art.size_in_bytes} B > cap)`);
          continue;
        }
        const dir = path.join(workDir, `run-${runId}`, art.name);
        const zip = path.join(dir, "a.zip");
        const dl = await downloadArtifactZip(art.id, zip, { token });
        if (dl.error) {
          notes.push(`download ${art.name}: ${dl.error}`);
          continue;
        }
        const uz = unzipSelect(zip, dir);
        if (uz.error) {
          notes.push(`unzip ${art.name}: ${uz.error}`);
          continue;
        }
        const { htmls, junits } = collectArtifactSources(dir);
        for (const h of htmls) {
          const report = extractReportJsonFromHtml(fs.readFileSync(h, "utf8"));
          if (report) events.push(...parseReportJson(report, runId));
        }
        // Junit only if the HTML report gave nothing for this artifact.
        if (!htmls.length) {
          for (const j of junits) {
            events.push(...parseJunitAttempts(fs.readFileSync(j, "utf8"), runId));
          }
        }
      }
    }
  }

  if (!events.length) {
    const jobs = await listRunJobs(runId, { token });
    if (jobs.error) {
      notes.push(`jobs: ${jobs.error}`);
    } else {
      if (jobs.incomplete) notes.push(jobs.incomplete);
      for (const job of jobs.jobs) {
        // Browser jobs upload playwright artifacts or run npm test / playwright;
        // node jobs print tooling-fast / run-node-group FAIL blocks.
        const name = String(job.name || "");
        const browser = BROWSER_JOB.test(name), node = NODE_JOB.test(name);
        if (!browser && !node) continue;
        if (job.conclusion === "skipped" || job.conclusion === "cancelled") continue;
        if (failedJobsOnly && job.conclusion !== "failure") continue;
        const log = await fetchJobLogText(job.id, { token });
        if (log.error) {
          notes.push(`log ${job.id}: ${log.error}`);
          continue;
        }
        if (browser) events.push(...parseLiveLogFlakes(log.text, runId));
        if (node) events.push(...parseNodeLogFails(log.text, runId));
      }
    }
  }

  for (const e of events) if (run.head_branch) e.branch = run.head_branch;
  // Deduplicate identical events from multiple shards naming the same flake.
  const seen = new Set();
  events = events.filter((e) => {
    const k = JSON.stringify([e.spec, e.title, e.kind, e.runId]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  return { events, notes };
}

export const USAGE = `usage: node tools/ci/flake-tally.mjs [--runs N] [--branch <ref>] [--json] [--work-dir <dir>]
       node tools/ci/flake-tally.mjs --events all [--days N] [--propose] [--issue] [--json]
       node tools/ci/flake-tally.mjs --base-red [--hours N] [--issue]
       node tools/ci/flake-tally.mjs --help

Tally first-try failures and pass-on-retry flakes across the last N scheduled
CI runs on ${DEPLOY_BRANCH} (default N=${DEFAULT_RUNS}). Writes a markdown table
to stdout and appends it to $GITHUB_STEP_SUMMARY when set.

--events all   every FAILED ci.yml / pages.yml run of the last --days N
               (default ${DEFAULT_DAYS}) on any branch, newest ${MAX_ALL_RUNS} at most;
               only the logs of its failed browser and node jobs are read.
               While the quarantine ledger has rows, green tip-sweep, train
               and deploy-branch runs are read too, for its tests' retries
               (at most ${GREEN_CALL_CAP} API calls)
--propose      also print the repeat offenders as quarantine rows (JSON) in
               the ledger's current shape, and apart from them the tests
               that fail every time (a bug, never a row); nothing is written
--issue        create or rewrite the open \`${ISSUE_LABEL}\`-labelled issue
               "${ISSUE_TITLE}" with the table and the proposals
--base-red     (implies --events all) read the last --hours N (default ${BASE_RED_HOURS}) and name the specs
               that failed first-try on ${BASE_RED_BRANCHES}+ branches, or on 2 incl. the deploy branch (a
               red on the base, not on one diff); with --issue, open / refresh / close
               the \`${BASE_RED_LABEL}\` issue "${BASE_RED_TITLE}". It is never closed when
               any run's read produced a note (an API error, an unreadable log, a cap
               or a malformed page); only a complete scan writes complete=true to
               $GITHUB_OUTPUT, the workflow's checkpoint receipt
--since-last-success  (with --base-red) read from ${BASE_RED_OVERLAP_HOURS} h before the last successful
               base-red run of ${TALLY_WORKFLOW_FILE} whose exact attempt carries the receipt
               step (${BASE_RED_FALLBACK_HOURS} h when none of the newest ${BASE_RED_RECEIPT_CANDIDATES} has one),
               ${BASE_RED_HOURS}-${BASE_RED_MAX_HOURS} h; overrides --hours
Per-run notes (API errors, skipped artifacts) always print to stderr.`;

function parseArgs(argv) {
  const opt = (k, d) => {
    const eq = argv.find((a) => a.startsWith(k + "="));
    if (eq) return eq.slice(k.length + 1);
    const i = argv.indexOf(k);
    if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("-")) return argv[i + 1];
    return d;
  };
  return {
    runs: Math.max(1, Number(opt("--runs", DEFAULT_RUNS)) || DEFAULT_RUNS),
    branch: opt("--branch", DEPLOY_BRANCH),
    json: argv.includes("--json"),
    all: opt("--events", "schedule") === "all" || argv.includes("--base-red"),
    days: Math.max(1, Number(opt("--days", DEFAULT_DAYS)) || DEFAULT_DAYS),
    propose: argv.includes("--propose"),
    issue: argv.includes("--issue"),
    baseRed: argv.includes("--base-red"),
    hours: Math.max(1, Number(opt("--hours", BASE_RED_HOURS)) || BASE_RED_HOURS),
    sinceLastSuccess: argv.includes("--since-last-success"),
    workDir: opt("--work-dir", path.join(ROOT, "artifacts", "flake-tally")),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

export async function runFlakeTally(argv = process.argv.slice(2), { token, quarantine: ledger = undefined } = {}) {
  const args = parseArgs(argv);
  if (args.help) return { code: 0, text: USAGE };
  const auth = token !== undefined ? token : githubToken();
  if (!auth) return { code: 3, text: NO_TOKEN_HINT };

  if (args.baseRed && args.sinceLastSuccess) {
    const last = await lastSuccessfulBaseRedRun({ token: auth });
    if (last.error) process.stderr.write(`[flake-tally] last complete base-red run lookup failed, using ${BASE_RED_FALLBACK_HOURS} h: ${last.error}\n`);
    const w = baseRedWindowHours({ lastSuccessAt: last.run?.created_at || null });
    args.hours = w.hours;
    process.stderr.write(`[flake-tally] base-red window ${w.hours} h (${w.source === "last-success" ? `since run ${last.run.id} attempt ${last.run.run_attempt || 1} at ${last.run.created_at}` : "no earlier complete base-red run"}${last.skipped ? `; ${last.skipped} newer success(es) without a receipt skipped` : ""})\n`);
  }
  const listed = args.all ? await listAllRuns({ days: args.baseRed ? args.hours / 24 : args.days, token: auth })
    : await listScheduledRuns({ n: args.runs, branch: args.branch, token: auth });
  if (listed.error) return { code: 3, text: listed.error };
  const runs = listed.runs || [];
  /** @type {FlakeEvent[]} */
  const all = [];
  const runNotes = [];
  fs.mkdirSync(args.workDir, { recursive: true });

  for (const run of runs) {
    process.stderr.write(`[flake-tally] run ${run.id} ${run.created_at} ${run.conclusion}\n`);
    const { events, notes } = await collectRunEvents(run, { token: auth, workDir: args.workDir, failedJobsOnly: args.all });
    all.push(...events);
    if (notes.length) {
      const line = `${run.id}: ${notes.join("; ")}`;
      runNotes.push(line);
      process.stderr.write(`[flake-tally] note ${line}\n`);
    }
  }
  // #9848 m1: the window is known only when the run list and every run were read in full.
  const scanNote = listed.incomplete ? `run list not read in full: ${listed.incomplete}` : null;
  if (scanNote) process.stderr.write(`[flake-tally] note ${scanNote}\n`);
  const incomplete = runNotes.length > 0 || !!scanNote;
  const notesText = (runNotes.length ? `\nnotes (${runNotes.length} run(s) not read in full):\n` + runNotes.map((n) => `- ${n}`).join("\n") + "\n" : "")
    + (scanNote ? `\nnote: ${scanNote}\n` : "");

  const rows = tallyEvents(all);
  if (args.baseRed) {
    const suspects = baseRedRows(rows);
    const body = formatBaseRedBody(suspects, { runsExamined: runs.length, hours: args.hours });
    const issue = args.issue ? await syncBaseRedIssue(suspects, body, { token: auth, incomplete }) : null;
    // The receipt: only a scan that read its whole window (and published, when asked) moves the next window.
    const complete = !incomplete && !(issue && issue.error);
    if (complete) writeStepOutput("complete", "true");
    const text = (suspects.length ? `base-red suspects (${suspects.length}):\n` + suspects.map((s) => `- ${s.spec} › ${s.test} — ${s.reason}`).join("\n")
      : `base-red: none in the last ${args.hours} h (${runs.length} failed runs read)`)
      + (issue ? `\nissue: ${issue.error ? `ERROR ${issue.error}` : issue.none ? "none open, none needed"
        : issue.kept ? `#${issue.number} kept open (${runNotes.length} run(s) not read in full${scanNote ? ", run list not read in full" : ""})`
          : `#${issue.number} ${issue.created ? "created" : issue.closed ? "closed" : "updated"}`}` : "")
      + `\ncheckpoint: ${complete ? "complete scan, receipt written" : "incomplete scan, the last complete receipt stands"}` + "\n" + notesText;
    if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text); } catch (_) { /* advisory */ } }
    return { code: issue && issue.error ? 3 : 0, text, suspects, issue, runsExamined: runs.length, notes: runNotes, complete, scan: scanNote, hours: args.hours };
  }
  const proposals = args.propose || args.issue ? proposeRows(rows) : [];
  const bugs = args.propose || args.issue ? bugRows(rows) : [];
  const green = args.all ? await collectQuarantinedRetries({ token: auth, days: args.days, quarantine: ledger }) : null;
  const quarantine = proposals.length ? quarantineRows(proposals, { schemaKeys: quarantineSchemaKeys() }) : [];
  let md = formatMarkdownTable(rows, { runsExamined: runs.length, days: args.all ? args.days : null }) + notesText;
  if (args.propose) md += `\n## Proposed quarantine rows (${proposals.length})\n\n` + (proposals.length
    ? proposals.map((p) => `- \`${p.spec}\` › ${p.test} — ${p.reason}`).join("\n") + "\n\n```json\n" + JSON.stringify(quarantine, null, 2) + "\n```\n"
    : "None.\n") + `\n${formatBugSection(bugs).join("\n")}\n`;
  const greenLines = formatGreenSection(green);
  if (greenLines.length) md += `\n${greenLines.join("\n")}\n`;
  let issue = null;
  if (args.issue) {
    const unread = runNotes.length + (scanNote ? 1 : 0);
    issue = await upsertIssue(formatIssueBody(rows, { runsExamined: runs.length, days: args.days, proposals, bugs, quarantine, green, unread }), { token: auth });
    md += `\nissue: ${issue.error ? `ERROR ${issue.error}` : `#${issue.number} ${issue.created ? "created" : "updated"}`}\n`;
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n"); } catch (e) {
      process.stderr.write(`[flake-tally] GITHUB_STEP_SUMMARY write failed: ${e.message}\n`);
    }
  }
  if (args.json) {
    return {
      code: 0,
      text: JSON.stringify({ runsExamined: runs.length, runs: runs.map((r) => r.id), rows, proposals, bugs, quarantine, green, issue, notes: runNotes }, null, 2) + "\n",
      rows,
      runsExamined: runs.length,
    };
  }
  return { code: issue && issue.error ? 3 : 0, text: md, rows, proposals, bugs, quarantine, green, issue, runsExamined: runs.length, notes: runNotes };
}

async function main() {
  const r = await runFlakeTally();
  process.stdout.write(r.text.endsWith("\n") ? r.text : r.text + "\n");
  process.exit(r.code);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error("[flake-tally]", e);
    process.exit(3);
  });
}
