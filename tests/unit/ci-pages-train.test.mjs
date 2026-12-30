// ci-pages-train — concurrency, the Pages release train (publishable/reuse/token/staging), apt use and the ship-filter deployment pick.
// Split from ci-coverage.test.mjs (T2-16); shared workflow slices live in tests/helpers/ci-workflow.mjs.

import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import path from "node:path";
import { parse as parseYAML } from "yaml";
import { report } from "../../tools/ci/ci-coverage.mjs";
import { decide as rearmDecide, decideRedTip, PROSE_GLOBS, isProse } from "../../tools/ci/pages-rearm.mjs";
import { verifiedBase } from "../../tools/ci/pages-verified-base.mjs";
import { select } from "../../tools/ci/select-specs.mjs";
import { changedPaths, firstParentChanges, PAGES_HISTORY_LIMIT } from "../../tools/lib/changed-files.mjs";
import { ciWorkflow, pagesWorkflow, selectedJob, shipFilter } from "../helpers/ci-workflow.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { gitIn, initRepo } from "../helpers/git-fixture-env.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

test("no workflow demotes the change-aware gate to advisory", () => {
  assert.doesNotMatch(pagesWorkflow, /^\s+advisory:/m);
  assert.doesNotMatch(ciWorkflow, /^\s+advisory:/m);
});

test("the Pages selector keeps reverted CSS and individually oversized specs from separate merges", (t) => {
  const cwd = mkTmpDir("pages-history-");
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = gitIn(cwd);
  const css = "css/hud.css";
  const spec = "tests/specs/perf-race-entry.spec.js";
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), value);
  };
  const commit = (message) => { git("add", "-A"); git("commit", "-qm", message); return git("rev-parse", "HEAD"); };
  git("init", "-qb", "deploy");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write(css, "original CSS"); write(spec, "original spec");
  const base = commit("verified publication");
  git("checkout", "-qb", "layout");
  write("css/menus.css", "private intermediate change");
  commit("edit menus before review");
  fs.rmSync(path.join(cwd, "css/menus.css"));
  write(css, "changed layout");
  const side = commit("CSS-only PR");
  git("checkout", "-q", "deploy");
  git("merge", "-q", "--no-ff", "-m", "land layout", "layout");
  git("checkout", "-qb", "follow-up");
  write(css, "original CSS"); write(spec, "changed oversized spec");
  commit("revert CSS and edit spec");
  git("checkout", "-q", "deploy");
  git("merge", "-q", "--no-ff", "-m", "land follow-up", "follow-up");
  const tip = git("rev-parse", "HEAD");
  const net = changedPaths([base, tip], { cwd });
  assert.deepEqual(net, [spec], "the net diff has lost the stylesheet");
  const history = firstParentChanges(base, tip, { cwd });
  assert.deepEqual(history.map((change) => change.files), [[css], [css, spec]]);
  const specs = (plan) => new Set(plan.shards.flatMap((shard) => shard.specs.split(" ")));
  assert.equal(specs(select(base, undefined, { files: net })).has("tests/specs/hud-layout.spec.js"), false);
  const plan = select(base, undefined, { history });
  const selected = specs(plan);
  assert.ok(selected.has("tests/specs/hud-layout.spec.js"));
  assert.ok(selected.has("tests/specs/ui-scale.spec.js"));
  assert.ok(selected.has(spec));
  assert.ok(plan.oversize.some((row) => row.file === spec), "the edited over-budget spec keeps its own leg");
  assert.throws(() => firstParentChanges(side, tip, { cwd }), /outside the first-parent window/);
  for (let i = 0; i < PAGES_HISTORY_LIMIT - 1; i++) git("commit", "-q", "--allow-empty", "-m", `later ${i}`);
  assert.throws(() => firstParentChanges(base, git("rev-parse", "HEAD"), { cwd }), /outside the first-parent window/);
});

test("Pages verifies the published base from completed byte checks, even below a newer unverified live SHA", () => {
  const [tip, live, verified] = ["a", "b", "c"].map((c) => c.repeat(40));
  const chain = [tip, live, verified];
  const branch = "example/deploy";
  const runs = [tip, live, live, verified].map((head_sha, i) => ({
    head_sha, head_branch: branch, id: i + 10, run_attempt: 2, conclusion: "success", status: "completed",
  }));
  const bytes = (conclusion) => ({ name: "Live shell matches the published commit and build", conclusion: "success",
    steps: [{ name: "Verify published runtime bytes and lazy assets", conclusion }] });
  const runList = "actions/workflows/pages.yml/runs?branch=example%2Fdeploy&status=success&per_page=10";
  const jobs = (id) => `actions/runs/${id}/attempts/2/jobs?per_page=20&page=1`;
  const responses = new Map([
    [runList, { workflow_runs: runs }],
    [jobs(11), { jobs: [] }], // successful no-op
    [jobs(12), { jobs: [bytes("skipped")] }], // superseded poll
    [jobs(13), { jobs: [bytes("success")] }],
  ]);
  const reads = [];
  const request = (endpoint) => {
    reads.push(endpoint);
    return { json: responses.get(endpoint) };
  };
  assert.equal(verifiedBase(chain, live, branch, request), verified);
  assert.deepEqual(reads, [runList, jobs(11), jobs(12), jobs(13)],
    "inspect exact attempts at or before the live SHA");
  assert.equal(verifiedBase(chain.slice(0, 2), live, branch, request), "", "missing earlier history selects everything");
  assert.equal(verifiedBase(chain, live, branch, () => ({ error: "unavailable" }), { sleep: () => {} }), "");
  assert.equal(verifiedBase(chain, "d".repeat(40), branch, () => assert.fail("first-parent check must happen before the API read")), "");
});

