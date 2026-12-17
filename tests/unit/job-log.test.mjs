// job-log.mjs — a job log by job or run id, cleaned (bash-mining 2026-12-08 rows 4-5). Pure over stubbed reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLog, grepLines, pickJobs, main } from "../../tools/ci/job-log.mjs";

const T = "2026-12-08T14:49:51.1234567Z ";
const LOG = [`${T}##[group]Run node tools/ci/merge-train.mjs`, `${T}\x1b[36;1mnode tools/ci/merge-train.mjs\x1b[0m`, `${T}##[endgroup]`,
  `${T}car #9394 0275902d: ok`, `${T}not ok 3 - folds ids`, `${T}  ---`, `${T}= merge-train idle — cars=#9394: too few cars`, `${T}##[error]Process completed with exit code 1.`, ""].join("\n");
const JOBS = [{ id: 11, name: "merge train screen", status: "completed", conclusion: "success" }, { id: 12, name: "merge train", status: "completed", conclusion: "failure", started_at: "2026-12-08T14:00:00Z", completed_at: "2026-12-08T14:02:30Z" },
  { id: 13, name: "retry", status: "completed", conclusion: "skipped" }, { id: 14, name: "late", status: "in_progress", conclusion: null }];
const run = (argv, { logs = () => LOG, jobs = JOBS } = {}) => {
  const out = [], wrote = [];
  const code = main(argv, { log: (l) => out.push(l), logs, write: (f, s) => wrote.push([f, s]),
    request: (p) => (/^actions\/runs\/48\/jobs/.test(p) ? { json: { jobs } } : p === "actions/runs/48" ? { json: { id: 48, name: "Land", event: "pull_request_target", status: "in_progress", conclusion: null, head_sha: "0275902d".padEnd(40, "0"), run_attempt: 1 } } : { error: "HTTP 404" }) });
  return { code, out, wrote };
};

