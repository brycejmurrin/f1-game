#!/usr/bin/env node
// job-log.mjs — read an Actions job log without the hand pipeline: stamps stripped, runner noise dropped.
// @doc Reads job logs by job id or `--run <id>`: failing tests + tail, or `--grep <re>` lines, timestamps stripped.
// @skill steward
//
//   node tools/ci/job-log.mjs 146264359823                       # failing test titles + the log tail up to the last ##[error]
//   node tools/ci/job-log.mjs --run 48080560709                   # the same for every FAILED job of the run
//   node tools/ci/job-log.mjs --run 48080560709 --job "merge train" --grep "^= merge-train|#9394"
//   node tools/ci/job-log.mjs 146264359823 --grep "not ok" --context 3 --save scratch/logs
//   node tools/ci/job-log.mjs --run 48080560709 --list            # the run's status and its jobs: id, status, conclusion, minutes, name
//
// Why (bash-mining 2026-12-08, docs/notes/bash-mining-2026-12-08.md rows 4-5): 40 sessions hand-rolled
// `gh api actions/runs/<id>/jobs --jq … → gh api actions/jobs/<id>/logs | sed 's/^.\{29\}//' | grep -E "not ok|✖|FAIL|…"`
// 25 times with a different sed and grep each time, and saved logs to scratch/ to grep them again.
// A worker's own red still goes to `ci-watch.mjs --pr <n> --once --failures-only --tests` (it resolves the head) and
// to agent `ci-red-triage`; this is the reader for a job or run id you already hold (a train, a tip run, a base run).
// Read-only: it never cancels, re-runs or dispatches. Exit: 0 read, 2 usage, 3 a log or the job list could not be read.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { api, jobLog, jobLogWhy, logTextOf, testLines } from "./ci-watch.mjs";
import { FAILED_JOB } from "./lib/conclusions.mjs";
import { getAll } from "./lib/gh-rows.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--run", "--job", "--all", "--list", "--grep", "--context", "--max", "--tail", "--save", "--json", "--help"];
const USAGE = "usage: node tools/ci/job-log.mjs <job id>… | --run <run id> [--job <regex>] [--all] [--list]\n" +
  "                                 [--grep <regex> [--context N] [--max N]] [--tail N] [--save <dir>] [--json]\n" +
  "  <job id>…      job ids (the number in a job URL); several are read in order\n" +
  "  --run <id>     the run's jobs instead: its FAILED jobs by default\n" +
  "  --job <regex>  with --run: the jobs whose name matches (case-insensitive), whatever their conclusion\n" +
  "  --all          with --run: every completed job\n" +
  "  --list         with --run: the run's status line and `id status conclusion minutes name` per job; reads no log\n" +
  "  --grep <re>    print the matching log lines (case-insensitive; timestamps, ANSI colour and ##[group] noise removed)\n" +
  "                 instead of the failing tests; --context N lines around each match (default 0), --max N lines (default 60)\n" +
  "  --tail N       without --grep: log lines shown before the last ##[error] (default 20)\n" +
  "  --save <dir>   also write each cleaned log to <dir>/job-<id>.log (scratch/ or artifacts/, never /tmp)\n" +
  "  --json         json keys: { jobs: [{ id, name, conclusion, lines, tests?, matches?, saved? }], errors }; with --list:\n" +
  "                 { run: { id, name, event, status, conclusion, head, attempt }, jobs: [{ id, name, status, conclusion, minutes }], errors }\n" +
  "exit: 0 ok, 2 usage, 3 unreadable";

const STAMP = /^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z\s?/;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const NOISE = /^##\[(?:group|endgroup|debug|command)\]|^\[command\]/;

/** A raw job log → its lines with the timestamp and ANSI colour removed and runner group markers dropped. Pure. */
export function cleanLog(text) {
  const out = String(text || "").split(/\r?\n/).map((l) => l.replace(STAMP, "").replace(ANSI, "")).filter((l) => !NOISE.test(l));
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

/** The lines matching `re` with `context` lines around each, as `<line no>: <text>` (`--` between separate blocks),
 *  capped at `max` printed lines → { lines, total (matches), cut (true when the cap hid some) }. Pure. */
export function grepLines(lines, re, { context = 0, max = 60 } = {}) {
  const hit = [];
  lines.forEach((l, i) => { if (re.test(l)) hit.push(i); });
  const keep = new Set();
  for (const i of hit) for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep.add(k);
  const out = [];
  let prev = -2, cut = false;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (out.length >= max) { cut = true; break; }
    if (context > 0 && prev >= 0 && i > prev + 1) out.push("--");
    out.push(`${i + 1}: ${lines[i].slice(0, 400)}`);
    prev = i;
  }
  return { lines: out, total: hit.length, cut };
}

/** Which jobs of a run to read: `--job` by name, `--all` every completed one, else the failed ones. Pure. */
export function pickJobs(jobs, { name = null, all = false } = {}) {
  const done = (jobs || []).filter((j) => j.status === "completed");
  if (name) return (jobs || []).filter((j) => name.test(j.name || ""));
  return all ? done : done.filter((j) => FAILED_JOB.has(j.conclusion));
}

/** One job of a run as `--list` shows it: id, name, status, conclusion and its wall minutes (null until it ends). Pure. */
export function jobRow(j) {
  const ms = j.started_at && j.completed_at ? Date.parse(j.completed_at) - Date.parse(j.started_at) : NaN;
  return { id: j.id, name: j.name, status: j.status, conclusion: j.conclusion || null, minutes: Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 6000) / 10 : null };
}