// #15330: Pages 52559597223 started 28 s after its predecessor finished, found no base and re-gated the whole tip.
test("verifiedBase finds a just-finished live run the success list misses, retries within a bound, and says why it stopped", () => {
  const [tip, live, older] = ["a", "b", "c"].map((c) => c.repeat(40));
  const branch = "deploy";
  const run = (id, head_sha, extra = {}) => ({ id, head_sha, head_branch: branch, run_attempt: 2, status: "completed", conclusion: "success", ...extra });
  const jobs = (conclusion) => ({ json: { jobs: [{ name: "Live shell matches the published commit and build", conclusion: "success",
    steps: [{ name: "Verify published runtime bytes and lazy assets", conclusion }] }] } });
  const runs = (...rows) => ({ json: { workflow_runs: rows } });
  const down = { error: "timed out" };
  // Each route answers its queue in order; the last answer repeats.
  const look = ({ list, direct = [runs()], job = [jobs("success")] }) => {
    const reads = [], lines = [], slept = [];
    const next = (q) => (q.length > 1 ? q.shift() : q[0]);
    const base = verifiedBase([tip, live, older], live, branch, (endpoint) => {
      reads.push(endpoint);
      if (endpoint.includes("status=success")) return next(list);
      if (endpoint.includes(`head_sha=${live}`)) return next(direct);
      return next(job);
    }, { log: (l) => lines.push(l), sleep: (ms) => slept.push(ms) });
    return { base, reads, log: lines.join("\n"), slept };
  };
  const stale = look({ list: [runs(run(1, older))], direct: [runs(run(2, live))] });
  assert.equal(stale.base, live, "the live commit's own run is newer proof than the older one the list has");
  assert.ok(stale.reads[1].includes(`head_sha=${live}`) && !stale.reads[1].includes("status="), "looked up by sha, any status");
  assert.deepEqual(stale.slept, [], "a finished run needs no wait");

  const flaky = look({ list: [down, runs(run(2, live))] });
  assert.equal(flaky.base, live, "a failed first read is read again");
  assert.match(flaky.log, /read failed \(successful runs list\): timed out; retrying/);
  assert.equal(look({ list: [runs(run(2, live))], job: [down, jobs("success")] }).base, live, "so is a jobs read");

  const dead = look({ list: [down], direct: [down] });
  assert.equal(dead.base, "");
  assert.match(dead.log, /read failed \(live commit's runs\)/);
  assert.equal(dead.slept.length, 3, "one shared budget, not one per read");
  assert.ok(dead.slept.reduce((a, b) => a + b, 0) <= 20_000 && dead.reads.length === 5, "the retry is bounded");

  const busy = run(2, live, { status: "in_progress", conclusion: null });
  const waiting = look({ list: [runs()], direct: [runs(busy)] });
  assert.equal(waiting.base, "", "a run in progress is never proof");
  assert.equal(waiting.reads.some((r) => r.includes("/jobs")), false, "its jobs are not even read");
  assert.match(waiting.log, /list is empty[\s\S]*still in progress/);
  assert.equal(look({ list: [runs()], direct: [runs(busy), runs(run(2, live))] }).base, live, "accepted once it has finished");
  assert.equal(look({ list: [runs(run(1, older))], direct: [runs(busy)] }).base, older, "an older verified publication still serves");

  const noBytes = look({ list: [runs()], direct: [runs(run(2, live))], job: [jobs("skipped")] });
  assert.equal(noBytes.base, "", "a successful run without the byte step is refused");
  assert.match(noBytes.log, /has no passed byte step/);
  // The live job is the last of ~83, so the small pages are walked to the end.
  const filler = { json: { jobs: Array.from({ length: 20 }, (_, i) => ({ name: `job ${i}`, conclusion: "success" })) } };
  const paged = look({ list: [runs(run(2, live))], job: [filler, filler, jobs("success")] });
  assert.equal(paged.base, live);
  const pages = paged.reads.filter((r) => r.includes("/jobs")).map((r) => new URLSearchParams(r.split("?")[1]));
  assert.deepEqual(pages.map((q) => q.get("page")), ["1", "2", "3"]);
  assert.ok(pages.every((q) => Number(q.get("per_page")) <= 30), "a 100-job page of a full train is a 502 at GitHub's 10 s limit");
  const failed = look({ list: [runs()], direct: [runs(run(2, live, { conclusion: "failure" }))] });
  assert.equal(failed.base, "");
  assert.deepEqual(failed.slept, [], "a finished red run is final: no wait");
  assert.match(look({ list: [runs()] }).log, /the live commit's run is missing/);
});

test("one CI run per branch head: push and pull_request share a group, manual runs keep their own", () => {
  // A push to a branch with an open PR used to start TWO full runs (push on
  // refs/heads/<b>, pull_request on refs/pull/N/merge) that never cancelled
  // each other — 58.5 + 47.4 job-minutes for one commit, measured 2026-09-10.
  // Keying on the branch NAME for both events collapses the pair; the PR run
  // (seconds later, on the merge commit) cancels the push run.
  //
  // BOTH manual events keep their own group. `schedule` used to fall through
  // to github.ref, which put the nightly in the same group as every push to
  // the deploy branch — and GitHub keeps only ONE pending run per group, so
  // the next push silently discarded the queued nightly (run 2758).
  // A push to the DEPLOY branch is the fast tier and joins ONE shared
  // `ship-fast` group with NO cancel (2026-10-03): the running fast tier
  // always finishes (shared `ship-push` + cancel used to kill it mid-way),
  // and GitHub keeps only the newest waiting push, so a merge burst costs one
  // fast tier at a time — keying on github.sha ran one per merge and clogged
  // the queue (docs/notes/CI-MERGE-BURST-2026-10-03.md). Dispatch and schedule still get a
  // unique run_id group (the nightly must not share the tip's group —
  // run 2758). The train is not in this group: pages.yml passes a unique
  // concurrency_key. PR branches keep newest-wins cancel on pull_request.
  assert.ok(ciWorkflow.includes(`group: ci-\${{ inputs.concurrency_key || ((github.event_name == 'workflow_dispatch' || github.event_name == 'schedule') && github.run_id) || (github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number)) || format('ref-{0}', github.ref_name) }}`),
    "PR runs of one branch share a group; dispatched/scheduled runs keep run_id (no ship-fast since 2026-10-16, no label/edit noise groups since 2026-11-03)");
  assert.match(ciWorkflow, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/,
    "newest wins on PR only; ship pushes must not cancel each other");
  assert.doesNotMatch(ciWorkflow, /'ship-fast'/, "the deploy-branch fast tier and its group are gone (2026-10-16)");
  assert.doesNotMatch(ciWorkflow, /'ship-push'/,
    "shared ship-push group is retired — it cancelled earlier merges mid-run");
  // The deploy gate is unaffected: its caller supplies a unique key. The train
  // rule lives on pages.yml's own ci job: one gate at a time, never cancelled
  // (a tick waits, a later tick replaces the waiting one), so lag is bounded
  // and no gate is ever killed a spec from green.
  assert.match(pagesWorkflow, /concurrency_key: pages-\$\{\{ github\.run_id \}\}/);
  // The dedupe SAVES ~47 job-minutes and COSTS one `cancelled` row per push,
  // which is the exact shape AGENTS.md rule 8 teaches a session to read as a
  // starved-runner timeout. It cost a real triage on 2026-09-22 (run 4657
  // cancelled by 4658 on one SHA), so both triage surfaces must name the
  // signature — same head_sha, cancelled seconds in, sibling still running.
  const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
  const agents = fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8");
  assert.match(agents, /`ready_for_review` run share a group[\s\S]{0,200}head_sha/,
    "AGENTS.md rule 8 must except the designed draft/ready dedupe, or the next session triages it as a timeout");
  const triage = fs.readFileSync(path.join(repo, ".claude/agents/ci-red-triage.md"), "utf8");
  assert.match(triage, /draft\/ready dedupe/, "ci-red-triage must tell the dedupe from a superseded push");
  const pagesCi = pagesWorkflow.split("\n  ci:")[1].split("\n  publishable:")[0];
  assert.match(pagesCi, /group: pages-gate-\$\{\{ github\.ref \}\}/);
  assert.match(pagesCi, /cancel-in-progress: false/,
    "the train never cancels a running gate; the next tick queues behind it");
});

test("a Pages run publishes EXACTLY the commit it tested, and never moves the site backwards", () => {
  // THE CONTRACT (2026-09-10). The previous design gated GITHUB_SHA and then
  // published the branch TIP from any green ancestor run, which let a commit
  // ship while its own gate was unfinished or failing (justified by "every push
  // goes through deploy.mjs" — PRs merged through GitHub do not). Now: test one
  // commit, stage it, publish that artifact. Starvation is handled by
  // newest-wins cancellation on the gate (asserted in the concurrency test),
  // and the hazard the old tip check guarded — moving the site backwards — by
  // an ancestry check against the LIVE shell's apex-sha, before the environment
  // and again under the Pages lock.
  const preflight = pagesWorkflow.split("\n  publishable:")[1].split("\n  stage:")[0];
  const stageJob = pagesWorkflow.split("\n  stage:")[1].split("\n  deploy:")[0];
  const deploy = pagesWorkflow.split("\n  deploy:")[1].split("\n  verify-live:")[0];
  assert.doesNotMatch(preflight, /^\s+environment:/m,
    "the cheap publishability check must not create a github-pages deployment record");
  assert.match(preflight, /deploy: \$\{\{ steps\.pub\.outputs\.publish \}\}/);
  assert.match(preflight, /fetch-depth: 0/,
    "merge-base needs history — a shallow checkout makes every ancestor test a false negative");
  assert.match(preflight, /tools\/ci\/pages-publishable\.sh "\$GITHUB_SHA"/,
    "the pre-environment check asks the one question that matters: may THIS commit still be published?");

  assert.match(deploy, /needs: \[publishable, stage\]/);
  assert.match(stageJob, /needs: publishable/);
  // `!cancelled()` plus an explicit result check: a job's implicit success()
  // looks at every job upstream TRANSITIVELY, so with the gate skipped (nothing
  // new / reused pass) deploy was skipped even though publishable said yes
  // (run 2237). The result check keeps a failed or skipped publishable fatal.
  assert.match(deploy, /if: \$\{\{ !cancelled\(\) && needs\.publishable\.result == 'success' && needs\.publishable\.outputs\.deploy == 'true' && needs\.stage\.result == 'success' \}\}/,
    "a run that cannot publish must skip the environment job entirely; a reused gate must not");
  assert.match(stageJob, /if: \$\{\{ !cancelled\(\) && needs\.publishable\.result == 'success' && needs\.publishable\.outputs\.deploy == 'true' \}\}/);
  const verifyLive = pagesWorkflow.split("\n  verify-live:")[1];
  assert.match(verifyLive, /if: \$\{\{ !cancelled\(\) && \(needs\.deploy\.result == 'success' \|\| \(needs\.verdict\.result == 'success' && needs\.verdict\.outputs\.reverify == 'true'\)\) \}\}/,
    "verify-live runs when deploy succeeded, whatever was skipped upstream, or verify-only on a same-SHA recovery");
  assert.match(deploy, /environment:\s*\n\s+name: github-pages/);
  assert.match(deploy, /tools\/ci\/pages-publishable\.sh "\$GITHUB_SHA"[\s\S]*?REFUSING DEPLOY:[\s\S]*?exit 1/,
    "the in-lock recheck must fail the run, never become a successful no-op deployment");
  // No branch-tip substitution anywhere in the deploy job.
  assert.doesNotMatch(deploy, /git checkout --detach/);
  assert.doesNotMatch(deploy, /TIP=\$\(git rev-parse/);
  assert.doesNotMatch(deploy, /refs\/remotes\/origin/);

  // Staging and stamping run in the unprivileged stage job (2026-11-10); the
  // privileged deploy job confirms publishable under the lock, then publishes,
  // and runs no npm ci and no staging script. Anchor on STEP DECLARATIONS.
  const recheck = deploy.indexOf("- name: Confirm this commit may still be published (under the Pages lock)");
  // Pinned to a commit sha since 2026-09-22 (`@<sha> # v4.x.y`), so match the
  // action name, not the moving tag.
  const publish = deploy.search(/uses: actions\/deploy-pages@/);
  assert.ok(recheck >= 0 && publish > recheck, "the in-lock check must precede publication");
  assert.doesNotMatch(deploy, /setup-apex|npm ci|stage\.mjs/, "the job holding the Pages token runs no npm ci and no staging");
  assert.ok(stageJob.indexOf("- name: Stage site") >= 0 && stageJob.search(/uses: actions\/upload-pages-artifact@/) > stageJob.indexOf("- name: Stage site"),
    "the stage job stages, then uploads the Pages artifact");
  assert.match(deploy, /id: deployment-retry\n\s+if: \$\{\{ steps\.deployment\.outcome == 'failure' \}\}/, "one retry of the publish step");
  assert.match(deploy, /failed=deploy-pages/, "a Pages-side failure is named apart from a gate failure");
  // The REST-visible marker the dispatcher reads (steps[].name / conclusion): its name is a contract.
  const marker = parseYAML(pagesWorkflow).jobs.deploy.steps.find((st) => st.name === "Pages publish failed (platform)");
  assert.equal(marker?.if, "${{ always() && steps.recheck.outcome == 'success' && steps.deployment.outcome == 'failure' && steps.deployment-retry.outcome == 'failure' }}",
    "the platform-failure step runs only when both publish attempts failed after the recheck passed");

  // apex-sha is the provenance record AND the input to the next run's
  // monotonic check, so it must name the commit actually published: GITHUB_SHA.
  assert.match(stageJob, /PUBLISH_SHA="\$GITHUB_SHA"/);
  assert.match(stageJob, /name=\\"apex-sha\\" content=\\"\$PUBLISH_SHA\\"/,
    "apex-sha must name the commit actually published");
  assert.doesNotMatch(deploy, /echo "deploy=false"/,
    "once the environment job starts, unpublishable must fail rather than report success");
});

test("#9710 D1 ci-pages-train: same SHA without byte proof can reverify, without publishing again", (t) => {
  const wf = parseYAML(pagesWorkflow);
  const dir = mkTmpDir("pages-reverify-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (file, body) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), body); };
  // Stubs for the scripts the two steps call; each records its arguments.
  put("tools/ci/pages-live-sha.sh", 'echo "$FAKE_LIVE"\n');
  put("tools/ci/pages-verified-base.mjs", 'import fs from "node:fs"; fs.writeFileSync("base-args", process.argv.slice(2).join(" ")); process.stdout.write(process.env.FAKE_PROOF || "");\n');
  put("tools/desktop/stage.mjs", `import fs from "node:fs"; const a = process.argv.slice(2); fs.writeFileSync("stage-args", a.join(" "));
const at = a.indexOf("--at"); fs.mkdirSync("_site", { recursive: true });
fs.writeFileSync("_site/version.json", JSON.stringify({ build: at >= 0 ? Number(a[at + 1]) : 5555 }));\n`);
  const SHA = "a".repeat(40);
  const runStep = (step, env) => {
    const out = path.join(dir, "out");
    fs.writeFileSync(out, "");
    cp.execFileSync("bash", ["-c", step.run], { cwd: dir, stdio: "pipe", env: { ...cleanEnv(), GITHUB_OUTPUT: out, GITHUB_SHA: SHA,
      GITHUB_REPOSITORY_OWNER: "o", GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: "deploy", ...env } });
    return Object.fromEntries(fs.readFileSync(out, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
  };
  const liveStep = wf.jobs.verdict.steps.find((st) => st.id === "live");
  const verdict = (live, proof) => runStep(liveStep, { FAKE_LIVE: live, FAKE_PROOF: proof });
  assert.deepEqual(verdict(SHA, SHA), { nothing_new: "true", since: SHA, reverify: "false" }, "a byte-verified live sha is a plain no-op");
  assert.equal(fs.readFileSync(path.join(dir, "base-args"), "utf8"), `${SHA} ${SHA} deploy`, "the proof asked for is THIS sha's");
  assert.deepEqual(verdict(SHA, ""), { nothing_new: "true", since: SHA, reverify: "true" }, "no proof (or an unreadable history): re-verify");
  assert.deepEqual(verdict(SHA, "b".repeat(40)), { nothing_new: "true", since: SHA, reverify: "true" }, "an older verified sha is not this one's proof");
  assert.equal(verdict("c".repeat(40), "c".repeat(40)).reverify, undefined, "a new tip publishes; it never takes the recovery path");
  assert.equal(wf.jobs.verdict.outputs.reverify, "${{ steps.live.outputs.reverify }}");

  // The recovery publishes nothing: every publishing job still stops on nothing_new, and verify-live alone opts in.
  assert.equal(wf.jobs.ci.if, "needs.verdict.outputs.nothing_new != 'true' && needs.verdict.outputs.reuse != 'true'");
  assert.equal(wf.jobs.stage.if, "${{ !cancelled() && needs.publishable.result == 'success' && needs.publishable.outputs.deploy == 'true' }}");
  const live = wf.jobs["verify-live"];
  assert.deepEqual(live.needs, ["verdict", "stage", "deploy"]);
  assert.equal(live.if, "${{ !cancelled() && (needs.deploy.result == 'success' || (needs.verdict.result == 'success' && needs.verdict.outputs.reverify == 'true')) }}");

  // Without a deploy output the tree is stamped at stage.mjs's own default build (the stage job's formula at this
  // commit) and checked against the site URL; after a deploy, its build and page URL.
  const tree = live.steps.find((st) => st.id === "tree");
  assert.deepEqual(runStep(tree, { BUILD: "", DEPLOYED_URL: "" }), { build: "5555", page_url: "https://o.github.io/r/" });
  assert.equal(fs.readFileSync(path.join(dir, "stage-args"), "utf8"), `--out _site --stamp --sha ${SHA}`);
  assert.deepEqual(runStep(tree, { BUILD: "77", DEPLOYED_URL: "https://x.test/" }), { build: "77", page_url: "https://x.test/" });
  const steps = Object.fromEntries(live.steps.map((st) => [st.id || st.name, st]));
  assert.deepEqual(steps["poll-live"].env, { PAGE_URL: "${{ steps.tree.outputs.page_url }}", BUILD: "${{ steps.tree.outputs.build }}" });
  const bytes = steps["Verify published runtime bytes and lazy assets"];
  assert.equal(bytes.if, "${{ steps.poll-live.outputs.outcome == 'match' }}", "bytes are checked only on the exact pair");
  assert.deepEqual(bytes.env, { PAGE_URL: "${{ steps.tree.outputs.page_url }}" });
});

// #9633: run the backoff step with a fake gh and sleep. A fast first failure on a spent budget waits for the reset
// (capped at 600 s, under the 30-minute job cap); a slow failure or a healthy budget waits nothing.
test("Pages waits out a spent API budget only after a fast first failure", () => {
  const step = parseYAML(pagesWorkflow).jobs.deploy.steps.find((st) => st.name === "Wait out a spent API budget before the retry");
  assert.equal(step?.if, "${{ steps.deployment.outcome == 'failure' }}");
  const dir = mkTmpDir("pages-backoff-");
  try {
    const now = Math.floor(Date.now() / 1000);
    const run = ({ left, resetIn, elapsedS }) => {
      const slept = path.join(dir, "slept");
      fs.rmSync(slept, { force: true });
      fs.writeFileSync(path.join(dir, "gh"), `#!/bin/sh\necho "${left} ${now + resetIn}"\n`, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "sleep"), `#!/bin/sh\necho "$1" > "${slept}"\n`, { mode: 0o755 });
      cp.execFileSync("bash", ["-eo", "pipefail", "-c", step.run], {
        env: { ...cleanEnv(), PATH: `${dir}:${process.env.PATH}`, PUBLISH_T0: String(now - elapsedS) }, stdio: "pipe" });
      return fs.existsSync(slept) ? Number(fs.readFileSync(slept, "utf8")) : 0;
    };
    const fast = run({ left: 3, resetIn: 120, elapsedS: 20 });
    assert.ok(fast >= 120 && fast <= 130, `a fast 403 on a spent budget waits for the reset (${fast}s)`);
    assert.equal(run({ left: 3, resetIn: 3000, elapsedS: 20 }), 600, "the wait is capped at 10 minutes");
    assert.equal(run({ left: 3, resetIn: 120, elapsedS: 900 }), 0, "a slow Pages failure retries at once");
    assert.equal(run({ left: 900, resetIn: 120, elapsedS: 20 }), 0, "a healthy budget retries at once");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Pages publishes the staged artifact directly after the in-lock recheck", () => {
  const { steps } = parseYAML(pagesWorkflow).jobs.deploy;
  const recheck = steps.findIndex(step => step.id === "recheck");
  assert.ok(recheck >= 0);
  assert.match(steps[recheck + 1].uses, /^actions\/deploy-pages@/);
});

test("a deploy-only rerun publishes the artifact from the successful staging attempt", () => {
  const { stage, deploy } = parseYAML(pagesWorkflow).jobs;
  const name = stage.steps.find(step => step.id === "artifact");
  const upload = stage.steps.find(step => step.uses?.startsWith("actions/upload-pages-artifact@"));
  const dir = mkTmpDir("pages-artifact-");
  try {
    for (const attempt of [1, 4]) {
      const output = path.join(dir, "outputs-" + attempt);
      cp.execFileSync("bash", ["-ec", name.run], {
        env: { ...cleanEnv(), GITHUB_RUN_ATTEMPT: String(attempt), GITHUB_OUTPUT: output },
      });
      assert.equal(fs.readFileSync(output, "utf8").trim(), "name=github-pages-" + attempt);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(upload.with.name, "${{ steps.artifact.outputs.name }}");
  assert.equal(stage.outputs.artifact_name, upload.with.name);
  const publish = deploy.steps.filter(step => step.uses?.startsWith("actions/deploy-pages@"));
  assert.deepEqual(publish.map(step => step.with.artifact_name), [
    "${{ needs.stage.outputs.artifact_name }}", "${{ needs.stage.outputs.artifact_name }}",
  ]);
});

test("pages-publishable.sh: forward-only, and a CDN hiccup cannot wedge deploys", () => {
  // Drive the script against a throwaway repo (A -> B -> C) and a fake `curl`
  // on PATH that serves whatever apex-sha the case names. The verdict is the
  // ONLY thing on stdout, by design: the workflow writes it straight into
  // $GITHUB_OUTPUT.
  const dir = mkTmpDir("pages-pub-");
  const git = initRepo(dir);
  const shas = [];
  for (const n of ["A", "B", "C"]) {
    fs.writeFileSync(path.join(dir, "f.txt"), n);
    git("add", "f.txt"); git("commit", "-q", "-m", n); shas.push(git("rev-parse", "HEAD"));
  }
  const [A, B, C] = shas;
  const bin = path.join(dir, "bin"); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "curl"),
    '#!/usr/bin/env bash\ncase "${FAKE_LIVE_SHA:-}" in\n  fail) exit 22 ;;\n  "") echo "<html></html>" ;;\n  *) echo "<meta name=\\"apex-build\\" content=\\"1\\">\n<meta name=\\"apex-sha\\" content=\\"${FAKE_LIVE_SHA}\\">" ;;\nesac\n');
  fs.chmodSync(path.join(bin, "curl"), 0o755);
  const script = new URL("../../tools/ci/pages-publishable.sh", import.meta.url).pathname;
  const verdict = (sha, live) => cp.execFileSync("bash", [script, sha, "https://example.test/site/"], {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, FAKE_LIVE_SHA: live, PAGES_READ_DELAY: "0" },
  }).trim();
  assert.equal(verdict(C, B), "true", "live is an ancestor: publishing moves the site forward");
  assert.equal(verdict(B, B), "false", "already live");
  assert.equal(verdict(A, B), "false", "a NEWER build is live: publishing would move the site backwards");
  assert.equal(verdict(C, "0123456789abcdef0123456789abcdef01234567"), "false", "an unrelated live sha means diverged history: refuse");
  assert.equal(verdict(C, "fail"), "true", "the live site unreadable: publish (warned), the lock recheck runs again");
  assert.equal(verdict(C, ""), "true", "no apex-sha in the live shell yet: publish");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pages-publishable.sh retries the live-sha read 3 times before an unreadable verdict (#7261)", (t) => {
  // Decision 7249-10 A: under --strict (the call under the Pages lock) an empty
  // read refuses the deploy and pages.yml exits 1, so ONE github.io blip turned
  // the tip red. The stub curl fails FAKE_FAILS times (a transport error, then
  // a 200 with no apex-sha: both are "empty"), then serves FAKE_LIVE_SHA, and
  // counts every call in a file so the test pins the number of reads: 3 is
  // the script's DEFAULT (PAGES_READ_TRIES is never set here); only the 2 s
  // wait is zeroed, to keep the file fast.
  const dir = mkTmpDir("pages-pub-retry-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = initRepo(dir);
  const shas = [];
  for (const n of ["A", "B"]) {
    fs.writeFileSync(path.join(dir, "f.txt"), n);
    git("add", "f.txt"); git("commit", "-q", "-m", n); shas.push(git("rev-parse", "HEAD"));
  }
  const [A, B] = shas;
  const bin = path.join(dir, "bin"); fs.mkdirSync(bin);
  const calls = path.join(dir, "calls");
  fs.writeFileSync(path.join(bin, "curl"), [
    "#!/usr/bin/env bash",
    'n=$(( $(cat "$FAKE_CALLS" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_CALLS"',
    'if [ "$n" -le "$FAKE_FAILS" ]; then',
    '  if [ "$n" = 1 ]; then exit 28; fi',   // a timeout: curl -f prints nothing
    '  echo "<html><head></head></html>"; exit 0',   // a 200 shell with no apex-sha
    "fi",
    'echo "<meta name=\\"apex-sha\\" content=\\"${FAKE_LIVE_SHA}\\">"',
    "",
  ].join("\n"));
  fs.chmodSync(path.join(bin, "curl"), 0o755);
  const script = new URL("../../tools/ci/pages-publishable.sh", import.meta.url).pathname;
  const run = (fails, ...flags) => {
    fs.rmSync(calls, { force: true });
    const r = cp.spawnSync("bash", [script, B, "https://example.test/site/", ...flags], {
      cwd: dir, encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, FAKE_LIVE_SHA: A, FAKE_FAILS: String(fails),
        FAKE_CALLS: calls, PAGES_READ_DELAY: "0" },
    });
    assert.equal(r.status, 0, r.stderr);
    return { verdict: r.stdout.trim(), reads: Number(fs.readFileSync(calls, "utf8")), stderr: r.stderr };
  };
  assert.deepEqual((({ verdict, reads }) => ({ verdict, reads }))(run(0, "--strict")), { verdict: "true", reads: 1 },
    "a good first read is one read");
  const twice = run(2, "--strict");
  assert.deepEqual({ verdict: twice.verdict, reads: twice.reads }, { verdict: "true", reads: 3 },
    "two empty reads, then the live sha: publishable under the lock, on the third read");
  const retryLines = (e) => e.split("\n").filter((l) => l.startsWith("live apex-sha read ")).length;
  assert.equal(retryLines(twice.stderr), 2, "each empty read before the last says so in the job log");
  const never = run(99, "--strict");
  assert.deepEqual({ verdict: never.verdict, reads: never.reads }, { verdict: "false", reads: 3 },
    "three empty reads under the lock: still a refusal, and exactly three reads");
  assert.equal(retryLines(never.stderr), 2, "three reads, two waits between them");
  const open = run(99);
  assert.deepEqual({ verdict: open.verdict, reads: open.reads }, { verdict: "true", reads: 3 },
    "the unlocked first call stays fail-open after the same three reads");
});

test("a Pages run reuses a gate that already passed on the SAME tree, and only then", () => {
  // Rule 3 (2026-09-10). A GitHub merge is a new commit, so every PR merge
  // re-ran the ~15-minute gate on files a PR run had just tested. The verdict
  // job compares TREE hashes and skips the ci call when a tree-identical
  // parent has a completed successful run; publishable then has to accept a
  // skipped gate in exactly that one case and no other.
  const verdict = pagesWorkflow.split("\n  verdict:")[1].split("\n  ci:")[0];
  const ciJob = pagesWorkflow.split("\n  ci:")[1].split("\n  publishable:")[0];
  const preflight = pagesWorkflow.split("\n  publishable:")[1].split("\n  deploy:")[0];
  assert.ok(pagesWorkflow.indexOf("\n  verdict:") < pagesWorkflow.indexOf("\n  ci:"), "verdict is declared before the gate it can skip");
  assert.match(verdict, /actions: read/, "listing workflow runs needs actions:read on the job token");
  assert.doesNotMatch(verdict, /^\s+environment:/m, "the verdict must not create a deployment record");
  assert.doesNotMatch(verdict, /^\s+concurrency:/m, "the verdict must never be cancelled by newest-wins");
  assert.match(verdict, /fetch-depth: 0/, "the parents' trees are the question; a shallow clone has no parents");
  assert.match(verdict, /elif \[ "\$LIVE" = "\$GITHUB_SHA" \]; then[\s\S]*?echo "nothing_new=true"/,
    "a tick for the already-live tip is still a no-op");
  assert.match(verdict, /\[ -n "\$SINCE" \] && \[ "\$\(git rev-parse --verify -q "\$GITHUB_SHA\^1"\)" = "\$SINCE" \]/,
    "only a gate for the single change after the verified base can be reused");
  assert.match(verdict, /tools\/ci\/pages-reuse-verdict\.sh "\$GITHUB_SHA" >> "\$GITHUB_OUTPUT"/);
  assert.match(ciJob, /needs: verdict/);
  assert.match(ciJob, /if: needs\.verdict\.outputs\.nothing_new != 'true' && needs\.verdict\.outputs\.reuse != 'true'$/m, "the gate runs unless nothing is new or an earlier gate on this tree is reused");
  assert.doesNotMatch(pagesWorkflow, /ship_only|smoke_only/, "the smoke-only ship path is gone (always false since 2026-10-07)");
  assert.match(preflight, /needs: \[verdict, ci\]/);
  assert.match(preflight, /needs\.ci\.result == 'success' \|\| \(needs\.ci\.result == 'skipped' && needs\.verdict\.outputs\.reuse == 'true'\)/,
    "a skipped gate is acceptable only when the verdict reused an earlier pass; failed or cancelled must still stop the run");
  assert.match(preflight, /!cancelled\(\)/, "a skipped `needs` job skips its dependents unless the condition opts in");
});

test("pages-reuse-verdict.sh header: merge-commit landings, not squash-only", () => {
  // Round-2 BUGS residual: the backlog claimed reuse was dead because merges
  // were "SQUASH-only". Policy is merge commits only; the script must say so
  // so the next reader does not re-open a false closed path.
  const src = fs.readFileSync(new URL("../../tools/ci/pages-reuse-verdict.sh", import.meta.url), "utf8");
  assert.match(src, /MERGE COMMITS \(never squash\/rebase/);
  assert.match(src, /merge tree == parent 2/);
});

test("pages-reuse-verdict.sh: same tree + a successful gate run, nothing else", (t) => {
  // A throwaway repo: A -> C on the deploy line; B branches from A; D is B with
  // C merged in. M1 = merge(C, B) has a tree neither parent has (both sides
  // changed). M2 = merge(C, D) has D's tree exactly. A fake `gh` on PATH serves
  // whatever runs FAKE_RUNS names for the head_sha in the URL.
  const dir = mkTmpDir("pages-reuse-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = gitIn(dir);
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  initRepo(dir, { branch: "deploy" });
  write("f.txt", "A"); write("g.txt", "A"); git("add", "."); git("commit", "-q", "-m", "A"); const A = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "feature");
  write("f.txt", "B"); git("commit", "-q", "-am", "B"); const B = git("rev-parse", "HEAD");
  git("checkout", "-q", "deploy");
  write("g.txt", "C"); git("commit", "-q", "-am", "C"); const C = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "m1", "deploy"); git("merge", "-q", "--no-ff", "-m", "M1", "feature"); const M1 = git("rev-parse", "HEAD");
  git("checkout", "-q", "feature"); git("merge", "-q", "--no-ff", "-m", "D", "deploy"); const D = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "m2", "deploy"); git("merge", "-q", "--no-ff", "-m", "M2", "feature"); const M2 = git("rev-parse", "HEAD");
  assert.equal(git("rev-parse", `${M2}^{tree}`), git("rev-parse", `${D}^{tree}`), "fixture: M2 must share D's tree");
  assert.notEqual(git("rev-parse", `${M1}^{tree}`), git("rev-parse", `${B}^{tree}`), "fixture: M1 must not share B's tree");

  // A side branch can change a gate input and then revert it before a
  // tree-identical merge. The final tree still matches D, but D's earlier
  // green run did not exercise that changed history and must not be reused.
  git("checkout", "-q", "-b", "sensitive", D);
  const gateInput = ["tools", "ci", "selection.mjs"].join("/");
  fs.mkdirSync(path.dirname(path.join(dir, gateInput)), { recursive: true });
  write(gateInput, "changed"); git("add", "."); git("commit", "-q", "-m", "change gate input");
  fs.rmSync(path.join(dir, gateInput)); git("add", "-u"); git("commit", "-q", "-m", "revert gate input");
  const S = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "m3", D); git("merge", "-q", "--no-ff", "-m", "M3", "sensitive"); const M3 = git("rev-parse", "HEAD");
  assert.equal(git("rev-parse", `${M3}^{tree}`), git("rev-parse", `${D}^{tree}`), "fixture: M3 must share D's tree after a reverted gate-input change");
  void A;

  const bin = path.join(dir, "bin"); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"),
    '#!/usr/bin/env bash\n[ "${FAKE_GH:-}" = fail ] && exit 1\nurl="$2"\n' +
    'case "$url" in */annotations*) id="${url%/annotations*}"; id="${id##*/}"; node -e \'const m=JSON.parse(process.env.FAKE_ANN||"{}");const v=m[process.argv[1]];console.log(JSON.stringify(v===undefined?[{title:"apex-guards",message:"mode=full base=none"}]:v))\' "$id"; exit "${FAKE_ANN_EXIT:-0}";;\n' +
    '  */attempts/1/jobs*) id="${url%/attempts/1/jobs*}"; id="${id##*/}"; size="${url##*per_page=}"; size="${size%%&*}"\n' +
    // GitHub's 10 s limit: a jobs page over FAKE_JOBS_MAX is a 502. `gh --paginate` prints one object per page.
    '    [ "$size" -le "${FAKE_JOBS_MAX:-100}" ] || exit 1\n' +
    '    node -e \'const j=JSON.parse(process.env.FAKE_JOBS||"{}")[process.argv[1]]||[],n=Number(process.argv[2]);for(let i=0;i===0||i<j.length;i+=n)process.stdout.write(JSON.stringify({total_count:j.length,jobs:j.slice(i,i+n)}))\' "$id" "$size"; exit "${FAKE_JOBS_EXIT:-0}";;\n' +
    '  */jobs*) exit 64;; esac\n' +
    'sha="${url#*head_sha=}"; sha="${sha%%&*}"\n' +
    'node -e \'const m=JSON.parse(process.env.FAKE_RUNS||"{}");console.log(JSON.stringify({workflow_runs:(m[process.argv[1]]||[]).map((r)=>({head_sha:process.argv[1],...r}))}))\' "$sha"\n');
  fs.chmodSync(path.join(bin, "gh"), 0o755);
  const script = new URL("../../tools/ci/pages-reuse-verdict.sh", import.meta.url).pathname;
  // A READY PR's run / a full Pages gate: CI, sweeps, selected verdict and
  // smoke all ran and passed (a draft's sweeps and smoke are skipped).
  // The tree-only rows (guards halves + aggregator, unit plan, node suites,
  // driving model) are what a fast tier must show before it is fast_run.
  const gateJobs = (prefix = "", over = {}, deferral = "skipped") => [
    ["CI", "success"], ["Per-circuit geometry sweeps", "success"], ["Selected specs (verdict)", "success"],
    ["Smoke (page boots, __apex responds) (1)", "success"], ["Structural guards", "success"],
    ["Structural guards (tooling A)", "success"], ["Structural guards (tooling B)", "success"],
    ["Pure-node unit suites (vm-a1)", "success"], ["Pure-node unit suites (page-a)", "success"], ["Pure-node unit suites (page-b)", "success"], ["Driving model (characterization traces)", "skipped"],
  ].map(([name, conclusion]) => ({ name: prefix + name, status: "completed", conclusion: name in over ? over[name] : conclusion,
    ...(name === "Structural guards (tooling A)" ? { id: 500 } : {}),
    ...(name === "Selected specs (verdict)" && deferral !== null
      ? { steps: [{ name: "Selected legs deferred to the merge train", conclusion: deferral }] } : {}),
  }));
  const fullJobs = {
    7: gateJobs(),
    // Pages run 3112 (37689226760): smoke-only, sweeps/selection/guards skipped.
    9: gateJobs("ci / ", { "Per-circuit geometry sweeps": "skipped", "Selected specs (verdict)": "skipped", "Structural guards": "skipped" }),
    // A Pages run that itself reused an earlier pass: no ci jobs at all.
    10: [{ name: "Anything new, and was this exact tree already gated?", conclusion: "success" }, { name: "publishable", conclusion: "success" }, { name: "deploy", conclusion: "success" }],
    // A real Pages gate (jobs prefixed by the reusable-workflow call).
    11: gateJobs("ci / "),
    12: gateJobs("ci / ", { "Smoke (page boots, __apex responds) (1)": "cancelled" }),
    13: gateJobs("", { "Selected specs (verdict)": "skipped" }),
    14: gateJobs("", { "Smoke (page boots, __apex responds) (1)": "skipped" }),
    // T1 (2026-10-14): the run that POKED this train, still in progress — its
    // tree-only jobs are done and green, CI has not run yet.
    20: gateJobs("", { CI: null, "Per-circuit geometry sweeps": "skipped", "Smoke (page boots, __apex responds) (1)": "skipped" })
      .map((j) => (j.name === "CI" ? { ...j, status: "queued" } : j)),
    // A fast tier still running its node suites: not reusable yet.
    21: gateJobs("", { "Pure-node unit suites (page-a)": null, "Pure-node unit suites (page-b)": null }).map((j) => (j.conclusion === null ? { ...j, status: "in_progress" } : j)),
    // A fast tier whose aggregator has not been created yet (its halves still run).
    22: gateJobs("").filter((j) => j.name !== "Structural guards"),
    // A green pre-board says nothing about the selected legs left for the train.
    23: gateJobs("", {}, "success"),
    24: gateJobs("", {}, null),
  };
  const run = (over) => ({ id: 7, run_attempt: 1, status: "completed", conclusion: "success", path: ".github/workflows/ci.yml", event: "pull_request", head_branch: "feature", html_url: "https://example.test/run/7", ...over });
  const spawnVerdict = (sha, runs, env = {}) => cp.spawnSync("bash", [script, sha], {
    cwd: dir, encoding: "utf8",
    env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: "deploy", FAKE_RUNS: JSON.stringify(runs), FAKE_JOBS: JSON.stringify(fullJobs), ...env },
  });
  const verdict = (sha, runs, env = {}) => Object.fromEntries(spawnVerdict(sha, runs, env).stdout.trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));

  assert.deepEqual(verdict(M2, { [D]: [run()] }), { reuse: "true", source: D, run: "https://example.test/run/7" },
    "merge with a parent's exact tree + that parent's green PR run: reuse");
  assert.equal(verdict(M2, { [M2]: [run({ id: 23 })] }).reuse, "false",
    "even an exact-tree green run must rerun the gate if it deferred selected legs after pre-board");
  assert.equal(verdict(M2, { [D]: [run({ id: 24 })] }).reuse, "false",
    "unreadable selected verdict steps cannot prove that the attempt ran the complete selected gate");
  assert.equal(verdict(M3, { [D]: [run()] }).reuse, "false",
    "a tree-identical merge after a workflow/selection change and revert must rerun the gate");
  assert.equal(verdict(M2, { [D]: [run({ event: "push" })] }).reuse, "true", "a branch push run counts too");
  // ci.yml has no merge_group trigger (2026-10-14), so such a run is not one of its gates.
  assert.equal(verdict(M2, { [D]: [run({ event: "merge_group" })] }).reuse, "false", "a merge_group run is not a ci.yml gate any more");
  // A DRAFT PR's run is the fast tier (sweeps and smoke skipped) and concludes
  // success all the same: never a gate, and a real gate after it still counts.
  assert.equal(verdict(M2, { [D]: [run({ id: 8 })] }).reuse, "false", "a draft PR run (sweeps skipped) is not a gate");
  assert.deepEqual(verdict(M2, { [D]: [run({ id: 8 }), run()] }), { reuse: "true", source: D, run: "https://example.test/run/7" },
    "…the ready run beside it is");
  assert.equal(verdict(M2, { [D]: [run({ id: 14 })] }).reuse, "false",
    "a ready PR with an explicit browser exemption passed CI but provides no deploy smoke coverage");
  // THE FAST TIER IS NOT A GATE. Run 2237 reused the merge commit's own
  // deploy-branch push run (guards + node suites only) as if it were the full
  // gate; the head_sha candidate is checked first, so this must be rejected
  // before the parent's real run is even looked at.
  assert.deepEqual(verdict(M2, { [M2]: [run({ event: "push", head_branch: "deploy" })], [D]: [run()] }),
    { reuse: "true", source: D, run: "https://example.test/run/7" },
    "a deploy-branch push run (fast tier) must be skipped in favour of the parent's full run");
  // Pages run 3112 (37689226760, 2026-10-07) published 61e0a6442 on its own
  // green ship fast tier as smoke-only, after dispatch 3110 (37687308660) had
  // FAILED the full gate on that tree. The fast tier is never a gate: the
  // full gate runs, reusing only the fast tier's tree-only jobs.
  assert.deepEqual(verdict(M2, { [M2]: [run({ event: "push", head_branch: "deploy" })] }),
    { reuse: "false", source: "", run: "" },
    "an exact-SHA ship fast tier alone runs the gate (no smoke-only shortcut)");
  assert.equal(verdict(M2, { [M2]: [run({ event: "push", head_branch: "deploy" }), run({ id: 99, path: ".github/workflows/pages.yml", event: "workflow_dispatch", conclusion: "failure" })] }).reuse, "false",
    "a failed Pages gate beside a green fast tier on the same sha: the gate runs again");
  // A successful run is not proof the gate RAN: the CI aggregator passes skipped jobs.
  assert.equal(verdict(M2, { [D]: [run({ id: 9, path: ".github/workflows/pages.yml", event: "schedule" })] }).reuse, "false",
    "a smoke-only Pages run (sweeps, selection skipped) concluded success but is not a gate");
  assert.equal(verdict(M2, { [D]: [run({ id: 10, path: ".github/workflows/pages.yml", event: "schedule" })] }).reuse, "false",
    "a Pages run that skipped ci (it reused an earlier pass) is not a gate: no chaining");
  assert.equal(verdict(M2, { [D]: [run({ id: 11, path: ".github/workflows/pages.yml", event: "workflow_dispatch" })] }).reuse, "true",
    "a Pages run whose `ci / ` gate jobs all passed is a gate");
  assert.equal(verdict(M2, { [D]: [run({ id: 12, path: ".github/workflows/pages.yml", event: "schedule" })] }).reuse, "false",
    "a cancelled smoke shard is not a pass");
  assert.equal(verdict(M2, { [D]: [run({ id: 13 })] }).reuse, "false", "a skipped selected verdict is not a pass");
  assert.equal(verdict(M2, { [D]: [run({ event: "push" })] }, { DEPLOY_BRANCH: "" }).reuse, "false",
    "without DEPLOY_BRANCH no push run can be told from the fast tier: fail safe into the gate");
  assert.equal(verdict(M2, { [D]: [run({ path: ".github/workflows/pages.yml", event: "schedule" })] }).reuse, "true", "a train tick that deployed the same tree counts");
  assert.equal(verdict(M2, { [D]: [run({ path: ".github/workflows/pages.yml", event: "push" })] }).reuse, "true", "an earlier deploy of the same tree counts");
  assert.equal(verdict(M2, { [D]: [run({ conclusion: "failure" })] }).reuse, "false", "a failed run is not a gate");
  // #12435 M3: the list was status=success only, so a red run AFTER the green one on the same sha was invisible.
  assert.equal(verdict(M2, { [D]: [run({ created_at: "2026-12-15T11:00:00Z" }), run({ id: 3, conclusion: "failure", created_at: "2026-12-15T12:00:00Z" })] }).reuse, "false",
    "one success and one LATER failure on the same sha: the newer red refuses reuse");
  assert.equal(verdict(M2, { [D]: [run({ id: 30, path: ".github/workflows/pages.yml", event: "schedule", conclusion: "timed_out" }), run()] }).reuse, "false",
    "a later Pages timeout on the sha (no created_at: run id order) refuses reuse too");
  assert.deepEqual(verdict(M2, { [D]: [run({ id: 3, conclusion: "failure", created_at: "2026-12-15T10:00:00Z" }), run({ created_at: "2026-12-15T11:00:00Z" })] }),
    { reuse: "true", source: D, run: "https://example.test/run/7" }, "a failure BEFORE the green run is history: reuse");
  assert.equal(verdict(M2, { [D]: [run(), run({ id: 31, path: ".github/workflows/gpu-census.yml", conclusion: "failure" })] }).reuse, "true",
    "another workflow's later red is not a gate verdict");
  assert.equal(verdict(M2, { [D]: [run({ conclusion: "cancelled" })] }).reuse, "false", "a cancelled run is not a gate");
  assert.equal(verdict(M2, { [D]: [run({ path: ".github/workflows/gpu-census.yml", event: "workflow_dispatch" })] }).reuse, "false", "another workflow's green is not this gate");
  assert.equal(verdict(M2, { [D]: [run({ id: 99 })] }, { GITHUB_RUN_ID: "99" }).reuse, "false", "a run never reuses itself");
  assert.equal(verdict(M1, { [B]: [run()], [C]: [run({ path: ".github/workflows/pages.yml", event: "push" })] }).reuse, "false",
    "both parents green but the merge tree is new: the gate runs");
  assert.deepEqual(verdict(B, { [B]: [run({ event: "push" })] }), { reuse: "true", source: B, run: "https://example.test/run/7" },
    "a fast-forwarded commit with its own green push run: reuse");
  assert.equal(verdict(M2, { [D]: [run()] }, { FAKE_GH: "fail" }).reuse, "false", "an API failure runs the gate rather than guessing");
  assert.equal(verdict(M2, {}).reuse, "false", "no run on record: the gate runs");
  for (const run_attempt of [undefined, null, 0, "garbage"]) {
    assert.equal(verdict(M2, { [D]: [run({ run_attempt })] }).reuse, "false",
      `unknown attempt ${run_attempt} cannot prove a first-attempt pass`);
  }
  for (const failure of ["FAKE_JOBS_EXIT", "FAKE_ANN_EXIT"]) {
    assert.equal(verdict(M2, { [D]: [run()] }, { [failure]: "1" }).reuse, "false",
      `${failure}: valid partial stdout followed by an API failure must run the gate`);
  }
  // SMALL JOB PAGES (#15329): a 100-job page of an 83-job run is a 502, which read as "no reuse" with no message.
  const filler = Array.from({ length: 36 }, (_, i) => ({ name: `Selected ${i}`, status: "completed", conclusion: "success" }));
  const big = { FAKE_JOBS: JSON.stringify({ 7: [...gateJobs().slice(0, 4), ...filler, ...gateJobs().slice(4), ...filler] }) };
  assert.equal(verdict(M2, { [D]: [run()] }, { ...big, FAKE_JOBS_MAX: "30" }).reuse, "true",
    "an 83-job full gate is read in small pages and reused");
  const unread = spawnVerdict(M2, { [D]: [run()] }, { FAKE_JOBS_EXIT: "1" });
  assert.match(unread.stdout, /^reuse=false$/m, "an unread job list is still no reuse");
  assert.equal(unread.stderr.split("\n").filter((l) => /could not read the jobs of run 7\b/.test(l)).length, 1, "and one line says so");
  assert.doesNotMatch(spawnVerdict(M2, { [D]: [run({ id: 8 })] }).stderr, /could not read the jobs/, "a job list that was read prints no such line");
  // FULL GUARDS, FIRST ATTEMPT (2026-11-10).
  assert.equal(verdict(M2, { [D]: [run({ run_attempt: 2 })] }).reuse, "false",
    "a run that passed only on a re-run failed on this tree once: not a gate (run 42730286157)");
  assert.equal(verdict(M2, { [D]: [run({ run_attempt: 1 })] }).reuse, "true", "a first-attempt pass is");
  for (const [ann, why] of [[[{ title: "apex-guards", message: "mode=changed base=none" }], "narrowed guards"],
    [[{ title: "apex-guards", message: "mode=unknown base=none" }], "an unknown scope"], [[], "no record at all"]])
    assert.equal(verdict(M2, { [D]: [run()] }, { FAKE_ANN: JSON.stringify({ 500: ann }) }).reuse, "false", `${why} is not a full gate`);
  // THE MERGE-REF CANDIDATE (#6557 P1). M1 = merge(C, B) has a tree neither parent has, but B's PR run tested
  // GitHub's merge of B onto C, and its guards record names that ref's base and tree: base C, tree = M1's tree.
  const T1 = git("rev-parse", `${M1}^{tree}`);
  const onBase = (base, mode = "full", tree = T1) => ({ FAKE_ANN: JSON.stringify({ 500: [{ title: "apex-guards",
    message: `mode=${mode} base=${base}${tree === null ? "" : ` tree=${tree}`}` }] }) });
  assert.deepEqual(verdict(M1, { [B]: [run()] }, onBase(C)), { reuse: "true", source: B, run: "https://example.test/run/7" },
    "a behind PR whose green full run recorded base M1^1 and M1's tree: the merge ref was these bytes, reuse");
  assert.equal(verdict(M1, { [B]: [run({ id: 23 })] }, onBase(C)).reuse, "false",
    "an exact merge-ref tree and full guards cannot make a deferred selected verdict reusable");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase(C, "full", git("rev-parse", `${B}^{tree}`))).reuse, "false",
    "the right base with another recorded tree is another tree: the gate runs");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase(C, "full", null)).reuse, "false",
    "a record from before `tree=` existed proves no tree: the gate runs");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase(C, "full", "none")).reuse, "false", "tree=none proves nothing");
  assert.equal(verdict(M2, { [D]: [run()] }, onBase("none", "full", null)).reuse, "true",
    "the parent-tree candidate still reads an old record without `tree=`");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase(A)).reuse, "false",
    "the same PR run on an older base tested another tree: the gate runs");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase("none")).reuse, "false", "a record with no base proves no merge ref");
  assert.equal(verdict(M1, { [B]: [run()] }, onBase(C, "changed")).reuse, "false", "narrowed guards on the right base are still narrowed");
  assert.equal(verdict(M1, { [B]: [run({ id: 8 })] }, onBase(C)).reuse, "false", "a draft run on the right base is the fast tier, not a gate");
  assert.equal(verdict(M1, { [B]: [run({ run_attempt: 2 })] }, onBase(C)).reuse, "false", "a re-run pass on the right base is not a first-attempt pass");
  assert.equal(verdict(M1, { [B]: [run({ event: "push" })] }, onBase(C)).reuse, "false",
    "a branch push run tested B itself, not a merge ref: only a PR run counts for this candidate");
  assert.equal(verdict(M1, { [B]: [run({ id: 11, path: ".github/workflows/pages.yml", event: "workflow_dispatch" })] }, onBase(C)).reuse, "false",
    "a Pages run on B published B's tree, not M1's");
  assert.equal(verdict(M1, { [B]: [run({ conclusion: "failure" })] }, onBase(C)).reuse, "false", "a failed run on the right base is not a gate");
  // An evil merge (M1's bytes edited after the merge) keeps B as its second parent, but B's run recorded M1's
  // tree, which is not the evil commit's: no reuse.
  git("checkout", "-q", "-b", "evil", M1); write("g.txt", "EVIL"); git("commit", "-q", "--amend", "-am", "M1 evil");
  const E = git("rev-parse", "HEAD");
  assert.equal(git("rev-parse", `${E}^2`), B, "fixture: the evil merge keeps B as its second parent");
  assert.equal(verdict(E, { [B]: [run()] }, onBase(C)).reuse, "false", "a merge whose tree differs from the run's recorded tree is not reused");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pages.yml holds its Pages token on deploy only", () => {
  const pages = parseYAML(pagesWorkflow);
  // T6 least privilege: deploy-pages needs pages: write + id-token: write on
  // the deploying job (https://github.com/actions/deploy-pages); nothing else does.
  assert.deepEqual(pages.permissions, { contents: "read" }, "no Pages token at workflow level");
  assert.deepEqual(pages.jobs.deploy.permissions, { contents: "read", pages: "write", "id-token": "write" });
  for (const [id, job] of Object.entries(pages.jobs)) {
    if (id === "deploy") continue;
    assert.ok(job.permissions, `${id} must name its own permissions (it would inherit only contents: read, but say so)`);
    assert.equal(job.permissions.pages, undefined, `${id} holds no pages token`);
    assert.equal(job.permissions["id-token"], undefined, `${id} holds no OIDC token`);
  }
  // spec-timings: npm ci only when there is junit to merge.
  const timings = parseYAML(fs.readFileSync(new URL("../../.github/workflows/spec-timings.yml", import.meta.url), "utf8"));
  const tsteps = timings.jobs.merge.steps;
  const setup = tsteps.findIndex((st) => st.uses === "./.github/actions/setup-apex");
  assert.ok(setup > tsteps.findIndex((st) => st.id === "fetch"), "npm ci comes after the junit fetch");
  assert.equal(tsteps[setup].if, "steps.fetch.outputs.found == 'true'", "no junit (the normal case): no npm ci");
  // The checkout stores no credentials; the token is the push step's alone.
  const checkout = tsteps.find((st) => String(st.uses || "").startsWith("actions/checkout@"));
  assert.equal(checkout.with["persist-credentials"], false, "the checkout keeps no token in .git/config");
  const withToken = tsteps.filter((st) => JSON.stringify(st.env || {}).includes("github.token")).map((st) => st.name);
  assert.deepEqual(withToken, ["Fetch this run's junit artifacts", "Push the record to its side branch"], "gh's read and the push hold the token, no other step");
});

