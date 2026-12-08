// leg-early-exit — a selected browser leg stops (red, never green) once a guard, node-suite or sweep job of its run
// attempt has failed (CI review 2026-12-03 row 8, PR #8353).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { upstreamRed, STOP_ON, watchVerdict, kickArgs, watchRun, newestCiRun, ciRunJobs } from "../../tools/ci/leg-early-exit.mjs";

const ciWorkflow = fs.readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
const job = (name, conclusion, status = "completed") => ({ name, conclusion, status, html_url: `u/${name}` });

test("a failed guard shard, node row, sweep shard or lint stops the leg", () => {
  for (const name of ["Structural guards (tooling B)", "Structural guards", "Pure-node unit suites (vm-b1)",
    "Per-circuit geometry sweeps (3of4)", "Parts option-resolution census", "Workflow and shader lints", "ci / Structural guards (tooling A)"]) {
    const red = upstreamRed([job("Select specs for this change", "success"), job(name, "failure")]);
    assert.ok(red, name);
    assert.equal(red.name, name.replace(/^ci \/ /, ""));
  }
  assert.equal(upstreamRed([job("Pure-node unit suites (slow)", "timed_out")]).conclusion, "timed_out");
});

test("nothing else stops it: a browser job's red, a cancel, a job in flight, a lookalike name", () => {
  assert.equal(upstreamRed([]), null);
  assert.equal(upstreamRed(null), null);
  assert.equal(upstreamRed([job("Smoke (page boots, __apex responds)", "failure")]), null, "browser jobs are this gate's peers");
  assert.equal(upstreamRed([job("Selected specs (change-aware gate) (selected-1)", "failure")]), null, "a sibling leg never stops another");
  assert.equal(upstreamRed([job("Structural guards (tooling A)", "cancelled")]), null, "cancelled is not a verdict (rule 8)");
  assert.equal(upstreamRed([job("Structural guards (tooling A)", null, "in_progress")]), null);
  assert.equal(upstreamRed([job("Structural guards (tooling A)", "success"), job("Structural guardsX", "failure")]), null);
});

