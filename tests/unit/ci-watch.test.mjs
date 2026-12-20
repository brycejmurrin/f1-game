/* ci-watch.test.mjs — the CI watcher's verdict is the one AGENTS.md rule 8 asks
 * for, and every job result becomes exactly one event.
 *
 * The watcher is what an agent trusts instead of waiting, so the failure modes
 * that matter are: the designed push/PR dedupe (a push run the PR run cancelled
 * on the same SHA) read as a red; a finished-but-failed run read as "running"
 * or green; and a job reported twice (Monitor turns every line into a message).
 *
 * Run: node --test tests/unit/ci-watch.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runsForSha, inheritedNotes, baseRunFor, latestPerWorkflow, verdict, newJobEvents, wantsAnnotations, pagesVerdictRun, noneVerdict, openPrFor, watchSha, api, supersededBy, resolveSha, cancelledExternal, supersededByPr, fileState, waitingJobs, USAGE } from "../../tools/ci/ci-watch.mjs";
import { githubToken, NO_TOKEN_HINT } from "../../tools/ci/github-token.mjs";
import * as ciWatch from "../../tools/ci/ci-watch.mjs";
import fs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { cleanEnv } from "../helpers/clean-env.mjs";

const run = (id, name, status, conclusion, created) => ({ id, name, status, conclusion, created_at: created });
const job = (id, name, status, conclusion, steps = []) => ({ id, name, status, conclusion, steps, html_url: `u/${id}` });

test("USAGE points at skill steward — not a nonexistent AGENTS.md §Watching CI and Pages", () => {
  // Hunt TOOLING-HUNT-2026-11-09 #18. equal+/re/.test keeps assertPinsAll flat.
  const r = spawnSync(process.execPath, [nodePath.resolve("tools/ci/ci-watch.mjs"), "--help"], { encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0);
  assert.equal(
    /skill steward/.test(USAGE) && !/§Watching CI and Pages/.test(USAGE)
      && /skill steward/.test(r.stdout) && !/§Watching CI and Pages/.test(r.stdout),
    true,
  );
});

test("the newest run per workflow wins, so a superseded push run is not a red", () => {
  const runs = latestPerWorkflow([
    run(1, "CI", "completed", "cancelled", "2026-09-24T00:00:00Z"),   // push run, cancelled by the PR run
    run(2, "CI", "completed", "success", "2026-09-24T00:00:05Z"),
  ]);
  assert.deepEqual(runs.map((r) => r.id), [2], "only the newest CI run counts");
  assert.equal(verdict(runs, { 2: [job(9, "guards", "completed", "success")] }).state, "passed");
});

test("a same-second tie goes to the higher run id, whatever order the API lists them in", () => {
  const cancelled = run(10, "CI", "completed", "cancelled", "2026-10-03T07:15:09Z");   // the draft run the ready run cancelled
  const live = run(11, "CI", "in_progress", null, "2026-10-03T07:15:09Z");
  for (const order of [[cancelled, live], [live, cancelled]]) {
    assert.deepEqual(latestPerWorkflow(order).map((r) => r.id), [11], "the newer (higher-id) run counts");
  }
  assert.equal(verdict(latestPerWorkflow([live, cancelled]), { 11: [] }).state, "running", "not a false `cancelled`");
});

test("a same-second tie prefers the live run over a cancelled twin even when the cancelled one has the higher id (#2944)", () => {
  const live = run(39193176583, "CI", "in_progress", null, "2026-10-19T03:07:33Z");
  const cancelled = run(39193176639, "CI", "completed", "cancelled", "2026-10-19T03:07:33Z");
  for (const order of [[cancelled, live], [live, cancelled]]) {
    assert.deepEqual(latestPerWorkflow(order).map((r) => r.id), [live.id]);
  }
  assert.equal(verdict(latestPerWorkflow([cancelled, live]), { [live.id]: [] }).state, "running");
  const done = { ...live, status: "completed", conclusion: "success" };
  assert.equal(verdict(latestPerWorkflow([cancelled, done]), { [done.id]: [job(1, "g", "completed", "success")] }).state, "passed");
});

test("verdict: failed as soon as a job fails, done only when every run completed", () => {
  const live = [run(1, "CI", "in_progress", null, "t")];
  const v = verdict(live, { 1: [job(1, "a", "completed", "failure"), job(2, "b", "in_progress", null)] });
  assert.equal(v.state, "failed", "a failed job is a red before the run ends");
  assert.equal(v.done, false, "…but the watcher keeps reporting the remaining jobs");
  const done = [run(1, "CI", "completed", "failure", "t")];
  assert.equal(verdict(done, { 1: [job(1, "a", "completed", "failure")] }).done, true);
  assert.equal(verdict([], {}).state, "none", "no run yet is not green");
  const cancelled = verdict([run(1, "CI", "completed", "cancelled", "t")], { 1: [job(1, "a", "completed", "cancelled")] });
  assert.equal(cancelled.state, "cancelled", "a cancelled run with no newer sibling is surfaced, not passed");
  assert.equal(verdict([run(1, "CI", "completed", "failure", "t")], { 1: [job(1, "a", "completed", "success")] }).state, "failed",
    "a run that concluded failure with no failed job (setup error) is still a red");
});

test("each finished job is one event; skipped jobs are silent; a red names its step and URL", () => {
  const seen = new Set();
  const jobs = [
    job(1, "Smoke (1)", "completed", "success"),
    job(2, "Smoke (2)", "completed", "failure", [{ name: "checkout", conclusion: "success" }, { name: "Run smoke shard", conclusion: "failure" }]),
    job(3, "GPU", "completed", "skipped"),
    job(4, "Sweeps", "in_progress", null),
  ];
  const first = newJobEvents(jobs, seen, "CI");
  assert.deepEqual(first.map((e) => e.line), [
    "CI › Smoke (1) → success",
    'CI › Smoke (2) → failure — step "Run smoke shard" u/2',
  ]);
  assert.equal(newJobEvents(jobs, seen, "CI").length, 0, "a job already reported is never reported again");
  jobs[3] = job(4, "Sweeps", "completed", "success");
  assert.deepEqual(newJobEvents(jobs, seen, "CI").map((e) => e.line), ["CI › Sweeps → success"]);
});

test("only a failed or timed-out job gets its annotations printed", () => {
  // A cancelled job's annotation is the designed draft/ready dedupe ("higher
  // priority waiting request"); printed, every one became a Monitor event.
  assert.equal(wantsAnnotations(job(1, "a", "completed", "failure")), true);
  assert.equal(wantsAnnotations(job(2, "a", "completed", "timed_out")), true);
  assert.equal(wantsAnnotations(job(3, "a", "completed", "cancelled")), false);
  assert.equal(wantsAnnotations(job(4, "a", "completed", "success")), false);
});

test("--pages reads the NEWEST train run that contains the SHA", () => {
  // Oldest-first returned on the first finished run: a waiting train run a
  // later tick replaced (cancelled) or an older red read as the verdict while
  // a newer run was about to ship the commit.
  const runs = [   // newest first, as the API lists them
    { id: 3, head_sha: "c", status: "in_progress", conclusion: null },
    { id: 2, head_sha: "b", status: "completed", conclusion: "cancelled" },
    { id: 1, head_sha: "a", status: "completed", conclusion: "failure" },
  ];
  const has = (set) => (h) => set.includes(h);
  assert.equal(pagesVerdictRun(runs, has(["a", "b", "c"])).id, 3, "a newer containing run supersedes older verdicts");
  assert.equal(pagesVerdictRun(runs, has(["a"])).id, 1, "only the old run contains it: that is the verdict");
  assert.equal(pagesVerdictRun(runs, has([])), null, "no containing run yet");
});

test("no run yet: none only without a PR; a conflicting PR is blocked, never green", () => {
  const MIN = 60_000;
  assert.equal(noneVerdict(null, 2 * MIN), "wait", "give a docs-only push its 3 minutes");
  assert.equal(noneVerdict(null, 4 * MIN), "none");
  // GitHub starts no pull_request run while the PR conflicts (2026-09-25: read as green).
  assert.equal(noneVerdict({ number: 321, mergeable_state: "dirty" }, 4 * MIN), "blocked");
  // A PR's run can start minutes after the push while the merge ref builds.
  assert.equal(noneVerdict({ number: 321, mergeable_state: "clean" }, 4 * MIN), "wait");
  assert.equal(noneVerdict({ number: 321, mergeable_state: "unknown" }, 11 * MIN), "late");
  // The runs search can lag a live run (PR #537, 2026-09-30: ten minutes of an
  // empty list, `none-yet`, while CI was running). Check runs on the commit
  // mean CI exists: keep waiting, whatever the clock or the PR says.
  assert.equal(noneVerdict({ number: 537, mergeable_state: "blocked" }, 11 * MIN, 3), "indexing");
  assert.equal(noneVerdict(null, 4 * MIN, 1), "indexing", "not `none` — a docs-only verdict needs the checks empty too");
  assert.equal(noneVerdict({ number: 321, mergeable_state: "dirty" }, 4 * MIN, 2), "indexing");
});

test("githubToken: env wins; else gh auth token; never invents a token", () => {
  assert.equal(githubToken({ env: { GH_TOKEN: "from-gh" }, gh: () => "from-cli" }), "from-gh");
  assert.equal(githubToken({ env: { GITHUB_TOKEN: "from-actions" }, gh: () => "from-cli" }), "from-actions");
  assert.equal(githubToken({ env: {}, gh: () => "from-cli" }), "from-cli");
  assert.equal(githubToken({ env: {}, gh: () => null }), null);
  assert.match(NO_TOKEN_HINT, /gh auth login/);
});

const SHA = "4dc3d6226176b48601a9e9cb0612989cc7ec916b";
const associated = `commits/${SHA}/pulls?per_page=100&page=1`;
const pr = (number = 738, head = SHA, state = "open") => ({ number, state, head: { sha: head } });

function watchCli(flags, routes) {
  // Run the actual CLI in a fresh process with all GitHub I/O stubbed.
  const fixture = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { pathToFileURL } from "node:url";
    const { sha, script, flags, routes } = JSON.parse(process.argv[1]);
    childProcess.spawnSync = (command, args) => {
      if (command === "git") return { status: 0, stdout: sha };
      if (command !== "curl") throw new Error("unexpected command " + command);
      const url = args.at(-1), prefix = "https://api.github.com/repos/brycejmurrin/f1-game/";
      const response = url.startsWith(prefix) && routes[url.slice(prefix.length)];
      if (!response) throw new Error("unexpected endpoint " + url);
      const [status, body] = response;
      return { status: 0, stdout: JSON.stringify(body) + "\\n" + status + "  " };
    };
    syncBuiltinESMExports();
    Atomics.wait = () => "timed-out";
    process.argv = [process.execPath, script, ...(flags.includes("--pr") ? [] : ["--sha", sha]), ...flags];
    await import(pathToFileURL(script));
  `;
  const script = nodePath.resolve("tools/ci/ci-watch.mjs");
  const r = spawnSync(process.execPath, ["--input-type=module", "--eval", fixture, JSON.stringify({ sha: SHA, script, flags, routes })],
    { encoding: "utf8", env: { GH_TOKEN: "fixture" }, timeout: 5000 });
  assert.ifError(r.error);
  assert.equal(r.stderr, "");
  return r;
}

const ciRoutes = (runId, created) => ({
  [`actions/runs?head_sha=${SHA}&per_page=50`]: [200, { workflow_runs: [{ ...run(runId, "CI", "completed", "success", created), event: "pull_request" }] }],
  [`actions/runs/${runId}/jobs?per_page=100`]: [200, { jobs: [job(1, "CI", "completed", "success")] }],
});

const cliVerdicts = (result, kind) => result.stdout.split("\n")
  .filter((line) => line.startsWith(`[ci-watch] = ${kind} `))
  .map((line) => line.split(`= ${kind} `)[1]);
const ciPass = (runId, tier = "") => `passed (1 jobs, 0 failed, 0 skipped) sha=${SHA} run=#${runId} pull_request${tier}`;

test("CLI refuses a current-tier CI verdict if the same-head trigger timeline is unreadable", () => {
  const current = { ...pr(), draft: false };
  const events = "issues/738/events?per_page=100&page=1";
  const routes = {
    [associated]: [200, [current]],
    "pulls/738": [200, current],
    [events]: [502, {}],
    ...ciRoutes(41, "2026-12-01T05:00:00Z"),
  };
  const broken = watchCli(["--once"], routes);
  assert.equal(broken.status, 3);
  assert.deepEqual(cliVerdicts(broken, "ci"), [
    "unknown — trigger floor unavailable (PR #738 events: HTTP 502); re-arm or use --since none for historical runs",
  ]);

  const historical = watchCli(["--once", "--since", "none"], ciRoutes(41, "2026-12-01T05:00:00Z"));
  assert.equal(historical.status, 0);
  assert.deepEqual(cliVerdicts(historical, "ci"), [ciPass(41)]);

  routes[events] = [200, []];
  const noTrigger = watchCli(["--once"], routes);
  assert.equal(noTrigger.status, 0);
  assert.deepEqual(cliVerdicts(noTrigger, "ci"), [ciPass(41, " ready/full tier")]);

  routes[events] = [200, [{ event: "ready_for_review", created_at: "2026-12-01T05:10:00Z" }]];
  const stale = watchCli(["--once"], routes);
  assert.equal(stale.status, 124);
  assert.deepEqual(cliVerdicts(stale, "ci").map((line) => line.split(" — ")[0]), ["none"]);
  const ready = watchCli(["--once"], { ...routes, ...ciRoutes(42, "2026-12-01T05:11:00Z") });
  assert.equal(ready.status, 0);
  assert.deepEqual(cliVerdicts(ready, "ci"), [ciPass(42, " ready/full tier")]);
});

test("--pr --once waits for the current PR tier when only Land or the draft verdict is indexed", () => {
  const current = {
    ...pr(), draft: false, base: { ref: ciWatch.DEPLOY, repo: { full_name: ciWatch.REPO } },
    head: { sha: SHA, ref: "feature", repo: { full_name: "fork/repo" } }, created_at: "2026-12-01T05:00:00Z",
  };
  const created = "2026-12-01T05:12:00Z";
  const land = { ...run(61, "Land", "completed", "success", created), path: ".github/workflows/land.yml", event: "pull_request_target" };
  const ci = {
    ...run(62, "CI", "completed", "success", created), path: ".github/workflows/ci.yml", event: "pull_request", head_sha: SHA,
    pull_requests: [{ number: current.number, base: current.base }],
  };
  const inspect = (runs, jobs = [], { extra = [], pull = current, nextJobs = [] } = {}) => watchCli(["--pr", "738", "--once", ...extra], {
    "pulls/738": [200, pull],
    [`issues/${current.number}/events?per_page=100&page=1`]: [200, [{ event: "ready_for_review", created_at: created }]],
    [`actions/runs?head_sha=${SHA}&per_page=50`]: [200, { workflow_runs: runs }],
    [`actions/runs/${ci.id}/jobs?per_page=100`]: [200, { jobs, total_count: jobs.length + nextJobs.length }],
    [`actions/runs/${ci.id}/jobs?per_page=100&page=2`]: [200, { jobs: nextJobs }],
    [`commits/${SHA}/pulls?per_page=100`]: [200, [current]],
  });
  const waiting = (result) => {
    assert.equal(result.status, 124, result.stdout);
    assert.deepEqual(cliVerdicts(result, "ci"), [`none — no matching ready/full tier CI run yet for PR #738 sha=${SHA}`]);
  };
  waiting(inspect([land]));
  waiting(inspect([land, { ...ci, event: "workflow_dispatch" }], [job(1, "CI", "completed", "success")]));
  waiting(inspect([land, { ...ci, pull_requests: [{ number: 739, base: current.base }] }], [job(1, "CI", "completed", "success")]));
  waiting(inspect([land, ci], [job(1, "CI (draft fast tier)", "completed", "success")]));
  waiting(inspect([land, ci], []));
  waiting(inspect([land], [], { extra: ["--since", "none"] }));
  const queued = inspect([land, { ...ci, status: "queued", conclusion: null }]);
  assert.equal(queued.status, 124);
  assert.deepEqual(cliVerdicts(queued, "ci"), [`running (0 jobs, 0 failed, 0 skipped) sha=${SHA} run=#62 pull_request ready/full tier`]);
  const ready = job(1, "CI", "completed", "success");
  const compatibleForkRun = { ...ci, pull_requests: [], head_branch: current.head.ref, head_repository: current.head.repo };
  waiting(inspect([{ ...compatibleForkRun, head_repository: { full_name: "different/fork" } }], [ready]));
  for (const passed of [
    inspect([land, ci], [ready]),
    inspect([compatibleForkRun], [ready]),
    inspect([ci], [], { nextJobs: [ready] }),
  ]) {
    assert.equal(passed.status, 0);
    assert.deepEqual(cliVerdicts(passed, "ci"), [ciPass(62, " ready/full tier")]);
  }
  const draft = inspect([ci], [job(1, "CI (draft fast tier)", "completed", "success")], { pull: { ...current, draft: true } });
  assert.equal(draft.status, 0);
  assert.deepEqual(cliVerdicts(draft, "ci"), [ciPass(62, " draft/fast tier")]);
});

test("a running PR watch follows a same-head ready flip and waits for its new CI run", async () => {
  const pull = { ...pr(), draft: true, base: { ref: ciWatch.DEPLOY } };
  const firstAt = "2026-12-01T05:00:00Z", readyAt = "2026-12-01T05:06:00Z";
  const ci = { path: ".github/workflows/ci.yml", event: "pull_request", head_sha: SHA, pull_requests: [{ number: pull.number, base: pull.base }] };
  const draft = { ...run(1, "CI", "completed", "success", firstAt), ...ci };
  const olderReady = { ...run(2, "CI", "completed", "success", "2026-12-01T05:01:00Z"), ...ci };
  const ready = { ...run(3, "CI", "completed", "success", readyAt), ...ci };
  const lines = [], inspectedRuns = [];
  let tick = 0;
  const request = (endpoint) => {
    if (endpoint === `pulls/${pull.number}`) return { json: { ...pull, draft: tick === 0 } };
    if (endpoint.startsWith(`issues/${pull.number}/events?`)) {
      return { json: tick === 0 ? [] : [{ event: "ready_for_review", created_at: readyAt }] };
    }
    if (endpoint.startsWith("actions/runs?")) {
      if (tick === 0) return { json: { workflow_runs: [{ ...draft, status: "queued", conclusion: null }] } };
      return { json: { workflow_runs: tick === 1 ? [draft] : tick === 2 ? [olderReady, draft] : [ready, olderReady, draft] } };
    }
    const runId = Number(/^actions\/runs\/(\d+)\/jobs\?/.exec(endpoint)?.[1]);
    if (!runId) throw new Error(endpoint);
    inspectedRuns.push(runId);
    const name = runId === draft.id ? "CI (draft fast tier)" : "CI";
    return { json: { jobs: tick === 0 ? [] : [job(runId, name, "completed", "success")] } };
  };
  const target = ciWatch.resolveTarget({ pr: pull.number, request, revParse: () => SHA });
  const code = await watchSha(target.sha, { ...target, request, interval: 1, deadline: 600_000,
    now: () => tick === 0 ? 0 : 360_000 + (tick - 1) * 1000, wait: async () => { tick++; }, report: (line) => lines.push(line) });
  assert.equal(code, 0, lines.join("\n"));
  assert.deepEqual(inspectedRuns, [draft.id, ready.id]);
  assert.equal(tick, 3);
  assert.deepEqual(lines.filter((line) => line.startsWith("= ci ")), [
    `= ci passed (1 jobs, 0 failed, 0 skipped) sha=${SHA} run=#3 pull_request ready/full tier`,
  ]);
});

test("CLI Pages withholds an older success while the newer head's ancestry is unknown", () => {
  const olderHead = "1".repeat(40), newerHead = "2".repeat(40);
  const pagesRuns = "actions/workflows/295002043/runs?branch=claude%2Ff1-game-project-26h3ng&per_page=10";
  const newer = `compare/${SHA}...${newerHead}`;
  const routes = {
    ...ciRoutes(41, "2026-12-01T05:00:00Z"),
    [pagesRuns]: [200, { workflow_runs: [
      { ...run(61, "Pages", "completed", "failure"), head_sha: newerHead, event: "push" },
      { ...run(60, "Pages", "completed", "success"), head_sha: olderHead, event: "push" },
    ] }],
    [newer]: [502, {}],
    [`compare/${SHA}...${olderHead}`]: [200, { status: "ahead" }],
  };
  const flags = ["--pages", "--since", "none", "--state", "none", "--timeout", "0.00001"];
  const failed = watchCli(flags, routes);
  assert.equal(failed.status, 3);
  assert.deepEqual(cliVerdicts(failed, "pages"), [
    `unknown — API: compare ${SHA.slice(0, 7)}...${newerHead.slice(0, 7)}: HTTP 502; re-arm`,
  ]);

  for (const [status, code, verdict] of [["unknown", 3, "unknown"], ["behind", 0, "success #60"], ["ahead", 1, "failure #61"]]) {
    const observed = watchCli(flags, { ...routes, [newer]: [200, { status }] });
    assert.equal(observed.status, code, status);
    const terminal = cliVerdicts(observed, "pages").map((line) => line.split(" — ")[0].split(" contains ")[0]);
    assert.deepEqual(terminal, [verdict], status);
  }
});

test("exact commit-associated PR lookup ignores a stale broad list and confirms current head/conflicts", () => {
  const calls = [];
  const lookup = openPrFor(SHA, (endpoint) => {
    calls.push(endpoint);
    if (endpoint.startsWith("pulls?")) return { json: [] }; // stale broad discovery must never decide absence
    if (endpoint === associated) return { json: [pr()] };
    if (endpoint === "pulls/738") return { json: { ...pr(), mergeable_state: "dirty" } };
    throw new Error("unexpected endpoint " + endpoint);
  });
  assert.equal(lookup.state, "found");
  assert.equal(lookup.pr.head.sha, SHA);
  assert.equal(noneVerdict(lookup.pr, 240000, 0), "blocked");
  assert.deepEqual(calls, [associated, "pulls/738"]);
});

test("commit associations require an open exact current head, not closed or historical associations", () => {
  const calls = [];
  const result = openPrFor(SHA, (endpoint) => {
    calls.push(endpoint);
    return { json: endpoint === associated ? [pr(1, SHA, "closed"), pr(2, "a".repeat(40))] : pr(2, "a".repeat(40)) };
  });
  assert.equal(result.state, "none");
  assert.equal(result.pr, null);
  assert.deepEqual(calls, [associated, "pulls/2"], "closed associations skip detail; historical open heads need current confirmation");
  const changed = openPrFor(SHA, (endpoint) => endpoint === associated ? { json: [pr()] } : { json: pr(738, "a".repeat(40)) });
  assert.equal(changed.state, "unknown", "a changing discovery snapshot does not establish absence");
  assert.match(changed.error, /changed/);
});

test("stale association head cannot hide the current exact-head open PR", () => {
  const calls = [];
  const result = openPrFor(SHA, (endpoint) => {
    calls.push(endpoint);
    if (endpoint === associated) return { json: [pr(738, "a".repeat(40))] };
    if (endpoint === "pulls/738") return { json: { ...pr(), mergeable_state: "dirty" } };
    throw new Error(endpoint);
  });
  assert.equal(result.state, "found");
  assert.equal(noneVerdict(result.pr, 240000), "blocked");
  assert.deepEqual(calls, [associated, "pulls/738"]);
});

test("malformed association or individual PR head remains unknown, never absence", () => {
  for (const head of ["a", "g".repeat(40), "a".repeat(39), "a".repeat(41), null]) {
    for (const state of ["open", "closed"]) {
      const result = openPrFor(SHA, () => ({ json: [pr(738, head, state)] }));
      assert.equal(result.state, "unknown", `association ${state} head ${head}`);
      assert.match(result.error, /malformed/);
    }
    const result = openPrFor(SHA, (endpoint) => ({ json: endpoint === associated ? [pr()] : pr(738, head) }));
    assert.equal(result.state, "unknown", `individual head ${head}`);
    assert.match(result.error, /malformed/);
  }
});

test("detail lookup budget spans pages and never declares absence from unchecked open associations", () => {
  const calls = [];
  const result = openPrFor(SHA, (endpoint) => {
    calls.push(endpoint);
    if (endpoint === associated) return { json: [
      ...Array.from({ length: 90 }, (_, i) => pr(i + 100, SHA, "closed")),
      ...Array.from({ length: 10 }, (_, i) => pr(i + 1, "a".repeat(40))),
    ] };
    if (endpoint === `commits/${SHA}/pulls?per_page=100&page=2`) return { json: [pr()] };
    if (/^pulls\/[1-9]0?$/.test(endpoint)) return { json: pr(Number(endpoint.split("/")[1]), "a".repeat(40)) };
    throw new Error("unexpected request beyond bound: " + endpoint);
  });
  assert.equal(result.state, "unknown");
  assert.match(result.error, /10 PR detail requests/);
  assert.equal(calls.filter((endpoint) => endpoint.startsWith("pulls/")).length, 10);
  assert.ok(!calls.includes("pulls/738"), "eleventh detail call is never issued");
  assert.equal(calls.length, 12, "two association pages plus the ten-detail budget");
});

test("PR lookup transport, shape and detail errors remain unknown instead of no PR", () => {
  for (const response of [{ error: "HTTP 502" }, { json: null }, { json: {} }, { json: [{}] }]) {
    assert.equal(openPrFor(SHA, () => response).state, "unknown", JSON.stringify(response));
  }
  for (const response of [{ error: "HTTP 403" }, { json: null }, { json: { number: 738 } }]) {
    const result = openPrFor(SHA, (endpoint) => endpoint === associated ? { json: [pr()] } : response);
    assert.equal(result.state, "unknown", JSON.stringify(response));
  }
  assert.equal(openPrFor(SHA, () => { throw new Error("connection reset"); }).state, "unknown");
});

test("association pagination confirms later-page current heads and never blesses partial lists", () => {
  const full = Array.from({ length: 100 }, (_, i) => pr(i + 1, SHA, "closed"));
  const calls = [];
  const result = openPrFor(SHA, (endpoint) => {
    calls.push(endpoint);
    if (endpoint === associated) return { json: full };
    if (endpoint === `commits/${SHA}/pulls?per_page=100&page=2`) return { json: [pr()] };
    if (endpoint === "pulls/738") return { json: { ...pr(), mergeable_state: "dirty" } };
    throw new Error(endpoint);
  });
  assert.equal(result.state, "found");
  assert.equal(calls.length, 3);
  assert.equal(openPrFor(SHA, (endpoint) => endpoint === associated ? { json: full } : { error: "HTTP 502" }).state, "unknown");
  assert.equal(openPrFor(SHA, () => ({ json: full })).state, "unknown", "bounded incomplete discovery is not absence");
});

test("API polling asks HTTP caches to revalidate and preserves failed HTTP/JSON as errors", () => {
  const result = api(associated, { env: { GH_TOKEN: "fixture-only-token" }, run(command, args, options) {
    assert.equal(command, "curl");
    assert.ok(args.includes("Cache-Control: no-cache"));
    assert.ok(args.includes("https://api.github.com/repos/brycejmurrin/f1-game/" + associated));
    assert.ok(!args.some((arg) => arg.includes("fixture-only-token")), "auth stays off argv");
    assert.match(options.input, /Authorization: Bearer fixture-only-token/);
    return { status: 0, stdout: "[]\n200" };
  } });
  assert.deepEqual(result, { json: [] });
  for (const [stdout, error] of [["{}\n403", "HTTP 403"], ["{}\n502", "HTTP 502"], ["not JSON\n200", "bad JSON"]]) {
    assert.equal(api(associated, { env: { GH_TOKEN: "fixture" }, sleepSync() {}, run: () => ({ status: 0, stdout }) }).error, error);
  }
});

test("API polling is conditional: the URL's ETag rides in If-None-Match and a 304 reuses the body (audit finding 8)", () => {
  const etags = new Map(), seen = [];
  const reply = (stdout) => (command, args, options) => {
    seen.push(args);
    assert.ok(options.maxBuffer >= 16 << 20, "a 100-job page must not hit spawnSync's 1 MB default (ENOBUFS, #1733)");
    assert.ok(args.includes("\n%{http_code} %header{etag} %header{retry-after}"), "-w reports the status, the response ETag and Retry-After");
    return { status: 0, stdout };
  };
  const env = { GH_TOKEN: "fixture" };
  const first = api("actions/runs?head_sha=x", { env, etags, run: reply('{"workflow_runs":[{"id":1}]}\n200 W/"abc"') });
  assert.deepEqual(first, { json: { workflow_runs: [{ id: 1 }] } });
  assert.ok(!seen[0].some((a) => /^If-None-Match/.test(a)), "the first GET of a URL is unconditional");
  const second = api("actions/runs?head_sha=x", { env, etags, run: reply('\n304 W/"abc"') });
  assert.ok(seen[1].includes('If-None-Match: W/"abc"'), "the stored ETag is sent back verbatim");
  assert.deepEqual(second, { json: { workflow_runs: [{ id: 1 }] }, cached: true });
  const third = api("actions/runs?head_sha=x", { env, etags, run: reply('{"workflow_runs":[]}\n200 "def"') });
  assert.deepEqual(third, { json: { workflow_runs: [] } }, "a changed resource replaces the cached body");
  assert.equal(etags.get("https://api.github.com/repos/brycejmurrin/f1-game/actions/runs?head_sha=x").etag, '"def"');
  assert.equal(api("other", { env, etags, run: reply("\n304 x") }).error, "HTTP 304", "a 304 with nothing cached is not a body");
  assert.equal(api("x", { env, etags, run: () => ({ status: null, error: { code: "ENOBUFS" }, stdout: "" }) }).error, "ENOBUFS",
    "a spawn failure names its cause instead of a bare 'curl failed'");
  const noStore = [];
  api("nostore", { env, etags: null, run: (c, args) => { noStore.push(args); return { status: 0, stdout: '{}\n200 "e"' }; } });
  api("nostore", { env, etags: null, run: (c, args) => { noStore.push(args); return { status: 0, stdout: '{}\n200 "e"' }; } });
  assert.ok(!noStore.flat().some((a) => /^If-None-Match/.test(a)), "etags: null disables conditional GETs");
});

test("ci-watch polls every 60 s by default (360–480 GETs/h at 30 s crossed the token limit at ~15 watches)", async () => {
  const { DEFAULT_INTERVAL_S } = await import("../../tools/ci/ci-watch.mjs");
  assert.equal(DEFAULT_INTERVAL_S, 60);
});

function afterThreeMinutes(request, options = {}) {
  const lines = []; let clockCalls = 0;
  return watchSha(SHA, { interval: 1, deadline: Infinity, once: false,
    now: () => clockCalls++ === 0 ? 0 : 240000,
    wait: async () => { throw new Error("unexpected polling after terminal evidence"); },
    report: (line) => lines.push(line), request, ...options }).then((code) => ({ code, lines }));
}

test("no-run watcher reports current conflicting PR as blocked even when broad discovery is stale", async () => {
  const result = await afterThreeMinutes((endpoint) => {
    if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: [] } };
    if (endpoint === associated) return { json: [pr()] };
    if (endpoint === "pulls/738") return { json: { ...pr(), mergeable_state: "dirty" } };
    if (endpoint.endsWith("/check-runs?per_page=1")) return { json: { total_count: 0 } };
    if (endpoint.startsWith("pulls?")) return { json: [] };
    throw new Error(endpoint);
  });
  assert.equal(result.code, 1);
  assert.ok(result.lines.some((line) => line.includes("= ci blocked — PR #738")));
  assert.ok(!result.lines.some((line) => line.includes("= ci none")));
});

test("no-run watcher never returns green when PR or commit-check discovery is unknown", async () => {
  for (const failure of ["associated", "detail", "checks", "checks-shape"]) {
    const result = await afterThreeMinutes((endpoint) => {
      if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: [] } };
      if (endpoint === associated) return failure === "associated" ? { error: "HTTP 502" } : { json: failure === "detail" ? [pr()] : [] };
      if (endpoint === "pulls/738") return { error: "HTTP 403" };
      if (endpoint.endsWith("/check-runs?per_page=1")) return failure === "checks" ? { error: "HTTP 502" } : { json: {} };
      throw new Error(endpoint);
    });
    assert.equal(result.code, 3, failure);
    assert.ok(result.lines.some((line) => line.includes("= ci unknown")), failure);
    assert.ok(!result.lines.some((line) => line.includes("= ci none") || line.includes("= ci passed")), failure);
  }
});

test("confirmed absence still needs successful PR and zero-check evidence; indexed checks keep waiting", async () => {
  for (const count of [0, 2]) {
    const result = await afterThreeMinutes((endpoint) => {
      if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: [] } };
      if (endpoint === associated) return { json: [] };
      if (endpoint.endsWith("/check-runs?per_page=1")) return { json: { total_count: count } };
      throw new Error(endpoint);
    }, { once: true });
    assert.equal(result.code, count ? 124 : 0);
    if (count) { assert.ok(result.lines.some((line) => /run search is lagging/.test(line))); assert.ok(!result.lines.some((line) => line.includes("= ci none —"))); }
    else assert.ok(result.lines.some((line) => line.includes("= ci none —")));
  }
});

test("job-list API failure cannot turn a completed successful run into a zero-job green verdict", async () => {
  const result = await afterThreeMinutes((endpoint) => endpoint.startsWith("actions/runs?")
    ? { json: { workflow_runs: [run(1, "CI", "completed", "success", "2026-10-01T00:00:00Z")] } }
    : { error: "HTTP 502" });
  assert.equal(result.code, 3);
  assert.ok(result.lines.some((line) => line.includes("= ci unknown")));
  assert.ok(!result.lines.some((line) => line.includes("= ci passed")));
});

test("a pending ship-fast run replaced by a newer push is SUPERSEDED, not a timeout", async () => {
  const mine = { ...run(50, "CI", "completed", "cancelled", "2026-10-03T08:00:00Z"), workflow_id: 7, head_branch: "claude/f1-game-project-26h3ng", event: "push", head_sha: SHA, html_url: "u/50" };
  const newer = { ...mine, id: 51, status: "in_progress", conclusion: null, head_sha: "b".repeat(40), html_url: "u/51" };
  const older = { ...mine, id: 49, head_sha: "c".repeat(40) };
  // Pure rule: same workflow/branch/event, a newer id and another head — and the run never started a step.
  assert.equal(supersededBy(mine, [], [older, mine, newer])?.id, 51);
  assert.equal(supersededBy(mine, [job(1, "guards", "completed", "cancelled", [{ name: "x", started_at: "t", conclusion: "cancelled" }])], [newer]), null,
    "a run killed mid-way stays rule 8's timeout even with a successor");
  assert.equal(supersededBy(mine, [], [older, { ...newer, event: "workflow_dispatch" }]), null, "a dispatched run is not the replacement");
  for (const siblings of [[mine, newer], [mine]]) {
    const result = await afterThreeMinutes((endpoint) => {
      if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: [mine] } };
      if (endpoint === "actions/runs/50/jobs?per_page=100") return { json: { jobs: [] } };
      if (endpoint.startsWith("actions/workflows/7/runs?")) return { json: { workflow_runs: siblings } };
      throw new Error(endpoint);
    }, { once: true });
    if (siblings.length > 1) {
      assert.equal(result.code, 4);
      assert.ok(result.lines.some((l) => l.startsWith("= ci superseded") && l.includes(`--sha ${"b".repeat(40)}`)), result.lines.join("\n"));
    } else {
      assert.equal(result.code, 2, "no successor: still cancelled");
      assert.ok(result.lines.some((l) => l.startsWith("= ci cancelled")));
    }
  }
});

test("resolveSha: a short sha becomes the full id (local prefix first, then GitHub), never reaches the API short", () => {
  const FULL = "87575fbde50f19e5b53ee438e01bf1881ac1fae6";
  const never = () => { throw new Error("API must not be asked when git resolves it"); };
  assert.deepEqual(resolveSha("87575fbde", { revParse: () => `${FULL}\n`, request: never }), { sha: FULL }, "unique local prefix");
  assert.deepEqual(resolveSha(FULL, { revParse: () => FULL, request: never }), { sha: FULL });
  // Not in this clone (an unfetched merge commit): GitHub expands it.
  assert.deepEqual(resolveSha("87575fbde", { revParse: () => "", request: (e) => (e === "commits/87575fbde" ? { json: { sha: FULL } } : never()) }), { sha: FULL });
});

test("resolveSha: an unresolvable or ambiguous short sha is a clear error, not a short sha for the API (was `HTTP 422`)", () => {
  const r = resolveSha("87575fbde", { revParse: () => "", request: () => ({ error: "HTTP 422" }) });
  assert.equal(r.sha, undefined, "no short sha leaks through");
  assert.match(r.error, /cannot expand --sha 87575fbde/);
  assert.match(resolveSha("--evil", { revParse: () => "", request: () => ({}) }).error ?? "", /invalid --sha/);
});

test("#2184: `= ci none-yet` names the PR's mergeable_state", async () => {
  const lines = []; let calls = 0;
  const code = await watchSha(SHA, { interval: 1, deadline: Infinity, once: true,
    now: () => calls++ === 0 ? 0 : 700000, wait: async () => {}, report: (l) => lines.push(l),
    request: (endpoint) => {
      if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: [] } };
      if (endpoint === associated) return { json: [pr()] };
      if (endpoint === "pulls/738") return { json: { ...pr(), mergeable_state: "unknown" } };
      if (endpoint.endsWith("/check-runs?per_page=1")) return { json: { total_count: 0 } };
      throw new Error(endpoint);
    } });
  assert.equal(code, 124);
  assert.ok(lines.some((l) => /= ci none-yet — PR #738 .*mergeable_state unknown/.test(l)), lines.join("\n"));
});

// #2259: started right after a trigger event (then a run-ci label; a ready flip
// or reopen today), ci-watch printed `= ci passed` from the PREVIOUS run on the
// same head, before the run the event started was listed (PR #2224, 2026-10-15).
// A floor time (the trigger event) makes older runs not count; no newer run within the grace is `none`.
test("#2259: an older completed run plus a trigger at T and no run after T is never `= ci passed`", async () => {
  const { triggerFloor } = await import("../../tools/ci/ci-watch.mjs");
  const T = Date.parse("2026-10-15T17:08:05Z");
  const old = { ...run(1, "CI", "completed", "success", "2026-10-15T15:38:36Z"), display_title: "x" };
  const fresh = { ...run(2, "CI", "queued", null, "2026-10-15T17:08:09Z"), display_title: "x" };
  const watch = (runs, opts = {}) => {
    const lines = []; let t = 0, waits = 0;
    return watchSha(SHA, { interval: 1, deadline: Infinity, once: false, since: T, grace: 300000,
      now: () => t, wait: async () => { waits++; t += 60000; }, report: (l) => lines.push(l),
      request: (e) => {
        if (e.startsWith("actions/runs?")) return { json: { workflow_runs: typeof runs === "function" ? runs(waits) : runs } };
        if (/^actions\/runs\/\d+\/jobs/.test(e)) return { json: { jobs: [job(9, "guards", "completed", "success")] } };
        throw new Error(e);
      }, ...opts }).then((code) => ({ code, lines, waits }));
  };
  const stale = await watch([old]);
  assert.ok(!stale.lines.some((l) => /= ci passed/.test(l)), stale.lines.join("\n"));
  assert.equal(stale.code, 124);
  assert.ok(stale.lines.some((l) => /^= ci none — no run for .* created after 2026-10-15T17:08:05/.test(l)), stale.lines.join("\n"));
  assert.ok(stale.waits >= 5, "kept polling through the grace");
  // The new run appears on the second poll: its verdict, never the old one's.
  const late = await watch((w) => w < 1 ? [old] : [old, { ...fresh, status: "completed", conclusion: "success" }]);
  assert.equal(late.code, 0);
  assert.ok(late.lines.some((l) => /CI #2 /.test(l)) && !late.lines.some((l) => /CI #1 /.test(l)), late.lines.join("\n"));
  // --once with only stale runs: not green.
  const once = await watch([old], { once: true });
  assert.equal(once.code, 124);
  assert.ok(!once.lines.some((l) => /= ci passed/.test(l)));
  // No floor: today's behaviour (the old run's verdict) is unchanged.
  assert.equal((await watch([old], { since: null })).code, 0);

  // The floor: ready_for_review or reopened. A label starts no run (2026-11-03: the run-ci opt-in is gone).
  const ev = (event, at, extra = {}) => ({ event, created_at: at, ...extra });
  const pages = (list) => (e) => { assert.match(e, /^issues\/738\/events\?per_page=100&page=\d$/); return { json: e.endsWith("page=1") ? list : [] }; };
  const draft = { number: 738, draft: true };
  assert.equal(triggerFloor(draft, pages([ev("labeled", "2026-10-15T17:00:00Z", { label: { name: "area:tooling" } }),
    ev("labeled", "2026-10-15T17:08:05Z", { label: { name: "priority" } }), ev("labeled", "2026-10-15T17:09:00Z", { label: { name: "claimed" } })])).floor, null,
    "a label is no trigger: no floor");
  assert.equal(triggerFloor({ number: 738, draft: false }, pages([ev("labeled", "2026-10-15T17:00:00Z", { label: { name: "claimed" } }),
    ev("ready_for_review", "2026-10-15T17:08:05Z"), ev("labeled", "2026-10-15T17:20:00Z", { label: { name: "land" } })])).floor, T,
    "the ready flip is the floor; a later label is not");
  assert.equal(triggerFloor(draft, pages([ev("reopened", "2026-10-15T17:08:05Z")])).floor, T, "a reopen re-runs CI on the same head");
  assert.equal(triggerFloor(draft, pages([])).floor, null);
  assert.match(triggerFloor(draft, () => ({ error: "HTTP 502" })).error, /HTTP 502/);
  assert.equal(triggerFloor(draft, pages([ev("reopened", "invalid")])).error, `PR #${draft.number} reopened event has no valid timestamp`);
  assert.equal(triggerFloor(draft, () => ({ json: Array(100).fill(ev("labeled", "2026-10-15T17:00:00Z")) })).error,
    `PR #${draft.number} events: more than 100 pages; newest unread`);
});

// ── #2384: the CI-verdict friction fixes ────────────────────────────────────
const PR_RUN = { ...run(60, "CI", "completed", "success", "2026-10-16T08:00:00Z"), event: "pull_request", workflow_id: 7, head_branch: "cursor/x", run_started_at: "2026-10-16T08:00:00Z", updated_at: "2026-10-16T08:00:20Z" };
const watch = (request, options = {}) => {
  const lines = [];
  return watchSha(SHA, { interval: 1, deadline: Infinity, once: true, now: () => 0, wait: async () => {}, report: (l) => lines.push(l), request, ...options })
    .then((code) => ({ code, lines }));
};
const fixture = (runs, jobs) => (endpoint) => {
  if (endpoint.startsWith("actions/runs?")) return { json: { workflow_runs: runs } };
  const m = /^actions\/runs\/(\d+)\/jobs/.exec(endpoint);
  if (m) return { json: { jobs: jobs[m[1]] || [] } };
  if (endpoint.startsWith("check-runs/")) return { json: [] };
  if (endpoint.startsWith("actions/workflows/")) return { json: { workflow_runs: runs } };
  throw new Error(endpoint);
};

test("api retries a 5xx with backoff, then returns the success; a 4xx is never retried", () => {
  const delays = [], replies = ["{}\n502", "{}\n503", '{"ok":1}\n200'];
  const r = api("x", { env: { GH_TOKEN: "t" }, etags: null, sleepSync: (ms) => delays.push(ms), run: () => ({ status: 0, stdout: replies.shift() }) });
  assert.deepEqual(r, { json: { ok: 1 } });
  assert.deepEqual(delays, [1000, 2000]);
  let calls = 0;
  const e = api("x", { env: { GH_TOKEN: "t" }, etags: null, sleepSync: () => { throw new Error("no sleep"); }, run: () => (calls++, { status: 0, stdout: "{}\n404" }) });
  assert.equal(e.error, "HTTP 404"); assert.equal(calls, 1);
  calls = 0;
  const dead = api("x", { env: { GH_TOKEN: "t" }, etags: null, sleepSync() {}, run: () => (calls++, { status: 0, stdout: "{}\n500" }) });
  assert.equal(dead.error, "HTTP 500"); assert.equal(calls, 4, "one try + three retries");
});

test("--failures-only: a green job and the run announcement stay silent; a red job and the final line speak", async () => {
  const jobs = { 60: [job(1, "guards", "completed", "success"), job(2, "smoke", "completed", "failure", [{ name: "Run smoke", conclusion: "failure" }]), job(3, "x", "completed", "cancelled")] };
  const all = await watch(fixture([PR_RUN], jobs));
  const quiet = await watch(fixture([PR_RUN], jobs), { failuresOnly: true });
  assert.ok(all.lines.some((l) => l.includes("guards → success")) && all.lines.some((l) => l.startsWith("CI #60")));
  assert.deepEqual(quiet.lines.filter((l) => !l.startsWith("= ci")).map((l) => l.replace(/ u\/\d+$/, "")), ["CI › smoke → failure — step \"Run smoke\"", "CI › x → cancelled"]);
  assert.ok(quiet.lines.at(-1).startsWith("= ci failed"));
  assert.match(quiet.lines.at(-1), /run=#60 pull_request/, "the final line names the run and event");
});

test("a persisted state never replays a job event after a re-arm, and the final line still prints", async () => {
  const jobs = { 60: [job(2, "smoke", "completed", "failure")] };
  const mem = new Set(), state = { has: (k) => mem.has(k), add: (k) => mem.add(k) };
  const first = await watch(fixture([PR_RUN], jobs), { state });
  const again = await watch(fixture([PR_RUN], jobs), { state });
  assert.equal(first.lines.filter((l) => l.includes("smoke → failure")).length, 1);
  assert.equal(again.lines.filter((l) => l.includes("smoke → failure")).length, 0, "no replay");
  assert.ok(again.lines.at(-1).startsWith("= ci failed"));
  assert.ok(mem.has("60.1:2"), "keyed by run id, attempt and job id");
  const files = new Map();
  const fsm = { readFileSync: (f) => { if (!files.has(f)) throw new Error("ENOENT"); return files.get(f); }, mkdirSync() {}, writeFileSync: (f, c) => files.set(f, c) };
  const a = fileState("/s.json", fsm); a.add("1:2");
  assert.ok(fileState("/s.json", fsm).has("1:2"), "file-backed state survives a new process");
});

test("cancelled-external: the only run, every job cancelled within 60 s, no newer run", async () => {
  const dead = { ...PR_RUN, conclusion: "cancelled" };
  const jobs = { 60: [job(1, "a", "completed", "cancelled"), job(2, "b", "completed", "cancelled")] };
  assert.equal(cancelledExternal([dead], jobs), 20);
  assert.equal(cancelledExternal([{ ...dead, updated_at: "2026-10-16T08:05:00Z" }], jobs), null, "five minutes in is a timeout, not an external cancel");
  assert.equal(cancelledExternal([dead, { ...dead, id: 61 }], jobs), null);
  assert.equal(cancelledExternal([dead], { 60: [job(1, "a", "completed", "failure")] }), null);
  const r = await watch(fixture([dead], jobs), { checkSuperseded: false });
  assert.equal(r.code, 2);
  // #10706 H7-9: workers may not dispatch (AGENTS.md §Coordination); the cure is a re-push or the orchestrator's re-run.
  assert.match(r.lines.at(-1), /^= ci cancelled-external — run #60(?!.*(?:re-dispatch|dispatch ci\.yml)).*re-push, or the orchestrator re-runs it \(ci-rerun\.mjs/, "the message names no worker dispatch");
});

test("superseded: a merged PR or a moved PR head ends the watch; the merge commit itself is not superseded", async () => {
  const head = (n) => n.toString(16).padStart(40, "0");
  const open = { number: 5, state: "open", head: { sha: SHA }, merge_commit_sha: null };
  assert.equal(supersededByPr(SHA, () => ({ json: [open] })), null);
  assert.deepEqual(supersededByPr(SHA, () => ({ json: [{ ...open, state: "closed", merged_at: "t" }] })), { why: "merged", pr: 5 });
  assert.deepEqual(supersededByPr(SHA, () => ({ json: [{ ...open, head: { sha: head(9) } }] })), { why: "new head", pr: 5, head: head(9) });
  assert.equal(supersededByPr(SHA, () => ({ json: [{ ...open, state: "closed", merged_at: "t", merge_commit_sha: SHA }] })), null, "watching the merge commit");
  assert.equal(supersededByPr(SHA, () => ({ error: "HTTP 500" })), null, "an API error is not evidence");
  const running = { ...PR_RUN, status: "in_progress", conclusion: null };
  const base = fixture([running], { 60: [job(1, "a", "in_progress", null)] });
  const via = (prs) => (e) => e.startsWith("commits/") ? { json: prs } : base(e);
  const moved = await watch(via([{ ...open, head: { sha: head(9) } }]), { checkSuperseded: true });
  assert.equal(moved.code, 4);
  assert.match(moved.lines.at(-1), new RegExp(`^= ci superseded \\(new head ${head(9).slice(0, 7)}\\)`));
  const merged = await watch(via([{ ...open, state: "closed", merged_at: "t" }]), { checkSuperseded: true });
  assert.match(merged.lines.at(-1), /^= ci superseded \(merged\)/);
});

test("--jobs: one line per queued/pending leg with its wait age; running and finished legs are only counted", () => {
  const now = Date.parse("2026-10-16T08:30:00Z");
  const live = { ...PR_RUN, status: "in_progress", conclusion: null };
  const jobs = { 60: [
    { ...job(1, "smoke 1", "queued", null), created_at: "2026-10-16T08:18:00Z" },
    { ...job(2, "smoke 2", "pending", null), created_at: "2026-10-16T08:29:00Z" },
    job(3, "guards", "in_progress", null), job(4, "done", "completed", "success") ] };
  const lines = [];
  assert.equal(waitingJobs(SHA, { request: fixture([live], jobs), now: () => now, report: (l) => lines.push(l) }), 0);
  assert.deepEqual(lines, ["CI › smoke 1 — queued 12m (run #60)", "CI › smoke 2 — pending 1m (run #60)", `= ci jobs 2 waiting (1 queued, 1 pending), 1 running sha=${SHA}`]);
  const bad = [];
  assert.equal(waitingJobs(SHA, { request: () => ({ error: "HTTP 500" }), report: (l) => bad.push(l) }), 3);
});

test("a run cancelled once is reported once per process pair: floor line routes the dispatch escape hatch to the orchestrator", async () => {
  const old = { ...PR_RUN, created_at: "2026-10-16T07:00:00Z" };
  const r = await watch(fixture([old], {}), { since: Date.parse("2026-10-16T08:00:00Z") });
  assert.equal(r.code, 124);
  // #10706: the escape hatch is the orchestrator's dispatch; the message names no worker dispatch.
  assert.equal(r.lines.at(-1), `= ci none — no run for ${SHA.slice(0, 7)} created after 2026-10-16T08:00:00Z within 5 min; the 1 older run(s) do not cover it, so theirs is not the verdict (re-arm, or --since none to read them; a flip that started no run: sync a dirty PR with sync-pr.mjs and push, else ask the orchestrator to dispatch ci.yml; a worker never dispatches)`);
});

test("inheritedNotes (#2665): says `base red since <sha>` only when the deploy tip's same job is red, and names a quarantined test", () => {
  const j = job(5, "smoke (TLX)", "completed", "failure");
  const baseRun = { id: 77, head_sha: "abcdef1234567" };
  const red = inheritedNotes({ job: j, baseRun, baseJobs: [job(1, "smoke (TLX)", "completed", "failure")] });
  assert.equal(red.length, 1); assert.match(red[0], /base red since abcdef1 .*run #77/);
  assert.deepEqual(inheritedNotes({ job: j, baseRun, baseJobs: [job(1, "smoke (TLX)", "completed", "success")] }), [], "green on the tip: this PR's own red");
  assert.deepEqual(inheritedNotes({ job: j, baseRun: null, baseJobs: null }), [], "no base answer, no claim");
  const q = [{ spec: "tests/specs/hud-mirror.spec.js", title: "HUD rear-view mirror › TLX", owner: "bryce", expires: "2026-11-15" }];
  const flaky = inheritedNotes({ job: j, annos: ["    tests/specs/hud-mirror.spec.js:12 boom"], quarantine: q });
  assert.match(flaky[0], /in flaky-quarantine\.json: tests\/specs\/hud-mirror\.spec\.js.*expires 2026-11-15/);
  assert.deepEqual(inheritedNotes({ job: j, annos: ["    tests/specs/season.spec.js:1 x"], quarantine: q }), []);
});

test("the flake hint reads only ACTIVE quarantine rows: an expired row is not 'a retry pass is allowed once'", () => {
  // ci-watch read the raw ledger, so a row past its inclusive expiry (which the
  // reporter's loadQuarantine drops: its flakes block again) still printed the
  // retry-allowed hint. activeQuarantine goes through flaky-policy.mjs itself.
  assert.equal(typeof ciWatch.activeQuarantine, "function", "ci-watch exports activeQuarantine (filters through flaky-policy.mjs)");
  const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..");
  fs.mkdirSync(nodePath.join(root, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(nodePath.join(root, "scratch", "ci-watch-quarantine-"));
  const file = nodePath.join(dir, "ledger.json");
  const row = (spec, expires) => ({ spec, since: "2026-01-01", owner: "fixture-owner", title: "Fixture › wobbles",
    why: "fixture row used only by this unit test, measured nowhere", evidence: "https://example.invalid/run/1",
    review: "fixture review", expires, signature: "^boom" });
  try {
    fs.writeFileSync(file, JSON.stringify({ quarantine: [row("fixture/old.spec.js", "2026-02-01"), row("fixture/live.spec.js", "2026-03-01")] }));
    const active = ciWatch.activeQuarantine(file, new Date("2026-02-15T12:00:00Z"));
    assert.deepEqual(active.map((r) => r.spec), ["fixture/live.spec.js"], "the expired row is dropped, the live one kept");
    const j = job(5, "smoke (TLX)", "completed", "failure");
    assert.deepEqual(inheritedNotes({ job: j, annos: ["    fixture/old.spec.js:3 boom"], quarantine: active }), [], "no retry hint for an expired row");
    assert.match(inheritedNotes({ job: j, annos: ["    fixture/live.spec.js:3 boom"], quarantine: active })[0], /a retry pass is allowed once/);
    assert.equal(ciWatch.activeQuarantine(nodePath.join(dir, "missing.json")).length, 0, "no ledger, no hint");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("baseRunFor reads the deploy branch's newest completed run once per workflow and survives a failing lookup", () => {
  const calls = [];
  const request = (p) => { calls.push(p); return p.includes("/jobs") ? { json: { jobs: [job(1, "a", "completed", "failure")] } } : { json: { workflow_runs: [{ id: 9, head_sha: "f".repeat(40) }] } }; };
  const r = baseRunFor(424242, request);
  assert.equal(r.baseRun.id, 9); assert.equal(r.baseJobs.length, 1);
  assert.match(calls[0], /branch=claude%2Ff1-game-project-26h3ng&status=completed&per_page=1/);
  baseRunFor(424242, request); assert.equal(calls.length, 2, "cached");
  assert.deepEqual(baseRunFor(424243, () => { throw new Error("rate limit"); }), { baseRun: null, baseJobs: null });
});

test("latestPerWorkflow keys on the workflow, not the run-name (#6501 row 10)", () => {
  const w = (id, name, wf, created) => ({ ...run(id, name, "completed", "success", created), workflow_id: wf });
  const runs = latestPerWorkflow([
    w(1, "Land retry pr=1", 7, "2026-09-24T00:00:00Z"),
    w(2, "Land retry pr=2", 7, "2026-09-24T00:00:09Z"),
    w(3, "CI", 8, "2026-09-24T00:00:01Z"),
  ]);
  assert.deepEqual(runs.map((r) => r.id).sort(), [2, 3], "one run per workflow_id, whatever its dynamic name");
});

test("runsForSha pages the head_sha list past one page of 50", () => {
  const page = (n) => Array.from({ length: n === 3 ? 10 : 50 }, (_, i) => ({ id: n * 100 + i }));
  const urls = [];
  const request = (u) => { urls.push(u); const p = Number(/&page=(\d+)/.exec(u)?.[1] || 1); return { json: { total_count: 110, workflow_runs: page(p) } }; };
  const r = runsForSha(request, "abc");
  assert.equal(r.json.workflow_runs.length, 110);
  assert.equal(urls[0], "actions/runs?head_sha=abc&per_page=50", "page 1 keeps the historical URL");
  assert.equal(urls.length, 3);
  assert.deepEqual(runsForSha(() => ({ error: "HTTP 500" }), "abc"), { error: "HTTP 500" });
});

test("#7505 R8: a lone skipped or neutral run is not `passed`", () => {
  const skipped = verdict([run(1, "CI", "completed", "skipped", "t")], { 1: [job(1, "a", "completed", "skipped")] });
  assert.notEqual(skipped.state, "passed");
  assert.equal(skipped.done, true);
  assert.notEqual(verdict([run(1, "CI", "completed", "neutral", "t")], { 1: [] }).state, "passed");
  assert.equal(verdict([run(1, "CI", "completed", "success", "t"), run(2, "Pages", "completed", "skipped", "t")], { 1: [], 2: [] }).state, "passed",
    "one success beside a skipped run still passes");
});

test("#7505 R9: triggerFloor reads past 10 full pages to the NEWEST event", () => {
  const ev = (event, at) => ({ event, created_at: at });
  const filler = (n) => Array.from({ length: 100 }, () => ev("labeled", "2026-10-01T00:00:00Z"));
  const pages = { 1: [ev("ready_for_review", "2026-10-01T01:00:00Z"), ...filler().slice(1)] };
  for (let p = 2; p <= 11; p++) pages[p] = filler();
  pages[12] = [ev("ready_for_review", "2026-10-20T01:00:00Z")];
  const asked = [];
  const request = (e) => { const p = Number(/&page=(\d+)/.exec(e)[1]); asked.push(p); return { json: pages[p] || [] }; };
  assert.equal(ciWatch.triggerFloor({ number: 5 }, request).floor, Date.parse("2026-10-20T01:00:00Z"), "the page-12 flip, not the page-1 one");
  assert.equal(asked.at(-1), 12);
  const endless = ciWatch.triggerFloor({ number: 5 }, () => ({ json: filler() }));
  assert.match(endless.error, /more than 100 pages/);
});

// ── #8052 R2/R3: --pr resolves the head itself; --tests names the failing tests and tails the job log ──────────
// Exact-equality asserts throughout: the strongest check, and no source-pin growth (assertPins ratchet).
const PULL = { number: 8100, state: "open", draft: true, merged_at: null, mergeable_state: "clean", title: "T1 readers",
  head: { sha: SHA }, labels: [{ name: "lane:claude" }, { name: "claimed" }] };
const prFixture = (runs, jobs, pull = PULL) => (endpoint) => {
  if (endpoint === `pulls/${pull.number}`) return { json: pull };
  if (endpoint.startsWith(`commits/${SHA}/pulls`)) return { json: [pull] };
  if (endpoint.startsWith(`issues/${pull.number}/events`)) return { json: [] };
  if (endpoint === `commits/${SHA}`) return { json: { sha: SHA } };
  return fixture(runs, jobs)(endpoint);
};

test("--pr N --once prints the PR line and the same `= ci` line --sha <head> prints (fixture API)", async () => {
  const { resolveTarget, prLine } = await import("../../tools/ci/ci-watch.mjs");
  const jobs = { 60: [job(1, "guards", "completed", "success"), job(2, "lint", "completed", "skipped")] };
  const request = prFixture([PR_RUN], jobs);
  const revParse = () => "";   // the fixture head is not in this clone: GitHub resolves it, as for a fresh PR
  const byPr = resolveTarget({ pr: "8100", request, revParse });
  const bySha = resolveTarget({ ref: SHA, request, revParse });
  assert.equal(byPr.error, undefined);
  assert.deepEqual(byPr.lines, [`PR #8100 head=${SHA.slice(0, 8)} draft mergeable=clean labels=lane:claude,claimed — T1 readers`]);
  assert.deepEqual({ sha: byPr.sha, since: byPr.since, tier: byPr.tier }, { sha: bySha.sha, since: bySha.since, tier: bySha.tier });
  const a = await watch(request, { tier: byPr.tier, since: byPr.since });
  const b = await watch(request, { tier: bySha.tier, since: bySha.since });
  assert.equal(a.code, 0);
  assert.equal(a.lines.at(-1), b.lines.at(-1));
  assert.equal(a.lines.at(-1), `= ci passed (2 jobs, 0 failed, 1 skipped) sha=${SHA} run=#60 pull_request draft/fast tier`);
  assert.equal(prLine({ ...PULL, state: "closed", merged_at: "2026-12-01T00:00:00Z", labels: [] }), `PR #8100 head=${SHA.slice(0, 8)} merged mergeable=clean labels=- — T1 readers`);
  assert.equal(prLine({ ...PULL, draft: false, labels: [] }), `PR #8100 head=${SHA.slice(0, 8)} ready mergeable=clean labels=- — T1 readers`);
  assert.equal(resolveTarget({ pr: "abc", request }).error, 'invalid --pr "abc" (a PR number)');
  assert.equal(resolveTarget({ pr: "9", request: () => ({ error: "HTTP 404" }) }).error, "PR #9 lookup: HTTP 404");
  assert.equal(resolveTarget({ pr: "8100", expectedHead: SHA.toUpperCase(), request, revParse }).sha, SHA);
  const calls = [];
  const moved = resolveTarget({ pr: "8100", expectedHead: "f".repeat(40), request: (endpoint) => (calls.push(endpoint), request(endpoint)) });
  assert.equal(moved.error, `PR #8100 head moved to ${SHA}; relayed head ${"f".repeat(40)} is stale`);
  assert.deepEqual(calls, ["pulls/8100"]);
  const invalidExpectedHead = "--expected-head requires --pr and a full 40-character SHA";
  assert.equal(resolveTarget({ expectedHead: SHA, request }).error, invalidExpectedHead);
  assert.equal(resolveTarget({ pr: "8100", expectedHead: SHA.slice(0, 7), request }).error, invalidExpectedHead);
  assert.deepEqual(["--pr <n>", "--tests", "--tail <n>"].filter((f) => !USAGE.includes(f)), [], "--help lists the new flags");
  assert.deepEqual(["--pr", "--tests", "--tail"].filter((f) => !ciWatch.KNOWN_FLAGS.includes(f)), []);
});

// A red job log as GitHub serves it: timestamps, a tooling-fast shard's prefixed TAP, then the runner's error.
const RED_LOG = [
  "2026-12-01T18:38:18.0547531Z [tooling-fast] FAIL  47/257 tests/unit/f1-dev-tools.test.mjs duration=17.4s exit=1",
  "2026-12-01T18:38:18.0600492Z [tooling-fast]   | not ok 1 - real game API: capture/restore",
  "2026-12-01T18:38:18.0600493Z [tooling-fast]   |   ---",
  "2026-12-01T18:38:18.0600494Z [tooling-fast]   |   error: |-",
  "2026-12-01T18:38:18.0600495Z [tooling-fast]   |     The input did not match /Invalid scene/.",
  ...Array.from({ length: 30 }, (_, i) => `2026-12-01T18:38:19.0000000Z filler ${i}`),
  "2026-12-01T18:38:26.0000000Z = tooling-fast failed (257 files, 1 failed)",
  "2026-12-01T18:38:26.0000001Z ##[error]Process completed with exit code 1.",
  "2026-12-01T18:38:27.0000000Z Post job cleanup.",
  "2026-12-01T18:38:27.0000001Z Cleaning up orphan processes",
].join("\n");

test("--tests on a fixture red job log prints the failing test titles and a --tail 20 block", async () => {
  const { testLines } = await import("../../tools/ci/ci-watch.mjs");
  // Timestamps stripped; the tail ends at the failing step's error, not the post-job cleanup.
  assert.deepEqual(testLines(RED_LOG, { tail: 20 }), [
    "    file: tests/unit/f1-dev-tools.test.mjs",
    "    test: real game API: capture/restore — The input did not match /Invalid scene/.",
    "    --- log tail (20 lines) ---",
    ...Array.from({ length: 18 }, (_, i) => `    | filler ${i + 12}`),
    "    | = tooling-fast failed (257 files, 1 failed)",
    "    | ##[error]Process completed with exit code 1.",
  ]);
  // The reporters tip-alarm's failingTests already reads come through unchanged (its fixture shapes).
  assert.equal(testLines("✖ decide refuses (1.2ms)\n  AssertionError [ERR_ASSERTION]: x", { tail: 5 })[0], "    test: decide refuses — AssertionError [ERR_ASSERTION]: x");
  assert.deepEqual(testLines(null), ["    tests: job log unavailable (expired or unreadable); read the job page"]);
  assert.equal(testLines("plain\nlog", { tail: 5 })[0], "    tests: none recognised in the log (not a test step, or an unknown reporter)");
});

test("--tests runs inside the watch: a red job's annotations are followed by its tests and tail", async () => {
  const jobs = { 60: [job(2, "guards A", "completed", "failure", [{ name: "Tooling-fast shard 1/4", conclusion: "failure" }])] };
  const fetched = [];
  const r = await watch(fixture([{ ...PR_RUN, conclusion: "failure" }], jobs), { failuresOnly: true, tests: true, tail: 3, fetchLog: (id) => (fetched.push(id), RED_LOG) });
  assert.deepEqual(fetched, [2]);
  assert.deepEqual(r.lines.slice(1, 5), ["    file: tests/unit/f1-dev-tools.test.mjs",
    "    test: real game API: capture/restore — The input did not match /Invalid scene/.", "    --- log tail (3 lines) ---", "    | filler 29"]);
  const quiet = await watch(fixture([{ ...PR_RUN, conclusion: "failure" }], jobs), { failuresOnly: true, fetchLog: () => { throw new Error("no --tests, no log fetch"); } });
  assert.equal(quiet.code, 1);
});

test("a dead token (401) prints ONE named line and stops the watch (#12854)", async () => {
  let calls = 0;
  const request = (p) => (calls++, api(p, { token: "t", etags: null, retries: [], run: () => ({ status: 0, stdout: '{"message":"Bad credentials"}\n401' }) }));
  const r = await watch(request);
  assert.equal(r.code, 3);
  assert.deepEqual(r.lines, ["= ci unknown — API: HTTP 401 — token expired: use the connector or hand off"]);
  assert.equal(calls, 1, "no poll after a 401");
  const { testLines: tl } = await import("../../tools/ci/ci-watch.mjs");
  assert.deepEqual(tl({ text: null, status: 401, why: "token expired: use the connector or hand off" }),
    ["    tests: job log unavailable (token expired: use the connector or hand off); read the job page"]);
});

// --sync (#13988 member 1): the PR, CI and needs-sync verdicts in one call; the combined line is the last.
test("syncLines: needs-sync's verdict line, its note, then the combined pr/ci/sync line", () => {
  const { syncLines } = ciWatch;
  assert.deepEqual(syncLines({ pr: "42", head: "a".repeat(40), ciCode: 0, sync: { ok: true, verdict: "no", why: "up to date" } }),
    ["= sync needed: no (up to date)", "= pr #42 head=aaaaaaaa ci=passed sync=no"]);
  assert.deepEqual(syncLines({ pr: "42", head: "b".repeat(40), ciCode: 1, sync: { ok: true, verdict: "conflict", why: "x", note: "n" } }),
    ["= sync needed: conflict (x)", "  needs-sync: n", "= pr #42 head=bbbbbbbb ci=failed sync=conflict"]);
  assert.deepEqual(syncLines({ pr: "42", head: "c", ciCode: 124, sync: { ok: false, error: "fetch failed" } }),
    ["= sync needed: unknown (fetch failed)", "= pr #42 head=c ci=running sync=unknown"]);
  assert.equal(syncLines({ pr: 1, head: "", ciCode: 99, sync: null }).at(-1), "= pr #1 head= ci=exit-99 sync=unknown");
});

test("syncRead: one sweep over the PR, no local merge; errors become a verdict, never a throw", async () => {
  const { syncRead } = ciWatch;
  let seen;
  const load = async () => ({ needsSyncSweep: (t, o) => { seen = { t, o }; return { ok: true, results: [{ ok: true, verdict: "no", why: "w" }] }; } });
  assert.deepEqual(await syncRead("42", { load }), { ok: true, verdict: "no", why: "w" });
  assert.deepEqual(seen, { t: [{ pr: 42 }], o: { mergeCheck: null } });
  assert.deepEqual(await syncRead("42", { load: async () => ({ needsSyncSweep: () => ({ ok: false, error: "e" }) }) }), { ok: false, error: "e" });
  assert.deepEqual(await syncRead("42", { load: async () => { throw new Error("boom"); } }), { ok: false, error: "boom" });
});

test("--sync without --pr is a usage error, before any API read", () => {
  const r = spawnSync(process.execPath, ["tools/ci/ci-watch.mjs", "--once", "--sync"], { cwd: nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "../.."), encoding: "utf8", env: cleanEnv({ GH_TOKEN: "" }) });
  assert.equal(r.status, 2);
  assert.equal(r.stdout.trim(), "[ci-watch] = ci unknown — --sync needs --pr <n>");
});
