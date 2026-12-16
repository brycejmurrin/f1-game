#!/usr/bin/env node
/**
 * @doc Nightly CI process dashboard: per-job p50/p90, cancel and re-gate rates, push-to-live.
 * @section runner
 * @skill check-changes
 *
 * The reducer is pure. The CLI fetches completed ci.yml and pages.yml runs
 * (Actions REST) and writes process-dashboard.json plus a markdown twin.
 * .github/workflows/process-dashboard.yml publishes those files on the
 * `metrics` branch — never the deploy branch — and runs --check there only.
 * A time ratchet reads this file; it never re-runs the jobs it measures.
 *
 *   node tools/ci/process-dashboard.mjs --runs 60 --out process-dashboard.json --md note.md
 *   node tools/ci/process-dashboard.mjs --fixture tests/unit/fixtures/process-dashboard/runs.json --json
 *   node tools/ci/process-dashboard.mjs --check process-dashboard.json
 *
 * Merge path (#7046, #6913 phase 1; #7517 phase 0): land→merge by route, merges/h, red-tip minutes, land.yml runs
 * and `Land retry` dispatches per merge, train red rate, and the land chain per hour. --no-merge-path skips the read.
 * Cost rows (#7739 R1, #7905 m1): runner minutes per merged PR (ci + pages + land, and ci.yml by route), car green →
 * first board, latent-red age (the merge of the commit a `deploy:red` fixer names → the red it fixed).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { githubToken, NO_TOKEN_HINT } from "./github-token.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";
import { API_ROOT, REPO, githubHeaders, retryingFetch } from "./lib/github-fetch.mjs";
import { tipState } from "./lib/deploy-tip.mjs";
import { TRAIN_PREFIX, trainManifest, trainResult } from "./merge-train.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

export { REPO, DEPLOY_BRANCH };
export const METRICS_BRANCH = "metrics";
const API = API_ROOT;

/** Jobs page size. `jobs?per_page=100` 502s on large runs (flake-tally #2233;
 *  process-dashboard run 39724286675 / 39578940130). Page at 30 like flake-tally. */
export const JOBS_PAGE = 30;
export const MAX_JOB_PAGES = 12;
/** GitHub REST hiccups that deserve a bounded retry (not 404 / 401). */
const TRANSIENT_HTTP = new Set([429, 502, 503, 504]);
// Node fetch errors, plus curl's transient exits thrown by proxy-fetch ("curl: (56) Recv failure: Connection reset
// by peer"): 56 recv failure, 52 empty reply, 35 TLS handshake, 28 timeout, 7 connect failure.
const TRANSIENT_NET_ERROR = /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|curl: \((?:56|52|35|28|7)\)/i;

let _fetch = proxyFetch;
let _delay = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** @param {{ fetch?: typeof fetch, delay?: (ms: number) => Promise<void> }} [hooks] */
export function setProcessDashboardTestHooks(hooks = {}) {
  _fetch = hooks.fetch || proxyFetch;
  _delay = hooks.delay || ((ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()));
}

/** Families whose presence (a job that actually ran) marks a full-tier ci.yml run. */
export const FULL_FAMILIES = [
  "Smoke (page boots, __apex responds)",
  "Per-circuit geometry sweeps",
  "Selected specs (change-aware gate)",
];

/** A fast-tier run ran one of these and none of FULL_FAMILIES. A draft that only
 *  printed the skip notice is neither tier — counting it made fast-tier p50 ~7s. */
export const FAST_FAMILIES = [
  "Structural guards",
  "Pure-node unit suites",
  "Driving model (characterization traces)",
  "Parts option-resolution census",
  "Select specs for this change",
];

/**
 * Ceilings for the nightly job only (--check). Set from the 2026-10-17
 * 60-run window of 2026-10-17 plus slack (max(60s, 40%)). Drafts skip
 * node-suites, so a 60-run sample holds ~13 of them: n_min is 10, not 20,
 * or this check would never arm. Replace the numbers from a later window.
 * Do not import this into test:guards.
 */
export const TIME_RATCHETS = [
  // 2026-10-17 60-run p50s: node 516, smoke 167, selected 487, fast wall 507, live 754.
  { id: "ci:Pure-node unit suites", family: "Pure-node unit suites", metric: "p50", ceilingSec: 730, n_min: 10 },
  { id: "ci:Smoke", family: "Smoke (page boots, __apex responds)", metric: "p50", ceilingSec: 240, n_min: 10 },
  { id: "ci:selected", family: "Selected specs (change-aware gate)", metric: "p50", ceilingSec: 690, n_min: 10 },
  { id: "ci:fast-tier", field: "fast", ceilingSec: 720, n_min: 10 },
  { id: "ci:push-to-live", field: "live", ceilingSec: 1060, n_min: 10 },
];

/** 2026-09-16 §0, the column this note adds a successor to. */
export const BASELINE_2026_09_16 = {
  source: "docs/notes/AGENT-PROCESS-RESEARCH-2026-09-16.md §0",
  nodeSuites: "11.3 min median (40/40 runs, one serial job)",
  smoke: "slowest shard median 7.4 min, p90 14.5 min",
  fullTier: "median 14.3 min, p90 19.3 (23 runs)",
  pushToLive: "median ≈ 14 min, p90 28–44 min; target after the speed-ups ≈ 8 min",
  regate: "12 of 60 runs (20%)",
  cancelled: "9 of 59 (15%)",
};

const MATRIX_CELL = /^(?:vm-[a-z0-9-]+|page-[a-z0-9-]+|slow|fast|driving-model|\d+|\d+of\d+|tooling [AB]|selected(?:,.*)?|oversize.*)$/i;

function isMatrixCell(inner) {
  if (MATRIX_CELL.test(inner)) return true;
  // Selected shards carry the spec list inside the parentheses, so the cell is
  // the whole remainder ("selected-1, tests/specs/…"), not a short token.
  return /^(?:selected|oversize|overbudget|packed)-/i.test(inner);
}

/** Known job names whose matrix cell is everything after this prefix. GitHub truncates long selected-shard names, so the closing parenthesis is not always there. */
const FAMILY_PREFIXES = [
  "Selected specs (change-aware gate) (",
  "Smoke (page boots, __apex responds) (",
  "Per-circuit geometry sweeps (",
  "Pure-node unit suites (",
  "Structural guards (",
];

/** Drop one trailing matrix cell. "Smoke (…, …) (1)" → the smoke name; "Selected specs (verdict)" stays. */
export function familyOf(name) {
  let s = String(name || "");
  for (const prefix of FAMILY_PREFIXES) {
    if (s.startsWith(prefix)) return prefix.slice(0, -2);
  }
  for (let i = 0; i < 2; i++) {
    const m = /^(.*) \(([^)]+)\)$/.exec(s);
    if (!m || !isMatrixCell(m[2])) break;
    s = m[1];
  }
  return s;
}

export function isFullJob(name) {
  const fam = familyOf(name);
  // The unsuffixed name is the rollup (geometry sweeps, ~3s) or an unexpanded
  // matrix job. The work is the cell: "Smoke (…) (1)", "… sweeps (1of4)".
  return FULL_FAMILIES.includes(fam) && name !== fam;
}

/** Nearest-rank percentile. `sorted` ascending. p=0.5 → ceil(0.5 n)−1. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.min(i, sorted.length - 1)];
}

function secs(start, end) {
  const a = Date.parse(start), b = Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round((b - a) / 1000);
}

function oneDecimal(n) {
  return Math.round(n * 10) / 10;
}

function ran(job) {
  return (job.conclusion === "success" || job.conclusion === "failure") && secs(job.started_at, job.completed_at) != null;
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50_s: percentile(sorted, 0.5),
    p90_s: percentile(sorted, 0.9),
    max_s: sorted.length ? sorted[sorted.length - 1] : null,
  };
}

function reduceFlakes(events) {
  const m = new Map();
  for (const e of events || []) {
    const k = e.test;
    if (!k) continue;
    const row = m.get(k) || { attempts: 0, red: 0 };
    row.attempts += e.attempts == null ? 1 : Number(e.attempts);
    row.red += e.red === true ? 1 : (Number(e.red) || 0);
    m.set(k, row);
  }
  return Object.fromEntries([...m.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

function wallSec(run) {
  return secs(run.run_started_at, run.updated_at);
}

/**
 * @param {{ ciRuns?: object[], pagesRuns?: object[], flakeEvents?: object[], generated?: string }} input
 * ci runs are any branch (the 2026-09-16 audit's sample). pages runs are the deploy branch.
 */
