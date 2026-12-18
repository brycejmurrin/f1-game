// ci-gate-selection — the change-aware gate: change filters, event/base resolution, verdict jobs, node-suite planning and the XR filter.
// Split from ci-coverage.test.mjs (T2-16); shared workflow slices live in tests/helpers/ci-workflow.mjs.

import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import path from "node:path";
import { parse as parseYAML } from "yaml";
import { report } from "../../tools/ci/ci-coverage.mjs";
import { ciWorkflow, pagesWorkflow, selectJob, selectedJob, selectStep } from "../helpers/ci-workflow.mjs";
import { DOCS_FAST_TEST_FILES } from "../../tools/ci/docs-fast-tests.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { draftFilter, DRAFT_SLICES } from "../../tools/ci/lib/draft-node-slices.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

test("every path a ci.yml change filter names still exists", () => {
  // The job filters are `grep -zqE` alternations over the changed-file list, and
  // a branch of one that names a moved file simply never matches: the job it
  // guards is skipped for exactly the diffs it was written to catch, and the run
  // is green. Two were dead when this was written — the geometry sweeps filtered
  // on a debris world under js/game/ and the renderer job on six js/game/
  // lighting paths, none of which survived the move to js/physics/ and
  // js/lighting/ — so a debris-world edit skipped the sweeps and no lighting
  // edit could ever select the renderer specs.
  //
  // Only LITERAL branches are checked: a prefix like `js/render/` must be a real
  // directory, a `foo/bar.js$` a real file. Branches with character classes or
  // groups are left alone; they are patterns, not citations.

  const dead = [];
  let filters = 0, checked = 0;
  for (const m of ciWorkflow.matchAll(/grep -zqE '\^\(([^']+)\)'/g)) {
    filters++;
    for (const branch of m[1].split("|")) {
      const b = branch.replace(/\$$/, "");
      if (/[[\](){}*+?^]/.test(b)) continue;             // a pattern, not a path
      const rel = b.replace(/\\\./g, ".");
      if (!/^[\w.\-/]+$/.test(rel)) continue;
      checked++;
      if (!fs.existsSync(path.join(ROOT, rel))) dead.push(rel);
    }
  }
  // Floors (#7474): a reformatted filter line would match nothing and pass on nothing.
  // 2 filter lines and 12 literal branches when written; they may only grow.
  const RE = "/grep -zqE '\\^\\(([^']+)\\)'/ in this test";
  assert.ok(filters >= 2, `only ${filters} ci.yml change filter line(s) matched ${RE} — update the regex to the new filter format`);
  assert.ok(checked >= 12, `only ${checked} literal filter branch(es) checked (floor 12) — update ${RE} to the new filter format`);
  assert.deepEqual(dead, [],
    "a ci.yml change filter names a path that does not exist — the job it gates can never be selected by it");
});

test("the change-aware gate blocks pushes, pull requests AND the deploy gate", () => {
  assert.ok(selectJob && selectedJob, "select / selected jobs missing");
  // #13305: select's only `if:` is the ci-freeze gate. ci-coverage.mjs reads any `if:` without an event_name test
  // as "not on push / pull_request", so its two event fields read false; the gate itself is pinned below.
  const FREEZE_GATE = "${{ needs.ci-freeze.outputs.verdict == 'run' }}";
  assert.deepEqual(report.selectionGate, {
    present: true,
    blocking: true,
    onPush: false,
    onPullRequest: false,
    onWorkflowCall: true,
    usesPullRequestBase: true,
    failsClosedOnInvalidBase: true,
    surfacesBudgetSkips: true,
  });
  // It used to skip itself on the Pages call (`inputs.concurrency_key == ''`).
  // pages.yml now publishes exactly the commit it tested, which makes "did we
  // test what this commit changed?" a deploy question too — so the one clause
  // that excluded the deploy must stay gone.
  // The third clause is the Pages call: the train's caller event is `schedule`,
  // so an event test alone would skip the plan on every deploy.
  // `schedule` too: the nightly's change-aware lane (every spec the last day
  // of merges routed; tools/ci/ci-resolve-before.sh).
  // 2026-10-15: the job also plans the node slices (was unit-plan), so it runs whenever the node
  // matrix does: always (the dead fast_tier_run input went 2026-11-10); the spec selection keeps its own
  // event test on the step.
  // #13305: the select job runs on every event unless ci-freeze paused the run; the freeze decides only on a
  // pull_request (every other event, a push and the Pages call included, reads `run`).
  const wf13305 = parseYAML(ciWorkflow);
  assert.equal(wf13305.jobs.select.if, FREEZE_GATE,
    "the select job runs unless paused (no draft/label/edit gate since 2026-11-03, no fast_tier_run since 2026-11-10)");
  assert.deepEqual(wf13305.jobs["ci-freeze"].steps.filter((st) => st.id === "decide").map((st) => st.if),
    ["${{ github.event_name == 'pull_request' && inputs.concurrency_key == '' }}"],
    "ci-freeze decides only on a pull_request: a push or the Pages call always runs the gate");
  // The JOB and the selection STEP never exclude the deploy gate; the ship
  // filter step inside the same job legitimately sits out the fast tier.
  const selectJobIf = (selectJob.match(/^    if: (.*)$/m) || [])[1] || "";
  assert.doesNotMatch(selectJobIf, /inputs\.concurrency_key == ''/, "the plan must never exclude the deploy gate");
  const selStepIf = String(parseYAML(ciWorkflow).jobs.select.steps.find((st) => st.id === "sel")?.if || "");
  assert.doesNotMatch(selStepIf, /inputs\.concurrency_key == ''/, "the selection step must never exclude the deploy gate");
  assert.match(selStepIf, /inputs\.concurrency_key != ''/, "the selection step runs on the Pages call");
  assert.doesNotMatch(selectJob + selectedJob, /^    continue-on-error:/m);
  // The runner consumes the plan as a matrix and takes its cap per shard.
  // 2026-10-10 (R3-CI-HEALTH-2): the selected legs start as soon as the plan exists; a guards red
  // still fails selected-verdict / ci-verdict, which keep `guards` in their needs.
  assert.match(selectedJob, /needs: \[select\]$/m);
  assert.match(selectedJob, /include: \$\{\{ fromJSON\(needs\.select\.outputs\.shards\) \}\}/);
  assert.match(selectedJob, /timeout-minutes: \$\{\{ matrix\.timeout \}\}/);
  assert.match(selectedJob, /APEX_WORKERS: \$\{\{ matrix\.workers \|\| 1 \}\}/,
    "career oversize jobs pass workers: 2; others stay 1");
  assert.match(selectedJob, /needs\.select\.outputs\.any == 'true'/);
});

