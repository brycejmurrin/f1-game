// queue-depth — the informational gauge (the push hold it fed was retired 2026-10-16) counts JOBS by OS against the account's slots,
// never runs (docs/notes/ACTIONS-AUDIT-2026-10-14.md finding 6: run-level queue
// wait is 0 for 95 % of runs; the backlog is jobs). Fixture-only, no network.
//
// Run: node --test tests/unit/queue-depth.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  LINUX_SLOTS, LINUX_HOLD, MACOS_SLOTS, QUEUED_HOLD, MAX_RUNS, DEFAULT_OUT, REQUEST_CONCURRENCY,
  isMac, countJobs, evaluate, RUN_STATUSES, reportLine, measure, parseArgs, pushTargets, pushStartsCi, pushVerdict, waitForOk, HYSTERESIS_MS, optionalWorkAdmission, OPTIONAL_LINUX_LIMIT_TRAIN,
} from "../../tools/ci/queue-depth.mjs";
import { ROOT } from "../helpers/root.mjs";

const job = (status, os = "ubuntu-latest") => ({ status, labels: [os] });
const many = (n, status, os) => Array.from({ length: n }, () => job(status, os));

test("thresholds are the measured account slots", () => {
  assert.equal(LINUX_SLOTS, 40);
  assert.equal(LINUX_HOLD, 60);
  assert.equal(MACOS_SLOTS, 5);
  assert.equal(QUEUED_HOLD, 10);
  assert.equal(MAX_RUNS, 30);
  assert.equal(REQUEST_CONCURRENCY, 6);
  assert.equal(DEFAULT_OUT, "apex-status/queue-depth.json");
});

test("#13118: --interval without --wait is refused with exit 2", () => {
  const args = parseArgs(["--interval", "30"]);
  assert.equal(args.interval, 30);
  assert.equal(args.intervalSet, true);
  assert.equal(args.wait, null);
  const cli = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/queue-depth.mjs"), "--interval", "30"], { encoding: "utf8" });
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, /--interval is only valid with --wait/);
});

test("optional work defers at the Linux capacity knee without changing the push gauge", () => {
  const snapshot = (n) => evaluate(countJobs([...many(n, "in_progress"), ...many(7, "pending"), ...many(5, "in_progress", "macos-latest")]));
  assert.equal(optionalWorkAdmission(snapshot(34)).proceed, true);
  assert.equal(optionalWorkAdmission(snapshot(35)).proceed, false);
  assert.match(optionalWorkAdmission({ ...snapshot(35), truncated: true }).message, /at least 35/);
  assert.equal(optionalWorkAdmission({ error: "HTTP 429" }).proceed, false);
  assert.match(optionalWorkAdmission({ error: "HTTP 429" }).message, /unavailable/);
});

test("#9340 row K: optional work defers sooner while a merge train's CI is live", () => {
  const snapshot = (n, trainRuns) => evaluate(countJobs(many(n, "in_progress")), { trainRuns });
  assert.equal(optionalWorkAdmission(snapshot(23, 1)).proceed, true);
  const held = optionalWorkAdmission(snapshot(OPTIONAL_LINUX_LIMIT_TRAIN, 1));
  assert.equal(held.proceed, false);
  assert.match(held.message, /limit 24 while 1 train run/);
  assert.equal(optionalWorkAdmission(snapshot(30, 0)).proceed, true, "no train: the 35 limit still holds");
  // measure() counts live runs on train/* branches.
  const request = (url) => url.startsWith("actions/runs?")
    ? { json: url.includes("status=in_progress") ? { total_count: 2, workflow_runs: [{ id: 1, head_branch: "train/20261208T0729-9269" }, { id: 2, head_branch: "claude/x" }] } : { total_count: 0, workflow_runs: [] } }
    : { json: { total_count: 0, jobs: [] } };
  assert.equal(measure({ request, now: () => 0 }).trainRuns, 1);
});