export function reduceDashboard(input) {
  const ciRuns = input.ciRuns || [];
  const pagesRuns = input.pagesRuns || [];
  const byJob = new Map();
  const cellBags = new Map();
  const bareBags = new Map();

  for (const run of ciRuns) {
    const seenCells = new Map();
    const seenBare = new Map();
    for (const job of run.jobs || []) {
      const name = job.name || "(unnamed)";
      const row = byJob.get(name) || { samples: [], steps: new Map(), fail: 0, cancelled: 0 };
      if (job.conclusion === "failure") row.fail++;
      if (job.conclusion === "cancelled") row.cancelled++;
      if (ran(job)) {
        const dur = secs(job.started_at, job.completed_at);
        row.samples.push(dur);
        for (const step of job.steps || []) {
          const sd = secs(step.started_at, step.completed_at);
          if (sd == null || !step.name) continue;
          const bag = row.steps.get(step.name) || [];
          bag.push(sd);
          row.steps.set(step.name, bag);
        }
        const fam = familyOf(name);
        const dest = name === fam ? seenBare : seenCells;
        const prev = dest.get(fam);
        if (prev == null || dur > prev) dest.set(fam, dur);
      }
      byJob.set(name, row);
    }
    // A matrix family's sample is its slowest cell. Bare rollups of a family
    // that also has cells ("Per-circuit geometry sweeps", ~3s) are dropped
    // after the loop, including runs where the cells were skipped.
    for (const [fam, dur] of seenCells) {
      const bag = cellBags.get(fam) || [];
      bag.push(dur);
      cellBags.set(fam, bag);
    }
    for (const [fam, dur] of seenBare) {
      if (seenCells.has(fam)) continue;
      const bag = bareBags.get(fam) || [];
      bag.push(dur);
      bareBags.set(fam, bag);
    }
  }

  const jobs = {};
  for (const name of [...byJob.keys()].sort()) {
    const row = byJob.get(name);
    const st = stats(row.samples);
    const steps = {};
    for (const stepName of [...row.steps.keys()].sort()) {
      steps[stepName] = percentile([...row.steps.get(stepName)].sort((a, b) => a - b), 0.5);
    }
    jobs[name] = { ...st, fail: row.fail, cancelled: row.cancelled, steps };
  }

  const families = {};
  const familyNames = new Set([...cellBags.keys(), ...bareBags.keys()]);
  for (const name of [...familyNames].sort()) {
    const samples = cellBags.has(name) ? cellBags.get(name) : bareBags.get(name);
    families[name] = stats(samples);
  }

  const cancelled = ciRuns.filter((r) => r.conclusion === "cancelled").length;
  const shaCount = new Map();
  const ordered = [...ciRuns].sort((a, b) => String(a.run_started_at).localeCompare(String(b.run_started_at)) || (a.id - b.id));
  let regatedRuns = 0;
  for (const run of ordered) {
    const sha = run.head_sha || "";
    const n = shaCount.get(sha) || 0;
    if (n > 0) regatedRuns++;
    shaCount.set(sha, n + 1);
  }
  const regatedShas = [...shaCount.values()].filter((n) => n > 1).length;

  const finished = ciRuns.filter((r) => r.conclusion === "success" || r.conclusion === "failure");
  const fullWalls = [];
  const fastWalls = [];
  for (const run of finished) {
    const wall = wallSec(run);
    if (wall == null) continue;
    const full = (run.jobs || []).some((j) => ran(j) && isFullJob(j.name));
    const fast = !full && (run.jobs || []).some((j) => ran(j) && FAST_FAMILIES.includes(familyOf(j.name)));
    if (full) fullWalls.push(wall);
    else if (fast) fastWalls.push(wall);
  }
  const full = stats(fullWalls);
  const fast = stats(fastWalls);

  const liveWalls = [];
  let superseded = 0;
  let pageFail = 0;
  let pageOk = 0;
  const pagesOrdered = [...pagesRuns].sort((a, b) => String(a.run_started_at).localeCompare(String(b.run_started_at)) || (a.id - b.id));
  const recoveries = [];
  let openFailAt = null;
  for (const run of pagesOrdered) {
    if (run.conclusion === "cancelled") superseded++;
    if (run.conclusion === "failure") {
      pageFail++;
      // The FIRST failure opens the streak; later ones keep it (#11470 m2).
      const t = Date.parse(run.updated_at);
      if (openFailAt == null && Number.isFinite(t)) openFailAt = t;
    }
    if (run.conclusion === "success") {
      pageOk++;
      const wall = wallSec(run);
      if (wall != null) liveWalls.push(wall);
      if (openFailAt != null && Number.isFinite(Date.parse(run.updated_at))) {
        recoveries.push(Math.round((Date.parse(run.updated_at) - openFailAt) / 1000));
        openFailAt = null;
      }
    }
  }
  const live = stats(liveWalls);
  const mttr = stats(recoveries.filter((s) => s >= 0));

  const stamps = [];
  for (const run of [...ciRuns, ...pagesRuns]) {
    if (run.run_started_at) stamps.push(Date.parse(run.run_started_at));
    if (run.updated_at) stamps.push(Date.parse(run.updated_at));
  }
  const fromMs = stamps.length ? Math.min(...stamps) : null;
  const toMs = stamps.length ? Math.max(...stamps) : null;
  const spanDays = fromMs != null && toMs != null ? Math.max((toMs - fromMs) / 86400000, 1 / 24) : null;
  const attempts = pageOk + pageFail;

  const generated = input.generated || new Date().toISOString().slice(0, 16) + "Z";
  return {
    generated,
    window: {
      runs: ciRuns.length,
      from: fromMs != null ? new Date(fromMs).toISOString().slice(0, 16) + "Z" : null,
      to: toMs != null ? new Date(toMs).toISOString().slice(0, 16) + "Z" : null,
    },
    jobs,
    families,
    runs: {
      n: ciRuns.length,
      cancelled_pct: ciRuns.length ? oneDecimal(100 * cancelled / ciRuns.length) : null,
      regated_shas: regatedShas,
      regated_runs: regatedRuns,
      fast_tier_n: fast.n,
      fast_tier_p50_s: fast.p50_s,
      fast_tier_p90_s: fast.p90_s,
      full_tier_n: full.n,
      full_tier_p50_s: full.p50_s,
      full_tier_p90_s: full.p90_s,
    },
    deploy: {
      n: live.n,
      push_to_live_p50_s: live.p50_s,
      p90_s: live.p90_s,
      superseded,
    },
    flake: reduceFlakes(input.flakeEvents),
    dora: {
      deploy_freq_per_day: spanDays ? oneDecimal(pageOk / spanDays) : null,
      lead_time_p50_s: live.p50_s,
      change_fail_pct: attempts ? oneDecimal(100 * pageFail / attempts) : null,
      mttr_p50_s: mttr.p50_s,
    },
    ...(input.mergePath ? { merge_path: input.mergePath.error ? { error: input.mergePath.error } : reduceMergePath(input.mergePath) } : {}),
    notes: ["cancelled runs may hide a real failure — a killed job runs no always() step"],
  };
}

// ---- merge path (#7046, #6913 phase 1; #7517 phase 0) ----------------------------------------------------
//
// Input (slim, see fetchMergePath): `window {from,to}`; `prs` closed into the deploy branch, each
// `{number, head_ref, created_at, merged_at, closed_at, land_at, cars?, outcome?}` (land_at = the LAST
// `labeled: land` event; cars/outcome only on train PRs, from merge-train's manifest and result marks);
// `landRuns` land.yml runs `{id, created_at, updated_at, conclusion, title, event, jobs?}`; `pagesRuns` pages.yml
// runs on the deploy branch (failed ones carry `jobs`), starting before the window so the opening state is known.

/** The land.yml job whose presence marks a run that evaluated a PR (`land-gate (#N)`). */
export const GATE_JOB = /^land-gate\b/;
/** A `Land retry` dispatch, by land.yml's run-name. */
export const RETRY_TITLE = /^Land retry\b/;
/** pages.yml conclusions that say nothing about the tip (deploy-tip.mjs SILENT_RUN): the state carries over. */
const PAGES_SILENT = new Set(["cancelled", "skipped", "neutral", "stale"]);

const ms = (t) => { const v = Date.parse(t || ""); return Number.isFinite(v) ? v : null; };
const minutes = (a, b) => (a != null && b != null && b >= a ? Math.round((b - a) / 6000) / 10 : null);
const hourKey = (t) => new Date(t).toISOString().slice(0, 13) + "Z";
const isTrainRef = (ref) => String(ref || "").startsWith(TRAIN_PREFIX);

function minStats(samples) {
  const s = stats(samples.filter((x) => x != null));
  return { n: s.n, p50_min: s.p50_s, p90_min: s.p90_s, max_min: s.max_s };
}

/** Red-tip intervals inside [from, to]: the newest non-silent pages.yml run is code-red (deploy-tip's tipState, the
 *  `base` row's own exclusions: a Pages-side publish failure and cancelled runs are not code red). Pure. */
