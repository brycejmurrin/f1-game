// token-burn.mjs — Land's `github token: core.used=…` lines per UTC hour and per event (#9713). Pure over stubbed reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLine, sampleFromLog, spread, tables, main } from "../../tools/ci/token-burn.mjs";

const T = "2026-12-09T06:10:01.1234567Z ";
const WITH = [`${T}##[group]Run gh api rate_limit --jq '"github token: core.used=\\(.resources.core.used) core.remaining=\\(.resources.core.remaining)"'`,
  `${T}##[endgroup]`, `${T}github token: core.used=412 core.remaining=588`, `${T}merge_paused=false`].join("\n");
const WITHOUT = [`${T}::notice::PR #1: body edit leaves the Plan checklist and train manifest unchanged; nothing to re-gate`].join("\n");

test("parseLine reads used, remaining and the stamp; the script echo and a log without the line give null", () => {
  assert.deepEqual(parseLine(`${T}github token: core.used=412 core.remaining=588`), { used: 412, remaining: 588, at: "2026-12-09T06:10:01.1234567Z" });
  assert.deepEqual(parseLine("github token: core.used=7"), { used: 7, remaining: null, at: null }, "core.remaining missing");
  assert.equal(parseLine(`${T}gh api rate_limit --jq '"github token: core.used=\\(.resources.core.used)"'`), null);
  assert.deepEqual(sampleFromLog(WITH), { used: 412, remaining: 588, at: "2026-12-09T06:10:01.1234567Z" });
  assert.equal(sampleFromLog(WITHOUT), null);
  assert.equal(sampleFromLog(""), null);
});

test("spread keeps both ends and n items, or the whole list when it fits", () => {
  assert.deepEqual(spread([1, 2, 3], 5), [1, 2, 3]);
  assert.deepEqual(spread([0, 1, 2, 3, 4, 5, 6, 7, 8], 3), [0, 4, 8]);
  assert.deepEqual(spread([1, 2], 1), [1]);
});

test("tables: the hourly peak survives a reset inside the hour, and a drop is no step", () => {
  const s = [
    { at: "2026-12-09T06:05:00Z", event: "pull_request_target", used: 100, remaining: 900 },
    { at: "2026-12-09T06:20:00Z", event: "pull_request_target", used: 130, remaining: 870 },
    { at: "2026-12-09T06:40:00Z", event: "schedule", used: 12, remaining: 988 },        // the budget reset: used drops
    { at: "2026-12-09T06:50:00Z", event: "schedule", used: 20, remaining: 980 },
    { at: "2026-12-09T07:01:00Z", event: "pull_request_target", used: 50, remaining: 950 }, // a new hour: no step
  ];
  const { hourly, events } = tables(s);
  assert.deepEqual(hourly.map((h) => [h.hour, h.samples, h.peakUsed, h.lowRemaining]), [["2026-12-09T06:00Z", 4, 130, 870], ["2026-12-09T07:00Z", 1, 50, 950]]);
  assert.deepEqual(hourly[0].events, { pull_request_target: 2, schedule: 2 });
  assert.deepEqual(events, [
    { event: "pull_request_target", steps: 1, meanStep: 30, maxStep: 30 },
    { event: "schedule", steps: 1, meanStep: 8, maxStep: 8 },
  ]);
});

test("tables: per-event mean and max step, samples taken out of order", () => {
  const s = [
    { at: "2026-12-09T08:30:00Z", event: "pull_request_target", used: 40, remaining: null },
    { at: "2026-12-09T08:00:00Z", event: "pull_request_target", used: 10, remaining: null },
    { at: "2026-12-09T08:10:00Z", event: "pull_request_target", used: 20, remaining: null },
  ];
  const { hourly, events } = tables(s);
  assert.equal(hourly[0].lowRemaining, null);
  assert.deepEqual(events, [{ event: "pull_request_target", steps: 2, meanStep: 15, maxStep: 20 }]);
});

const RUNS = [
  { id: 1, event: "pull_request_target", created_at: "2026-12-09T06:00:00Z" },
  { id: 2, event: "pull_request_target", created_at: "2026-12-09T06:10:00Z" },
  { id: 3, event: "schedule", created_at: "2026-12-09T06:20:00Z" },
];
const run = (argv, { logs, conclusion = "success" } = {}) => {
  const out = [], asked = [];
  const code = main(argv, { log: (l) => out.push(l), now: () => new Date("2026-12-09T07:00:00Z"),
    logs: logs || ((id) => (id === 102 ? WITHOUT : `2026-12-09T06:0${id - 100}:00Z github token: core.used=${id} core.remaining=${1000 - id}`)),
    request: (p) => { asked.push(p); if (p.startsWith("actions/workflows/land.yml/runs")) return { json: { workflow_runs: RUNS } };
      const m = /^actions\/runs\/(\d+)\/jobs/.exec(p); return m ? { json: { jobs: [{ id: 900, name: "post" }, { id: 100 + Number(m[1]), name: "resolve", conclusion }] } } : { error: "HTTP 404" }; } });
  return { code, out, asked };
};

test("main lists the window, reads the resolve logs and counts a run without the line", () => {
  const { code, out, asked } = run(["--since", "2026-12-09T05:43:42Z", "--json"]);
  assert.equal(code, 0);
  assert.equal(asked[0], "actions/workflows/land.yml/runs?created=%3E%3D2026-12-09T05%3A43%3A42Z&per_page=100&page=1");
  const r = JSON.parse(out[0]);
  assert.deepEqual([r.runs, r.read, r.skipped, r.noLine], [3, 3, 0, 1]);
  assert.equal(r.hourly[0].samples, 2);
  assert.equal(r.window.hours, 1.3);
});

test("main: --max caps the reads and says so; an unreadable log is exit 3; bad flags are exit 2", () => {
  const capped = run(["--hours", "2", "--max", "2", "--json"]);
  assert.equal(capped.code, 0);
  const c = JSON.parse(capped.out[0]);
  assert.deepEqual([c.runs, c.read, c.skipped], [3, 2, 1], "a capped pass says how many it skipped");
  assert.equal(run(["--hours", "2"], { logs: () => null }).code, 3);
  const cancelled = run(["--hours", "2", "--json"], { logs: () => null, conclusion: "cancelled" });
  assert.equal(cancelled.code, 0, "a resolve job cancelled before it logged is no line, not a read failure");
  assert.equal(JSON.parse(cancelled.out[0]).noLine, 3);
  assert.equal(run(["--hours", "x"]).code, 2);
  assert.equal(run(["--hours", "2", "--since", "2026-12-09T00:00:00Z"]).code, 2);
  assert.equal(run(["--bogus"]).code, 2);
});