test("every ROOT html page is named in the Stage site whitelist", async () => {
  // Staging uses tools/desktop/stage-files.mjs (via stage.mjs). A directory is
  // swept up; a file at the ROOT is not, so a new root page deploys as a 404
  // with a green build. That is exactly what happened to bench.html on build
  // 7377: CI passed, the deploy succeeded, version.json moved, and the page
  // was not there.
  //
  // Derived from the tree, not pinned: add a root page and this fails until
  // stage-files.mjs names it. pages.yml must call the shared stage script.
  const roots = fs.readdirSync(new URL("../..", import.meta.url))
    .filter((f) => f.endsWith(".html") && !f.startsWith("."));
  const from = pagesWorkflow.indexOf("- name: Stage site");
  assert.ok(from >= 0, "the Stage site step is gone — this guard is pinned to a step that moved");
  const rest = pagesWorkflow.slice(from + 1);
  const nextStep = rest.indexOf("- name:");
  const stage = (nextStep >= 0 ? rest.slice(0, nextStep) : rest)
    .split("\n").map((l) => l.replace(/#.*$/, "")).join("\n");
  assert.match(stage, /tools\/desktop\/stage\.mjs/,
    "Stage site must call tools/desktop/stage.mjs (shared with Electron)");
  const { STAGE_ROOT_FILES } = await import("../../tools/desktop/stage-files.mjs");
  const missing = roots.filter((f) => !STAGE_ROOT_FILES.includes(f));
  assert.deepEqual(missing, [],
    `a root .html page is not staged by tools/desktop/stage-files.mjs, so it will ` +
    `404 on the live site while the build goes green: ${missing.join(", ")}. ` +
    `Add it to STAGE_ROOT_FILES.`);
});

test("cached browser jobs never enter apt through --with-deps", () => {
  // Since 2026-09-22 the cache-then-install contract lives ONCE, in the
  // composite action; each browser job takes it by `uses:`. The action is
  // pinned here exactly as the inline steps were, and every browser job must
  // go through it rather than carrying its own copy.
  const action = fs.readFileSync(new URL("../../.github/actions/playwright-chromium/action.yml", import.meta.url), "utf8");
  assert.match(action, /id: pwcache/, "the cache must expose cache-hit");
  assert.match(action,
    // The install retries (2026-12-03, #8353: CDN timeouts were 5 of 8 re-run-hidden reds); the flag rides in WITH_DEPS.
    /if: steps\.pwcache\.outputs\.cache-hit != 'true'[\s\S]*?WITH_DEPS: \$\{\{ inputs\.with-deps == 'true' && '--with-deps' \|\| '' \}\}[\s\S]*?npx playwright install \$WITH_DEPS chromium/,
    "apt (--with-deps) only on a cache miss, and only when the caller asks");
  assert.doesNotMatch(action, /if: .*cache-hit == 'true'[\s\S]{0,160}playwright install/, "the cache-hit path must stay network-free");
  assert.match(action, /key: pw-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('package-lock\.json'\) \}\}/,
    "keyed on the lock file so a Playwright bump misses the cache");
  const smoke = ciWorkflow.split("\n  smoke:")[1].split("\n  driving-model:")[0];
  const driving = ciWorkflow.split("\n  driving-model:")[1].split("\n  renderer-macos:")[0];
  const goldens = ciWorkflow.split("\n  baseline-trial:")[1].split("\n  ci-verdict:")[0];
  for (const [name, job] of [["smoke", smoke], ["driving-model", driving], ["selected", selectedJob], ["baseline-trial", goldens]]) {
    assert.match(job, /uses: \.\/\.github\/actions\/playwright-chromium/, `${name} must take Chromium from the composite action`);
    assert.doesNotMatch(job.replace(/^\s*#.*$/gm, ""), /playwright install/, `${name} carries its own install step — use the action`);
  }
  // smoke's copy stays behind the ship filter: a run that ships nothing installs nothing.
  assert.match(smoke, /if: needs\.select\.outputs\.ships != 'false'\n\s+uses: \.\/\.github\/actions\/playwright-chromium/);
});

test("ship filter chooses a successful active deployment, not merely the newest record", () => {
  // IT IS ITS OWN JOB SINCE 2026-09-22 — it used to be the smoke matrix's first
  // step, which meant four shards each did a full checkout and `npm ci` before
  // asking, and each then made up to 21 API round-trips for the same string.
  assert.match(shipFilter, /deployments\?environment=github-pages&per_page=20/);
  assert.match(shipFilter, /d\.statuses_url/);
  assert.match(shipFilter, /success\) LIVE="\$SHA"; break/);
  assert.match(shipFilter, /inactive\|failure\|error\|queued\|pending\|in_progress/);
  assert.match(shipFilter, /no successful active github-pages deployment found/);
  assert.doesNotMatch(shipFilter, /j\[0\].*\.sha.*process\.stdout\.write/);
});

// ── #5530: the queue can drop the TIP's train; the surviving run re-arms it (tools/ci/pages-rearm.mjs) ──
const OLD = "1c1ac46c".padEnd(40, "0"), TIP = "240426c6".padEnd(40, "0"), PREV = "f74bcc77".padEnd(40, "0");
const trainRun = (id, head_sha, status, conclusion = null) => ({ id, head_sha, status, conclusion });
const noJobs = () => 0;

test("the 2026-11-11 pair: the older run survived, the tip's run was replaced while pending → re-arm", () => {
  // Runs as the REST list showed them when #5108 started: #5106 done, #5108 (this run) in progress, #5109 cancelled
  // at 18:55:08Z with zero jobs.
  const runs = [trainRun(43082240074, TIP, "completed", "cancelled"), trainRun(43082235314, OLD, "in_progress"), trainRun(43079958852, PREV, "completed", "success")];
  const v = rearmDecide({ sha: OLD, tip: TIP, self: 43082235314, runs, jobCount: noJobs });
  assert.equal(v.rearm, true, v.reason);
  assert.equal(v.reason, "tip 240426c6 lost its train: run 43082240074 was replaced while pending and nothing is queued for it");
});

test("the designed queue is left alone: no re-arm without the loss", () => {
  const no = (q, why) => assert.equal(rearmDecide({ self: 1, jobCount: noJobs, ...q }).rearm, false, why);
  no({ sha: TIP, tip: TIP, runs: [trainRun(1, TIP, "in_progress")] }, "this run IS the tip's");
  no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress")] }, "a prose-only tip has no run: the cron's, not ours");
  for (const st of ["queued", "pending", "in_progress", "waiting", "requested"])
    no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress"), trainRun(2, TIP, st)] }, `the tip's run is ${st}: a train is coming`);
  for (const c of ["success", "failure", "timed_out"])
    no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress"), trainRun(2, TIP, "completed", c)] }, `the tip was gated (${c})`);
  no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress"), trainRun(2, TIP, "completed", "cancelled")], jobCount: () => 14 },
    "a cancel after jobs started is a verdict (AGENTS.md rule 8), not a queue loss");
  no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress"), trainRun(2, TIP, "completed", "cancelled"), trainRun(3, TIP, "queued")] },
    "already re-armed (a re-run of this job must not dispatch twice)");
  no({ sha: OLD, tip: TIP, runs: [trainRun(1, OLD, "in_progress"), trainRun(2, TIP, "completed", "cancelled"), trainRun(3, TIP, "completed", "success")] },
    "the re-armed train already finished");
  no({ sha: OLD, tip: "", runs: [] }, "an unreadable tip decides nothing");
  no({ sha: OLD, tip: TIP, self: 2, runs: [trainRun(2, TIP, "completed", "cancelled")] }, "this run's own row is never the evidence");
});