export function redTipIntervals(pagesRuns, fromMs, toMs) {
  const ordered = [...(pagesRuns || [])].filter((r) => ms(r.updated_at) != null)
    .sort((a, b) => ms(a.updated_at) - ms(b.updated_at) || (a.id - b.id));
  const out = [];
  let open = null;
  const close = (at) => {
    const a = Math.max(open.at, fromMs), b = Math.min(at, toMs);
    if (b > a) out.push({ from: new Date(a).toISOString().slice(0, 16) + "Z", to: new Date(b).toISOString().slice(0, 16) + "Z", min: minutes(a, b), sha: open.sha, run: open.run });
    open = null;
  };
  for (const run of ordered) {
    if (PAGES_SILENT.has(run.conclusion)) continue;
    const at = ms(run.updated_at);
    const red = tipState(run, run.jobs || null).state === "code-red";
    if (red && !open) open = { at, sha: String(run.head_sha || "").slice(0, 8), run: run.id ?? null };
    else if (!red && open) close(at);
  }
  if (open) close(toMs);
  return out;
}

/** The merge-path rows. Pure. */
export function reduceMergePath(input) {
  const fromMs = ms(input?.window?.from), toMs = ms(input?.window?.to);
  if (fromMs == null || toMs == null || toMs <= fromMs) return { error: "merge path: no window {from, to}" };
  const hours = (toMs - fromMs) / 3_600_000;
  const inWin = (t) => t != null && t >= fromMs && t <= toMs;
  const prs = input.prs || [];

  // Routes. A car is a PR named in the manifest of a MERGED train; its merge is the train's. A fixer (D-039) is a
  // direct PR that carried `deploy:red` (fetchMergePath sets `fixer`); #7739 R1 splits it from the solo route.
  const trains = prs.filter((p) => isTrainRef(p.head_ref));
  const carTrain = new Map();
  for (const t of trains) if (t.merged_at) for (const c of t.cars || []) carTrain.set(Number(c), t);
  const direct = [], fixer = [], car = [], train = [];
  const routeOfRef = new Map(); // head_ref → route, for the runner-minute attribution (#7739 R1)
  const mergedPrs = []; // { p, route, mergedAt } of the PRs merged in the window
  const mergeTimes = []; // merge commits on the deploy branch: direct PRs and train PRs
  const mergeEvents = []; // every PR GitHub marks merged: direct, car (at its train's merge) and train PRs
  let prsMerged = 0;
  for (const p of prs) {
    if (isTrainRef(p.head_ref)) {
      if (!inWin(ms(p.merged_at))) continue;
      mergeTimes.push(ms(p.merged_at));
      mergeEvents.push(ms(p.merged_at));
      train.push(minutes(ms(p.created_at), ms(p.merged_at)));
      continue;
    }
    const t = carTrain.get(p.number);
    const mergedAt = t ? ms(t.merged_at) : ms(p.merged_at);
    if (!inWin(mergedAt)) continue;
    prsMerged++;
    mergeEvents.push(mergedAt);
    if (!t) mergeTimes.push(mergedAt);
    const route = t ? "car" : p.fixer ? "fixer" : "direct";
    ({ car, fixer, direct })[route].push(minutes(ms(p.land_at), mergedAt));
    if (p.head_ref) routeOfRef.set(p.head_ref, route);
    mergedPrs.push({ p, route, mergedAt });
  }
  // A "merge" in the per-merge rows is a merged PR of any route, as #6913 counted (2833 runs / 343 PRs ≈ 8.3).
  const merges = mergeEvents.length;

  // Longest no-merge gap and empty clock-hours (a parked gate that nobody re-evaluates shows here).
  const times = [fromMs, ...mergeTimes.sort((a, b) => a - b), toMs];
  let gap = { min: 0, from: null, to: null };
  for (let i = 1; i < times.length; i++) {
    const m = minutes(times[i - 1], times[i]);
    if (m > gap.min) gap = { min: m, from: new Date(times[i - 1]).toISOString().slice(0, 16) + "Z", to: new Date(times[i]).toISOString().slice(0, 16) + "Z" };
  }
  const mergedHours = new Set(mergeTimes.map(hourKey));
  let emptyHours = 0;
  for (let h = Math.ceil(fromMs / 3_600_000) * 3_600_000; h + 3_600_000 <= toMs; h += 3_600_000) if (!mergedHours.has(hourKey(h))) emptyHours++;

  // Red tip.
  const red = redTipIntervals(input.pagesRuns, fromMs, toMs);
  const redMin = Math.round(red.reduce((s, r) => s + r.min, 0) * 10) / 10;

  // land.yml churn.
  const landRuns = (input.landRuns || []).filter((r) => inWin(ms(r.created_at)));
  const skipped = landRuns.filter((r) => r.conclusion === "skipped").length;
  const ranRuns = landRuns.filter((r) => r.conclusion !== "skipped");
  const retries = landRuns.filter((r) => RETRY_TITLE.test(String(r.title || ""))).length;
  const per = (n) => (merges ? oneDecimal(n / merges) : null);

  // Trains closed in the window: merged, red (the bisect halved the next), stale, unknown (no result mark).
  const closed = trains.filter((t) => inWin(ms(t.closed_at || t.merged_at)));
  const outcome = (t) => (t.merged_at ? "merged" : t.outcome === "red" || t.outcome === "stale" ? t.outcome : "unknown");
  const count = (o) => closed.filter((t) => outcome(t) === o).length;
  const redTrains = closed.filter((t) => outcome(t) === "red");

  // #7517 phase 0: the gate chain per hour (runs that reached land-gate): wall vs work, queue entries.
  const byHour = new Map();
  const row = (k) => byHour.get(k) || byHour.set(k, { ran: 0, merges: 0, wall: [], work: [], entries: [], wait: [] }).get(k);
  for (const r of ranRuns) row(hourKey(ms(r.created_at))).ran++;
  for (const t of mergeEvents) row(hourKey(t)).merges++;
  for (const r of ranRuns) {
    const jobs = (r.jobs || []).filter((j) => j.conclusion !== "skipped" && ms(j.started_at) != null && ms(j.completed_at) != null);
    if (!jobs.some((j) => GATE_JOB.test(j.name || ""))) continue;
    const h = row(hourKey(ms(r.created_at)));
    h.wall.push(minutes(ms(r.created_at), ms(r.updated_at)));
    h.work.push(Math.round(jobs.reduce((s, j) => s + (ms(j.completed_at) - ms(j.started_at)), 0) / 6000) / 10);
    h.entries.push(jobs.length);
    for (const j of jobs) if (ms(j.created_at) != null) h.wait.push(minutes(ms(j.created_at), ms(j.started_at)));
  }
  const hourly = {};
  for (const k of [...byHour.keys()].sort()) {
    const h = byHour.get(k), wall = minStats(h.wall), work = minStats(h.work), wait = minStats(h.wait);
    hourly[k] = {
      merges: h.merges,
      land_runs: h.ran,
      land_runs_per_merge: h.merges ? oneDecimal(h.ran / h.merges) : null,
      gate_n: wall.n,
      gate_wall_p50_min: wall.p50_min,
      gate_wall_p90_min: wall.p90_min,
      gate_work_p50_min: work.p50_min,
      queue_entries_p50: percentile([...h.entries].sort((a, b) => a - b), 0.5),
      job_wait_p50_min: wait.p50_min,
      job_wait_p90_min: wait.p90_min,
    };
  }

  return {
    window: { from: input.window.from, to: input.window.to, hours: oneDecimal(hours) },
    land_to_merge: { direct: minStats(direct), car: minStats(car), train: minStats(train), fixer: minStats(fixer) },
    prs_merged: prsMerged,
    merges,
    merge_commits: mergeTimes.length,
    merges_per_hour: Math.round((prsMerged / hours) * 100) / 100,
    longest_no_merge: gap,
    zero_merge_hours: emptyHours,
    red_tip: { minutes: redMin, pct: oneDecimal((100 * redMin) / (hours * 60)), intervals: red },
    land: {
      started: landRuns.length,
      skipped,
      ran: ranRuns.length,
      cancelled: ranRuns.filter((r) => r.conclusion === "cancelled").length,
      retry_dispatches: retries,
      runs_per_merge: per(ranRuns.length),
      retries_per_merge: per(retries),
    },
    trains: {
      closed: closed.length,
      merged: count("merged"),
      red: redTrains.length,
      stale: count("stale"),
      unknown: count("unknown"),
      red_pct: closed.length ? oneDecimal((100 * redTrains.length) / closed.length) : null,
      red_prs: redTrains.map((t) => t.number).sort((a, b) => a - b),
    },
    hourly,
    car_green_to_board: input.ciInventoryError ? { error: input.ciInventoryError }
      : carGreenToBoard(prs, trains, carTrain, input.ciRuns, inWin),
    latent_red: latentReds({ prs, carTrain, fixers: mergedPrs.filter((m) => m.route === "fixer"), pagesRuns: input.pagesRuns, toMs }),
    runner_min: runnerMinutes(input, { inWin, ranRuns, routeOfRef, mergedPrs, prsMerged, trainsMerged: train.length }),
  };
}

// ---- cost rows (#7739 R1, #7905 m1) ----------------------------------------------------------------------------

/** A run's runner minutes: `run_min` when the reader already summed it, else the sum of its jobs' run time (skipped
 *  and unstarted jobs add nothing); null when neither is known. Pure. */