const posInt = (v, dflt) => (v === undefined ? dflt : /^\d+$/.test(String(v)) ? Number(v) : null);

export function main(argv, { log = console.log, request = api, logs = jobLog, write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); } } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  const bad = (m) => { log(`${m}\n${USAGE}`); return 2; };
  const VALUE = ["--run", "--job", "--grep", "--context", "--max", "--tail", "--save"];
  const ids = argv.filter((a, i) => !a.startsWith("--") && !VALUE.includes(argv[i - 1]));
  const run = F.flag("--run"), save = F.flag("--save");
  if (run !== undefined && !/^\d+$/.test(String(run))) return bad("--run needs a run id (digits)");
  if (ids.some((x) => !/^\d+$/.test(x))) return bad("a job id is digits");
  if (!run && !ids.length) return bad("give a job id or --run <id>");
  if (!run && (F.has("--job") || F.has("--all") || F.has("--list"))) return bad("--job, --all and --list need --run");
  const context = posInt(F.flag("--context"), 0), max = posInt(F.flag("--max"), 60), tail = posInt(F.flag("--tail"), 20);
  if (context == null || max == null || tail == null) return bad("--context, --max and --tail take a number");
  let re = null, nameRe = null;
  try { if (F.has("--grep")) re = new RegExp(String(F.flag("--grep")), "i"); if (F.has("--job")) nameRe = new RegExp(String(F.flag("--job")), "i"); }
  catch (e) { return bad(`bad regex: ${e.message}`); }
  if (save && /^\/tmp\b/.test(save)) return bad("--save: use scratch/ or artifacts/, never /tmp");

  const errors = [], out = [], text = [];
  let jobs = ids.map((id) => ({ id: Number(id), name: null, conclusion: null }));
  if (run) {
    // Every page: a run past 100 jobs hid its later failures from --list, --job and the default (#10729 C6).
    let all;
    try { all = getAll(request, `actions/runs/${run}/jobs?filter=latest`, { pick: (j) => { if (!Array.isArray(j?.jobs)) throw new Error("no jobs list"); return j.jobs; }, maxPages: 10 }); }
    catch (e) { log(`= job-log cannot read run ${run}: ${e.message}`); return 3; }
    if (F.has("--list")) {
      const rr = request(`actions/runs/${run}`), R = rr?.error ? null : rr?.json;
      const rows = all.map(jobRow);
      const runRow = R ? { id: R.id, name: R.name, event: R.event, status: R.status, conclusion: R.conclusion, head: String(R.head_sha || "").slice(0, 8), attempt: R.run_attempt } : null;
      if (F.has("--json")) log(JSON.stringify({ run: runRow, jobs: rows, errors }, null, 1));
      else {
        for (const j of rows) log(`${j.id} ${j.status} ${j.conclusion || "-"} ${j.minutes == null ? "-" : `${j.minutes}m`} ${j.name}`);
        const live = rows.filter((j) => j.status !== "completed").length;
        log(`= job-log run ${run}${runRow ? ` ${runRow.name} (${runRow.event}) ${runRow.status}/${runRow.conclusion || "-"} head=${runRow.head} attempt ${runRow.attempt}` : ""}: ${rows.length} jobs, ${rows.filter((j) => FAILED_JOB.has(j.conclusion)).length} failed, ${live} not finished`);
      }
      return 0;
    }
    jobs = [...pickJobs(all, { name: nameRe, all: F.has("--all") }).map((j) => ({ id: j.id, name: j.name, conclusion: j.conclusion })), ...jobs];
    if (!jobs.length) { log(`= job-log run ${run}: no ${nameRe ? `job matching ${nameRe}` : F.has("--all") ? "completed job" : "failed job"} among ${all.length} (--list shows them; --job <re> or --all picks others)`); return 0; }
  }
  for (const j of jobs) {
    const got = logs(j.id), raw = logTextOf(got);
    const head = `== job ${j.id}${j.name ? ` ${j.name}` : ""}${j.conclusion ? ` (${j.conclusion})` : ""}`;
    if (raw == null) {
      // The status survives (#12854): a 401 or a redirect 403 names its own route; only a 404 is "expired".
      const why = jobLogWhy(got || null, j.id);
      errors.push(`job ${j.id}: log unavailable (${why})`);
      text.push(`${head} — log unavailable (${why}${got ? "" : "; --run <id> --list shows a run's job ids"})`);
      continue;
    }
    const lines = cleanLog(raw);
    const row = { ...j, lines: lines.length };
    if (save) { row.saved = path.join(save, `job-${j.id}.log`); write(row.saved, lines.join("\n") + "\n"); }
    if (re) {
      const g = grepLines(lines, re, { context, max });
      row.matches = g.lines;
      text.push(`${head} — ${g.total} match(es) in ${lines.length} lines${g.cut ? ` (first ${max} lines shown; --max N)` : ""}${row.saved ? ` · saved ${row.saved}` : ""}`, ...g.lines);
    } else {
      row.tests = testLines(raw, { tail }).map((l) => l.replace(/^ {4}/, ""));
      text.push(`${head} — ${lines.length} lines${row.saved ? ` · saved ${row.saved}` : ""}`, ...row.tests);
    }
    out.push(row);
  }
  if (F.has("--json")) log(JSON.stringify({ jobs: out, errors }, null, 1));
  else text.forEach((l) => log(l));
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