test("selection resolves the event-specific base and fails closed when it cannot", () => {
  // A direct push still resolves against the push's before; a Pages call
  // substitutes the train's live commit (asserted in the Pages-call test).
  // 2026-10-16 (CI/CD review #2333, PR F): a push-triggered train calls ci.yml with the push's
  // `before` populated; an empty before_sha must still mean "run everything", never that commit.
  assert.match(selectJob, /PUSH_BEFORE: \$\{\{ inputs\.concurrency_key != '' && inputs\.before_sha \|\| \(inputs\.concurrency_key == '' && github\.event\.before\) \|\| '' \}\}/);
  assert.match(selectJob, /PR_BASE: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  // Base resolution is delegated to ci-select-specs-step.sh -> ci-resolve-before.sh (HEAD~1 fallback).
  assert.match(selectJob, /ci-select-specs-step\.sh/);
  assert.match(selectStep, /ci-resolve-before\.sh/);
  // #7505 R12: the step has no inline HEAD~1 fallback (the helper is committed); the checks live in the resolver.
  assert.doesNotMatch(selectStep, /rev-parse --verify HEAD~1|if \[ -f tools\/ci\/ci-resolve-before\.sh \]/);
  const resolver = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../tools/ci/ci-resolve-before.sh"), "utf8");
  assert.match(resolver, /no valid comparison base/);
  assert.match(resolver, /comparison base .* is unreachable/);
  assert.match(selectStep, /r\.reason === "unmatched"/);
  assert.doesNotMatch(selectStep, /skip\(\).*exit 0/);
  // The plan is what the runner reads: a JSON matrix plus a run/skip flag.
  assert.match(selectStep, /shards=\$\{JSON\.stringify\(shards\)\}/);
  assert.match(selectStep, /any=\$\{shards\.length \? "true" : "false"\}/);
});

/* A PAGES CALL WITH NO READABLE LIVE COMMIT SELECTS EVERYTHING (2026-09-25).
 * pages.yml passes before_sha empty when the live apex-sha cannot be read and
 * says "every filter in ci.yml reads empty as run everything" — true of the
 * sweeps, parts and ship filters, false of this resolver, which answered HEAD~1
 * and so planned specs for the tip's LAST COMMIT only. Run for real, in a
 * throwaway repo, for every branch of the resolver. */
test("the base resolver: a Pages call with no usable base selects everything, never HEAD~1", () => {
  const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const script = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../tools/ci/ci-resolve-before.sh");
  const dir = mkTmpDir("apex-resolve-");
  const g = gitIn(dir);
  const resolve = (env) => cp.spawnSync("bash", [script],
    { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
  try {
    initRepo(dir, { branch: "main" });
    fs.writeFileSync(path.join(dir, "a"), "1\n"); commitAll(dir, "one");
    const first = g("rev-parse", "HEAD");
    fs.writeFileSync(path.join(dir, "a"), "2\n"); commitAll(dir, "two");
    const bogus = "1234567890123456789012345678901234567890";

    // The Pages call: empty, all-zero and unreachable bases all mean "everything".
    for (const before of ["", "0000000000000000000000000000000000000000", bogus]) {
      const r = resolve({ EVENT: "push", PUSH_BEFORE: before, CALLED: "true" });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, EMPTY_TREE, `a Pages call with base '${before}' must diff against the empty tree, not HEAD~1`);
      assert.match(r.stderr, /SELECTING EVERYTHING on a Pages call/);
    }
    // A usable live commit is used as-is.
    assert.equal(resolve({ EVENT: "push", PUSH_BEFORE: first, CALLED: "true" }).stdout, first);
    // A branch push keeps its documented HEAD~1 fallback and fails closed on an unreachable base.
    assert.equal(resolve({ EVENT: "push", PUSH_BEFORE: "", CALLED: "false" }).stdout, first);
    assert.equal(resolve({ EVENT: "push", PUSH_BEFORE: "" }).stdout, first, "CALLED unset is not a Pages call");
    assert.notEqual(resolve({ EVENT: "push", PUSH_BEFORE: bogus }).status, 0);
    assert.equal(resolve({ EVENT: "pull_request", PR_BASE: first }).stdout, first);
    // merge_group left with the trigger (2026-10-14): an event the resolver
    // does not know fails CLOSED, never resolves to a guess.
    assert.notEqual(resolve({ EVENT: "merge_group", PR_BASE: first }).status, 0, "an unknown event fails closed");
    // The empty tree is a base the selector can diff against: every tracked file changed.
    assert.equal(g("diff", "--name-only", EMPTY_TREE), "a");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // ...and the workflow actually tells the resolver it is on a Pages call.
  assert.match(selectJob, /CALLED: \$\{\{ inputs\.concurrency_key != '' \}\}/);
  assert.match(selectStep, /CALLED="\$\{CALLED:-false\}" bash tools\/ci\/ci-resolve-before\.sh/);
});

/* THE PROSE-ONLY PR HOLE (2026-09-25). ci.yml's paths-ignore means a PR that
 * touches only docs/**, **\/*.md, .claude/**, .cursor/** or .codex/** starts no
 * ci.yml run, while tooling-fast holds guards over exactly those trees.
 * docs-guards.yml closed it (2026-09-25..2026-10-15) by triggering on the SAME list as `paths:` — so the
 * two lists must stay one list, and the job must run the group that holds them. */
/* THE REQUIRED CHECK REPORTS ON EVERY PR (2026-09-30; one check, `CI`, since
 * 2026-10-15 — before that the fast-tier jobs and docs-guards by name). A
 * required check that never reports blocks the merge for good, so ci.yml may
 * not path-filter its pull_request trigger: it runs the fast tier on a prose
 * PR too (the node plan keeps it to guards plus seconds). docs-guards.yml,
 * which read ci.yml's push paths-ignore to exit early on code PRs, is gone. */
test("docs-guards.yml is retired; ci.yml's pull_request stays unfiltered and test:docs-guards is a local alias inside tooling-fast", () => {
  // RETIRED 2026-10-15 (Actions audit finding 5; CI clog survey 2026-10-15):
  // tooling-fast held every file of the group, so the workflow ran 615 times
  // on 2026-10-14 to test nothing new, one job start per PR event. Its required
  // status context was removed from the deploy branch's protection first (a
  // required check that never reports blocks every merge), then the file.
  // (A directory listing, not a path literal: cross-file-paths.test.mjs reads
  // every `new URL("…")` as a reference that must resolve — tooling B went red
  // on the deploy tip 55bebd22 for exactly that.)
  const workflowsDir = new URL("../../.github/workflows/", import.meta.url);
  assert.ok(!fs.readdirSync(workflowsDir).includes("docs-guards.yml"),
    "docs-guards.yml is back — tooling-fast already runs every file it ran, and a second workflow is a job start per PR event");
  const listAfter = (text, key, from = 0) => {
    const at = text.indexOf(`\n    ${key}:\n`, from);
    assert.ok(at >= 0, `no \`${key}:\` list found`);
    const lines = text.slice(at).split("\n").slice(2);
    const out = [];
    for (const l of lines) { const m = /^      - "([^"]+)"\s*$/.exec(l); if (!m) break; out.push(m[1]); }
    return { list: out, at };
  };
  const onBlock = ciWorkflow.slice(ciWorkflow.indexOf("\non:\n"), ciWorkflow.indexOf("\njobs:\n"));
  // The prose paths-ignore lives on pages.yml's push since 2026-10-16 (the
  // train runs on push; ci.yml has no push trigger).
  const pagesOn = pagesWorkflow.slice(pagesWorkflow.indexOf("\non:\n"), pagesWorkflow.indexOf("\npermissions:"));
  const pushIgnore = listAfter(pagesOn, "paths-ignore");
  assert.ok(pushIgnore.list.length >= 3, `pages.yml push paths-ignore parsed to ${pushIgnore.list.length} entries`);
  assert.ok(pushIgnore.at < pagesOn.indexOf("  schedule:"), "the one paths-ignore list must be the push one");
  assert.doesNotMatch(onBlock, /^\s+paths-ignore:/m, "ci.yml carries no paths-ignore list at all: no push trigger, an unfiltered pull_request");
  const prBlock = onBlock.slice(onBlock.indexOf("  pull_request:"), onBlock.indexOf("  schedule:"));
  assert.ok(prBlock.includes("types: [opened, synchronize, reopened, ready_for_review]"), "the pull_request block was sliced whole");
  assert.doesNotMatch(prBlock, /paths(-ignore)?:/,
    "ci.yml's pull_request must not be path-filtered: a prose-only PR that starts no run can never satisfy the required check");

  // The group stays as the local alias the docs-only fast path and the
  // agent-config skill call; every file in it is in tooling-fast, so ci.yml's
  // guards job covers a prose PR with no second workflow.
  const groups = JSON.parse(fs.readFileSync(new URL("../groups.json", import.meta.url), "utf8"));
  const files = groups.groups["test:docs-guards"]?.files || [];
  // It covers at least the shared docs-only list (tools/ci/docs-fast-tests.mjs, #5461).
  for (const must of DOCS_FAST_TEST_FILES) {
    assert.ok(files.includes(must), `test:docs-guards must run ${must}`);
  }
  const fast = new Set(groups.toolingFast.filter((f) => !f.startsWith("//")));
  const notFast = files.filter((f) => !fast.has(f) && f !== "tests/unit/environment-json.test.mjs");
  assert.deepEqual(notFast, [], "test:docs-guards is an alias over tooling-fast's prose guards, not a new home for files");
  // No other workflow may quietly take its place.
  const dir = new URL("../../.github/workflows/", import.meta.url);
  const others = fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n) && n !== "ci.yml")
    .filter((n) => /npm run test:docs-guards/.test(fs.readFileSync(new URL(n, dir), "utf8")));
  assert.deepEqual(others, [], "no workflow but ci.yml's guards runs the prose group on PRs");
});