export function runMinutes(run) {
  if (Number.isFinite(run?.run_min)) return run.run_min;
  if (!Array.isArray(run?.jobs)) return null;
  let sum = 0, any = false;
  for (const j of run.jobs) {
    if (j.conclusion === "skipped") continue;
    const a = ms(j.started_at), b = ms(j.completed_at);
    if (a == null || b == null || b < a) continue;
    sum += b - a;
    any = true;
  }
  return any ? Math.round(sum / 6000) / 10 : null;
}

/** Sum a workflow's runs, estimating each unread one at the mean of the read runs of its class (#7739 estimated
 *  land.yml the same way). Pure. */
function sumRuns(runs, classOf = () => "all") {
  const known = new Map();
  for (const r of runs) {
    const m = runMinutes(r);
    if (m == null) continue;
    const k = known.get(classOf(r)) || known.set(classOf(r), { n: 0, sum: 0 }).get(classOf(r));
    k.n++; k.sum += m;
  }
  const all = [...known.values()].reduce((a, k) => ({ n: a.n + k.n, sum: a.sum + k.sum }), { n: 0, sum: 0 });
  let estimated = 0;
  const each = runs.map((r) => {
    const m = runMinutes(r);
    if (m != null) return m;
    const k = known.get(classOf(r)) || all;
    if (!k.n) return 0;
    estimated++;
    return k.sum / k.n;
  });
  return { each, runs: runs.length, estimated, min: oneDecimal(each.reduce((s, m) => s + m, 0)) };
}

/**
 * Runner minutes (sum of job run time) per merged PR, by workflow and by route (#7739 R1). ci.yml runs come from
 * `input.ciRuns` (`{head_branch, created_at, conclusion, run_min | jobs}`), pages.yml from `input.pagesRuns`, land.yml
 * from the runs that ran; each counts when it was CREATED in the window. A ci.yml run is charged to the route of the
 * merged PR whose head it ran on (train refs to `train`); a run on a head that did not merge in the window is `other`.
 * Per merged PR divides the TOTAL (ci + pages + land) by the PRs merged, as #7739 did (34,100 / 100 ≈ 341). Pure.
 */
function runnerMinutes(input, { inWin, ranRuns, routeOfRef, mergedPrs, prsMerged, trainsMerged }) {
  if (input.runnerError) return { error: input.runnerError };
  if (!Array.isArray(input.ciRuns)) return { error: "runner minutes: no ci.yml runs read" };
  const ciRuns = input.ciRuns.filter((r) => inWin(ms(r.created_at)));
  const routeOf = (r) => (isTrainRef(r.head_branch) ? "train" : routeOfRef.get(r.head_branch) || "other");
  const ci = sumRuns(ciRuns, (r) => (routeOf(r) === "train" ? "train" : "pr"));
  const pages = sumRuns((input.pagesRuns || []).filter((r) => inWin(ms(r.created_at))));
  const land = sumRuns(ranRuns);
  const total = oneDecimal(ci.min + pages.min + land.min);
  const byRoute = {};
  for (const k of ["direct", "fixer", "car", "train", "other"]) byRoute[k] = { runs: 0, min: 0 };
  ciRuns.forEach((r, i) => { const b = byRoute[routeOf(r)]; b.runs++; b.min += ci.each[i]; });
  const count = (route) => mergedPrs.filter((m) => m.route === route).length;
  for (const [k, b] of Object.entries(byRoute)) {
    b.min = oneDecimal(b.min);
    if (k === "train") {
      b.per_run = b.runs ? oneDecimal(b.min / b.runs) : null;
      b.per_car = count("car") ? oneDecimal(b.min / count("car")) : null;
      b.trains_merged = trainsMerged;
    } else if (k !== "other") {
      b.prs = count(k);
      b.per_pr = b.prs ? oneDecimal(b.min / b.prs) : null;
    }
  }
  const wf = (s) => ({ runs: s.runs, estimated: s.estimated, min: s.min });
  return {
    total,
    per_merged_pr: prsMerged ? oneDecimal(total / prsMerged) : null,
    by_workflow: { ci: wf(ci), pages: wf(pages), land: wf(land) },
    ci_by_route: byRoute,
  };
}

/**
 * Car green → first boarding (#7739 B2): for each car of a train merged in the window, max(its last `land` label,
 * its last green ci.yml run before boarding) → the creation of the FIRST train that listed it (merged or not).
 * The green time is `green_at` when the input pins it, else the newest successful `ciRuns` run on the car's head
 * that finished by then. A car with no green read is counted in `no_green` and measured from its land label. Pure.
 */
function carGreenToBoard(prs, trains, carTrain, ciRuns, inWin) {
  const firstBoard = new Map();
  for (const t of trains) {
    const at = ms(t.created_at);
    if (at == null) continue;
    for (const c of t.cars || []) if (!firstBoard.has(Number(c)) || at < firstBoard.get(Number(c))) firstBoard.set(Number(c), at);
  }
  const greens = new Map();
  for (const r of ciRuns || []) {
    if (r.conclusion !== "success" || ms(r.updated_at) == null) continue;
    (greens.get(r.head_branch) || greens.set(r.head_branch, []).get(r.head_branch)).push(ms(r.updated_at));
  }
  const out = [];
  let noGreen = 0;
  for (const p of prs) {
    const t = carTrain.get(p.number);
    if (!t || isTrainRef(p.head_ref) || !inWin(ms(t.merged_at))) continue;
    const board = firstBoard.get(p.number);
    if (board == null) continue;
    let green = ms(p.green_at);
    if (green == null) {
      const before = (greens.get(p.head_ref) || []).filter((g) => g <= board);
      green = before.length ? Math.max(...before) : null;
    }
    if (green == null) noGreen++;
    const land = ms(p.land_at);
    const start = Math.max(land ?? -Infinity, green ?? -Infinity);
    if (Number.isFinite(start)) out.push(minutes(start, board));
  }
  return { ...minStats(out), no_green: noGreen };
}

