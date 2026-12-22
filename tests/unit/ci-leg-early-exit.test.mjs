// leg-early-exit — a selected browser leg stops (red, never green) once a guard, node-suite or sweep job of its run
// attempt has failed (CI review 2026-12-03 row 8, PR #8353).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { upstreamRed, STOP_ON, watchVerdict, kickArgs, watchRun, newestCiRun, ciRunJobs, trainStale, staleLine, runPr, movedCars, firstAsk, speculativeStack, TRAIN_MARK, resolveWatchPr } from "../../tools/ci/leg-early-exit.mjs";
import { isStackPr, renderManifest, TRAIN_MARK as MERGE_TRAIN_MARK } from "../../tools/ci/merge-train.mjs";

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
});

const iso = "2026-12-08T15:05:00Z";
const fresh = "2026-12-08T15:05:01Z";
const old = "2026-12-08T15:00:00Z";
const base = "claude/f1-game-project-26h3ng";
const repo = "o/r";
const sha = "a".repeat(40);
const headRef = "train/current";
const env = { GITHUB_REPOSITORY: repo, HEAD_SHA: sha, HEAD_REF: headRef, PR_ACTION: "reopened", PR_EVENT_AT: iso, GITHUB_RUN_ID: "555" };
const watch = { repo, pr: 9, sha, headRef, action: "reopened", at: Date.parse(iso) };
const association = { number: 9, base: { ref: base } };
const ci = (overrides = {}) => ({
  id: 777, event: "pull_request", path: ".github/workflows/ci.yml", head_sha: sha, head_branch: headRef,
  head_repository: { full_name: repo }, created_at: fresh, run_attempt: 2, status: "queued", pull_requests: [association], ...overrides,
});
const stale = ci({ id: 111, created_at: old, status: "completed", conclusion: "failure" });
const sameSecond = ci({ id: 112, created_at: iso, status: "completed", conclusion: "failure" });
const listing = (...runs) => JSON.stringify({ workflow_runs: runs });
const redJob = job("Structural guards (tooling D)", "failure");
const reopen = { id: 42, event: "reopened", created_at: iso };

function runWatch({ runs = [[ci()]], jobReads = [[redJob]], prReads = ["open", "closed"], detail = [ci(), ci()], events = [[reopen]], overrides = {}, dispatchStatus = 0, closeMs = 25 } = {}) {
  let t = 0;
  const calls = [];
  const logs = [];
  const attempts = () => {
    const response = runs.length > 1 ? runs.shift() : runs[0];
    return response === null ? { status: 1 } : { status: 0, stdout: listing(...response) };
  };
  const get = (data) => data === null ? { status: 1 } : { status: 0, stdout: JSON.stringify(data) };
  const result = watchRun({
    env: { ...env, ...overrides }, pr: "9", sleep: (ms) => { t += ms; }, now: () => t, everyMs: 10, maxMs: 45, closeMs,
    log: (line) => logs.push(line),
    run: (cmd, args) => {
      assert.equal(cmd, "gh");
      calls.push(args);
      if (args.includes("POST")) return { status: args.some((arg) => arg.endsWith("/dispatches")) ? dispatchStatus : 0, stderr: "HTTP 403" };
      const endpoint = args[1];
      if (endpoint.includes("/issues/9/events")) return get(events.length > 1 ? events.shift() : events[0]);
      if (endpoint.includes("/workflows/ci.yml/runs")) return attempts();
      if (endpoint.includes("/attempts/")) return get({ jobs: jobReads.length > 1 ? jobReads.shift() : jobReads[0] });
      if (endpoint.endsWith("/pulls/9")) {
        const state = prReads.length > 1 ? prReads.shift() : prReads[0];
        if (state === null) return get(null);
        return get({ number: 9, state: typeof state === "string" ? state : state.state || "closed", merged: false, labels: state.labels || [], body: state.body || "",
          head: { ref: headRef, sha: state.sha || sha, repo: { full_name: repo } }, base: { ref: base } });
      }
      if (endpoint.endsWith("/actions/runs/777")) return get(detail.length > 1 ? detail.shift() : detail[0]);
      assert.fail(endpoint);
    },
  });
  return { result, calls, logs, writes: calls.filter((args) => args.includes("POST")) };
}