test("ci-verdict is the always-run aggregator every other job feeds", () => {
  const body = (ciWorkflow.split("\n  ci-verdict:\n")[1] || "").split(/^  [a-z][\w-]*:$/m)[0];
  assert.ok(body, "ci-verdict job missing");
  // The required-check display name stays the stable `CI` on every real run;
  // only a label-noise run (all jobs skipped, #2184) is named otherwise.
  assert.match(body, /^    name: \$\{\{ \(github\.event_name == 'pull_request' && github\.event\.pull_request\.draft\) && 'CI \(draft fast tier\)' \|\| 'CI' \}\}$/m,
    "the required-check display name is the stable `CI` on a non-draft run; a draft fast tier is named apart (#2664)");
  assert.match(body, /^    if: \$\{\{ !cancelled\(\) \}\}$/m, "runs (never skips) on every non-cancelled run: a skipped job is named by the raw expression (P9)");
  assert.match(body, /run: node tools\/ci\/ci-verdict\.mjs/);
  assert.match(body, /NEEDS: \$\{\{ toJSON\(needs\) \}\}/);
  for (const j of ["guards", "node-suites", "smoke", "selected", "baseline-trial"]) {
    assert.match(body, new RegExp(`- ${j}\\b`), `ci-verdict must need ${j}`);
  }
  // 2026-10-04: CI needed `selected` and not `selected-verdict`, so a plan
  // that dropped every routed spec (selected skipped) passed CI while the
  // verdict failed. Requiring only `CI` would have lost that rule.
  assert.match(body, /^      - selected-verdict$/m, "ci-verdict must need selected-verdict");
  // Every job a required check names must feed CI, so requiring CI alone
  // loses no rule (the API showed 12 fast-tier names on 2026-10-04).
  const parsed = parseYAML(ciWorkflow);
  const needs = new Set(parsed.jobs["ci-verdict"].needs);
  // No exemption since 2026-11-03: draft-ci-skipped (the opt-out notice) is gone; poke-train went on 2026-10-16.
  const NOT_A_VERDICT = new Set();
  for (const [id, job] of Object.entries(parsed.jobs)) {
    if (id === "ci-verdict") continue;
    if (NOT_A_VERDICT.has(id)) {
      assert.ok(!needs.has(id), `${id} is exempt because CI must not wait on it`);
      continue;
    }
    assert.ok(needs.has(id), `job ${id} (${job.name || id}) does not feed CI — a red there would pass the required check`);
  }
});

test("selected-verdict reds on ANY dropped spec, and owns the carry-forward once per run", () => {
  const job = parseYAML(ciWorkflow).jobs["selected-verdict"];
  const script = job.steps.map((st) => st.run || "").join("\n");
  // Verdict logic lives in selected-gate-verdict.mjs (failed/cancelled legs
  // remain red; dropped > 0 is red off the train). Workflow stages junit
  // BEFORE that script runs.
  assert.match(script, /selected-gate-verdict\.mjs/);
  assert.match(script, /junit-failed\.mjs/);
  const stepNames = job.steps.map((st) => st.name || "");
  const decide = stepNames.indexOf("One answer for the change-aware gate");
  const junit = stepNames.indexOf("Every shard's junit");
  assert.ok(decide > junit && junit >= 0, "junit must land before the verdict decides");
  const uses = job.steps.map((st) => st.uses || "").join("\n");
  assert.match(uses, /actions\/download-artifact@[0-9a-f]{40}/, "pinned by SHA like every other action");
  assert.match(uses, /actions\/cache\/save@/);
  // download / stage / carry stay continue-on-error so a missing artifact
  // never blocks a clean cancel; the decision step itself must NOT soft-fail.
  const soft = job.steps.filter((st) =>
    /download-artifact|cache\/save|Stage junit|Record failing/.test(`${st.uses || ""}\n${st.name || ""}`));
  assert.ok(soft.length >= 3);
  assert.ok(soft.every((st) => st["continue-on-error"] === true),
    "junit download/stage/carry may never decide the verdict by throwing");
  const decideStep = job.steps.find((st) => st.name === "One answer for the change-aware gate");
  assert.ok(decideStep && decideStep["continue-on-error"] !== true, "the verdict step decides");
  // #5403: the verdict is handed the plan, so a planned spec with no junit testcase reds a green matrix.
  assert.equal(decideStep.env?.SHARDS, "${{ needs.select.outputs.shards }}", "selected-verdict must read the select job's plan");
  // …and no `selected` shard saves it any more (one key per run, one writer).
  const selected = parseYAML(ciWorkflow).jobs.selected;
  assert.ok(!selected.steps.some((st) => /cache\/save/.test(st.uses || "")), "a shard must not race for the carry-forward key");
  const names = selected.steps.map((st) => st.with?.name || "").filter(Boolean);
  assert.ok(names.length >= 2 && names.every((n) => n.includes("${{ strategy.job-index }}")),
    `every selected artifact name carries the job index: ${names.join(", ")}`);
});