test("pages.yml: one job holds actions: write, runs only the re-arm tool, and cannot turn a train red or wait on the gate", () => {
  const wf = parseYAML(pagesWorkflow);
  const job = wf.jobs.rearm;
  assert.deepEqual(job.permissions, { contents: "read", actions: "write" });
  for (const [id, j] of Object.entries(wf.jobs)) if (id !== "rearm") assert.notEqual(j.permissions?.actions, "write", `${id} holds no actions: write`);
  assert.equal(job.needs, "verdict", "after the off-branch refusal, beside the gate, never behind it");
  assert.deepEqual(job.steps.map((s) => s.run || s.uses.split("@")[0]), ["actions/checkout", "node tools/ci/pages-rearm.mjs --dispatch"]);
  assert.equal(job.steps[0].with["sparse-checkout"], "tools/ci/pages-rearm.mjs");
  for (const [id, j] of Object.entries(wf.jobs)) assert.ok(![].concat(j.needs || []).includes("rearm"), `${id} must not wait on rearm`);
  assert.deepEqual(wf.concurrency, { group: "pages-train-${{ github.ref }}", "cancel-in-progress": false }, "the single-flight group is unchanged");
  // Never red: with no gh at all every lookup throws, and the job still exits 0 with a warning.
  const dead = cp.spawnSync(process.execPath, ["tools/ci/pages-rearm.mjs", "--dispatch"], { encoding: "utf8",
    cwd: new URL("../../", import.meta.url), env: { PATH: "/nonexistent", GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: "b", GITHUB_SHA: "0".repeat(40) } });
  assert.equal(dead.status, 0, "no gh at all (every lookup fails): a warning, never a red job");
  assert.equal(dead.stdout.split("\n")[0].slice(0, 39), "::warning::pages-rearm: lookup failed (", "and it says so");
});

