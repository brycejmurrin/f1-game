#!/usr/bin/env node
// token-burn.mjs — read Land's `github token: core.used=… core.remaining=…` lines per UTC hour and per event (#9713).
// @doc Land's GITHUB_TOKEN core.used lines per UTC hour (peak, low remaining) and per event (a step estimate).
// No @skill: no skill routes here; an operator runs it by hand, and tests/unit/token-burn.test.mjs is its only caller (#10479).
//
//   node tools/ci/token-burn.mjs                                   # the last 24 h of Land runs, at most 300 logs read
//   node tools/ci/token-burn.mjs --since 2026-12-09T05:43:42Z --max 300
//   node tools/ci/token-burn.mjs --hours 2 --json
//
// Why (#9633 Measure, #9659 Gate, #9658): PR #9655 makes Land's `resolve` job print one line on every gated event,
// `github token: core.used=<n> core.remaining=<n>` (.github/workflows/land.yml, the MEASURE comment). This is the one
// reader for it, so nobody hand-loops over hundreds of job logs. The runs list gives each run's event and created_at;
// one jobs call per sampled run finds the `resolve` job, and its log is read through ci-watch.mjs's jobLog.
// The step table is an ESTIMATE: the used delta between consecutive samples in one UTC hour counts every
// GITHUB_TOKEN call made between them (other workflows, skipped runs), not only the later run's own.
// Read-only, on the caller's own token (never GITHUB_TOKEN). Exit: 0 read, 2 usage, 3 a list or log read failed.
import { pathToFileURL } from "node:url";
import { api, jobLog, jobLogWhy, logTextOf } from "./ci-watch.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--hours", "--since", "--max", "--json", "--help"];
const USAGE = "usage: node tools/ci/token-burn.mjs [--hours <n> | --since <ISO>] [--max <n>] [--json]\n" +
  "  --hours <n>    the window: Land runs created in the last n hours (default 24)\n" +
  "  --since <ISO>  the window starts here instead (e.g. 2026-12-09T05:43:42Z)\n" +
  "  --max <n>      at most n resolve logs read, sampled evenly across the window (default 300)\n" +
  "  --json         json keys: { window: { since, until, hours }, runs, read, skipped, noLine, errors,\n" +
  "                 hourly: [{ hour, samples, peakUsed, lowRemaining, events }], events: [{ event, steps, meanStep, maxStep }] }\n" +
  "exit: 0 read, 2 usage, 3 a list or log read failed";

const LINE = /github token: core\.used=(\d+)(?:\s+core\.remaining=(\d+))?/;
const STAMP = /^﻿?(\d{4}-\d\d-\d\dT[\d:.]+Z)\s/;
const MAX_PAGES = 10; // the filtered runs list stops at 1000 results

/** One log line → { used, remaining (null when missing), at (the line's timestamp or null) } | null. The script echo
 *  (`core.used=\(…`) has no digits, so it never matches. Pure. */
export function parseLine(line) {
  const m = LINE.exec(String(line || ""));
  if (!m) return null;
  const s = STAMP.exec(String(line));
  return { used: Number(m[1]), remaining: m[2] == null ? null : Number(m[2]), at: s ? s[1] : null };
}

/** A whole job log → its first sample, or null when no line carries one. Pure. */
export function sampleFromLog(text) {
  for (const l of String(text || "").split(/\r?\n/)) { const s = parseLine(l); if (s) return s; }
  return null;
}

/** `n` items picked evenly from `list` (both ends kept); the whole list when it fits. Pure. */
export function spread(list, n) {
  if (list.length <= n) return list.slice();
  if (n <= 0) return [];
  if (n === 1) return [list[0]];
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.round((i * (list.length - 1)) / (n - 1))]);
  return out;
}

const hourOf = (iso) => `${String(iso).slice(0, 13)}:00Z`;

/** Samples [{ at, event, used, remaining }] → { hourly, events }. hourly: one row per UTC hour with the sample count, the
 *  peak used, the lowest remaining and runs by event. events: per event type, the used step from the previous sample in
 *  the same UTC hour (a drop is the budget's reset: no step), its mean and max. Pure. */
export function tables(samples) {
  const sorted = samples.filter((s) => s && s.at && Number.isFinite(s.used)).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const hours = new Map(), steps = new Map();
  let prev = null;
  for (const s of sorted) {
    const h = hourOf(s.at);
    const row = hours.get(h) || { hour: h, samples: 0, peakUsed: 0, lowRemaining: null, events: {} };
    row.samples++;
    row.peakUsed = Math.max(row.peakUsed, s.used);
    if (s.remaining != null) row.lowRemaining = row.lowRemaining == null ? s.remaining : Math.min(row.lowRemaining, s.remaining);
    row.events[s.event] = (row.events[s.event] || 0) + 1;
    hours.set(h, row);
    if (!steps.has(s.event)) steps.set(s.event, []);
    if (prev && hourOf(prev.at) === h && s.used >= prev.used) steps.get(s.event).push(s.used - prev.used);
    prev = s;
  }
  const events = [...steps].map(([event, list]) => ({
    event, steps: list.length,
    meanStep: list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null,
    maxStep: list.length ? Math.max(...list) : null,
  })).sort((a, b) => a.event.localeCompare(b.event));
  return { hourly: [...hours.values()], events };
}