test("node-slices plans the node-suites matrix beside select and can skip unused slices (#9559)", () => {
  // 2026-10-15 folded unit-plan into select; #9559 (#9340 row L) moved the plan to its own job so the node rows
  // stop waiting for the whole select job. node-slices needs nothing, so it starts with select, not after it.
  const wf = parseYAML(ciWorkflow);
  const sliceJob = wf.jobs["node-slices"];
  assert.ok(sliceJob, "the node-slices job exists");
  assert.deepEqual(sliceJob.needs, ["ci-freeze"], "node-slices waits only for ci-freeze (#13305): it runs in parallel with select");
  assert.deepEqual(wf.jobs.select.needs, ["ci-freeze"], "select waits only for ci-freeze too, so the two still start together");
  assert.equal(sliceJob.if, "${{ needs.ci-freeze.outputs.verdict == 'run' }}", "the plan always runs unless paused, as the node matrix does");
  assert.ok(!wf.jobs.select.steps.some((st) => st.id === "plan" || /pick-unit-slices\.mjs/.test(st.run || "")), "select no longer plans the node slices");
  for (const k of ["slices", "any_node", "driving"]) {
    assert.ok(!(k in (wf.jobs.select.outputs || {})), `select no longer exports ${k}`);
    assert.equal(sliceJob.outputs[k], `\${{ steps.plan.outputs.${k} }}`);
  }
  assert.ok(sliceJob.steps.some((st) => /^actions\/checkout@/.test(st.uses || "") && st.with?.["fetch-depth"] === 0), "a full-history checkout: the plan diffs against a base");
  assert.ok(sliceJob.steps.some((st) => /setup-apex/.test(st.uses || "")), "npm ci: pick-unit-slices imports select-specs (espree)");
  const plan = sliceJob.steps.find((st) => st.id === "plan");
  assert.ok(plan, "the node-slice plan step is gone from node-slices");
  assert.match(plan.run, /node tools\/ci\/pick-unit-slices\.mjs/);
  assert.match(plan.run, /--github-output/);
  assert.equal(plan.if, undefined, "the plan always runs, as the node matrix does");
  // A draft asks for the needed rows only; every other event keeps all six.
  assert.match(String(plan.env.NEEDED_ONLY), /github\.event_name == 'pull_request'/);
  assert.match(plan.run, /FLAG="--needed-only"/);
  assert.match(plan.run, /\n *pick --since "\$BASE" \$FLAG\n/);
  const node = (ciWorkflow.split("\n  node-suites:\n")[1] || "").split(/^  [a-z][\w-]*:$/m)[0];
  assert.match(node, /^    needs: \[node-slices\]$/m, "node-suites waits for its own plan, never for select (#9559)");
  // The six "Pure-node unit suites (<slice>)" names are REQUIRED checks: a
  // job-level skip on any_node=false never expands the matrix, so they never
  // report and the PR sits BLOCKED green (#522). The job always runs on every
  // event but a pull request — its plan lists only the needed rows and the job
  // skips when there are none (2026-10-15).
  const nodeIf = (node.match(/^    if: (.*)$/m) || [])[1] || "";
  assert.match(nodeIf, /needs\.node-slices\.outputs\.any_node == 'true' \|\| github\.event_name != 'pull_request'/,
    "node-suites may skip at the job level only on a pull request with no needed slice");
  // Decisions D1/D2 (the CI selection plan, PR #2560 §6) took node-suites off drafts; #8013 m2 (#7837 F8) brings back
  // the vm rows a draft's diff selects: the job no longer skips drafts, the plan step filters them.
  assert.ok(!nodeIf.includes("pull_request.draft"), "node-suites runs a draft's selected vm rows");
  assert.match(ciWorkflow, /DRAFT: \$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.draft \}\}/);
  assert.match(ciWorkflow, /node tools\/ci\/lib\/draft-node-slices\.mjs "--draft=\$\{DRAFT:-false\}"/, "the plan filters a draft's rows");
  assert.doesNotMatch(plan.run, /node tools\/ci\/pick-unit-slices\.mjs (--all|--since "\$BASE" \$FLAG) --github-output/, "every plan path goes through pick()");
  assert.match(nodeIf, /inputs\.concurrency_key == ''/, "node-suites skips on the Pages call");
  const steps = node.split(/\n      - /).slice(1);
  const setup = steps.filter((st) => /^uses: actions\/checkout@|^uses: \.\/\.github\/actions\/setup-apex|^name: Plan the slices for this diff/.test(st));
  assert.equal(setup.length, 3, "checkout, setup-apex and the plan step");
  // CI review 2026-12-03 row 10: a draft runs its vm rows, so a ready flip on that head and base reuses each one.
  // Behaviour, not a pin: the reuse step's own shell, with reuse-draft-fast.sh and gh stubbed, below.
  const nodeSteps = parseYAML(ciWorkflow).jobs["node-suites"].steps;
  const gated = nodeSteps.filter((st) => /setup-apex/.test(st.uses || "") || ["Plan the slices for this diff", "Pure-node unit suites"].includes(st.name));
  assert.equal(gated.length, 3);
  for (const st of gated) assert.equal(/steps\.reuse\.outputs\.reuse != 'true'/.test(st.if), true, `a reused row runs no work: ${st.name || st.uses}`);
  for (const st of setup) assert.match(st, /\n        if: matrix\.needed != 'false'/, "an unneeded row skips: " + st.split("\n")[0]);
  assert.match(node, /NEEDED: \$\{\{ matrix\.needed \}\}/, "matrix.needed reaches the suites step through env");
  assert.match(node, /if \[ "\$NEEDED" = "false" \]; then[\s\S]*?exit 0/, "the suites step exits 0 for an unneeded row");
  assert.match(node, /include: \$\{\{ fromJSON\(needs\.node-slices\.outputs\.slices\) \}\}/);
  const jobs = parseYAML(ciWorkflow).jobs;
  const driving = jobs["driving-model"];
  assert.deepEqual(driving.needs, ["select", "node-slices"], "a browser leg stays gated on select; its driving answer is the node plan's");
  const traces = driving.steps.find((step) => step.name === "Characterization traces");
  assert.ok(traces, "the routed driving job must execute its characterization");
  assert.equal(traces.if, undefined, "draft reuse cannot skip characterization");
  // The draft, ready and Pages routing expressions are exercised in ci-ship-filter-geometry.
  for (const id of ["reuse-draft", "unit-plan", "ship-filter", "renderer-filter", "xr-filter"]) assert.ok(!jobs[id], `${id} is a step now, not a job`);
  for (const id of ["guards-a", "guards-b", "guards-c", "guards-d", "sweeps-parts"]) {
    const st = jobs[id].steps.find((x) => x.id === "reuse");
    assert.ok(st && /reuse-draft-fast\.sh/.test(st.run), `${id} asks the reuse question itself`);
    assert.deepEqual(jobs[id].permissions, { contents: "read", actions: "read", checks: "read" }, `${id} needs actions:read for the runs lookup and checks:read for the draft run's guards record`);
  }
  assert.equal(jobs.guards.steps.length, 1, "the aggregator only joins the halves (no checkout, no npm ci)");
  // #13305: the aggregator also needs ci-freeze, so it skips with its halves on a paused run.
  assert.deepEqual(jobs.guards.needs, ["ci-freeze", "guards-a", "guards-b", "guards-c", "guards-d"]);
  const b = jobs["guards-b"].steps.map((x) => x.name || "");
  for (const n of ["Ratchet ceilings vs the base", "Every test file belongs to a topical group", "What does this gate cover?", "How far behind ship?"])
    assert.ok(b.includes(n), `${n} runs at the end of tooling B`);
});