// ── 2026-11-25: a prose-only push that FIXES a red tip re-arms the train (pages-red-tip.yml, decideRedTip) ──
test("decideRedTip: a prose-only push on a red tip with no train coming dispatches one; nothing else does", () => {
  const TIP = "c".repeat(40), OLD = "b".repeat(40);
  const run = (id, sha, status, conclusion, at) => ({ id, head_sha: sha, status, conclusion, created_at: at });
  const red = [run(2, OLD, "completed", "failure", "2026-11-25T00:05:00Z"), run(1, OLD, "completed", "success", "2026-11-24T23:00:00Z")];
  const docs = ["docs/PHYSICS.md", "AGENTS.md"];
  // The #6406 replay: Pages run on the parent failed; the docs-only fix merged; nothing gated it.
  assert.equal(decideRedTip({ sha: TIP, tip: TIP, files: docs, runs: red }).rearm, true);
  const no = (q, why) => assert.equal(decideRedTip({ sha: TIP, tip: TIP, files: docs, runs: red, ...q }).rearm, false, why);
  no({ runs: [run(3, OLD, "completed", "success", "2026-11-25T00:10:00Z"), ...red] }, "the newest completed run is green: the tip is not red");
  no({ runs: [run(3, OLD, "completed", "cancelled", "2026-11-25T00:10:00Z"), ...red] }, "cancelled is not a red verdict here");
  no({ runs: [run(4, TIP, "queued", null, "2026-11-25T00:20:00Z"), ...red] }, "a train is already coming");
  no({ files: [...docs, "js/core/log.js"] }, "a mixed push: pages.yml's own push starts the train");
  no({ files: ["docs/PHYSICS.md", "js/core/log.js"] }, "a rename lists its source too (previous_filename): a code file moved under docs/ is not prose-only");
  no({ files: null }, "an unreadable diff decides nothing");
  no({ truncated: true }, "a truncated compare decides nothing");
  no({ tip: "d".repeat(40) }, "a newer push is the tip");
  no({ tip: "" }, "an unreadable tip decides nothing");
  no({ runs: [] }, "no completed run: nothing to cure");
  for (const c of ["timed_out", "startup_failure"])
    assert.equal(decideRedTip({ sha: TIP, tip: TIP, files: docs, runs: [run(5, OLD, "completed", c, "2026-11-25T00:05:00Z")] }).rearm, true, c);
});