test("every STOP_ON prefix is a real ci.yml job name", () => {
  const names = Object.values(parseYAML(ciWorkflow).jobs).map((j) => String(j.name || "").replace(/ \(\$\{\{.*$/, ""));
  for (const p of STOP_ON) assert.ok(names.includes(p), `${p} names a ci.yml job`);
});

test("ci.yml wiring: each PR leg asks before setup and before its spec, and the job may read its run's jobs", () => {
  const sel = parseYAML(ciWorkflow).jobs.selected;
  assert.equal(sel.needs.length, 1, "still no needs: guards (the comment on the job prices the queue hop)");
  assert.deepEqual(sel.needs, ["select"]);
  assert.equal(sel.permissions.actions, "read");
  assert.equal(sel.permissions.contents, "read");
  const names = sel.steps.map((s) => s.name || s.uses || "");
  const asks = sel.steps.map((s, i) => [s, i]).filter(([s]) => /node tools\/ci\/leg-early-exit\.mjs$/.test(String(s.run || "").trim()));
  assert.equal(asks.length, 2);
  for (const [s] of asks) {
    assert.equal(s.if, "inputs.concurrency_key == '' && github.event_name == 'pull_request'", "a PR run only: the train's and the nightly's legs run whole");
    assert.deepEqual(s.env, { GH_TOKEN: "${{ github.token }}" });
  }
  const setup = names.findIndex((n) => /setup-apex/.test(n));
  const run = names.findIndex((n) => /^Run the selection/.test(n));
  assert.ok(asks[0][1] < setup, "the first ask comes before npm ci");
  assert.ok(asks[1][1] > setup && asks[1][1] < run, "the second comes just before the spec");
  assert.ok(asks[1][1] < names.indexOf("Mark the run step reached"), "a stopped leg never marks the run step reached");
});

// #9340 row G: train-red-watch.yml polls the train PR's ci.yml run (by head sha) and kicks land.yml's red-train build on the first red job.
test("#9340 row G: the train watch kicks on the first failed guard/node/sweep/lint job, ends when they all pass, waits otherwise", () => {
  const sel = job("Select specs for this change", "success");
  assert.equal(watchVerdict([sel, job("Structural guards (tooling D)", "failure"), job("Structural guards (tooling B)", null, "in_progress")]).act, "kick",
    "#9295: tooling D red while B still runs: kick now");
  assert.equal(watchVerdict([sel, job("Structural guards (tooling A)", "success"), job("Structural guards", null, "queued")]).act, "wait", "guards still open");
  assert.equal(watchVerdict([sel, job("Structural guards", "success"), job("Pure-node unit suites (vm-b1)", null, "in_progress")]).act, "wait", "a node row still runs");
  assert.equal(watchVerdict([sel, job("Structural guards", "success"), job("Pure-node unit suites (vm-b1)", "success"), job("Selected specs (change-aware gate) (1)", null, "in_progress")]).act, "done",
    "browser legs are not watched: a browser red (quarantine is the build's) never kicks from here");
  assert.equal(watchVerdict([sel, job("Selected specs (change-aware gate) (1)", "failure")]).act, "wait", "a browser leg's red is not a kick");
  assert.deepEqual(kickArgs("o/r", "9"), ["api", "--method", "POST", "repos/o/r/actions/workflows/land.yml/dispatches",
    "-f", "ref=claude/f1-game-project-26h3ng", "-f", "inputs[stale]=true", "-f", "inputs[red]=9"]);
  // The poll: an unreadable read and a green read wait, the first red dispatches once and stops.
  const ci = (jobs) => ({ id: 777, jobs });   // the train's ci.yml run, never this watch's own run (555)
  const reads = [null, ci([sel, job("Structural guards (tooling A)", null, "in_progress")]), ci([sel, job("Structural guards (tooling D)", "failure")])];
  const calls = [], slept = [], logs = [];
  let t = 0;
  const states = ["open", "closed"];
  const gh = (cmd, args) => { calls.push([cmd, ...args].join(" ")); return args.includes(".state") ? { status: 0, stdout: `${states.shift()}\n` } : { status: 0 }; };
  const v = watchRun({ env: { GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "555" }, pr: "9", read: () => reads.shift(), run: gh,
    sleep: (ms) => { slept.push(ms); t += ms; }, now: () => t, log: (s) => logs.push(s) });
  assert.equal(v.act, "kick");
  assert.equal(v.kicked, true);
  assert.equal(slept.length, 3, "two waits before the red read, one while the train is still open");
  assert.deepEqual(calls, ["gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=claude/f1-game-project-26h3ng -f inputs[stale]=true -f inputs[red]=9",
    "gh api repos/o/r/pulls/9 --jq .state", "gh api repos/o/r/pulls/9 --jq .state", "gh api --method POST repos/o/r/actions/runs/777/cancel"],
    "#9345 row E: once the build closed the train, its CI run is cancelled and its queued legs never start");
  assert.equal(v.cancelled, true);
  assert.equal(logs.at(-2), "train-red-watch: Structural guards (tooling D) concluded failure; the train build is kicked (red=9) and closes train #9");
  // A train the build leaves open (a quarantined flake: failFastJob waits) is never cancelled.
  calls.length = 0; t = 0;
  const open = watchRun({ env: { GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "555" }, pr: "9", read: () => ci([job("Structural guards (tooling D)", "failure")]),
    run: (cmd, args) => { calls.push(args.join(" ")); return args.includes(".state") ? { status: 0, stdout: "open\n" } : { status: 0 }; },
    sleep: (ms) => { t += ms; }, now: () => t, everyMs: 10, closeMs: 25, log: (s) => logs.push(s) });
  assert.equal(open.cancelled, false);
  assert.equal(calls.some((c) => c.includes("/cancel")), false, "an open train: nothing cancelled");
  assert.equal(logs.at(-1), "train-red-watch: train #9 still open (the build waits, e.g. on a quarantined flake); nothing cancelled");
  // A failed dispatch warns; out of time stops without a kick.
  const w = watchRun({ env: {}, pr: "9", read: () => ci([job("Workflow and shader lints", "failure")]), run: () => ({ status: 1, stderr: "HTTP 403" }), sleep: () => {}, log: (s) => logs.push(s) });
  assert.equal(w.kicked, false);
  assert.equal(w.cancelled, false, "no kick, no cancel");
  assert.equal(logs.at(-1), "::warning::train-red-watch: Workflow and shader lints failed but the kick dispatch failed (HTTP 403); the next cron or sweep build closes this train");
  t = 0;
  const late = watchRun({ env: {}, pr: "9", read: () => ci([job("Structural guards", null, "in_progress")]), run: () => assert.fail("no kick"), sleep: (ms) => { t += ms; }, now: () => t, everyMs: 10, maxMs: 25, log: () => {} });
  assert.equal(late.act, "wait");
});

// The watch is its own workflow (2026-12-08: as a ci.yml job its actions: write failed pages.yml's call at startup),
// so it finds the train's CI run by the PR's head sha: the newest ci.yml pull_request run, at its latest attempt.
test("the train watch reads the newest ci.yml pull_request run on the head sha, at that run's latest attempt", () => {
  const sha = "a".repeat(40);
  const listing = JSON.stringify({ workflow_runs: [
    { id: 1, head_sha: sha, event: "pull_request", created_at: "2026-12-08T15:00:00Z", run_attempt: 1 },
    { id: 3, head_sha: sha, event: "pull_request", created_at: "2026-12-08T15:05:00Z", run_attempt: 2 },
    { id: 4, head_sha: "b".repeat(40), event: "pull_request", created_at: "2026-12-08T15:09:00Z" },
    { id: 5, head_sha: sha, event: "workflow_dispatch", created_at: "2026-12-08T15:09:00Z" }] });
  assert.deepEqual(newestCiRun(listing, sha), { id: 3, attempt: 2 });
  assert.equal(newestCiRun(JSON.stringify({ workflow_runs: [] }), sha), null, "no run yet: the watch waits");
  assert.equal(newestCiRun("not json", sha), null);
  const calls = [];
  const gh = (args) => { calls.push(args[1]); return args[1].includes("/workflows/ci.yml/runs")
    ? { status: 0, stdout: listing } : { status: 0, stdout: JSON.stringify({ jobs: [job("Structural guards", "success")] }) }; };
  const got = ciRunJobs({ GITHUB_REPOSITORY: "o/r", HEAD_SHA: sha }, gh);
  assert.equal(got.id, 3);
  assert.equal(got.jobs.length, 1);
  assert.deepEqual(calls, [`repos/o/r/actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=20`,
    "repos/o/r/actions/runs/3/attempts/2/jobs?per_page=100&page=1"]);
  assert.equal(ciRunJobs({ GITHUB_REPOSITORY: "o/r", HEAD_SHA: "" }, () => assert.fail("no sha, no read")), null);
  assert.equal(ciRunJobs({ GITHUB_REPOSITORY: "o/r", HEAD_SHA: sha }, () => ({ status: 1 })), null, "a failed listing waits");
});