test("jobs split by runner label; completed and environment-waiting jobs hold no slot", () => {
  assert.equal(isMac(job("queued", "macos-latest")), true);
  assert.equal(isMac(job("queued", "macos-15-xlarge")), true);
  assert.equal(isMac(job("queued", "ubuntu-24.04")), false);
  assert.equal(isMac({ status: "queued" }), false, "a job with no labels is a standard runner");
  const c = countJobs([
    job("in_progress"), job("queued"), job("pending"), job("requested"), job("completed"), job("waiting"),
    job("in_progress", "macos-latest"), job("queued", "macos-14"), null,
  ]);
  assert.deepEqual(c, { linux: { running: 1, queued: 2, oldestQueuedAt: null }, macos: { running: 1, queued: 1, oldestQueuedAt: null }, laneWaiting: 1 });
});

test("ok under every threshold; the line names jobs in flight, queued and macOS", () => {
  const v = evaluate(countJobs([...many(50, "in_progress"), ...many(9, "queued"), ...many(4, "in_progress", "macos-latest")]),
    { runsExamined: 7, runsLive: 7 });
  assert.equal(v.verdict, "ok");
  assert.equal(v.hold, false);
  assert.equal(reportLine(v), "= queue ok (59 Linux jobs in flight / 40, 9 queued, 4 macOS / 5; 50 Linux running)");
});

test("each threshold alone is a hold", () => {
  const linux = evaluate(countJobs(many(60, "in_progress")));
  assert.equal(linux.verdict, "hold");
  assert.match(reportLine(linux), /^= queue hold \(60 Linux jobs in flight \/ 40, 0 queued, 0 macOS \/ 5; 60 Linux running\) — info: Linux jobs in flight 60 ≥ 60 \(informational since 2026-10-16: no push hold\)$/);
  assert.doesNotMatch(reportLine(linux), /do not push|commit locally/, "the push hold was retired 2026-10-16");
  const queued = evaluate(countJobs([...many(5, "queued"), ...many(5, "queued", "macos-latest")]));
  assert.equal(queued.verdict, "hold", "macOS queued jobs count toward the queued threshold");
  assert.deepEqual(queued.reasons, ["queued jobs 10 ≥ 10", "macOS jobs in flight 5 ≥ 5"]);
  const mac = evaluate(countJobs(many(5, "in_progress", "macos-latest")));
  assert.deepEqual(mac.reasons, ["macOS jobs in flight 5 ≥ 5"]);
});

test("a run count never drives the verdict: 20 live runs with few jobs is ok", () => {
  const runs = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, status: "queued" }));
  const v = measure({ request: (q) => q.startsWith("actions/runs?status=queued")
    ? { json: { total_count: 20, workflow_runs: runs } }
    : q.startsWith("actions/runs?") ? { json: { total_count: 0, workflow_runs: [] } }
      : { json: { total_count: 0, jobs: [] } }, now: () => 0 });
  assert.equal(v.verdict, "ok");
  assert.equal(v.runsExamined, 20);
  assert.equal(v.at, "1970-01-01T00:00:00.000Z");
});

// A fake API: lists by status (paged), per-run jobs (full or per_page=1 total).
function fakeApi(byStatus, jobsOf) {
  const calls = [];
  const request = (q) => {
    calls.push(q);
    let m = q.match(/^actions\/runs\?status=(\w+)&per_page=100&page=(\d+)$/);
    if (m) {
      const all = byStatus[m[1]] || [], page = Number(m[2]);
      return { json: { total_count: all.length, workflow_runs: all.slice((page - 1) * 100, page * 100) } };
    }
    m = q.match(/^actions\/runs\/(\d+)\/jobs\?per_page=(\d+)(?:&page=(\d+))?$/);
    assert.ok(m, `unexpected request ${q}`);
    const jobs = jobsOf(Number(m[1]));
    return { json: { total_count: jobs.length, jobs: jobs.slice(((Number(m[3]) || 1) - 1) * Number(m[2]), (Number(m[3]) || 1) * Number(m[2])) } };
  };
  return { calls, request };
}