test("same-head reopen ignores old and ambiguous same-second CI, then watches a fresh queued run", () => {
  const got = runWatch({
    events: [[{ ...reopen, id: 41, created_at: old }], [reopen]],
    runs: [[stale, sameSecond], [stale, sameSecond, ci()]],
    jobReads: [[job("Structural guards", null, "queued")], [redJob]],
    detail: [ci(), ci({ pull_requests: [] })],
  });
  assert.equal(got.result.kicked, true);
  assert.equal(got.result.cancelled, true);
  assert.deepEqual(got.writes, [
    kickArgs(repo, "9"),
    ["api", "--method", "POST", "repos/o/r/actions/runs/777/cancel"],
  ]);
  assert.equal(got.calls.filter((args) => args[1].includes("/workflows/ci.yml/runs")).length, 3);
  assert.equal(got.calls.some((args) => args.join(" ").includes("runs/111/attempts")), false);
  assert.equal(got.calls.some((args) => args.join(" ").includes("runs/112/attempts")), false);
  assert.equal(got.calls.some((args) => args[1].includes("/runs/777/attempts/2/jobs")), true);
});

test("#13154 F5 R5: --watch polls once a minute by default", () => {
  let t = 0;
  const waits = [];
  const got = watchRun({ env: { ...env, PR_ACTION: "synchronize" }, pr: "9", read: () => null, run: () => ({ status: 1 }), sleep: (ms) => { waits.push(ms); t += ms; }, now: () => t, log() {} });
  assert.equal(got.act, "wait");
  assert.deepEqual([...new Set(waits)], [60_000]);
  assert.equal(waits.length, 25, "the 25 min bound is unchanged");
});

test("ordinary opens and synchronize events still kick the current PR attempt", () => {
  for (const action of ["opened", "synchronize"]) {
    const row = ci({ created_at: iso });
    const got = runWatch({ overrides: { PR_ACTION: action }, events: [[]], runs: [[row]], detail: [row, row] });
    assert.equal(got.result.kicked, true);
    assert.equal(got.result.cancelled, true);
  }
});

test("older, same-second, other-PR, unassociated and unreadable CI cannot kick or become cancellation targets", () => {
  for (const runs of [[[stale]], [[sameSecond]], [[ci({ pull_requests: [{ ...association, number: 10 }] })]], [[ci({ pull_requests: [] })]], [null]]) {
    const got = runWatch({ runs });
    assert.equal(got.result.act, "wait");
    assert.deepEqual(got.writes, []);
  }
});

test("a replayed watch cannot adopt a newer or indistinguishable reopen's CI", () => {
  for (const events of [[{ ...reopen, id: 43, created_at: fresh }], [reopen, { ...reopen, id: 43 }]]) {
    const got = runWatch({ events: [events] });
    assert.equal(got.result.act, "wait");
    assert.deepEqual(got.writes, []);
  }
});

test("train identity and the latest attempt are checked again before kicking", () => {
  for (const input of [
    { prReads: [{ sha: "b".repeat(40) }] },
    { detail: [ci({ run_attempt: 3 })] },
    { events: [[reopen], [{ ...reopen, id: 43 }]] },
  ]) {
    const got = runWatch(input);
    assert.equal(got.result.act, "wait");
    assert.deepEqual(got.writes, []);
  }
});

test("head drift, attempted rerun, changed association, reopen and unreadable closure never cancel", () => {
  for (const input of [
    { prReads: ["open", { sha: "b".repeat(40) }] },
    { prReads: ["open", null] },
    { prReads: ["open", "open"] },
    { detail: [ci(), ci({ run_attempt: 3 })] },
    { detail: [ci(), ci({ status: "completed" })] },
    { detail: [ci(), ci({ pull_requests: [{ ...association, number: 10 }] })] },
    { events: [[reopen], [reopen], [{ ...reopen, id: 43 }]] },
  ]) {
    const got = runWatch(input);
    assert.equal(got.result.kicked, true);
    assert.equal(got.result.cancelled, false);
    assert.deepEqual(got.writes, [kickArgs(repo, "9")]);
    assert.equal(got.logs.at(-1).endsWith("nothing cancelled"), true);
  }
});