test("pages-red-tip.yml runs on exactly the paths pages.yml ignores, holds the only actions: write, and is never red", () => {
  const pages = parseYAML(pagesWorkflow);
  const wf = parseYAML(fs.readFileSync(new URL("../../.github/workflows/pages-red-tip.yml", import.meta.url), "utf8"));
  assert.deepEqual(pages.on.push["paths-ignore"], PROSE_GLOBS, "pages-rearm.mjs PROSE_GLOBS is pages.yml's paths-ignore, verbatim");
  assert.deepEqual(wf.on.push.paths, PROSE_GLOBS, "pages-red-tip.yml's paths are pages.yml's paths-ignore, verbatim");
  assert.deepEqual(wf.on.push.branches, pages.on.push.branches, "the deploy branch only");
  assert.deepEqual(Object.keys(wf.on), ["push"]);
  for (const f of ["docs/PHYSICS.md", "README.md", "js/circuits/AGENTS.md", ".claude/skills/steward/SKILL.md", ".cursor/rules/ci-tools.mdc", ".codex/config.toml"]) assert.equal(isProse(f), true, f);
  for (const f of ["js/core/log.js", "tests/unit/a11y-label-in-name.test.mjs", "index.html", "css/loading.css"]) assert.equal(isProse(f), false, f);
  assert.deepEqual(wf.permissions, { contents: "read" });
  const job = wf.jobs.rearm;
  assert.deepEqual(job.permissions, { contents: "read", actions: "write" });
  assert.equal(job.steps[0].with["sparse-checkout"], "tools/ci/pages-rearm.mjs", "the job runs no other repository code");
  assert.deepEqual(job.steps.map((st) => st.run || st.uses.split("@")[0]), ["actions/checkout", "node tools/ci/pages-rearm.mjs --red-tip --dispatch"]);
  assert.equal(job.steps[1].env.BEFORE, "${{ github.event.before }}");
  const dead = cp.spawnSync(process.execPath, ["tools/ci/pages-rearm.mjs", "--red-tip", "--dispatch"], { encoding: "utf8",
    cwd: new URL("../../", import.meta.url), env: { PATH: "/nonexistent", GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: "b", GITHUB_SHA: "0".repeat(40) } });
  assert.equal(dead.status, 0, "no gh at all: a warning, never a red job");
  assert.equal(dead.stdout.split("\n")[0].slice(0, 49), "::warning::pages-rearm --red-tip: lookup failed (", "and it says so");
});