test("#13118: job reads use bounded parallel batches when batch is provided", () => {
  const inProgress = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, status: "in_progress" }));
  const serial = fakeApi({ in_progress: inProgress }, () => [job("in_progress")]);
  const serialJobGets = () => serial.calls.filter((q) => q.includes("/jobs?")).length;
  measure({ request: serial.request, maxRuns: 12 });
  assert.equal(serialJobGets(), 12);
  const parallel = fakeApi({ in_progress: inProgress }, () => [job("in_progress")]);
  const waves = [];
  const batch = (urls) => {
    waves.push(urls.length);
    const got = new Map();
    for (const url of urls) {
      const m = /runs\/(\d+)\/jobs/.exec(url);
      got.set(url, { json: { total_count: 1, jobs: parallel.request(`actions/runs/${m[1]}/jobs?per_page=100`).json.jobs } });
    }
    return got;
  };
  measure({ request: parallel.request, batch, maxRuns: 12 });
  assert.equal(waves.length, 2);
  assert.equal(waves[0], REQUEST_CONCURRENCY);
  assert.equal(waves[1], REQUEST_CONCURRENCY);
  assert.equal(serialJobGets(), 12);
});

test("#13397: a run with total_count > 300 stops at MAX_PAGES in the batch path too (no spin on an empty wave)", () => {
  const runs = [{ id: 500, status: "in_progress" }, { id: 501, status: "in_progress" }];
  const jobsOf = (id) => (id === 500 ? many(350, "in_progress") : [job("in_progress")]);
  const serial = fakeApi({ in_progress: runs }, jobsOf);
  const sv = measure({ request: serial.request });
  const huge = fakeApi({ in_progress: runs }, jobsOf);
  const batch = (urls) => new Map(urls.map((url) => [url, huge.request(url.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\//, ""))]));
  const bv = measure({ request: huge.request, batch });
  for (const v of [sv, bv]) {
    assert.equal(v.linux.running, 301, "three pages of run 500 plus run 501");
    assert.equal(v.truncated, true, "the unread fourth page makes the count a lower bound");
  }
  assert.ok(!huge.calls.some((q) => q.includes("runs/500/jobs?per_page=100&page=4")), "page 4 is never read");
  assert.equal(huge.calls.filter((q) => q.includes("/jobs?")).length, serial.calls.filter((q) => q.includes("/jobs?")).length);
});

test("#2181: queued runs are examined FIRST — 35 in-progress runs no longer hide 5 queued runs' 50 jobs", () => {
  const inProgress = Array.from({ length: 35 }, (_, i) => ({ id: 100 + i, status: "in_progress" }));
  const queued = Array.from({ length: 5 }, (_, i) => ({ id: 200 + i, status: "queued" }));
  const f = fakeApi({ in_progress: inProgress, queued }, (id) => id >= 200 ? many(10, "queued") : [job("in_progress")]);
  const v = measure({ request: f.request });
  assert.ok(v.queued >= 50, `queued ${v.queued}`);
  assert.equal(v.verdict, "hold");
  assert.equal(v.truncated, true, "10 in-progress runs were not examined");
  assert.ok(v.reasons.some((r) => /^queued jobs ≥50 \(a lower bound\) ≥ 10$/.test(r)), v.reasons.join("|"));
  for (const s of ["queued", "in_progress", "pending"])
    assert.ok(f.calls.includes(`actions/runs?status=${s}&per_page=100&page=1`), `lists ${s} runs (REST status filter)`);
  // 2026-10-26: requested / waiting RUNS hold no runner; their list calls were dropped.
  for (const s of ["requested", "waiting"])
    assert.ok(!f.calls.some((q) => q.startsWith(`actions/runs?status=${s}&`)), `no ${s} run list`);
  assert.ok(f.calls.indexOf("actions/runs?status=queued&per_page=100&page=1") < f.calls.indexOf("actions/runs?status=in_progress&per_page=100&page=1"));
});

test("#2181: queued runs past the cap are counted by their jobs total (per_page=1), and lists page past 100", () => {
  const queued = Array.from({ length: 150 }, (_, i) => ({ id: 1000 + i, status: "queued" }));
  const f = fakeApi({ queued }, (id) => id === 1000 + 149 ? [job("queued", "macos-latest"), job("queued", "macos-latest")] : many(4, "queued"));
  const v = measure({ request: f.request, maxRuns: 30, maxCounted: 200 });
  assert.ok(f.calls.includes("actions/runs?status=queued&per_page=100&page=2"), "second page read");
  assert.equal(v.runsExamined, 30);
  assert.equal(v.runsCounted, 120);
  assert.equal(v.runsLive, 150);
  assert.equal(v.truncated, false, "every live run was examined or counted");
  assert.equal(v.linux.queued, 149 * 4);
  assert.equal(v.macos.queued, 2, "a counted run's OS comes from its sampled job");
  assert.equal(f.calls.filter((q) => q.endsWith("jobs?per_page=1")).length, 120);
  assert.match(v.line, /30 of 150 live runs examined, 120 queued runs counted by job total/);
});

test("measure: bounded examination, dedupe across status lists, truncation reported", () => {
  const inProgress = Array.from({ length: 35 }, (_, i) => ({ id: 100 + i, status: "in_progress" }));
  const f = fakeApi({ in_progress: inProgress, queued: [{ id: 100, status: "queued" }] }, () => [job("in_progress")]);
  const v = measure({ maxRuns: MAX_RUNS, request: f.request });
  assert.equal(f.calls.filter((q) => q.includes("/jobs?per_page=100")).length, MAX_RUNS, "one full jobs call per examined run, never more");
  assert.equal(v.runsExamined, 30);
  assert.equal(v.runsLive, 35, "run 100 listed twice is one run");
  assert.equal(v.truncated, true);
  assert.equal(v.linux.inFlight, 30);
  assert.match(v.line, /30 of 35 live runs examined, a lower bound/);
});

test("measure: any API failure is an error, never an ok", () => {
  assert.match(measure({ request: () => ({ error: "HTTP 403" }) }).error, /runs \(queued\): HTTP 403/);
  assert.match(measure({ request: (q) => q.startsWith("actions/runs?status=queued&") ? { json: { total_count: 1, workflow_runs: [{ id: 9 }] } }
    : q.startsWith("actions/runs?") ? { json: { total_count: 0, workflow_runs: [] } } : { error: "HTTP 502" } }).error,
    /run #9 jobs: HTTP 502/);
  assert.match(measure({ request: () => ({ json: {} }) }).error, /no run array/);
});

// #2182: the hold applies only to a push that starts CI.
test("#2182: pushTargets reads the destination branch of every git push in a command", () => {
  const cur = "cursor/here-1";
  assert.deepEqual(pushTargets("git push", cur), [cur]);
  assert.deepEqual(pushTargets("git push -u origin cursor/topic-1234", cur), ["cursor/topic-1234"]);
  assert.deepEqual(pushTargets("git push origin HEAD", cur), [cur]);
  assert.deepEqual(pushTargets("git push origin @", cur), [cur]);
  assert.deepEqual(pushTargets("git push origin HEAD:refs/heads/cursor/x", cur), ["cursor/x"]);
  assert.deepEqual(pushTargets("git push origin sync-pr-a:cursor/a", cur), ["cursor/a"]);
  assert.deepEqual(pushTargets("git -C . push -o ci.skip origin cursor/x", cur), ["cursor/x"]);
  assert.deepEqual(pushTargets("git fetch && git push origin HEAD", cur), [cur]);
  assert.deepEqual(pushTargets("bash -c 'git push origin cursor/q'", cur), ["cursor/q"]);
  assert.deepEqual(pushTargets("git push origin cursor/a cursor/b", cur), ["cursor/a", "cursor/b"]);
  assert.equal(pushTargets("git push --tags origin", cur), null, "not a branch push: unknown");
  assert.equal(pushTargets("git push --all origin", cur), null);
  assert.equal(pushTargets("git push", ""), null, "detached HEAD: unknown");
  assert.equal(pushTargets("git status", cur), null, "no push at all");
});

test("#2182: pushStartsCi — every open PR starts CI, a draft included (2026-11-03: no opt-in); unknown answers never skip", () => {
  const pulls = (list) => (q) => { assert.match(q, /^pulls\?head=brycejmurrin:[^&]+&state=open&per_page=10$/); return { json: list }; };
  assert.equal(pushStartsCi("cursor/x", pulls([])).ci, false);
  assert.match(pushStartsCi("cursor/x", pulls([])).why, /no open PR/);
  assert.equal(pushStartsCi("cursor/x", pulls([{ number: 7, draft: true, labels: [] }])).ci, true, "a draft push runs the fast tier");
  assert.equal(pushStartsCi("cursor/x", pulls([{ number: 7, draft: true, labels: [] }])).why, "cursor/x: PR #7 (draft: fast tier)");
  assert.equal(pushStartsCi("cursor/x", pulls([{ number: 7, draft: true, labels: [], body: "CI: run" }])).why, "cursor/x: PR #7 (draft: fast tier)",
    "the retired body marker changes nothing");
  assert.equal(pushStartsCi("cursor/x", pulls([{ number: 8, draft: false, labels: [] }])).ci, true);
  assert.equal(pushStartsCi("claude/f1-game-project-26h3ng", () => assert.fail("no lookup")).ci, true, "the deploy branch always starts a run (pages.yml, the train)");
  assert.equal(pushStartsCi("cursor/x", () => ({ error: "HTTP 502" })).ci, null, "a failed lookup is unknown");
  // the CLI's decision over every target
  const noPr = pulls([]);
  assert.equal(pushVerdict("git push -u origin cursor/x", "cursor/x", noPr).skip, true);
  assert.match(pushVerdict("git push -u origin cursor/x", "cursor/x", noPr).line, /^= queue skip — push starts no CI \(cursor\/x: no open PR\)/);
  assert.equal(pushVerdict("git push --tags origin", "cursor/x", noPr).skip, false, "unknown target: measure");
  assert.equal(pushVerdict("git push origin cursor/a cursor/b", "", (q) => decodeURIComponent(q).includes("cursor/b")
    ? { json: [{ number: 9, draft: false, labels: [] }] } : { json: [] }).skip, false, "any target that starts CI measures");
});

test("the written status file is gitignored and the docs cite the tool and JOBS", () => {
  assert.match(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), /^apex-status\/$/m);
  // AGENTS.md dropped the gauge sentence on 2026-11-03 (plan §4.4); the path-scoped CI rule is its one live home.
  const rule = fs.readFileSync(path.join(ROOT, ".claude/rules/ci-tools.md"), "utf8");
  assert.match(rule, /tools\/ci\/queue-depth\.mjs/);
  assert.doesNotMatch(rule, />15 runs/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8"), />15 runs/);
  // The cursor-plugins/ copies this loop also read were deleted 2026-11-10 (W17: loaded by nothing).
});

// #2266: on 2026-10-15 ~17:30Z only 7–12 Linux jobs ran while 25–36 sat queued
// with no runner — the 40-slot model said "room". Report what is observed:
// running vs queued, and the oldest queued job's age; a stale queue holds.
test("#2266: running, queued and the oldest-queued age are reported; a starved queue holds", async () => {
  const { STARVED_AGE_MIN } = await import("../../tools/ci/queue-depth.mjs");
  assert.equal(STARVED_AGE_MIN, 10);
  const NOW = Date.parse("2026-10-15T17:45:00Z");
  const at = (minAgo) => new Date(NOW - minAgo * 60e3).toISOString();
  const q = (minAgo, os) => ({ ...job("queued", os), created_at: at(minAgo) });
  // 10 running / 30 queued, oldest 15 min: hold, and the age names the starvation.
  const starved = evaluate(countJobs([...many(10, "in_progress"), q(15), ...Array.from({ length: 29 }, () => q(2))]), { now: NOW });
  assert.equal(starved.verdict, "hold");
  assert.equal(starved.linux.oldestQueuedMin, 15);
  assert.ok(starved.reasons.includes("oldest queued Linux job 15 min ≥ 10 (10 running: runners starved)"), starved.reasons.join("|"));
  assert.match(reportLine(starved), /^= queue hold \(40 Linux jobs in flight \/ 40, 30 queued, 0 macOS \/ 5; 10 Linux running, oldest queued 15m\)/);
  // 38 running / 2 queued, fresh: ok.
  const busy = evaluate(countJobs([...many(38, "in_progress"), q(1), q(0)]), { now: NOW });
  assert.equal(busy.verdict, "ok");
  assert.equal(reportLine(busy), "= queue ok (40 Linux jobs in flight / 40, 2 queued, 0 macOS / 5; 38 Linux running, oldest queued 1m)");
  // Starvation with few queued: 3 running, 4 queued, oldest 12 min — under every count threshold, still a hold.
  const few = evaluate(countJobs([...many(3, "in_progress"), q(12), q(1), q(1), q(1)]), { now: NOW });
  assert.equal(few.verdict, "hold");
  // A macOS queue never drives the Linux age; no queued job, no age.
  const mac = evaluate(countJobs([q(30, "macos-latest"), ...many(5, "in_progress")]), { now: NOW });
  assert.equal(mac.linux.oldestQueuedMin, null);
  assert.ok(!mac.reasons.some((r) => /oldest queued/.test(r)));
  assert.match(reportLine(mac), /; 5 Linux running\)$/);
});

test("2026-10-26: a waiting run (environment gate) is not listed; queued, in_progress and pending are", () => {
  // #2266 listed `waiting` runs too; the one environment here (github-pages) has no
  // reviewers or wait timer, so a run never waits on it, and requested runs hold
  // no runner (system audit §7). `pending` is back since 2026-11-20 (next test).
  assert.deepEqual(RUN_STATUSES, ["queued", "in_progress", "pending"]);
  const f = fakeApi({ waiting: [{ id: 77, status: "waiting" }], queued: [{ id: 78, status: "queued" }] }, () => many(3, "queued"));
  const v = measure({ request: f.request });
  assert.ok(!f.calls.includes("actions/runs?status=waiting&per_page=100&page=1"));
  assert.equal(v.queued, 3, "the queued run's jobs still count");
});

test("an old queued job with half the slots running is a released lane leg, not starvation", () => {
  // 2026-10-15 23:27Z: one leg queued for seconds after 113 min `pending` read as 115 min starved, 36 running.
  const now = Date.parse("2026-10-15T23:27:00Z");
  const leg = { ...job("queued"), created_at: new Date(now - 115 * 60e3).toISOString() };
  const v = evaluate(countJobs([...many(36, "in_progress"), leg]), { now });
  assert.equal(v.verdict, "ok", v.reasons.join("|"));
  assert.equal(v.linux.oldestQueuedMin, 115, "the age is still reported");
});

test("a `pending` job waits in a CI lane, not for a runner: counted apart, never a hold", () => {
  // 2026-10-15 22:23Z: 30 lane-waiting legs since 20:42 read as starved runners while 7 of 40 ran.
  const old = Date.parse("2026-10-15T20:42:00Z"), now = Date.parse("2026-10-15T22:23:00Z");
  const lane = Array.from({ length: 30 }, () => ({ status: "pending", labels: ["ubuntu-latest"], created_at: new Date(old).toISOString() }));
  const v = evaluate(countJobs([...lane, ...many(7, "in_progress")]), { now });
  assert.equal(v.verdict, "ok");
  assert.equal(v.queued, 0);
  assert.equal(v.laneWaiting, 30);
  assert.equal(v.linux.oldestQueuedMin, null, "a lane wait is not a runner wait");
  assert.equal(reportLine(v), "= queue ok (7 Linux jobs in flight / 40, 0 queued, 0 macOS / 5; 7 Linux running, 30 waiting in CI lanes)");
});

// ── #2383: --wait, hysteresis and the trend ─────────────────────────────────
const gauge = (inFlight, queued) => {
  const v = evaluate(countJobs([...many(Math.max(0, inFlight - queued), "in_progress"), ...many(queued, "queued")]), { runsExamined: 1, runsLive: 1, now: 0 });
  return { ...v, line: reportLine(v) };
};
const clock = () => { let t = 0; return { now: () => t, wait: async (ms) => { t += ms; } }; };

test("--wait: holds until ok has held for 2 min, then exits 0 with the trend", async () => {
  const c = clock(), seq = [gauge(134, 98), gauge(112, 60), gauge(30, 2), gauge(28, 1), gauge(25, 0), gauge(20, 0), gauge(18, 0), gauge(17, 0)];
  const lines = [];
  const w = await waitForOk({ minutes: 30, intervalS: 30, measureFn: () => seq.shift(), ...c, report: (l) => lines.push(l) });
  assert.equal(w.code, 0);
  assert.deepEqual(w.trend.inFlight, [134, 112, 30, 28, 25, 20, 18]);
  assert.ok(lines[0].includes("hold") || lines[0].startsWith("= queue"), lines[0]);
  assert.match(lines.at(-1), /^= queue ok .*trend in-flight 134→112→30→28→25→20→18, queued 98→60→2→1→0→0→0/);
  assert.ok(lines.some((l) => l.startsWith("= queue settling")), "one ok poll is not a go");
  assert.equal(HYSTERESIS_MS, 120000);
});

test("--wait: a hold between oks resets the 2 min clock", async () => {
  const c = clock(), seq = [gauge(10, 0), gauge(10, 0), gauge(134, 98), gauge(10, 0), gauge(10, 0), gauge(10, 0), gauge(10, 0), gauge(10, 0)];
  const w = await waitForOk({ minutes: 30, intervalS: 30, measureFn: () => seq.shift(), ...c });
  assert.equal(w.code, 0);
  assert.equal(w.trend.inFlight.length, 8, "the early oks did not count once the hold interrupted them");
});

test("--wait: unknown and incomplete polls interrupt a quiet window", async () => {
  const idle = gauge(5, 0);
  for (const sample of [{ error: "HTTP 502" }, { ...idle, truncated: true }, { ...idle, estimated: true }]) {
    const c = clock(), readings = [idle, idle, sample, idle, idle, idle, idle, idle];
    const lines = [];
    const result = await waitForOk({ minutes: 4, intervalS: 30, measureFn: () => readings.shift(), ...c, report: (line) => lines.push(line) });
    assert.equal(result.code, 0);
    assert.equal(c.now(), 210_000);
    assert.equal(lines[2].split(" — ")[0], "= queue unknown");
    assert.equal(lines[3].split(" — ")[0], "= queue settling (ok for 0s of 120s)");
    assert.equal(lines.at(-1).split(" — ").at(-1).split("; ")[0], "ok held 120s");
  }
});

test("--wait: a low sampled count never settles the gauge by itself", async () => {
  const idle = gauge(5, 0);
  for (const sample of [{ ...idle, truncated: true }, { ...idle, estimated: true }]) {
    const lines = [];
    const result = await waitForOk({ minutes: 2, intervalS: 30, measureFn: () => sample, ...clock(), report: (line) => lines.push(line) });
    assert.equal(result.code, 124);
    assert.equal(lines.at(-1).split("; ")[0], "= queue timeout — still unknown after 2 min");
    assert.ok(lines.every((line) => !line.startsWith("= queue ok")));
  }
});

test("--wait: 124 on timeout with the last trend; an API error retries, three in a row exit 3", async () => {
  const c = clock();
  const lines = [];
  const w = await waitForOk({ minutes: 2, intervalS: 30, measureFn: () => gauge(134, 98), ...c, report: (l) => lines.push(l) });
  assert.equal(w.code, 124);
  assert.match(lines.at(-1), /^= queue timeout — still hold after 2 min; trend in-flight 134→134→134→134/);
  const e = clock(); let n = 0;
  const flaky = await waitForOk({ minutes: 30, intervalS: 30, measureFn: () => (++n <= 2 ? { error: "HTTP 502" } : gauge(5, 0)), ...e });
  assert.equal(flaky.code, 0, "two errors then readings: keep polling");
  const down = await waitForOk({ minutes: 30, intervalS: 30, measureFn: () => ({ error: "HTTP 502" }), ...clock() });
  assert.equal(down.code, 3);
});

test("2026-11-20: a CI run reads `pending` while its lane legs run: their in_progress jobs are counted", () => {
  // Run 44744533398 read status `pending` with 6 selected legs in_progress (14:58Z);
  // the gauge listed only queued/in_progress runs and said 9 Linux in flight while 24+ ran.
  const legs = [...Array.from({ length: 6 }, () => job("in_progress")), ...Array.from({ length: 20 }, () => job("pending"))];
  const f = fakeApi({ pending: [{ id: 44744533398, status: "pending" }] }, () => legs);
  const v = measure({ request: f.request });
  assert.equal(v.linux.running, 6, "a pending run's running legs hold runners");
  assert.equal(v.laneWaiting, 20, "its lane-waiting legs are counted apart");
  assert.equal(v.verdict, "ok");
});


test("#6279: empty queued attempts cannot hide running or pending-run Linux legs", () => {
  for (const status of ["in_progress", "pending"]) {
    const queued = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, status: "queued" }));
    const active = Array.from({ length: 8 }, (_, i) => ({ id: i + 101, status }));
    const f = fakeApi({ queued, [status]: active }, (id) => id < 100 ? [] : many(5, "in_progress"));
    const v = measure({ request: f.request });
    assert.equal(v.linux.running, 40, status);
    assert.equal(v.truncated, false, "remaining empty queued attempts are fully counted");
    assert.equal(optionalWorkAdmission(v).proceed, false);
  }
});

test("#6279: incomplete or estimated low counts cannot admit optional work", () => {
  const active = Array.from({ length: 31 }, (_, i) => ({ id: i + 1, status: "in_progress" }));
  const bounded = measure({ request: fakeApi({ in_progress: active }, () => [job("in_progress")]).request });
  assert.equal(bounded.linux.running, 30);
  assert.equal(optionalWorkAdmission(bounded).proceed, false);
  const queued = [{ id: 1, status: "queued" }, { id: 2, status: "queued" }];
  const estimate = measure({ maxRuns: 1, request: fakeApi({ queued }, () => [job("queued", "macos-latest"), job("queued")]).request });
  assert.equal(estimate.truncated, false);
  assert.equal(estimate.estimated, true, "one macOS sample cannot classify the whole run");
  assert.equal(optionalWorkAdmission(estimate).proceed, false);
  const empty = measure({ request: fakeApi({}, () => []).request });
  assert.equal(optionalWorkAdmission(empty).proceed, true, "complete idle snapshot admits work");
});

test("#6279: detailed jobs paginate and bounded or short responses defer admission", () => {
  const runs = [{ id: 1, status: "in_progress" }];
  const f = fakeApi({ in_progress: runs }, () => [...many(100, "completed"), ...many(40, "in_progress")]);
  const full = measure({ request: f.request });
  assert.equal(full.linux.running, 40);
  assert.equal(full.truncated, false);
  assert.equal(optionalWorkAdmission(full).proceed, false);
  const capped = measure({ request: fakeApi({ in_progress: runs }, () => [...many(300, "completed"), ...many(40, "in_progress")]).request });
  assert.equal(capped.linux.running, 0);
  assert.equal(capped.truncated, true);
  assert.equal(optionalWorkAdmission(capped).proceed, false);
  for (const endpoint of ["runs", "jobs"]) {
    const api = fakeApi({ in_progress: runs }, () => []);
    const partial = measure({ request: (q) => {
      const r = api.request(q);
      if (endpoint === "runs" ? q.includes("status=in_progress") : q.includes("/jobs?")) r.json.total_count = 40;
      return r;
    } });
    assert.equal(partial.truncated, true, endpoint);
    assert.equal(optionalWorkAdmission(partial).proceed, false, endpoint);
  }
});

test("#6279: run-list caps and malformed/API responses never prove spare capacity", () => {
  const runs = Array.from({ length: 301 }, (_, i) => ({ id: i + 1, status: "queued" }));
  const capped = measure({ maxCounted: 400, request: fakeApi({ queued: runs }, () => []).request });
  assert.equal(capped.truncated, true, "unlisted runs survive the examination accounting");
  assert.equal(optionalWorkAdmission(capped).proceed, false);
  for (const response of [{ error: "HTTP 502" }, { json: { jobs: [] } }, { json: { total_count: 2 } }]) {
    const api = fakeApi({ queued: [{ id: 1, status: "queued" }] }, () => []);
    for (const maxRuns of [0, 1]) {
      const failed = measure({ maxRuns, request: (q) => q.includes("/jobs?") ? response : api.request(q) });
      assert.ok(failed.error);
      assert.equal(optionalWorkAdmission(failed).proceed, false);
    }
  }
});