test("cleanLog strips the timestamp and colour codes and drops runner group markers", () => {
  const l = cleanLog(LOG);
  assert.equal(l[0], "node tools/ci/merge-train.mjs");
  assert.equal(l[1], "car #9394 0275902d: ok");
  assert.equal(l.at(-1), "##[error]Process completed with exit code 1.", "an ##[error] line is kept");
  assert.ok(!l.some((x) => /##\[(group|endgroup)\]/.test(x)));
});

test("grepLines numbers matches, adds context with a -- between blocks, and reports a cut at --max", () => {
  const lines = ["a", "hit 1", "b", "c", "d", "hit 2", "e"];
  assert.deepEqual(grepLines(lines, /hit/), { lines: ["2: hit 1", "6: hit 2"], total: 2, cut: false });
  assert.deepEqual(grepLines(lines, /hit/, { context: 1 }).lines, ["1: a", "2: hit 1", "3: b", "--", "5: d", "6: hit 2", "7: e"]);
  assert.deepEqual(grepLines(lines, /hit/, { max: 1 }), { lines: ["2: hit 1"], total: 2, cut: true });
});

test("pickJobs: failed jobs by default, --job by name whatever the state, --all every completed job", () => {
  assert.deepEqual(pickJobs(JOBS).map((j) => j.id), [12]);
  assert.deepEqual(pickJobs(JOBS, { name: /^merge train/i }).map((j) => j.id), [11, 12]);
  assert.deepEqual(pickJobs(JOBS, { all: true }).map((j) => j.id), [11, 12, 13]);
});

test("--run reads the failed job: failing test titles and the tail up to the last ##[error]", () => {
  const r = run(["--run", "48"]);
  assert.equal(r.code, 0);
  assert.equal(r.out[0], "== job 12 merge train (failure) — 6 lines");
  assert.ok(r.out.some((l) => /^test: folds ids/.test(l)), r.out.join("\n"));
  assert.equal(r.out.at(-1), "| ##[error]Process completed with exit code 1.");
});

test("--run --job --grep prints only the matching lines; --list reads no log; --save writes the cleaned log", () => {
  const g = run(["--run", "48", "--job", "^merge train$", "--grep", "^= merge-train|#9394", "--save", "scratch/logs"]);
  assert.equal(g.out[0], "== job 12 merge train (failure) — 2 match(es) in 6 lines · saved scratch/logs/job-12.log");
  assert.deepEqual(g.out.slice(1), ["2: car #9394 0275902d: ok", "5: = merge-train idle — cars=#9394: too few cars"]);
  assert.equal(g.wrote[0][0], "scratch/logs/job-12.log");
  assert.ok(!/2026-12-08T/.test(g.wrote[0][1]));
  let read = 0;
  const l = run(["--run", "48", "--list"], { logs: () => { read++; return LOG; } });
  assert.equal(read, 0);
  assert.equal(l.out[1], "12 completed failure 2.5m merge train");
  assert.equal(l.out[3], "14 in_progress - - late");
  assert.equal(l.out.at(-1), "= job-log run 48 Land (pull_request_target) in_progress/- head=0275902d attempt 1: 4 jobs, 1 failed, 1 not finished");
});

test("a green run says so with exit 0; an unreadable log or run exits 3; bad usage exits 2", () => {
  const green = run(["--run", "48"], { jobs: JOBS.filter((j) => j.id !== 12) });
  assert.equal(green.code, 0);
  assert.equal(green.out[0].split(" (")[0], "= job-log run 48: no failed job among 3");
  const gone = run(["77"], { logs: () => null });
  assert.equal(gone.code, 3);
  assert.equal(gone.out[0].split(" (")[0], "== job 77 — log unavailable");
  assert.equal(run(["--run", "49"]).code, 3);
  for (const argv of [[], ["abc"], ["--job", "x"], ["12", "--grep", "("], ["12", "--save", "/tmp/x"], ["12", "--context", "x"], ["12", "--nope"]]) assert.equal(run(argv).code, 2, argv.join(" "));
  const j = JSON.parse(run(["12", "--grep", "not ok", "--json"]).out.join("\n"));
  assert.deepEqual(Object.keys(j), ["jobs", "errors"]);
  assert.deepEqual(j.jobs[0].matches, ["3: not ok 3 - folds ids"]);
});

test("#10729 C6: --run pages the jobs list, so a failed job past the first 100 is found", () => {
  const many = Array.from({ length: 103 }, (_, i) => ({ id: 1000 + i, name: `shard ${i}`, status: "completed", conclusion: i === 101 ? "failure" : "success" }));
  const calls = [], out = [];
  const code = main(["--run", "48"], { log: (l) => out.push(l), logs: () => LOG, write: () => {},
    request: (p) => { calls.push(p); const m = /^actions\/runs\/48\/jobs\?filter=latest&per_page=100&page=(\d+)$/.exec(p);
      return m ? { json: { total_count: many.length, jobs: many.slice((m[1] - 1) * 100, m[1] * 100) } } : { error: "HTTP 404" }; } });
  assert.equal(code, 0, out.join("\n"));
  assert.deepEqual(calls.filter((c) => c.includes("/jobs")), ["actions/runs/48/jobs?filter=latest&per_page=100&page=1", "actions/runs/48/jobs?filter=latest&per_page=100&page=2"]);
  assert.ok(out.some((l) => l.includes("== job 1101 shard 101 (failure)")), out.join("\n"));
});

test("a failed log read keeps its status: a redirect 403 names the connector route, a 401 the token, a 404 stays expired (#12854)", async () => {
  const { jobLog } = await import("../../tools/ci/ci-watch.mjs");
  const reply = (r) => () => r;
  assert.deepEqual(jobLog(5, reply({ status: 200, text: "ok" })), { text: "ok", status: 200 });
  assert.equal(jobLog(5, reply({ status: 404, text: "" })), null);
  const blob = jobLog(5, reply({ status: 403, text: "<Error/>", redirected: true }));
  assert.equal(blob.status, 403);
  assert.equal(blob.why, "HTTP 403 on the blob-storage log redirect: read it with the connector `fetch_workflow_job_logs 5`");
  assert.equal(jobLog(5, reply({ status: 401, authExpired: true })).why, "token expired: use the connector or hand off");
  const r403 = run(["77"], { logs: (id) => jobLog(id, reply({ status: 403, text: "", redirected: true })) });
  assert.equal(r403.code, 3);
  assert.deepEqual(r403.out, ["== job 77 — log unavailable (HTTP 403 on the blob-storage log redirect: read it with the connector `fetch_workflow_job_logs 77`)"]);
  const gone = run(["77"], { logs: (id) => jobLog(id, reply({ status: 404 })) });
  assert.match(gone.out[0], /still running, expired or not a job id; --run <id> --list/);
});