/** The report as text lines. Pure. */
export function render(r) {
  const out = [`= token-burn Land ${r.window.since} → ${r.window.until} (${r.window.hours} h): ${r.runs} runs, ${r.read} logs read, ${r.skipped} skipped (cap, running or unreadable), ${r.noLine} without the line`];
  out.push("", "hour (UTC)         samples  peak used  low remaining  runs by event");
  for (const h of r.hourly) {
    const ev = Object.entries(h.events).sort().map(([k, v]) => `${k}=${v}`).join(" ");
    out.push(`${h.hour.padEnd(18)} ${String(h.samples).padStart(7)}  ${String(h.peakUsed).padStart(9)}  ${String(h.lowRemaining ?? "-").padStart(13)}  ${ev}`);
  }
  out.push("", "event                       steps  mean step  max step   (ESTIMATE: used delta since the previous sample in the same hour)");
  for (const e of r.events) out.push(`${e.event.padEnd(26)} ${String(e.steps).padStart(6)}  ${String(e.meanStep ?? "-").padStart(9)}  ${String(e.maxStep ?? "-").padStart(8)}`);
  if (r.errors.length) out.push("", ...r.errors.map((e) => `! ${e}`));
  return out;
}

/** Every Land run created at or after `since` (newest first, as the API returns) | { error }. */
export function listRuns(since, request = api) {
  const runs = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = request(`actions/workflows/land.yml/runs?created=${encodeURIComponent(`>=${since}`)}&per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json?.workflow_runs)) return { error: `runs page ${page}: ${r?.error || "no workflow_runs"}` };
    runs.push(...r.json.workflow_runs);
    if (r.json.workflow_runs.length < 100) break;
  }
  return { runs };
}

const posInt = (v, d) => (v === undefined ? d : /^\d+$/.test(String(v)) && Number(v) > 0 ? Number(v) : null);

export function main(argv, { log = console.log, request = api, logs = jobLog, now = () => new Date() } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  const bad = (m) => { log(`${m}\n${USAGE}`); return 2; };
  const hours = posInt(F.flag("--hours"), 24), max = posInt(F.flag("--max"), 300);
  if (hours == null || max == null) return bad("--hours and --max take a positive number");
  if (F.has("--hours") && F.has("--since")) return bad("give --hours or --since, not both");
  const until = now();
  let since;
  if (F.has("--since")) {
    const t = Date.parse(String(F.flag("--since")));
    if (!Number.isFinite(t)) return bad("--since needs an ISO time");
    since = new Date(t);
  } else since = new Date(until.getTime() - hours * 3600_000);
  const sinceIso = since.toISOString().replace(/\.\d{3}Z$/, "Z");
  const window = { since: sinceIso, until: until.toISOString().replace(/\.\d{3}Z$/, "Z"), hours: Math.round(((until - since) / 3600_000) * 10) / 10 };

  const listed = listRuns(sinceIso, request);
  if (listed.error) { log(`= token-burn cannot list Land runs: ${listed.error}`); return 3; }
  const all = listed.runs.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const picked = spread(all, max);
  const errors = [], samples = [];
  let noLine = 0, unreadable = 0;
  for (const run of picked) {
    const j = request(`actions/runs/${run.id}/jobs?per_page=100&filter=latest`);
    if (j?.error || !Array.isArray(j?.json?.jobs)) { unreadable++; errors.push(`run ${run.id}: jobs unreadable (${j?.error || "no jobs list"})`); continue; }
    const job = j.json.jobs.find((x) => x.name === "resolve");
    if (!job || job.conclusion === "skipped") { noLine++; continue; }
    if (job.status && job.status !== "completed") { unreadable++; continue; } // still running: skipped, not a failure
    const got = logs(job.id), text = logTextOf(got);
    if (text == null && job.conclusion === "cancelled") { noLine++; continue; } // cancelled before it logged: no line, not a failure
    if (text == null) { unreadable++; errors.push(`run ${run.id}: resolve log unavailable (${got ? jobLogWhy(got, job.id) : "running or expired"})`); continue; }
    const s = sampleFromLog(text);
    if (!s) { noLine++; continue; }
    samples.push({ ...s, at: s.at || run.created_at, event: run.event, run: run.id });
  }
  const report = { window, runs: all.length, read: picked.length - unreadable, skipped: all.length - picked.length + unreadable, noLine, errors, ...tables(samples) };
  if (F.has("--json")) log(JSON.stringify(report, null, 1));
  else render(report).forEach((l) => log(l));
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