/** A fixer's named commits: `#N` PR numbers and 7–40 hex shas (with a letter, so a bare number is not a sha). */
export function namedRefs(text) {
  const s = String(text || "");
  const prs = [...s.matchAll(/(?<![\w/])#(\d{2,6})\b/g)].map((m) => Number(m[1]));
  const shas = [...s.matchAll(/\b[0-9a-f]{7,40}\b/g)].map((m) => m[0]).filter((h) => /[a-f]/.test(h) && /\d/.test(h));
  return { prs: [...new Set(prs)], shas: [...new Set(shas)] };
}

/**
 * Latent-red age (#7739 R1, B1b): for each fixer merged in the window, the red interval it ended (the newest one that
 * opened before its merge) and the merge time of the commit it NAMES (`names`: `#N` or a sha, from its title and body)
 * → the red's start. Several names: the earliest merge before the red. A PR that merged as a car takes its train's
 * merge. A fixer that names no merged commit is counted in `unnamed`. Pure.
 */
function latentReds({ prs, carTrain, fixers, pagesRuns, toMs }) {
  const byNumber = new Map(prs.map((p) => [p.number, p]));
  const mergeOf = (p) => (p ? ms(carTrain.get(p.number)?.merged_at ?? p.merged_at) : null);
  const reds = redTipIntervals(pagesRuns, 0, toMs);
  const rows = [];
  let unnamed = 0;
  for (const { p, mergedAt } of fixers) {
    const red = reds.filter((r) => ms(r.from) <= mergedAt).at(-1);
    if (!red) continue;
    const redAt = ms(red.from);
    const n = namedRefs(Array.isArray(p.names) ? p.names.join(" ") : p.names);
    const cands = [];
    for (const num of n.prs) if (num !== p.number && mergeOf(byNumber.get(num)) != null) cands.push({ culprit: `#${num}`, at: mergeOf(byNumber.get(num)) });
    for (const sha of n.shas) {
      const q = prs.find((x) => x.merge_commit_sha && x.merge_commit_sha.startsWith(sha) && x.merged_at);
      if (q) cands.push({ culprit: sha.slice(0, 8), at: mergeOf(q) });
    }
    const best = cands.filter((c) => c.at <= redAt).sort((a, b) => a.at - b.at)[0];
    if (!best) { unnamed++; continue; }
    rows.push({ fixer: p.number, culprit: best.culprit, culprit_merged_at: new Date(best.at).toISOString().slice(0, 16) + "Z", red_at: red.from, red_sha: red.sha, age_min: minutes(best.at, redAt) });
  }
  return { ...minStats(rows.map((r) => r.age_min)), unnamed, rows };
}

function getRatchet(dash, r) {
  if (r.family) {
    const row = dash.families?.[r.family];
    return { n: row?.n ?? 0, value: row?.p50_s ?? null };
  }
  if (r.field === "fast") return { n: dash.runs?.fast_tier_n ?? 0, value: dash.runs?.fast_tier_p50_s ?? null };
  if (r.field === "live") return { n: dash.deploy?.n ?? 0, value: dash.deploy?.push_to_live_p50_s ?? null };
  return { n: 0, value: null };
}

/** Nightly-only. Under n_min the row is skipped, not failed. */
export function checkTimeRatchets(dash, ratchets = TIME_RATCHETS) {
  const violations = [];
  const skipped = [];
  for (const r of ratchets) {
    const { n, value } = getRatchet(dash, r);
    if (n < r.n_min || value == null) {
      skipped.push({ id: r.id, n });
      continue;
    }
    if (value > r.ceilingSec) violations.push({ id: r.id, value, ceilingSec: r.ceilingSec, n });
  }
  return { ok: violations.length === 0, violations, skipped };
}

function minLabel(sec) {
  if (sec == null) return "n/a";
  return `${(sec / 60).toFixed(1)} min`;
}

const mins = (v) => (v == null ? "n/a" : `${v} min`);

/** The #7739 R1 cost rows of the merge-path section: fixer route, car green → first board, latent-red age, runner
 *  minutes per merged PR. Pure. */
export function costLines(mp) {
  const out = [];
  const f = mp.land_to_merge?.fixer;
  if (f?.n) out.push(`- Fixer PRs (\`deploy:red\`, D-039; not in Direct PR above): ${f.n}, land → merge p50 ${mins(f.p50_min)}, max ${mins(f.max_min)}.`);
  const g = mp.car_green_to_board;
  if (g?.error) out.push(`- Car green → first board: not measured: ${g.error}.`);
  else if (g) out.push(`- Car green → first board (max(land, last green ci.yml) → the first train that listed it): n ${g.n}, p50 ${mins(g.p50_min)}, p90 ${mins(g.p90_min)}, max ${mins(g.max_min)}${g.no_green ? `; ${g.no_green} with no green read (from land)` : ""}.`);
  const lr = mp.latent_red;
  if (lr) out.push(`- Latent red (merge of the commit a fixer names → the red it fixed): ${lr.n ? `n ${lr.n}, p50 ${mins(lr.p50_min)}, max ${mins(lr.max_min)}: ${lr.rows.map((r) => `#${r.fixer} names ${r.culprit} (${r.culprit_merged_at}) → red ${r.red_at} ${r.red_sha}, ${mins(r.age_min)}`).join("; ")}` : "none measured"}${lr.unnamed ? `; ${lr.unnamed} fixer(s) named no merged commit` : ""}.`);
  const r = mp.runner_min;
  if (r?.error) out.push(`- Runner minutes: not measured: ${r.error}.`);
  else if (r) {
    const w = r.by_workflow, c = r.ci_by_route;
    const est = (x) => (x.estimated ? `, ${x.estimated} estimated` : "");
    out.push(`- Runner minutes (sum of job run time, runs created in the window): ${r.total} min, **${r.per_merged_pr ?? "n/a"} per merged PR** (ci.yml ${w.ci.min} in ${w.ci.runs} runs${est(w.ci)}; pages.yml ${w.pages.min} in ${w.pages.runs}${est(w.pages)}; land.yml ${w.land.min} in ${w.land.runs}${est(w.land)}).`);
    out.push(`- ci.yml by route: direct ${c.direct.min} (${c.direct.per_pr ?? "n/a"} per PR), fixer ${c.fixer.min}, car ${c.car.min} (${c.car.per_pr ?? "n/a"} per car), train ${c.train.min} in ${c.train.runs} runs (${c.train.per_run ?? "n/a"} per run, ${c.train.per_car ?? "n/a"} per car), other ${c.other.min} (heads not merged in the window).`);
  }
  return out;
}

/** The merge-path section of the markdown twin. Pure. */
export function formatMergePath(mp) {
  const lines = ["## Merge path", ""];
  if (mp.error) return [...lines, `Not measured: ${mp.error}`, ""];
  const l = mp.land_to_merge, t = mp.trains, land = mp.land;
  lines.push(`Window ${mp.window.from} → ${mp.window.to} (${mp.window.hours} h). Land → merge is the last \`labeled: land\` event to the merge; a train car's merge is its train's; a train PR's is created → merged.`);
  lines.push("");
  lines.push("| Route | n | p50 | p90 | max |");
  lines.push("|---|---:|---:|---:|---:|");
  for (const [name, r] of [["Direct PR", l.direct], ["Train car", l.car], ["Train PR", l.train]]) {
    lines.push(`| ${name} | ${r.n} | ${mins(r.p50_min)} | ${mins(r.p90_min)} | ${mins(r.max_min)} |`);
  }
  lines.push("");
  lines.push(`- Merges: ${mp.prs_merged} PRs (${mp.merges_per_hour}/h) plus ${mp.merges - mp.prs_merged} train PRs, in ${mp.merge_commits} merge commits; ${mp.zero_merge_hours} clock-hours with none; longest gap ${mins(mp.longest_no_merge.min)} (${mp.longest_no_merge.from} → ${mp.longest_no_merge.to}).`);
  lines.push(`- Red tip (newest pages.yml run code-red; publish-platform failures and cancelled runs excluded, as the \`base\` row): ${mins(mp.red_tip.minutes)}, ${mp.red_tip.pct}% of the window, ${mp.red_tip.intervals.length} interval(s)${mp.red_tip.intervals.length ? ": " + mp.red_tip.intervals.map((r) => `${r.from}→${r.to} ${r.sha}`).join(", ") : ""}.`);
  lines.push(`- land.yml: ${land.started} started, ${land.skipped} skipped, ${land.ran} ran (${land.runs_per_merge} per merge), ${land.cancelled} cancelled, ${land.retry_dispatches} \`Land retry\` dispatches (${land.retries_per_merge} per merge).`);
  lines.push(`- Trains closed: ${t.closed}: ${t.merged} merged, ${t.red} red and halved (${t.red_pct ?? "n/a"}%), ${t.stale} stale, ${t.unknown} unknown${t.red_prs.length ? ` (red: ${t.red_prs.map((n) => `#${n}`).join(", ")})` : ""}.`);
  lines.push(...costLines(mp));
  lines.push("");
  const hours = Object.entries(mp.hourly);
  if (hours.length) {
    lines.push("### Land chain by hour (#7517 phase 0)");
    lines.push("");
    lines.push("Gate runs are land.yml runs that started a `land-gate` job: wall is created → updated, work is the sum of their jobs' run time, queue entries are the jobs that ran.");
    lines.push("");
    lines.push("| Hour | merges | land runs | per merge | gate runs | gate wall p50 / p90 | work p50 | queue entries | job wait p50 / p90 |");
    lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (const [k, h] of hours) {
      lines.push(`| ${k} | ${h.merges} | ${h.land_runs} | ${h.land_runs_per_merge ?? "n/a"} | ${h.gate_n} | ${mins(h.gate_wall_p50_min)} / ${mins(h.gate_wall_p90_min)} | ${mins(h.gate_work_p50_min)} | ${h.queue_entries_p50 ?? "n/a"} | ${mins(h.job_wait_p50_min)} / ${mins(h.job_wait_p90_min)} |`);
    }
    lines.push("");
  }
  return lines;
}

/** Markdown twin of the JSON, plus the 2026-09-16 comparison when `baseline` is set. */
export function formatMarkdown(dash, { baseline = false } = {}) {
  const lines = [];
  lines.push("# Process dashboard");
  lines.push("");
  lines.push(`Generated ${dash.generated}. ci.yml runs in the window: ${dash.window.runs} (${dash.window.from} → ${dash.window.to}).`);
  lines.push("Job percentiles use runs that finished success or failure. Cancelled jobs are counted and left out of the percentile. A family row is the slowest matrix cell of that family in each run; a bare rollup counts only when no cell ran. Tier walls are workflow updated_at minus run_started_at (queue plus jobs). A run that only printed the draft-skip notice is in neither tier.");
  lines.push("");
  lines.push("## Jobs");
  lines.push("");
  lines.push("| Job | n | p50 | p90 | max | fail | cancelled |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const [name, row] of Object.entries(dash.jobs)) {
    if (!row.n) continue;
    const fam = familyOf(name);
    if (fam === "Selected specs (change-aware gate)" && name !== fam) continue;
    lines.push(`| ${name} | ${row.n} | ${minLabel(row.p50_s)} | ${minLabel(row.p90_s)} | ${minLabel(row.max_s)} | ${row.fail} | ${row.cancelled} |`);
  }
  lines.push("");
  lines.push("## Families");
  lines.push("");
  lines.push("| Family | n | p50 | p90 | max |");
  lines.push("|---|---:|---:|---:|---:|");
  for (const [name, row] of Object.entries(dash.families)) {
    lines.push(`| ${name} | ${row.n} | ${minLabel(row.p50_s)} | ${minLabel(row.p90_s)} | ${minLabel(row.max_s)} |`);
  }
  lines.push("");
  lines.push("## Runs and deploy");
  lines.push("");
  const r = dash.runs, d = dash.deploy;
  lines.push(`- ci.yml runs: ${r.n}; cancelled ${r.cancelled_pct}%; re-gated SHAs ${r.regated_shas} (${r.regated_runs} extra runs).`);
  lines.push(`- Fast tier (no smoke, geometry sweep, or selected-specs job ran): n=${r.fast_tier_n}, p50 ${minLabel(r.fast_tier_p50_s)}, p90 ${minLabel(r.fast_tier_p90_s)}.`);
  lines.push(`- Full tier: n=${r.full_tier_n}, p50 ${minLabel(r.full_tier_p50_s)}, p90 ${minLabel(r.full_tier_p90_s)}.`);
  lines.push(`- Deploy push→live (successful pages.yml on ${DEPLOY_BRANCH}): n=${d.n}, p50 ${minLabel(d.push_to_live_p50_s)}, p90 ${minLabel(d.p90_s)}; superseded (cancelled) ${d.superseded}.`);
  lines.push(`- DORA: deploy freq ${dash.dora.deploy_freq_per_day}/day, lead time p50 ${minLabel(dash.dora.lead_time_p50_s)}, change-fail ${dash.dora.change_fail_pct}%, MTTR p50 ${minLabel(dash.dora.mttr_p50_s)}.`);
  lines.push("");
  if (dash.merge_path) lines.push(...formatMergePath(dash.merge_path));
  if (baseline) {
    const node = dash.families["Pure-node unit suites"];
    const smoke = dash.families["Smoke (page boots, __apex responds)"];
    lines.push("## Compared with 2026-09-16");
    lines.push("");
    lines.push(`Source of the earlier column: ${BASELINE_2026_09_16.source}. The speed-up plan's item 14 aimed at ≈ 8 min median push-to-live (from ≈ 14).`);
    lines.push("The ci.yml sample is the newest 60 completed runs on every branch. The pages.yml sample is the newest 60 completed runs on the deploy branch. When those runs fall in one afternoon, deploy frequency per day is that afternoon spread over the span, not a monthly rate, and a cancelled pages run is a train the next push replaced.");
    lines.push("");
    lines.push("| Step | 2026-09-16 | This window |");
    lines.push("|---|---|---|");
    lines.push(`| CI node-suites | ${BASELINE_2026_09_16.nodeSuites} | slowest slice per run p50 ${minLabel(node?.p50_s)} (n=${node?.n ?? 0}) |`);
    const selected = dash.families["Selected specs (change-aware gate)"];
    lines.push(`| CI smoke, slowest shard | ${BASELINE_2026_09_16.smoke} | p50 ${minLabel(smoke?.p50_s)}, p90 ${minLabel(smoke?.p90_s)} (n=${smoke?.n ?? 0}) |`);
    lines.push(`| CI selected, slowest shard | agent-view 22–40 min; wake-lock 18.6 min | p50 ${minLabel(selected?.p50_s)}, p90 ${minLabel(selected?.p90_s)} (n=${selected?.n ?? 0}) |`);
    lines.push(`| Full tier wall | ${BASELINE_2026_09_16.fullTier} | p50 ${minLabel(r.full_tier_p50_s)}, p90 ${minLabel(r.full_tier_p90_s)} (n=${r.full_tier_n}) |`);
    lines.push(`| Push → live | ${BASELINE_2026_09_16.pushToLive} | p50 ${minLabel(d.push_to_live_p50_s)}, p90 ${minLabel(d.p90_s)} (n=${d.n}) |`);
    lines.push(`| Same-SHA re-gate | ${BASELINE_2026_09_16.regate} | ${r.regated_runs} of ${r.n} runs (${r.n ? oneDecimal(100 * r.regated_runs / r.n) : "n/a"}%), ${r.regated_shas} SHAs |`);
    lines.push(`| Cancelled ci.yml runs | ${BASELINE_2026_09_16.cancelled} | ${r.cancelled_pct}% of ${r.n} |`);
    lines.push("");
  }
  lines.push(dash.notes[0]);
  lines.push("");
  return lines.join("\n");
}

/**
 * GET JSON with bounded retries on 429/5xx (process-dashboard 2026-10-21:
 * bare `jobs?per_page=100` answered 502 and killed the nightly with no retry).
 * @param {string} url
 * @param {string} token
 * @param {{ retries?: number }} [opts]
 */
export async function ghJson(url, token, { retries = 3 } = {}) {
  const res = await retryingFetch(url, { headers: githubHeaders(token, { userAgent: "apex-process-dashboard" }) }, {
    fetch: _fetch, delay: _delay,
    delaysMs: Array.from({ length: Math.max(0, retries) }, (_, a) => Math.min(8_000, 400 * 2 ** a)),
    retryStatus: (code) => TRANSIENT_HTTP.has(code),
    retryError: (err) => TRANSIENT_NET_ERROR.test(String(err?.message || err)),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status} ${url} ${body.slice(0, 200)}`);
  }
  return res.json();
}

function slimRun(r) {
  return {
    id: r.id,
    head_sha: r.head_sha,
    event: r.event,
    status: r.status,
    conclusion: r.conclusion,
    run_attempt: r.run_attempt,
    run_started_at: r.run_started_at,
    updated_at: r.updated_at,
    head_branch: r.head_branch,
    path: r.path,
  };
}

function slimJob(j) {
  return {
    name: j.name,
    started_at: j.started_at,
    completed_at: j.completed_at,
    conclusion: j.conclusion,
    steps: (j.steps || []).map((s) => ({
      name: s.name,
      started_at: s.started_at,
      completed_at: s.completed_at,
      conclusion: s.conclusion,
    })),
  };
}

async function listRuns(token, workflow, { limit, branch }) {
  const runs = [];
  for (let page = 1; runs.length < limit && page <= 5; page++) {
    const q = new URLSearchParams({ per_page: "100", page: String(page), status: "completed" });
    if (branch) q.set("branch", branch);
    const data = await ghJson(`${API}/actions/workflows/${workflow}/runs?${q}`, token);
    const batch = data.workflow_runs || [];
    if (!batch.length) break;
    for (const r of batch) {
      runs.push(slimRun(r));
      if (runs.length >= limit) break;
    }
    if (batch.length < 100) break;
  }
  return runs;
}

/** How many runs' jobs are read at once (#9371: the serial read made the nightly's Reduce step 425 s). Kept low:
 *  GitHub's secondary rate limit refuses bursts of concurrent requests from one token. */
export const FETCH_CONCURRENCY = 6;

/** `fn` over `items`, at most `limit` at a time; results in input order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** Attach slim jobs to each run, paging JOBS_PAGE at a time (#2233); FETCH_CONCURRENCY runs at once (#9371). */
export async function attachJobs(token, runs) {
  await mapLimit(runs, FETCH_CONCURRENCY, async (run) => {
    const jobs = [];
    for (let page = 1; page <= MAX_JOB_PAGES; page++) {
      const data = await ghJson(
        `${API}/actions/runs/${run.id}/jobs?per_page=${JOBS_PAGE}&page=${page}`,
        token,
      );
      const batch = data.jobs || [];
      for (const j of batch) jobs.push(slimJob(j));
      if (batch.length < JOBS_PAGE) break;
      if (data.total_count != null && jobs.length >= data.total_count) break;
    }
    run.jobs = jobs;
  });
  return runs;
}

// ---- run cache (#9371) ------------------------------------------------------------------------------------
//
// A completed run's jobs do not change until it is re-run, and a re-run moves its `updated_at`. The nightly used to
// re-read the jobs of every run in its window (60 ci.yml runs, ~80 more for runner minutes, ~200 land.yml runs);
// now the JSON it publishes carries `run_cache`, and the next night reads only the runs that entry does not hold at
// the same `updated_at`. The cache keeps exactly what the reducers read, so a reuse reduces to the same output as a
// full re-read: per ci.yml job its name, conclusion and whole-second run time (`secs` rounds to the second) and per
// step its name and whole-second run time (steps with no time are dropped: the reducer skips them), names interned;
// the run's exact `run_min` (runMinutes sums milliseconds); land.yml slim jobs verbatim. It holds only the runs of
// the window it was written for, so it does not grow.

export const RUN_CACHE_VERSION = 1;
const EPOCH_ISO = new Date(0).toISOString();
const atSec = (s) => new Date(s * 1000).toISOString();

/** Slim ci.yml jobs → `[name, conclusion, sec|null, [stepName, sec, …]]` rows over the shared `intern` table. */
function packJobs(jobs, intern) {
  return jobs.map((j) => {
    const steps = [];
    for (const s of j.steps || []) {
      const sd = secs(s.started_at, s.completed_at);
      if (sd == null || !s.name) continue;
      steps.push(intern(s.name), sd);
    }
    return [intern(j.name || "(unnamed)"), j.conclusion ?? null, secs(j.started_at, j.completed_at), steps];
  });
}

/** The inverse of packJobs, with times on the epoch: every `secs()` the reducer takes reads back the same. */
function unpackJobs(rows, names) {
  return rows.map(([n, conclusion, sec, steps]) => {
    const out = [];
    for (let i = 0; i + 1 < steps.length; i += 2) {
      out.push({ name: names[steps[i]], started_at: EPOCH_ISO, completed_at: atSec(steps[i + 1]) });
    }
    return {
      name: names[n], conclusion,
      started_at: sec == null ? null : EPOCH_ISO,
      completed_at: sec == null ? null : atSec(sec),
      steps: out,
    };
  });
}

/** Open the cache a previous dashboard JSON carries (null or another version: an empty cache, a full read). */
export function openRunCache(prior) {
  const rc = prior?.run_cache;
  const prev = { ci: new Map(), land: new Map() };
  if (rc?.v === RUN_CACHE_VERSION && Array.isArray(rc.names)) {
    for (const [id, e] of Object.entries(rc.ci || {})) {
      prev.ci.set(String(id), { ...e, ...(Array.isArray(e.jobs) ? { jobs: unpackJobs(e.jobs, rc.names) } : {}) });
    }
    for (const [id, e] of Object.entries(rc.land || {})) prev.land.set(String(id), e);
  }
  return { prev, next: { ci: new Map(), land: new Map() } };
}

/** The entry `prev` holds for this run at its current `updated_at`, else null. */
function cached(map, run) {
  const e = map.get(String(run.id));
  return e && e.u === run.updated_at ? e : null;
}

/** The `run_cache` a dashboard JSON carries: this window's runs only, ids ascending, one names table. */
export function packRunCache(cache) {
  const names = [], index = new Map();
  const intern = (s) => {
    if (!index.has(s)) { index.set(s, names.length); names.push(s); }
    return index.get(s);
  };
  const byId = (m) => [...m.entries()].sort((a, b) => Number(a[0]) - Number(b[0]));
  const ci = {}, land = {};
  for (const [id, e] of byId(cache.next.ci)) {
    ci[id] = { u: e.u, run_min: e.run_min ?? null, ...(e.jobs ? { jobs: packJobs(e.jobs, intern) } : {}) };
  }
  for (const [id, e] of byId(cache.next.land)) land[id] = { u: e.u, jobs: e.jobs };
  return { v: RUN_CACHE_VERSION, names, ci, land };
}

/** ci.yml runs' slim jobs (with steps) and `run_min`: from the cache when it holds the run, else read. */
async function ciJobsCached(token, runs, cache) {
  const miss = [];
  for (const run of runs) {
    const hit = cache.next.ci.get(String(run.id))?.jobs ? cache.next.ci.get(String(run.id)) : cached(cache.prev.ci, run);
    if (hit?.jobs) {
      run.jobs = hit.jobs;
      cache.next.ci.set(String(run.id), { u: run.updated_at, jobs: hit.jobs, run_min: hit.run_min ?? null });
    } else miss.push(run);
  }
  await attachJobs(token, miss);
  for (const run of miss) {
    cache.next.ci.set(String(run.id), { u: run.updated_at, jobs: run.jobs, run_min: runMinutes({ jobs: run.jobs }) });
  }
}

/** Serialize a dashboard: the readable rows pretty-printed as before, each `run_cache` entry on one line. */
export function serializeDashboard(dash) {
  const { run_cache: rc, ...rest } = dash;
  const text = JSON.stringify(rest, null, 2);
  if (!rc) return text + "\n";
  const block = (obj) => "{" + Object.entries(obj).map(([k, v]) => `\n      ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",") + "\n    }";
  const rows = [`"v": ${rc.v}`, `"names": ${JSON.stringify(rc.names)}`, `"ci": ${block(rc.ci)}`, `"land": ${block(rc.land)}`];
  return `${text.slice(0, -2)},\n  "run_cache": {\n    ${rows.join(",\n    ")}\n  }\n}\n`;
}

/** The dashboard JSON the last nightly published on `metrics` (raw contents; >1 MB is fine). null when absent. */
export async function readPriorDashboard(token) {
  const headers = { ...githubHeaders(token, { userAgent: "apex-process-dashboard" }), Accept: "application/vnd.github.raw+json" };
  const url = `${API}/contents/process-dashboard.json?ref=${METRICS_BRANCH}`;
  const res = await retryingFetch(url, { headers }, {
    fetch: _fetch, delay: _delay, delaysMs: [400, 800, 1600],
    retryStatus: (code) => TRANSIENT_HTTP.has(code),
    retryError: (err) => TRANSIENT_NET_ERROR.test(String(err?.message || err)),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return JSON.parse(await res.text());
}

/** Merge-path window (hours) and how many of the newest land.yml runs that ran get their jobs read (#7517 phase 0).
 *  The nightly's GITHUB_TOKEN has 1000 requests an hour: ≈1 per merged PR (its events), ≈1 per 100 land runs,
 *  1 per land run read here, plus the ci.yml jobs above, so the cap keeps the whole job under that. */
export const MERGE_PATH_HOURS = 72;
export const LAND_JOB_RUNS = 200;
/** How many of the window's newest ci.yml runs get their jobs read for runner minutes (#7739 R1); ≈4 requests each. */
export const RUNNER_JOB_RUNS = 80;

async function pagedRuns(token, workflow, params, maxPages) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const q = new URLSearchParams({ per_page: "100", page: String(page), ...params });
    const batch = (await ghJson(`${API}/actions/workflows/${workflow}/runs?${q}`, token)).workflow_runs || [];
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

const RUN_PAGE_SIZE = 100;
const RUN_SEARCH_LIMIT = 1_000;
// Count list pages, separately from job-detail sampling. A saturated search
// often needs only its first page to establish that it must be subdivided.
const RUN_INVENTORY_PAGE_BUDGET = 80;

/** GitHub caps a filtered run search at 1,000 rows even when total_count is
 * larger. Partition by whole seconds and credit only complete subranges. */
async function workflowRunInventory(token, workflow, fromMs, toMs, pageBudget) {
  const iso = (second) => new Date(second * 1000).toISOString().replace(".000Z", "Z");
  let pages = 0;
  const runs = new Map();

  async function readRange(from, to) {
    const created = `${iso(from)}..${iso(to)}`;
    const incomplete = (why) => new Error(`${workflow} inventory incomplete (${created}): ${why}`);
    const rows = new Map();
    let expected;
    for (let page = 1; page <= RUN_SEARCH_LIMIT / RUN_PAGE_SIZE; page++) {
      if (pages >= pageBudget) throw incomplete(`metadata page budget (${pageBudget}) exhausted`);
      pages++;
      const q = new URLSearchParams({ per_page: String(RUN_PAGE_SIZE), page: String(page), created });
      const { workflow_runs: batch, total_count: total } = (await ghJson(`${API}/actions/workflows/${workflow}/runs?${q}`, token)) ?? {};
      if (!Array.isArray(batch) || batch.length > RUN_PAGE_SIZE || !Number.isInteger(total) || total < batch.length)
        throw incomplete(`invalid run list or count on page ${page}`);
      if (total > RUN_SEARCH_LIMIT) break;
      expected ??= total;
      if (expected !== total) throw incomplete(`run count changed on page ${page}`);
      for (const run of batch) {
        const second = Math.floor(Date.parse(run?.created_at) / 1000);
        if (!Number.isSafeInteger(run?.id) || !(second >= from && second <= to))
          throw incomplete(`invalid run ID or creation time on page ${page}`);
        rows.set(run.id, run);
      }
      if (batch.length < RUN_PAGE_SIZE) {
        if (rows.size < expected) break;
        if (rows.size > expected) throw incomplete(`received more distinct runs than advertised on page ${page}`);
        for (const [id, run] of rows) runs.set(id, run);
        return;
      }
    }
    if (from === to) throw incomplete("a one-second range still exceeds retrievable results");
    const middle = Math.floor((from + to) / 2);
    await readRange(middle + 1, to);
    await readRange(from, middle);
  }

  await readRange(Math.floor(fromMs / 1000), Math.floor(toMs / 1000));
  return [...runs.values()].filter((run) => {
    const at = Date.parse(run.created_at);
    return at >= fromMs && at <= toMs;
  });
}

/** The last `labeled: land` event of a PR (issue events are oldest first). */
async function lastLandAt(token, number) {
  let at = null;
  for (let page = 1; page <= 3; page++) {
    const batch = await ghJson(`${API}/issues/${number}/events?per_page=100&page=${page}`, token);
    for (const e of batch || []) if (e?.event === "labeled" && e?.label?.name === "land") at = e.created_at;
    if (!Array.isArray(batch) || batch.length < 100) break;
  }
  return at;
}

/** Read the merge-path input for the last `hours`. Network; the reducer is reduceMergePath. */
export async function fetchMergePath(token, { hours = MERGE_PATH_HOURS, landJobRuns = LAND_JOB_RUNS, runnerJobRuns = RUNNER_JOB_RUNS, now = Date.now(), cache = openRunCache(null), runInventoryPageBudget = RUN_INVENTORY_PAGE_BUDGET } = {}) {
  const fromMs = now - hours * 3_600_000;
  const window = { from: new Date(fromMs).toISOString(), to: new Date(now).toISOString() };
  const prs = [];
  for (let page = 1; page <= 15; page++) {
    const q = new URLSearchParams({ state: "closed", base: DEPLOY_BRANCH, sort: "updated", direction: "desc", per_page: "100", page: String(page) });
    const batch = await ghJson(`${API}/pulls?${q}`, token);
    for (const p of batch || []) {
      if (ms(p.closed_at) < fromMs) continue;
      const train = isTrainRef(p.head?.ref);
      const slim = { number: p.number, head_ref: p.head?.ref || "", created_at: p.created_at, merged_at: p.merged_at, closed_at: p.closed_at, land_at: null };
      if (p.merge_commit_sha && p.merged_at) slim.merge_commit_sha = p.merge_commit_sha;
      // A fixer (D-039: merge-gate FIXER_LABEL) and the commits it names, for the latent-red row (#7739 R1).
      if (!train && (p.labels || []).some((l) => (typeof l === "string" ? l : l?.name) === "deploy:red")) {
        slim.fixer = true;
        slim.names = `${p.title || ""}\n${p.body || ""}`.slice(0, 20_000);
      }
      if (train) {
        slim.cars = (trainManifest(p.body)?.cars || []).map((c) => c.pr);
        slim.outcome = trainResult(p.body)?.outcome || null;
      }
      prs.push(slim);
    }
    if (!Array.isArray(batch) || batch.length < 100 || ms(batch[batch.length - 1]?.updated_at) < fromMs) break;
  }
  await mapLimit(prs.filter((p) => p.merged_at && !isTrainRef(p.head_ref)), FETCH_CONCURRENCY, async (p) => {
    p.land_at = await lastLandAt(token, p.number);
  });

  const landRuns = (await workflowRunInventory(token, "land.yml", fromMs, now, runInventoryPageBudget)).map((r) => ({
    id: r.id, created_at: r.created_at, updated_at: r.updated_at, conclusion: r.conclusion, title: r.display_title || r.name || "", event: r.event,
  }));
  const reading = landRuns.filter((r) => r.conclusion && r.conclusion !== "skipped")
    .sort((a, b) => ms(b.created_at) - ms(a.created_at)).slice(0, landJobRuns);
  await mapLimit(reading, FETCH_CONCURRENCY, async (run) => {
    const hit = cached(cache.prev.land, run);
    if (hit) run.jobs = hit.jobs;
    else {
      const data = await ghJson(`${API}/actions/runs/${run.id}/jobs?filter=latest&per_page=${JOBS_PAGE}`, token);
      run.jobs = (data.jobs || []).map((j) => ({ name: j.name, created_at: j.created_at, started_at: j.started_at, completed_at: j.completed_at, conclusion: j.conclusion }));
    }
    cache.next.land.set(String(run.id), { u: run.updated_at, jobs: run.jobs });
  });

  // A day before the window, so the state at its start is known.
  const dayBefore = fromMs - 86_400_000;
  const pagesFrom = `>=${new Date(dayBefore).toISOString().slice(0, 19)}Z`;
  const pagesRuns = (await pagedRuns(token, "pages.yml", { branch: DEPLOY_BRANCH, status: "completed", created: pagesFrom }, 5)).map((r) => ({
    id: r.id, head_sha: r.head_sha, created_at: r.created_at, updated_at: r.updated_at, conclusion: r.conclusion,
  }));
  // Every pages.yml run in the window is read once: its jobs give its runner minutes (#7739 R1); a failed run keeps
  // its steps for tipState. Runs from the day before stay jobless unless they failed.
  await mapLimit(pagesRuns, FETCH_CONCURRENCY, async (run) => {
    const failed = ["failure", "timed_out", "startup_failure"].includes(run.conclusion);
    const inWindow = ms(run.created_at) >= fromMs;
    if (!failed && !inWindow) return;
    const data = await ghJson(`${API}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, token);
    const jobs = data.jobs || [];
    if (inWindow) run.run_min = runMinutes({ jobs }) ?? 0;
    if (failed) run.jobs = jobs.map((j) => ({ name: j.name, conclusion: j.conclusion, steps: (j.steps || []).map((s) => ({ name: s.name, conclusion: s.conclusion })) }));
  });
  for (const run of reading) run.run_min = runMinutes(run);

  // ci.yml runs (#7739 R1): a day before the window too, so a car's last green before boarding is known. Only the
  // newest `runnerJobRuns` in the window get their jobs read (the token's 1000 requests an hour); the rest are
  // estimated at the mean of their class (runnerMinutes). A failed read names itself and leaves the other rows.
  let ciRuns = null, runnerError = null;
  try {
    ciRuns = (await workflowRunInventory(token, "ci.yml", dayBefore, now, runInventoryPageBudget)).map((r) => ({
      id: r.id, head_branch: r.head_branch || "", event: r.event, conclusion: r.conclusion, created_at: r.created_at, updated_at: r.updated_at,
    }));
    const read = ciRuns.filter((r) => r.conclusion && ms(r.created_at) >= fromMs)
      .sort((a, b) => ms(b.created_at) - ms(a.created_at)).slice(0, runnerJobRuns);
    // A run the dashboard rows read tonight, or the cache holds at this updated_at, is not read again (#9371).
    const miss = [];
    for (const run of read) {
      const hit = cache.next.ci.get(String(run.id)) || cached(cache.prev.ci, run);
      if (hit && "run_min" in hit) {
        run.run_min = hit.run_min;
        if (!cache.next.ci.has(String(run.id))) cache.next.ci.set(String(run.id), { u: run.updated_at, run_min: hit.run_min });
      } else miss.push(run);
    }
    await attachJobs(token, miss);
    for (const run of miss) {
      run.run_min = runMinutes(run);
      delete run.jobs;
      cache.next.ci.set(String(run.id), { u: run.updated_at, run_min: run.run_min });
    }
  } catch (e) {
    runnerError = `ci.yml runs not read: ${String(e?.message || e).slice(0, 200)}`;
  }
  return {
    window, prs, landRuns, pagesRuns, ciRuns,
    ...(runnerError ? { runnerError, ...(!ciRuns ? { ciInventoryError: runnerError } : {}) } : {}),
  };
}

/** `prior`: the last published dashboard JSON; its `run_cache` spares the runs it holds (#9371). The result carries
 *  this window's `run_cache` for the next night. */
export async function fetchDashboard({ runs = 60, token, generated, mergePath = true, prior = null, now } = {}) {
  const cache = openRunCache(prior);
  const ciRuns = await listRuns(token, "ci.yml", { limit: runs });
  await ciJobsCached(token, ciRuns, cache);
  const pagesRuns = await listRuns(token, "pages.yml", { limit: runs, branch: DEPLOY_BRANCH });
  // The merge path is a second read; its failure (a 403 on a missing scope, the hourly limit) leaves the
  // CI rows standing and names itself in merge_path.error.
  let mp;
  if (mergePath) {
    try { mp = await fetchMergePath(token, { cache, ...(now != null ? { now } : {}) }); } catch (e) { mp = { error: `merge path not read: ${String(e?.message || e).slice(0, 200)}` }; }
  }
  return { ...reduceDashboard({ ciRuns, pagesRuns, generated, mergePath: mp }), run_cache: packRunCache(cache) };
}

function arg(name, argv) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

async function main(argv) {
  if (argv.includes("--help")) {
    console.log("process-dashboard.mjs --runs 60 [--prior <json> | --no-prior] --out <json> --md <md> | --fixture <json> --json | --check <json>");
    return;
  }
  if (argv.includes("--check")) {
    const file = arg("--check", argv);
    const dash = JSON.parse(fs.readFileSync(file, "utf8"));
    const result = checkTimeRatchets(dash);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exit(1);
    return;
  }
  let dash;
  if (argv.includes("--fixture")) {
    const raw = JSON.parse(fs.readFileSync(arg("--fixture", argv), "utf8"));
    dash = reduceDashboard(raw);
  } else {
    const token = githubToken();
    if (!token) {
      console.error(NO_TOKEN_HINT);
      process.exit(2);
    }
    const runs = Number(arg("--runs", argv) || 60);
    // The last nightly's JSON (#9371): --prior <file>, else the metrics branch; --no-prior reads every run.
    let prior = null;
    if (!argv.includes("--no-prior")) {
      try {
        prior = argv.includes("--prior") ? JSON.parse(fs.readFileSync(arg("--prior", argv), "utf8")) : await readPriorDashboard(token);
      } catch (e) {
        console.error(`process-dashboard: no prior run cache (${String(e?.message || e).slice(0, 200)}); reading every run`);
      }
    }
    dash = await fetchDashboard({ runs, token, mergePath: !argv.includes("--no-merge-path"), prior });
    const kept = dash.run_cache ? Object.keys(dash.run_cache.ci).length : 0;
    console.error(`process-dashboard: run cache ${prior?.run_cache ? "reused" : "empty"}; ${kept} ci.yml runs cached for the next night`);
  }
  const text = serializeDashboard(dash);
  const out = arg("--out", argv);
  if (out) fs.writeFileSync(out, text);
  if (argv.includes("--json") || !out) process.stdout.write(text);
  const md = arg("--md", argv);
  if (md) fs.writeFileSync(md, formatMarkdown(dash, { baseline: argv.includes("--baseline") }));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