test("a failed dispatch never cancels a run", () => {
  const got = runWatch({ dispatchStatus: 1 });
  assert.equal(got.result.kicked, false);
  assert.equal(got.result.cancelled, false);
  assert.deepEqual(got.writes, [kickArgs(repo, "9")]);
  assert.equal(got.logs.at(-1), "::warning::train-red-watch: Structural guards (tooling D) failed but the kick dispatch failed (HTTP 403); the next cron or sweep build closes this train");
});

const stackBody = renderManifest({ base: "c".repeat(40), cars: [{ pr: 5, head: "d".repeat(40), ref: "car" }], onto: 8 });
const stackPr = { state: "open", body: stackBody };
const promotedPr = { state: "open", body: stackBody, labels: [{ name: "train" }, { name: "land" }] };

test("#10654 row 2: a red speculative stack is never kicked; the same watch kicks once a promote adds land", () => {
  const held = runWatch({ prReads: [stackPr] });
  assert.equal(held.result.act, "wait");
  assert.deepEqual(held.writes, [], "the build skips a stack (isStackPr): no wasted kick, no cancel");
  assert.equal(held.logs.filter((l) => l.includes("speculative stack #9")).length, 1, "the hold is logged once");
  const promoted = runWatch({ prReads: [stackPr, stackPr, promotedPr, "closed"] });
  assert.equal(promoted.result.kicked, true);
  assert.equal(promoted.result.cancelled, true);
  assert.deepEqual(promoted.writes, [kickArgs(repo, "9"), ["api", "--method", "POST", "repos/o/r/actions/runs/777/cancel"]]);
});

test("#10654 row 2: speculativeStack agrees with merge-train's isStackPr, and TRAIN_MARK is merge-train's", () => {
  assert.equal(TRAIN_MARK.source, MERGE_TRAIN_MARK.source);
  const plain = renderManifest({ base: "c".repeat(40), cars: [{ pr: 5, head: "d".repeat(40), ref: "car" }] });
  const rows = [
    { head: { ref: "train/x-on8" }, labels: [{ name: "train" }], body: stackBody },
    { head: { ref: "train/x-on8" }, labels: ["train"], body: stackBody },
    { head: { ref: "train/x-on8" }, labels: [{ name: "train" }, { name: "land" }], body: stackBody },
    { head: { ref: "train/x" }, labels: [], body: plain },
    { head: { ref: "train/x" }, labels: [{ name: "train" }, { name: "land" }], body: plain },
    { head: { ref: "claude/x" }, labels: [], body: stackBody },
    { head: { ref: "train/x" }, labels: [], body: "" },
    { head: { ref: "train/x" }, labels: [], body: "<!-- merge-train {not json} -->" },
    {},
  ];
  assert.deepEqual(rows.map(speculativeStack), rows.map(isStackPr));
  assert.deepEqual(rows.map(speculativeStack), [true, true, false, false, false, false, false, false, false]);
});

test("train CI selection binds workflow, current PR, source, event floor and attempt", () => {
  const runs = listing(stale, ci(),
    ci({ id: 78, head_sha: "b".repeat(40) }),
    ci({ id: 79, head_branch: "train/another" }),
    ci({ id: 80, event: "workflow_dispatch" }),
    ci({ id: 81, path: ".github/workflows/train-red-watch.yml" }));
  assert.deepEqual(newestCiRun(runs, watch), { id: 777, attempt: 2, createdAt: fresh });
  assert.equal(newestCiRun("not json", watch), null);
  assert.equal(newestCiRun(listing(ci({ path: 0 })), watch), null);
  assert.equal(newestCiRun(listing(ci({ run_attempt: null })), watch), null);
  const calls = [];
  const gh = (args) => {
    calls.push(args[1]);
    return { status: 0, stdout: args[1].includes("/workflows/ci.yml/runs") ? runs : JSON.stringify({ jobs: [redJob] }) };
  };
  assert.deepEqual(ciRunJobs(watch, gh), { id: 777, attempt: 2, createdAt: fresh, jobs: [redJob] });
  assert.deepEqual(calls, [
    "repos/o/r/actions/workflows/ci.yml/runs?head_sha=" + sha + "&event=pull_request&per_page=20",
    "repos/o/r/actions/runs/777/attempts/2/jobs?per_page=100&page=1",
  ]);
  assert.equal(ciRunJobs(watch, (args) => ({ status: 0, stdout: args[1].includes("/workflows/ci.yml/runs") ? runs : '{"jobs":{}}' })), null);
});