// DRAFT PAIRS (#6557 P9): a draft runs the four guard shards and tooling B's tail in two jobs; every other event keeps
// four. Same files, same steps: A carries shard 2/4 and B's five tail steps verbatim but for the draft `if:`, C carries 4/4.
test("draft PRs run the four guard shards in two jobs (A+B, C+D) with identical steps", () => {
  const jobs = parseYAML(ciWorkflow).jobs;
  const DRAFT = "inputs.concurrency_key == '' && github.event_name == 'pull_request' && github.event.pull_request.draft";
  const RUN = "needs.ci-freeze.outputs.verdict == 'run'";   // #13305: every guard job skips on a paused run
  for (const id of ["guards-b", "guards-d"]) assert.equal(jobs[id].if, `\${{ ${RUN} && !(${DRAFT}) }}`, `${id} skips on a draft (or a paused run) only`);
  for (const id of ["guards-a", "guards-c"]) assert.equal(jobs[id].if, `\${{ ${RUN} }}`, `${id} runs on every event unless paused`);
  for (const id of ["guards-a", "guards-c"]) {
    assert.equal(jobs[id].env.DRAFT_PAIR, `\${{ ${DRAFT} && '1' || '' }}`, `${id}: DRAFT_PAIR is exactly the skip condition of its partner`);
    assert.equal(jobs[id]["timeout-minutes"], `\${{ (${DRAFT}) && 30 || 18 }}`, `${id}: two shards' budget on a draft, 18 otherwise`);
  }
  const pairs = [["guards-a", "guards-b", "2/4"], ["guards-c", "guards-d", "4/4"]];
  for (const [host, partner, shard] of pairs) {
    const shardStep = (st) => /tooling-fast\.mjs.*--shard=/.test(st.run || "");
    const own = jobs[partner].steps.find(shardStep);
    const carried = jobs[host].steps.find((st) => st.name === `Tooling-fast shard ${shard} (draft pair)`);
    assert.ok(carried, `${host} carries ${partner}'s shard ${shard} on a draft`);
    assert.equal(carried.run, own.run, `${host}'s copy runs exactly ${partner}'s command`);
    assert.deepEqual(carried.env, own.env, `${host}'s copy has ${partner}'s env`);
    assert.equal(carried.if, `env.DRAFT_PAIR == '1' && ${own.if}`, `${host}'s copy runs on a draft only, under ${partner}'s own condition`);
  }
  // Tooling B's tail: every step after its shard and before the verdict-cache bookkeeping, copied into A.
  const b = jobs["guards-b"].steps, a = jobs["guards-a"].steps;
  const tail = b.slice(b.findIndex((st) => /--shard=2\/4/.test(st.run || "")) + 1, b.findIndex((st) => st.name === "Record green verdict"));
  assert.equal(tail.length, 5, "tooling B's tail is five steps");
  for (const st of tail) {
    const copy = a.find((x) => x.name === `${st.name} (draft pair)`);
    assert.ok(copy, `tooling A carries "${st.name}" on a draft`);
    assert.equal(copy.run, st.run, `"${st.name}": same command`);
    assert.deepEqual(copy.env, st.env, `"${st.name}": same env`);
    assert.equal(copy.if, `env.DRAFT_PAIR == '1' && ${st.if}`, `"${st.name}": draft only, otherwise B's own condition`);
  }
  // The copies run before A's verdict is recorded, so a cached pair verdict proves both halves.
  const rec = a.findIndex((st) => st.name === "Record green verdict");
  for (const st of a.filter((x) => / \(draft pair\)$/.test(x.name || ""))) assert.ok(a.indexOf(st) < rec, `${st.name} runs before the verdict is cached`);
  // Run each cache-key line (inputs hash and runner.os stubbed): a pair's key is its own, a lone shard's unchanged.
  const key = (id, pair, extra = {}) => {
    const out = path.join(mkTmpDir("guards-key-"), "out");
    const line = jobs[id].steps.find((st) => st.id === "h").run
      .replace("${{ runner.os }}", "Linux").replace("$(node tools/ci/inputs-hash.mjs guards)", "H");
    cp.execFileSync("bash", ["-c", line], { env: { ...cleanEnv(), GITHUB_OUTPUT: out, GUARDS_MODE: "full", DRAFT_PAIR: pair, ADVISORY: "", RATCHET_BASE: "B", ...extra } });
    return fs.readFileSync(out, "utf8").trim();
  };
  assert.equal(key("guards-a", "1"), "key=guards-ab-Linux-full-strict-B-H", "a draft pair keys its own cache (guards-ab-)");
  assert.equal(key("guards-a", ""), "key=guards-a-Linux-full-strict-B-H", "a lone shard keeps its key");
  assert.equal(key("guards-c", "1"), "key=guards-cd-Linux-full-strict-B-H", "and guards-cd-");
  assert.equal(key("guards-c", ""), "key=guards-c-Linux-full-strict-B-H");
  assert.equal(key("guards-b", "", { ADVISORY: "FNR", RATCHET_BASE: "origin/x" }), "key=guards-b-Linux-full-advFNR-origin_x-H",
    "an advisory run keys apart from a strict one, and a ref base stays one key segment");
  // The aggregator: B and D skipped is green only on a draft, and only with A and C green.
  const agg = jobs.guards.steps[0];
  assert.equal(agg.env.DRAFT_PAIR, `\${{ ${DRAFT} && '1' || '' }}`);
  const sh = (env) => cp.spawnSync("bash", ["-c", agg.run], { env: { ...cleanEnv(), ...env } }).status;
  const all = (r) => ({ A: r, B: r, C: r, D: r });
  assert.equal(sh({ ...all("success"), DRAFT_PAIR: "" }), 0, "ready: all four green");
  assert.notEqual(sh({ ...all("success"), B: "skipped", DRAFT_PAIR: "" }), 0, "ready: a skipped half is red");
  assert.equal(sh({ A: "success", B: "skipped", C: "success", D: "skipped", DRAFT_PAIR: "1" }), 0, "draft: pairs green, B and D skipped");
  assert.notEqual(sh({ A: "failure", B: "skipped", C: "success", D: "skipped", DRAFT_PAIR: "1" }), 0, "draft: a red pair is red");
  assert.notEqual(sh({ A: "success", B: "skipped", C: "skipped", D: "skipped", DRAFT_PAIR: "1" }), 0, "draft: a skipped pair is red");
  assert.notEqual(sh({ ...all("success"), DRAFT_PAIR: "1" }), 0, "draft: a B that ran when it should have skipped is a wiring bug");
});

