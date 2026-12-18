#!/usr/bin/env node
// train-status.mjs — the merge train in one call: the open (or last) train PR, its cars, CI on its head, the gate,
// land.yml's screen + build jobs with their `= merge-train` result lines, and why a closed train closed (#8055 S3).
// @doc Merge train status: the open or last train PR, cars, CI tally, gate, the screen job's result line, close reason.
// @skill steward
//
//   node tools/ci/train-status.mjs            # the open train, else the newest closed one
//   node tools/ci/train-status.mjs --last     # the newest CLOSED train (merged or closed), even while one is open
//   node tools/ci/train-status.mjs --pr <n>   # that train PR
//   … --json    json keys: { train: { number, state, outcome, why, ref, head, base, cars, closedAt, url },
//               ci: { total, success, failure, skipped, running, other }, gate: { state, description },
//               screen: { run, event, at, url, jobs: [{ name, status, conclusion, lines }] } | null }
//
// WHY (census #8046 B7, seed 1): merge-train.mjs (PROTECTED) prints --plan/--screen/--build and no status, and
// land-stall.mjs covers stalls only, so orchestrators asked "where is the train?" with 4–6 hand calls (pulls list,
// the manifest out of the body, check-runs, the gate status, land.yml runs → jobs → logs). This imports
// merge-train's PURE readers (trainManifest, trainResult, TRAIN_PREFIX) and never edits or runs a train. Read-only.
// Exit: 0 ok (also "no train found"), 2 usage, 3 cannot judge (no token / API error).
import { pathToFileURL } from "node:url";
import { api, request as rawRequest } from "./github-api.mjs";
import { trainManifest, trainResult, TRAIN_PREFIX } from "./merge-train.mjs";
import { makeFlags, prArg } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--last", "--pr", "--json", "--help"];
const USAGE = "usage: node tools/ci/train-status.mjs [--last | <n> | --pr <n>] [--json]\n" +
  "  (none)     the open train/ PR, else the newest closed one\n" +
  "  --last     the newest closed train (merged or closed unmerged), even while one is open\n" +
  "  --pr <n>   that train PR\n" +
  "  --json     json keys: { train, ci, gate, screen } (train: number, state, outcome, why, ref, head, base, cars, closedAt, url;\n" +
  "             screen: the newest land.yml screen run, not tied to the picked train)\n" +
  "exit: 0 ok (or no train found), 2 usage, 3 cannot judge";
export const SCREEN_JOB = "merge train screen", BUILD_JOB = "merge train";
const RUNNING = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const short = (s) => String(s || "").slice(0, 8);

/** A train PR row → the train summary. Pure. */
export function trainOf(p) {
  const m = trainManifest(p.body), res = trainResult(p.body);
  const outcome = p.merged_at ? "merged" : p.state === "open" ? "running" : res?.outcome || "closed";
  return { number: p.number, state: p.state, outcome, why: p.merged_at ? "" : res?.why || "", ref: p.head?.ref || "",
    head: p.head?.sha || "", base: m?.base || "", cars: (m?.cars || []).map((c) => ({ pr: c.pr, head: c.head })),
    closedAt: p.merged_at || p.closed_at || null, url: p.html_url || "" };
}

/** Check runs → the tally (a check run still running counts as running whatever its conclusion field). Pure. */
export function tally(runs) {
  const t = { total: 0, success: 0, failure: 0, skipped: 0, running: 0, other: 0 };
  for (const r of runs || []) {
    t.total++;
    if (r.status !== "completed") t.running++;
    else if (r.conclusion === "success" || r.conclusion === "neutral") t.success++;
    else if (r.conclusion === "skipped") t.skipped++;
    else if (["failure", "timed_out", "startup_failure", "action_required"].includes(r.conclusion)) t.failure++;
    else t.other++;
  }
  return t;
}

/** The `= merge-train …` lines of a job log (timestamps stripped). Pure. */
export const resultLines = (text) => String(text || "").split("\n").map((l) => l.replace(/^\S+Z\s/, "").trim()).filter((l) => /^= merge-train\b/.test(l));

function pick(request, n, last) {
  if (n) {
    const r = request(`pulls/${n}`);
    if (r.error) return { error: `pulls/${n}: ${r.error}` };
    if (!String(r.json?.head?.ref || "").startsWith(TRAIN_PREFIX)) return { error: `#${n} is not a train PR (head ${r.json?.head?.ref || "?"} does not start ${TRAIN_PREFIX})` };
    return { pr: r.json };
  }
  if (!last) {
    for (let page = 1; page <= 3; page++) {
      const r = request(`pulls?state=open&per_page=100&page=${page}`);
      if (r.error) return { error: `open pulls: ${r.error}` };
      const hit = (r.json || []).find((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX));
      if (hit) return { pr: hit };
      if ((r.json || []).length < 100) break;
    }
  }
  const r = request("pulls?state=closed&sort=updated&direction=desc&per_page=100");
  if (r.error) return { error: `closed pulls: ${r.error}` };
  const hits = (r.json || []).filter((p) => String(p.head?.ref || "").startsWith(TRAIN_PREFIX))
    .sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)));
  return { pr: hits[0] || null };
}