test("the watch passes the train CI run's identity from the webhook, never from runner start", () => {
  // #13184 D5: the train's ci.yml run starts the watch (workflow_run requested); its created_at is the freshness floor.
  const workflow = parseYAML(fs.readFileSync(new URL("../../.github/workflows/train-red-watch.yml", import.meta.url), "utf8"));
  const step = workflow.jobs["train-red-watch"].steps.at(-1);
  assert.deepEqual(step.env, {
    GH_TOKEN: "${{ github.token }}",
    PR: "${{ github.event.workflow_run.pull_requests[0].number }}",
    HEAD_SHA: "${{ github.event.workflow_run.head_sha }}",
    HEAD_REF: "${{ github.event.workflow_run.head_branch }}",
    PR_ACTION: "synchronize",
    PR_EVENT_AT: "${{ github.event.workflow_run.created_at }}",
  });
});

// #10763: a merge train's leg stops (red, never green) when a car's live head moved since the train folded it.
const trainFixture = async () => {
  const { trainManifest, renderManifest } = await import("../../tools/ci/merge-train.mjs");
  const [base, h1, h2, moved] = ["a", "b", "c", "d"].map((x) => x.repeat(40));
  const body = `train\n\n${renderManifest({ base, cars: [{ pr: 10687, head: h1, ref: "x" }, { pr: 10700, head: h2, ref: "y" }] })}\n`;
  assert.ok(trainManifest(body), "the fixture is a valid manifest");
  const env = { GITHUB_REPOSITORY: "o/r", GITHUB_HEAD_REF: "train/20261211T0101-10687", GITHUB_REF: "refs/pull/10761/merge" };
  // `open`: the open PRs' heads (pr → sha); `listTrain`: whether the one page carries the train itself.
  const fake = (open, { listTrain = true, listOk = true } = {}) => {
    const calls = [];
    const gh = (args) => {
      calls.push(args[1]);
      if (args[1].startsWith("repos/o/r/pulls?")) {
        if (!listOk) return { status: 1, stdout: "", stderr: "403" };
        const rows = Object.entries(open).map(([n, sha]) => ({ number: Number(n), head: { sha } }));
        if (listTrain) rows.push({ number: 10761, body, head: { sha: "e".repeat(40) } });
        return { status: 0, stdout: JSON.stringify(rows) };
      }
      if (args[1] === "repos/o/r/pulls/10761") return { status: 0, stdout: JSON.stringify({ number: 10761, body }) };
      return { status: 1, stdout: "", stderr: "unexpected" };
    };
    return { gh, calls };
  };
  return { trainManifest, env, fake, h1, h2, moved };
};

test("#10763 train-stale: a moved car stops the leg, unchanged heads carry on, a non-train PR reads nothing", async () => {
  const { trainManifest: parse, env, fake, h1, h2, moved } = await trainFixture();
  const stale = fake({ 10687: moved, 10700: h2 });
  const got = trainStale({ env, gh: stale.gh, parse });
  assert.deepEqual(got, [{ pr: 10687, from: h1, to: moved }]);
  assert.equal(staleLine(got).split(" — ")[0], "::error title=TRAIN-STALE::TRAIN-STALE #10687 head moved bbbbbbb→ddddddd");

  assert.deepEqual(trainStale({ env, gh: fake({ 10687: h1, 10700: h2 }).gh, parse }), [], "unchanged heads: carry on");
  assert.deepEqual(trainStale({ env, gh: fake({ 10700: h2 }).gh, parse }), [], "a car not open (merged, or past the page) is carry-on");
  assert.equal(trainStale({ env, gh: fake({}, { listOk: false }).gh, parse }), null, "an unreadable listing is carry-on");
  assert.equal(trainStale({ env: { ...env, GITHUB_REF: "refs/heads/x" }, gh: stale.gh, parse }), null);

  const plain = fake({ 10687: moved });
  assert.equal(trainStale({ env: { ...env, GITHUB_HEAD_REF: "claude/topic" }, gh: plain.gh, parse }), null);
  assert.deepEqual(plain.calls, [], "a non-train PR makes no head lookups");
});