// #12399 T2: the verdict cache replays a green across events. Non-PR runs make three guards advisory and the
// ratchet ceilings are judged against a base, so each guards key carries the advisory token and the base, built
// from exactly the conditions the guard steps use: a green advisory push on tree T must not pass a strict PR on T.
test("every guards verdict key carries the advisory mode and the ratchet base", () => {
  const jobs = parseYAML(ciWorkflow).jobs;
  const ratchetEnv = jobs["guards-b"].steps.find((st) => st.name === "Ratchet ceilings vs the base").env;
  const shardEnv = jobs["guards-b"].steps.find((st) => /--shard=/.test(st.run || "")).env;
  // The three advisory conditions, lifted from the steps that act on them.
  const cond = (v) => String(v).replace(/^\$\{\{\s*/, "").replace(/\s*&& '(1|--advisory)' \|\| ''\s*\}\}$/, "");
  const [F, N, R] = [shardEnv.APEX_DOCS_FIGURES_ADVISORY, shardEnv.APEX_NOTES_AGE_ADVISORY, ratchetEnv.RATCHET_MODE].map(cond);
  const advisory = `\${{ format('{0}{1}{2}', ${F} && 'F' || '', ${N} && 'N' || '', ${R} && 'R' || '') }}`;
  for (const id of ["guards-a", "guards-b", "guards-c", "guards-d"]) {
    const h = jobs[id].steps.find((st) => st.id === "h");
    assert.equal(h.env.ADVISORY, advisory, `${id}: ADVISORY is built from the guard steps' own advisory conditions`);
    assert.equal(h.env.RATCHET_BASE, ratchetEnv.RATCHET_BASE, `${id}: the key's base is the ratchet step's base`);
    // Run the key line: the mode token and the base each move the key.
    const run = (env) => {
      const out = path.join(mkTmpDir("guards-key-"), "out");
      const line = h.run.replace("${{ runner.os }}", "Linux").replace("$(node tools/ci/inputs-hash.mjs guards)", "H");
      cp.execFileSync("bash", ["-c", line], { env: { ...cleanEnv(), GITHUB_OUTPUT: out, GUARDS_MODE: "full", DRAFT_PAIR: "", ...env } });
      return fs.readFileSync(out, "utf8").trim();
    };
    const strict = run({ ADVISORY: "", RATCHET_BASE: "B" });
    assert.notEqual(run({ ADVISORY: "R", RATCHET_BASE: "B" }), strict, `${id}: an advisory verdict never replays as strict`);
    assert.notEqual(run({ ADVISORY: "", RATCHET_BASE: "C" }), strict, `${id}: another ratchet base is another key`);
  }
});