/** The newest land.yml run whose screen job ran (schedule or deploy push): its screen + build jobs and their lines. */
export function readScreen(request, logs, maxRuns = 6) {
  const runs = [];
  for (const ev of ["schedule", "push"]) {
    const r = request(`actions/workflows/land.yml/runs?event=${ev}&per_page=5`);
    if (r.error) return { error: `land.yml ${ev} runs: ${r.error}` };
    runs.push(...(r.json?.workflow_runs || []));
  }
  runs.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  for (const run of runs.slice(0, maxRuns)) {
    const j = request(`actions/runs/${run.id}/jobs?per_page=100`);
    if (j.error) return { error: `run ${run.id} jobs: ${j.error}` };
    const jobs = (j.json?.jobs || []).filter((x) => x.name === SCREEN_JOB || x.name === BUILD_JOB);
    const screen = jobs.find((x) => x.name === SCREEN_JOB);
    if (!screen || (screen.status === "completed" && screen.conclusion === "skipped")) continue;
    return { screen: { run: run.id, event: run.event, at: run.created_at, url: run.html_url || "",
      jobs: [...jobs.filter((x) => x.name === SCREEN_JOB), ...jobs.filter((x) => x.name === BUILD_JOB)].map((x) => ({ name: x.name, status: x.status, conclusion: x.conclusion || null,
        lines: x.status === "completed" && x.conclusion !== "skipped" ? resultLines(logs(x.id)) : [] })) } };
  }
  return { screen: null };
}

export function status({ request = api, logs = (id) => rawRequest(`actions/jobs/${id}/logs`, { follow: true }).text || "", n = null, last = false } = {}) {
  const p = pick(request, n, last);
  if (p.error) return { error: p.error };
  const sc = readScreen(request, logs);
  if (sc.error) return { error: sc.error };
  if (!p.pr) return { doc: { train: null, ci: null, gate: null, screen: sc.screen } };
  const train = trainOf(p.pr);
  const runs = [];
  for (let page = 1; page <= 5; page++) {
    const r = request(`commits/${train.head}/check-runs?per_page=100&page=${page}`);
    if (r.error) return { error: `check-runs ${short(train.head)}: ${r.error}` };
    const batch = r.json?.check_runs || [];
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  const st = request(`commits/${train.head}/status`);
  if (st.error) return { error: `status ${short(train.head)}: ${st.error}` };
  const g = (st.json?.statuses || []).find((s) => s.context === "gate");
  return { doc: { train, ci: tally(runs), gate: { state: g?.state || "none", description: g?.description || "" }, screen: sc.screen } };
}

export function render(d) {
  const out = [];
  const t = d.train;
  if (!t) out.push("no train/ PR found (open, or among the 100 most recently updated closed PRs)");
  else {
    out.push(`train #${t.number} [${t.outcome}] ${t.ref} head ${short(t.head)} base ${short(t.base)}${t.closedAt ? ` · closed ${t.closedAt}` : ""}`);
    if (t.why) out.push(`why: ${t.why}`);
    out.push(`cars (${t.cars.length}): ${t.cars.map((c) => `#${c.pr}@${short(c.head)}`).join(" ") || "none (no manifest)"}`);
    const c = d.ci;
    out.push(`CI on head: ${c.total} check run(s) — ${c.success} success, ${c.failure} failed, ${c.skipped} skipped, ${c.running} running${c.other ? `, ${c.other} other` : ""}`);
    out.push(`gate: ${d.gate.state}${d.gate.description ? ` — ${d.gate.description}` : ""}`);
  }
  if (!d.screen) out.push("newest screen run: none among the newest schedule/push land.yml runs");
  else {
    out.push(`newest screen run (not tied to this train): land.yml run ${d.screen.run} (${d.screen.event}, ${d.screen.at}) ${d.screen.url}`);
    for (const j of d.screen.jobs) {
      out.push(`  ${j.name}: ${RUNNING.has(j.status) ? j.status : j.conclusion}`);
      for (const l of j.lines) out.push(`    ${l}`);
    }
  }
  return out.join("\n");
}

export function main(argv, { log = console.log, request = api, logs } = {}) {
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, anything else is refused.
  const parsed = prArg(argv, { bools: ["--last", "--json"] });
  if (parsed.error) { log(`${parsed.error}\n${USAGE}`); return 2; }
  const F = makeFlags(parsed.argv, KNOWN_FLAGS);
  if (F.has("--help") || parsed.argv.includes("-h")) { log(USAGE); return 0; }
  const n = parsed.pr;
  if (n && F.has("--last")) { log(`--pr and --last are exclusive\n${USAGE}`); return 2; }
  const r = status({ request, ...(logs ? { logs } : {}), n, last: F.has("--last") });
  if (r.error) { log(`= train cannot-judge — ${r.error}`); return 3; }
  log(F.has("--json") ? JSON.stringify(r.doc, null, 1) : render(r.doc));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