test("#10763 API budget: one call per train check (two when the page lacks the train), whatever the car count", async () => {
  const { trainManifest: parse, env, fake, h1, h2 } = await trainFixture();
  const one = fake({ 10687: h1, 10700: h2 });
  trainStale({ env, gh: one.gh, parse });
  assert.deepEqual(one.calls, ["repos/o/r/pulls?state=open&base=claude/f1-game-project-26h3ng&per_page=100"]);
  const two = fake({ 10687: h1, 10700: h2 }, { listTrain: false });
  assert.deepEqual(trainStale({ env, gh: two.gh, parse }), []);
  assert.equal(two.calls.length, 2);
  assert.equal(two.calls[1], "repos/o/r/pulls/10761");
});

test("#10763 only a job's first ask checks the train: the pre-spec ask finds the marker", () => {
  const made = new Set();
  const files = { existsSync: (p) => made.has(p), writeFileSync: (p) => { made.add(p); } };
  const env = { RUNNER_TEMP: "/rt" };
  assert.equal(firstAsk(env, files), true);
  assert.equal(firstAsk(env, files), false);
  assert.equal(firstAsk({}, files), true, "a local run always checks");
  const readOnly = { existsSync: () => false, writeFileSync: () => { throw new Error("EROFS"); } };
  assert.equal(firstAsk(env, readOnly), true, "an unwritable marker still checks");
});

test("#10763 run PR and moved-car helpers", () => {
  assert.equal(runPr({ GITHUB_REF: "refs/pull/42/merge" }), 42);
  assert.equal(runPr({ GITHUB_REF: "refs/heads/train/x" }), null);
  assert.deepEqual(movedCars({ cars: [{ pr: 1, head: "a".repeat(40) }] }, new Map([[1, "A".repeat(40)]])), [], "sha case is ignored");
});

test("7802333410: an empty workflow_run PR resolves from HEAD_REF, else one warning line and nothing watched", () => {
  const env = { GITHUB_REPOSITORY: "o/r", HEAD_REF: "train/t1" };
  const calls = [];
  const gh = (pulls) => (args) => { calls.push(args[1]); return pulls === null ? { status: 1, stdout: "" } : { status: 0, stdout: JSON.stringify(pulls) }; };
  const pull = (number, ref = "train/t1") => ({ number, head: { ref } });
  const warn = (tail) => ({ error: `::warning::train-red-watch: ${tail}; nothing watched` });
  assert.deepEqual(resolveWatchPr({ pr: "42", env, gh: gh([]) }), { pr: "42" }, "a given PR reads nothing");
  assert.deepEqual(calls, []);
  assert.deepEqual(resolveWatchPr({ pr: "", env, gh: gh([pull(7)]) }), { pr: "7" });
  assert.deepEqual(calls, ["repos/o/r/pulls?state=open&base=claude%2Ff1-game-project-26h3ng&head=o%3Atrain%2Ft1&per_page=2"]);
  const cases = [
    [[], "no PR on the CI run and 0 open PRs for train/t1"],
    [null, "no PR on the CI run and an unreadable PR list for train/t1"],
    [[pull(7), pull(8)], "no PR on the CI run and 2 open PRs for train/t1"],
    [[pull(7, "train/other")], "no PR on the CI run and 0 open PRs for train/t1"],
  ];
  for (const [pulls, tail] of cases) assert.deepEqual(resolveWatchPr({ pr: "", env, gh: gh(pulls) }), warn(tail));
  assert.deepEqual(resolveWatchPr({ pr: "", env: { GITHUB_REPOSITORY: "o/r", HEAD_REF: "feature/x" }, gh: gh([]) }),
    warn('no PR on the CI run and HEAD_REF "feature/x" is not a train/ branch'));
  assert.deepEqual(resolveWatchPr({ pr: "abc", env, gh: gh([]) }), warn('--watch needs the train PR number (got "abc")'));
});