test("pages-publishable.sh passes a URL with spaces and glob characters through whole (#10916 G214)", (t) => {
  // The --strict filter used to rebuild "$@" with an unquoted $(…): a space
  // split the URL and a `*` globbed against the cwd. The stub curl writes the
  // URL it was handed, so the test sees exactly what the script read.
  const dir = mkTmpDir("pages-pub-args-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = initRepo(dir);
  fs.writeFileSync(path.join(dir, "f.txt"), "A");
  git("add", "f.txt"); git("commit", "-q", "-m", "A");
  const sha = git("rev-parse", "HEAD");
  fs.writeFileSync(path.join(dir, "decoy.txt"), "a glob would match me");
  const bin = path.join(dir, "bin"); fs.mkdirSync(bin);
  const seen = path.join(dir, "seen-url");
  fs.writeFileSync(path.join(bin, "curl"), '#!/usr/bin/env bash\nfor a in "$@"; do last="$a"; done\nprintf "%s" "$last" > "$FAKE_SEEN"\necho "<html></html>"\n');
  fs.chmodSync(path.join(bin, "curl"), 0o755);
  const script = new URL("../../tools/ci/pages-publishable.sh", import.meta.url).pathname;
  for (const flags of [[], ["--strict"]]) {
    fs.rmSync(seen, { force: true });
    const r = cp.spawnSync("bash", [script, ...flags, sha, "https://example.test/my site/*"], {
      cwd: dir, encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, FAKE_SEEN: seen, PAGES_READ_DELAY: "0", PAGES_READ_TRIES: "1" },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(seen, "utf8").split("?")[0], "https://example.test/my site/*/index.html",
      `flags ${JSON.stringify(flags)}: the URL reaches curl as one unglobbed word`);
  }
});