test("test:xr is path-gated (a filter step of select → xr) and feeds ci-verdict", () => {
  const filter = parseYAML(ciWorkflow).jobs.select.steps.find((st) => st.id === "xrfilter");
  assert.ok(filter, "the WebXR filter step is gone from select");
  assert.match(filter.run, /js\/xr\//);
  assert.match(filter.run, /vr-emulated/);
  assert.match(selectJob, /^      xr: \$\{\{ steps\.xrfilter\.outputs\.xr \}\}$/m);
  assert.match(String(filter.if), /pull_request' && !github\.event\.pull_request\.draft/,
    "the xr filter must skip draft PRs (heavy Chromium suite; fast tier)");
  const xr = (ciWorkflow.split("\n  xr:\n")[1] || "").split(/^  [a-z][\w-]*:$/m)[0];
  assert.ok(xr, "xr job missing");
  assert.match(xr, /^    needs: select$/m);
  assert.match(xr, /if: \$\{\{ .*!inputs\.concurrency_key && needs\.select\.outputs\.xr == 'true'.*\}\}/,
    "the deploy-gate opt-out sits on the job now that the filter is a step");
  assert.match(xr, /npm run test:xr/);
  const body = (ciWorkflow.split("\n  ci-verdict:\n")[1] || "").split(/^  [a-z][\w-]*:$/m)[0];
  assert.match(body, /- xr\b/);
});

test("XR filter executes renderer, lazy-roster and emulated-spec changes while skipping unrelated paths", () => {
  const step = parseYAML(ciWorkflow).jobs.select.steps.find((st) => st.id === "xrfilter");
  const root = new URL("../../artifacts/", import.meta.url);
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root.pathname, "xr-filter-"));
  try {
    const git = gitIn(dir);
    const write = (file, body) => {
      const dest = path.join(dir, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, body);
    };
    git("init", "-q", "-b", "fixture");
    git("config", "user.name", "XR fixture");
    git("config", "user.email", "xr@example.test");
    write("tools/ci/ci-pr-base.sh", fs.readFileSync(new URL("../../tools/ci/ci-pr-base.sh", import.meta.url), "utf8"));
    git("add", "."); git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    const xrSpecs = JSON.parse(fs.readFileSync(new URL("../groups.json", import.meta.url), "utf8")).groups["test:xr"].files;
    const cases = [
      ["js/render/renderer-boot.js", true],
      ["js/render/glx/glx.js", true],
      ["js/render/three/tlx.js", true],
      ["tools/manifest.cjs", true],
      ["tools/gen/gen-roster.mjs", true],
      ["tools/gen/ensure-built.mjs", true],
      ...xrSpecs.map((file) => [file, true]),
      ["js/xr/xr-session.js", true],
      ["tests/helpers/iwer-install.mjs", true],
      ["tests/vendor/iwer-2.5.0.min.js", true],
      ["playwright.config.js", true],
      [".github/workflows/ci.yml", true],
      ["docs/TESTING.md", false],
      ["tools/gen/gen-shell.mjs", false],
      ["js/render/three/tlx-post.js", false],
      ["js/race/race-control.js", false],
    ];
    write("step.sh", step.run);
    for (const [file, expected] of cases) {
      git("checkout", "-q", "--detach", base);
      write(file, "// changed XR boundary fixture\n");
      git("add", file); git("commit", "-qm", file);
      const sha = git("rev-parse", "HEAD");
      // A real two-parent test merge exercises ci-pr-base.sh, rather than
      // replacing git diff or testing a second copy of the filter's regex.
      const merge = git("commit-tree", `${sha}^{tree}`, "-p", base, "-p", sha, "-m", "test merge");
      git("checkout", "-q", "--detach", merge);
      const output = path.join(dir, "output");
      fs.rmSync(output, { force: true });
      const result = cp.spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "step.sh"], {
        cwd: dir, encoding: "utf8",
        env: { ...cleanEnv(), EVENT: "pull_request", BEFORE: "stale-unreachable-base", GITHUB_SHA: merge, GITHUB_OUTPUT: output },
      });
      assert.equal(result.status, 0, `${file}: ${result.stderr}\n${result.stdout}`);
      assert.equal(fs.readFileSync(output, "utf8").trim(), `xr=${expected}`, `${file}: ${result.stdout}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fixed filters use both rename endpoints and match literal Git paths", () => {
  const { jobs } = parseYAML(ciWorkflow);
  const steps = Object.fromEntries(jobs.select.steps.map(({ id, run }) => [id, run]));
  const parts = jobs["sweeps-parts"].steps.find(({ id }) => id === "filter").run;
  const dir = mkTmpDir("fixed-filter-paths-");
  try {
    const repo = path.join(dir, "repo");
    fs.mkdirSync(repo);
    const git = initRepo(repo);
    git("config", "diff.renames", "true");
    git("config", "core.quotePath", "true");
    const write = (file) => {
      const dest = path.join(repo, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, `${file}\n`);
    };
    const cases = [
      { script: parts, output: "parts", file: "js/car/car-wheels.js", move: true },
      { script: steps.geometry, output: "geometry", file: "js/track/tracks.js", move: true },
      { script: steps.geometry, output: "geometry", file: "js/track/écurie.js" },
      { script: steps.geometry, output: "targeted", file: "js/lighting/lighting.js", move: true, expected: "tests/unit/lamp-fixture-anchor.test.mjs" },
      { script: steps.renderer, output: "renderer", file: "js/render/gfx.js", move: true },
      { script: steps.xrfilter, output: "xr", file: "js/xr/xr-session.js", move: true },
    ];
    const gfx = JSON.parse(fs.readFileSync(new URL("../groups.json", import.meta.url), "utf8")).groups["test:gfx"].files[0];
    for (const { file, move } of cases) if (move) write(file);
    write(gfx);
    write("js/circuits/monza.js");
    const base = commitAll(repo, "base");
    const run = (script, event = "push", called = "false") => {
      const output = path.join(dir, "outputs");
      fs.writeFileSync(output, "");
      const result = cp.spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
        cwd: ROOT, encoding: "utf8",
        env: cleanEnv({ GIT_DIR: path.join(repo, ".git"), GIT_WORK_TREE: repo, EVENT: event,
          CALLED: called, BEFORE: base, GITHUB_SHA: git("rev-parse", "HEAD"), GITHUB_OUTPUT: output, RUNNER_TEMP: dir }),
      });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      return Object.fromEntries(fs.readFileSync(output, "utf8").trim().split("\n").map((line) => line.split("=")));
    };
    for (const { script, output, file, move, expected = "true" } of cases) {
      git("checkout", "-q", "--detach", base);
      if (move) git("mv", file, "moved.js");
      else write(file);
      commitAll(repo, "change");
      if (move) assert.deepEqual(git("diff", "--name-status", base, "HEAD").split("\t"), ["R100", file, "moved.js"]);
      const result = run(script);
      assert.equal(result[output], expected, file);
      if (output === "targeted") assert.equal(result.geometry, "false");
    }
    git("checkout", "-q", "--detach", base);
    git("rm", gfx);
    commitAll(repo, "delete a fixed gfx spec");
    assert.deepEqual(run(steps.renderer), { renderer: "true" });

    git("checkout", "-q", "--detach", base);
    git("mv", "js/circuits/monza.js", "js/circuits/spa.js");
    commitAll(repo, "move between circuit paths");
    assert.deepEqual(run(steps.geometry, "schedule", "true"), { geometry: "true", circuits: "monza,spa" });

    git("checkout", "-q", "--detach", base);
    write("notes/unrelated\njs/xr/example.js");
    write("notes/unrelated\njs/lighting/lighting.js");
    commitAll(repo, "docs paths with embedded newlines");
    assert.deepEqual(run(steps.xrfilter), { xr: "false" });
    assert.deepEqual(run(steps.renderer), { renderer: "false" });
    assert.deepEqual(run(steps.geometry), { geometry: "false", targeted: "" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the nightly's over-budget pool: schedule-only 12 jobs, PR plans keep the default, and a full pool drops nothing", async () => {
  // 2026-11-20: three red nightlies; 44739348355 redded only because the 9-job pool was full and the plan DROPPED
  // two routed specs (docs/notes/CI-CRON-DELAY-2026-11-20.md, select-specs NIGHTLY_OVER_BUDGET_SHARDS).
  const sel = await import("../../tools/ci/select-specs.mjs");
  const { declaredTests } = await import("../../tools/ci/select-budget.mjs");
  assert.equal(sel.MAX_OVER_BUDGET_SHARDS, 9, "PR, train and dispatch plans keep today's cap");
  assert.ok(sel.NIGHTLY_OVER_BUDGET_SHARDS > sel.MAX_OVER_BUDGET_SHARDS);
  // ci.yml passes the nightly cap on `schedule` alone (a group dispatch carries concurrency_key and keeps 9) …
  const env = ciWorkflow.match(/^ {10}OVER_BUDGET_SHARDS: (.+)$/m);
  assert.ok(env, "the select step sets OVER_BUDGET_SHARDS");
  assert.equal(env[1], `\${{ github.event_name == 'schedule' && !inputs.concurrency_key && '${sel.NIGHTLY_OVER_BUDGET_SHARDS}' || '' }}`);
  // … and the step script hands it to the selector only when set (its own flag line, expanded by bash).
  const line = selectStep.split("\n").find((l) => l.includes("OVER_BUDGET_SHARDS:+"));
  const expand = (v) => cp.spawnSync("bash", ["-c", `set -- ${line.replace(/--json.*$/, "")}; echo "$*"`],
    { encoding: "utf8", env: { ...cleanEnv(), OVER_BUDGET_SHARDS: v } }).stdout.trim();
  assert.equal(expand("12"), "--over-budget-shards 12");
  assert.equal(expand(""), "", "unset on every other event: the selector keeps its default");
  // A pool of 12 declared-slow routed specs at 330 s each (3960 s, 11 jobs' worth): the default cap drops one,
  // the nightly's cap runs every one.
  const all = fs.readdirSync("tests/specs").filter((f) => f.endsWith(".spec.js")).map((f) => "tests/specs/" + f);
  const slow = all.filter((f) => sel.maxDeclaredTimeout(f) > sel.SELECTED_GATE.perTestTimeoutSec * 1000
    && !sel.FIXED_GATE_SPECS.has(f) && !sel.MANUAL_OPT_IN_SPECS.has(f)).slice(0, 16);
  assert.equal(slow.length, 16, "the tree still has 16 declared-slow specs for the fixture");
  const db = { specs: Object.fromEntries(slow.map((f) => [f,
    { s: [1, 2, 3].map((i) => [`2026-11-0${i}T00:00:00Z`, "llvmpipe", 330, declaredTests(f)]) }])) };
  const plan = (overBudgetShards) => sel.fit(slow, 1, { db, overBudgetShards, overflowShards: 0, spillShards: 0, includeTwinned: true });
  assert.ok(plan(sel.MAX_OVER_BUDGET_SHARDS).overBudgetSpecs.length > 0, "fixture: the default pool is full");
  const nightly = plan(sel.NIGHTLY_OVER_BUDGET_SHARDS);
  assert.deepEqual(nightly.overBudgetSpecs, [], "the nightly's pool drops no routed spec");
  assert.ok(nightly.overBudgetRun.reduce((n, s) => n + s.sec, 0) <= sel.NIGHTLY_OVER_BUDGET_SHARDS * sel.TARGET_SHARD_SEC);
  // The real nightly shape (a whole-suite route on the committed timings) drops nothing at the nightly cap.
  const real = sel.select(undefined, 60, { files: ["tests/helpers/fixtures.js"], overflowShards: 12, staleFirst: true,
    overBudgetShards: sel.NIGHTLY_OVER_BUDGET_SHARDS });
  assert.deepEqual(real.overBudgetSpecs, [], "a whole-suite nightly plan drops no routed spec");
});

// #8013 m2 (#7837 F8): a draft runs the vm shards its diff selects, nothing else of node-suites.
const plan = (rows) => ["any_node=true", "driving=false", "reason=matched", `slices=${JSON.stringify(rows)}`].join("\n");
const rows = (lines) => JSON.parse(lines.find((l) => l.startsWith("slices=")).slice(7));
const anyNode = (lines) => lines.find((l) => l.startsWith("any_node=")).slice(9);

test("a draft whose diff selects vm-a1/vm-b1 runs them, and only the vm rows", () => {
  const out = draftFilter(plan([{ slice: "vm-a1", needed: "true" }, { slice: "vm-b1", needed: "true" }, { slice: "page-a", needed: "true" }, { slice: "slow", needed: "true" }]), true);
  assert.deepEqual(rows(out).map((r) => r.slice), ["vm-a1", "vm-b1"]);
  assert.equal(anyNode(out), "true");
  assert.ok(out.includes("driving=false") && out.includes("reason=matched"), "other keys pass through");
});

test("a draft with no vm row skips the job (any_node=false); an unneeded vm row never runs", () => {
  const out = draftFilter(plan([{ slice: "page-a", needed: "true" }, { slice: "vm-a2", needed: "false" }]), true);
  assert.deepEqual(rows(out), []);
  assert.equal(anyNode(out), "false");
});

test("a ready PR, push or schedule plan passes through unchanged", () => {
  const text = plan([{ slice: "page-a", needed: "true" }, { slice: "slow", needed: "false" }]);
  assert.deepEqual(draftFilter(text, false), text.split("\n"));
  assert.deepEqual(DRAFT_SLICES, ["vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3"]);
});

test("node-suites reuses a slice only when the green draft run's own row planned, ran and passed (CI review 2026-12-03 row 10)", () => {
  const step = parseYAML(ciWorkflow).jobs["node-suites"].steps.find((st) => st.id === "reuse");
  assert.equal(step.if, "matrix.needed != 'false'");
  const tmp = fs.mkdtempSync(path.join(process.cwd(), "artifacts", "node-reuse-"));
  const row = (slice, conclusion, plan = "success", suites = "success") => ({ name: `Pure-node unit suites (${slice})`, conclusion,
    steps: [{ name: "Plan the slices for this diff", conclusion: plan }, { name: "Pure-node unit suites", conclusion: suites }] });
  try {
    fs.mkdirSync(path.join(tmp, "tools/ci"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "bin"));
    fs.writeFileSync(path.join(tmp, "step.sh"), step.run);
    fs.writeFileSync(path.join(tmp, "tools/ci/reuse-draft-fast.sh"), 'printf "%s\\n" "$FAST"\n');
    fs.writeFileSync(path.join(tmp, "bin/gh"), "#!/bin/sh\ncat \"$JOBS\"\n", { mode: 0o755 });
    fs.writeFileSync(path.join(tmp, "jobs.json"), JSON.stringify({ jobs: [row("vm-b1", "success"), row("vm-a1", "success", "skipped"),
      row("vm-a2", "success", "success", "skipped"), row("vm-b2", "failure")] }));
    const ask = (slice, fast = "reuse=true\nrun=77\nguards_mode=full") => {
      const out = path.join(tmp, `out-${slice}`);
      fs.writeFileSync(out, "");
      cp.execFileSync("bash", ["step.sh"], { cwd: tmp, encoding: "utf8", env: { ...cleanEnv(), PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`,
        GITHUB_OUTPUT: out, GITHUB_REPOSITORY: "o/r", SLICE: slice, FAST: fast, JOBS: path.join(tmp, "jobs.json") } });
      return fs.readFileSync(out, "utf8").trim();
    };
    assert.equal(ask("vm-b1"), "reuse=true\nrun=77", "the draft's own row planned, ran and passed");
    assert.equal(ask("vm-a1"), "reuse=false", "a row that planned nothing is not a pass");
    assert.equal(ask("vm-a2"), "reuse=false", "a row whose suites step skipped is not a pass");
    assert.equal(ask("vm-b2"), "reuse=false", "a red row is never reused");
    assert.equal(ask("slow"), "reuse=false", "a row the draft never ran (page-a/page-b/slow) runs");
    assert.equal(ask("vm-b1", "reuse=false"), "reuse=false", "reuse-draft-fast.sh's run-level no (base moved, attempt 2) wins");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
