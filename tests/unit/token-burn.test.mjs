// token-burn.mjs — Land's `github token: core.used=…` lines per UTC hour and per event (#9713). Pure over stubbed reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { ROOT } from "../helpers/root.mjs";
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

// #10891 (Bryce, 2026-12-11 06:59Z: post only): GITHUB_TOKEN's 1,000 calls/h per repo are kept for what needs that
// token. A bare `${{ github.token }}` in land.yml is allowed only in this ledger; anything else rides the app token
// with github.token as its fail-soft fallback (`steps.app.outputs.token || … || github.token`).
// gh(script, env): run a bash snippet with a fake `gh` that logs `token=<GH_TOKEN> gh <args>` and prints nothing.
function gh(script, env) {
  const dir = (fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true }), fs.mkdtempSync(path.join(ROOT, "artifacts", "tb-gh-"))), logf = path.join(dir, "log");
  fs.writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env bash\necho "token=\${GH_TOKEN:-} gh $*" >> "${logf}"\n`, { mode: 0o755 });
  const r = spawnSync("bash", ["-c", script], { env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, ...env }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const out = fs.existsSync(logf) ? fs.readFileSync(logf, "utf8").trim().split("\n") : [];
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}
const BARE = {
  resolve: "Bryce kept it (#10891): no secret where deploy-branch code runs with statuses: write (#7916 m2); it posts the waiting `gate`",
  "land-gate": "runs merge-result code: never a secret",
  "land-prewarm": "runs merge-result code: never a secret",
  "train-screen": "runs the fold's code: never a secret",
  kick_defer: "secret-free, no land environment (not moved by #10891)",
  "train-kick": "secret-free, no land environment (not moved by #10891)",
};
const FALLBACK = new Set(["${{ steps.app.outputs.token || github.token }}", "${{ steps.app.outputs.token || secrets.LAND_TOKEN || github.token }}"]);
const BARE_VARS = { GATE_TOKEN: "the `gate` status writer (ruleset integration 15368)", RESERVE_TOKEN: "rate_limit of GITHUB_TOKEN's own budget (free)" };

test("land.yml (#10891): a bare github.token only for `gate` writes, the reserve read, or jobs that hold no secret", () => {
  const land = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
  const stray = [];
  for (const [job, j] of Object.entries(land.jobs)) for (const st of j.steps || []) for (const [k, v] of Object.entries(st.env || {})) {
    if (typeof v !== "string" || !/github\.token/.test(v)) continue;
    if (v === "${{ github.token }}") { if (!BARE[job] && !BARE_VARS[k]) stray.push(`${job} ${st.id || st.name} ${k}`); }
    else assert.ok(FALLBACK.has(v), `${job} ${k}: github.token only as the app token's fallback, got ${v}`);
  }
  assert.deepEqual(stray, [], "a bare github.token outside the ledger: use the app token (land environment) or add a reasoned row");
  for (const job of Object.keys(BARE)) assert.ok(land.jobs[job], `ledger row ${job} names a real job`);
  for (const job of ["land-gate", "land-prewarm", "train-screen", "resolve"]) assert.equal(land.jobs[job].environment, undefined, `${job}: no land environment, so no app secret`);

  // post, run for real against a fake gh that logs the token of each call: every read rides GH_TOKEN (the app
  // token), only write_gate's `gate` POST rides GATE_TOKEN; app_limit reads both budgets.
  const post = land.jobs.post.steps.find((s) => s.id === "post");
  assert.equal(post.env.GH_TOKEN, "${{ steps.app.outputs.token || github.token }}");
  assert.equal(post.env.GATE_TOKEN, "${{ github.token }}");
  const lines = post.run.split("\n"), from = lines.findIndex((l) => /^\s*write_gate\(\) \{$/.test(l));
  const to = lines.findIndex((l, i) => i > from && l === lines[from].replace(/write_gate.*/, "}"));
  assert.ok(from > 0 && to > from, "write_gate is one function in post");
  const log = gh(`${lines.slice(from, to + 1).join("\n")}
R=o/r; AT_S=0; gate_errors=/dev/null; GITHUB_SERVER_URL=https://github.com; GITHUB_RUN_ID=1; GITHUB_STEP_SUMMARY=/dev/null
write_gate abc123 completed success title summary`, { GH_TOKEN: "app", GATE_TOKEN: "gate" });
  assert.deepEqual(log.map((l) => l.split(" ").slice(0, 4).join(" ")),
    ["token=app gh api repos/o/r/commits/abc123/statuses?per_page=100", "token=gate gh api --method"]);
  assert.ok(log[1].includes("repos/o/r/statuses/abc123"), "the GATE_TOKEN call is the status POST");
  assert.equal(gh(`${lines.slice(from, to + 1).join("\n")}
R=o/r; AT_S=0; gate_errors=/dev/null; GITHUB_SERVER_URL=x; GITHUB_RUN_ID=1; GITHUB_STEP_SUMMARY=/dev/null
write_gate abc123 completed success t s`, { GH_TOKEN: "app" })[1].split(" ")[0], "token=app", "no GATE_TOKEN (a fixture): GH_TOKEN posts");
  const mint = land.jobs.post.steps.find((s) => s.id === "app");
  for (const p of ["statuses", "checks", "actions"]) assert.equal(mint.with[`permission-${p}`], "read", `post's app token reads ${p}`);
  assert.equal(mint.with["permission-issues"], "write", "post's draft comment");
  // MEASURE: both budgets; post's GITHUB_TOKEN line is not token-burn's resolve sample.
  const limit = land.jobs.post.steps.find((s) => s.id === "app_limit");
  assert.deepEqual(gh(limit.run, { APP_TOKEN: "app", GATE_TOKEN: "gate" }).map((l) => l.split(" ").slice(0, 4).join(" ")),
    ["token=gate gh api rate_limit", "token=app gh api rate_limit"]);
  assert.equal(parseLine("github token (post): core.used=5 core.remaining=995"), null);
});
