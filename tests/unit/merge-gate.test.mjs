// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
/* merge-gate.test.mjs — the landing gate's rows as behaviour: pure verdicts (hold and config with provenance from
 * the PR's label events), the ratchets on a merge result, and the evaluator with a fake API and fake merge
 * (docs/plans/2026-10-27-orchestration-redesign.md §4.3; provenance: 2026-11-03-agent-surface-reset.md §4.3), plus
 * the ready receipt ready-gate writes and ship-pr reads (tools/lib/gate-receipt.mjs; its Python hook twin left 2026-11-03).
 *
 * Run: node --test tests/unit/merge-gate.test.mjs
 */
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import {
  REQUIRED_CHECK, CI_APP, HOLD_LABEL, CONFIG_LABEL, ROWS, openVerdict, holdVerdict, configVerdict, ownerVeto, RETAP_WINDOW_MS, planRow, ciVerdict, isConfigPath,
  configFiles, filePaths, configPushState, isProtectedConfigPath, configLabelKind, ratchetsOnMerge, localMergeGenCheck, evaluate, rowLines, main, progressLine, untrustedEnv, CI_WORKFLOW, TRUSTED_ROWS, ciRetryVerdict, generatedPkgVerdict, retestOnMerge, retestExcerpt, RETEST_EXCERPT_BYTES, RETEST_EXCERPT_LINES, retestPlan, retestSelect, gateEstimate, declaredTimeoutMs, RETEST_JOBS, RETEST_FILE_TIMEOUT_S, RETEST_TIMEOUT_MS, newerTipPaths, ciRecordedBase, RETEST_MARGIN_MIN, RETEST_REFUSE_MS, retestBound, LOCAL_ROWS, RAISE_LABEL, treeCeilingsAt, prRaisesAt, treeRaises, raiseVerdict, raisesCovered,
  memoryRow, baseVerdict, BASE_ESCAPE_LABELS, FIXER_LABEL, fixerProof, cleanTipSync, creditPriorCi, CREDIT_CHAIN_MAX, ciRecord, sameMergeTree, LOCAL_CACHE_KIND, localCacheHit, localCacheRecord, rootFailures, DERIVED_CI_JOBS, TRAIN_DEFER, trainDeferral, DRAFT_PROOF, draftProofVerdict, quickDeps, QUICK_NO_GIT, CI_PAUSE, creditableCi,
} from "../../tools/ci/merge-gate.mjs";
import { tipState, codeRedJobs, platformStepFailed, readDeployTip, PLATFORM_STEP as TIP_PLATFORM_STEP } from "../../tools/ci/lib/deploy-tip.mjs";
import { landCiEvidence, draftRunEvidence, DRAFT_CHECK, ciJobTimeouts, ciTimeouts, jobTimeoutMin, cancelledAtTimeout, infraTimeout, isRedJob, RED_CONCLUSIONS, DEFAULT_JOB_TIMEOUT_MIN, pausedAttempt, retriedRun } from "../../tools/ci/lib/land-ci-evidence.mjs";
import { REPO } from "../../tools/ci/github-api.mjs";
/** A pages.yml run of this repository from one of its own triggers (deploy-tip tipRun). */
const OWN_PAGES = { event: "push", head_repository: { full_name: REPO } };
import { parse as parseYAML } from "yaml";
import { planHash } from "../../tools/ci/ready-gate.mjs";
import { RETEST_BROAD, broadRetest, readScreen, TRAIN_IDLE_MIN, trainOnlyGate } from "../../tools/ci/merge-train.mjs";
import { AGENT_APP_SLUG, byAgent, byOwner, holdLiftShadow, scriptedShadow, TRAIN_BODY_MARK } from "../../tools/ci/lib/provenance.mjs";
import { BOUND_MAX_AGE_MIN, receiptVerdict, writeReceipt, readReceipt, receiptPath, mainCheckout, MAX_AGE_MIN, GATE_FILES, gateFileHashes, gateFilesVerdict, gateClosure, staticImports, MAX_FUTURE_S, headPinProblem } from "../../tools/lib/gate-receipt.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { pausedJobs, pausedList } from "../helpers/ci-paused.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { ciWorkflow, evalTemplate } from "../helpers/ci-workflow.mjs";
const scratch = (prefix) => { const d = path.join(ROOT, "artifacts", "tmp"); fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, prefix)); };
const HEAD = "a".repeat(40), TIP = "t".repeat(40);
const sha = (n) => String(n).repeat(40).slice(0, 40);
const GHA = { slug: "github-actions" };
const APP = { id: 1236329, slug: "claude", name: "Claude" };
const LAND_REPO = { id: 12, full_name: "o/r" };
const ciSubject = (base = "deploy-x", ref = "cursor/x", sha = HEAD) =>
  ({ number: 7, head: { sha, ref, repo: LAND_REPO }, base: { ref: base, repo: LAND_REPO } });
const workflowRun = (pull, o = {}) => ({ id: 500, check_suite_id: 50, run_attempt: 1, event: "pull_request",
  head_sha: pull.head.sha, head_branch: pull.head.ref, head_repository: pull.head.repo, repository: pull.base.repo,
  pull_requests: [pull], path: ".github/workflows/ci.yml", created_at: "2026-11-03T09:01:00Z", ...o });
const workflowCheck = (run, { id = 2, ...o } = {}) => ({ id, name: "CI", app: GHA, status: "completed", conclusion: "success",
  head_sha: run.head_sha, check_suite: { id: run.check_suite_id },
  details_url: `https://github.com/${run.repository.full_name}/actions/runs/${run.id}/job/${id}`, ...o });
/** A label event: Bryce's own click unless `app` names the GitHub App that performed it. */
const ev = (name, at, { event = "labeled", app = null, actor = "brycejmurrin" } = {}) => ({ event, label: { name }, actor: { login: actor }, created_at: at, performed_via_github_app: app });

test("openVerdict: only an open, non-draft PR passes", () => {
  assert.equal(openVerdict({ state: "open", draft: false }).ok, true);
  assert.equal(openVerdict({ state: "open", draft: true }).ok, false);
  assert.equal(openVerdict({ state: "closed", merged: true }).ok, false);
  assert.equal(openVerdict(null).ok, false);
  assert.equal(openVerdict({ state: "open", draft: true, number: 9 }).evidence,
    "draft: flip ready first — ready-gate, then gh api -X POST repos/{o}/{r}/pulls/9/ccr/ready_for_review, then land", "the REST flip, not the retired MCP (#8056 P4)");
});

test("#6055: evaluate refuses a car boarded on an open train (cannot arm or merge alone)", () => {
  const f = fakes();
  // Manifest heads must be 40 hex chars (merge-train SHA); TIP's "t"×40 is not hex.
  const base = "b".repeat(40);
  const trainBody = `<!-- merge-train ${JSON.stringify({ base, cars: [{ pr: 7, head: HEAD, ref: "cursor/x" }] })} -->`;
  const openPulls = [
    { number: 90, state: "open", base: { ref: "claude/f1-game-project-26h3ng", repo: { full_name: "brycejmurrin/f1-game" } }, head: { ref: "train/20261120T1200-7", sha: "c".repeat(40) }, body: trainBody, labels: [{ name: "land" }, { name: "train" }] },
    { number: 7, state: "open", head: { ref: "cursor/x", sha: HEAD }, body: f.pull.body, labels: [{ name: "land" }] },
  ];
  const v = evaluate({ pr: 7, ...f.deps, openPulls });
  assert.equal(v.ok, false, "a boarded car must not pass the gate alone");
  assert.equal(v.rows.open.ok, false);
  assert.equal(v.rows.open.evidence, "car of open train #90: lands with the train, not alone");
  // Nested car rows for the train itself still pass (forTrainCar).
  const asCar = evaluate({ pr: 7, ...f.deps, openPulls, forTrainCar: true });
  assert.equal(asCar.rows.open.ok, true, "trainGate's per-car trusted rows are not the alone-arm path");
});

test("holdVerdict: the `hold` label vetoes, in either API shape, case-insensitively", () => {
  assert.equal(HOLD_LABEL, "hold");
  assert.equal(holdVerdict([]).ok, true);
  assert.equal(holdVerdict([{ name: "priority" }, "land"]).ok, true);
  assert.equal(holdVerdict([{ name: "Hold" }]).ok, false);
  assert.equal(holdVerdict(["hold"]).ok, false);
  assert.equal(holdVerdict(["hold"]).evidence, "the `hold` label is set: whoever set it removes it; one brycejmurrin set, only his own click");
});

test("holdVerdict provenance: a hold Bryce set in person stays held when an agent removes it; an agent's hold may be lifted by anyone; Bryce's own removal always lifts", () => {
  const T1 = "2026-11-03T10:00:00Z", T2 = "2026-11-03T11:00:00Z", T3 = "2026-11-03T12:00:00Z";
  const byAgent = holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled", app: APP })]);
  assert.equal(byAgent.ok, false);
  assert.equal(byAgent.evidence, `hold set by brycejmurrin at ${T1} was not removed by brycejmurrin himself (last unlabel: brycejmurrin via app claude at ${T2}): still held until he removes it`);
  const byBryce = holdVerdict([], [ev("hold", T1, { app: APP }), ev("hold", T2, { event: "unlabeled" })]);
  assert.deepEqual(byBryce, { ok: true, evidence: "no `hold` label (last removed by brycejmurrin)" });
  const agentsOwn = holdVerdict([], [ev("hold", T1, { app: APP }), ev("hold", T2, { event: "unlabeled", app: APP })]);
  assert.deepEqual(agentsOwn, { ok: true, evidence: "no `hold` label (last removed by brycejmurrin via app claude)" }, "an agent lifts a hold an agent set");
  assert.equal(holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled", app: APP }), ev("hold", T3, { event: "unlabeled" })]).ok, true, "Bryce's later removal is the newest unlabel");
  assert.equal(holdVerdict([], [ev("hold", T2, { event: "unlabeled", app: APP }), ev("hold", T1)]).ok, false, "created_at orders the events, not the list");
  assert.equal(holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled", actor: "someone-else" })]).ok, false, "another login's removal of Bryce's hold is not his");
  assert.equal(holdVerdict([], [ev("hold", T1, { app: APP }), ev("hold", T2, { event: "unlabeled" }), ev("hold", T3)]).ok, false, "Bryce's hold at T3 has no later unlabel of his own: held (fail closed on a missing event)");
  const T4 = "2026-11-03T13:00:00Z";
  assert.equal(holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled", actor: "x" }), ev("hold", T3, { actor: "x" }), ev("hold", T4, { event: "unlabeled", actor: "x" })]).ok, false,
    "a re-label and unlabel by someone else after an agent's removal does not lift Bryce's hold");
  assert.equal(holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled", app: APP }), ev("hold", T3, { app: APP }), ev("hold", T4, { event: "unlabeled", app: APP })]).ok, false, "the same through the app");
  assert.equal(holdVerdict([], [ev("hold", T1), ev("hold", T2, { event: "unlabeled" }), ev("hold", T3, { app: APP }), ev("hold", T4, { event: "unlabeled", app: APP })]).ok, true, "Bryce lifted his hold; the agent's later hold is the agent's to lift");
  assert.equal(holdVerdict([], [ev("hold", T1), { ...ev("hold", T2, { event: "unlabeled" }), performed_via_github_app: undefined }]).ok, false, "an unlabel without the app field is not his");
  assert.equal(holdVerdict([], [ev("other", T2, { event: "unlabeled", app: APP })]).ok, true, "another label's events do not count");
  assert.equal(holdVerdict(["hold"], [ev("hold", T2, { event: "unlabeled" })]).ok, false, "the label present always holds");
  assert.equal(holdVerdict([], null).ok, true, "no events (pure callers): the label alone decides");
});

test("configVerdict: a diff touching a config path needs `config-ok` last added by Bryce in person; any other diff passes", () => {
  assert.equal(CONFIG_LABEL, "config-ok");
  for (const p of [".claude/hooks/bash-guard.sh", ".claude/settings.json", ".github/workflows/dispatch.yml", ".githooks/pre-commit", "./.claude/hooks/x.py",
    ".claude/settings.local.json", "tools/ci/merge-gate.mjs", "tools/ci/lib/provenance.mjs", ".github/actions/setup/action.yml", ".mcp.json", "tools/hooks/readonly-bash.sh", "tools/mcp/apex-extras.mjs",
    "tools/lib/generated-paths.mjs", "package.json", ".cursor/hooks.json", ".codex/hooks.json", ".claude/agents/worker.md", ".claude/memory/MEMORY.md", ".github/ISSUE_TEMPLATE/task.yml", "tools/lib/cli-args.mjs", "tools/gen/gen-test-groups.mjs"]) assert.equal(isConfigPath(p), true, p);
  for (const p of [".claude/skills/steward/SKILL.md", ".github/labels.json", "js/game.js", ".claude/rules/claude-config.md", "desktop/package.json", "tools/lib/git-run.mjs"]) assert.equal(isConfigPath(p), false, p);
  assert.deepEqual(filePaths([{ filename: "docs/TESTING.md", previous_filename: ".claude/hooks/bash-guard.sh" }, { filename: "js/a.js" }]), ["docs/TESTING.md", ".claude/hooks/bash-guard.sh", "js/a.js"], "a rename counts by both names");
  assert.deepEqual(configFiles(["docs/a.md", ".githooks/pre-push", "js/a.js"]), [".githooks/pre-push"]);
  const T1 = "2026-11-03T10:00:00Z", T2 = "2026-11-03T11:00:00Z";
  assert.deepEqual(configVerdict(["docs/TESTING.md", "js/game.js"], [], null), { ok: true, evidence: "no config path (harness, CI tools, agent config) in the diff (2 file(s))" });
  const files = [".github/workflows/dispatch.yml", "js/game.js"];
  assert.deepEqual(configVerdict(files, [], []), { ok: false, evidence: "needs config-ok from brycejmurrin: the diff edits .github/workflows/dispatch.yml" });
  assert.deepEqual(configVerdict(files, ["config-ok"], []),
    { ok: false, evidence: "needs config-ok from brycejmurrin: the label was found but its label event was not — only his own click, or an agent's (claude app) on routine paths, counts (the diff edits .github/workflows/dispatch.yml)" });
  assert.deepEqual(configVerdict(files, [{ name: "config-ok" }], [ev("config-ok", T1)]), { ok: true, evidence: `config-ok by owner (brycejmurrin) at ${T1} covers .github/workflows/dispatch.yml` });
  assert.equal(configVerdict(files, ["config-ok"], [ev("config-ok", T1), ev("config-ok", T2, { event: "unlabeled" }), ev("config-ok", "2026-11-03T12:00:00Z", { app: APP })]).ok, false, "Bryce's old click does not cover an agent's re-add after his own removal");
  const many = configVerdict([".claude/hooks/a.sh", ".claude/hooks/b.sh", ".claude/hooks/c.sh", ".claude/hooks/d.sh", ".claude/hooks/e.sh"], [], []);
  assert.equal(many.evidence, "needs config-ok from brycejmurrin: the diff edits .claude/hooks/a.sh, .claude/hooks/b.sh, .claude/hooks/c.sh, .claude/hooks/d.sh, …; protected path(s), his own tap only: .claude/hooks/a.sh, .claude/hooks/b.sh, .claude/hooks/c.sh, .claude/hooks/d.sh, …");
  const ok = [ev("config-ok", T1)];
  assert.equal(configVerdict(files, ["config-ok"], ok, "brycejmurrin", { state: "covered", evidence: "x" }).ok, true);
  assert.deepEqual(configVerdict(files, ["config-ok"], ok, "brycejmurrin", { state: "after", evidence: "a push touching .claude/hooks/a.sh came" }),
    { ok: false, evidence: `needs a fresh config-ok: a push touching .claude/hooks/a.sh came after the label at ${T1} (config-ok by owner (brycejmurrin; remove and re-add it)` });
  assert.equal(configVerdict(files, ["config-ok"], ok, "brycejmurrin", { state: "unknown", evidence: "x" }).pending, true);
});

test("configVerdict (#5455): an agent's config-ok covers ROUTINE config paths only; protected paths need Bryce's own tap", () => {
  const T1 = "2026-11-03T10:00:00Z", T2 = "2026-11-03T11:00:00Z", T3 = "2026-11-03T12:00:00Z";
  const L = ["config-ok"];
  const agent = (at, o) => ev("config-ok", at, { app: APP, ...o });
  const routine = [".github/workflows/dispatch.yml", "package.json", "tools/ci/pr-board.mjs", "js/game.js"];
  const prot = [".github/workflows/land.yml", "tools/ci/pr-board.mjs"];
  // 1. Bryce's own tap on a protected diff passes.
  assert.deepEqual(configVerdict(prot, L, [ev("config-ok", T1)]), { ok: true, evidence: `config-ok by owner (brycejmurrin) at ${T1} covers .github/workflows/land.yml, tools/ci/pr-board.mjs` });
  // 2. An agent's label on a protected diff is refused and names the protected paths.
  assert.deepEqual(configVerdict(prot, L, [agent(T1)]),
    { ok: false, evidence: "needs config-ok from brycejmurrin himself: an agent's label (brycejmurrin via app claude) covers routine config paths only, and the diff edits protected path(s) .github/workflows/land.yml" });
  for (const p of ["tools/ci/merge-gate.mjs", "tools/ci/lib/provenance.mjs", "tools/ci/ready-gate.mjs", ".claude/hooks/x.sh", ".claude/settings.json", ".claude/settings.local.json",
    "tools/hooks/readonly-bash.sh", ".githooks/pre-push", ".cursor/hooks.json", ".codex/hooks.json"]) assert.equal(configVerdict([p], L, [agent(T1)]).ok, false, `${p} is protected`);
  assert.equal(configVerdict(["docs/a.md", "x", ".claude/hooks/a.sh"].concat(routine), L, [agent(T1)]).ok, false, "one protected path needs his tap for the whole row");
  // 3. An agent's label on a routine-only diff passes, and says so.
  assert.deepEqual(configVerdict(routine, L, [agent(T1)]),
    { ok: true, evidence: `config-ok by agent (claude app), routine paths only (brycejmurrin via app claude) at ${T1} covers .github/workflows/dispatch.yml, package.json, tools/ci/pr-board.mjs` });
  // D-034 (Bryce 2026-11-18 ~10:33Z "Shrink the list"): ci.yml, pick-tests and preflip-probe are ROUTINE, superseding
  // the 2026-11-11 "Protect ci.yml" call; still config paths, so they still need a config-ok, but an agent's counts.
  for (const p of [".github/workflows/ci.yml", "tools/ci/pick-tests.mjs", "tools/ci/preflip-probe.mjs"]) {
    assert.equal(isConfigPath(p), true, `${p} is still a config path`);
    assert.equal(isProtectedConfigPath(p), false, `${p} is routine (D-034)`);
    assert.deepEqual(configVerdict([p], L, [agent(T1)]),
      { ok: true, evidence: `config-ok by agent (claude app), routine paths only (brycejmurrin via app claude) at ${T1} covers ${p}` });
    assert.equal(configVerdict([p], [], []).ok, false, `${p} with no config-ok at all still fails`);
  }
  // The kept set, exactly: the gate's own modules, land.yml, every host's hooks and settings.
  for (const p of ["tools/ci/merge-gate.mjs", "tools/ci/lib/provenance.mjs", "tools/ci/lib/deploy-tip.mjs", "tools/ci/ready-gate.mjs",
    "tools/ci/github-api.mjs", "tools/ci/github-token.mjs", "tools/gen/gen-test-groups.mjs", "tools/lib/changed-files.mjs",
    "tools/lib/cli-args.mjs", "tools/lib/gate-receipt.mjs", "tools/lib/work-tree-id.mjs", ".github/workflows/land.yml",
    ".claude/hooks/bash-guard.sh", ".claude/settings.json", ".claude/settings.local.json", "tools/hooks/readonly-bash.sh",
    ".githooks/pre-commit", ".cursor/hooks.json", ".codex/hooks.json"]) {
    assert.equal(isProtectedConfigPath(p), true, `${p} stays protected (D-034)`);
    assert.match(configVerdict([p], L, [agent(T1)]).evidence, new RegExp(`^needs config-ok from brycejmurrin himself: .* protected path\\(s\\) ${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  }
  for (const p of ["tools/ci/pr-board.mjs", "tools/ci/tooling-fast.mjs", "tools/ci/sync-pr.mjs", ".github/workflows/dispatch.yml", ".github/workflows/pages.yml"])
    assert.equal(isProtectedConfigPath(p), false, `${p} is routine`);
  for (const p of [".github/workflows/pages.yml", ".claude/agents/worker.md", ".claude/memory/MEMORY.md", ".mcp.json", "tools/mcp/apex-extras.mjs", "tools/lib/generated-paths.mjs", ".github/actions/setup/action.yml", ".github/ISSUE_TEMPLATE/task.yml"])
    assert.equal(configVerdict([p], L, [agent(T1)]).ok, true, `${p} is routine`);
  // 4. An agent's label older than the last config push is refused (the same timing rule as Bryce's).
  const stale = configVerdict(routine, L, [agent(T1)], "brycejmurrin", { state: "after", evidence: "a push touching tools/ci/pr-board.mjs came" });
  assert.equal(stale.ok, false);
  assert.match(stale.evidence, /^needs a fresh config-ok: a push touching tools\/ci\/pr-board\.mjs came after the label at .* by agent \(claude app\), routine paths only/);
  assert.equal(configVerdict(routine, L, [agent(T1)], "brycejmurrin", { state: "unknown", evidence: "x" }).pending, true);
  // 5. Bryce's own unlabel after an agent's label refuses, and voids a later agent re-add until his own.
  assert.equal(configVerdict(routine, [], [agent(T1), ev("config-ok", T2, { event: "unlabeled" })]).ok, false, "label gone");
  const vetoed = configVerdict(routine, L, [agent(T1), ev("config-ok", T2, { event: "unlabeled" }), agent(T3)]);
  assert.equal(vetoed.ok, false);
  assert.match(vetoed.evidence, /he removed it himself at 2026-11-03T11:00:00Z/);
  assert.equal(configVerdict(routine, L, [ev("config-ok", T2, { event: "unlabeled" }), agent(T3), ev("config-ok", T1)]).ok, false, "created_at orders the walk, not the list");
  assert.equal(configVerdict(routine, L, [ev("config-ok", T1, { event: "unlabeled" }), ev("config-ok", T2), agent(T3)]).ok, true, "his own re-add lifts his veto");
  assert.equal(configVerdict(routine, L, [agent(T1), agent(T2, { event: "unlabeled" }), agent(T3)]).ok, true, "an agent's own removal vetoes nothing");
  // 6. An event from any other app slug is refused.
  for (const app of [{ slug: "copilot-swe-agent" }, { slug: "github-actions" }, { slug: "Claude" }, { name: "claude" }, {}])
    assert.equal(configVerdict(routine, L, [ev("config-ok", T1, { app })]).ok, false, JSON.stringify(app));
  assert.equal(configVerdict(routine, L, [ev("config-ok", T1, { app: APP, actor: "someone-else" })]).ok, false, "another login through the claude app");
  // 7. An event with no performed_via_github_app field is refused.
  const { performed_via_github_app: _, ...noField } = ev("config-ok", T1);
  assert.equal(configVerdict(routine, L, [noField]).ok, false);
  assert.equal(configVerdict(prot, L, [noField]).ok, false);
  assert.equal(byAgent(noField), false);
  assert.equal(byAgent(agent(T1)), true);
  assert.equal(byOwner(agent(T1)), false, "byOwner is unchanged: an app event is never the owner's");
  assert.equal(AGENT_APP_SLUG, "claude");
  assert.deepEqual([configLabelKind(ev("config-ok", T1)), configLabelKind(agent(T1)), configLabelKind(agent(T1, { event: "unlabeled" })), configLabelKind(noField)], ["owner", "agent", null, null]);
});

test("PROTECTED_CONFIG_PATH covers every module in the gate's import closure, inside tools/ci/ and outside it (#5467; a module's top level runs at import)", () => {
  const seen = new Set(gateClosure(ROOT));   // the same walk the gate receipt hashes (tools/lib/gate-receipt.mjs)
  assert.ok(seen.has("tools/ci/lib/provenance.mjs"), "provenance is in the closure");
  assert.ok(seen.has("tools/ci/github-api.mjs") && seen.size >= 8, [...seen].join(", "));
  for (const f of ["tools/gen/gen-test-groups.mjs", "tools/lib/cli-args.mjs", "tools/lib/gate-receipt.mjs"]) assert.ok(seen.has(f), `${f} is in the closure`);
  const notConfig = [...seen].filter((f) => !isConfigPath(f));
  assert.deepEqual(notConfig, [], "a gate module a PR could change with no config-ok at all");
  const notProtected = [...seen].filter((f) => !isProtectedConfigPath(f));
  assert.deepEqual(notProtected, [], "a gate module an agent's config-ok could approve");
  for (const f of seen) if (isProtectedConfigPath(f)) assert.equal(isConfigPath(f), true, `${f}: protected implies config`);
  assert.equal(isConfigPath("tools/lib/cli-args.mjs.bak"), false, "anchored: a sibling file is not swept in");
});

test("configPushState: config-ok binds to the PR's own config diff at label time; a push that changes it needs a fresh label", () => {
  const H0 = "0".repeat(40), H1 = "1".repeat(40), H2 = "2".repeat(40);
  const run = (sha, at, pr = 7) => ({ head_sha: sha, created_at: at, pull_requests: [{ number: pr }] });
  // cmp: { [sha]: files | null } for compare/deploy-x...<sha> (null = unreadable).
  const mk = (runs, cmp = {}, noTree = []) => (p) => {
    if (p.startsWith("actions/workflows/ci.yml/runs?event=pull_request&branch=cursor%2Fx")) return { json: { workflow_runs: runs } };
    const m = /^compare\/deploy-x\.\.\.([0-9a-f]{40})$/.exec(p);
    if (m) return cmp[m[1]] ? { json: { files: cmp[m[1]] } } : { error: "HTTP 404" };
    // The recursive tree gives each file's mode (the compare shows none): 100644 unless the fixture row says otherwise.
    const t = /^git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(p);
    if (t) return cmp[t[1]] && !noTree.includes(t[1]) ? { json: { tree: cmp[t[1]].filter((f) => f.status !== "removed").map((f) => ({ path: f.filename, mode: f.mode || "100644" })) } } : { error: "HTTP 404" };
    return { error: `unexpected ${p}` };
  };
  const at = (h) => `2026-11-03T${String(h).padStart(2, "0")}:00:00Z`;
  const q = (runs, cmp, head = H2, extra = {}) => configPushState({ pr: 7, head, headRef: "cursor/x", labelAt: at(10), request: mk(runs, cmp, extra.noTree), base: "deploy-x", ...extra });
  const s = (...a) => q(...a).state;
  const hook = { filename: ".claude/hooks/a.sh", status: "modified", sha: "b1", changes: 2, patch: "@@ -1 +1 @@\n-a\n+b" };
  const js = (sha) => ({ filename: "js/a.js", status: "modified", sha, changes: 1, patch: `@@ -1 +1 @@\n+${sha}` });
  const later = [run(H0, at(8)), run(H2, at(11))];
  assert.equal(s([run(H0, at(8)), run(H2, at(9))]), "covered", "labelled after the head was pushed");
  // Fixture 1: a pure tip merge. The tip's own config files are not in the PR's three-dot diff; the PR's own are byte-identical.
  assert.equal(s(later, { [H0]: [hook, js("j0")], [H2]: [hook, js("j2")] }), "covered", "a sync merge (or a non-config push) keeps the label");
  assert.equal(q(later, { [H0]: [hook], [H2]: [hook] }).evidence, "the PR's own config path diff is unchanged since 00000000 (1 file(s), same blobs, patches and modes)");
  assert.equal(q(later, { [H0]: [hook], [H2]: [hook] }).from, H0, "covered names the head at label time");
  // Fixture 2: the merge's conflict resolution edits the PR's own config file (a new blob).
  assert.equal(s(later, { [H0]: [hook], [H2]: [{ ...hook, sha: "b2", patch: "@@ -1 +1 @@\n-a\n+c" }] }), "after", "a resolution that changes the PR's config file voids it");
  // ... or keeps the PR's blob over a tip that changed the same file (a revert of the tip's change: the patch differs).
  assert.equal(s(later, { [H0]: [hook], [H2]: [{ ...hook, patch: "@@ -1 +1 @@\n-z\n+b" }] }), "after", "the same blob over a different base is a different change");
  // Fixture 3: a second commit by the PR that touches a config path (a new file, a rename, a deletion).
  const p3 = q(later, { [H0]: [hook], [H2]: [hook, { filename: "tools/ci/merge-gate.mjs", status: "modified", sha: "m", changes: 1, patch: "+x" }] });
  assert.equal(p3.state, "after");
  assert.equal(p3.from, H0, "after names the head at label time (the ratchet-raise row reads it)");
  assert.equal(p3.evidence, "a push changing the PR's own config path diff (tools/ci/merge-gate.mjs; 00000000 → 22222222) came");
  assert.equal(s(later, { [H0]: [js("j0")], [H2]: [{ filename: "js/a.js", previous_filename: ".claude/hooks/x.sh", status: "renamed", sha: "r", changes: 0 }] }), "after", "a later rename out of a hook");
  assert.equal(s(later, { [H0]: [hook], [H2]: [] }), "after", "a config change that left the PR's diff is a change too");
  // Fixture 4: an unreadable compare, on either side, waits.
  assert.equal(s(later, { [H2]: [hook] }), "unknown", "compare at label time unreadable");
  assert.equal(s(later, { [H0]: [hook] }), "unknown", "compare at the head unreadable");
  assert.equal(s(later, { [H0]: [{ ...hook, patch: undefined }], [H2]: [hook] }), "unknown", "a config row with changes and no patch cannot be compared");
  // Fixture 5: 300+ files may be truncated: unknown, never after (a large tip merge is not a push).
  const big = Array.from({ length: 300 }, (_, i) => js(`f${i}`));
  const p5 = q(later, { [H0]: [hook], [H2]: [hook, ...big] });
  assert.equal(p5.state, "unknown");
  assert.equal(p5.evidence, "compare deploy-x...22222222 lists 301 files (the API stops at 300)");
  // A mode flip on a file the label already covered (chmod -x disables a hook): same blob and patch, a different change.
  assert.equal(s(later, { [H0]: [hook], [H2]: [{ ...hook, mode: "100755" }] }), "after", "a chmod on the PR's own config file voids it");
  assert.equal(s(later, { [H0]: [hook], [H2]: [hook] }, H2, { noTree: [H2] }), "unknown", "no tree, no modes: waits");
  const gone = { ...hook, status: "removed", patch: "@@ -1 +0,0 @@\n-a" };
  assert.equal(s(later, { [H0]: [gone], [H2]: [gone] }, H2, { noTree: [H0, H2] }), "covered", "a deletion has no mode to read");
  // package.json whose change is only the generated test lists at BOTH heads is skipped; otherwise compared.
  const pkg = (sha) => ({ filename: "package.json", status: "modified", sha, changes: 3, patch: `+${sha}` });
  assert.equal(s(later, { [H0]: [hook, pkg("p0")], [H2]: [hook, pkg("p2")] }, H2, { pkgGeneratedAt: () => true }), "covered", "a regenerated test list is not a config change");
  assert.equal(s(later, { [H0]: [hook, pkg("p0")], [H2]: [hook, pkg("p2")] }, H2, { pkgGeneratedAt: (r) => r === H2 }), "after", "a real package.json change at label time is compared");
  assert.equal(s(later, { [H0]: [hook, pkg("p0")], [H2]: [hook, pkg("p2")] }), "after");
  assert.equal(s([run(H2, at(11))]), "after", "no run before the label");
  assert.equal(s([run(H0, at(8)), run(H2, at(9), 99)]), "unknown", "another PR's run on the head does not date this PR's push");
  assert.equal(s([run(H0, at(8)), run(H1, at(9))]), "unknown", "no run on the head yet");
  // D-045: a credited head has no run of its own yet, so its push time is unknown; the own config diff decides.
  assert.equal(s([run(H0, at(8))], { [H0]: [hook], [H2]: [hook] }, H2, { credited: H0 }), "covered", "a credited clean sync keeps the label");
  assert.equal(s([run(H0, at(8))], { [H0]: [hook], [H2]: [{ ...hook, sha: "b9", patch: "@@ -1 +1 @@\n-a\n+z" }] }, H2, { credited: H0 }), "after", "credit never loosens: a changed own config diff still needs a fresh label");
  assert.equal(s([run(H2, at(8)), run(H2, at(11))]), "covered", "a re-run on the labelled head dates it by its first run");
});

test("configPushState on real git (#5432): only a merge that adds nothing but the tip's own commits keeps the click", () => {
  // The fake API answers compare/<base>...<sha> and git/trees/<sha> from a real repository, shaped like GitHub's
  // (three-dot: merge base → sha; files with status, blob sha, patch), so each case is a real merge topology.
  const T = scratch("cfg-sync-");
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.fileMode=true", ...a], { cwd: T, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.replace(/\n$/, ""); };
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(T, file)), { recursive: true }); fs.writeFileSync(path.join(T, file), text); };
  const body = (tag) => Array.from({ length: 30 }, (_, i) => `${tag} line ${i}\n`).join("");
  const edit = (file, line, text) => { const l = fs.readFileSync(path.join(T, file), "utf8").split("\n"); l[line] = text; put(file, l.join("\n")); };
  const commit = (msg) => { git("add", "-A"); git("commit", "-q", "-m", msg); return git("rev-parse", "HEAD"); };
  try {
    git("init", "-q", "-b", "deploy-x");
    for (const f of [".github/workflows/land.yml", "tools/ci/merge-gate.mjs", "tools/ci/ready-gate.mjs", ".githooks/pre-push", "docs/PHYSICS.md"]) put(f, body(f));
    fs.chmodSync(path.join(T, ".githooks/pre-push"), 0o755);
    commit("base");
    // The PR: its own edits to a gate module and a git hook. H0 is the head Bryce's click saw.
    git("checkout", "-q", "-b", "pr");
    edit("tools/ci/merge-gate.mjs", 3, "the PR's change"); edit(".githooks/pre-push", 3, "the PR's hook change");
    const H0 = commit("pr: own config edits");
    // The tip moves: T1 changes protected files the PR does not touch; T2 (later) changes the PR's own file elsewhere.
    git("checkout", "-q", "deploy-x");
    edit("tools/ci/ready-gate.mjs", 5, "tip T1"); edit(".github/workflows/land.yml", 5, "tip T1"); edit("docs/PHYSICS.md", 5, "tip T1");
    const T1 = commit("tip T1");
    edit("tools/ci/merge-gate.mjs", 25, "tip T2"); edit("tools/ci/ready-gate.mjs", 9, "tip T2");
    const T2 = commit("tip T2");
    /** A head built from H0: merge `tip` (unless null), let `hand` change the tree inside the merge commit, then `after`. */
    const head = (name, tip, hand = null, after = null) => {
      git("checkout", "-q", "-b", name, H0);
      if (tip) { git("merge", "-q", "--no-ff", "--no-commit", tip); if (hand) hand(); commit(`sync ${name}`); }
      if (after) { after(); commit(`later ${name}`); }
      return git("rev-parse", "HEAD");
    };
    const request = (runsHead) => (p) => {
      if (p.startsWith("actions/workflows/ci.yml/runs?")) return { json: { workflow_runs: [
        { head_sha: H0, created_at: "2026-11-03T08:00:00Z", pull_requests: [{ number: 7 }] },
        { head_sha: runsHead, created_at: "2026-11-03T11:00:00Z", pull_requests: [{ number: 7 }] }] } };
      const c = /^compare\/deploy-x\.\.\.([0-9a-f]{40})$/.exec(p);
      if (c) {
        const mb = git("merge-base", "deploy-x", c[1]);
        const files = git("diff", "--no-renames", "--name-status", mb, c[1]).split("\n").filter(Boolean).map((l) => {
          const [st, filename] = l.split("\t");
          const raw = git("diff", "--no-renames", mb, c[1], "--", filename);
          const patch = raw.includes("\n@@") ? raw.slice(raw.indexOf("\n@@") + 1) : undefined;
          return { filename, status: { A: "added", M: "modified", D: "removed" }[st], sha: st === "D" ? git("rev-parse", `${mb}:${filename}`) : git("rev-parse", `${c[1]}:${filename}`),
            changes: patch ? patch.split("\n").filter((x) => (x[0] === "+" || x[0] === "-")).length : 0, patch };
        });
        return { json: { merge_base_commit: { sha: mb }, files } };
      }
      const k = /^contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(p);
      if (k) {
        const r = spawnSync("git", ["show", `${k[2]}:${decodeURIComponent(k[1])}`], { cwd: T });
        return r.status === 0 ? { json: { encoding: "base64", content: r.stdout.toString("base64") } } : { error: "HTTP 404" };
      }
      const t = /^git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(p);
      if (t) return { json: { truncated: false, tree: git("ls-tree", "-r", t[1]).split("\n").map((l) => { const [meta, file] = l.split("\t"); return { path: file, mode: meta.split(" ")[0] }; }) } };
      return { error: `unexpected ${p}` };
    };
    const state = (h) => { const r = configPushState({ pr: 7, head: h, headRef: "pr", labelAt: "2026-11-03T10:00:00Z", request: request(h), base: "deploy-x" }); return r.state === "after" ? `after: ${r.evidence.slice(r.evidence.indexOf("(") + 1, r.evidence.indexOf(";"))}` : r.state; };
    // KEPT: nothing but the tip's own commits reached the config paths (the tip has since moved on to T2).
    assert.equal(state(head("pure", T1)), "covered", "a pure sync brings the tip's land.yml and ready-gate.mjs and keeps the click");
    assert.equal(state(head("js-only", T1, null, () => edit("docs/PHYSICS.md", 9, "pr later"))), "covered", "a sync plus a non-config commit keeps it");
    // VOIDED: the same sync merge, with one more thing in it.
    assert.equal(state(head("hand-tip-file", T1, () => edit(".github/workflows/land.yml", 12, "by hand"))), "after: .github/workflows/land.yml", "a hand edit inside the merge, to a protected file the tip also changed");
    assert.equal(state(head("hand-new-file", T1, () => put(".claude/hooks/new.sh", "exit 0\n"))), "after: .claude/hooks/new.sh", "a protected file added inside the merge");
    assert.equal(state(head("hand-own-file", T1, () => edit("tools/ci/merge-gate.mjs", 12, "by hand"))), "after: tools/ci/merge-gate.mjs", "a hand edit inside the merge, to the PR's own config file");
    assert.equal(state(head("drop-tip", T1, () => git("checkout", H0, "--", "tools/ci/ready-gate.mjs"))), "after: tools/ci/ready-gate.mjs", "a merge that drops the tip's change to a protected file");
    assert.equal(state(head("hand-delete", T1, () => fs.rmSync(path.join(T, ".github/workflows/land.yml")))), "after: .github/workflows/land.yml", "a protected file deleted inside the merge");
    assert.equal(state(head("chmod", T1, null, () => fs.chmodSync(path.join(T, ".githooks/pre-push"), 0o644))), "after: .githooks/pre-push", "a later chmod -x on the PR's own hook (same blob, same patch)");
    assert.equal(state(head("later-config", T1, null, () => edit("tools/ci/ready-gate.mjs", 20, "pr later"))), "after: tools/ci/ready-gate.mjs", "a later commit of the PR to a config path");
    assert.equal(state(head("no-sync-config", null, null, () => edit("tools/ci/merge-gate.mjs", 12, "pr later"))), "after: tools/ci/merge-gate.mjs", "the same without any sync");
    // #6045 defect A (#6036, #6003, #5296 on 2026-11-21): the tip ALSO changed the PR's own config file (T2, another
    // region, a clean auto-merge). The PR's own hunks are byte-identical, so the click holds; it used to be asked again.
    const tipInOwn = head("tip-in-own-file", T2);
    assert.equal(state(tipInOwn), "covered", "a pure sync whose tip also edited the PR's own config file keeps the click");
    assert.match(configPushState({ pr: 7, head: tipInOwn, headRef: "pr", labelAt: "2026-11-03T10:00:00Z", request: request(tipInOwn), base: "deploy-x" }).evidence,
      /1 moved by the tip only \(tools\/ci\/merge-gate\.mjs: same hunks, one place each on [0-9a-f]{8}\)/);
    // ... and everything else still voids it, the same sync included.
    assert.equal(state(head("tip-own-hand", T2, () => edit("tools/ci/merge-gate.mjs", 12, "by hand"))), "after: tools/ci/merge-gate.mjs", "a hand edit inside that sync merge, to the PR's own file");
    assert.equal(state(head("tip-own-resolve", T2, () => edit("tools/ci/merge-gate.mjs", 25, "resolved by hand"))), "after: tools/ci/merge-gate.mjs", "a merge that rewrites the tip's own line in the PR's file");
    assert.equal(state(head("tip-own-later", T2, null, () => edit("tools/ci/merge-gate.mjs", 3, "the PR's change, v2"))), "after: tools/ci/merge-gate.mjs", "a new own commit after the sync");
    assert.equal(state(head("tip-own-other", T2, null, () => edit(".githooks/pre-push", 20, "pr later"))), "after: .githooks/pre-push", "a new own commit to another config file after the sync");
    assert.equal(state(head("tip-own-drop", T2, () => git("checkout", H0, "--", "tools/ci/merge-gate.mjs"))), "after: tools/ci/merge-gate.mjs", "a merge that drops the tip's change to the PR's own file");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("configPushState (#6045 A): a tip edit beside the PR's hunk, or a hunk that could sit in two places, still voids the click", () => {
  const T = scratch("cfg-near-");
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: T, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.replace(/\n$/, ""); };
  const F = "tools/ci/merge-gate.mjs";
  const put = (text) => { fs.mkdirSync(path.join(T, "tools/ci"), { recursive: true }); fs.writeFileSync(path.join(T, F), text); };
  const lines = () => fs.readFileSync(path.join(T, F), "utf8").split("\n");
  const edit = (i, text) => { const l = lines(); l[i] = text; put(l.join("\n")); };
  const commit = (m) => { git("add", "-A"); git("commit", "-q", "-m", m); return git("rev-parse", "HEAD"); };
  const request = (h, H0) => (p) => {
    if (p.startsWith("actions/workflows/ci.yml/runs?")) return { json: { workflow_runs: [
      { head_sha: H0, created_at: "2026-11-03T08:00:00Z", pull_requests: [{ number: 7 }] },
      { head_sha: h, created_at: "2026-11-03T11:00:00Z", pull_requests: [{ number: 7 }] }] } };
    const c = /^compare\/deploy-x\.\.\.([0-9a-f]{40})$/.exec(p);
    if (c) {
      const mb = git("merge-base", "deploy-x", c[1]);
      const raw = git("diff", mb, c[1], "--", F);
      const patch = raw.slice(raw.indexOf("\n@@") + 1);
      return { json: { merge_base_commit: { sha: mb }, files: [{ filename: F, status: "modified", sha: git("rev-parse", `${c[1]}:${F}`), changes: 2, patch }] } };
    }
    const k = /^contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(p);
    if (k) return { json: { encoding: "base64", content: Buffer.from(git("show", `${k[2]}:${decodeURIComponent(k[1])}`) + "\n").toString("base64") } };
    const t = /^git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(p);
    if (t) return { json: { truncated: false, tree: [{ path: F, mode: "100644" }] } };
    return { error: `unexpected ${p}` };
  };
  const state = (h, H0) => configPushState({ pr: 7, head: h, headRef: "pr", labelAt: "2026-11-03T10:00:00Z", request: request(h, H0), base: "deploy-x" }).state;
  try {
    // Lines 10-16 and 30-36 are the same seven lines: a hunk whose old side is that block could sit in either place.
    const block = Array.from({ length: 7 }, (_, i) => `dup ${i}`);
    put([...Array.from({ length: 10 }, (_, i) => `a ${i}`), ...block, ...Array.from({ length: 13 }, (_, i) => `b ${i}`), ...block, ...Array.from({ length: 20 }, (_, i) => `c ${i}`)].join("\n") + "\n");
    git("init", "-q", "-b", "deploy-x"); commit("base");
    git("checkout", "-q", "-b", "pr"); edit(13, "the PR's change"); const H0 = commit("pr");
    const sync = (name, tipEdit) => {
      git("checkout", "-q", "deploy-x"); git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "HEAD")); tipEdit(); const tip = commit(`tip ${name}`);
      git("checkout", "-q", "-b", name, H0); git("merge", "-q", "--no-ff", "-m", `sync ${name}`, tip); return git("rev-parse", "HEAD");
    };
    // The PR edits line 13, the middle of the first block: its hunk's old side (lines 10-16) IS the block, which also
    // sits at 30-36. A tip edit far away keeps the hunk bodies, but the hunk has two places: asked again, never guessed.
    assert.equal(state(sync("far-dup", () => edit(55, "tip far")), H0), "after", "a hunk whose old side sits twice in the tip's file");
    // The control: the tip removes the second copy far from the hunk, so the same hunk has one place: kept.
    assert.equal(state(sync("far-unique", () => edit(33, "tip far, unique now")), H0), "covered", "the same sync with the hunk placed once");
    // A tip edit two lines from the PR's change lands inside its hunk's context: different hunk bodies.
    assert.equal(state(sync("near", () => edit(11, "tip near")), H0), "after", "a tip edit inside the hunk's context");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("planRow: open items refuse, a `land:` item is exempt, no Plan fails except on a fold bot's PR", () => {
  assert.equal(planRow("## Plan\n- [x] done\n- [ ] land: flip ready, add `land`\n").ok, true);
  const open = planRow("## Plan\n- [x] done\n- [ ] write the test\n- [ ] READY to ORCH A\n");
  assert.equal(open.ok, false);
  assert.ok(open.evidence.includes("1 of 3") && open.evidence.includes('"write the test"'), "an older `READY to` item is still exempt: " + open.evidence);
  assert.equal(planRow("## Goal\nx\n").ok, false, "an agent PR carries a Plan (skill steward §Open)");
  assert.equal(planRow("", "brycejmurrin").ok, false);
  assert.deepEqual(planRow("fold", "github-actions[bot]"), { ok: true, evidence: "no ## Plan checklist in the body (a fold bot's PR)" });
});

test("#5404: an open `**now:**` item still refuses the plan row (no exemption), and the refusal names the cure", () => {
  // PR #5368 at f2f03ea: refused on "1 of 10 Plan item(s) open: **now:** ready CI on f2f03ea; the gate re-decides".
  const r = planRow("## Plan\n- [x] a\n- [ ] **now:** ready CI on f2f03ea; the gate re-decides\n- [ ] land: add `land`\n");
  assert.equal(r.ok, false, "option (a): the gate is unchanged, a `now:` item is open");
  assert.equal(r.evidence.split("; ").at(-1), "the `**now:**` item counts: at the ready flip tick it with its evidence, or move what is left of it into the `land:` item (skill steward §Land)");
  // The cure passes: what is left lives in the gate-exempt land item.
  assert.equal(planRow("## Plan\n- [x] a\n- [ ] land: ready CI on f2f03ea; the gate re-decides, then `land`\n").ok, true);
  // No `now:` among the open items: no hint.
  assert.equal(planRow("## Plan\n- [ ] write the test\n").evidence, '1 of 1 Plan item(s) open: "write the test" — tick each with its evidence or strike it with why');
});

test("ciVerdict: the required check-run on the head, newest attempt, success only", () => {
  assert.equal(REQUIRED_CHECK, "CI");
  assert.equal(ciVerdict([]).ok, false);
  assert.equal(ciVerdict([{ id: 1, name: "CI (draft fast tier)", status: "completed", conclusion: "success" }]).ok, false);
  assert.equal(ciVerdict([{ id: 1, name: "CI", app: GHA, status: "in_progress" }]).ok, false);
  assert.equal(ciVerdict([{ id: 1, name: "CI", app: GHA, status: "completed", conclusion: "failure" }, { id: 2, name: "CI", app: GHA, status: "completed", conclusion: "success" }]).ok, true, "newest attempt wins");
  assert.equal(ciVerdict([{ id: 2, name: "CI", app: GHA, status: "completed", conclusion: "success" }, { id: 3, name: "CI", app: GHA, status: "completed", conclusion: "failure" }]).ok, false);
});

// The assert-match ratchet counts the literal text of the pin, so the fixtures spell it from parts.
const PIN = ["assert", "match"].join(".");
const OVER = "over a ratchet on the merge result: ";
const NEVER_RAISE = " — convert the pins or extract, never raise the ceiling for someone else's overage";

test("ratchetsOnMerge: every count check runs on the merge result against the tip; an overage names its sites; a check that cannot run fails", () => {
  const out = (status, stdout = "", extra = {}) => ({ status, stdout, stderr: "", ...extra });
  const seen = [];
  const runWith = (byScript) => (cmd, argv, o) => { seen.push([argv, o.env]); return byScript[argv[0] === "--test" ? argv[1] : "ratchets"] || byScript.tests; };
  assert.deepEqual(ratchetsOnMerge({ run: runWith({ ratchets: out(0), tests: out(0) }) }), { ok: true, evidence: "ratchets.mjs and the whole-tree count tests hold on the merge result" });
  assert.deepEqual(seen.map(([a]) => a.at(-1)), ["tools/check/ratchets.mjs", ...["assert-match-ratchet", "source-pin-hygiene", "vm-filename-lint", "test-groups", "docs-integrity", "output-surface"].map((f) => `tests/unit/${f}.test.mjs`)]);
  assert.ok(seen.every(([, env]) => env.APEX_RATCHET_BASE_REF === "HEAD" && !("NODE_TEST_CONTEXT" in env) && !("APEX_RATCHET_ABSOLUTE" in env)));
  const pinFail = out(1, `error: '7317 ${PIN} sites (ceiling 7316) — convert a source pin'`);
  const both = ratchetsOnMerge({ run: runWith({ ratchets: out(1, "css/hud.css codeLines 2300 > 2279"), tests: out(0), "tests/unit/assert-match-ratchet.test.mjs": pinFail }) });
  assert.equal(both.evidence, `${OVER}ratchets.mjs: css/hud.css codeLines 2300 > 2279; assert-match ceiling: 7317 ${PIN} sites (ceiling 7316)${NEVER_RAISE}`, "both overages, not just the first");
  assert.deepEqual(ratchetsOnMerge({ run: runWith({ ratchets: out(null, "", { error: new Error("spawn ENOENT") }), tests: out(0) }) }), { ok: false, evidence: `${OVER}ratchets.mjs: spawn ENOENT${NEVER_RAISE}` });
});

test("two PRs each at the assert-match ceiling alone are over it on the merge result (#3236 + #3237, 2026-10-20)", () => {
  const T = scratch("merge-gate-shape-");
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const pins = (n) => Array.from({ length: n }, () => `${PIN}(a, /b/);`).join("\n") + "\n";
  try {
    const remote = path.join(T, "remote.git"), W = path.join(T, "w");
    git(T, "init", "-q", "--bare", remote); git(T, "clone", "-q", remote, W); git(W, "checkout", "-q", "-b", "deploy-x");
    const UNIT = "tests/unit";   // built, not spelled: the path-reference lint reads no phantom file
    for (const rel of [`${UNIT}/assert-match-ratchet.test.mjs`, "tools/check/ratchets.mjs"]) write(W, rel, fs.readFileSync(path.join(ROOT, rel), "utf8"));
    write(W, "tests/data/ratchets.json", JSON.stringify({ files: {}, tree: { assertPins: 3 } }) + "\n");
    write(W, `${UNIT}/base.test.mjs`, pins(2));
    // This fixture isolates ratchet composition; a scenery catalog build that succeeds stands in for the preceding gen row.
    write(W, "tools/gen/ensure-built.mjs", "process.exit(0);\n");
    git(W, "add", "-A"); git(W, "commit", "-q", "-m", "base: 2 pins, ceiling 3"); git(W, "push", "-q", "origin", "deploy-x");
    for (const [name, file] of [["pr1", "one.test.mjs"], ["pr2", "two.test.mjs"]]) {   // each adds one pin: 3 of 3 alone
      git(W, "checkout", "-q", "-b", name, "deploy-x"); write(W, `${UNIT}/${file}`, pins(1));
      git(W, "add", "-A"); git(W, "commit", "-q", "-m", `${name}: one pin`); git(W, "push", "-q", "origin", name);
    }
    const head2 = git(W, "rev-parse", "pr2");
    const gate = () => localMergeGenCheck({ pr: 2, head: head2, headRef: "pr2", cwd: W, base: "deploy-x",
      run: (cmd, argv, o) => (cmd === "npm" || (argv[0] === "--test" && !argv[1].endsWith("assert-match-ratchet.test.mjs")) ? { status: 0, stdout: "", stderr: "" } : spawnSync(cmd, argv, o)) });
    const alone = gate();
    assert.equal(alone.ok && alone.ratchets.ok, true, `pr2 alone is at the ceiling, not over it: ${alone.evidence} / ${alone.ratchets?.evidence}`);
    git(W, "checkout", "-q", "deploy-x"); git(W, "merge", "-q", "--no-ff", "-m", "merge pr1", "pr1"); git(W, "push", "-q", "origin", "deploy-x");
    const together = gate();
    assert.equal(together.ok, true, "the merge and gen:check are fine: only the ratchet row sees the overage");
    assert.equal(together.ratchets.ok, false, "pr2 adds the 4th pin onto a tip already at 3");
    assert.ok(/assert-match ceiling: 4 pin-shaped asserts \(ceiling 3; base 3\/3\)/.test(together.ratchets.evidence), together.ratchets.evidence);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("localMergeGenCheck: a gen:check failure and a conflict each return the fetched tip with the refusal (2026-10-27 23:20Z)", () => {
  const T = scratch("merge-gate-tip-");
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  try {
    const remote = path.join(T, "remote.git"), W = path.join(T, "w");
    git(T, "init", "-q", "--bare", remote); git(T, "clone", "-q", remote, W); git(W, "checkout", "-q", "-b", "deploy-x");
    write(W, "docs/a.md", "base\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "base"); git(W, "push", "-q", "origin", "deploy-x");
    git(W, "checkout", "-q", "-b", "pr", "deploy-x"); write(W, "docs/a.md", "pr\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "the PR"); git(W, "push", "-q", "origin", "pr");
    const head = git(W, "rev-parse", "pr"), tip = git(W, "rev-parse", "deploy-x");
    const gate = (run) => localMergeGenCheck({ pr: 3, head, headRef: "pr", cwd: W, base: "deploy-x", run, ratchets: () => assert.fail("no ratchets after a refusal") });
    const gen = gate((cmd) => (cmd === "npm" ? { status: 1, stdout: "docs/agent-index.json is stale: run npm run gen", stderr: "" } : assert.fail(`unexpected ${cmd}`)));
    assert.equal(gen.ok, false);
    assert.equal(gen.error, undefined, "a refusal, not a git error");
    assert.equal(gen.tip, tip, "the tip is known once fetched: land.yml compares it with the deploy tip at post time");
    assert.ok(gen.evidence.startsWith(`gen:check fails on the merge onto ${tip.slice(0, 8)}: docs/agent-index.json is stale`), gen.evidence);
    git(W, "checkout", "-q", "deploy-x"); write(W, "docs/a.md", "tip\n"); git(W, "add", "docs/a.md"); git(W, "commit", "-q", "-m", "tip edits the same line"); git(W, "push", "-q", "origin", "deploy-x");
    const moved = git(W, "rev-parse", "deploy-x");
    const conflict = gate(() => assert.fail("gen:check never runs on a conflict"));
    assert.equal(conflict.ok, false);
    assert.equal(conflict.tip, moved);
    assert.ok(conflict.evidence.startsWith(`conflicts with the current tip ${moved.slice(0, 8)}: docs/a.md`), conflict.evidence);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("localMergeGenCheck: a merge that fails without a conflict is a git ERROR (exit 1, will retry), never a refusal; a content merge of a file both sides changed lands in the worktree with MERGE_HEAD (#8501)", () => {
  const T = scratch("merge-gate-lazy-");
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const lines = (edit = {}) => Array.from({ length: 40 }, (_, i) => edit[i + 1] || `line ${i + 1}`).join("\n") + "\n";
  try {
    const remote = path.join(T, "remote.git"), W = path.join(T, "w");
    git(T, "init", "-q", "--bare", remote); git(T, "clone", "-q", remote, W); git(W, "checkout", "-q", "-b", "deploy-x");
    write(W, "docs/a.md", lines()); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "base"); git(W, "push", "-q", "origin", "deploy-x");
    git(W, "checkout", "-q", "-b", "pr", "deploy-x"); write(W, "docs/a.md", lines({ 2: "the PR's line" })); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "the PR"); git(W, "push", "-q", "origin", "pr");
    git(W, "checkout", "-q", "deploy-x"); write(W, "docs/a.md", lines({ 38: "the tip's line" })); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "the tip edits the same file"); git(W, "push", "-q", "origin", "deploy-x");
    const head = git(W, "rev-parse", "pr"), tip = git(W, "rev-parse", "deploy-x");
    // The gate's own runner shape ({ status, stdout, stderr }, never a throw): gitIn() throws, so it cannot stand in.
    const real = (args, cwd, extra = {}) => { const r = spawnSync("git", args, { cwd, encoding: "utf8", ...extra }); return r; };
    const calls = [];
    const gate = (gitRun, run = () => assert.fail("nothing runs after a git error")) => localMergeGenCheck({ pr: 5, head, headRef: "pr", cwd: W, base: "deploy-x", run, ratchets: () => ({ ok: true, evidence: "hold" }),
      gitRun: (args, cwd, extra) => { calls.push(args[0]); return gitRun(args, cwd, extra); } });
    // The land-gate leg's failure (#8432, land.yml job 144607648091): git exits 128 with no conflicted path.
    const NOT_OUR_REF = "fatal: remote error: upload-pack: not our ref 3f94272fc4e7518b04e09eadc3a367a4d6774f3f";
    for (const [step, want] of [["merge-tree", `merge onto ${tip.slice(0, 8)} failed (merge-tree): ${NOT_OUR_REF}`], ["read-tree", `merge onto ${tip.slice(0, 8)} failed (read-tree): ${NOT_OUR_REF}`]]) {
      const broke = gate((args, cwd, extra) => (args[0] === step ? { status: 128, stdout: "", stderr: `${NOT_OUR_REF}\nfatal: could not fetch 3f94272f from promisor remote\n` } : real(args, cwd, extra)));
      assert.deepEqual(broke, { ok: false, evidence: want, tip, error: true }, `${step}: an error row, as "worktree add failed" is`);
      assert.equal(git(W, "worktree", "list").split("\n").length, 1, `${step}: the throw-away worktree is removed`);
    }
    // exit 1 with no file named is not a conflict git reported: an error too, never the "conflicts with" refusal
    assert.equal(gate((args, cwd, extra) => (args[0] === "merge-tree" ? { status: 1, stdout: "", stderr: "" } : real(args, cwd, extra))).error, true);
    // evaluate turns the error row into { error } (main: exit 1, land.yml "error, will retry"), not a gen=FAIL row
    const f = fakes();
    const v = evaluate({ pr: 7, ...f.deps, localMerge: () => ({ ok: false, evidence: `merge onto ${tip.slice(0, 8)} failed (merge-tree): ${NOT_OUR_REF}`, tip, error: true }) });
    assert.deepEqual(v, { error: `merge onto ${tip.slice(0, 8)} failed (merge-tree): ${NOT_OUR_REF}` });
    // The clean path: both sides' edits to the one file are in the worktree, staged against the tip, MERGE_HEAD the head.
    calls.length = 0;
    let seen = null;
    const ok = gate(real, (cmd, argv, o) => {
      if (cmd === "npm") seen = { text: fs.readFileSync(path.join(o.cwd, "docs/a.md"), "utf8"), mergeHead: git(o.cwd, "rev-parse", "MERGE_HEAD"), headAt: git(o.cwd, "rev-parse", "HEAD"), staged: git(o.cwd, "diff", "--cached", "--name-only"), dirty: git(o.cwd, "diff", "--name-only") };
      return { status: 0, stdout: "", stderr: "" };
    });
    assert.equal(ok.ok, true, ok.evidence);
    assert.equal(ok.evidence, `merges clean onto ${tip.slice(0, 8)}; gen:check and scenery catalog build 0`);
    assert.deepEqual(seen, { text: lines({ 2: "the PR's line", 38: "the tip's line" }), mergeHead: head, headAt: tip, staged: "docs/a.md", dirty: "" });
    assert.deepEqual(calls, ["merge-tree", "read-tree", "rev-parse", "rev-parse"], "the merge is computed on objects (no `git merge`: no lazy fetch of its own result), then checked out; MERGE_HEAD is written as a file (git 2.56 refuses `update-ref MERGE_HEAD`)");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("localMergeGenCheck: two gates on one PR at once each merge in their own worktree and both finish (#6494)", () => {
  const T = scratch("merge-gate-race-");
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  try {
    const remote = path.join(T, "remote.git"), W = path.join(T, "w");
    git(T, "init", "-q", "--bare", remote); git(T, "clone", "-q", remote, W); git(W, "checkout", "-q", "-b", "deploy-x");
    write(W, "docs/a.md", "base\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "base"); git(W, "push", "-q", "origin", "deploy-x");
    const B = ["docs", "b.md"].join("/");   // built, not spelled: the path-reference lint reads no phantom file
    git(W, "checkout", "-q", "-b", "pr", "deploy-x"); write(W, B, "pr\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "the PR"); git(W, "push", "-q", "origin", "pr");
    const head = git(W, "rev-parse", "pr");
    const seen = { A: [], B: [] }, steps = [];
    let inner = null;
    const ok = { ok: true, evidence: "hold" };
    const gate = (who, runId, nest) => localMergeGenCheck({ pr: 4, head, headRef: "pr", cwd: W, base: "deploy-x", runId, ratchets: () => ok, progress: (m) => steps.push(`${who}: ${m}`),
      run: (cmd, argv, o) => {
        seen[who].push({ cmd, cwd: o.cwd, merged: fs.existsSync(path.join(o.cwd, B)) });
        if (nest && cmd === "npm") inner = gate("B", `${process.pid}-bbbbbb`, false);   // B runs whole while A sits in gen:check
        return { status: 0, stdout: "", stderr: "" };
      } });
    const outer = gate("A", `${process.pid}-aaaaaa`, true);
    assert.equal(inner?.ok, true, `the inner gate finishes: ${inner?.evidence}`);
    assert.equal(outer.ok, true, `the outer gate finishes: ${outer.evidence}`);
    assert.notEqual(seen.A[0].cwd, seen.B[0].cwd, "a worktree per run, not per PR");
    assert.ok([...seen.A, ...seen.B].every((s) => s.merged), "neither run's merge was removed under it (the catalog step ran on a live tree)");
    assert.equal(git(W, "worktree", "list").split("\n").length, 1, "each owner removed and pruned its own");
    assert.deepEqual(steps.filter((l) => l.startsWith("A: ")).map((l) => l.split(" ")[1]), ["fetched;", "gen:check", "scenery", "ratchets"], "progress per step (no retest without a green CI run)");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("main: progress lines go to the note sink while it runs, never on the `= ` lines land.yml greps (#6494)", () => {
  const f = fakes();
  const logs = [], notes = [];
  let t = 1_000;
  const localMerge = (a) => { a.progress?.("gen:check on the merge result"); return f.deps.localMerge(a); };
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], { ...f.deps, localMerge, log: (l) => logs.push(l), note: (l) => notes.push(l), now: () => (t += 500) }), 0);
  assert.ok(notes.length >= 4, notes.join("\n"));
  assert.ok(notes.every((l) => l.startsWith("· merge-gate +") && !l.startsWith("= ")), notes.join("\n"));
  assert.equal(notes[0], "· merge-gate +0.5s PR #7: reading GitHub");
  assert.ok(notes.some((l) => /base row: ok$/.test(l)) && notes.some((l) => l.endsWith("gen:check on the merge result")), notes.join("\n"));
  assert.ok(logs.every((l) => l.startsWith("= ")), "stdout keeps only rows");
  assert.equal(progressLine(163_000, "x"), "· merge-gate +163.0s x");
});

/** A fake GitHub plus fake merge for the evaluator; `pull`, `checks`, `events` and `files` are mutable per case. */
function fakes() {
  const pull = { ...ciSubject(), state: "open", draft: false, labels: [], user: { login: "brycejmurrin" }, body: "## Plan\n- [x] done\n- [ ] land: flip + label\n" };
  const prRuns = [{ head_sha: HEAD, created_at: "2026-11-03T09:00:00Z", pull_requests: [{ number: 7 }] }];
  const runs = [workflowRun(pull)];
  const checks = [{ id: 1, name: "Structural guards", status: "completed", conclusion: "success" }, workflowCheck(runs[0])];
  const events = [], comments = [], files = [{ filename: "js/game.js" }, { filename: "docs/TESTING.md" }];
  const calls = [];
  // The CI run's newest-attempt jobs (D-061 trainDeferral): no deferral step unless a case adds one.
  const ciJobs = [];
  // The deploy tip's newest completed pages.yml run (the base row, #5425): green unless a case says otherwise.
  const pages = { runs: [{ ...OWN_PAGES, id: 800, head_sha: TIP, status: "completed", conclusion: "success" }], jobs: [] };
  // The fixer's proof (compare <red commit>...<head>): the head does not contain the red commit unless a case says so.
  const compare = { status: "diverged", error: null }, compared = [];
  const request = (p) => {
    if (p === "pulls/7") return { json: pull };
    if (p.startsWith("actions/workflows/pages.yml/runs?branch=deploy-x&status=completed")) return { json: { workflow_runs: pages.runs } };
    if (p.startsWith(`actions/runs/${pages.runs[0]?.id}/jobs?filter=latest`)) return { json: { jobs: pages.jobs } };
    if (p === `compare/${pages.runs[0]?.head_sha}...${HEAD}` || p === `compare/${TIP}...${HEAD}`) { compared.push(p); return compare.error ? { error: compare.error } : { json: { status: compare.status } }; }
    if (p.startsWith("issues/7/events")) return { json: events };
    if (p.startsWith("issues/7/comments")) return { json: comments };   // gate provenance: the corroboration read
    if (p === "issues/7") return { json: { created_at: "2026-11-01T00:00:00Z", performed_via_github_app: null } };
    if (p.startsWith("pulls/7/files")) return { json: files };
    if (p === "branches/deploy-x") return { json: { commit: { sha: TIP } } };
    if (p.startsWith("commits/") || /^check-suites\/\d+\/check-runs/.test(p)) return { json: { check_runs: checks, total_count: checks.length } };
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${HEAD}`)) return { json: { workflow_runs: runs, total_count: runs.length } };
    if (p.startsWith("actions/workflows/ci.yml/runs?event=pull_request&branch=cursor%2Fx")) return { json: { workflow_runs: prRuns } };
    if (/^actions\/runs\/\d+\/jobs\?filter=latest/.test(p)) return { json: { jobs: ciJobs } };
    return { error: `unexpected ${p}` };
  };
  const localMerge = (a) => { calls.push(a); return { ok: true, evidence: "merges clean", tip: TIP, ratchets: { ok: true, evidence: "hold" }, retest: a.ciAt === null ? null : { ok: true, evidence: "no tip merge since the CI run" } }; };
  // The tip's own unit gate (tools/ci/lib/tip-gate.mjs): asked only when no completed pages.yml run covers TIP.
  const tipGate = { state: "green", evidence: "the tip's own unit gate passed" }, tipCalls = [];
  const tipCheck = (a) => { tipCalls.push(a); return { ...tipGate }; };
  return { pull, checks, runs, prRuns, ciJobs, events, comments, files, calls, pages, compare, compared, tipGate, tipCalls, deps: { request, root: "/nowhere", localMerge, tipCheck, credit: () => ({ none: "fake: no clean tip-sync chain" }) } };
}

test("evaluate: all rows in order; each failing row refuses on its own; the local rows wait for an open PR; API errors are errors, not rows", () => {
  const f = fakes();
  const v = evaluate({ pr: 7, ...f.deps });
  assert.equal(v.ok, true, JSON.stringify(v.rows));
  assert.deepEqual(Object.keys(v.rows), ROWS);
  assert.deepEqual([v.head, v.base, v.tip], [HEAD, "deploy-x", TIP]);
  assert.deepEqual(f.calls[0], { pr: 7, head: HEAD, headRef: "cursor/x", cwd: "/nowhere", base: "deploy-x", ciAt: "2026-11-03T09:01:00Z", ciBase: "" }, "the merge targets the PR's own base, and the re-test compares against the green CI run's creation");
  f.pull.labels = [{ name: "hold" }];
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["hold"]);
  f.pull.labels = []; f.pull.body = "## Plan\n- [ ] still open\n";
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["plan"]);
  f.pull.body = "";
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["plan"], "no Plan on an agent PR");
  f.pull.body = "## Plan\n- [x] done\n"; f.checks[1].conclusion = "failure";
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["ci", "retest"]);
  f.checks[1].conclusion = "success";
  f.files.push({ filename: ".github/workflows/land.yml" });
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["config"], "a workflow edit without Bryce's config-ok");
  f.pull.labels = [{ name: "config-ok" }]; f.events.push(ev("config-ok", "2026-11-03T10:00:00Z"));
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true, "config-ok by Bryce's own click");
  f.events.push(ev("config-ok", "2026-11-03T10:05:00Z", { app: APP }));
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["config"], "an agent's re-add on land.yml (protected) does not count (#5455)");
  f.files[f.files.length - 1] = { filename: ".github/workflows/dispatch.yml" };
  const agentOk = evaluate({ pr: 7, ...f.deps });
  assert.equal(agentOk.ok, true, "an agent's config-ok covers a routine workflow (#5455): " + agentOk.rows.config.evidence);
  assert.match(agentOk.rows.config.evidence, /by agent \(claude app\), routine paths only/);
  f.events.pop(); f.files[f.files.length - 1] = { filename: ".github/workflows/land.yml" };
  f.prRuns.push({ head_sha: "c".repeat(40), created_at: "2026-11-03T09:30:00Z", pull_requests: [{ number: 7 }] });
  f.prRuns[0].created_at = "2026-11-03T10:30:00Z";
  const own = (sha) => [{ filename: ".github/workflows/land.yml", status: "modified", sha, changes: 1, patch: `+${sha}` }];
  const tree = (p) => (p.startsWith("git/trees/") ? { json: { tree: [{ path: ".github/workflows/land.yml", mode: "100644" }] } } : f.deps.request(p));
  const later = (p) => (p.startsWith("compare/deploy-x...") ? { json: { files: own(p.endsWith("c".repeat(40)) ? "w0" : "w1") } } : tree(p));
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps, request: later }).rows[k].ok), ["config"], "a workflow push after Bryce's config-ok needs a fresh one");
  const synced = (p) => (p.startsWith("compare/deploy-x...") ? { json: { files: own("w0") } } : tree(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: synced }).ok, true, "a sync with the tip that leaves the PR's own workflow edit alone keeps Bryce's config-ok (#5432)");
  f.prRuns.pop(); f.prRuns[0].created_at = "2026-11-03T09:00:00Z";
  f.files.push({ filename: "docs/TESTING.md", previous_filename: ".githooks/pre-push" });
  f.pull.labels = []; f.events.length = 0;
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["config"], "a rename out of a config path needs config-ok");
  f.files.pop(); f.pull.labels = [{ name: "config-ok" }]; f.events.push(ev("config-ok", "2026-11-03T10:00:00Z"));
  f.events.push(ev("hold", "2026-11-03T10:30:00Z"), ev("hold", "2026-11-03T11:00:00Z", { event: "unlabeled", app: APP }));
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["hold"], "a hold an agent removed still holds");
  f.events.length = 1; f.pull.labels = []; f.files.pop();
  const refused = evaluate({ pr: 7, ...f.deps, localMerge: () => ({ ok: false, evidence: "conflicts with the current tip", tip: TIP }) });
  assert.deepEqual(ROWS.filter((k) => !refused.rows[k].ok), ["gen", "ratchets", "retest"], "a refused merge leaves the ratchets and the re-test unproven");
  f.pull.draft = true; f.calls.length = 0;
  const draft = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual(ROWS.filter((k) => !draft.rows[k].ok), ["open", "gen", "ratchets", "retest"]);
  assert.equal(f.calls.length, 0, "no throw-away merge for a PR that is not open and ready");
  f.pull.draft = false;
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, sha: "b".repeat(40), ...f.deps }).rows[k].ok), ["open", "gen", "ratchets", "retest"], "--sha must be the current head");
  assert.equal(evaluate({ pr: 7, sha: HEAD.slice(0, 12), ...f.deps }).ok, true, "a prefix of the head is the head");
  assert.ok(/HTTP 500/.test(evaluate({ pr: 7, ...f.deps, request: () => ({ error: "HTTP 500" }) }).error));
  assert.ok(/fetch failed/.test(evaluate({ pr: 7, ...f.deps, localMerge: () => ({ ok: false, evidence: "fetch failed", error: true }) }).error));
  const noEvents = (p) => (p.startsWith("issues/7/events") ? { error: "HTTP 502" } : f.deps.request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: noEvents }).error, "events of PR #7: HTTP 502", "unreadable provenance is an error (will retry), never a pass");
  const fullPages = (p) => (p.startsWith("issues/7/events") ? { json: Array.from({ length: 100 }, () => ev("x", "2026-11-03T10:00:00Z")) } : f.deps.request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: fullPages }).error, "events of PR #7: more than 10 pages of 100: truncated, refusing to judge a partial list", "a newer hold past the last page must not be unseen");
  const noFiles = (p) => (p.startsWith("pulls/7/files") ? { error: "HTTP 502" } : f.deps.request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: noFiles }).error, "files of PR #7: HTTP 502");
});

test("evaluate: a gen:check or conflict refusal refuses on its own row, never masked as an error, and carries the fetched tip (#3964, 2026-10-27)", () => {
  const f = fakes();
  const GEN_TIP = "abc" + "0".repeat(37);
  const genFail = () => ({ ok: false, evidence: `gen:check fails on the merge onto ${GEN_TIP.slice(0, 8)}: docs/agent-index.json drift`, tip: GEN_TIP });
  const v = evaluate({ pr: 7, ...f.deps, localMerge: genFail });
  assert.equal(v.error, undefined, v.error);
  assert.deepEqual([v.ok, v.waiting, v.tip], [false, false, GEN_TIP]);
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), ["gen", "ratchets", "retest"]);
  assert.ok(v.rows.gen.evidence.startsWith("gen:check fails"), v.rows.gen.evidence);
  const logs = [];
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], { ...f.deps, localMerge: genFail, log: (l) => logs.push(l) }), 2, "a refusal (exit 2), not an error (exit 1)");
  assert.ok(logs.some((l) => l.startsWith("= gate gen: FAIL gen:check fails")), logs.join("\n"));
  assert.equal(logs.at(-1), `= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok memory=ok gen=FAIL ratchets=FAIL retest=FAIL pr=#7 sha=${HEAD} tip=${GEN_TIP}`);
  const noTip = evaluate({ pr: 7, ...f.deps, localMerge: () => ({ ok: false, evidence: "conflicts with the current tip", tip: "" }) });
  assert.equal(noTip.error, undefined, noTip.error);
  assert.deepEqual([ROWS.filter((k) => !noTip.rows[k].ok), noTip.tip], [["gen", "ratchets", "retest"], ""]);
});

test("#13193 retestExcerpt: per failing file its FAIL line and detail, no passing file, ~40 lines per file, ~4 KB in all", () => {
  const log = [
    "[tooling-fast] START 1/3 tests/unit/needs-sync.test.mjs",
    "[tooling-fast] PASS  1/3 tests/unit/needs-sync.test.mjs duration=1s exit=0",
    "[tooling-fast] FAIL  2/3 tests/unit/tools-runnable.test.mjs duration=4.3s exit=1 loadavg=5.16 3.25 1.49",
    "[tooling-fast]   | failed 1 subtest(s):",
    "[tooling-fast]   | not ok 3 - names the culprit",
    "[tooling-fast]   |   error: 'Expected values to be strictly equal'",
    "[tooling-fast]   |   expected: 108",
    "[tooling-fast] PASS  3/3 tests/unit/train-size.test.mjs duration=1s exit=0",
    "[tooling-fast] failing files: tests/unit/tools-runnable.test.mjs",
    "[tooling-fast] = run failed (2 passed, 1 failed)",
  ].join("\n");
  assert.equal(retestExcerpt(log), [
    "FAIL  2/3 tests/unit/tools-runnable.test.mjs duration=4.3s exit=1 loadavg=5.16 3.25 1.49",
    "  | failed 1 subtest(s):",
    "  | not ok 3 - names the culprit",
    "  |   error: 'Expected values to be strictly equal'",
    "  |   expected: 108", ""].join("\n"));
  assert.equal(retestExcerpt("[tooling-fast] = run passed (3 passed, 0 failed)\n"), "");
  assert.equal(retestExcerpt(""), "");
  // A raw TAP log (no tooling-fast FAIL line) keeps its `not ok` blocks.
  assert.equal(retestExcerpt("ok 1 - fine\nnot ok 2 - broke\n  ---\n  error: 'boom'\n  ...\nok 3 - fine\n"), "not ok 2 - broke\n  ---\n  error: 'boom'\n  ...\n");
  const long = (f) => [`[tooling-fast] FAIL  1/9 tests/unit/${f}.test.mjs exit=1`, ...Array.from({ length: 80 }, (_, i) => `[tooling-fast]   | line ${i} ${"x".repeat(60)}`)];
  const one = retestExcerpt(long("needs-sync").join("\n"), { maxBytes: 1 << 20 });
  assert.equal(one.trim().split("\n").length, RETEST_EXCERPT_LINES, "the FAIL line and 39 detail lines per file");
  const many = retestExcerpt(["needs-sync", "train-size", "tools-runnable", "merge-gate"].flatMap(long).join("\n"));
  const kept = many.split("\n");
  assert.equal(Buffer.byteLength(many) <= RETEST_EXCERPT_BYTES + 40, true, `${Buffer.byteLength(many)} bytes`);
  assert.equal(kept.at(-2), `… (cut at ${RETEST_EXCERPT_BYTES} bytes)`);
  assert.deepEqual(kept.filter((l) => l.startsWith("FAIL")), ["FAIL  1/9 tests/unit/needs-sync.test.mjs exit=1", "FAIL  1/9 tests/unit/train-size.test.mjs exit=1"], "the second file still shows inside the cap");
});

test("#13193 main: a refused retest's excerpt goes to --retest-out, and the row's one-line evidence names the file and artifact", () => {
  const f = fakes();
  const excerpt = "FAIL  1/1 tests/unit/tools-runnable.test.mjs exit=1\n  | not ok 3 - names the culprit\n";
  const localMerge = () => ({ ok: true, evidence: "merges clean", tip: TIP, ratchets: { ok: true, evidence: "hold" }, retest: { ok: false, evidence: "1 tip merge(s) since the CI run; the re-test failed: FAIL b", excerpt } });
  const logs = [], written = {}, dirs = [];
  const deps = { ...f.deps, localMerge, log: (l) => logs.push(l), write: (p, text) => { written[p] = text; }, mkdir: (d) => dirs.push(d) };
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check", "--retest-out", "verdict/7-retest.txt", "--retest-artifact", "land-verdict-7", "--json", "g.json"], deps), 2);
  assert.equal(written["/nowhere/verdict/7-retest.txt"], excerpt);
  assert.deepEqual(dirs, ["/nowhere/verdict"]);
  const line = logs.find((l) => l.startsWith("= gate retest: FAIL"));
  assert.equal(line, "= gate retest: FAIL 1 tip merge(s) since the CI run; the re-test failed: FAIL b; failing assertions: verdict/7-retest.txt in artifact land-verdict-7");
  assert.equal(JSON.parse(written["/nowhere/g.json"]).rows.retest.excerpt, undefined, "the --json summary carries the pointer, not the text");
  // No --retest-out: the default path under artifacts/; a write that fails says so and still refuses.
  logs.length = 0;
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], { ...deps, write: () => { throw Object.assign(new Error("ro"), { code: "EROFS" }); } }), 2);
  assert.equal(logs.find((l) => l.startsWith("= gate retest:")), "= gate retest: FAIL 1 tip merge(s) since the CI run; the re-test failed: FAIL b; failing assertions not kept (artifacts/merge-gate/retest-7.txt: EROFS)");
  // A passing retest writes nothing.
  logs.length = 0; for (const k of Object.keys(written)) delete written[k];
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check", "--retest-out", "verdict/7-retest.txt"], { ...deps, localMerge: f.deps.localMerge }), 0);
  assert.deepEqual(Object.keys(written), []);
});

test("main: one `= gate <row>:` line per row and a summary; exit 0 all ok, 2 a row failed, 1 usage/API error; --json writes the summary", () => {
  const f = fakes();
  const logs = [];
  const written = {};
  const deps = { ...f.deps, log: (l) => logs.push(l), write: (p, text) => { written[p] = JSON.parse(text); } };
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], deps), 0);
  assert.deepEqual(logs.slice(0, ROWS.length).map((l) => l.split(" ").slice(0, 4).join(" ")), ROWS.map((k) => `= gate ${k}: ok`));
  assert.ok(logs[ROWS.length].startsWith("= merge-gate passed — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok memory=ok gen=ok ratchets=ok retest=ok pr=#7 sha=" + HEAD), logs[ROWS.length]);
  logs.length = 0;
  f.files.push({ filename: ".claude/hooks/bash-guard.sh" });
  assert.equal(main(["--pr", "7", "--json", "artifacts/g.json"], deps), 2);
  assert.ok(logs.some((l) => l === "= gate config: FAIL needs config-ok from brycejmurrin: the diff edits .claude/hooks/bash-guard.sh; protected path(s), his own tap only: .claude/hooks/bash-guard.sh"), logs.join("\n"));
  assert.ok(logs.at(-1).startsWith("= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=FAIL"));
  const j = written["/nowhere/artifacts/g.json"];
  assert.equal(j.ok, false); assert.equal(j.rows.config.ok, false); assert.equal("maxBehind" in j, false);
  f.files.pop();
  assert.equal(main(["--pr", "7", "--sha", "b".repeat(40)], deps), 2, "a stale --sha refuses");
  assert.equal(main([], deps), 1, "no --pr");
  assert.equal(main(["--pr", "7", "--max-behind", "0"], deps), 1, "--max-behind is gone with the distance row");
  assert.equal(main(["--pr", "7"], { ...deps, request: () => ({ error: "HTTP 502" }) }), 1, "API error");
  assert.ok(logs.at(-1).startsWith("= merge-gate error — PR #7: HTTP 502"));
  assert.deepEqual(rowLines({ ok: false, pr: 1, rows: { open: { ok: false, evidence: "PR is closed" } } }), ["= gate open: FAIL PR is closed", "= merge-gate refused — open=FAIL pr=#1 sha= tip="]);
});

// ---- the receipt (tools/lib/gate-receipt.mjs): ready-gate writes it before a draft→ready flip and ship-pr reads it.
// Its Python hook twin (merge_policy.py) left with the hook reset of 2026-11-03: the flip is no longer gated on a
// receipt (the Plan gate and the CI check judge it). No tool writes a merge receipt (a session never merges).

test("receiptVerdict: same PR and kind, ok, fresh; a merge pins its head", () => {
  const dir = scratch("gate-receipt-");
  try {
    const now = Date.parse("2026-10-19T20:00:00Z");
    const at = (minAgo) => new Date(now - minAgo * 60000).toISOString();
    const both = (kind, pr, head) => receiptVerdict(readReceipt(dir, kind, pr), { kind, pr, head, now });
    assert.ok(/no ready-gate receipt for #7/.test(both("ready", 7, "").why));
    assert.equal(both("merge", 0, HEAD).ok, false);
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, at: at(5) });
    assert.equal(fs.existsSync(receiptPath(dir, "ready", 7)), true);
    assert.equal(both("ready", 7, "").ok, true, "a ready receipt needs no head pin");
    assert.equal(both("merge", 7, HEAD).ok, false, "a ready receipt is not a merge receipt");
    assert.equal(MAX_AGE_MIN, 10);
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, at: at(MAX_AGE_MIN + 1) });
    assert.ok(/min old/.test(both("ready", 7, "").why));
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: false, evidence: "plan-open: 1 of 3 Plan item(s) open", at: at(1) });
    assert.ok(/refused \(plan-open/.test(both("ready", 7, "").why));
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, at: at(1) });
    // writeReceipt refuses "merge" (no tool writes one): the readers' merge case is a hand-written fixture of the
    // pure reader only. No hook door consults a merge receipt (tests/unit/bash-guard-hardening.test.mjs).
    fs.mkdirSync(path.dirname(receiptPath(dir, "merge", 7)), { recursive: true });
    fs.writeFileSync(receiptPath(dir, "merge", 7), JSON.stringify({ kind: "merge", pr: 7, head: HEAD, ok: true, at: at(1) }));
    assert.equal(both("merge", 7, HEAD.slice(0, 10)).ok, true, "a prefix pins the same head");
    assert.ok(/pin expectedHeadSha/.test(both("merge", 7, "").why));
    assert.ok(/not the gated head/.test(both("merge", 7, "b".repeat(40)).why));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a receipt written from a linked worktree also lands in the main checkout the hooks read", () => {
  const main = scratch("rcpt-main-");
  const wt = path.join(main, "..", path.basename(main) + "-wt");
  const g = (cwd, ...a) => { const r = spawnSync("git", a, { cwd, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  try {
    g(main, "init", "-q"); g(main, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x");
    g(main, "worktree", "add", "-q", wt);
    assert.equal(mainCheckout(main), null);
    assert.equal(fs.realpathSync(mainCheckout(wt)), fs.realpathSync(main));
    writeReceipt(wt, "ready", { pr: 9, head: HEAD, ok: true });
    assert.equal(readReceipt(main, "ready", 9).pr, 9, "the hook's root has the receipt");
  } finally { fs.rmSync(wt, { recursive: true, force: true }); fs.rmSync(main, { recursive: true, force: true }); }
});

test("a receipt from a bare-backed worktree stays in the active checkout", () => {
  const dir = scratch("rcpt-bare-");
  const bare = path.join(dir, "repo.git"), linked = path.join(dir, "linked");
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  try {
    git(dir, "init", "-q", "seed");
    git(path.join(dir, "seed"), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "seed", "--allow-empty");
    git(dir, "clone", "-q", "--bare", "seed", bare);
    git(bare, "worktree", "add", "-q", "--detach", linked, "HEAD");
    assert.equal(mainCheckout(linked), null);
    writeReceipt(linked, "ready", { pr: 9, head: HEAD, ok: true });
    assert.equal(readReceipt(linked, "ready", 9).pr, 9);
    assert.equal(fs.existsSync(path.join(dir, "artifacts")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a receipt records the gate files' sha256; gateFilesVerdict refuses an edited or uncommitted gate", () => {
  const dir = scratch("gate-files-");
  const g = (...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  try {
    g("init", "-q"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
    for (const f of gateClosure(ROOT)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(dir, f)); }
    g("add", "-A"); g("commit", "-qm", "gate");
    writeReceipt(dir, "ready", { pr: 5, head: HEAD, ok: true }, { main: null, gateRoot: dir });
    const rc = readReceipt(dir, "ready", 5);
    assert.deepEqual(rc.gateFiles, gateFileHashes(dir));
    const both = (receipt) => gateFilesVerdict(dir, receipt);
    assert.equal(both(rc).ok, true, "the committed gate's receipt");
    const f = path.join(dir, "tools/ci/ready-gate.mjs");
    const orig = fs.readFileSync(f, "utf8");
    fs.writeFileSync(f, orig + "// edited\n");
    assert.ok(/not the file that wrote this receipt/.test(both(rc).why));
    assert.ok(/differ from HEAD/.test(both({ ...rc, gateFiles: gateFileHashes(dir) }).why), "the edited gate hashed itself: still refused");
    fs.writeFileSync(f, orig);
    assert.ok(/no gate-file hashes/.test(both({ ...rc, gateFiles: undefined }).why));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("untrustedEnv: the merge result's scripts get no token and no runner file-command path (land.yml gate)", () => {
  const env = untrustedEnv({
    PATH: "/usr/bin", HOME: "/home/runner", CI: "true", GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc",
    GH_TOKEN: "x", GITHUB_TOKEN: "x", LAND_TOKEN: "x", NODE_AUTH_TOKEN: "x", ACTIONS_RUNTIME_TOKEN: "x", ACTIONS_ID_TOKEN_REQUEST_URL: "u",
    GITHUB_OUTPUT: "/o", GITHUB_ENV: "/e", GITHUB_PATH: "/p", GITHUB_STATE: "/s", GITHUB_STEP_SUMMARY: "/sum", SOME_SECRET: "x",
  });
  assert.deepEqual(Object.keys(env).sort(), ["CI", "GITHUB_REPOSITORY", "GITHUB_SHA", "HOME", "PATH"]);
});

// System audit 4 (2026-10-26) group A1, ported from the base on the 2026-10-27 sync: the gate closure, future-dated
// receipts, the ready head pin and the READY claim path (tools/lib/gate-receipt.mjs).
test("audit 4: the hashed gate set is the static import closure, recorded in the receipt", () => {
  assert.deepEqual(staticImports(`import a from "./a.mjs";\nimport {\n  b,\n  c as d\n} from "../lib/b.mjs";\nimport "./side.mjs";\nexport * from "./e.mjs";\nexport { f } from "./f.mjs";\nconst s = 'x from "./not.mjs"';\nimport fs from "node:fs";\n`),
    ["./a.mjs", "../lib/b.mjs", "./side.mjs", "./e.mjs", "./f.mjs"]);
  const c = gateClosure(ROOT);
  assert.deepEqual([...GATE_FILES, "tools/ci/github-api.mjs", "tools/lib/cli-args.mjs"].filter((f) => !c.includes(f)), []);
  assert.deepEqual(Object.keys(gateFileHashes(ROOT)).sort(), c);
  const dir = scratch("gate-closure-");
  try {
    writeReceipt(dir, "ready", { pr: 3, head: HEAD, ok: true }, { main: null });
    const rc = readReceipt(dir, "ready", 3);
    assert.deepEqual(rc.gateClosure, c, "the list rides in the receipt for the Python twin");
    assert.deepEqual(Object.keys(rc.gateFiles).sort(), c, "gateFiles maps every closure file");
    // a receipt that recorded only the three seeds (an older gate) is refused by the closure check
    const seeds = Object.fromEntries(GATE_FILES.map((f) => [f, rc.gateFiles[f]]));
    const unrec = c.filter((f) => !GATE_FILES.includes(f));
    assert.equal(gateFilesVerdict(ROOT, { ...rc, gateRoot: ROOT, gateFiles: seeds }).why,
      `the receipt does not record ${unrec.slice(0, 4).join(", ")}${unrec.length > 4 ? ", ..." : ""} of the gate's import closure in ${ROOT} (an older gate or an edited import): re-run the gate`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ready receipt keyed to head + Plan: valid past 10 min while both match; a push, a Plan edit or the 24 h backstop invalidates it", () => {
  const dir = scratch("gate-receipt-bound-");
  try {
    const now = Date.parse("2026-10-30T12:00:00Z");
    const at = (minAgo) => new Date(now - minAgo * 60000).toISOString();
    const PLAN = planHash("## Plan\n- [x] a\n- [ ] land: x\n");
    const NEW = "b".repeat(40);
    const both = (head, plan) => receiptVerdict(readReceipt(dir, "ready", 7), { kind: "ready", pr: 7, head, plan, now });
    const row = (head, plan) => { const v = both(head, plan); return v.ok ? "ok" : v.why.replace(/ \(max.*/, ""); };
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, planHash: PLAN, at: at(30) }, { main: null });
    const rows = [row(HEAD, PLAN), row(NEW, PLAN), row(HEAD, planHash("## Plan\n- [x] a\n- [x] b\n")).slice(0, 26), row(HEAD, "").slice(0, 20)];
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, planHash: PLAN, at: at(BOUND_MAX_AGE_MIN + 1) }, { main: null });
    rows.push(both(HEAD, PLAN).why.replace(/^.*(max \d+, the backstop).*$/, "$1"));
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true, at: at(1) }, { main: null });
    rows.push(both(HEAD, PLAN).why.replace(/^.*(records no Plan hash).*$/, "$1"));
    assert.deepEqual(rows, ["ok", "the PR head is bbbbbbbbbbbb, but ready-gate passed on aaaaaaaaaaaa: re-run ready-gate on the current head",
      "the PR's Plan section chan", "the ready-gate recei", "max 1440, the backstop", "records no Plan hash"],
    "same head+Plan after 30 min ok; new head; Plan edited; no live Plan hash falls back to the 10 min window; past the backstop; old receipt");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("planHash: CRLF, trailing blanks and edits outside the Plan do not change it", () => {
  const bodies = ["", "no plan", "## Goal\nx\n## Plan\n- [x] a  \n\n- [ ] land: y\n## Verified\nz", "## Plan\r\n- [x] a\r\n- [ ] land: y\r\n",
    "## Plan\n- [ ] outer\n<!-- CURSOR_AGENT_PR_BODY_BEGIN -->\n## Plan\n- [x] agent\n<!-- CURSOR_AGENT_PR_BODY_END -->", "<!-- c -->\n## Plan\n- [x] é"];
  const same = (x, y) => planHash(x) === planHash(y);
  assert.deepEqual([...bodies.map((b) => typeof planHash(b) === "string" && planHash(b) === planHash(b)),
    same(bodies[2], "## Goal\nchanged\n## Plan\n- [x] a\n- [ ] land: y\n## Verified\nother"), same(bodies[3], "## Plan\n- [x] a\n- [ ] land: y"), same(bodies[3], "## Plan\n- [x] a\n- [x] land: y")],
  [true, true, true, true, true, true, true, true, false]);
});

test("audit 4: a future-dated receipt is refused; a ready receipt is pinned to the PR's current head", () => {
  const now = Date.parse("2026-10-26T20:00:00Z");
  const r = (sAhead, extra = {}) => ({ kind: "merge", pr: 7, head: HEAD, ok: true, at: new Date(now + sAhead * 1000).toISOString(), ...extra });
  assert.equal(MAX_FUTURE_S, 60);
  assert.equal(receiptVerdict(r(30), { kind: "merge", pr: 7, head: HEAD, now }).ok, true, "seconds of clock skew pass");
  const future = (s) => `the merge-gate receipt for #7 is dated ${s} s in the future (max 60): a receipt is written by the gate, never by hand; re-run the gate`;
  assert.equal(receiptVerdict(r(3600), { kind: "merge", pr: 7, head: HEAD, now }).why, future(3600));
  assert.equal(receiptVerdict(r(0, { at: "2099-01-01T00:00:00Z" }), { kind: "merge", pr: 7, head: HEAD, now }).why, future(Math.round((Date.parse("2099-01-01T00:00:00Z") - now) / 1000)));
  const ready = r(-60, { kind: "ready" });
  assert.equal(receiptVerdict(ready, { kind: "ready", pr: 7, now }).ok, true, "no head known: age and ok only");
  assert.equal(receiptVerdict(ready, { kind: "ready", pr: 7, head: HEAD.slice(0, 9), now }).ok, true);
  assert.equal(receiptVerdict(ready, { kind: "ready", pr: 7, head: "b".repeat(40), now }).why, "the PR head is bbbbbbbbbbbb, but ready-gate passed on aaaaaaaaaaaa: re-run ready-gate on the current head");
  assert.equal(headPinProblem(HEAD, HEAD.slice(0, 7)), "");
  assert.notEqual(headPinProblem(HEAD, "aaaa"), "", "under 7 hex never pins");
});

test("audit 4: gateFilesVerdict refuses a receipt whose gate-file hash differs from the checkout that wrote it", () => {
  const dir = scratch("ready-claim-");
  try {
    writeReceipt(dir, "ready", { pr: 12, head: HEAD, ok: true }, { main: null });
    const rp = receiptPath(dir, "ready", 12), receipt = JSON.parse(fs.readFileSync(rp, "utf8"));
    assert.equal(gateFilesVerdict(receipt.gateRoot, receipt, { run: () => ({ status: 0 }) }).ok, true, "the hashes writeReceipt took (git stubbed: this checkout may be dirty)");
    receipt.gateFiles["tools/ci/ready-gate.mjs"] = "0".repeat(64);
    assert.deepEqual(gateFilesVerdict(receipt.gateRoot, receipt), { ok: false,
      why: `tools/ci/ready-gate.mjs in ${receipt.gateRoot} is not the file that wrote this receipt: re-run the gate from this checkout` });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CI not finished is WAIT, not FAIL: exit 3 only when every other row is ok (land.yml posts `gate` in_progress)", () => {
  assert.equal(ciVerdict([]).pending, true, "no CI check-run yet");
  assert.equal(ciVerdict([{ id: 1, name: "CI", app: GHA, status: "in_progress" }]).pending, true);
  assert.equal(ciVerdict([{ id: 1, name: "CI", app: GHA, status: "completed", conclusion: "failure" }]).pending, undefined, "a finished red CI refuses");
  const f = fakes();
  f.checks[1].status = "in_progress"; delete f.checks[1].conclusion;
  const logs = [];
  const deps = { ...f.deps, log: (l) => logs.push(l) };
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], deps), 3);
  assert.ok(logs.some((l) => l.startsWith("= gate ci: WAIT CI in_progress")), logs.join("\n"));
  assert.ok(logs.at(-1).startsWith("= merge-gate waiting — open=ok hold=ok plan=ok ci=WAIT"), logs.at(-1));
  f.pull.body = "## Plan\n- [ ] still open\n";
  logs.length = 0;
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--check"], deps), 2, "a real refusal next to a waiting CI refuses");
  assert.ok(logs.at(-1).startsWith("= merge-gate refused —"), logs.at(-1));
});

test("ciVerdict: only the GitHub Actions app's `CI` counts; a same-named check from another app (or none) is ignored", () => {
  assert.equal(CI_APP, "github-actions");
  const forged = { id: 9, name: "CI", app: { slug: "some-app" }, status: "completed", conclusion: "success" };
  const bare = { id: 8, name: "CI", status: "completed", conclusion: "success" };
  assert.equal(ciVerdict([forged]).ok, false);
  assert.equal(ciVerdict([forged]).pending, true, "no CI from the Actions app yet is waiting");
  assert.equal(ciVerdict([bare]).ok, false, "a check-run with no app is not trusted");
  const red = { id: 2, name: "CI", app: GHA, status: "completed", conclusion: "failure" };
  assert.equal(ciVerdict([red, forged]).ok, false, "a newer forged success does not replace the real red");
  assert.equal(ciVerdict([red, { ...red, id: 3, conclusion: "success" }]).ok, true);
  const f = fakes();
  f.checks[1].app = { slug: "not-actions" };
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["ci", "retest"]);
});

// ---- WP-L3e: the ci row reads ci.yml's own `CI`, not any Actions check-run of that name -------------------------

test("ciVerdict pinned to ci.yml: a `CI` check-run in another workflow's suite is ignored, ci.yml's newest attempt decides", () => {
  assert.equal(CI_WORKFLOW, "ci.yml");
  const real = { id: 2, name: "CI", app: GHA, status: "completed", conclusion: "failure", check_suite: { id: 50 } };
  const rogue = { id: 9, name: "CI", app: GHA, status: "completed", conclusion: "success", check_suite: { id: 77 } };
  assert.equal(ciVerdict([real, rogue], "CI", CI_APP, new Set([50])).ok, false, "a newer green `CI` from another workflow does not hide ci.yml's red");
  assert.equal(ciVerdict([rogue], "CI", CI_APP, new Set([50])).pending, true, "no ci.yml `CI` yet is waiting");
  assert.equal(ciVerdict([real, { ...real, id: 3, conclusion: "success" }], "CI", CI_APP, new Set([50])).ok, true);
  const f = fakes();
  f.checks.push(rogue); f.checks[1].conclusion = "failure";
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps }).rows[k].ok), ["ci", "retest"], "evaluate pins the row to ci.yml's suites");
  f.checks[1].conclusion = "success"; f.runs[0].path = ".github/workflows/other.yml";
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.ci.pending, true, "a run whose path is not ci.yml contributes no suite");
});

test("Land CI evidence binds a workflow run to the PR, repository, destination and tested SHA", () => {
  const f = fakes();
  const own = f.runs[0];
  for (const pull of [
    { ...f.pull, number: 8 },
    { ...f.pull, base: { ...f.pull.base, ref: "other-base" } },
    { ...f.pull, base: { ...f.pull.base, repo: { id: 123 } } },
    { ...f.pull, head: { ...f.pull.head, repo: { id: 123 } } },
  ]) {
    const other = workflowRun(pull, { id: 501, check_suite_id: 51 });
    f.runs.push(other);
    f.checks.push(workflowCheck(other, { id: 3 }));
    assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).run.id, own.id);
    f.checks[1].conclusion = "failure";
    assert.equal(evaluate({ pr: 7, ...f.deps }).rows.ci.evidence, "CI failure");
    f.runs.shift();
    assert.equal(evaluate({ pr: 7, ...f.deps }).rows.ci.pending, true);
    f.runs.splice(0, 1, own);
    f.checks.pop();
  }
  assert.equal(landCiEvidence(f.pull, HEAD, () => ({ error: "HTTP 403" })).error, "HTTP 403");
  assert.equal(landCiEvidence(f.pull, HEAD, () => ({ json: { workflow_runs: [], total_count: 2 } })).error, "incomplete workflow_runs list");
  own.path += "@refs/heads/x";
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 2);
  for (const event of ["workflow_dispatch", "schedule", "push", undefined]) {
    own.event = event;
    assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check, undefined);
  }
  const bot = ciSubject("deploy-x", "bot/changelog-fold");
  f.runs[0] = workflowRun(bot, { event: "workflow_dispatch", pull_requests: [] });
  assert.equal(landCiEvidence(bot, HEAD, f.deps.request).check.id, 2);
  f.runs[0].head_branch = "bot/other";
  assert.equal(landCiEvidence(bot, HEAD, f.deps.request).check, undefined);
});

test("Land CI: omitted association needs a unique matching suite receipt; an explicit mismatch never falls back", () => {
  const f = fakes();
  const run = f.runs[0];
  const suite = { id: run.check_suite_id, head_sha: HEAD, head_branch: f.pull.head.ref, repository: LAND_REPO,
    app: GHA, pull_requests: [f.pull] };
  let suiteReads = 0;
  const request = (p) => p === `check-suites/${suite.id}` ? (suiteReads++, { json: suite }) : f.deps.request(p);
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 2);
  assert.equal(suiteReads, 0);
  run.pull_requests = [];
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 2);
  suite.pull_requests.push({ ...f.pull, number: 8 });
  assert.equal(landCiEvidence(f.pull, HEAD, request).check, undefined);
  suite.pull_requests = [f.pull];
  run.pull_requests = [{ ...f.pull, number: 8 }];
  assert.equal(landCiEvidence(f.pull, HEAD, request).check, undefined);
  assert.equal(suiteReads, 2);
});

test("Land CI: an older attempt or run cannot cover a pending current result", () => {
  const f = fakes();
  const own = f.runs[0];
  f.runs.push(workflowRun(f.pull, { id: 501, check_suite_id: 51 }));
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check, undefined);
  f.runs.pop();
  own.run_attempt = 2;
  const current = { id: 3, run_id: own.id, run_attempt: 2, head_sha: HEAD, check_run_url: "https://api.github.com/repos/o/r/check-runs/3" };
  const request = (p) => p.startsWith("actions/runs/500/attempts/2/jobs") ? { json: { jobs: [current] } } : f.deps.request(p);
  assert.equal(landCiEvidence(f.pull, HEAD, request).check, undefined, "attempt 1's green is stale");
  f.checks.push(workflowCheck(own, { id: 3, conclusion: "failure" }));
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.conclusion, "failure");
});

test("Land CI: a pending newer run or re-run retains the current head's applicable red, never a stale green or a cancel", () => {
  const f = fakes();
  const own = f.runs[0];
  const newer = workflowRun(f.pull, { id: 501, check_suite_id: 51 });
  f.runs.push(newer);
  f.checks.push(workflowCheck(newer, { id: 3, status: "in_progress", conclusion: null }));
  for (const [conclusion, kept] of [["failure", true], ["timed_out", true], ["startup_failure", true], ["cancelled", false], ["success", false]]) {
    f.checks[1].conclusion = conclusion;
    const e = landCiEvidence(f.pull, HEAD, f.deps.request);
    assert.deepEqual([e.run.id, e.check.id], kept ? [own.id, 2] : [newer.id, 3], `an older ${conclusion}`);
  }
  f.checks[1].conclusion = "failure";
  f.checks[1].head_sha = "d".repeat(40);
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "an inapplicable red is not retained");
  f.checks[1].head_sha = HEAD;
  own.pull_requests = [{ ...f.pull, number: 8 }];
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "another PR's red is not retained");
  own.pull_requests = [f.pull];
  f.checks.splice(1, 0, workflowCheck(own, { id: 4, conclusion: "success" }));
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "only the older run's newest completed result counts");
  f.checks.splice(1, 1);
  const credit = () => { throw new Error("a current red must not ask for D-045 credit"); };
  const gate = evaluate({ pr: 7, ...f.deps, credit });
  assert.deepEqual([gate.rows.ci.ok, gate.rows.ci.pending, gate.rows.ci.evidence], [false, undefined, "CI failure"]);
  f.checks[1].conclusion = "cancelled";
  let asked = 0;
  assert.equal(evaluate({ pr: 7, ...f.deps, credit: () => (asked++, { none: "fake" }) }).rows.ci.pending, true);
  assert.equal(asked, 1, "a pending run over a cancel may still ask for credit");
  // A re-run: attempt 2 is pending, attempt 1's red on the same run is retained.
  f.runs.pop(); f.checks.pop();
  f.checks[1].conclusion = "failure";
  own.run_attempt = 2;
  f.checks.push(workflowCheck(own, { id: 3, status: "queued", conclusion: null }));
  const job = { id: 3, run_id: own.id, run_attempt: 2, head_sha: HEAD, check_run_url: "https://api.github.com/repos/o/r/check-runs/3" };
  const request = (p) => p.startsWith("actions/runs/500/attempts/2/jobs") ? { json: { jobs: [job] } } : f.deps.request(p);
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 2, "attempt 1's red stands while attempt 2 runs");
  f.checks[1].conclusion = "cancelled";
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 3, "a cancelled attempt 1 leaves attempt 2 pending");
});

test("Land CI: an omitted train association can use unique unchanged commit ownership", () => {
  const f = fakes();
  const ref = "train/20261208T0600-7";
  f.pull.head.ref = ref;
  const run = workflowRun(f.pull, { pull_requests: [] });
  f.runs[0] = run;
  const suite = { id: run.check_suite_id, head_sha: HEAD, head_branch: ref, repository: LAND_REPO, app: GHA, pull_requests: [] };
  const candidates = [{ ...f.pull, created_at: "2026-11-03T09:00:00Z" }];
  const timeline = [];
  const request = (p) => {
    if (p === `check-suites/${suite.id}`) return { json: suite };
    if (p.startsWith(`commits/${HEAD}/pulls?`)) return { json: candidates };
    if (p.startsWith("issues/7/timeline?")) return { json: timeline };
    return f.deps.request(p);
  };
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 2);
  candidates.push({ ...candidates[0], number: 8, base: { ...f.pull.base, ref: "side" } });
  assert.equal(landCiEvidence(f.pull, HEAD, request).check, undefined, "one head matching multiple PRs is ambiguous");
  candidates.pop();
  timeline.push({ event: "base_ref_changed", created_at: run.created_at });
  assert.equal(landCiEvidence(f.pull, HEAD, request).check, undefined, "same-second retargets leave destination unproved");
  timeline[0].created_at = candidates[0].created_at;
  assert.equal(landCiEvidence(f.pull, HEAD, request).check.id, 2);
});

test("Land CI protocol help and invalid arguments do not read stdin", () => {
  const cli = "tools/ci/lib/land-ci-evidence.mjs";
  const run = (args) => nodeRun(cli, args, {}, { input: "malformed PR JSON" });
  const help = run(["--help"]);
  assert.equal(help.status, 0);
  assert.deepEqual(help.stdout.split(" ", 3), ["usage:", "node", cli]);
  const invalid = run(["o/r", "7", "short"]);
  assert.equal(invalid.status, 2);
  assert.deepEqual(invalid.stderr.split(" ", 3), ["usage:", "node", cli]);
});

// ---- WP-L2: --trusted runs no PR code; post takes open/hold/plan/ci/config from it, never from the artifact -----

test("--trusted: only the rows no PR code decides (GitHub reads only), no throw-away merge, no fetch", () => {
  assert.deepEqual([...TRUSTED_ROWS], ["open", "hold", "plan", "ci", "base", "config", "raise", "memory"]);
  const f = fakes();
  const v = evaluate({ pr: 7, ...f.deps, trusted: true });
  assert.equal(v.ok, true, JSON.stringify(v.rows));
  assert.deepEqual(Object.keys(v.rows), TRUSTED_ROWS);
  assert.equal(v.tip, TIP, "the base tip from GitHub (no git): land.yml post requires it to equal the land-gate leg's tip (#4592)");
  assert.deepEqual(f.calls, [], "localMerge (the PR's scripts) never runs");
  f.pull.body = "## Plan\n- [ ] still open\n";
  assert.deepEqual(TRUSTED_ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps, trusted: true }).rows[k].ok), ["plan"]);
  f.pull.body = "## Plan\n- [x] done\n";
  f.files.push({ filename: ".githooks/pre-commit" });
  assert.deepEqual(TRUSTED_ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps, trusted: true }).rows[k].ok), ["config"]);
  f.files.pop();
  const logs = [];
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--trusted"], { ...f.deps, log: (l) => logs.push(l) }), 0);
  assert.equal(logs.at(-1), `= merge-gate passed — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok memory=ok ci-proof=500:1:2 pr=#7 sha=${HEAD} tip=${TIP}`);
  f.checks[1].status = "in_progress";
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--trusted"], { ...f.deps, log: () => {} }), 3, "CI running is waiting");
});

// ---- #12295 (retro R14): --quick, the trusted rows from GitHub GET reads only, in seconds ----------------------

test("--quick: the trusted rows from GitHub GETs only — no merge, tip gate, credit fetch or train verify; never writes", () => {
  const f = fakes();
  const seen = [];
  const request = (p, o) => { seen.push([p, o?.method || "GET"]); return f.deps.request(p, o); };
  const never = (what) => () => { throw new Error(`--quick must not run ${what}`); };
  const deps = { ...f.deps, request, localMerge: never("the local merge"), tipCheck: never("the tip gate"), credit: never("the credit fetch"), trainCheck: never("the train verify"), root: ROOT };
  const v = evaluate({ pr: 7, ...deps, quick: true });
  assert.equal(v.ok, true, JSON.stringify(v.rows));
  assert.equal(v.quick, true);
  assert.deepEqual(Object.keys(v.rows), TRUSTED_ROWS, "no gen, ratchets or retest row");
  assert.equal(v.ciProof, "", "a preview proves nothing to land.yml post");
  assert.ok(seen.length && seen.every(([, m]) => m === "GET"), "GET reads only");
  // Pages lags the tip: the full gate would run the tip-gate worktree; --quick WAITs the base row instead.
  f.pages.runs[0].head_sha = "p".repeat(40);
  const lag = evaluate({ pr: 7, ...deps, quick: true });
  assert.equal(lag.rows.base.ok, false);
  assert.equal(lag.rows.base.pending, true, lag.rows.base.evidence);
  assert.equal(lag.waiting, true);
  assert.deepEqual(f.tipCalls, [], "the throwing tipCheck stand-in proves the tip gate never ran");
  f.pages.runs[0].head_sha = TIP;
  // CI still running: no D-045 credit (it fetches with git); the ci row just WAITs.
  f.checks[1].status = "in_progress";
  const running = evaluate({ pr: 7, ...deps, quick: true });
  assert.equal(running.rows.ci.pending, true);
  f.checks[1].status = "completed";
  // A train: the fold proof is git, so its car rows WAIT rather than pass or refuse.
  f.pull.head.ref = "train/20261217T0000-1-2";
  const train = evaluate({ pr: 7, ...deps, quick: true });
  for (const k of ["config", "raise", "memory"]) assert.equal(train.rows[k].pending, true, `${k}: ${train.rows[k].evidence}`);
  f.pull.head.ref = "cursor/x";
  assert.deepEqual(f.calls, [], "the PR's scripts never run");
});

test("--quick: quickDeps refuses any non-GET request and stands in for every git dependency", () => {
  const calls = [];
  const q = quickDeps({ request: (p, o) => (calls.push(p), { json: {} }) });
  assert.deepEqual(q.request("issues/7/labels", { method: "POST" }), { error: `${QUICK_NO_GIT}: refused POST issues/7/labels` });
  assert.deepEqual(q.request("issues/7/comments", { method: "post" }), { error: `${QUICK_NO_GIT}: refused post issues/7/comments` });
  assert.deepEqual(q.request("pulls/7"), { json: {} });
  assert.deepEqual(calls, ["pulls/7"], "a write never reaches the transport");
  assert.equal(q.root, null, "ratchet ceilings read through Contents, not the local object store");
  assert.throws(() => q.localMerge(), { message: `${QUICK_NO_GIT}: no local merge` });
  assert.deepEqual(q.tipCheck(), { error: `${QUICK_NO_GIT} (no tip-gate worktree)` });
  assert.deepEqual(q.credit(), { none: `${QUICK_NO_GIT} (no git fetch for D-045 credit)` });
  assert.equal(q.trainCheck().pending, true);
});

test("main --quick: rows then a `quick` summary land.yml's title grep never matches; write flags refused", () => {
  const f = fakes();
  const logs = [], notes = [];
  const writes = [];
  const deps = { ...f.deps, log: (l) => logs.push(l), note: (l) => notes.push(l), write: (...a) => writes.push(a) };
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--quick"], deps), 0);
  assert.deepEqual(logs.slice(0, -1).map((l) => l.split(":")[0]), TRUSTED_ROWS.map((k) => `= gate ${k}`));
  assert.equal(logs.at(-1), `= merge-gate quick passed — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok memory=ok pr=#7 sha=${HEAD} tip=${TIP} skipped=gen,ratchets,retest`);
  assert.ok(!logs.some((l) => l.startsWith("= merge-gate passed")), "never the gate's own pass title");
  assert.equal(notes[0].endsWith("PR #7 --quick: reading GitHub"), true, notes[0]);
  assert.deepEqual(writes, [], "no file written");
  f.pull.body = "## Plan\n- [ ] still open\n";
  logs.length = 0;
  assert.equal(main(["--pr", "7", "--quick"], deps), 2, "a refused row exits 2");
  assert.equal(logs.at(-1), `= merge-gate quick refused — open=ok hold=ok plan=FAIL ci=ok base=ok config=ok raise=ok memory=ok pr=#7 sha=${HEAD} tip=${TIP} skipped=gen,ratchets,retest`);
  f.pull.body = "## Plan\n- [x] done\n";
  f.checks[1].status = "in_progress";
  assert.equal(main(["--pr", "7", "--quick"], deps), 3, "CI running is waiting");
  f.checks[1].status = "completed";
  for (const flag of [["--trusted"], ["--json", "g.json"], ["--cache-out", "c.json"], ["--local-cache", "c.json"], ["--queue-candidate"]]) {
    logs.length = 0;
    assert.equal(main(["--pr", "7", "--quick", ...flag], deps), 1, flag[0]);
    assert.equal(logs.at(-1), `= merge-gate error — --quick is read-only GitHub reads: drop ${flag[0]}`);
  }
  assert.equal(main(["--pr", "7", "--quick"], { ...deps, request: () => ({ error: "HTTP 403", rateLimited: true }) }), 4, "quota backoff");
});

test("--trusted reports quota solely from transport metadata", () => {
  const run = (response) => main(["--trusted", "--pr", "7"], { log() {}, request: (_url, opts) => {
    assert.equal(opts.deferRateLimit, true);
    return response;
  } });
  assert.equal(run({ error: "HTTP 403", rateLimited: true }), 4);
  assert.equal(run({ error: "HTTP 403" }), 1);
  assert.equal(run({ error: "HTTP 502" }), 1);
});

// ---- WP-L1 / WP-L3: land.yml's trust shape and its logic, read from the parsed workflow and executed ------------

const LAND = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8"));
const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";
const writes = (j) => j.permissions === "write-all" || Object.values(j.permissions || {}).some((v) => v === "write");
const usesSecret = (j) => /\bsecrets\./.test(JSON.stringify(j));
/** APP TOKEN (#9633): the job's only secrets are the apex26-ci app's, read by its fail-soft mint step (workflow-lint.test). */
const onlyAppSecrets = (j) => (JSON.stringify(j).match(/\bsecrets\.\w+/g) || []).every((x) => /^secrets\.APEX_APP_(ID|KEY)$/.test(x));
const runsRepoCode = (j) => (j.steps || []).some((st) => /actions\/checkout@/.test(st.uses || "") || /(^|[\s;(|&])(node|npm|npx)\s/m.test(st.run || ""));
const jobsWhere = (pred) => Object.keys(LAND.jobs).filter((k) => pred(LAND.jobs[k]));

/** A GitHub expression `${{ … }}` evaluated as JS: `==`/`!=`, `&&`/`||` returning operands, missing paths null. */
function ghExpr(src, github) {
  const inner = String(src).trim().replace(/^\$\{\{/, "").replace(/\}\}$/, "");
  const js = inner.replace(/!=/g, "!==").replace(/([^!=])==(?!=)/g, "$1===")
    .replace(/\bgithub((?:\.[\w-]+|\[\d+\])+)/g, (m, rest) => "ctx" + rest.replace(/\./g, "?.").replace(/\[/g, "?.["))
    .replace(/\.\*\.(\w+)/g, ".map?.((x) => x.$1)"); // object filter `labels.*.name`
  const format = (f, ...a) => f.replace(/\{(\d+)\}/g, (_, i) => String(a[i] ?? ""));
  const contains = (hay, x) => (Array.isArray(hay) ? hay.includes(x) : String(hay ?? "").includes(x));
  const startsWith = (a, b) => String(a ?? "").startsWith(b);
  const cancelled = () => false;
  const always = () => true;
  return new Function("ctx", "format", "contains", "startsWith", "cancelled", "always", "needs", "steps", "success", `return (${js.replace(/\bneeds\./g, "needs?.")});`)(github, format, contains, startsWith, cancelled, always, github?.needs, github?.steps, () => github?.success !== false);
}

test("land.yml triggers: pull_request_target (never pull_request), workflow_run kept, check_suite gone", () => {
  const on = LAND.on;
  assert.equal(on.pull_request, undefined, "plain pull_request runs the PR's own copy of land.yml with its secrets");
  assert.deepEqual(on.pull_request_target, { types: ["labeled", "unlabeled", "ready_for_review", "converted_to_draft", "synchronize", "reopened", "edited"], branches: [DEPLOY_BRANCH] });
  assert.deepEqual(on.workflow_run, { workflows: ["CI", "Deploy to GitHub Pages"], types: ["completed"] }, "the CI / train re-gate stays");
  // #6536 R3 (48 h, 2026-11-23..25): every type above is a gate input, and GitHub cannot filter this event by label, so
  // thinning happens in resolve's if: and its screens, never by dropping a type. The cron is the sweep's and train's
  // backstop (4 fires in 48 h; Pages workflow_run drives the train): changing it needs new data, not a test edit.
  // Minutes 7,37 (#9633): the 2026-12-09 rate-limit audit moved it off :17/:47, clear of the relay sweep's :29.
  assert.deepEqual(on.schedule, [{ cron: "7,37 * * * *" }]);
  assert.deepEqual(on.push, { branches: [DEPLOY_BRANCH] }, "a deploy-branch push sweeps (docs-only merges start no Pages train)");
  assert.deepEqual(Object.keys(on.workflow_dispatch.inputs), ["pr", "head", "attempt", "stale", "red"], "the immediate re-gate: one PR, the head its budget counts against, the attempt; or the stale-gate sweep, `red` naming a red train (row G, #9340) (no AUTO-SYNC input since 2026-11-03)");
  assert.equal(on.repository_dispatch, undefined);
  assert.equal(on.check_suite, undefined, "check_suite never fires for Actions-made suites (0 runs in 14 days)");
  assert.deepEqual(LAND.permissions, {}, "the workflow-level token has no permissions; each job states its own");
});

test("land.yml: privileged jobs run only trusted code; the PR-code legs are read-only", () => {
  assert.deepEqual(jobsWhere(writes), ["resolve", "post", "arm", "retry", "sweep", "train-kick"], "resolve writes only the waiting `gate` status (#7916 m3), before its trusted-rows steps check out the deploy branch; train-kick (#9340 row B) only dispatches");
  assert.deepEqual(jobsWhere(usesSecret), ["post", "arm", "retry", "sweep", "train"], "LAND_TOKEN lives in post (disarm), arm and the merge train (the sync job left with AUTO-SYNC, 2026-11-03); the apex26-ci app token (#9633) also in retry and sweep");
  assert.deepEqual(jobsWhere((j) => usesSecret(j) && !onlyAppSecrets(j)), ["post", "arm", "train"], "LAND_TOKEN stays where it was, as the app token's fallback");
  assert.deepEqual(jobsWhere(runsRepoCode), ["resolve", "land-gate", "land-prewarm", "post", "train-screen", "train"]);
  // Post's only executable is a dependency-free reader checked out at the workflow's own immutable revision.
  // No PR checkout, npm install, or artifact-provided program enters this write job.
  const post = LAND.jobs.post;
  const readerPath = "tools/ci/lib/land-ci-evidence.mjs";
  const readerCheckout = post.steps.filter((st) => /actions\/checkout@/.test(st.uses || ""));
  assert.deepEqual(readerCheckout.map((st) => st.id), ["ci_reader", "ci_reader_retry"], "the reader and its retry (#15298)");
  for (const st of readerCheckout) assert.deepEqual(st.with, {
    ref: "${{ github.workflow_sha }}", path: ".land-ci", "sparse-checkout": readerPath,
    "sparse-checkout-cone-mode": false, "persist-credentials": false,
  });
  const postCode = post.steps.map((st) => st.run || "").join("\n");
  assert.deepEqual(postCode.split("\n").map((line) => line.trim()).filter((line) => /^(?:node|npm|npx)\s/.test(line)),
    [`node .land-ci/${readerPath} "$R" "$@"`]);
  assert.deepEqual(staticImports(fs.readFileSync(path.join(ROOT, readerPath), "utf8")), []);
  // #7916 m2 (Bryce's A, 2026-12-01 ~19:29Z): trusted-rows is steps of resolve, not a job; the single-PR land path is
  // resolve, land-gate, post, arm (4 jobs; arm keeps its own land-arm queue, finding 3).
  assert.equal(LAND.jobs["trusted-rows"], undefined);
  const rs = LAND.jobs.resolve.steps;
  assert.deepEqual(rs.map((st) => st.id || st.uses?.split("@")[0]), ["pick", "checkout", "actions/checkout", "actions/setup-node", "rows"], "the checkout and its retry (#15298)");
  assert.equal(rs.findIndex((st) => /statuses\//.test(st.run || "")), 0, "the status write runs before any checkout");
  // The retry runs only when the checkout above it failed, so a skipped checkout skips it too.
  for (const st of rs.slice(1)) assert.equal(st.if, /^Retry the checkout/.test(st.name || "") ? "${{ steps.checkout.outcome == 'failure' }}" : "steps.pick.outputs.landable == 'true'");
  assert.equal(rs[4]["continue-on-error"], true, "a failed rows step still lets post write 'will retry'");
  assert.equal(rs[4]["timeout-minutes"] < LAND.jobs.resolve["timeout-minutes"], true, "review finding 2: a hung rows step times out the STEP, never the job (post needs resolve success)");
  assert.equal(jobsWhere(usesSecret).includes("resolve"), false, "no secret where deploy-branch code runs with statuses: write");
  // The train screen (#5864) runs the fold's own scripts (gen:check, the ratchets), so it is read-only like land-gate;
  // the build reads its verdict artifact as data and only ever runs the deploy branch's merge-train.mjs.
  const screen = LAND.jobs["train-screen"];
  assert.ok(Object.values(screen.permissions).every((v) => v === "read"), "the screen's token is read-only");
  assert.deepEqual(LAND.jobs.train.needs, ["kick_defer", "train-screen"], "the build also skips on a kick's defer (#9184 row 5)");
  assert.equal(LAND.jobs.train.steps.find((st) => /actions\/download-artifact@/.test(st.uses || ""))?.with?.name, "train-screen");
  // The merge train holds LAND_TOKEN, so it runs only the DEPLOY branch's gate closure (protected paths): no PR
  // checkout, no install, one node script. Car heads are fetched as git objects and folded with merge-tree.
  const train = LAND.jobs.train;
  assert.deepEqual(train.permissions, { contents: "read", issues: "read", actions: "read", "pull-requests": "read", checks: "read", statuses: "read" }, "the train writes only through LAND_TOKEN; actions: read is fail-fast's job-log read (#9340 row G); the rest are TRAIN_READ_TOKEN's build reads (#9503 rec 2)");
  assert.equal(train.steps.find((st) => /merge-train\.mjs/.test(st.run || "")).env.TRAIN_READ_TOKEN, "${{ steps.app.outputs.token || github.token }}", "#9503 rec 2: the build's GETs ride the workflow token, never LAND_TOKEN's shared user quota");
  assert.equal(train.steps.find((st) => /merge-train\.mjs/.test(st.run || "")).env.APEX_LOG_TOKEN, "${{ steps.app.outputs.token || github.token }}", "#9340 row G: job logs are read with the workflow token, never LAND_TOKEN (no Actions permission)");
  const checkout = train.steps.find((st) => /actions\/checkout@/.test(st.uses || ""));
  assert.equal(checkout.with?.ref, "${{ env.DEPLOY_BRANCH }}");
  assert.equal(checkout.with?.["persist-credentials"], false);
  const script = train.steps.map((st) => st.run || "").join("\n");
  assert.deepEqual(script.split(/\s+/).filter((w) => w === "npm" || w === "npx"), [], "no install: the gate closure needs node builtins only");
  assert.deepEqual(script.match(/\bnode\s+\S+/g), ["node tools/ci/merge-train.mjs"]);
  assert.ok(isProtectedConfigPath("tools/ci/merge-train.mjs"), "the code the token meets is a protected path");
  const readOnly = { contents: "read", "pull-requests": "read", checks: "read", actions: "read" };
  assert.deepEqual(LAND.jobs["land-gate"].permissions, readOnly);
  assert.deepEqual(LAND.jobs["land-prewarm"].permissions, readOnly, "#9340 row E: the pre-warm leg runs the merge result's scripts like land-gate");
  assert.deepEqual(LAND.jobs.resolve.permissions, { ...readOnly, issues: "read", statuses: "write" });
  for (const name of jobsWhere(runsRepoCode)) {
    for (const st of LAND.jobs[name].steps) {
      if (/actions\/checkout@/.test(st.uses || "")) {
        assert.equal(st.with?.ref, name === "post" ? "${{ github.workflow_sha }}" : "${{ env.DEPLOY_BRANCH }}", `${name}: checks out trusted code, never the PR head`);
        assert.equal(st.with?.["persist-credentials"], false, `${name}: no token left in .git/config`);
      }
      if (/actions\/setup-node@/.test(st.uses || "")) assert.equal(st.with?.cache, undefined, `${name}: no dependency cache (deploy-branch cache scope: poisoning)`);
    }
  }
  assert.deepEqual(LAND.jobs.post.needs, ["resolve", "land-gate"], "post reads resolve's trusted rows next to the artifact");
});

test("land.yml concurrency (WP-L3a, c): noise labels run alone, CI re-gates never join the train's group, PR events cancel", () => {
  const group = (github) => ghExpr(LAND.concurrency.group, github);
  const prt = (action, label) => ({ event_name: "pull_request_target", run_id: 99, event: { action, label: label && { name: label }, pull_request: { number: 7, labels: [] } } });
  assert.equal(group(prt("labeled", "needs-owner")), "land-noise-99", "a label other than land/hold cannot cancel or replace the PR's re-gate");
  assert.equal(group(prt("unlabeled", "priority")), "land-noise-99");
  assert.equal(group(prt("labeled", "land")), "land-7");
  assert.equal(group(prt("unlabeled", "hold")), "land-7");
  assert.equal(group(prt("synchronize")), "land-7");
  const wr = (head_branch, prs) => ({ event_name: "workflow_run", run_id: 5, event: { workflow_run: { head_branch, head_sha: "abc123", pull_requests: prs } } });
  assert.equal(group(wr("cursor/x", [{ number: 7 }])), "land-7", "a PR's CI re-gate queues behind that PR's events");
  const deploy = (name, conclusion, branch = DEPLOY_BRANCH) => {
    const e = wr(branch, []);
    return { ...e, repository: "o/r", event: {workflow_run: {...e.event.workflow_run, head_repository: {full_name: "o/r"}, name, conclusion}} };
  };
  for (const [name, conclusion, entersQueue] of [["Deploy to GitHub Pages", "success", true], ["CI", "success", false], ["Deploy to GitHub Pages", "failure", false]]) {
    const e = deploy(name, conclusion);
    assert.equal(group(e), entersQueue ? "land-tip" : "land-noise-5");
    assert.equal(!!ghExpr(LAND.jobs.resolve.if, e), entersQueue);
  }
  assert.equal(!!ghExpr(LAND.jobs.resolve.if, deploy("CI", "failure", "cursor/x")), true, "red PR CI still invalidates");
  assert.equal(group(wr("fork-branch", [])), "land-sha-abc123", "a CI run naming no PR never shares land-tip");
  const cfg = (action, labels) => ({ event_name: "pull_request_target", run_id: 99, event: { action, label: { name: "config-ok" }, pull_request: { number: 7, labels: labels.map((name) => ({ name })) } } });
  assert.equal(group(cfg("labeled", ["land", "config-ok"])), "land-7", "Bryce's config-ok click on a `land` PR re-gates it in the PR's own group (#5432)");
  assert.equal(group(cfg("unlabeled", ["land"])), "land-7");
  assert.equal(group(cfg("labeled", ["config-ok"])), "land-noise-99", "without `land` it is noise");
  const rr = (action, labels) => ({ ...cfg(action, labels), event: { ...cfg(action, labels).event, label: { name: "ratchet-raise" } } });
  assert.equal(group(rr("labeled", ["land", "ratchet-raise"])), "land-7", "ratchet-raise (#5405) re-gates like config-ok");
  assert.equal(group(rr("labeled", ["ratchet-raise"])), "land-noise-99");
  // Finding 6 (2026-11-21): Bryce's `deploy:red` (the base row reads it) and `priority` (resolve's order) clicks on a
  // `land` PR change its gate or its place, so they re-gate in the PR's own group like config-ok.
  for (const name of ["deploy:red", "priority"]) {
    const ev = (action, labels) => ({ ...cfg(action, labels), event: { ...cfg(action, labels).event, label: { name } } });
    assert.equal(group(ev("labeled", ["land", name])), "land-7", `${name} on a land PR re-gates`);
    assert.equal(group(ev("unlabeled", ["land"])), "land-7", `${name} removed from a land PR re-gates`);
    assert.equal(group(ev("labeled", [name])), "land-noise-99", `${name} without land is noise`);
  }
  assert.equal(ghExpr(LAND.concurrency["cancel-in-progress"], prt("labeled", "land")), true);
  assert.equal(ghExpr(LAND.concurrency["cancel-in-progress"], wr("cursor/x", [{ number: 7 }])), false, "a CI or train re-gate never cancels");
});

test("land.yml resolve (#5432): a config-ok click on a `land` PR reaches resolve, so one gate evaluation runs on the label event", () => {
  const ifs = (action, label, labels, extra = {}) => !!ghExpr(LAND.jobs.resolve.if, { event_name: "pull_request_target", ref: "refs/pull/7/merge",
    event: { action, label: label && { name: label }, pull_request: { number: 7, labels: labels.map((name) => ({ name })) }, ...extra } });
  assert.equal(ifs("labeled", "config-ok", ["land", "config-ok"]), true, "config-ok added on a land PR");
  assert.equal(ifs("unlabeled", "config-ok", ["land"]), true, "config-ok removed on a land PR (the gate then refuses at once)");
  assert.equal(ifs("labeled", "config-ok", ["config-ok"]), false, "no `land`: nothing to gate");
  assert.equal(ifs("labeled", "needs-owner", ["land", "needs-owner"]), false, "any other label stays noise");
  assert.equal(ifs("labeled", "ratchet-raise", ["land", "ratchet-raise"]), true, "ratchet-raise on a land PR re-gates (#5405)");
  assert.equal(ifs("unlabeled", "ratchet-raise", ["land"]), true);
  assert.equal(ifs("labeled", "ratchet-raise", ["ratchet-raise"]), false);
  for (const name of ["deploy:red", "priority"]) {
    assert.equal(ifs("labeled", name, ["land", name]), true, `${name} added on a land PR reaches resolve (finding 6)`);
    assert.equal(ifs("unlabeled", name, ["land"]), true);
    assert.equal(ifs("labeled", name, [name]), false);
  }
  assert.equal(ifs("labeled", "land", ["land"]), true);
  assert.equal(ifs("unlabeled", "hold", []), true);
  const pick = LAND.jobs.resolve.steps.find((s) => s.id === "pick");
  const result = runStep(pick.run, { EVENT: "pull_request_target", PR_NUMBER: "7", FAKE_PR: pr7() });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.out.prs), [{ number: 7, head: HEAD7 }]);
  assert.equal(pick.env.PR_NUMBER, "${{ github.event.pull_request.number }}");
});

test("land.yml write_gate (WP-L3b): AT is whole seconds and a same-second older status no longer blocks the write", () => {
  const resolveRun = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const atLine = resolveRun.split("\n").find((l) => l.trim().startsWith("at=$("));
  const at = spawnSync("bash", ["-c", `${atLine}; echo "$at"`], { encoding: "utf8" }).stdout.trim();
  assert.equal(new Date(at).toISOString().replace(".000Z", "Z"), at, "ISO-8601 in whole seconds, like created_at");
  const postRun = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  const start = postRun.indexOf("land_run() {");
  const fn = postRun.slice(start, postRun.indexOf("\n}\n", postRun.indexOf("write_gate() {")) + 3);
  const atS = postRun.split("\n").find((l) => l.startsWith("AT_S="));
  const stub = `gh() { local q="" a; case "$*" in *actions/runs/*) echo "$FAKE_RUN"; return 0 ;; esac; while [ $# -gt 0 ]; do a=$1; shift; case "$a" in --method) echo POSTED >> "$POSTS"; return 0 ;; --jq) q=$1; shift ;; esac; done; jq -r "$q" <<<"$FAKE"; }`;
  const LAND_RUN = JSON.stringify({ path: ".github/workflows/land.yml", event: "pull_request_target", head_branch: "cursor/x", run_started_at: "2026-10-27T10:00:06Z" });
  const runGate = (created, url, creator = "github-actions[bot]", run = LAND_RUN) => {
    const fake = JSON.stringify(created ? [{ context: "gate", created_at: created, target_url: url, creator: { login: creator } }, { context: "CI", created_at: "2030-01-01T00:00:00Z" }] : []);
    const script = ["set -uo pipefail", `gate_errors=/dev/null; R=o/r; GITHUB_SERVER_URL=https://x; GITHUB_RUN_ID=1; GITHUB_STEP_SUMMARY=/dev/null; DEPLOY_BRANCH=${DEPLOY_BRANCH}`, stub, atS, fn, "write_gate abc123 completed success title summary"].join("\n");
    // write_gate discards the POST's stdout (#6700), so the stub records each POST in a file.
    const posts = path.join(fs.mkdtempSync(path.join(ROOT, "artifacts", "write-gate-")), "posts");
    fs.writeFileSync(posts, "");
    const r = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...cleanEnv(), AT: "2026-10-27T10:00:05Z", FAKE: fake, FAKE_RUN: run, POSTS: posts } });
    assert.equal(r.status, 0, r.stderr);
    const posted = fs.readFileSync(posts, "utf8").includes("POSTED");
    fs.rmSync(path.dirname(posts), { recursive: true, force: true });
    return posted ? "POSTED" : r.stdout.trim().split("\n").at(-1);
  };
  assert.equal(runGate(null), "POSTED", "no gate status yet");
  assert.equal(runGate("2026-10-27T10:00:04Z"), "POSTED", "an older status is replaced");
  assert.equal(runGate("2026-10-27T10:00:05Z"), "POSTED", "same second as AT: the old string compare kept it (`Z` > `.`)");
  assert.notEqual(runGate("2026-10-27T10:00:06Z", "https://x/o/r/actions/runs/2"), "POSTED", "another land.yml run's newer status is kept");
  // A newer status counts only when a land.yml run on the deploy branch posted it as the Actions bot (2026-11-10).
  assert.equal(runGate("2026-10-27T10:00:06Z"), "POSTED", "a newer status naming no run is replaced");
  assert.equal(runGate("2026-10-27T10:00:06Z", "https://x/o/r/actions/runs/2", "someone"), "POSTED", "a newer status by another author is replaced");
  assert.equal(runGate("2026-10-27T10:00:06Z", "https://evil.test/o/r/actions/runs/2"), "POSTED", "a URL off this repository is replaced");
  assert.equal(runGate("2026-10-27T10:00:06Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", JSON.stringify({ path: ".github/workflows/ci.yml", event: "pull_request" })),
    "POSTED", "a newer status from another workflow's run is replaced");
  assert.equal(runGate("2026-10-27T10:00:06Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", JSON.stringify({ path: ".github/workflows/land.yml", event: "workflow_dispatch", head_branch: "cursor/x" })),
    "POSTED", "a land.yml dispatched on another branch is not this workflow's deploy-branch copy");
  assert.equal(runGate("2026-10-27T10:00:06Z", "https://x/o/r/actions/runs/1"), "POSTED",
    "this run's own earlier attempt is replaced (a re-run reuses AT: run 40740152111, #4110)");
  // Finding 4 (2026-11-21): the other run's status is newer, but its run STARTED before this run read the PR. Its
  // verdict (a late ci=WAIT, say) measured an older state, so this fresher verdict replaces it.
  const started = (t) => JSON.stringify({ path: ".github/workflows/land.yml", event: "pull_request_target", head_branch: "cursor/x", run_started_at: t });
  assert.equal(runGate("2026-10-27T10:00:30Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", started("2026-10-27T09:59:00Z")), "POSTED",
    "an older run's later status does not survive a fresher verdict");
  assert.equal(runGate("2026-10-27T10:00:30Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", started("2026-10-27T10:00:05Z")), "POSTED",
    "started in the same second as this run's read: not provably fresher, replaced");
  assert.notEqual(runGate("2026-10-27T10:00:30Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", started("2026-10-27T10:00:20Z")), "POSTED",
    "a run that started after this one read the PR is fresher: kept");
  assert.equal(runGate("2026-10-27T10:00:30Z", "https://x/o/r/actions/runs/2", "github-actions[bot]", JSON.stringify({ path: ".github/workflows/land.yml", event: "pull_request_target" })), "POSTED",
    "no start time: not provably fresher, replaced");
});

// ---- the immediate re-gate: a gate passed on a tip that moved is re-dispatched at once, bounded per head ---------

/**
 * Runs one land.yml step script under bash with `gh` stubbed. GH_LOG records each call, a POSTed body as `body <json>`
 * and the token a PUT ran with as `token=<GH_TOKEN>`. Answers: FAKE_PR (or FAKE_PRS by number) for pulls/<n>,
 * FAKE_STATUSES (an array, or an object by sha) for commits/<sha>/statuses, FAKE_RUNS for …/runs?…, FAKE_CHECKS for
 * check-runs, FAKE_LANDS for `gh pr list`, PAUSED for the Dispatch issue, NOW_TIP for the deploy branch; FAKE_POST_BODY
 * is a successful POST's body (its --jq runs on it, as gh's does); GH_POST_RC fails a POST and GH_PUT_FAIL (PR numbers) fails an update-branch with a 422. `files` are written under the cwd.
 */
function runStep(script, env, files = {}) {
  const stub = [
    `gh() { echo "gh $*" >> "$GH_LOG"; local q="" a data args=("$@");`,
    `  if [[ "$*" == *"/statuses?"* && -n "\${GH_ARM_STATUS_ERROR:-}" ]]; then echo "$GH_ARM_STATUS_ERROR" >&2; return 1; fi;`,
    `  if [[ "$*" == *"repos/$GITHUB_REPOSITORY/pulls "* && -n "\${GH_ARM_LIST_ERROR:-}" ]]; then echo "$GH_ARM_LIST_ERROR" >&2; return 1; fi;`,
    // GH_5XX_ON <substring>: the first GH_5XX_N (default 1) calls whose argv holds it fail with GH_5XX_MSG (a 503).
    `  if [ -n "\${GH_5XX_ON:-}" ] && [[ "$*" == *"$GH_5XX_ON"* ]] && [ "$(grep -cF -- "$GH_5XX_ON" "$GH_LOG")" -le "\${GH_5XX_N:-1}" ]; then echo "\${GH_5XX_MSG:-non-200 OK status code: 503 Service Unavailable body: \"no healthy upstream\"}" >&2; return 1; fi;`,
    // GH_EMPTY_ON <substring> (#6711): the first GH_EMPTY_N (default 1) calls whose argv holds it get a 2xx with an EMPTY
    // body: with --jq real gh fails "unexpected end of JSON input" (train #6702's arm), without it prints nothing.
    `  if [ -n "\${GH_EMPTY_ON:-}" ] && [[ "$*" == *"$GH_EMPTY_ON"* ]] && [ "$(grep -cF -- "$GH_EMPTY_ON" "$GH_LOG")" -le "\${GH_EMPTY_N:-1}" ]; then [[ " $* " != *" --jq "* ]] || { echo "unexpected end of JSON input" >&2; return 1; }; return 0; fi;`,
    `  if [ "\${GH_STALL:-}" = true ]; then read -r -t 60 _ <&9; fi;`,
    `  while [ $# -gt 0 ]; do a=$1; shift; case "$a" in --jq) q=$1; shift ;; esac; done;`,
    `  case " \${args[*]} " in`,
    `    *" --method POST "*) case " \${args[*]} " in *" --input "*) echo "body $(jq -c .)" >> "$GH_LOG" ;; esac; [ -z "\${GH_POST_ERR:-}" ] || echo "$GH_POST_ERR" >&2;`,
    // FAKE_POST_BODY is the 2xx response body (default a status object); "" is the empty body GitHub sent on Land
    // 45695967080 (#6700), which real gh's --jq rejects with "unexpected end of JSON input".
    `      [ "\${GH_POST_RC:-0}" = 0 ] || return "$GH_POST_RC"; pb=\${FAKE_POST_BODY-'{"url":"https://api.github.com/x"}'};`,
    `      if [ -n "$q" ]; then [ -n "$pb" ] || { echo "unexpected end of JSON input" >&2; return 1; }; jq -r "$q" <<<"$pb"; fi; return 0 ;;`,
    `    *" --method PUT "*) echo "token=\${GH_TOKEN:-}" >> "$GH_LOG"`,
    `      case " \${GH_PUT_FAIL:-} " in *" $(sed -n 's#.*/pulls/\\([0-9]*\\)/update-branch.*#\\1#p' <<<"\${args[*]}") "*) echo "gh: merge conflict (HTTP 422)" >&2; return 1 ;; esac`,
    `      echo '{"message":"Updating pull request branch."}'; return 0 ;;`,
    `    *"/issues/"*"/comments"*) data=\${FAKE_COMMENTS:-[]} ;;`,
    `    *"/issues/"*"/events"*) [ -z "\${GH_EVENTS_FAIL:-}" ] || { echo "$GH_EVENTS_FAIL" >&2; return 1; }; data=\${FAKE_PAUSE_EVENTS:-'[{"event":"labeled","label":{"name":"dispatch:merge-pause"},"actor":{"login":"o"},"performed_via_github_app":null}]'} ;;`,
    // PAUSED true|false is the Dispatch issue list (open, labelled) the first read sees; PAUSED_AFTER the later ones;
    // anything else is answered as-is (unreadable).
    `    *"/issues"*) if [ "$(grep -c '/issues -f' "$GH_LOG")" -gt 1 ]; then [ "\${GH_ARM_RECHECK_FAIL:-}" != pause ] || return 31; p="\${PAUSED_AFTER-\${PAUSED:-false}}"; else p="\${PAUSED:-false}"; fi;`,
    `      case "$p" in true) data='[{"number":12,"title":"Dispatch"}]' ;; false) data='[]' ;; *) data=$p ;; esac ;;`,
    `    *"/branches/"*) bc=$(grep -c '/branches/' "$GH_LOG" || true);`,
    `      if [ "$bc" -gt 2 ]; then [ "\${GH_ARM_RECHECK_FAIL:-}" != tip ] || return 31; echo "\${NOW_TIP_AFTER-\${NOW_TIP:-}}";`,
    `      elif [ "$bc" -gt 1 ]; then [ "\${GH_ARM_RECHECK_FAIL:-}" != tip ] || return 31;`,
    `        if [ "$bc" -eq 2 ] && [ "\${GH_CLEAN_PATH:-}" = true ]; then echo "\${NOW_TIP_CLEAN-\${NOW_TIP:-}}";`,
    `        else echo "\${NOW_TIP_AFTER-\${NOW_TIP:-}}"; fi;`,
    `      else echo "\${NOW_TIP:-}"; fi; return 0 ;;`,
    `    *" pr merge "*) echo "merge-token=\${GH_TOKEN:-}" >> "$GH_LOG";`,
    `      if [ "$(grep -c ' pr merge ' "$GH_LOG")" -gt 1 ] && [ -n "\${GH_MERGE_RC2+x}" ]; then`,
    `        [ -z "\${GH_MERGE_STDERR2:-}" ] || printf '%s\\n' "$GH_MERGE_STDERR2" >&2; return "\${GH_MERGE_RC2:-0}";`,
    `      fi;`,
    `      [ -z "\${GH_MERGE_STDERR:-}" ] || printf '%s\\n' "$GH_MERGE_STDERR" >&2; return "\${GH_MERGE_RC:-0}" ;;`,
    `    *"/commits/"*"/pulls "*) [ "\${GH_DISCOVERY_FAILURE:-}" != commit ] || return 31; data=\${FAKE_COMMIT_PULLS:-[]} ;;`,
    `    *" pr list "*) [ "\${GH_DISCOVERY_FAILURE:-}" != queue ] || return 31; data=\${FAKE_LANDS:-[]} ;;`,
    `    *"/pulls -f state=closed "*) data=\${FAKE_CLOSED_TRAINS:-[]} ;;`,
    `    *"/pulls "*) data=\${FAKE_ARM_BOARD:-[]};`,
    `      if [ -n "\${FAKE_ARM_BOARD_AFTER+x}" ] && [ "$(grep -c '/pulls ' "$GH_LOG")" -gt 1 ]; then data=$FAKE_ARM_BOARD_AFTER; fi;`,
    `      if [[ " \${args[*]} " == *" --paginate "* ]] && [ -n "\${FAKE_ARM_BOARD_PAGE2:-}" ]; then echo "$data"; data=$FAKE_ARM_BOARD_PAGE2; fi;`,
    `      if [ "\${GH_QUEUE_FAILURE:-}" = list ]; then echo "$data"; echo "page 2: HTTP 403" >&2; return 31; fi ;;`,
    `    *"/compare/"*) data=\${FAKE_ARM_COMPARE:-null} ;;`,
    `    *"/git/matching-refs/"*) data=\${FAKE_STACKS:-[]} ;;`,
    `    *" api graphql "*) [ "\${GH_QUEUE_FAILURE:-}" != checks ] || { echo "\${GH_WRAPPER_ERROR:-Bad Gateway (HTTP 502)}" >&2; return 31; }; data=\${FAKE_WRAPPER_CHECKS:-null} ;;`,
        `    *"/statuses"*) [ "\${GH_DISCOVERY_FAILURE:-}" != status ] || return 31; src=\${FAKE_STATUSES:-[]}; if [ -n "\${FAKE_STATUSES_AFTER+x}" ] && [ "$(grep -c '/statuses' "$GH_LOG")" -gt "\${FAKE_STATUSES_READS:-1}" ]; then src=$FAKE_STATUSES_AFTER; fi;`,
        `      data=$(jq -c --arg h "$(sed -n 's#.*commits/\\([0-9a-f]*\\)/statuses.*#\\1#p' <<<"\${args[*]}")" 'if type == "object" then (.[$h] // []) else . end' <<<"$src") ;;`,
    `    *"/check-runs"*) if [ -n "\${GH_CHECKS_READ_ERR:-}" ]; then echo "$GH_CHECKS_READ_ERR" >&2; return 1; fi; data=\${FAKE_CHECKS:-'{"check_runs":[]}'}; if [ -n "\${FAKE_CHECKS_AFTER+x}" ] && [ "$(grep -c '/check-runs' "$GH_LOG")" -gt 1 ]; then data=$FAKE_CHECKS_AFTER; fi ;;`,
    `    *"land.yml/runs?event=workflow_dispatch"*) [ -z "\${GH_HISTORY_ERROR:-}" ] || return 1; data=\${FAKE_DISPATCHES:-'{"total_count":0,"workflow_runs":[]}'} ;;`,
    `    *"/runs?"*) if [ -n "\${GH_CI_READ_ERR:-}" ]; then echo "$GH_CI_READ_ERR" >&2; return 1; fi; data=\${FAKE_RUNS:-'{"workflow_runs":[]}'} ;;`,
    `    *"/actions/runs/"*) if [ -n "\${GH_RUN_READ_ERR:-}" ]; then echo "$GH_RUN_READ_ERR" >&2; return 1; fi; data=\${FAKE_RUN:-'{}'}`,
    `      if [ -n "\${FAKE_RUNS_BY_ID:-}" ]; then data=$(jq -c --arg i "$(sed -n 's#.*/actions/runs/\\([0-9]*\\).*#\\1#p' <<<"\${args[*]}")" '.[$i] // {}' <<<"$FAKE_RUNS_BY_ID"); fi ;;`,
    `    *"/pulls/"*" --jq .base "*) data=\${FAKE_PR:-'{}'}; bc=$(grep -c '/pulls/.* --jq .base' "$GH_LOG"); if [ "$bc" -gt 1 ]; then data=\${FAKE_DESTINATION_AFTER-\${FAKE_DESTINATION-$data}}; else data=\${FAKE_DESTINATION-$data}; fi ;;`,
    `    *"/pulls/"*" --jq .head.sha "*) [ -z "\${GH_HEAD_READ_FAIL:-}" ] || return 1; data=\${FAKE_PR:-'{}'} ;;`,
    `    *) data=\${FAKE_PR:-'{}'}`,
    `       if [[ " \${args[*]} " == *"/pulls/"* ]] && [ "$(grep '/pulls/' "$GH_LOG" | grep -vc ' --jq .base' || true)" -gt 1 ]; then [ "\${GH_ARM_RECHECK_FAIL:-}" != pr ] || return 31; data=\${FAKE_PR_AFTER-$data}; fi`,
    `       if [ -n "\${FAKE_PRS:-}" ]; then data=$(jq -c --arg n "$(sed -n 's#.*/pulls/\\([0-9]*\\).*#\\1#p' <<<"\${args[*]}")" '.[$n] // {}' <<<"$FAKE_PRS"); fi ;;`,
    `  esac`,
    `  if [ -n "$q" ]; then jq -r "$q" <<<"$data"; else echo "$data"; fi; }`,
  ].join("\n");
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "land-step-"));
  if (script.includes("node .land-ci/tools/ci/lib/land-ci-evidence.mjs")) {
    const helper = "tools/ci/lib/land-ci-evidence.mjs";
    const target = path.join(dir, ".land-ci", helper);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, helper), target);
    fs.writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env bash\n${stub}\ngh "$@"\n`, { mode: 0o755 });
  }
  const logs = { GH_LOG: path.join(dir, "gh.log"), GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "summary") };
  for (const f of Object.values(logs)) fs.writeFileSync(f, "");
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const r = spawnSync("bash", ["-c", `${stub}\nexport -f gh\n${script}`], { encoding: "utf8", cwd: dir,
    env: { ...cleanEnv(), PATH: `${dir}${path.delimiter}${process.env.PATH}`, GH_TOKEN: "fixture-read-token", GITHUB_TOKEN: "fixture-read-token", LAND_TOKEN: "", GITHUB_REPOSITORY: "o/r", GITHUB_REPOSITORY_OWNER: "o", GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: "1", DEPLOY_BRANCH,
      GITHUB_WORKFLOW_REF: `o/r/.github/workflows/land.yml@refs/heads/${DEPLOY_BRANCH}`,
      GATE_REREAD_S: "0", POST_DEADLINE: String(Math.floor(Date.now() / 1000) + 600), RETRY_MAX: String(LAND.env.RETRY_MAX), PLAN_JQ: LAND.env.PLAN_JQ, ...logs, ...env } });
  const out = Object.fromEntries(fs.readFileSync(logs.GITHUB_OUTPUT, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const calls = fs.readFileSync(logs.GH_LOG, "utf8").split("\n").filter(Boolean);
  const summary = fs.readFileSync(logs.GITHUB_STEP_SUMMARY, "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...r, out, calls, summary };
}
fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
const HEAD7 = "a".repeat(40), TIP_A = "b".repeat(40), TIP_B = "c".repeat(40);
// The `gate` arm requires on the head: the success this run (GITHUB_RUN_ID 1) posted, as the Actions bot.
const OWN_GATE = JSON.stringify([{ context: "gate", state: "success", creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/1" }]);
const postSubject = ciSubject(DEPLOY_BRANCH);
const postRun = (o = {}, ref = "cursor/x") => workflowRun(ciSubject(DEPLOY_BRANCH, ref), { id: 10, check_suite_id: 1, ...o });
const postCheck = (o = {}) => workflowCheck(postRun(), { id: 1, ...o });
const postRuns = (o = {}, ref) => JSON.stringify({ workflow_runs: [postRun(o, ref)] });
const postChecks = (o = {}) => JSON.stringify({ check_runs: [postCheck(o)] });
// post and arm re-read the live Plan (#9702 m1): a fixture PR carries a closed one unless a test opens it.
const CLOSED_PLAN = "## Plan\n- [x] **now:** done\n- [ ] land: merge";
const OPEN_PLAN = "## Plan\n- [x] done\n- [ ] **now:** reopened after the gate\n- [ ] land: merge";
const pr7 = ({ head, ...o } = {}) => JSON.stringify({ ...postSubject, state: "open", draft: false, body: CLOSED_PLAN,
  head: head ? { repo: LAND_REPO, ...head } : postSubject.head, auto_merge: null, created_at: "2026-10-27T10:00:00Z", labels: [{ name: "land" }], ...o });

test("land.yml retry: workflow_dispatch on the deploy branch only, in the PR's own group, never cancelling", () => {
  const disp = (ref, pr = "7") => ({ event_name: "workflow_dispatch", ref, run_id: 9, event: { inputs: { pr, head: HEAD7, attempt: "1" } } });
  assert.equal(ghExpr(LAND.jobs.resolve.if, disp(`refs/heads/${DEPLOY_BRANCH}`)), true);
  assert.equal(ghExpr(LAND.jobs.resolve.if, disp("refs/heads/cursor/x")), false, "a dispatch on another ref runs that ref's copy of this file: refused");
  assert.equal(ghExpr(LAND.concurrency.group, disp(`refs/heads/${DEPLOY_BRANCH}`)), "land-7", "queues with the PR's events and CI re-gates");
  assert.equal(ghExpr(LAND.concurrency["cancel-in-progress"], disp(`refs/heads/${DEPLOY_BRANCH}`)), false, "a dispatched re-gate never cancels the PR's CI re-gate");
  assert.ok(Number(LAND.env.RETRY_MAX) >= 1 && Number(LAND.env.RETRY_MAX) <= 5, "a small, finite budget per head");
});

test("land.yml retry job: actions write only, no checkout, no repo code, no secret; runs after post and arm", () => {
  const j = LAND.jobs.retry;
  assert.deepEqual(j.permissions, { actions: "write", "pull-requests": "read", statuses: "read" }, "P1 reads the land queue; the only write is the dispatch");
  assert.deepEqual(j.needs, ["resolve", "post", "arm"]);
  assert.equal(runsRepoCode(j), false);
  assert.equal(onlyAppSecrets(j), true, "no LAND_TOKEN: the app token (#9633) or GITHUB_TOKEN, whose workflow_dispatch is one of the two events it may start");
  const needs = (post, arm) => ({ needs: { resolve: { result: "success", outputs: {} }, post: { outputs: { retry: post } }, arm: { outputs: { retry: arm } } } });
  assert.equal(ghExpr(j.if, needs("[]", "")), false);
  assert.equal(ghExpr(j.if, needs("", "")), false, "post skipped");
  assert.equal(ghExpr(j.if, needs('[{"number":7}]', "")), true);
  assert.equal(ghExpr(j.if, needs("[]", '{"number":7}')), true);
  assert.equal(j.steps.at(-1).env.POST_RETRY, "${{ needs.post.outputs.retry }}");
  assert.equal(j.steps.at(-1).env.ARM_RETRY, "${{ needs.arm.outputs.retry }}");
  for (const result of ["success", "failure", "skipped"]) {
    const ctx = needs('[{"number":7}]', ""); ctx.needs.arm.result = result;
    assert.equal(ghExpr(j.if, ctx), true, `${result}: available post retry survives an arm failure or skip`);
  }

});

test("land.yml arm (finding 3): its own job, serialized across PRs in one queue; post keeps its stage caps", () => {
  const j = LAND.jobs.post, post = j.steps.find(s => s.id === "post");
  assert.equal(j.steps.find(s => s.id === "arm"), undefined, "arm left post");
  assert.equal(j["timeout-minutes"], 15);
  assert.equal(post["timeout-minutes"], 10);
  assert.equal(j.steps.find(s => /download-artifact/.test(s.uses || ""))["timeout-minutes"], 10, "artifact download retains its old job's ceiling");
  assert.ok(j.steps.findIndex(s => s.id === "post_budget") < j.steps.findIndex(s => /download-artifact/.test(s.uses || "")));
  assert.equal(post.env.POST_DEADLINE, "${{ steps.post_budget.outputs.deadline }}");
  assert.deepEqual(j.steps.map(s => s.id || "download"), ["app", "app_limit", "ci_reader", "ci_reader_retry", "post_budget", "download", "post"]);
  const reader = j.steps.find(s => s.id === "ci_reader");
  assert.equal(reader.with.ref, "${{ github.workflow_sha }}", "the reader is pinned to the immutable trusted workflow revision");
  assert.equal(reader.with["persist-credentials"], false);
  assert.deepEqual(j.outputs, { arm: "${{ steps.post.outputs.arm }}", retry: "${{ steps.post.outputs.retry }}", kick: "${{ steps.post.outputs.kick }}", red: "${{ steps.post.outputs.red }}" });
  assert.equal(j.env, undefined, "LAND_TOKEN is never job-scoped");
  // The ruleset does not require a PR to be up to date (strict_required_status_checks_policy false, read
  // 2026-11-21), so two PRs gated on one tip could both arm: every arm, of every PR, runs in ONE queue.
  const a = LAND.jobs.arm, step = a.steps.find(s => s.id === "arm");
  assert.deepEqual(a.concurrency, { group: "land-arm", queue: "max" });
  assert.deepEqual(a.needs, ["resolve", "post"]);
  assert.equal(a["timeout-minutes"], 3);
  assert.deepEqual(a.outputs, { retry: "${{ steps.arm.outputs.retry }}", backoff: "${{ steps.arm.outputs.backoff }}" });
  assert.deepEqual(a.environment, { name: "land", deployment: false });
  assert.equal(a.env, undefined, "LAND_TOKEN is never job-scoped");
  assert.equal(step.env.LAND_TOKEN, "${{ steps.app.outputs.token || secrets.LAND_TOKEN }}", "the app token (#9633), LAND_TOKEN its fallback");
  assert.equal(step.env.ARM, "${{ needs.post.outputs.arm }}");
  assert.equal(runsRepoCode(a), false);
  const ctx = (result, arm) => ({ needs: { resolve: { result: "success" }, post: { result, outputs: { arm } } } });
  assert.equal(ghExpr(a.if, ctx("success", '{"number":7}')), true);
  assert.equal(ghExpr(a.if, ctx("success", "")), false, "nothing to arm");
  assert.equal(ghExpr(a.if, ctx("failure", '{"number":7}')), false, "a failed post's partial candidate never arms");
  assert.equal(Number(LAND.env.RETRY_MAX), 3, "the per-head retry budget is unchanged");
});

test("land.yml arm (finding 3): another armed, unmerged PR into the deploy branch defers this arm to retry", () => {
  const { env, files } = postFixture();
  const other = JSON.stringify([{ number: 9, auto_merge: { enabled_at: "2026-10-27T10:00:00Z" } }, { number: 7, auto_merge: null }]);
  const r = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), FAKE_ARM_BOARD: other }, files);
  assert.equal(r.arm.status, 0, r.arm.stderr);
  assert.equal(r.arm.calls.some(c => c.startsWith("gh pr merge ")), false, "#9 is armed onto the same tip: #7 waits");
  assert.deepEqual(JSON.parse(r.arm_retry), { number: 7, head: HEAD7 }, "and is re-gated once #9 has moved the tip");
  const self = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), FAKE_ARM_BOARD: JSON.stringify([{ number: 7, auto_merge: {} }]) }, files);
  assert.equal(self.arm.calls.filter(c => c.startsWith("gh pr merge ")).length, 1, "its own earlier arm is no other PR");
  const unread = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), FAKE_ARM_BOARD: "not json" }, files);
  assert.equal(unread.arm.calls.some(c => c.startsWith("gh pr merge ")), false, "unreadable: no arm (fail closed)");
  assert.deepEqual(JSON.parse(unread.arm_retry), { number: 7, head: HEAD7 });
});

// The final serialized arm runs after the earlier trusted/post checks. Its queue can have changed meanwhile.
test("#6055: the production arm rechecks whether this exact head is boarded before merging it alone", () => {
  const run = LAND.jobs.arm.steps.find(s => s.id === "arm").run;
  const entry = (number, sha, ref) => ({ number, head: { sha, ref, repo: { full_name: "o/r" } },
    state: "open", base: { ref: DEPLOY_BRANCH, repo: { full_name: "o/r" } }, draft: false, labels: [{ name: "land" }], auto_merge: null });
  const car = entry(7, HEAD7, "fix/car"), sibling = entry(8, "d".repeat(40), "fix/sibling");
  const wrapper = { ...entry(99, TIP_B, "train/fold"), labels: [{ name: "land" }, { name: "train" }],
    body: `<!-- merge-train ${JSON.stringify({ base: TIP_A, cars: [car, sibling].map(p => ({
      pr: p.number, head: p.head.sha, ref: p.head.ref,
    })) })} -->` };
  const checks = (state, head = TIP_B) => JSON.stringify({ data: { repository: { pullRequest: {
    mergeable: "MERGEABLE", headRefOid: head, commits: { nodes: [{ commit: { oid: head, status: { context: { state } } } }] },
  } } } });
  const ciCheck = (name, conclusion, status = "completed") => JSON.stringify({ check_runs: [{
    name, app: { slug: "github-actions" }, status, conclusion,
  }] });
  const ciRuns = (...runs) => JSON.stringify({ workflow_runs: runs.map(([id, status, conclusion]) => ({
    id, status, conclusion, head_sha: TIP_B, path: ".github/workflows/ci.yml",
  })) });
  const siblingRead = (state, merged_at) => ({ FAKE_PRS: JSON.stringify({
    7: JSON.parse(pr7()), 8: { ...sibling, state, merged_at },
  }) });
  const oldBase = { ...wrapper, body: wrapper.body.replace(TIP_A, "0".repeat(40)) };
  const board = [car, sibling, wrapper];
  const firstPage = Array.from({ length: 100 }, (_, i) => entry(100 + i, HEAD7, `fix/other-${i}`));
  const go = (pulls, extra = {}) => runStep(run, {
    ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), NOW_TIP: TIP_A, FAKE_PR: pr7(),
    LAND_TOKEN: "land-token", GITHUB_TOKEN: "read-token", FAKE_STATUSES: OWN_GATE,
    FAKE_ARM_BOARD: JSON.stringify(pulls), FAKE_WRAPPER_CHECKS: checks("PENDING"), ...extra,
  });
  const merges = result => result.calls.filter(call => call.startsWith("gh pr merge "));
  for (const [why, pulls, extra, retry] of [
    ["eligible wrapper", board, {}, false],
    ["a newer run is in progress", board, {
      FAKE_RUNS: ciRuns([9, "completed", "failure"], [10, "in_progress", null]),
    }, false],
    ["viable ancestor base", [car, sibling, oldBase], { FAKE_ARM_COMPARE: '{"status":"ahead"}' }, false],
    ["unreadable ancestry", [car, sibling, oldBase], { FAKE_ARM_COMPARE: "null" }, true],
    ["advisory-only red", board, { FAKE_CHECKS: ciCheck("advisory", "failure") }, false],
    ["merged sibling", [car, wrapper], siblingRead("closed", "2026-11-21T00:00:00Z"), false],
    ["missing sibling reopened during pagination", [car, wrapper], siblingRead("open", null), true],
    ["wrapper on the second page", firstPage, { FAKE_ARM_BOARD_PAGE2: JSON.stringify(board) }, false],
    ["unreadable wrapper", board, { GH_QUEUE_FAILURE: "checks" }, true],
    ["failed second page after a partial queue", firstPage, { GH_QUEUE_FAILURE: "list" }, true],
    ["wrapper moved during checks read", board, { FAKE_WRAPPER_CHECKS: checks("FAILURE", HEAD7) }, true],
  ]) {
    const result = go(pulls, extra);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(merges(result), [], why);
    assert.deepEqual(JSON.parse(result.out.retry ?? "null"), retry ? { number: 7, head: HEAD7 } : null, why);
  }
  for (const [why, pulls, extra] of [
    ["standalone", [car], {}],
    ["sibling closed without merging", [car, wrapper], siblingRead("closed", null)],
    ["standalone after a full first page", firstPage, { FAKE_ARM_BOARD_PAGE2: JSON.stringify([car]) }],
    ["held wrapper", [car, sibling, { ...wrapper, labels: [...wrapper.labels, { name: "hold" }] }], {}],
    ["stale sibling", [car, { ...sibling, head: { ...sibling.head, sha: "e".repeat(40) } }, wrapper], {}],
    ["fork wrapper", [car, sibling, { ...wrapper, head: { ...wrapper.head, repo: { full_name: "fork/r" } } }], {}],
    ["wrapper gate failed", board, { FAKE_WRAPPER_CHECKS: checks("FAILURE") }],
    ...["cancelled", "failure", "timed_out", "startup_failure"].map(conclusion =>
      [`latest CI run ended ${conclusion} before posting its check`, board,
        { FAKE_RUNS: ciRuns([9, "in_progress", null], [10, "completed", conclusion]) }]),
    ["pending CI check with a terminal run", board, { FAKE_CHECKS: ciCheck("CI", null, "in_progress"),
      FAKE_RUNS: ciRuns([10, "completed", "cancelled"]) }],
    ["nested train sibling", [car, { ...sibling, head: { ...sibling.head, ref: "train/nested" } },
      { ...wrapper, body: wrapper.body.replace("fix/sibling", "train/nested") }], {}],
    ["wrapper CI failed", board, { FAKE_CHECKS: ciCheck("CI", "failure") }],
    ["unrelated base", [car, sibling, oldBase], { FAKE_ARM_COMPARE: '{"status":"diverged"}' }],
  ]) {
    const result = go(pulls, extra);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(merges(result), [`gh pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`], why);
  }
  const quota = go(board, { GH_QUEUE_FAILURE: "checks", GH_WRAPPER_ERROR: "HTTP 429: Too Many Requests" });
  assert.deepEqual(merges(quota), []);
  assert.notEqual(quota.status, 0);
  assert.equal(quota.out.backoff, "true");
  assert.equal(quota.out.retry, undefined);
  const cleanRace = go([car], {
    FAKE_ARM_BOARD_AFTER: JSON.stringify(board),
    GH_CLEAN_PATH: "true", GH_MERGE_RC: "1", GH_MERGE_STDERR: "Pull request is in clean status (enablePullRequestAutoMerge)",
    GH_MERGE_RC2: "0",
  });
  assert.equal(cleanRace.status, 0, cleanRace.stderr);
  assert.equal(cleanRace.out.retry, undefined);
  assert.deepEqual(merges(cleanRace), [`gh pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`],
    "a wrapper formed after the first merge call prevents the direct merge fallback");
});

// Execute both production shell steps with separate processes, as Actions does.
// The production step expression decides whether the second shell may execute.
function postThenArm(postEnv = {}, armEnv = {}, files) {
  const post = LAND.jobs.post.steps.find(s => s.id === "post"), arm = LAND.jobs.arm.steps.find(s => s.id === "arm");
  const p = runStep(post.run, postEnv, files);
  const shouldArm = ghExpr(LAND.jobs.arm.if, { needs: { resolve: { result: "success" }, post: { result: p.status === 0 ? "success" : "failure", outputs: { arm: p.out.arm || "" } } } });
  const a = shouldArm ? runStep(arm.run, { GITHUB_TOKEN: "read-token", LAND_TOKEN: "land-token", FAKE_STATUSES: OWN_GATE, ...armEnv, ARM: p.out.arm }) : null;
  return { post: p, arm: a, retry: p.out.retry || "", arm_retry: a?.out.retry || "", result: p.status === 0 && (!a || a.status === 0) ? "success" : "failure" };
}

function postFixture() {
  const line = `= merge-gate passed — open=ok hold=ok plan=ok ci=ok config=ok raise=ok ci-proof=10:1:1 pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const env = { GH_TOKEN: "read-token", DISARM_TOKEN: "land-token", PRS: JSON.stringify([{ number: 7, head: HEAD7 }]), NOTASKED: "[]", DISARM: "[]",
    PAUSED: "false", AT: "2026-10-27T10:00:05Z", TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 0, line, tip: TIP_A }]),
    NOW_TIP: TIP_A, FAKE_PR: pr7(), FAKE_RUNS: postRuns(), FAKE_CHECKS: postChecks() };
  return { env, files: { "verdicts/7.json": JSON.stringify({ number: 7, head: HEAD7, code: 0, line, tip: TIP_A, out: "rows" }) } };
}

test("land.yml post: the pass-time CI re-read counts only the PR's own ci.yml run (pull_request; a bot/ ref's dispatch)", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const runs = (o, ref) => postRuns(o, ref);
  const withRef = (ref) => pr7({ head: { sha: HEAD7, ref } });
  const ok = runStep(post.run, { ...env, FAKE_PR: withRef("cursor/x"), FAKE_RUNS: runs({ event: "pull_request" }) }, files);
  assert.ok(ok.out.arm, ok.stdout + ok.stderr);
  for (const [event, ref, branch] of [["workflow_dispatch", "cursor/x", "cursor/x"], ["schedule", "cursor/x", "cursor/x"], [undefined, "cursor/x", "cursor/x"], ["workflow_dispatch", "bot/fold", "bot/other"]]) {
    const r = runStep(post.run, { ...env, FAKE_PR: withRef(ref), FAKE_RUNS: runs({ event, head_branch: branch }) }, files);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out.arm, "", `${event} on ${branch} (PR ref ${ref}) is not the PR's CI: never posted as a pass`);
  }
  const bot = runStep(post.run, { ...env, FAKE_PR: withRef("bot/fold"), FAKE_RUNS: runs({ event: "workflow_dispatch" }, "bot/fold") }, files);
  assert.ok(bot.out.arm, "the fold bot's dispatched CI on its own branch still counts");
});

test("land.yml post requires the current trusted CI proof even for a credited head", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const go = (overrides) => runStep(post.run, { ...env, ...overrides }, files);
  const foreign = postRun({ pull_requests: [{ ...postSubject, number: 8 }] });
  const replacement = postRun({ id: 11, check_suite_id: 2 });
  const foreignGreen = go({ FAKE_RUNS: JSON.stringify({ workflow_runs: [foreign] }) });
  const differentGreen = go({ FAKE_RUNS: JSON.stringify({ workflow_runs: [replacement] }),
    FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(replacement)] }) });
  assert.equal(foreignGreen.out.arm, "");
  assert.equal(differentGreen.out.arm, "");

  const prior = workflowRun(ciSubject(DEPLOY_BRANCH, "cursor/x", TIP_B), { id: 10, check_suite_id: 1 });
  const trusted = JSON.parse(env.TRUSTED);
  trusted[0].line = trusted[0].line.replace(" ci-proof=", ` credited=${TIP_B} ci-proof=`);
  const credit = (current) => go({
    TRUSTED: JSON.stringify(trusted),
    FAKE_RUNS: JSON.stringify({ workflow_runs: current ? [prior, current] : [prior] }),
    FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(prior, { id: 1 }),
      ...(current ? [workflowCheck(current, { conclusion: "failure" })] : [])] }),
  });
  assert.ok(credit().out.arm, "the scoped prior proof can still be credited");
  const red = credit(replacement);
  assert.equal(red.out.arm, "", "red on the current head vetoes the credited success");
  assert.deepEqual(JSON.parse(red.out.retry), [{ number: 7, head: HEAD7 }]);
});

test("#9702 m1: the land.yml PLAN_JQ port agrees with merge-gate's planRow on fuzzed bodies", () => {
  const parts = ["## Plan", "## Plan:", "## Planning", "##\tPlan x", "  ## Plan", "## Hand-off", "### Sub", "- [x] done", "- [ ] open",
    "* [X] ok", "- [~] def", "- [ ] ~~gone~~ why", "- [ ] Deferred: later", "- [ ] **deferred:** x", "- [ ] land: go", "- [ ] **land:** go",
    "- [ ] READY to land", "- [ ] READY tomorrow", "- [ ]", "  - [ ]   ", "-[ ] nospace", "<!-- - [ ] hidden -->", "<!--", "-->",
    "<!-- CURSOR_AGENT_PR_BODY_BEGIN -->", "<!-- CURSOR_AGENT_PR_BODY_END -->", "text", "", "- [ ] **now:** step", "\t- [ ] tab", " "];
  const seps = ["\n", "\r\n", "\r", " "];
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const cases = [{ body: null, user: { login: "x" } }, { body: null, user: { login: "a[bot]" } }, { user: null }];
  for (let i = 0; i < 1500; i++) {
    let b = "";
    for (let j = 1 + rnd(9); j > 0; j--) b += parts[rnd(parts.length)] + seps[rnd(seps.length)];
    cases.push({ body: b, user: { login: rnd(5) ? "dev" : "fold[bot]" } });
  }
  const r = spawnSync("jq", ["-c", `${LAND.env.PLAN_JQ} [.[] | plan_ok(.user.login // "")]`], { input: JSON.stringify(cases), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  const wrong = cases.filter((c, i) => planRow(c.body, c.user?.login || "").ok !== got[i]);
  assert.deepEqual(wrong.slice(0, 3), [], "post and arm refuse exactly the bodies the trusted plan row refuses");
  assert.ok(got.some((x) => !x) && got.some((x) => x), "the fuzz covers both verdicts");
});

test("land post and arm reject same-head reopened Plan before writing success or merging", () => {
  const { env, files } = postFixture();
  const open = pr7({ body: OPEN_PLAN });
  const successPosts = (r) => r.calls.filter((c) => c.startsWith("body ") && JSON.parse(c.slice(5)).state === "success");
  const merges = (r) => r?.calls.filter((c) => c.startsWith("gh pr merge ")) || [];
  // Reopened before post: no success, no arm, a re-gate of the same head.
  const before = postThenArm({ ...env, FAKE_PR: open }, {}, files);
  assert.deepEqual(successPosts(before.post), [], before.post.stdout + before.post.stderr);
  assert.equal(before.arm, null, "no arm after a refused post");
  assert.deepEqual(JSON.parse(before.retry), [{ number: 7, head: HEAD7 }]);
  // Reopened between post and arm: the arm route refuses and re-gates.
  const between = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: open }, files);
  assert.ok(between.arm, between.post.stdout + between.post.stderr);
  assert.deepEqual(merges(between.arm), [], between.arm.stdout);
  assert.deepEqual(JSON.parse(between.arm_retry), { number: 7, head: HEAD7 });
  // Reopened while auto-merge is refused for clean status: no direct merge.
  const clean = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), FAKE_PR_AFTER: open, GH_CLEAN_PATH: "true",
    GH_MERGE_RC: "1", GH_MERGE_STDERR: "Pull request is in clean status (enablePullRequestAutoMerge)" }, files);
  assert.equal(merges(clean.arm).length, 1, clean.arm.stdout + clean.arm.stderr);
  assert.deepEqual(JSON.parse(clean.arm_retry), { number: 7, head: HEAD7 });
  // Controls: a Hand-off-only edit still merges; a hold still blocks.
  const handoff = pr7({ body: `${CLOSED_PLAN}\n\n## Hand-off\n- [ ] head: moved note` });
  assert.equal(merges(postThenArm({ ...env, FAKE_PR: handoff }, { NOW_TIP: TIP_A, FAKE_PR: handoff }, files).arm).length, 1);
  const held = pr7({ labels: [{ name: "land" }, { name: "hold" }] });
  assert.deepEqual(merges(postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: held }, files).arm), []);
});

test("credited clean sync accepts pending H1 and rejects H1 turning red before post", () => {
  const { env, files } = postFixture();
  const merges = (r) => r?.calls.filter((c) => c.startsWith("gh pr merge ")) || [];
  const prior = workflowRun(ciSubject(DEPLOY_BRANCH, "cursor/x", TIP_B), { id: 10, check_suite_id: 1 });
  const trusted = JSON.parse(env.TRUSTED);
  trusted[0].line = trusted[0].line.replace(" ci-proof=", ` credited=${TIP_B} ci-proof=`);
  const credited = { ...env, TRUSTED: JSON.stringify(trusted), FAKE_RUNS: JSON.stringify({ workflow_runs: [prior] }),
    FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(prior, { id: 1 })] }) };
  const h1 = postRun({ id: 11, check_suite_id: 2 });
  const h1Pending = { FAKE_RUNS: JSON.stringify({ workflow_runs: [{ ...h1, status: "in_progress", conclusion: null }] }),
    FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(h1, { status: "in_progress", conclusion: null })] }) };
  const h1Red = { FAKE_RUNS: JSON.stringify({ workflow_runs: [{ ...h1, conclusion: "failure" }] }),
    FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(h1, { conclusion: "failure" })] }) };
  const h1Green = { FAKE_RUNS: JSON.stringify({ workflow_runs: [h1] }), FAKE_CHECKS: JSON.stringify({ check_runs: [workflowCheck(h1)] }) };
  const pending = postThenArm(credited, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...h1Pending }, files);
  assert.deepEqual(JSON.parse(pending.post.out.arm), { number: 7, head: HEAD7, tip: TIP_A, credited: TIP_B }, "the receipt names the credit");
  assert.equal(merges(pending.arm).length, 1, pending.arm.stdout + pending.arm.stderr);
  assert.equal(merges(postThenArm(credited, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...h1Green }, files).arm).length, 1, "a green H1 confirms the credit");
  const red = postThenArm(credited, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...h1Red }, files);
  assert.deepEqual(merges(red.arm), [], red.arm.stdout);
  assert.deepEqual(JSON.parse(red.arm_retry), { number: 7, head: HEAD7 });
  // The clean-status direct route re-reads H1 too.
  const clean = postThenArm(credited, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...h1Pending, FAKE_CHECKS_AFTER: h1Red.FAKE_CHECKS,
    GH_CLEAN_PATH: "true", GH_MERGE_RC: "1", GH_MERGE_STDERR: "Pull request is in clean status (enablePullRequestAutoMerge)" }, files);
  assert.equal(merges(clean.arm).length, 1, "only the refused auto-merge call: no direct merge");
  assert.deepEqual(JSON.parse(clean.arm_retry), { number: 7, head: HEAD7 });
  // An uncredited receipt never reads H1's CI in arm.
  const plain = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...h1Red }, files);
  assert.equal(merges(plain.arm).length, 1);
  assert.equal(plain.arm.calls.some((c) => c.includes("check-runs")), false);
});

test("land.yml post (finding 8): every `= merge-gate error, will retry` path hands the PR to retry", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const retried = (r) => JSON.parse(r.out.retry || "[]").map((x) => x.number);
  const titles = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)).description);
  let r = runStep(post.run, env, {});
  assert.equal(r.status, 0, r.stderr);
  assert.ok(titles(r)[0].startsWith("= merge-gate error, will retry"), titles(r)[0]);
  assert.deepEqual(retried(r), [7], "no verdict artifact: retried");
  r = runStep(post.run, { ...env, NOW_TIP: "" }, files);
  assert.ok(titles(r)[0].startsWith("= merge-gate error, will retry — could not read the deploy tip"), titles(r)[0]);
  assert.deepEqual(retried(r), [7], "deploy tip unread: retried");
  r = runStep(post.run, env, { "verdicts/7.json": JSON.stringify({ number: 7, head: TIP_B, code: 0, line: "x", tip: TIP_A, out: "rows" }) });
  assert.deepEqual(retried(r), [7], "a verdict for another head: retried");
  r = runStep(post.run, env, { "verdicts/7.json": JSON.stringify({ number: 7, head: HEAD7, code: 2, line: "= merge-gate refused", tip: TIP_A, out: "rows" }) });
  assert.deepEqual(retried(r), [], "a refusal is a verdict, never retried");
});

test("land.yml combined steps: failed post or rejected status write cannot arm", () => {
  const { env, files } = postFixture();
  const missing = { ...env }; delete missing.PAUSED;
  let r = postThenArm(missing, {}, files);
  assert.notEqual(r.post.status, 0, r.post.stderr);
  assert.equal(r.arm, null);
  assert.equal(r.result, "failure");
  assert.equal(ghExpr(LAND.jobs.arm.if,
    { needs: { resolve: { result: "success" }, post: { result: "failure", outputs: { arm: '{"number":7}' } } } }), false, "a failed post's partial candidate never arms");
  r = postThenArm({ ...env, GH_POST_RC: "1" }, {}, files);
  assert.equal(r.arm, null, "status POST failed: no gated head was emitted");
  assert.equal(r.post.out.arm, "");
  assert.equal(r.result, "failure", "an unpublished required gate fails the post job");
  assert.deepEqual(JSON.parse(r.retry), [{ number: 7, head: HEAD7 }], "a transient write error gets a bounded retry");
});

test("land.yml post (#6700): a 2xx status POST with an empty body is written; a non-2xx still fails", () => {
  const { env, files } = postFixture();
  const r = postThenArm({ ...env, FAKE_POST_BODY: "" }, {}, files);
  assert.equal(r.post.status, 0, r.post.stderr);
  assert.ok(r.post.out.arm, "the empty-body write counts as WROTE: the pass is handed to arm");
  assert.deepEqual(JSON.parse(r.retry || "[]"), [], "no write-failure retry");
  assert.equal(r.result, "success");
  const failed = postThenArm({ ...env, FAKE_POST_BODY: "", GH_POST_RC: "1", GH_POST_ERR: "gh: Validation Failed (HTTP 422)" }, {}, files);
  assert.equal(failed.result, "failure", "a rejected POST is still a write failure");
  assert.equal(failed.arm, null);
});

test("land.yml post backs off installation quota and HTTP 429 without dispatching a pre-existing retry", () => {
  const { env } = postFixture();
  for (const message of ["gh: API rate limit exceeded for installation (HTTP 403)", "gh: Too Many Requests (HTTP 429)"]) {
    // A missing artifact normally queues a retry even before the status write fails.
    const r = postThenArm({ ...env, GH_POST_RC: "1", GH_POST_ERR: message }, {}, {});
    assert.equal(r.result, "failure");
    assert.equal(r.arm, null);
    assert.deepEqual(JSON.parse(r.retry), []);
    assert.equal(r.post.summary.trim().split("\n").at(-1), "GitHub rate limited this run; deferring immediate re-gates to the next sweep.");
  }
});

test("land.yml post distinguishes an unreadable live CI check from a real CI veto", () => {
  const { env, files } = postFixture();
  const quota = postThenArm({ ...env, GH_CHECKS_READ_ERR: "gh: rate limit exceeded (HTTP 403)" }, {}, files);
  assert.equal(quota.result, "failure");
  assert.deepEqual(JSON.parse(quota.retry), []);
  const transient = postThenArm({ ...env, GH_CHECKS_READ_ERR: "gh: Bad Gateway (HTTP 502)" }, {}, files);
  assert.equal(transient.result, "failure");
  assert.deepEqual(JSON.parse(transient.retry), [{ number: 7, head: HEAD7 }]);
  const running = postThenArm({ ...env, FAKE_CHECKS: JSON.stringify({ check_runs: [] }) }, {}, files);
  assert.equal(running.result, "success");
  assert.equal(running.arm, null);
});

test("only an authenticated trusted-row quota result suppresses re-gates", () => {
  const { env, files } = postFixture();
  const quota = { number: 7, head: HEAD7, code: 4, line: "= merge-gate deferred", tip: "" };
  const deferred = postThenArm({ ...env, TRUSTED: JSON.stringify([quota]) }, {}, files);
  assert.equal(deferred.result, "failure");
  assert.deepEqual(JSON.parse(deferred.retry), []);
  assert.equal(deferred.post.calls.some(c => c.startsWith("body ") && JSON.parse(c.slice(5)).state === "pending"), true);
  const forged = postThenArm(env, {}, { "verdicts/7.json": JSON.stringify({ ...quota, out: "gh: API rate limit exceeded for installation (HTTP 403)" }) });
  assert.deepEqual(JSON.parse(forged.retry), [{ number: 7, head: HEAD7 }]);
});

test("land.yml post keeps a newer status when a quota response prevents reading its provenance", () => {
  const { env, files } = postFixture();
  const newer = [{ context: "gate", created_at: "2026-10-27T10:00:06Z", creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/2" }];
  const r = postThenArm({ ...env, FAKE_STATUSES: JSON.stringify(newer), GH_RUN_READ_ERR: "gh: secondary rate limit (HTTP 403)" }, {}, files);
  assert.equal(r.result, "failure");
  assert.deepEqual(JSON.parse(r.retry), []);
  assert.equal(r.post.calls.some(c => c.includes("--method POST")), false);
});

test("land.yml combined steps: live veto and head/tip races survive the removed queue boundary", () => {
  const { env, files } = postFixture();
  for (const changed of [
    { PAUSED: "true" }, { FAKE_PR: pr7({ state: "closed" }) }, { FAKE_PR: pr7({ draft: true }) },
    { FAKE_PR: pr7({ head: { sha: TIP_B } }) }, { FAKE_PR: pr7({ labels: [] }) },
    { FAKE_PR: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) },
  ]) {
    const r = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), ...changed }, files);
    assert.ok(r.post.out.arm, "post selected the candidate before the state changed");
    assert.equal(r.arm.status, 0, r.arm.stderr);
    assert.equal(r.arm.calls.some(c => c.includes("pr merge ")), false, JSON.stringify(changed));
    assert.equal(r.arm_retry, "", "a veto is not a tip retry");
  }
  const moved = postThenArm(env, { NOW_TIP: TIP_B, FAKE_PR: pr7() }, files);
  assert.deepEqual(JSON.parse(moved.arm_retry), { number: 7, head: HEAD7 });
  assert.equal(moved.arm.calls.some(c => c.includes("pr merge ")), false);
});

test("land.yml combined steps: token fallback, one pinned merge and unknown errors retain terminal outcomes", () => {
  const { env, files } = postFixture();
  for (const token of ["land-token", ""]) {
    const r = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), LAND_TOKEN: token }, files);
    assert.equal(r.result, "success");
    assert.equal(r.arm.calls.filter(c => c.includes("pr merge ")).length, 1);
    assert.deepEqual(r.arm.calls.filter(c => c.startsWith("gh pr merge ")),
      [`gh pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`]);
    assert.deepEqual(r.arm.calls.filter(c => c.startsWith("merge-token=")), [`merge-token=${token || "read-token"}`]);
    const warning = token ? "" : "::warning::a merge made by GITHUB_TOKEN will not start pages.yml; set LAND_TOKEN, see .claude/skills/steward/references/vendors.md\n";
    assert.equal(r.arm.stdout, `${warning}\narmed (or merged) #7 @ ${HEAD7.slice(0, 12)} onto ${TIP_A.slice(0, 12)} with ${token ? "LAND_TOKEN" : "GITHUB_TOKEN"}\n`);
  }
  const failed = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), GH_MERGE_RC: "17", GH_MERGE_STDERR: "unknown merge failure" }, files);
  assert.equal(failed.result, "failure");
  assert.equal(failed.arm.status, 17);
  assert.equal(failed.arm.stderr, "unknown merge failure\n");
  assert.equal(failed.arm_retry, "");
  assert.equal(failed.arm.calls.filter(c => c.includes("pr merge ")).length, 1);
});

test("land.yml post phase: one deadline includes download, expires closed and preserves core failure status", () => {
  const job = LAND.jobs.post, budget = job.steps.find(s => s.id === "post_budget"), post = job.steps.find(s => s.id === "post");
  const before = Math.floor(Date.now() / 1000);
  const clock = runStep(budget.run, {});
  const after = Math.floor(Date.now() / 1000);
  assert.equal(clock.status, 0, clock.stderr);
  assert.ok(Number(clock.out.deadline) >= before + 600 && Number(clock.out.deadline) <= after + 600);
  assert.equal(clock.calls.length, 0, "trusted budget clock needs no API or repo code");
  const { env, files } = postFixture();
  for (const [deadline, status] of [[String(before - 1), 124], ["invalid", 1], ["", 1]]) {
    const r = postThenArm({ ...env, POST_DEADLINE: deadline }, {}, files);
    assert.equal(r.post.status, status, r.post.stderr);
    assert.equal(r.post.calls.length, 0, "expired or invalid phase budget cannot post or arm");
    assert.equal(r.arm, null);
    assert.equal(r.retry, "");
  }
  const core = post.run.split("<<'LAND_POST'\n")[1].split("\nLAND_POST")[0];
  const failedEnv = { ...env, TRUSTED: "malformed" };
  const original = runStep("set -e -o pipefail\n" + core, failedEnv, files);
  const wrapped = runStep(post.run, failedEnv, files);
  assert.notEqual(original.status, 0, "jq fails in the original Actions Bash failure mode");
  assert.equal(wrapped.status, original.status, "the envelope preserves the core's exact non-timeout status");
  assert.deepEqual(wrapped.out, original.out, "the envelope preserves file-command outputs on failure");
  assert.ok(wrapped.stderr.length > 0, "core diagnostics remain visible");
});

test("land.yml post phase: timeout stops blocked API work without arming and does not re-source BASH_ENV", () => {
  const post = LAND.jobs.post.steps.find(s => s.id === "post"), { env, files } = postFixture();
  const r = runStep(`mkfifo wait; exec 9<>wait\nexport POST_DEADLINE=$(( $(date -u +%s) + 4 ))\n${post.run}`,
    { ...env, GH_STALL: "true" }, files);
  assert.equal(r.status, 124, r.stderr);
  assert.ok(r.calls.length > 0, "the real timeout interrupted a started API call");
  assert.equal(r.out.arm, undefined);
  assert.equal(r.calls.some(c => c.includes("pr merge ")), false);
  const clean = runStep(`export BASH_ENV="$PWD/startup.sh"\n${post.run}`, env,
    { ...files, "startup.sh": 'echo "unexpected second startup" >> "$GH_LOG"' });
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.out.arm), { number: 7, head: HEAD7, tip: TIP_A });
  assert.equal(clean.calls.filter(c => c === "unexpected second startup").length, 0);
});

test("land.yml combined outputs: retries survive a skipped or failed arm and stay deduplicated and bounded", () => {
  const { env, files } = postFixture();
  const retry = r => runStep(LAND.jobs.retry.steps.at(-1).run, { ATTEMPT: "0", POST_RETRY: r.retry, ARM_RETRY: r.arm_retry });
  let combined = postThenArm(env, { NOW_TIP: TIP_A, NOW_TIP_AFTER: TIP_B, FAKE_PR: pr7(), GH_MERGE_RC: "17",
    GH_MERGE_STDERR: "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)" }, files);
  assert.equal(combined.result, "success", "the known race hands off to re-gating, never repeats merge");
  assert.deepEqual(JSON.parse(combined.arm_retry), { number: 7, head: HEAD7 });
  let dispatched = retry(combined);
  assert.equal(dispatched.status, 0, dispatched.stderr);
  assert.equal(dispatched.calls.filter(c => c.includes("--method POST")).length, 1);
  combined = postThenArm({ ...env, NOW_TIP: TIP_B }, {}, files);
  assert.equal(combined.arm, null, "stale post tip skips arm");
  dispatched = retry(combined);
  assert.equal(dispatched.calls.filter(c => c.includes("--method POST")).length, 1, "post's retry propagates without an arm step");
  combined = postThenArm({ ...env, PRS: JSON.stringify([{ number: 7, head: HEAD7 }, { number: 8, head: TIP_B }]) },
    { NOW_TIP: TIP_A, FAKE_PR: pr7(), GH_MERGE_RC: "17", GH_MERGE_STDERR: "unknown merge failure" }, files);
  assert.equal(combined.result, "failure");
  assert.equal(combined.arm.status, 17);
  assert.deepEqual(JSON.parse(combined.retry), [{ number: 8, head: TIP_B }], "earlier post output survives the later arm failure");
  assert.equal(combined.arm_retry, "");
  dispatched = retry(combined);
  assert.equal(dispatched.calls.filter(c => c.includes("--method POST")).length, 1);
  assert.deepEqual(dispatched.calls.filter(c => c.includes("--method POST")),
    [`gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[pr]=8 -f inputs[head]=${TIP_B} -f inputs[attempt]=1`],
    "the retry still reaches the API despite failed arm");
});

test("#9833: live destination checks block gate success and both arm paths", () => {
  const { env, files } = postFixture();
  const arm = { NOW_TIP: TIP_A, FAKE_PR: pr7() };
  const wrongRef = pr7({ base: { ref: "other", repo: { full_name: "o/r" } } });
  const wrongRepo = pr7({ base: { ref: DEPLOY_BRANCH, repo: { full_name: "else/r" } } });
  const merges = (result) => result.calls.filter((c) => c.startsWith("gh pr merge "));
  for (const off of [wrongRef, wrongRepo, pr7({ base: { ref: DEPLOY_BRANCH } })]) {
    const beforePost = postThenArm({ ...env, FAKE_DESTINATION: off }, arm, files);
    assert.equal(beforePost.arm, null);
    assert.match(beforePost.post.stdout, /deploy destination changed or unreadable/);
    assert.equal(beforePost.post.calls.some((c) => c.includes(" --method POST ") && c.includes("/statuses/")), false);
    assert.deepEqual(merges(postThenArm(env, { ...arm, FAKE_PR: off }, files).arm), []);
    const afterQueue = postThenArm(env, { ...arm, FAKE_DESTINATION: off }, files);
    assert.deepEqual(merges(afterQueue.arm), []);
    assert.match(afterQueue.arm.stdout, /deploy destination changed or unreadable/);
  }
  const clean = postThenArm(env, { ...arm, GH_CLEAN_PATH: "true", GH_MERGE_RC: "1",
    GH_MERGE_STDERR: "Pull request is in clean status (enablePullRequestAutoMerge)", FAKE_DESTINATION_AFTER: wrongRef }, files);
  assert.deepEqual(merges(clean.arm), [`gh pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`]);
  assert.match(clean.arm.stdout, /deploy destination changed or unreadable/);
});

test("#9833: arm rechecks the wrapper's cars with the live queue", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const valid = JSON.parse(pr7());
  const sibling = { ...valid, number: 8, head: { sha: TIP_B, ref: "fix/sibling" } };
  const body = `<!-- merge-train ${JSON.stringify({ base: TIP_A, cars: [{ pr: 8, head: TIP_B }] })} -->`;
  const wrapper = { ...valid, head: { ...valid.head, ref: "train/fold" }, labels: [{ name: "land" }, { name: "train" }], body, user: { login: "github-actions[bot]" } };
  const go = (car, inventory) => runStep(run, { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }),
    NOW_TIP: TIP_A, FAKE_STATUSES: OWN_GATE, FAKE_PR: JSON.stringify(wrapper), FAKE_PRS: JSON.stringify({ 7: wrapper, 8: car }),
    FAKE_ARM_BOARD: JSON.stringify(inventory) });
  const off = { ...sibling, base: { ...sibling.base, ref: "other" } };
  for (const car of [off, { ...off, state: "closed", merged_at: "2026-12-10T00:00:00Z" }]) {
    const r = go(car, [wrapper]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /car #8 no longer matches this train/);
    assert.equal(r.calls.some((c) => c.startsWith("gh pr merge ")), false);
  }
  for (const [car, inventory] of [[sibling, [wrapper, sibling]], [{ ...sibling, state: "closed", merged_at: "2026-12-10T00:00:00Z" }, [wrapper]]]) {
    const r = go(car, inventory);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.calls.filter((c) => c.startsWith("gh pr merge ")).length, 1);
  }
});

test("land.yml arm: a tip that moved is the ONLY skip handed to retry; any other veto is not", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const ARM = JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A });
  const go = (pr, now, extra = {}) => runStep(run, { ARM, FAKE_PR: pr, NOW_TIP: now, LAND_TOKEN: "", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE, ...extra });
  let r = go(pr7(), TIP_B);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 });
  assert.ok(!r.calls.some((c) => /pr merge/.test(c)), "never arms onto an ungated tip");
  r = go(pr7({ labels: [{ name: "land" }, { name: "hold" }] }), TIP_B);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.retry, undefined, "`hold` set: no re-gate");
  r = go(pr7({ head: { sha: "d".repeat(40) } }), TIP_B);
  assert.equal(r.out.retry, undefined, "head moved: its push re-gates");
  r = go(pr7(), TIP_A);
  assert.equal(r.out.retry, undefined);
  assert.ok(r.calls.some((c) => c.includes(`pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`)), "same tip: arms as before");
  // 2026-11-10: the newest `gate` on the head must be this run's own success, and this run the deploy branch's land.yml.
  for (const [extra, why] of [
    [{ FAKE_STATUSES: "[]" }, "no gate status"],
    [{ FAKE_STATUSES: JSON.stringify([{ context: "gate", state: "success", creator: { login: "someone" }, target_url: "https://github.com/o/r/actions/runs/1" }]) }, "a success by another author"],
    [{ FAKE_STATUSES: JSON.stringify([{ context: "gate", state: "success", creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/2" }]) }, "another run's success"],
    [{ FAKE_STATUSES: JSON.stringify([{ context: "gate", state: "pending", creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/1" }]) }, "this run's status, not a success"],
    [{ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/land.yml@refs/heads/cursor/x" }, "a land.yml from another branch"],
  ]) {
    r = go(pr7(), TIP_A, extra);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.calls.some((c) => / pr merge /.test(c)), `${why}: never arms`);
    assert.match(r.summary, /not arming #7/, why);
  }
});

test("land.yml arm: only a proven base-modified race re-gates after a failed single merge call", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const error = "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)";
  const auth = { LAND_TOKEN: "land-token", GITHUB_TOKEN: "read-token" };
  const go = (extra = {}) => runStep(run, {
    ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(), NOW_TIP: TIP_A, FAKE_STATUSES: OWN_GATE,
    NOW_TIP_AFTER: TIP_B, ...auth,
    GH_MERGE_RC: "17", GH_MERGE_STDERR: error, ...extra,
  });
  const singleArm = (r) => assert.equal(r.calls.filter((c) => c.includes("pr merge ")).length, 1, "never retries the merge command");
  let r = go();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 });
  assert.equal(r.stderr.split("\n")[0], error, "original failure stays visible verbatim");
  assert.equal(r.summary, `::notice::not armed #7: deploy tip moved during arm ${TIP_A.slice(0, 12)} -> ${TIP_B.slice(0, 12)}; re-gating within the existing retry budget\n`);
  singleArm(r);
  const refusals = [
    { NOW_TIP_AFTER: TIP_A }, { NOW_TIP_AFTER: "" }, { NOW_TIP_AFTER: "invalid" },
    { GH_MERGE_STDERR: "GraphQL: Resource not accessible by integration" },
    { FAKE_PR_AFTER: pr7({ head: { sha: TIP_B } }) }, { FAKE_PR_AFTER: pr7({ draft: true }) },
    { FAKE_PR_AFTER: pr7({ state: "closed" }) }, { FAKE_PR_AFTER: pr7({ base: { ref: "other" } }) },
    { FAKE_PR_AFTER: pr7({ labels: [] }) },
    { FAKE_PR_AFTER: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) },
    { FAKE_PR_AFTER: "malformed" }, { PAUSED_AFTER: "true" },
    ...["tip", "pr"].map((GH_ARM_RECHECK_FAIL) => ({ GH_ARM_RECHECK_FAIL })),
  ];
  for (const extra of refusals) {
    r = go(extra);
    assert.equal(r.status, 17, JSON.stringify(extra) + r.stderr);
    assert.equal(r.out.retry, undefined, JSON.stringify(extra));
    assert.equal(r.summary, "", "refusal never claims that the PR was armed");
    assert.equal(r.stderr.split("\n")[0], extra.GH_MERGE_STDERR || error, "original merge error is preserved verbatim");
    singleArm(r);
    if (extra.GH_MERGE_STDERR) assert.equal(r.calls.filter((c) => c.includes("/branches/")).length, 1, "unrelated errors never enter recovery");
  }
  // #6797 row 2: an unreadable merge-pause re-read (an empty answer, or a failure that printed nothing) is re-read
  // through read_5xx and, twice unreadable, re-gated: never merged, never a pass on an unread pause.
  for (const extra of [{ PAUSED_AFTER: "" }, { GH_ARM_RECHECK_FAIL: "pause" }]) {
    r = go(extra);
    assert.equal(r.status, 0, JSON.stringify(extra) + r.stderr);
    assert.deepEqual(JSON.parse(r.out.retry || "null"), { number: 7, head: HEAD7 }, JSON.stringify(extra));
    assert.equal(r.calls.filter((c) => c.includes("/issues -f")).length, 3, "the first read, the re-read and its one retry");
    singleArm(r);
  }
  r = go({ GH_MERGE_RC: "0", GH_MERGE_STDERR: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.retry, undefined);
  assert.equal(r.summary, `armed (or merged) #7 @ ${HEAD7.slice(0, 12)} onto ${TIP_A.slice(0, 12)} with ${auth.LAND_TOKEN ? "LAND_TOKEN" : "GITHUB_TOKEN"}\n`);
  assert.equal(r.calls.filter((c) => c.includes("/branches/")).length, 1, "success has no recovery reads");
  singleArm(r);
});

test("land.yml arm: clean-status auto-merge refusal re-checks vetoes and tip, then one direct --merge", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const cleanErr = "GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)";
  const auth = { LAND_TOKEN: "land-token", GITHUB_TOKEN: "read-token" };
  const go = (extra = {}) => runStep(run, {
    ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(), NOW_TIP: TIP_A, FAKE_STATUSES: OWN_GATE,
    GH_MERGE_RC: "1", GH_MERGE_STDERR: cleanErr, GH_MERGE_RC2: "0", GH_MERGE_STDERR2: "", GH_CLEAN_PATH: "true",
    ...auth, ...extra,
  });
  let r = go();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.retry, undefined);
  assert.equal(r.stderr.split("\n")[0], cleanErr);
  const merges = r.calls.filter((c) => c.includes("pr merge "));
  assert.equal(merges.length, 2, "auto attempt then one direct merge");
  assert.equal(merges[0], `gh pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`);
  assert.equal(merges[1], `gh pr merge 7 --repo o/r --merge --match-head-commit ${HEAD7}`);
  assert.equal(r.calls.filter((c) => c.includes("/branches/")).length, 2, "re-reads deploy tip");
  assert.equal(r.calls.filter((c) => c.includes("/pulls/7") && !c.includes(" --jq .base")).length, 2, "re-reads PR vetoes");
  assert.equal(r.calls.filter((c) => c.includes("/pulls/7 --jq .base")).length, 2, "checks deployment destination before each merge attempt");
  assert.equal(r.summary, `merged #7 @ ${HEAD7.slice(0, 12)} onto ${TIP_A.slice(0, 12)} with LAND_TOKEN (PR was already CLEAN; auto-merge refused)\n`);
  r = go({ NOW_TIP_CLEAN: TIP_B });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 });
  assert.equal(r.calls.filter((c) => c.includes("pr merge ")).length, 1, "tip moved: no direct merge");
  r = go({ FAKE_PR_AFTER: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.retry, undefined);
  assert.equal(r.calls.filter((c) => c.includes("pr merge ")).length, 1, "hold set: no direct merge");
  r = go({ GH_MERGE_RC2: "17", GH_MERGE_STDERR2: "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)", NOW_TIP_AFTER: TIP_B });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 }, "direct merge base-modified falls through to re-gate");
  assert.equal(r.calls.filter((c) => c.includes("pr merge ")).length, 2);
});

test("--trusted: an empty deploy tip is an error, never a row that passes (#4625)", () => {
  const f = fakes();
  const req = (p) => (p === "branches/deploy-x" ? { json: { commit: { sha: "" } } } : f.deps.request(p));
  const v = evaluate({ pr: 7, ...f.deps, request: req, trusted: true });
  assert.match(v.error || "", /no tip sha/);
  assert.equal(v.ok, undefined);
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--trusted"], { ...f.deps, request: req, log: () => {} }) !== 0, true, "the CLI exits non-zero");
});

test("land.yml post: an empty tip on either leg is refused and re-gated, not equal to another empty tip (#4625)", () => {
  const run = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  assert.match(run, /\[ -z "\$ttip" \] \|\| \[ -z "\$tip" \][^\n]*\n[^\n]*\n\s*code=1; line="a gate leg returned no deploy tip[^\n]*\n\s*want_retry "\$n" "\$head"/);
  assert.ok(run.indexOf('-z "$ttip"') < run.indexOf('"$ttip" != "$tip"'), "the empty check runs before the equality check");
});

test("land.yml post: the two tip moves (trusted-rows vs land-gate, verdict vs deploy tip) are handed to retry, and so are the will-retry errors", () => {
  const run = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  assert.match(run, /the deploy tip moved between trusted-rows[^\n]*\n\s*#[^\n]*\n\s*want_retry "\$n" "\$head"/,
    "the trusted-rows/land-gate tip split asks for a re-gate");
  assert.match(run, /elif \[ "\$now" != "\$tip" \]; then\n[^\n]*deploy tip moved since the gate measured[^\n]*\n\s*want_retry "\$n" "\$head"/,
    "a verdict whose tip is no longer the deploy tip asks for a re-gate");
  assert.match(run, /posted ci=WAIT but CI is now[^\n]*\n\s*want_retry "\$n" "\$head"/, "#6045: a ci=WAIT posted after CI finished asks for a re-gate");
  assert.equal((run.match(/^\s*want_retry "/gm) || []).length, 9, "publication failures, tip moves, transient gate errors, late CI completion and a reopened live Plan can request a re-gate");
  assert.equal((run.match(/retry=\$\(jq/g) || []).length, 1, "one append, inside want_retry");
  assert.match(run, /echo "retry=\$retry"/);
});

test("land.yml post (STALE TIP): success only onto the tip the gate measured; a moved tip writes pending, re-gates and disarms", () => {
  const run = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  const ok0 = run.indexOf("0) #");
  assert.ok(ok0 > 0 && run.indexOf(`branches/$DEPLOY_BRANCH`, ok0) > ok0 && run.indexOf(`branches/$DEPLOY_BRANCH`, ok0) < run.indexOf("write_gate \"$head\" completed success", ok0),
    "the deploy tip is read after the verdict and before the success write");
  const line = `= merge-gate passed — open=ok hold=ok plan=ok ci=ok config=ok raise=ok ci-proof=10:1:1 pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const verdict = (code = 0) => ({ "verdicts/7.json": JSON.stringify({ number: 7, head: HEAD7, code, line, tip: TIP_A, out: "rows" }) });
  const env = (o = {}) => ({ GH_TOKEN: "t", DISARM_TOKEN: "lt", PRS: JSON.stringify([{ number: 7, head: HEAD7 }]), NOTASKED: "[]", DISARM: "[]",
    PAUSED: "false", AT: "2026-10-27T10:00:05Z", TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 0, line, tip: TIP_A }]),
    FAKE_PR: pr7(), FAKE_RUNS: postRuns(),
    FAKE_CHECKS: postChecks(), ...o });
  const bodies = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  const disarmed = (r) => r.calls.some((c) => c === "gh pr merge 7 --repo o/r --disable-auto");
  const armed = pr7({ auto_merge: { merge_method: "merge" } });

  let r = runStep(run, env({ NOW_TIP: TIP_A }), verdict());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(bodies(r).map((b) => b.state), ["success"], "the tip is unchanged: success");
  assert.deepEqual(JSON.parse(r.out.arm), { number: 7, head: HEAD7, tip: TIP_A });
  assert.equal(r.out.retry, "[]");
  assert.equal(disarmed(r), false);

  r = runStep(run, env({ NOW_TIP: TIP_B, FAKE_PR: armed }), verdict());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(bodies(r).map((b) => b.state), ["pending"], "#3982: a success measured on an older tip is never written");
  assert.match(bodies(r)[0].description, new RegExp(`deploy tip moved since the gate measured ${TIP_A.slice(0, 12)} \\(now ${TIP_B.slice(0, 12)}\\)`));
  assert.equal(r.out.arm, "", "nothing armed onto an ungated tip");
  assert.deepEqual(JSON.parse(r.out.retry), [{ number: 7, head: HEAD7 }], "re-gated at once through retry (RETRY_MAX per head)");
  assert.equal(disarmed(r), true, "an auto-merge armed earlier would fire on the next success: disarmed");

  r = runStep(run, env({ NOW_TIP: TIP_B }), verdict());
  assert.deepEqual(JSON.parse(r.out.retry), [{ number: 7, head: HEAD7 }]);
  assert.equal(disarmed(r), false, "not armed: nothing to disarm");

  r = runStep(run, env({ NOW_TIP: TIP_A, FAKE_PR: armed, TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 3, line: "= merge-gate waiting", tip: TIP_A }]) }), verdict());
  assert.deepEqual(bodies(r).map((b) => b.state), ["pending"]);
  assert.equal(disarmed(r), true, "any non-success write disarms an armed PR");
  assert.equal(r.out.retry, "[]", "CI still running is not a tip move");

  r = runStep(run, env({ NOW_TIP: TIP_A, FAKE_PR: armed, TRUSTED: "[]" }), verdict());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(bodies(r).map((b) => b.state), ["pending"], "missing trusted rows cannot approve the head");
  assert.deepEqual(JSON.parse(r.out.retry), [{ number: 7, head: HEAD7 }], "missing trusted rows request the bounded re-gate");
  assert.equal(r.out.arm, "", "missing trusted rows cannot arm");
  assert.equal(disarmed(r), true, "an earlier arm is disarmed while trusted verification is missing");

  r = runStep(run, env({ NOW_TIP: TIP_A, FAKE_PR: armed, TRUSTED: "[]" }), verdict(2));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(bodies(r).map((b) => b.state), ["failure"], "an actual land-gate refusal stays a refusal even without trusted rows");
  assert.equal(r.out.retry, "[]", "missing rows cannot turn a gen/ratchet refusal into a retry");
  assert.equal(r.out.arm, "");

  r = runStep(run, env({ NOW_TIP: TIP_B, FAKE_PR: armed, FAKE_RUN: JSON.stringify({ path: ".github/workflows/land.yml", event: "workflow_run", head_branch: DEPLOY_BRANCH, run_started_at: "2026-10-27T10:00:08Z" }),
    FAKE_STATUSES: JSON.stringify([{ context: "gate", created_at: "2026-10-27T10:00:09Z", target_url: "https://github.com/o/r/actions/runs/2", creator: { login: "github-actions[bot]" } }]) }), verdict());
  assert.deepEqual(bodies(r), [], "a newer verdict on the head from another land.yml run is kept");
  assert.equal(disarmed(r), false, "and its run owns the arm state");
});

test("land.yml retry: dispatches each PR once on the deploy branch with attempt+1, and stops at RETRY_MAX", () => {
  const run = LAND.jobs.retry.steps.at(-1).run;
  const go = (attempt, post, arm, extra = {}) => runStep(run, { ATTEMPT: attempt, POST_RETRY: post, ARM_RETRY: arm, ...extra });
  const item = JSON.stringify({ number: 7, head: HEAD7 });
  let r = go("0", `[${item}]`, item);
  assert.equal(r.status, 0, r.stderr);
  const posts = r.calls.filter((c) => c.includes("--method POST"));
  assert.equal(posts.length, 1, "post and arm naming one PR dispatch once");
  assert.equal(posts[0], `gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[pr]=7 -f inputs[head]=${HEAD7} -f inputs[attempt]=1`);
  r = go(String(Number(LAND.env.RETRY_MAX) - 1), "", item);
  assert.match(r.calls.find((c) => c.includes("--method POST")) || "", new RegExp(`inputs\\[attempt\\]=${LAND.env.RETRY_MAX}$`));
  r = go(String(LAND.env.RETRY_MAX), `[${item}]`, "");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.length, 0, "budget spent: nothing dispatched, the next train re-gates");
  r = go("junk; rm -rf /", `[${item}]`, "");
  assert.match(r.calls.find((c) => c.includes("--method POST")), /inputs\[attempt\]=1$/, "a malformed attempt counts as 0, never runs");
  r = go("0", `[${item}]`, "", { GH_POST_RC: "1" });
  assert.equal(r.status, 0, "a failed dispatch warns and leaves the next train to re-gate");
});

test("land.yml re-gate dedupe (#9658, #9633 row 7): retry and sweep skip a PR/head whose re-gate is queued, not one that runs", () => {
  const head = "1".repeat(40);
  const queued = (status, o = {}) => ({ id: 50, status, created_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    display_title: ghExpr(LAND["run-name"], { event_name: "workflow_dispatch", event: { inputs: { pr: 7, head: o.head || head, attempt: o.attempt || 1 } } }), ...o });
  const hist = (...runs) => JSON.stringify({ total_count: runs.length, workflow_runs: runs });
  const posts = (r) => r.calls.filter((c) => c.includes("--method POST") && c.includes("land.yml/dispatches")).length;
  // retry: the requested re-gate of #7 at `head`.
  const retry = (runs) => runStep(LAND.jobs.retry.steps.at(-1).run, { ATTEMPT: "0", POST_RETRY: JSON.stringify([{ number: 7, head }]), ARM_RETRY: "", FAKE_DISPATCHES: hist(...runs) });
  for (const st of ["queued", "waiting", "pending", "requested"]) {
    const r = retry([queued(st)]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(posts(r), 0, `a ${st} re-gate of the same head reads the live state: no second dispatch`);
  }
  assert.equal(posts(retry([queued("in_progress")])), 1, "a running re-gate may have read the state already: dispatch");
  assert.equal(posts(retry([queued("completed")])), 1);
  assert.equal(posts(retry([queued("queued", { head: "2".repeat(40) })])), 1, "another head is another re-gate");
  assert.equal(posts(retry([queued("queued", { attempt: 2 })])), 0, "any attempt of the same PR and head counts");
  assert.equal(posts(retry([queued("queued", { id: 1 })])), 1, "its own run (GITHUB_RUN_ID) never counts");
  assert.equal(posts(runStep(LAND.jobs.retry.steps.at(-1).run, { ATTEMPT: "0", POST_RETRY: JSON.stringify([{ number: 7, head }]), ARM_RETRY: "", GH_HISTORY_ERROR: "1" })), 1,
    "an unreadable run list dispatches, as before");
  // sweep: #7's gate is older than its last green CI, so it would be re-gated.
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs"));
  const T = (m) => new Date(Date.now() - (40 - m) * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const go = (runs) => runStep(sweep.run, {
    FAKE_LANDS: JSON.stringify([{ number: 7, headRefOid: head, isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null }]),
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: T(0), updated_at: T(5) }] }),
    FAKE_STATUSES: "[]", STALE_MAX: "4", NOW_TIP: T(1), FAKE_DISPATCHES: hist(...runs) });
  const s1 = go([queued("queued")]);
  assert.equal(s1.status, 0, s1.stderr);
  assert.equal(posts(s1), 0, "the sweep skips a head whose re-gate is queued");
  assert.equal(posts(go([queued("in_progress")])), 1, "a running re-gate does not stop the sweep");
  assert.equal(posts(go([])), 1);
});

test("land.yml train-screen settle poll (#9658, #9633 row 5b): fewer, longer polls; the wait stays >= 6 min and the confirm read stays", () => {
  const run = LAND.jobs["train-screen"].steps.find((s) => s.id === "settle").run;
  // Defaults only (no BUILD_POLL_S / BUILD_WAIT_TRIES / CONFIRM_S): `sleep` is faked and logs its seconds.
  const go = (building) => {
    const fake = `sleep() { echo "sleep $1" >> "$GH_LOG"; }
gh() { echo "gh $*" >> "$GH_LOG"; local url=$2 q=""; set -- "\${@:3}"; while [ $# -gt 0 ]; do [ "$1" != --jq ] || q=$2; shift; done;
  case "$url" in
    *"/runs?"*) jq -r "$q" <<<'{"workflow_runs":[{"id":5,"event":"push","status":"in_progress"}]}' ;;
    *"/jobs"*) jq -r "$q" <<<"$JOBS" ;;
  esac; }`;
    const r = runStep(`${fake}\n${run}`, { RUN_ID: "99", JOBS: JSON.stringify({ jobs: [{ name: "merge train screen", conclusion: "success" }, { name: "merge train", status: building ? "in_progress" : "completed" }] }) });
    assert.equal(r.status, 0, r.stderr);
    return r.calls.filter((c) => c.startsWith("sleep ")).map((c) => Number(c.slice(6)));
  };
  const waits = go(true);
  assert.deepEqual(waits, Array(8).fill(45), "a build that never ends: 8 polls of 45 s (was 24 of 20 s), then screen anyway");
  assert.ok(waits.reduce((a, b) => a + b, 0) >= 360, "a train build (2-4 min) still fits the wait");
  assert.deepEqual(go(false), [10], "nobody builds: the settle-race confirm read (#9503) waits CONFIRM_S once, then screens");
});

test("land.yml retry (P1): only the head of the land queue is re-gated; a stale or unreadable queue never blocks", () => {
  const run = LAND.jobs.retry.steps.at(-1).run;
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
  // #8353 row 9: only trains and possible red-tip fixers are re-gated at once, so these queue members carry `deploy:red`.
  const node = (number, created, gate, o = {}) => ({ number, isDraft: false, createdAt: created, autoMergeRequest: null, labels: { nodes: [{ name: "land" }, { name: "deploy:red" }, ...(o.labels || [])] },
    commits: { nodes: [{ commit: { status: gate && { context: { createdAt: ago(gate.min), state: gate.state, description: gate.d || "= merge-gate passed" } } } }] }, ...o.pr });
  const queue = (...nodes) => JSON.stringify({ data: { repository: { pullRequests: { nodes } } } });
  const moved = { state: "PENDING", min: 1, d: "= merge-gate waiting — the deploy tip moved since the gate measured bbbbbbbbbbbb (now cccccccccccc): re-gating" };
  const go = (asked, q, extra = {}) => runStep(run, { ATTEMPT: "0", POST_RETRY: JSON.stringify(asked.map((n) => ({ number: n, head: HEAD7 }))), ARM_RETRY: "", FAKE_WRAPPER_CHECKS: q, ...extra });
  const sent = (r) => r.calls.filter((c) => c.includes("--method POST")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1]));
  // Before P1 every handed-over PR was dispatched: #7 here, although #5 is older and also waiting on the moved tip.
  let r = go([7], queue(node(5, "2026-11-24T10:00:00Z", moved), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(sent(r), [], "#5 is the head of the queue: #7 waits");
  const lines = (x) => x.summary.split("\n").filter(Boolean);
  assert.deepEqual(lines(r), ["::notice::#7: not the head of the land queue (#5 is); its pending re-gate waits for the next train or sweep"]);
  r = go([5, 7], queue(node(5, "2026-11-24T10:00:00Z", moved), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.deepEqual(sent(r), [5], "one dispatch per tip: the head");
  r = go([7], queue(node(5, "2026-11-24T10:00:00Z", { ...moved, min: 40 }), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.deepEqual(sent(r), [7], "a head whose gate is over 15 min old is the sweep's: it never holds the queue");
  r = go([7], queue(node(5, "2026-11-24T10:00:00Z", { state: "PENDING", min: 1, d: "= merge-gate waiting — open=ok ci=WAIT" }), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.deepEqual(sent(r), [7], "a PR waiting on its own CI is not in the queue");
  r = go([7], queue(node(5, "2026-11-24T10:00:00Z", { state: "SUCCESS", min: 1 }, { pr: { autoMergeRequest: { enabledAt: "x" } } }), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.deepEqual(sent(r), [7], "an armed PR is GitHub's to merge");
  r = go([7], queue(node(5, "2026-11-24T10:00:00Z", moved, { labels: [{ name: "hold" }] }), node(7, "2026-11-24T11:00:00Z", moved)));
  assert.deepEqual(sent(r), [7], "a held PR is not in the queue");
  r = go([5], queue(node(5, "2026-11-24T10:00:00Z", moved), node(9, "2026-11-24T12:00:00Z", moved, { labels: [{ name: "train" }] })));
  assert.deepEqual(sent(r), [], "a train is the head (resolve's order: train, priority, oldest)");
  r = go([7], queue(node(5, "2026-11-24T10:00:00Z", moved), node(7, "2026-11-24T11:00:00Z", null, { labels: [{ name: "priority" }] })));
  assert.deepEqual(sent(r), [7], "a handed-over priority PR is in the queue even before its pending gate is read");
  const plain = (n) => ({ ...node(n, "2026-11-24T11:00:00Z", moved), labels: { nodes: [{ name: "land" }] } });
  r = go([7], queue(plain(7)));
  assert.deepEqual(sent(r), [], "#8353 row 9: a plain non-train PR gets no solo re-gate, train or no train (the tip pass and the sweep re-gate it)");
  assert.deepEqual(lines(r), ["::notice::#7: train first — not a train or a red-tip fixer, so no solo re-gate is dispatched; it boards the next train (the tip pass and the sweep re-gate it)"]);
  r = go([7, 8], "null");
  assert.deepEqual(sent(r), [7, 8], "unreadable queue: dispatch as before");
  assert.deepEqual(lines(r).slice(0, 1), ["::notice::land queue unreadable: dispatching every requested re-gate"]);
  r = go([7], JSON.stringify({ errors: [{ message: "x" }] }));
  assert.deepEqual(sent(r), [7], "a GraphQL error is unreadable too");
  r = go([7], queue(), { ATTEMPT: String(LAND.env.RETRY_MAX) });
  assert.equal(r.calls.length, 0, "budget spent: not even the queue read");
});

test("land.yml resolve: a dispatched re-gate is one PR, validated, and its budget resets when the head moved", () => {
  const run = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const go = (env) => runStep(run, { EVENT: "workflow_dispatch", PR_NUMBER: "", RUN_CONCLUSION: "", RUN_BRANCH: "", RUN_REPO: "", RUN_SHA: "", CANDIDATES: "null", FAKE_PR: pr7(), ...env });
  let r = go({ IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "2", FAKE_PR_AFTER: pr7({ head: { sha: TIP_B } }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.landable, "true");
  assert.deepEqual(JSON.parse(r.out.prs), [{ number: 7, head: HEAD7 }]);
  assert.equal(r.out.attempt, "2");
  assert.equal(r.calls.filter(c => c.includes("repos/o/r/pulls/7")).length, 1, "the selected head owns the budget");
  r = go({ IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "2", GH_HEAD_READ_FAIL: "true" });
  assert.equal(r.out.attempt, "2", "an unavailable auxiliary head read never resets a retry budget");
  r = go({ IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "2", FAKE_PR: pr7({ head: {} }) });
  assert.notEqual(r.status, 0, "a missing authoritative head fails closed");
  assert.equal(r.out.attempt, undefined, "an unreadable PR cannot start a fresh retry budget");
  r = go({ IN_PR: "7", IN_HEAD: "e".repeat(40), IN_ATTEMPT: "2" });
  assert.equal(r.out.attempt, "0", "a new head starts a new budget");
  r = go({ IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "2", FAKE_PR: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) });
  assert.equal(r.out.landable, "false");
  assert.equal(JSON.parse(r.out.notasked)[0].why, "the `hold` label is set", "resolved like a label event: a hold turns gate red");
  r = go({ IN_PR: "7; echo pwned", IN_HEAD: "", IN_ATTEMPT: "0" });
  assert.notEqual(r.status, 0, "a non-numeric pr input is refused");
  r = go({ EVENT: "pull_request_target", PR_NUMBER: "7", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "" });
  assert.equal(r.out.attempt, "0", "every other event starts at 0");
});

test("land.yml dispatch:merge-pause (finding 7): counts only when the owner's own click added it, in resolve, arm, the sweep and the train", () => {
  // dispatch.mjs counts the label only when its newest `labeled` event is the owner's, with no app; land.yml honoured it
  // from any labeller. An agent's pause is ignored here too, as it is on the Board.
  const ev = (login, app = null) => JSON.stringify([{ event: "labeled", label: { name: "dispatch:merge-pause" }, actor: { login }, performed_via_github_app: app },
    { event: "labeled", label: { name: "other" }, actor: { login: "o" }, performed_via_github_app: null }]);
  const both = (login, app = null) => JSON.stringify([{ event: "labeled", label: { name: "dispatch:merge-pause" }, actor: { login: "o" }, performed_via_github_app: null },
    { event: "unlabeled", label: { name: "dispatch:merge-pause" }, actor: { login: "o" }, performed_via_github_app: null },
    { event: "labeled", label: { name: "dispatch:merge-pause" }, actor: { login }, performed_via_github_app: app }]);
  const resolve = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const res = (events) => runStep(resolve, { EVENT: "workflow_dispatch", PR_NUMBER: "", RUN_CONCLUSION: "", RUN_BRANCH: "", RUN_REPO: "", RUN_SHA: "", CANDIDATES: "null",
    FAKE_PR: pr7(), IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "0", PAUSED: "true", FAKE_PAUSE_EVENTS: events });
  assert.equal(res(ev("o")).out.paused, "true", "the owner's own click pauses");
  assert.equal(res(ev("o", { slug: "claude" })).out.paused, "false", "the owner's account through an app is an agent");
  assert.equal(res(ev("someone")).out.paused, "false", "another labeller is ignored");
  assert.equal(res(both("someone")).out.paused, "false", "the NEWEST labeled event decides");
  assert.equal(res("[]").out.paused, "false", "no label event found: not the owner's click");
  assert.notEqual(runStep(resolve, { EVENT: "workflow_dispatch", PR_NUMBER: "", RUN_CONCLUSION: "", RUN_BRANCH: "", RUN_REPO: "", RUN_SHA: "", CANDIDATES: "null",
    FAKE_PR: pr7(), IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "0", PAUSED: "unreadable" }).status, 0, "an unreadable pause read still fails closed");
  // arm: an agent's pause does not stop the arm; the owner's does.
  const { env, files } = postFixture();
  const agentArm = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), PAUSED: "true", FAKE_PAUSE_EVENTS: ev("someone") }, files);
  assert.equal(agentArm.arm.calls.filter((c) => c.startsWith("gh pr merge ")).length, 1, agentArm.arm.stdout + agentArm.arm.stderr);
  const ownerArm = postThenArm(env, { NOW_TIP: TIP_A, FAKE_PR: pr7(), PAUSED: "true", FAKE_PAUSE_EVENTS: ev("o") }, files);
  assert.equal(ownerArm.arm.calls.filter((c) => c.startsWith("gh pr merge ")).length, 0);
  // sweep
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const lands = JSON.stringify([{ number: 7, headRefOid: "1".repeat(40), isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null }]);
  const sw = (events) => runStep(sweep, { FAKE_LANDS: lands, FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:30:00Z" }] }),
    FAKE_STATUSES: "[]", STALE_MAX: "4", PAUSED: "true", FAKE_PAUSE_EVENTS: events }).calls.filter((c) => c.includes("land.yml/dispatches")).length;
  assert.equal(sw(ev("someone")), 1, "an agent's pause does not stop the sweep");
  assert.equal(sw(ev("o")), 0, "the owner's pause does");
  // the merge train (#6456 side finding): it honoured the label from any labeller; now the same provenance, and an
  // unreadable read still pauses (fail-safe). `node` is stubbed: the build itself is merge-train.test.mjs's.
  const build = LAND.jobs.train.steps.find((st) => st.name === "merge-train --build").run;
  const tr = (env) => {
    const r = runStep(`node() { echo "node $*" >> "$GH_LOG"; }\nexport -f node\n${build}`, { LAND_TOKEN: "fixture-land-token", PAUSED: "true", ...env });
    return { built: r.calls.filter((c) => c.startsWith("node tools/ci/merge-train.mjs --build")).length, skipped: r.summary.split("\n").filter((l) => /^(::warning::)?merge train skipped/.test(l)).length, status: r.status };
  };
  assert.deepEqual(tr({ FAKE_PAUSE_EVENTS: ev("someone") }), { built: 1, skipped: 0, status: 0 }, "another labeller's pause does not stop the train");
  assert.deepEqual(tr({ FAKE_PAUSE_EVENTS: ev("o", { slug: "claude" }) }), { built: 1, skipped: 0, status: 0 }, "nor the owner's account through an app (an agent)");
  assert.deepEqual(tr({ FAKE_PAUSE_EVENTS: ev("o") }), { built: 0, skipped: 1, status: 0 }, "the owner's own click pauses it");
  assert.deepEqual(tr({ PAUSED: "false" }), { built: 1, skipped: 0, status: 0 });
  assert.deepEqual(tr({ PAUSED: "unreadable" }), { built: 0, skipped: 1, status: 0 }, "an unreadable pause read pauses (fail-safe)");
  // #6679 finding 4: the Dispatch issue reads, its label events do not (jq -s still prints "false" on no input; the
  // pipeline's status must win): the train is skipped, never built on an unread pause.
  const unread = runStep(`node() { echo "node $*" >> "$GH_LOG"; }\nexport -f node\n${build}`, { LAND_TOKEN: "fixture-land-token", PAUSED: "true", GH_EVENTS_FAIL: "gh: Not Found (HTTP 404)" });
  assert.equal(unread.status, 0, unread.stderr);
  assert.deepEqual(unread.summary.split("\n").filter((l) => l.includes("merge train")),
    ["::warning::merge train skipped (fail-safe): the dispatch:merge-pause read failed — unreadable (exit 1): gh: Not Found (HTTP 404)"], "the summary names the read's own error");
  assert.equal(unread.calls.filter((c) => c.startsWith("node ")).length, 0, "no build");
});

test("land.yml (#6456 item 10, Bryce's B): the inline merge_paused and say copies stay byte-identical", () => {
  // The write jobs run no repo code (the trust test above), so these helpers stay inline in each step rather than in a
  // shared script; this keeps the copies from drifting apart. Each copy is the function plus its comment block.
  const runs = Object.entries(LAND.jobs).flatMap(([job, j]) => (j.steps || []).map((st) => [job, st.run || ""]));
  const copies = (start, end) => runs.flatMap(([where, run]) => {
    const lines = run.split("\n").map((l) => l.trimStart()), out = [];
    for (let i = 0; i < lines.length; i++) {
      if (!start(lines[i])) continue;
      let k = i;
      while (k > 0 && lines[k - 1].startsWith("# ")) k--;
      let e = i;
      while (!end(lines[e], i === e)) e++;
      out.push([where, lines.slice(k, e + 1).join("\n")]);
    }
    return out;
  });
  const paused = copies((l) => l === "merge_paused() {", (l) => l === "}");
  assert.deepEqual(paused.map(([w]) => w), ["resolve", "arm", "sweep", "train"], "one copy in each of resolve, arm, the sweep and the train (#6456 side finding)");
  for (const [where, text] of paused.slice(1)) assert.equal(text, paused[0][1], `${where}: merge_paused differs from resolve's copy`);
  assert.equal(paused[0][1].split("\n").length, 13, "the copy is the 3-line comment and the 10-line function");
  const say = copies((l) => l.startsWith("say() {"), (l, first) => first);
  assert.equal(say.length, 2, "say: the sweep and the train");
  assert.equal(say[1][1], say[0][1], `${say[1][0]}: say differs from ${say[0][0]}`);
});

test("tip-candidate mode stops on open Plan and unfinished CI before reading deployment or config", () => {
  const f = fakes(), reads = [];
  f.pull.labels = [{ name: "land" }];
  const probe = () => main(["--pr", "7", "--sha", HEAD, "--trusted", "--queue-candidate"], {
    ...f.deps, log() {}, request(path) { reads.push(path); return f.deps.request(path); },
  });
  f.pull.body = "## Plan\n- [ ] fix coverage";
  assert.equal(probe(), 5);
  assert.deepEqual(reads, ["pulls/7"], "unfinished Plan uses only the pull read");
  f.pull.body = "## Plan\n- [x] fixed coverage";
  f.checks[1].status = "in_progress";
  assert.equal(probe(), 5);
  assert.ok(reads.every(p => !p.includes("/pages.yml/") && !p.startsWith("pulls/7/files")));
  f.checks[1].status = "completed";
  assert.equal(probe(), 0, "selection still requires all trusted rows");
});

test("a validated Pages tip schedules one trusted candidate and stops scanning after the first pass", () => {
  const run = LAND.jobs.resolve.steps.find(s => s.id === "rows").run;
  const prs = [7, 8, 9, 10, 11, 12].map(number => ({ number, head: HEAD7 }));
  const check = (codes, tip = TIP_A, checkout = TIP_A) => {
    const mock = `git() { echo "$CHECKOUT"; }
node() {
  local n=$3
  echo "checked $n" >> "$GH_LOG"
  local code; code=$(jq -r --arg n "$n" '.[$n] // 0' <<<"$CODES")
  echo "= merge-gate fixture pr=#$n tip=$MEASURED"
  return "$code"
}`;
    return runStep(mock + "\n" + run, { PRS: JSON.stringify(prs), VALIDATED_TIP: tip, CHECKOUT: checkout,
      MEASURED: TIP_A, CODES: JSON.stringify(codes) });
  };
  let r = check({ 7: 5, 8: 3, 9: 2, 10: 3 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.selected), [prs[4]], "refused and waiting candidates do not consume the pass");
  assert.deepEqual(r.calls, [7,8,9,10,11].map(n => "checked " + n), "no trusted or merge run on lower-ranked PRs");
  r = check({ 7: 1 });
  assert.deepEqual(JSON.parse(r.out.selected), [], "an unreadable API ends this pass");
  assert.deepEqual(r.calls, ["checked 7"]);
  r = check({ 7: 4 });
  assert.deepEqual(JSON.parse(r.out.selected), [], "quota exhaustion stops the batch");
  assert.deepEqual(r.calls, ["checked 7"]);
  r = check({}, TIP_B, TIP_A);
  assert.deepEqual(r.calls, [], "older Pages completion cannot start gates against another tip");
  r = check({}, TIP_B, TIP_B);
  assert.deepEqual(JSON.parse(r.out.selected), [], "a concurrent tip change invalidates selection");
  r = check({ 7: 2, 8: 3 }, "");
  assert.deepEqual(JSON.parse(r.out.selected), prs, "regular PR events still publish invalidations");
  assert.equal(LAND.jobs["land-gate"].strategy.matrix.pr, "${{ fromJSON(needs.resolve.outputs.gated) }}", "#8353 row 9: legs only for rows the trusted rows passed");
  r = check({ 7: 2, 8: 3, 9: 0 }, "");
  assert.deepEqual(JSON.parse(r.out.gated), [prs[2], ...prs.slice(3)], "refused (2) and waiting (3) rows start no land-gate leg; post still settles them from `selected`");
});

// GraphQL fields returned by the tip pass's single PR listing.
function tipListing(pulls) {
  return JSON.stringify(Object.values(pulls).map(p => ({
    number: p.number, state: p.state.toUpperCase(), isDraft: p.draft, baseRefName: p.base.ref,
    headRefName: p.head.ref, headRefOid: p.head.sha, mergeable: p.mergeable === false ? "CONFLICTING" : "MERGEABLE",
    autoMergeRequest: p.auto_merge, labels: p.labels, createdAt: p.created_at, body: p.body,
  })));
}

const discover = (event, extra = {}) => runStep(LAND.jobs.resolve.steps.find(s => s.id === "pick").run, {
  EVENT: "workflow_run", RUN_BRANCH: event === "pages" ? DEPLOY_BRANCH : "feature", RUN_REPO: "o/r",
  RUN_NAME: event === "pages" ? "Deploy to GitHub Pages" : "CI", RUN_CONCLUSION: "success",
  RUN_SHA: TIP_A, CANDIDATES: "[]", FAKE_PR: pr7(), ...extra,
});

for (const [event, failure] of [["pages", "queue"], ["ci", "commit"]]) {
  test(`#6110: ${event} candidate discovery propagates failed reads and preserves empty and eligible results`, () => {
    const failed = discover(event, { GH_DISCOVERY_FAILURE: failure });
    assert.equal(failed.status, 31, failed.stderr);
    assert.deepEqual(failed.out, {});

    const empty = discover(event);
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(empty.out.landable, "false");
    assert.deepEqual(JSON.parse(empty.out.prs), []);

    const pr = JSON.parse(pr7());
    const found = discover(event, event === "pages" ? { FAKE_LANDS: tipListing([pr]) }
      : { FAKE_COMMIT_PULLS: JSON.stringify([pr]) });
    assert.equal(found.status, 0, found.stderr);
    assert.deepEqual(JSON.parse(found.out.prs), [{ number: 7, head: HEAD7 }]);
  });
}
test("#7916 m3: with a train in flight resolve posts the waiting gate itself and starts no gate job; a fixer candidate, an armed PR or an unreadable board gates as before", () => {
  assert.equal(LAND.jobs.resolve.permissions.statuses, "write", "resolve writes the waiting status");
  const trainPr = { number: 90, draft: false, head: { ref: "train/20261201T1900-7", sha: TIP_B, repo: { full_name: "o/r" } },
    labels: [{ name: "train" }, { name: "land" }] };
  const run = (extra = {}, pr = {}) => runStep(LAND.jobs.resolve.steps.find(s => s.id === "pick").run, {
    EVENT: "pull_request_target", ACTION: "synchronize", PR_NUMBER: "7", FAKE_PR: pr7(pr), FAKE_ARM_BOARD: JSON.stringify([trainPr]), ...extra });
  const waits = run();
  assert.equal(waits.status, 0, waits.stderr);
  assert.equal(waits.out.landable, "false", "no gate job");
  assert.deepEqual(JSON.parse(waits.out.prs), []);
  assert.deepEqual(JSON.parse(waits.out.notasked), [], "no post job either");
  const posted = waits.calls.filter(c => c.startsWith("body "));
  assert.equal(posted.length, 1);
  assert.deepEqual(JSON.parse(posted[0].slice(5)), { state: "pending", context: "gate",
    description: "= merge-gate waiting — a train is in flight; this PR boards the next train", target_url: "https://github.com/o/r/actions/runs/1" },
    "the exact text post writes and the sweep matches: it names no train, so it cannot outlive one");
  assert.deepEqual(waits.calls.filter(c => c.startsWith("gh api --method POST")), [`gh api --method POST repos/o/r/statuses/${HEAD7} --input -`]);
  const gates = (r) => JSON.parse(r.out.prs).map(p => p.number);
  for (const [why, r] of [
    ["deploy:red may be the fixer", run({}, { labels: [{ name: "land" }, { name: "deploy:red" }] })],
    ["priority may be the fixer", run({}, { labels: [{ name: "land" }, { name: "priority" }] })],
    ["an armed PR goes through post", run({}, { auto_merge: {} })],
    ["no train in flight", run({ FAKE_ARM_BOARD: "[]" })],
    ["a held train parks nobody", run({ FAKE_ARM_BOARD: JSON.stringify([{ ...trainPr, labels: [...trainPr.labels, { name: "hold" }] }]) })],
    ["an unreadable board gates", run({ GH_ARM_LIST_ERROR: "HTTP 502" })],
    ["a failed status write gates", run({ GH_POST_RC: "1" })],
  ]) {
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual(gates(r), [7], why);
  }
});

// CI review 2026-12-03b #4 (lens 4 N3, lens 10 symptom a): the park ran no gate and never read the head's newest
// `gate`, so it overwrote 29 refusals with pending in 48 h (#8432 gen=FAIL ratchets=FAIL, parked by two "Land retry"
// dispatches; #8428 plan=FAIL), and its text named a train that closed within ~30 min.
test("resolve park (CI review 2026-12-03b #4): a head whose newest gate is failure is never parked, on a direct event or a dispatched re-gate; one status read", () => {
  const trainPr = { number: 90, draft: false, head: { ref: "train/20261203T2300-7", sha: TIP_B, repo: { full_name: "o/r" } },
    labels: [{ name: "train" }, { name: "land" }] };
  const PARK = "= merge-gate waiting — a train is in flight; this PR boards the next train";
  const gate = (state, description, at = "2026-12-03T21:43:00Z") => ({ context: "gate", state, description, created_at: at });
  const REFUSED = gate("failure", "= merge-gate refused — open=ok hold=ok plan=ok ci=ok config=ok base=ok gen=FAIL ratchets=FAIL retest=FAIL");
  const pick = LAND.jobs.resolve.steps.find(s => s.id === "pick").run;
  const direct = (statuses, extra = {}) => runStep(pick, { EVENT: "pull_request_target", ACTION: "labeled", PR_NUMBER: "7", FAKE_PR: pr7(),
    FAKE_ARM_BOARD: JSON.stringify([trainPr]), FAKE_STATUSES: JSON.stringify(statuses), ...extra });
  const dispatched = (statuses) => runStep(pick, { EVENT: "workflow_dispatch", IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "1", FAKE_PR: pr7(),
    FAKE_ARM_BOARD: JSON.stringify([trainPr]), FAKE_STATUSES: JSON.stringify(statuses) });
  const posts = (r) => r.calls.filter(c => c.startsWith("gh api --method POST"));
  const reads = (r) => r.calls.filter(c => c.includes(`commits/${HEAD7}/statuses`)).length;
  const gates = (r) => JSON.parse(r.out.prs).map(p => p.number);
  for (const [why, r] of [
    ["direct event, newest gate = failure, train open", direct([REFUSED])],
    ["a pending park UNDER the failure does not count: the newest status decides", direct([REFUSED, gate("pending", PARK, "2026-12-03T20:00:00Z")])],
    ["a workflow_dispatch re-gate (retry or sweep) of a refused head", dispatched([REFUSED])],
  ]) {
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual(posts(r), [], `${why}: no pending is written over the red`);
    assert.deepEqual(gates(r), [7], `${why}: the head gates as before m3, so only a measured pass replaces the refusal`);
    assert.equal(reads(r), 1, `${why}: one statuses read`);
    assert.deepEqual(r.stdout.split("\n").filter((l) => l.startsWith("PR #7: gate ")),
      ["PR #7: gate is failure on aaaaaaaaaaaa; not parked behind train #90 (the refusal stays until a gate run passes)"], why);
  }
  // A parked head is not re-posted, whatever train rides now (the text names none): no status churn, no gate job.
  for (const [why, r] of [["direct", direct([gate("pending", PARK)])], ["dispatched", dispatched([gate("pending", PARK)])]]) {
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual([posts(r), gates(r), reads(r)], [[], [], 1], `${why}: already waiting`);
  }
  // A status from before this change names a train (here one that closed): rewritten once to the train-agnostic text.
  let r = direct([gate("pending", "= merge-gate waiting — train #8476 in flight; this PR boards the next train")]);
  assert.deepEqual(r.calls.filter(c => c.startsWith("body ")).map(c => JSON.parse(c.slice(5)).description), [PARK]);
  assert.deepEqual(gates(r), []);
  // A passed or absent gate parks as before; an unreadable statuses read parks too (as before: the read was advisory).
  for (const st of [[], [gate("success", "= merge-gate passed — ok")]]) assert.deepEqual([posts(direct(st)).length, gates(direct(st))], [1, []]);
  r = direct([REFUSED], { GH_DISCOVERY_FAILURE: "status" });
  assert.deepEqual([posts(r).length, gates(r)], [1, []], "unreadable newest gate: parks");
  // No train in flight: nothing is parked and nothing here reads the statuses.
  r = direct([REFUSED], { FAKE_ARM_BOARD: "[]" });
  assert.deepEqual([posts(r), gates(r), reads(r)], [[], [7], 0]);
});

test("#7877 P2: one screen per merge — the Pages pass skips its screen when a push run already screened the same tip; the build still runs", () => {
  const job = LAND.jobs["train-screen"];
  const [dedupe, ...rest] = job.steps;
  assert.equal(dedupe.id, "dedupe");
  assert.equal(dedupe.if, "github.event_name == 'workflow_run'", "push, cron and the KICK dispatch always screen");
  const upload = rest.pop();
  assert.equal(upload.uses.split("@")[0], "actions/upload-artifact");
  assert.equal(upload.if, undefined, "the skip verdict is uploaded too (review finding 1: no artifact = the build exits 1)");
  const noop = rest.shift();
  assert.equal(noop.id, "noop");
  assert.equal(noop.if, "steps.dedupe.outputs.skip != 'true'");
  for (const st of rest.filter((s) => !/^Retry the checkout/.test(s.name || ""))) assert.equal(st.if, "steps.dedupe.outputs.skip != 'true' && steps.noop.outputs.skip != 'true'", `${st.name || st.uses || st.run}: gated on the dedupe and the no-op skip`);
  const TIP = "d".repeat(40);
  // Push run 5's jobs: its screen's conclusion and (when given) its `merge train` build job.
  const jobsOf = (screen, build = null) => ({ 5: { jobs: [{ name: "merge train screen", conclusion: screen }, ...(build ? [{ name: "merge train", ...build }] : [])] } });
  // The step in a subshell, then its screen file on stdout's last line (runStep removes its directory on return).
  const run = (env) => runStep(`(\n${dedupe.run}\n)\ncat screen/screen.json 2>/dev/null || true`, { RUN_SHA: TIP, NOW_TIP: TIP,
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ id: 1 }, { id: 5 }] }),
    FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success", { status: "completed", conclusion: "success" })), ...env });
  const skipped = run({});
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.out.skip, "true");
  assert.deepEqual(readScreen(skipped.stdout.trim().split("\n").at(-1)),
    { tip: TIP, skip: "push run 5 already screened this tip (one screen per merge)", cars: [] }, "the build reads it as idle, exit 0");
  assert.deepEqual(skipped.calls, [`gh api repos/o/r/branches/${DEPLOY_BRANCH} --jq .commit.sha`,
    `gh api repos/o/r/actions/workflows/land.yml/runs?event=push&branch=${DEPLOY_BRANCH}&head_sha=${TIP}&per_page=20 --jq [.workflow_runs[] | select(.id != 1) | .id] | .[]`,
    `gh api repos/o/r/actions/runs/5/jobs?per_page=100 --jq [("merge train screen", "merge train") as $n | [.jobs[] | select(.name == $n) | .conclusion] | first // "none"] | join(" ")`],
    "this run (1) is never its own evidence");
  for (const [why, env] of [
    ["the tip moved past the published sha", { NOW_TIP: "e".repeat(40) }],
    ["an unreadable tip", { NOW_TIP: "" }],
    ["no push run on that tip", { FAKE_RUNS: JSON.stringify({ workflow_runs: [] }) }],
    ["the push run's screen failed", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("failure", { status: "completed", conclusion: "success" })) }],
    // SCREENED AND BUILT (push run 48120542561, 2026-12-08): a screen whose verdict no build consumed is not credited.
    ["the push run's build was cancelled (replaced while pending in land-train)", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success", { status: "completed", conclusion: "cancelled" })) }],
    ["the push run's build is still pending", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success", { status: "queued", conclusion: null })) }],
    ["the push run's build is running", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success", { status: "in_progress", conclusion: null })) }],
    ["the push run's build failed", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success", { status: "completed", conclusion: "failure" })) }],
    ["the push run has no build job yet", { FAKE_RUNS_BY_ID: JSON.stringify(jobsOf("success")) }],
    ["an unreadable run list", { GH_CI_READ_ERR: "HTTP 502" }],
    ["an unreadable job list", { GH_RUN_READ_ERR: "HTTP 502" }],
  ]) {
    const r = run(env);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.equal(r.out.skip, undefined, `${why}: screens (fail open)`);
  }
});

test("a Pages tip aborts on an unreadable gate before selecting a PR or parking its cars", () => {
  const car = JSON.parse(pr7());
  const train = { ...car, number: 8, head: { ref: "train/7", sha: TIP_B },
    labels: [...car.labels, { name: "train" }],
    body: `<!-- merge-train ${JSON.stringify({ cars: [{ pr: 7, head: HEAD7 }] })} -->` };
  for (const pulls of [[car], [car, train]]) {
    const result = discover("pages", { FAKE_LANDS: tipListing(pulls), GH_DISCOVERY_FAILURE: "status" });
    assert.equal(result.status, 31, result.stderr);
    assert.deepEqual(result.out, {});
  }
});

test("#6110: malformed workflow candidates fail before commit lookup or output", () => {
  const result = discover("ci", { CANDIDATES: "[" });
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.out, {});
  assert.ok(!result.calls.some(call => call.includes("/commits/")));
});

// ---- AUTO-SYNC retired 2026-11-03 with merge-gate's distance row (plan §6): land.yml never update-branches ----------

test("land.yml has no sync job, no SYNC_MAX, no sync input and no update-branch call; a train re-gate skips a failed gate without syncing it", () => {
  assert.equal(LAND.jobs.sync, undefined, "the AUTO-SYNC job is gone");
  assert.equal(LAND.env.SYNC_MAX, undefined);
  assert.equal(LAND.on.workflow_dispatch.inputs.sync, undefined);
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/land.yml"), "utf8");
  assert.doesNotMatch(text, /update-branch"|distance_only|IN_SYNC|AUTO-SYNC candidate/, "no update-branch caller or distance sweep is left");
  assert.doesNotMatch(text, /CI ignored/, "the ci.yml noise-run title filter went with the run-ci opt-in");
  const RESOLVE_RUN = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const hx = (c) => c.repeat(40);
  const H = { 7: HEAD7, 11: hx("f") };
  const pr = (n) => ({ number: n, state: "open", draft: false, base: { ref: DEPLOY_BRANCH }, head: { sha: H[n], repo: { full_name: "o/r" } },
    auto_merge: null, created_at: `2026-10-27T${String(n).padStart(2, "0")}:00:00Z`, labels: [{ name: "land" }] });
  const prs = { 7: pr(7), 11: pr(11) };
  const statuses = { [H[7]]: [{ id: 107, context: "gate", state: "failure", description: `= merge-gate refused — open=ok hold=ok plan=ok ci=ok config=FAIL pr=#7 sha=${H[7]} tip=${TIP_A}` }],
    [H[11]]: [{ id: 111, context: "gate", state: "pending", description: "= merge-gate waiting" }] };
  const r = runStep(RESOLVE_RUN, { EVENT: "workflow_run", RUN_BRANCH: DEPLOY_BRANCH, RUN_REPO: "o/r", RUN_NAME: "Deploy to GitHub Pages", RUN_CONCLUSION: "success", RUN_SHA: TIP_A, CANDIDATES: "null",
    PR_NUMBER: "", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "", FAKE_LANDS: tipListing(prs), FAKE_PRS: JSON.stringify(prs), FAKE_STATUSES: JSON.stringify(statuses) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.out.prs), [{ number: 11, head: H[11] }], "a head whose gate is not failure is re-gated by the train");
  assert.match(r.stdout, /PR #7: gate is already failure/);
  assert.equal(r.out.sync, undefined, "resolve emits no sync list");
  const disp = (inputs) => ({ event_name: "workflow_dispatch", ref: `refs/heads/${DEPLOY_BRANCH}`, run_id: 9, event: { inputs } });
  assert.equal(ghExpr(LAND.concurrency.group, disp({ pr: "7" })), "land-7");
});

test("#6055: tip-pass candidates omit an eligible train’s own cars", () => {
  const RESOLVE_RUN = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const hx = (c) => c.repeat(40);
  const car = (n, created) => ({
    number: n, state: "open", draft: false, base: { ref: DEPLOY_BRANCH }, head: { sha: hx(String(n % 10)), repo: { full_name: "o/r" } },
    auto_merge: null, created_at: created, labels: [{ name: "land" }],
  });
  const cars = [1, 2, 3, 4, 5].map((n) => car(n, `2026-11-20T0${n}:00:00Z`));
  const trainHead = hx("9");
  const manifest = `<!-- merge-train ${JSON.stringify({ base: hx("b"), cars: cars.map((c) => ({ pr: c.number, head: c.head.sha, ref: `cursor/x-${c.number}` })) })} -->`;
  const trainPr = {
    number: 99, state: "open", draft: false, base: { ref: DEPLOY_BRANCH }, head: { sha: trainHead, repo: { full_name: "o/r" }, ref: "train/20261120T1200-1-2-3-4-5" },
    auto_merge: null, created_at: "2026-11-20T12:00:00Z", labels: [{ name: "land" }, { name: "train" }], body: manifest,
  };
  const prs = Object.fromEntries([...cars, trainPr].map((p) => [p.number, p]));
  const resolve = (pulls, statuses = {}) => runStep(RESOLVE_RUN, {
    EVENT: "workflow_run", RUN_BRANCH: DEPLOY_BRANCH, RUN_REPO: "o/r", RUN_NAME: "Deploy to GitHub Pages", RUN_CONCLUSION: "success", RUN_SHA: TIP_A, CANDIDATES: "null",
    PR_NUMBER: "", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "",
    FAKE_LANDS: tipListing(pulls), FAKE_PRS: JSON.stringify(pulls), FAKE_STATUSES: JSON.stringify(statuses),
  });
  const r = resolve(prs);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(JSON.parse(r.out.prs), [{ number: 99, head: trainHead, train: true }], "train is the only landable PR; its cars are notasked (a train row carries train: true for its local-rows cache, #9340 row E)");
  assert.equal(r.calls.filter(call => call.includes("/pulls/")).length, 0, "tip pass reads the PR board in one listing");
  const notasked = JSON.parse(r.out.notasked);
  assert.deepEqual(notasked, [], "unarmed cars do not need five redundant invalidation writes on a tip pass");
  assert.equal(r.calls.filter((c) => /\bpr list\b/.test(c) && /--label train\b/.test(c)).length, 0,
    "resolve must not list --label train; train_cars come from the land pulls already fetched");
  assert.equal(r.calls.filter((c) => /pulls\?state=open/.test(c)).length, 0, "resolve must not paginate pulls?state=open");
  const changedCar = { ...cars[0], head: { ...cars[0].head, sha: hx("a") } };
  const changed = resolve({ ...prs, 1: changedCar, 99: { ...trainPr, auto_merge: {} } });
  assert.deepEqual(JSON.parse(changed.out.prs).map(p => p.number), [1, 2, 3, 4, 5], "one superseded head releases the entire train");
  assert.deepEqual(JSON.parse(changed.out.disarm), [99], "already-armed stale wrapper must disarm");
  for (const [why, wrapper, statuses] of [
    ["held", { ...trainPr, labels: [...trainPr.labels, { name: "hold" }] }],
    ["draft", { ...trainPr, draft: true }],
    ["conflicting", { ...trainPr, mergeable: false }],
    ["refused", trainPr, { [trainHead]: [{ context: "gate", state: "failure" }] }],
  ]) {
    const result = resolve({ ...prs, 99: { ...wrapper, auto_merge: {} } }, statuses);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.out.prs).map(p => p.number), [1, 2, 3, 4, 5], why + " train releases its cars");
    assert.deepEqual(JSON.parse(result.out.disarm), [99], why + " armed wrapper is disarmed");
  }
});

// ---- 2026-10-30 landing gaps: edited body, draft + land, the stale-gate sweep, ship-pr --------------------------

test("land.yml edited: only a BODY edit on a `land` PR re-gates; a title edit runs alone in a noise group and resolve skips it", () => {
  const prt = (action, changes, labels = ["land"]) => ({ event_name: "pull_request_target", run_id: 99,
    event: { action, changes, pull_request: { number: 7, labels: labels.map((name) => ({ name })) } } });
  assert.ok(ghExpr(LAND.jobs.resolve.if, prt("edited", { body: { from: "x" } })), "a body edit re-gates");
  const retarget = prt("edited", { base: { ref: { from: "old" } } });
  assert.ok(ghExpr(LAND.jobs.resolve.if, retarget), "a base edit re-gates independently of the body");
  assert.ok(!ghExpr(LAND.jobs.resolve.if, prt("edited", { title: { from: "x" } })), "a title edit does not");
  assert.ok(!ghExpr(LAND.jobs.resolve.if, prt("edited", { body: { from: "x" } }, [])), "a PR without `land` is not re-gated by an edit");
  const group = (github) => ghExpr(LAND.concurrency.group, github);
  // #6536 R3: every edit runs alone, so a Hand-off refresh right after `land` never cancels the gate that click started.
  assert.equal(group(prt("edited", { title: { from: "x" } })), "land-edit-99", "a title edit never cancels the PR's evaluation");
  assert.equal(group(prt("edited", { body: { from: "x" } })), "land-edit-99", "a body edit neither cancels nor replaces the PR's land-<n> run");
  assert.equal(group(prt("synchronize", undefined)), "land-7", "a push still cancels the PR's in-flight evaluation");
  assert.equal(group(retarget), "land-7", "a destination edit invalidates the in-flight evaluation");
  assert.equal(ghExpr(LAND.concurrency.group, { event_name: "schedule", run_id: 4, event: {} }), "land-train-run", "#9184 row 5: the cron shares the push's train-run group");
});

// #6536 R3: the gate reads the body only through planVerdict and trainManifest; resolve re-gates an edit only when it
// changed a line those can read, and every other outcome (a Plan change, a train body, an unreadable payload) re-gates.
test("land.yml resolve: a body edit that leaves the Plan checklist and train manifest unchanged re-gates nothing", () => {
  const RESOLVE_RUN = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const plan = (tick, handoff) => `## Goal\r\nx\r\n\r\n## Plan\r\n- [${tick}] **now:** fix\r\n- [ ] land: gate\r\n\r\n## Hand-off\r\n\`\`\`\r\nhead: ${handoff}\r\n\`\`\``;
  const edit = (from, to, o = {}) => runStep(RESOLVE_RUN, { EVENT: "pull_request_target", ACTION: "edited", PR_NUMBER: "7",
    IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "", CANDIDATES: "null", FAKE_PR: pr7({ body: to }), GITHUB_EVENT_PATH: "event.json", ...o },
  { "event.json": JSON.stringify({ action: "edited", changes: { body: { from } }, pull_request: { number: 7, body: to } }) });
  const noop = edit(plan("x", "aaa"), plan("x", "bbb"));
  assert.equal(noop.status, 0, noop.stderr);
  assert.equal(noop.out.landable, "false");
  assert.deepEqual([noop.out.prs, noop.out.notasked, noop.out.disarm], ["[]", "[]", "[]"], "post, arm and retry all stay skipped");
  assert.deepEqual(noop.calls, [], "the screen reads only the event payload: no API call");
  assert.match(noop.stdout, /nothing to re-gate/);
  for (const [why, from, to, o] of [
    ["a Plan tick", plan(" ", "aaa"), plan("x", "aaa")],
    ["a new heading", plan("x", "aaa"), plan("x", "aaa") + "\n## Plan"],
    ["a checklist line behind a bare CR (a JS line terminator)", plan("x", "aaa"), plan("x", "aaa") + "\rmore\r- [ ] new"],
    ["an HTML-comment delimiter", plan("x", "aaa"), plan("x", "aaa") + "\n<!-- hidden"],
    ["a train body", `x\n<!-- merge-train {"cars":[]} -->`, `y\n<!-- merge-train {"cars":[]} -->`],
    ["an unreadable payload", plan("x", "aaa"), plan("x", "bbb"), { GITHUB_EVENT_PATH: "missing.json" }],
  ]) {
    const r = edit(from, to, o);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.out.prs), [{ number: 7, head: HEAD7 }], `${why} re-gates`);
  }
  const push = runStep(RESOLVE_RUN, { EVENT: "pull_request_target", ACTION: "synchronize", PR_NUMBER: "7", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "",
    CANDIDATES: "null", FAKE_PR: pr7(), GITHUB_EVENT_PATH: "missing.json" });
  assert.deepEqual(JSON.parse(push.out.prs), [{ number: 7, head: HEAD7 }], "the screen applies to `edited` only");
});

test("land.yml resolve (#10852): a CI completion on a PR without `land` re-gates nothing; adding `land` re-gates via `labeled`", () => {
  const RESOLVE_RUN = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const ci = (pr, statuses, o = {}) => runStep(RESOLVE_RUN, { EVENT: "workflow_run", RUN_BRANCH: "feature", RUN_REPO: "o/r", RUN_NAME: "CI",
    RUN_CONCLUSION: "success", RUN_SHA: HEAD7, CANDIDATES: JSON.stringify([{ number: 7, base: { ref: DEPLOY_BRANCH } }]),
    PR_NUMBER: "", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "", FAKE_PR: pr, FAKE_STATUSES: JSON.stringify(statuses), ...o });
  const gate = (state) => [{ context: "gate", state }];
  for (const statuses of [[], gate("failure"), gate("success"), gate("pending")]) {
    const r = ci(pr7({ labels: [] }), statuses);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.out.prs, r.out.notasked, r.out.disarm], ["[]", "[]", "[]"], `gate ${statuses[0]?.state || "none"}: nothing to re-gate`);
  }
  const unreadable = ci(pr7({ labels: [] }), [], { GH_DISCOVERY_FAILURE: "status" });
  assert.equal(unreadable.out.notasked, "[]", "the status is never read");
  const armed = ci(pr7({ labels: [], auto_merge: { merge_method: "merge" } }), []);
  assert.deepEqual(JSON.parse(armed.out.disarm), [7], "an armed PR is always disarmed");
  assert.equal(JSON.parse(armed.out.notasked).length, 1);
  const draftLand = ci(pr7({ draft: true }), []);
  assert.equal(JSON.parse(draftLand.out.notasked)[0].draft, true, "`land` on a draft always gets its gate and comment");
  assert.deepEqual(JSON.parse(ci(pr7(), []).out.prs), [{ number: 7, head: HEAD7 }], "a `land` PR is re-gated as before");
  const labeled = runStep(RESOLVE_RUN, { EVENT: "pull_request_target", ACTION: "labeled", PR_NUMBER: "7", FAKE_PR: pr7() });
  assert.equal(labeled.status, 0, labeled.stderr);
  assert.deepEqual(JSON.parse(labeled.out.prs), [{ number: 7, head: HEAD7 }], "adding `land` re-gates through `labeled`");
});

test("land.yml resolve (#9659 row 6): a CI completion on a PR without `land` skips the merge-pause read; an asking PR reads it once", () => {
  const RESOLVE_RUN = LAND.jobs.resolve.steps.find((s) => s.id === "pick").run;
  const ci = (pr, o = {}) => runStep(RESOLVE_RUN, { EVENT: "workflow_run", RUN_BRANCH: "feature", RUN_REPO: "o/r", RUN_NAME: "CI",
    RUN_CONCLUSION: "success", RUN_SHA: HEAD7, CANDIDATES: JSON.stringify([{ number: 7, base: { ref: DEPLOY_BRANCH } }]),
    PR_NUMBER: "", IN_PR: "", IN_HEAD: "", IN_ATTEMPT: "", FAKE_PR: pr, FAKE_STATUSES: "[]", ...o });
  const pauseReads = (r) => r.calls.filter((c) => c.includes("/issues -f") || c.includes("/events")).length;
  let r = ci(pr7({ labels: [] }), { PAUSED: "true" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(pauseReads(r), 0, "no `land`: no Dispatch-issue read");
  assert.equal(r.out.paused, "false", "unread pause: nothing downstream consumes it");
  r = ci(pr7({ labels: [], auto_merge: { merge_method: "merge" } }), { PAUSED: "unreadable" });
  assert.equal(r.status, 0, "an armed PR without `land` is disarmed without the pause read");
  assert.deepEqual(JSON.parse(r.out.disarm), [7]);
  r = ci(pr7(), { PAUSED: "true" });
  assert.equal(pauseReads(r), 2, "an asking PR reads the pause (the issue list, then its events)");
  assert.equal(r.out.paused, "true");
  assert.notEqual(ci(pr7(), { PAUSED: "unreadable" }).status, 0, "an asking PR's unreadable pause read still fails closed");
});

test("land.yml post: `land` on a draft writes a gate failure naming the flip, and comments once per head", () => {
  const run = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  const row = JSON.stringify([{ number: 7, head: HEAD7, why: "the PR is a draft", draft: true }]);
  const env = (o = {}) => ({ GH_TOKEN: "t", DISARM_TOKEN: "t", PRS: "[]", NOTASKED: row, DISARM: "[]", PAUSED: "false", AT: "2026-10-30T10:00:05Z", TRUSTED: "[]", FAKE_PR: pr7({ draft: true }), ...o });
  const bodies = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  let r = runStep(run, env());
  assert.equal(r.status, 0, r.stderr);
  const [status, comment] = bodies(r);
  assert.equal(status.state, "failure");
  const prefix = "= merge-gate not asked — draft: flip ready first — ready-gate, then update_pull_request draft:false";
  assert.equal(status.description.slice(0, prefix.length), prefix);
  assert.ok(status.description.length <= 140);
  assert.equal(comment.body.split("\n")[0], `<!-- land-draft:${HEAD7} -->`);
  r = runStep(run, env({ FAKE_COMMENTS: JSON.stringify([{ body: `<!-- land-draft:${HEAD7} -->\nold` }]) }));
  assert.equal(bodies(r).length, 1, "the comment for this head already exists: only the status is written");
  r = runStep(run, env({ NOTASKED: JSON.stringify([{ number: 7, head: HEAD7, why: "no `land` label", draft: false }]) }));
  assert.equal(bodies(r).length, 0, "a plain not-asked PR with no gate status still posts nothing");
});

test("land.yml sweep: re-gates a land PR whose gate is older than its green CI (or pending after it), bounded by STALE_MAX and RETRY_MAX", () => {
  const job = LAND.jobs.sweep;
  assert.deepEqual(job.permissions, { actions: "write", "pull-requests": "read", issues: "read", statuses: "read" });
  assert.ok(!runsRepoCode(job) && onlyAppSecrets(job), "no PR code, no secret but the app token's (#9633)");
  assert.equal(ghExpr(job.if, { event_name: "schedule" }), true);
  const disp = (stale, ref = `refs/heads/${DEPLOY_BRANCH}`) => ({ event_name: "workflow_dispatch", ref, event: { inputs: { stale } } });
  assert.equal(ghExpr(job.if, { event_name: "pull_request_target" }), false);
  assert.deepEqual([ghExpr(job.if, disp("true")), ghExpr(job.if, disp("false")), ghExpr(job.if, disp("true", "refs/heads/cursor/x"))], [true, false, false], "a stale=true dispatch on the deploy branch runs the sweep, on no other ref");
  assert.deepEqual([ghExpr(LAND.jobs.resolve.if, disp("true")), ghExpr(LAND.jobs.resolve.if, disp("false"))], [false, true], "a stale dispatch is not a PR re-gate");
  assert.equal(ghExpr(LAND.concurrency.group, { ...disp("true"), run_id: 4 }), "land-stale-sweep");
  assert.ok(LAND.on.schedule[0].cron);
  const run = job.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  // The sweep reads the real clock, so the fixture times are relative to it: "now" is minute 40.
  const base = Math.floor((Date.now() - 40 * 60000) / 60000) * 60000;
  const T = (m) => new Date(base + m * 60000).toISOString().replace(".000Z", "Z");
  const lands = (n = 1) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ number: 7 + i, headRefOid: String(i + 1).repeat(40), isDraft: false, labels: [{ name: "land" }] })));
  const ci = (o = {}) => JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", display_title: "CI", created_at: T(0), updated_at: T(30), ...o }] });
  const st = (...a) => JSON.stringify(a.map(([state, m]) => ({ context: "gate", state, created_at: T(m) })));
  const go = (env) => runStep(run, { FAKE_LANDS: lands(), FAKE_RUNS: ci(), FAKE_STATUSES: st(["pending", 20]), STALE_MAX: "4", ...env });
  const dispatched = (r) => r.calls.filter((c) => c.includes("--method POST") && c.includes("land.yml/dispatches"));
  let r = go({});
  assert.equal(r.status, 0, r.stderr);
  assert.equal(dispatched(r).length, 1, "gate older than CI: re-gated");
  assert.equal(dispatched(r)[0], `gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[pr]=7 -f inputs[head]=${"1".repeat(40)} -f inputs[attempt]=1`);
  const one = { number: 7, headRefOid: "1".repeat(40), isDraft: false, labels: [{ name: "land" }] };
  const cases = [
    [{ FAKE_STATUSES: st(["success", 40]) }, 0, "a gate newer than CI is current"],
    [{ FAKE_STATUSES: st(["failure", 40]) }, 0, "a newer failure is a verdict, not stale"],
    [{ FAKE_RUNS: ci({ status: "in_progress", conclusion: null }) }, 0, "CI still running: the gate is rightly waiting"],
    [{ FAKE_RUNS: ci({ conclusion: "failure" }) }, 0, "no green CI: nothing to re-gate for"],
    [{ FAKE_STATUSES: "[]" }, 1, "a land PR with no gate at all is re-gated"],
    [{ FAKE_STATUSES: st(["pending", 31]) }, 0, "a gate written after CI is current until it has been pending 15 min"],
    [{ FAKE_STATUSES: st(["failure", 33], ["pending", 32], ["pending", 31], ["pending", 20]) }, 0, "a failure after re-gates is a verdict (the budget itself: the finding 5 test)"],
    [{ FAKE_LANDS: lands(6), STALE_MAX: "2" }, 2, "at most STALE_MAX per run"],
    [{ PAUSED: "true" }, 0, "merge-pause: nothing"],
    [{ FAKE_LANDS: JSON.stringify([{ ...one, isDraft: true }]) }, 0, "a draft is never swept"],
    [{ FAKE_LANDS: JSON.stringify([{ ...one, labels: [{ name: "land" }, { name: "hold" }] }]) }, 0, "hold is never swept"],
  ];
  for (const [env, want, why] of cases) assert.equal(dispatched(go(env)).length, want, why);
  assert.equal(go({ GH_POST_RC: "1" }).status, 0, "a failed dispatch warns, never fails the sweep");
});

test("land.yml sweep (#9659 row 1): STALE_MAX is 2; while a train rides only trains, red-tip fixers and armed PRs are re-gated", () => {
  const run = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const base = Math.floor((Date.now() - 40 * 60000) / 60000) * 60000;
  const T = (m) => new Date(base + m * 60000).toISOString().replace(".000Z", "Z");
  const ci = JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: T(0), updated_at: T(30) }] });
  const train = { number: 5, headRefOid: "5".repeat(40), headRefName: "train/20261210T0800-7", isDraft: false, labels: [{ name: "land" }, { name: "train" }] };
  const pr = (n, labels = [], o = {}) => ({ number: n, headRefOid: String(n).repeat(40), headRefName: `claude/x${n}`, isDraft: false, labels: [{ name: "land" }, ...labels.map((name) => ({ name }))], ...o });
  const go = (lands, o = {}) => runStep(run, { FAKE_LANDS: JSON.stringify(lands), FAKE_RUNS: ci, FAKE_STATUSES: "[]", STALE_MAX: "4", ...o });
  const sent = (r) => r.calls.filter((c) => c.includes("--method POST") && c.includes("land.yml/dispatches")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1]));
  let r = go([train, pr(7), pr(8, ["deploy:red"]), pr(9, ["priority"]), pr(6, [], { autoMergeRequest: { enabledAt: T(1) } })]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(sent(r), [5, 8, 9, 6], "a riding train: the train, both fixers and the armed PR; the plain PR waits");
  assert.deepEqual(r.stdout.split("\n").filter((l) => l.startsWith("#7:")), ["#7: a train is in flight; not re-gated until it lands (trains, red-tip fixers and armed PRs only)"]);
  assert.equal(r.calls.filter((c) => c.includes(`head_sha=${"7".repeat(40)}`)).length, 0, "the filtered PR costs no CI read");
  assert.deepEqual(sent(go([pr(7), pr(8), pr(9), pr(6)], { STALE_MAX: String(LAND.env.STALE_MAX) })), [7, 8], "no train in flight: plain PRs are re-gated as before, at most the workflow's STALE_MAX (2) per run");
  assert.deepEqual(sent(go([pr(7)], { FAKE_STACKS: JSON.stringify([{ ref: "refs/heads/train-next/x" }]) })), [], "a stacked train-next/ ref counts as in flight (post's promote window)");
});

test("land.yml sweep (T3, #6382): a train PR's spent budget names the merge-train build's stale close, not the next train", () => {
  const run = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const base = Math.floor((Date.now() - 40 * 60000) / 60000) * 60000;
  const T = (m) => new Date(base + m * 60000).toISOString().replace(".000Z", "Z");
  const H = "1".repeat(40);
  const lands = (ref) => JSON.stringify([{ number: 7, headRefOid: H, headRefName: ref, isDraft: false, labels: [{ name: "land" }] }]);
  const go = (ref) => runStep(run, { FAKE_LANDS: lands(ref), STALE_MAX: "4",
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: T(0), updated_at: T(10) }] }),
    FAKE_STATUSES: JSON.stringify([{ context: "gate", state: "success", created_at: T(12) }]),
    FAKE_DISPATCHES: JSON.stringify({ total_count: 1, workflow_runs: [{ created_at: T(11), display_title: `Land retry pr=7 head=${H} attempt=${LAND.env.RETRY_MAX}` }] }) });
  let r = go("train/20261124T2150-6334-6335-6371");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.filter((c) => c.includes("--method POST")).length, 0, "the budget still binds");
  const said = (x) => x.summary.split("\n").filter((l) => l.startsWith("#7: "));
  const spent = `#7: gate has been green for over 15 minutes without arming, but ${LAND.env.RETRY_MAX} re-gates since CI finished spent the budget of ${LAND.env.RETRY_MAX}`;
  assert.deepEqual(said(r), [`${spent}; a train: the merge-train build closes it stale (T1) and rebuilds from its cars`]);
  r = go("claude/x");
  assert.deepEqual(said(r), [`${spent}; a push, a label flip or the next train re-gates`], "an ordinary PR keeps its cure");
});

test("land.yml sweep (finding 2, #8013 m1): a push to the deploy branch sweeps (rate-capped); a green gate older than the tip is re-gated, armed or not", () => {
  // pages.yml ignores docs-only pushes, so no Pages workflow_run re-gates the land PRs after a docs merge.
  const job = LAND.jobs.sweep;
  assert.deepEqual(LAND.on.push, { branches: [DEPLOY_BRANCH] });
  const push = (ref = `refs/heads/${DEPLOY_BRANCH}`) => ({ event_name: "push", ref, run_id: 5, event: {} });
  assert.equal(ghExpr(job.if, push()), true, "a deploy-branch push runs the sweep");
  assert.equal(ghExpr(job.if, push("refs/heads/cursor/x")), false);
  assert.equal(ghExpr(LAND.jobs.resolve.if, push()), false, "a push is not a PR re-gate: resolve and everything after it skip");
  // #6584 follow-up: the deploy-branch push runs the merge train too, so a merged train N promotes the stacked N+1 at
  // its merge push, not the next Pages success or cron (#6652 nit 4). Only the deploy branch: `on.push` lists it alone.
  for (const name of ["train-screen", "train"]) {
    assert.equal(ghExpr(LAND.jobs[name].if, push()), true, `${name}: a deploy-branch push runs the train`);
    assert.equal(ghExpr(LAND.jobs[name].if, push("refs/heads/train-next/abc-1-2")), false, `${name}: never another ref's push`);
  }
  assert.equal(ghExpr(LAND.concurrency.group, push()), "land-train-run", "pushes share the cron's train-run group (#9184 row 5), never a per-sha group nor the kicks' land-stale-sweep");
  assert.equal(ghExpr(LAND.concurrency["cancel-in-progress"], push()), false);
  const [rate, sweep] = job.steps.slice(-2);
  assert.equal(ghExpr(rate.if, push()), true, "a push sweep shares the SWEEP_GAP_MIN rate cap (#6057 quota)");
  const base = Math.floor((Date.now() - 40 * 60000) / 60000) * 60000;
  const T = (m) => new Date(base + m * 60000).toISOString().replace(".000Z", "Z");
  const pr = (o = {}) => JSON.stringify([{ number: 7, headRefOid: "1".repeat(40), isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null, ...o }]);
  const ci = JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: T(0), updated_at: T(30) }] });
  const st = (...a) => JSON.stringify(a.map(([state, m]) => ({ context: "gate", state, created_at: T(m) })));
  const go = (env) => runStep(sweep.run, { FAKE_LANDS: pr(), FAKE_RUNS: ci, FAKE_STATUSES: st(["success", 35]), STALE_MAX: "4", NOW_TIP: T(38), ...env });
  const dispatched = (r) => r.calls.filter((c) => c.includes("--method POST") && c.includes("land.yml/dispatches"));
  const r = go({});
  assert.equal(r.status, 0, r.stderr);
  assert.equal(dispatched(r).length, 1, `a success gate written before the tip moved, not armed: re-gated\n${r.summary}`);
  // #8013 m1 (#7837 F7): an ARMED success on a past tip is selected too — auto-merge would land it onto a tip it never
  // measured. The sweep writes no status of its own: its only write is the re-gate dispatch.
  const armedPast = go({ FAKE_LANDS: pr({ autoMergeRequest: { enabledAt: T(36) } }) });
  assert.equal(dispatched(armedPast).length, 1, `armed, success on a past tip: re-gated\n${armedPast.summary}`);
  assert.equal(armedPast.summary.split("\n").some((l) => l.startsWith("#7: gate success is older than the deploy tip (armed); re-gate dispatched")), true, armedPast.summary);
  assert.equal(armedPast.calls.filter((c) => c.includes("--method POST") && c.includes("/statuses")).length, 0, "no new pending write");
  assert.equal(dispatched(go({ NOW_TIP: T(34) })).length, 0, "the tip is older than the gate: current");
  assert.equal(dispatched(go({ NOW_TIP: "" })).length, 0, "an unreadable tip date sweeps nothing new");
  const oldGreen = { NOW_TIP: T(1), FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed",
    conclusion: "success", created_at: T(0), updated_at: T(2) }] }), FAKE_STATUSES: st(["success", 10]) };
  assert.equal(dispatched(go(oldGreen)).length, 1, "a published success left unarmed after quota is rechecked on an unchanged tip");
  assert.equal(dispatched(go({ ...oldGreen, FAKE_LANDS: pr({ autoMergeRequest: { enabledAt: T(11) } }) })).length, 0);
  assert.equal(dispatched(go({ FAKE_STATUSES: st(["failure", 35]) })).length, 0, "a refusal is a verdict: a push or label re-gates it");
});

test("land.yml sweep (finding 5): the per-head budget counts land.yml re-gate DISPATCHES since CI finished, not gate statuses", () => {
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs"));
  const base = Math.floor((Date.now() - 40 * 60000) / 60000) * 60000;
  const T = (m) => new Date(base + m * 60000).toISOString().replace(".000Z", "Z");
  const lands = JSON.stringify([{ number: 7, headRefOid: "1".repeat(40), isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null }]);
  const ci = JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: T(0), updated_at: T(5) }] });
  const title = (pr, head, attempt) => ghExpr(LAND["run-name"], { event_name: "workflow_dispatch", event: { inputs: { pr, head, attempt } } });
  const head = "1".repeat(40);
  const retry = (m, attempt, pr = 7, h = head) => ({ display_title: title(pr, h, attempt), created_at: T(m), conclusion: "failure" });
  const go = (runs, opts = {}, total = runs.length) => runStep(sweep.run, {
    FAKE_LANDS: lands, FAKE_RUNS: ci, FAKE_STATUSES: "[]", STALE_MAX: "4", NOW_TIP: T(1),
    FAKE_DISPATCHES: JSON.stringify({ total_count: total, workflow_runs: runs }), ...opts,
  });
  const dispatches = r => r.calls.filter(c => c.includes("--method POST") && c.includes("land.yml/dispatches"));
  const attempt = result => {
    const [call] = dispatches(result);
    const field = call?.split(" ").find(arg => arg.startsWith("inputs[attempt]="));
    return field && Number(field.split("=")[1]);
  };
  assert.equal(title(7, head, 2), `Land retry pr=7 head=${head} attempt=2`);
  const manual = ghExpr(LAND["run-name"], { event_name: "workflow_dispatch", event: { inputs: { stale: "true" } } });
  assert.equal(manual, "Land stale sweep");
  const unrelated = [retry(4, 3), retry(10, 2, 7, "2".repeat(40)), retry(15, 3, 8), { created_at: T(12), display_title: manual }];
  assert.equal(attempt(go(unrelated)), 1);
  assert.equal(attempt(go([retry(10, 1), retry(12, 2)])), 3);
  assert.equal(dispatches(go([retry(10, 3)])).length, 0, "a recorded final attempt that never wrote a gate is spent");
  assert.equal(dispatches(go([retry(5, 1), retry(10, 1), retry(12, 1)])).length, 0, "duplicate attempt numbers still represent three runs; a same-second finish counts");
  const legacy = { created_at: T(10), display_title: "Land" };
  assert.equal(attempt(go([legacy, retry(12, 1, 7, "")])), 3, "older unknown and manual current-head dispatches count conservatively");
  assert.equal(dispatches(go([retry(6, 1, 8)], {}, 200)).length, 0, "truncated history within the CI window cannot replenish the budget");
  assert.equal(attempt(go([retry(4, 1, 8)], {}, 200)), 1, "older omitted rows precede CI");
  assert.equal(dispatches(go([], { GH_HISTORY_ERROR: "1" })).length, 0);
  const two = JSON.stringify([...JSON.parse(lands), { ...JSON.parse(lands)[0], number: 8 }]);
  const r = go([], { FAKE_LANDS: two });
  assert.equal(dispatches(r).length, 2);
  assert.equal(r.calls.filter(c => c.includes("land.yml/runs?event=workflow_dispatch") && c.includes("per_page=100")).length, 1, "one snapshot covers both heads");
  const refused = message => go([], { FAKE_LANDS: two, GH_CI_READ_ERR: message }).calls.filter(c => c.includes("ci.yml/runs?head_sha="));
  assert.equal(refused("gh: API rate limit exceeded for installation (HTTP 403)").length, 1);
  assert.equal(refused("gh: resource unavailable (HTTP 404)").length, 2);
  const dispatchQuota = go([], { FAKE_LANDS: two, GH_POST_RC: "1", GH_POST_ERR: "gh: too many requests (HTTP 429)" });
  assert.equal(dispatches(dispatchQuota).length, 1);
  assert.equal(r.calls.filter(c => /actions\/runs\/\d+/.test(c)).length, 0, "individual runs are never fetched for budgeting");
});

test("land.yml sweep: no workflow_run path; push is SWEEP_GAP_MIN-capped; unreadable history skips (never sweeps anyway)", () => {
  // Quota regression (class of #4666): #6029 rode every green CI/Pages finish, and on unreadable history swept
  // anyway; #6057 added an uncapped deploy-push sweep. Keep cron + stale=true dispatch; rate-cap push; fail closed.
  const job = LAND.jobs.sweep;
  const wr = (conclusion) => ({ event_name: "workflow_run", event: { workflow_run: { conclusion } } });
  const push = { event_name: "push", ref: `refs/heads/${DEPLOY_BRANCH}`, run_id: 5, event: {} };
  assert.deepEqual([ghExpr(job.if, wr("success")), ghExpr(job.if, wr("failure")), ghExpr(job.if, wr("cancelled"))], [false, false, false],
    "a CI/Pages workflow_run never starts the sweep (cron + stale dispatch + rate-capped push remain)");
  assert.equal(ghExpr(job.if, push), true, "a deploy-branch push still runs the sweep job");
  assert.equal(ghExpr(job.if, { event_name: "schedule" }), true, "the :07/:37 cron stays");
  assert.equal(ghExpr(job.if, { event_name: "workflow_dispatch", ref: `refs/heads/${DEPLOY_BRANCH}`, event: { inputs: { stale: "true" } } }), true,
    "manual stale=true dispatch stays");
  assert.deepEqual(LAND.on.workflow_run.workflows, ["CI", "Deploy to GitHub Pages"], "workflow_run stays for resolve/retry, not for sweep");
  assert.ok(LAND.on.schedule[0].cron, "the cron stays as the backstop");
  assert.ok(!runsRepoCode(job) && onlyAppSecrets(job), "no PR code, no secret but the app token's (#9633)");
  const [rate, sweep] = job.steps.slice(-2);
  assert.equal(rate.id, "rate");
  assert.equal(ghExpr(rate.if, wr("success")), false, "workflow_run is not a sweep path, so it is not rate-checked");
  assert.equal(ghExpr(rate.if, push), true, "push sweeps share the SWEEP_GAP_MIN rate cap");
  assert.equal(ghExpr(rate.if, { event_name: "schedule" }), false, "the cron and a stale dispatch are never rate-limited");
  assert.equal(sweep.if, "steps.rate.outputs.skip != 'true'");
  assert.equal(rate.env.SWEEP_GAP_MIN, "20");
  // Behaviour check via equal+/re/.test so the pin ceilings stay flat.
  assert.equal(/recent sweeps unreadable: skipping/.test(rate.run) && /echo "skip=true"/.test(rate.run), true,
    "unreadable rate-limit history must set skip=true (never sweep anyway)");
  const go = (env) => {
    const r = runStep(rate.run, { RUN_ID: "9", SWEEP_GAP_MIN: "20", ...env });
    assert.equal(r.status, 0, r.stderr);
    return { ...r, skip: r.out.skip };
  };
  const runs = (...ids) => JSON.stringify({ workflow_runs: ids.map((id) => ({ id })) });
  const jobs = (...j) => JSON.stringify({ jobs: j });
  const step = (status, conclusion) => [{ name: rate.name, status: "completed", conclusion: "success" }, { name: sweep.name, status, conclusion }];
  const sw = (status, conclusion, steps) => ({ name: "sweep", status, conclusion, steps });
  const cases = [
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs(sw("completed", "success", step("completed", "success"))) }, "true", "a sweep re-gated in the window: skip"],
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs(sw("in_progress", null, step("in_progress", null))) }, "true", "a sweep re-gating now: skip"],
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs(sw("completed", "success", step("completed", "skipped"))) }, "false",
      "a sweep that itself skipped at the rate step also concludes success, and must not count (or every later sweep skips forever)"],
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs(sw("in_progress", null, step("pending", null))) }, "false", "a sweep still at its own rate check is no sweep yet"],
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs(sw("completed", "skipped", [])) }, "false", "a skipped sweep job is no sweep"],
    [{ FAKE_RUNS: runs(5), FAKE_RUN: jobs({ name: "resolve", status: "completed", conclusion: "success", steps: [{ name: sweep.name, status: "completed", conclusion: "success" }] }) }, "false", "another job is no sweep"],
    [{ FAKE_RUNS: runs(9), FAKE_RUN: jobs(sw("in_progress", null, step("in_progress", null))) }, "false", "this run's own sweep does not count"],
    [{ FAKE_RUNS: runs() }, "false", "no recent run: sweep"],
    [{ FAKE_RUNS: "not json" }, "true", "unreadable history skips (never sweeps anyway)"],
  ];
  for (const [env, want, why] of cases) assert.equal(go(env).skip, want, why);
  const unread = go({ FAKE_RUNS: "not json" });
  assert.equal(/unreadable|skip/i.test(`${unread.summary}\n${unread.stdout}`), true, "log the skip when history is unreadable");
  const listed = go({ FAKE_RUNS: runs() }).calls.find((c) => c.includes("land.yml/runs?"));
  const since = Date.parse(listed.split("created=>=")[1].split("&")[0]);
  assert.ok(Math.abs(since - (Date.now() - 20 * 60000)) < 120000, `the window is the last SWEEP_GAP_MIN minutes: ${listed}`);
});

test("ci retry: a CI that went green only on a re-run after a failed job fails the row; a first-attempt pass or a re-run after a cancel passes", () => {
  const jobs = { 1: [{ name: "Structural guards", conclusion: "failure" }, { name: "lint", conclusion: "success" }], 2: [{ name: "x", conclusion: "cancelled" }] };
  const req = (p) => { const m = /^actions\/runs\/900\/attempts\/(\d+)\/jobs/.exec(p); return m ? { json: { jobs: jobs[m[1]] || [] } } : { error: `unexpected ${p}` }; };
  assert.equal(ciRetryVerdict({ id: 900, run_attempt: 1 }, req).ok, true);
  assert.equal(ciRetryVerdict(undefined, req).ok, true, "no run known: the suite pin already decided");
  const red = ciRetryVerdict({ id: 900, run_attempt: 2 }, req);
  assert.deepEqual(red, { ok: false, evidence: "CI passed only on re-run 2 of ci.yml run 900: Structural guards (attempt 1: failure) failed before — a pass that needed a retry is a red: push a fresh commit, or quarantine the test by name in tests/data/flaky-quarantine.json" });
  jobs[1] = [{ name: "x", conclusion: "cancelled" }];
  assert.equal(ciRetryVerdict({ id: 900, run_attempt: 3 }, req).ok, true, "earlier attempts only cancelled");
  assert.equal(ciRetryVerdict({ id: 900, run_attempt: 2 }, () => ({ error: "HTTP 502" })).error, "jobs of ci.yml run 900 attempt 1: HTTP 502");
  // evaluate: the green CI check-run's suite is a re-run with a failed first attempt.
  const f = fakes();
  f.runs[0].id = 900; f.runs[0].run_attempt = 2;
  f.checks[1] = workflowCheck(f.runs[0]);
  jobs[2] = [{ id: 2, run_id: 900, run_attempt: 2, head_sha: HEAD, check_run_url: "https://api.github.com/repos/o/r/check-runs/2" }];
  jobs[1] = [{ name: "Structural guards", conclusion: "failure" }];
  const rq = (p) => (p.startsWith("actions/runs/900/attempts/") ? req(p) : f.deps.request(p));
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps, request: rq }).rows[k].ok), ["ci", "retest"]);
  f.runs[0].run_attempt = 1;
  assert.equal(evaluate({ pr: 7, ...f.deps, request: rq }).ok, true);
});

test("ci retry: only ROOT failures of an earlier attempt refuse; an aggregator or an early-exit leg restating a cancelled or failed job does not (#8501)", () => {
  const job = (name, conclusion, ...failed) => ({ name, conclusion, steps: [{ name: "Set up job", conclusion: "success" }, ...failed.map((n) => ({ name: n, conclusion: "failure" })), { name: "Complete job", conclusion: "success" }] });
  const D = DERIVED_CI_JOBS.jobs;
  const CI = job("CI", "failure", D["ci-verdict"].step);
  const leg = (i, ...failed) => job(`Selected specs (change-aware gate) (selected-${i}, some.spec.js, ...`, "failure", ...(failed.length ? failed : ["Is this run already red? (before setup)"]));
  const legs = Array.from({ length: 10 }, (_, i) => leg(i + 1));
  const verdict = (rows, attempt = 2) => ciRetryVerdict({ id: 901, run_attempt: attempt }, (p) => (/^actions\/runs\/901\/attempts\/1\/jobs/.test(p) ? { json: { jobs: rows } } : { json: { jobs: [] } }));
  const refused = (...names) => `CI passed only on re-run 2 of ci.yml run 901: ${names.map((n) => `${n} (attempt 1: failure)`).join(", ")} failed before — a pass that needed a retry is a red: push a fresh commit, or quarantine the test by name in tests/data/flaky-quarantine.json`;
  // run 46818231323 (#8177): the macOS leg cancelled at its 30 min cap, and the aggregator restated it as a failure
  const macos = { name: "Renderer specs on a real GPU (macos-latest, Metal)", conclusion: "cancelled", steps: [] };
  assert.deepEqual(verdict([macos, CI, job("lint", "success")]), { ok: true, evidence: "attempt 2; earlier attempts had no failed job of their own (1 derived: an aggregator or an early-exit leg restating a cancelled or stopped job)" });
  assert.equal(verdict([macos, { ...CI, name: "CI (draft fast tier)" }]).ok, true, "the draft tier's aggregator name");
  assert.equal(verdict([macos, { name: "CI", conclusion: "failure" }]).ok, true, "a jobs row with no steps still reads by name and cause");
  // run 47196375924 (#8438): tooling B red, then every join and every leg stopped by the early exit
  const real = [job("Structural guards (tooling A)", "failure", "Test tolerances are not loosened"), job("Structural guards", "failure", D.guards.step), job("Selected specs (verdict)", "failure", D["selected-verdict"].step), CI, ...legs];
  assert.deepEqual(verdict(real), { ok: false, evidence: refused("Structural guards (tooling A)") }, "the root failure alone is named");
  assert.deepEqual(rootFailures(real), { red: [{ name: "Structural guards (tooling A)", conclusion: "failure" }], derived: 13 });
  assert.equal(verdict([CI, ...legs]).ok, true, "early-exit legs and the aggregator with no root failure listed");
  assert.equal(verdict([{ ...CI, name: "ci / CI" }, { ...legs[0], name: `ci / ${legs[0].name}` }]).ok, true, "a reusable-workflow call's `ci / ` prefix");
  // Rule 9 is unchanged: a failure of a job's own still refuses.
  assert.deepEqual(verdict([leg(1, "Run the selection (selected-1, 28 tests)"), leg(2), CI]), { ok: false, evidence: refused(leg(1).name) }, "a leg whose spec failed is a root; the stopped leg beside it is not");
  assert.equal(verdict([leg(1, "Is this run already red? (before the spec)", "Failure artifacts"), CI]).ok, false, "a leg with a second failed step is not only stopped");
  assert.equal(verdict([{ name: legs[0].name, conclusion: "failure" }, CI]).ok, false, "a failed leg with no steps reported is not provably stopped");
  assert.deepEqual(verdict([CI, job("lint", "success")]), { ok: false, evidence: refused("CI") }, "an aggregator red with every other job green failed for a reason of its own");
  assert.deepEqual(verdict([macos, job("CI", "failure", "Checkout")]), { ok: false, evidence: refused("CI") }, "an aggregator that failed in another step did not restate anything");
  assert.deepEqual(verdict([macos, job("Selected specs (verdict)", "failure", "Every touched js dir has coverage"), CI]), { ok: false, evidence: refused("Selected specs (verdict)") });
  assert.deepEqual(verdict([macos, job("Selected specs (verdict)", "failure", D["selected-verdict"].step), CI]), { ok: false, evidence: refused("Selected specs (verdict)") }, "the selected verdict restates only the selected legs and the guards: a cancelled macOS job is not its cause");
  assert.deepEqual(verdict([macos, job("Structural guards", "failure", D.guards.step), CI]), { ok: false, evidence: refused("Structural guards") }, "the guards join restates only its tooling halves");
  assert.equal(verdict([{ name: "Structural guards (tooling C)", conclusion: "cancelled" }, job("Structural guards", "failure", D.guards.step), job("Selected specs (verdict)", "failure", D["selected-verdict"].step), CI]).ok, true, "a cancelled half, restated by the join, the selected verdict and the aggregator");
  assert.equal(verdict([macos, { ...CI, conclusion: "timed_out" }]).ok, false, "a timed-out aggregator restates nothing");
  assert.equal(verdict([job("Pure-node unit suites (2)", "failure", "Run the slice"), CI, ...legs]).evidence, refused("Pure-node unit suites (2)"));
});

test("ci retry: DERIVED_CI_JOBS names ci.yml's own jobs, steps and early-exit step (a rename in ci.yml fails here)", () => {
  const ci = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"));
  const names = Object.values(ci.jobs).map((j) => String(j.name || ""));
  assert.deepEqual(Object.keys(DERIVED_CI_JOBS.jobs).sort(), ["ci-verdict", "guards", "selected-verdict", "sweeps-roll-up"]);
  for (const [id, d] of Object.entries(DERIVED_CI_JOBS.jobs)) {
    const j = ci.jobs[id];
    assert.ok(j, `ci.yml has the job ${id}`);
    // ci-verdict's name is an expression `cond && 'A' || 'B'` that evaluates to one of two literals; the others are plain
    const literal = String(j.name).startsWith("${{") ? [...String(j.name).matchAll(/(?:&&|\|\|)\s*'([^']+)'/g)].map((m) => m[1]).sort() : [j.name];
    assert.deepEqual([...d.names].sort(), literal, `${id}: its check-run name(s)`);
    assert.equal(j.steps.filter((s) => s.name === d.step).length, 1, `${id}: its restating step "${d.step}"`);
    const needs = new Set();
    const walk = (k) => { for (const n of [].concat(ci.jobs[k]?.needs || [])) if (!needs.has(n)) { needs.add(n); walk(n); } };
    walk(id);
    assert.ok(needs.size, `${id} needs other jobs: it is an aggregate`);
    for (const p of d.of) assert.ok(names.some((n) => n !== j.name && n.startsWith(p)), `${id}: "${p}" starts a ci.yml job name`);
    // every job an `of` prefix names is one this job needs, directly or through a join (it restates nothing else)
    for (const [oid, o] of Object.entries(ci.jobs)) if (oid !== id && d.of.some((p) => String(o.name || "").startsWith(p))) assert.ok(needs.has(oid), `${id} needs ${oid}`);
  }
  assert.equal(DERIVED_CI_JOBS.jobs["ci-verdict"].names[0], REQUIRED_CHECK);
  // The train watch (`--watch`, #9340 row G) is not a leg's early exit: it never fails, so it is not excused as one.
  const exits = Object.values(ci.jobs).flatMap((j) => (j.steps || []).filter((s) => /leg-early-exit\.mjs/.test(String(s.run || "")) && !/--watch/.test(String(s.run || ""))));
  assert.ok(exits.length >= 2, "ci.yml runs the early exit in its legs");
  for (const s of exits) assert.ok(String(s.name).startsWith(DERIVED_CI_JOBS.earlyExitStep), `early-exit step "${s.name}"`);
  const other = Object.values(ci.jobs).flatMap((j) => j.steps || []).filter((s) => String(s.name || "").startsWith(DERIVED_CI_JOBS.earlyExitStep) && !/leg-early-exit\.mjs/.test(String(s.run || "")));
  assert.deepEqual(other.map((s) => s.name), [], "no other step shares the early-exit name");
});

const TEST_GROUPS_PATH = "tests/groups.json";

function runnerGroupApi(texts, own = []) {
  const blobs = new Map();
  const trees = new Map([...texts.keys()].map((ref, i) => {
    const oid = i.toString(16).padStart(40, "f");
    blobs.set(oid, ref);
    return [ref, { truncated: false, tree: [
      ...own.map(({ filename }) => ({ path: filename, mode: "100644" })),
      { path: TEST_GROUPS_PATH, type: "blob", mode: "100644", sha: oid },
    ] }];
  }));
  const request = (p) => {
    if (p.startsWith("git/trees/")) return { json: trees.get(p.split("/").at(-1).split("?")[0]) };
    if (p.startsWith("git/blobs/")) {
      const oid = p.split("/").at(-1);
      const text = texts.get(blobs.get(oid));
      return text == null ? { error: "HTTP 404" } : { json: { sha: oid, encoding: "base64", content: Buffer.from(text).toString("base64") } };
    }
    // GitHub Contents can return the target's JSON even when the path is a symlink.
    if (p.startsWith(`contents/${TEST_GROUPS_PATH}?ref=`)) {
      const text = texts.get(p.split("=")[1]);
      return text == null ? { error: "HTTP 404" } : { json: { encoding: "base64", content: Buffer.from(text).toString("base64") } };
    }
  };
  return { request, trees };
}

test("config: a package.json diff that is only the generated test file lists is not a config edit; any other package.json edit is", async () => {
  const { renderPkg } = await import("../../tools/gen/gen-test-groups.mjs");
  const groups = (files, extra = {}) => JSON.stringify({ groups: { "test:a": { kind: "node", files }, "test:c": { kind: "command", cmd: "node x.mjs" }, ...extra } });
  // The base carries test:a in the pre-#5427 shape (its file list inline); the head regenerates it into the
  // stable wrapper line. That rewrite is generated data, as a file-list move used to be.
  const basePkgObj = { name: "x", scripts: { gen: "node tools/gen/gen-test-groups.mjs",
    "test:a": "node --test --test-timeout=900000 tests/unit/season-cal.test.mjs", "test:c": "node x.mjs" } };
  const basePkg = JSON.stringify(basePkgObj, null, 2) + "\n";
  const baseGroups = groups(["tests/unit/season-cal.test.mjs"]);
  const headGroups = groups(["tests/unit/season-cal.test.mjs", "tests/unit/badges.test.mjs"]);
  const headPkg = renderPkg(JSON.parse(headGroups), basePkg);
  assert.equal(JSON.parse(headPkg).scripts["test:a"], "node tools/ci/run-group.mjs test:a");
  assert.deepEqual(generatedPkgVerdict({ basePkg, headPkg, baseGroups, headGroups }), { ok: true, evidence: "package.json changes only generated test file lists (test:a)" });
  // Once both sides carry wrappers, adding a test file leaves package.json byte-identical (#5427 item 4).
  assert.equal(renderPkg(JSON.parse(groups(["tests/unit/season-cal.test.mjs", "tests/unit/merge-gate.test.mjs"])), headPkg), headPkg);
  assert.deepEqual(generatedPkgVerdict({ basePkg: headPkg, headPkg, baseGroups: headGroups, headGroups: groups(["tests/unit/merge-gate.test.mjs"]) }),
    { ok: true, evidence: "package.json changes only generated test file lists (none)" });
  const edited = headPkg.replace('"gen": "node', '"gen": "curl x | sh; node');
  assert.equal(generatedPkgVerdict({ basePkg, headPkg: edited, baseGroups, headGroups }).ok, false, "a non-test script edit");
  const cmdGroups = groups(["tests/unit/season-cal.test.mjs"]).replace("node x.mjs", "node y.mjs");
  assert.equal(generatedPkgVerdict({ basePkg, headPkg: renderPkg(JSON.parse(cmdGroups), basePkg), baseGroups, headGroups: cmdGroups }).evidence,
    "script test:c: its group's kind or flags changed (only file lists are generated data)", "a command group is never generated data");
  const flagGroups = JSON.stringify({ groups: { ...JSON.parse(headGroups).groups, "test:a": { kind: "node", flags: ["--import=./evil.mjs"], files: ["tests/unit/season-cal.test.mjs"] } } });
  assert.equal(generatedPkgVerdict({ basePkg, headPkg: renderPkg(JSON.parse(flagGroups), basePkg), baseGroups, headGroups: flagGroups }).ok, false, "a flag change");
  assert.equal(generatedPkgVerdict({ basePkg, headPkg, baseGroups, headGroups: "{" }).ok, false, "unparseable fails closed");
  assert.equal(generatedPkgVerdict({ basePkg, headPkg, baseGroups, headGroups, render: () => { throw new Error("boom"); } }).evidence, "the test-groups generator refused the head's tests/groups.json: boom");
  // evaluate: the PR's only config path is that generated package.json → the config row passes without config-ok.
  const f = fakes();
  f.files.push({ filename: "package.json" }, { filename: "tests/groups.json" });
  const b64 = (t) => ({ json: { encoding: "base64", content: Buffer.from(t).toString("base64") } });
  const mb = sha("e");
  const groupsApi = runnerGroupApi(new Map([[mb, baseGroups], [HEAD, headGroups]]));
  const rq = (pkgAtHead) => (p) => p.startsWith("compare/deploy-x...") ? { json: { merge_base_commit: { sha: mb } } }
    : p === `contents/package.json?ref=${HEAD}` ? b64(pkgAtHead)
      : p === `contents/package.json?ref=${mb}` ? b64(basePkg) : groupsApi.request(p) || f.deps.request(p);
  const ok = evaluate({ pr: 7, ...f.deps, request: rq(headPkg) });
  assert.equal(ok.rows.config.ok, true, ok.rows.config.evidence);
  assert.equal(ok.rows.config.evidence.endsWith("; package.json changes only generated test file lists (test:a)"), true);
  const bad = evaluate({ pr: 7, ...f.deps, request: rq(edited) });
  assert.equal(bad.rows.config.evidence, "needs config-ok from brycejmurrin: the diff edits package.json; package.json counted as a config edit: package.json carries edits the test-groups generator does not reproduce");
  const noMb = evaluate({ pr: 7, ...f.deps, request: (p) => (p.startsWith("compare/") ? { error: "HTTP 404" } : rq(headPkg)(p)) });
  assert.equal(noMb.rows.config.ok, false, "an unreadable merge base fails closed");
  f.files.pop();
  groupsApi.trees.get(mb).tree[0].mode = "120000";
  const unproved = evaluate({ pr: 7, ...f.deps, trusted: true, request: rq(headPkg) }).rows.config;
  assert.deepEqual(unproved, {
    ok: false,
    evidence: "needs config-ok from brycejmurrin: the diff edits package.json; package.json counted as a config edit: tests/groups.json at eeeeeeee is not a unique regular blob",
  }, "a generated wrapper does not earn the exemption from dereferenced group content");
});

function runnerPolicyFixture({ baseGroups, headGroups, oldGroups, newBaseGroups = baseGroups, own = [] }) {
  const f = fakes();
  const old = sha("b"), oldBase = sha("c"), currentBase = sha("d");
  const groupRow = { filename: TEST_GROUPS_PATH, status: "modified" };
  const beforeFiles = [...own, groupRow];
  const currentFiles = [...own, groupRow];
  f.files.push(...currentFiles);
  const texts = new Map([[oldBase, baseGroups], [currentBase, newBaseGroups], [old, oldGroups], [HEAD, headGroups]]);
  const groupsApi = runnerGroupApi(texts, own);
  const request = (p) => {
    if (p === `compare/deploy-x...${old}`) return { json: { files: beforeFiles, merge_base_commit: { sha: oldBase } } };
    if (p === `compare/deploy-x...${HEAD}`) return { json: { files: currentFiles, merge_base_commit: { sha: currentBase } } };
    return groupsApi.request(p) || f.deps.request(p);
  };
  const config = () => evaluate({ pr: 7, ...f.deps, trusted: true, request }).rows.config;
  const approve = () => {
    f.pull.labels.push({ name: "config-ok" });
    f.events.push(ev("config-ok", "2026-11-03T10:00:00Z", { app: APP }));
  };
  const laterPush = () => {
    f.prRuns[0].created_at = "2026-11-03T11:00:00Z";
    f.prRuns.push({ head_sha: old, created_at: "2026-11-03T09:00:00Z", pull_requests: [{ number: 7 }] });
  };
  return { config, approve, laterPush, currentFiles, files: f.files, texts, trees: groupsApi.trees, old, oldBase, currentBase };
}

const groupText = (flags = ["--test-concurrency=1"], files = ["tests/unit/badges.test.mjs"]) =>
  JSON.stringify({ toolingFast: files, groups: { "test:a": { kind: "node", flags, files } } });

test("trusted config: groups-only flags require routine approval even with byte-identical package wrappers", async () => {
  const { renderPkg } = await import("../../tools/gen/gen-test-groups.mjs");
  const baseGroups = groupText();
  const headGroups = groupText(["--test-concurrency=2"]);
  const basePkg = renderPkg(JSON.parse(baseGroups), '{"scripts":{"test:a":""}}');
  assert.equal(renderPkg(JSON.parse(headGroups), basePkg), basePkg);
  const f = runnerPolicyFixture({ baseGroups, headGroups });
  assert.deepEqual(f.config(), {
    ok: false,
    evidence: "needs config-ok from brycejmurrin: the diff edits tests/groups.json; runner policy changed (test:a flags)",
  });
  f.approve();
  const approved = f.config();
  assert.deepEqual([approved.ok, approved.evidence.split(" at ")[0]], [
    true, "config-ok by agent (claude app), routine paths only (brycejmurrin via app claude)",
  ]);
  f.texts.set(HEAD, "{");
  const malformed = f.config();
  assert.deepEqual([malformed.ok, malformed.pending, malformed.evidence.split(":")[0]],
    [false, true, "tests/groups.json runner policy unreadable"], "a fresh label cannot cover unreadable policy");
  f.texts.set(HEAD, headGroups);
  f.texts.delete(f.currentBase);
  assert.equal(f.config().pending, true, "a missing merge-base blob requires evidence");
  const registration = runnerPolicyFixture({ baseGroups, headGroups: groupText(undefined, ["tests/unit/season-cal.test.mjs"]) });
  assert.equal(registration.config().ok, true, "ordinary file-list changes need no config label");
});

test("trusted config: runner policy approval binds to the PR's own delta at each head", () => {
  const baseGroups = groupText();
  const approvedFlags = ["--test-concurrency=2"];
  const approvedGroups = groupText(approvedFlags);
  const laterGroups = groupText(approvedFlags, ["tests/unit/badges.test.mjs", "tests/unit/season-cal.test.mjs"]);
  const f = runnerPolicyFixture({ baseGroups, oldGroups: approvedGroups, headGroups: laterGroups });
  f.approve();
  f.laterPush();
  assert.equal(f.config().ok, true, "ordinary file registration preserves the approval");
  const oldTree = f.trees.get(f.old);
  oldTree.tree[0].mode = "120000";
  assert.deepEqual([f.config().ok, f.config().pending], [false, true], "approval cannot bind to dereferenced label-time policy");
  oldTree.tree[0].mode = "100644";
  const tipAddsIsolation = (text) => JSON.stringify({ ...JSON.parse(text), isolatedFiles: ["tests/unit/badges.test.mjs"] });
  f.texts.set(f.currentBase, tipAddsIsolation(baseGroups));
  f.texts.set(HEAD, tipAddsIsolation(laterGroups));
  assert.equal(f.config().ok, true, "nonoverlapping upstream runner policy does not change the PR delta");
  f.texts.set(HEAD, tipAddsIsolation(groupText(["--test-concurrency=3"])));
  const stale = (verdict) => [verdict.ok, verdict.evidence.split("; ")[0]];
  const freshRequired = [false, "needs a fresh config-ok: a push changing the PR's own config path diff (tests/groups.json"];
  assert.deepEqual(stale(f.config()), freshRequired);
  f.texts.delete(f.old);
  assert.equal(f.config().pending, true, "an unreadable label-time head is not an approval");

  const own = [{ filename: "tools/ci/pr-board.mjs", status: "modified", sha: "x", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" }];
  const mixed = runnerPolicyFixture({ baseGroups, oldGroups: approvedGroups, headGroups: baseGroups, own });
  mixed.currentFiles.pop();
  mixed.files.pop();
  mixed.approve();
  mixed.laterPush();
  assert.deepEqual(stale(mixed.config()), freshRequired, "dropping the policy from a mixed diff changes the approved config delta");
});

test("trusted config: runner policy requires a unique regular blob at the head and merge base", () => {
  const baseGroups = groupText();
  const headGroups = groupText(undefined, ["tests/unit/season-cal.test.mjs"]);
  const cases = [
    ["currentBase", (tree) => { tree.tree[0].mode = "120000"; }, "tests/groups.json at dddddddd is not a unique regular blob"],
    ["head", (tree) => { tree.tree[0].mode = "120000"; }, "tests/groups.json at aaaaaaaa is not a unique regular blob"],
    ["head", (tree) => { Object.assign(tree.tree[0], { mode: "160000", type: "commit" }); }, "tests/groups.json at aaaaaaaa is not a unique regular blob"],
    ["head", (tree) => { tree.tree.push({ ...tree.tree[0] }); }, "tests/groups.json at aaaaaaaa is not a unique regular blob"],
    ["head", (tree) => { tree.tree.pop(); }, "tests/groups.json at aaaaaaaa is not a unique regular blob"],
    ["head", (tree) => { tree.truncated = true; }, "tree aaaaaaaa is unreadable or truncated"],
  ];
  for (const [side, mutate, evidence] of cases) {
    const f = runnerPolicyFixture({ baseGroups, headGroups });
    mutate(f.trees.get(side === "head" ? HEAD : f.currentBase));
    assert.deepEqual(f.config(), { ok: false, pending: true, evidence });
  }
  const valid = runnerPolicyFixture({ baseGroups, headGroups });
  valid.trees.get(HEAD).tree[0].mode = "100755";
  assert.equal(valid.config().ok, true, "both regular blob modes can carry ordinary file registration");
});

test("trusted config: runner policy includes kinds, commands, unions and isolation", () => {
  const base = { groups: {
    "test:a": { kind: "node", files: ["tests/unit/badges.test.mjs"] },
    "test:b": { kind: "browser", files: ["tests/specs/gamepad.spec.js"] },
    "test:c": { kind: "command", cmd: "node tools/ci/pr-board.mjs" },
  } };
  const mutations = [
    [["test:a kind"], (d) => { d.groups["test:a"].kind = "browser"; }],
    [["test:c command"], (d) => { d.groups["test:c"].cmd = "node tools/ci/pr-line.mjs"; }],
    [["test:a union member test:new", "test:new kind"], (d) => { d.groups["test:a"].union = ["test:new"]; d.groups["test:new"] = { kind: "node", files: ["tests/unit/season-cal.test.mjs"] }; }],
    [["isolation of tests/unit/badges.test.mjs"], (d) => { d.isolatedFiles = ["tests/unit/badges.test.mjs"]; }],
    [["test:b kind"], (d) => { delete d.groups["test:b"]; }],
  ];
  for (const [fields, mutate] of mutations) {
    const head = structuredClone(base);
    mutate(head);
    const f = runnerPolicyFixture({ baseGroups: JSON.stringify(base), headGroups: JSON.stringify(head) });
    assert.deepEqual(f.config(), {
      ok: false,
      evidence: `needs config-ok from brycejmurrin: the diff edits tests/groups.json; runner policy changed (${fields.join(", ")})`,
    });
  }
});

// ---- #5425: the `base` row — merges wait while the deploy tip is red on code --------------------------------------

/** Run 42880431465 (2026-11-10 18:57Z, head 1421575a), as its jobs API read on 2026-11-11: every ci / … job green,
 *  `deploy` failed in the Pages publish (PLATFORM_STEP failed), the live-shell check skipped. */
const RUN_42880431465 = { ...OWN_PAGES, id: 42880431465, head_sha: "1421575aec6a36eb2390e4731d87887f713ad13f", status: "completed", conclusion: "failure", created_at: "2026-11-10T18:57:40Z" };
const JOBS_42880431465 = [
  { name: "ci / Selected specs (change-aware gate) (selected-1, tests/specs/audit.spec.js)", conclusion: "success" },
  { name: "ci / CI", conclusion: "success" }, { name: "publishable", conclusion: "success" }, { name: "Stage and stamp the site", conclusion: "success" },
  { name: "deploy", conclusion: "failure", steps: [{ name: "Publish to Pages", conclusion: "failure" }, { name: "Publish to Pages (retry)", conclusion: "failure" },
    { name: "Pages publish failed (platform)", conclusion: "failure" }, { name: "Deploy verdict", conclusion: "failure" }] },
  { name: "Live shell matches the published commit and build", conclusion: "skipped" },
];
const RED_EVIDENCE = "pages.yml run 9 on 1421575a concluded failure on code: failed job(s) `ci / Selected specs (change-aware gate) (packed-2, tests/specs/lighting-ab.spec.js)`, `ci / CI`";
const SPEC_RED = [{ name: "ci / Selected specs (change-aware gate) (packed-2, tests/specs/lighting-ab.spec.js)", conclusion: "failure" },
  { name: "ci / CI", conclusion: "failure" }, { name: "deploy", conclusion: "skipped", steps: [] }];

test("deploy tip (#5425): a spec-leg red is code; run 42880431465 (publish only) is platform; a deploy refusal without the marker is code", () => {
  assert.equal(platformStepFailed(JOBS_42880431465), true);
  const real = tipState(RUN_42880431465, JOBS_42880431465);
  assert.equal(real.state, "platform", real.evidence);
  assert.equal(real.evidence, 'pages.yml run 42880431465 on 1421575a concluded failure, not on code: only job `deploy` failed, at step "Pages publish failed (platform)" (Pages side)');
  const spec = tipState({ ...RUN_42880431465, id: 9 }, SPEC_RED);
  assert.equal(spec.state, "code-red");
  assert.deepEqual(spec.jobs, [SPEC_RED[0].name, "ci / CI"]);
  assert.equal(spec.evidence, RED_EVIDENCE);
  assert.equal(spec.sha, RUN_42880431465.head_sha, "the commit the red run tested: what a fixer's head must contain");
  const refusal = [{ name: "deploy", conclusion: "failure", steps: [{ name: TIP_PLATFORM_STEP, conclusion: "skipped" }, { name: "Confirm this commit may still be published (under the Pages lock)", conclusion: "failure" }] }];
  assert.equal(tipState(RUN_42880431465, refusal).state, "code-red", "a refusal is a fixer's job, as dispatch treats it");
  assert.equal(platformStepFailed(refusal), false);
  const both = [...SPEC_RED.slice(0, 1), JOBS_42880431465[4]];
  assert.deepEqual(codeRedJobs(both).map((j) => j.name), [SPEC_RED[0].name], "the marker excuses only `deploy`, never another red job");
  assert.equal(tipState({ ...RUN_42880431465, conclusion: "timed_out" }, [{ name: "ci / Smoke (1)", conclusion: "timed_out" }]).state, "code-red");
  for (const conclusion of ["success", "cancelled", "skipped"]) assert.equal(tipState({ ...RUN_42880431465, conclusion }).state, "green", conclusion);
  // Fail closed: a failed run is `platform` only when the marker step failed.
  assert.equal(tipState({ ...RUN_42880431465, conclusion: "startup_failure" }, []).state, "code-red", "a startup_failure with no jobs (a pages.yml syntax error) is code");
  const cancelledJobs = tipState(RUN_42880431465, [{ name: "ci / CI", conclusion: "cancelled" }, { name: "deploy", conclusion: "cancelled", steps: [] }]);
  assert.equal(cancelledJobs.state, "code-red", "a failed run whose jobs were all cancelled: " + cancelledJobs.evidence);
  assert.equal(cancelledJobs.evidence, "pages.yml run 42880431465 on 1421575a concluded failure with no job red and no Pages-side marker (2 job(s) listed): counted as code");
  assert.equal(real.runAt, "2026-11-10T18:57:40Z");
  assert.equal(tipState(null).state, "none");
});

test("readDeployTip: the newest COMPLETED pages.yml run, its latest-attempt jobs only when it failed, every page; unreadable is an error", () => {
  const seen = [];
  const req = (runs, jobPages) => (p) => { seen.push(p);
    if (p.startsWith("actions/workflows/pages.yml/runs?")) return { json: { workflow_runs: runs } };
    const m = /^actions\/runs\/(\d+)\/jobs\?filter=latest&per_page=100&page=(\d+)$/.exec(p);
    return m ? { json: { jobs: jobPages[Number(m[2]) - 1] || [] } } : { error: `unexpected ${p}` }; };
  assert.equal(readDeployTip("deploy-x", req([{ ...OWN_PAGES, id: 5, conclusion: "success" }], [])).state, "green");
  assert.deepEqual(seen, ["actions/workflows/pages.yml/runs?branch=deploy-x&status=completed&per_page=20"], "a green run reads no jobs");
  const many = Array.from({ length: 100 }, (_, i) => ({ name: `ci / leg ${i}`, conclusion: "success" }));
  const t = readDeployTip("deploy-x", req([RUN_42880431465], [many, [SPEC_RED[0]]]));
  assert.equal(t.state, "code-red", "a red on the second page of jobs is seen");
  assert.equal(readDeployTip("deploy-x", req([], [])).state, "none");
  assert.equal(readDeployTip("deploy-x", req([{ ...OWN_PAGES, id: 6, conclusion: "cancelled" }, { ...OWN_PAGES, id: 5, conclusion: "skipped" }, { ...RUN_42880431465, id: 4 }], [SPEC_RED])).state, "code-red",
    "a cancelled or skipped newest run says nothing: the read looks past it to the red one");
  const jobsAnswer = (a) => (p) => (/\/jobs\?/.exec(p) ? a : { json: { workflow_runs: [RUN_42880431465] } });
  assert.deepEqual(readDeployTip("deploy-x", () => ({ json: {} })), { error: "pages.yml runs on deploy-x: no workflow_runs array in the response" }, "a runs response without its array is an error, never `none`");
  assert.deepEqual(readDeployTip("deploy-x", jobsAnswer({ json: {} })), { error: "jobs of pages.yml run 42880431465: no jobs array in the response" }, "a jobs response without its array is an error, never `platform`");
  assert.deepEqual(readDeployTip("deploy-x", () => ({ error: "HTTP 502" })), { error: "pages.yml runs on deploy-x: HTTP 502" });
  assert.deepEqual(readDeployTip("deploy-x", jobsAnswer({ error: "HTTP 403" })), { error: "jobs of pages.yml run 42880431465: HTTP 403" });
});

test("readDeployTip reads only pages.yml runs from its own triggers on this repository's branch", () => {
  const req = (runs) => (p) => (p.startsWith("actions/workflows/pages.yml/runs?") ? { json: { workflow_runs: runs } } : { json: { jobs: SPEC_RED } });
  const green = { ...OWN_PAGES, id: 5, conclusion: "success" };
  for (const event of ["push", "schedule", "workflow_dispatch"]) assert.equal(readDeployTip("deploy-x", req([{ ...green, event }])).state, "green", event);
  const otherRepo = { ...green, id: 7, head_repository: { full_name: "someone/f1-game" } };
  const otherEvent = { ...green, id: 8, event: "pull_request" };
  const noRepo = { ...green, id: 9, head_repository: null };
  for (const r of [otherRepo, otherEvent, noRepo]) assert.equal(readDeployTip("deploy-x", req([r])).state, "none", JSON.stringify(r));
  const t = readDeployTip("deploy-x", req([otherRepo, otherEvent, { ...RUN_42880431465, id: 4 }]));
  assert.deepEqual([t.state, t.runId], ["code-red", 4], "the read looks past them to this repository's own run");
  assert.equal(readDeployTip("deploy-x", req([green]), "o/r").state, "none", "another repo argument reads only that repository's runs");
});

const HELD = RED_EVIDENCE + ": merges wait until the tip is green";
const HOW = "; the fixer's PR lands with `deploy:red` once its head contains 1421575a (sync-pr --onto-red-tip) and its CI is green, or once brycejmurrin adds `deploy:red` to it himself";
const notHis = (label) => `; \`${label}\` is set but not added by brycejmurrin in person after this red run started (2026-11-10T18:57:40Z), with no proof that this head contains the red commit 1421575a, so it does not count`;

test("baseVerdict (#5425): a code-red tip WAITS; Bryce's own `deploy:red` or `priority` lets a PR land over it, an agent's label alone does not", () => {
  assert.deepEqual([...BASE_ESCAPE_LABELS], ["deploy:red", "priority"]);
  const red = tipState({ ...RUN_42880431465, id: 9 }, SPEC_RED);
  const held = baseVerdict(red, [], []);
  assert.equal(held.ok, false); assert.equal(held.pending, true, "pending, so the next Pages train re-gates (land.yml skips a `gate` failure)");
  assert.equal(held.evidence, HELD + HOW);
  assert.equal(baseVerdict(tipState(RUN_42880431465, JOBS_42880431465), [], []).ok, true, "run 42880431465: a publish-only failure does not hold");
  for (const label of BASE_ESCAPE_LABELS) {
    const own = baseVerdict(red, [{ name: label }], [ev(label, "2026-11-11T08:00:00Z")]);
    assert.equal(own.ok, true, label);
    assert.equal(own.evidence, `${RED_EVIDENCE}; \`${label}\` added by brycejmurrin in person at 2026-11-11T08:00:00Z: this PR may land over the red tip (the fixer)`);
    const agent = baseVerdict(red, [{ name: label }], [ev(label, "2026-11-11T08:00:00Z", { app: APP })]);
    assert.equal(agent.ok, false, `${label} added through the Claude app, with no proof, does not lift the hold`); assert.equal(agent.pending, true);
    assert.equal(agent.evidence, HELD + notHis(label) + HOW);
    assert.equal(baseVerdict(red, [{ name: label }], [ev(label, "2026-11-11T08:00:00Z"), ev(label, "2026-11-11T08:05:00Z", { app: APP })]).ok, false, `${label}: an agent's re-add after his click is the newest event`);
    assert.equal(baseVerdict(red, [{ name: label }], [ev(label, "2026-11-11T08:00:00Z", { actor: "someone-else" })]).ok, false, `${label} by another login`);
    assert.equal(baseVerdict(red, [{ name: label }], null).ok, false, `${label} with no events read: provenance unknown is no grant`);
    assert.equal(baseVerdict(red, [], [ev(label, "2026-11-11T08:00:00Z")]).ok, false, `${label} removed since`);
  }
  for (const state of ["green", "platform", "none"]) assert.equal(baseVerdict({ state, evidence: "x" }, [], []).ok, true, state);
  // Bound to THIS red: a click before the red run started (an earlier red, or `priority` set for scheduling) does not count.
  for (const label of BASE_ESCAPE_LABELS) {
    const old = baseVerdict(red, [{ name: label }], [ev(label, "2026-11-10T18:00:00Z")]);
    assert.equal(old.ok, false, `${label} clicked at 18:00Z, before the red run started at 18:57:40Z`);
    assert.equal(old.evidence, HELD + notHis(label) + HOW);
    assert.equal(baseVerdict(red, [{ name: label }], [ev(label, "2026-11-10T18:58:00Z")]).ok, true, `${label} clicked after the run started`);
    assert.equal(baseVerdict({ ...red, runAt: null }, [{ name: label }], [ev(label, "2026-11-11T08:00:00Z")]).ok, false, `${label}: a red run with no start time binds nothing`);
  }
});

// The opposite failure: a row that holds merges must never hold the PR that FIXES the tip. 2026-11-12: the tip went
// red at 19:10Z (#5456) and the fix (#5538) landed at 20:54Z with nobody at the phone; an owner-only escape would
// have held it until Bryce woke.
test("baseVerdict (#5425): the fixer lands with no click from Bryce: `deploy:red` plus a head that contains the red commit", () => {
  assert.equal(FIXER_LABEL, "deploy:red");
  const red = tipState({ ...RUN_42880431465, id: 9 }, SPEC_RED);
  const agentLabel = [ev("deploy:red", "2026-11-11T08:00:00Z", { app: APP })];
  const proven = baseVerdict(red, [{ name: "deploy:red" }], agentLabel, undefined, { contains: true });
  assert.equal(proven.ok, true, "an agent's label counts WITH the proof");
  assert.equal(proven.evidence, RED_EVIDENCE + "; `deploy:red` is set and this head contains the red commit 1421575a: its CI ran on top of the red tip, so the ci row is the proof (the fixer)");
  assert.equal(baseVerdict(red, [{ name: "deploy:red" }], null, undefined, { contains: true }).ok, true, "the proof needs no label provenance");
  assert.equal(baseVerdict(red, [{ name: "deploy:red" }], agentLabel, undefined, { contains: false }).ok, false, "labelled, but cut before the red commit: its CI never saw the red");
  assert.equal(baseVerdict(red, [{ name: "deploy:red" }], agentLabel, undefined, null).ok, false, "no proof read is no proof");
  assert.equal(baseVerdict(red, [{ name: "deploy:red" }], agentLabel, undefined, { contains: "yes" }).ok, false, "only a boolean true is a proof");
  assert.equal(baseVerdict(red, [], [], undefined, { contains: true }).ok, false, "a head on the red tip WITHOUT the label is not the fixer: one fixer, by claim");
  assert.equal(baseVerdict(red, [{ name: "priority" }], [ev("priority", "2026-11-11T08:00:00Z", { app: APP })], undefined, { contains: true }).ok, false, "`priority` is Bryce's word only; it is no fixer claim");
});

test("fixerProof: one compare read; ahead or identical contains the red commit, behind or diverged does not, unreadable is an error", () => {
  const seen = [];
  const cmp = (answer) => (p) => { seen.push(p); return answer; };
  const args = { redSha: RUN_42880431465.head_sha, head: HEAD };
  for (const [status, contains] of [["ahead", true], ["identical", true], ["behind", false], ["diverged", false]]) {
    assert.deepEqual(fixerProof({ ...args, request: cmp({ json: { status } }) }), { contains, redSha: args.redSha }, status);
  }
  assert.deepEqual([...new Set(seen)], [`compare/${args.redSha}...${HEAD}`]);
  assert.deepEqual(fixerProof({ ...args, request: cmp({ error: "HTTP 502" }) }), { error: `compare 1421575a...${HEAD.slice(0, 8)}: HTTP 502` });
  assert.deepEqual(fixerProof({ ...args, request: cmp({ json: {} }) }), { error: `compare 1421575a...${HEAD.slice(0, 8)}: no status in the response` }, "a response without a status is an error, never a proof");
  assert.deepEqual(fixerProof({ redSha: null, head: HEAD, request: () => assert.fail("no read without a red commit") }), { contains: false, redSha: null });
});

// An infrastructure-only red (a mirror outage in setup, 2026-11-11) cannot be told from a broken lockfile through the
// jobs API, so it holds like code; what matters is that it never holds FOREVER and never needs a code change.
const INFRA_RED = [{ name: "ci / Structural guards", conclusion: "failure", steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run ./.github/actions/setup-apex", conclusion: "failure" }, { name: "Guards", conclusion: "skipped" }] },
  { name: "ci / CI", conclusion: "failure" }, { name: "deploy", conclusion: "skipped", steps: [] }];
test("base row: a tip red on infrastructure only WAITS (never a FAIL) and clears on a train re-run or through the fixer route", () => {
  const f = fakes();
  f.pages.runs[0] = { ...RUN_42880431465, id: 9 }; f.pages.jobs = INFRA_RED;
  const v = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), ["base"]);
  assert.deepEqual([v.waiting, v.rows.base.pending], [true, true], "pending: the next train's workflow_run re-gates it; a FAIL would stick");
  // (a) the train is re-run (or the pages.yml cron re-gates the unpublished tip): the same run id, latest attempt green.
  f.pages.runs[0] = { ...RUN_42880431465, id: 9, conclusion: "success", run_attempt: 2 }; f.pages.jobs = [];
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true, "a green latest attempt lifts the hold with no push and no click");
  // (b) no re-run: a PR whose head contains the red commit and whose CI is green there lands as the fixer.
  f.pages.runs[0] = { ...RUN_42880431465, id: 9 }; f.pages.jobs = INFRA_RED;
  f.pull.labels = [{ name: "deploy:red" }]; f.events.push(ev("deploy:red", "2026-11-11T08:00:00Z", { app: APP })); f.compare.status = "ahead";
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true);
});

test("evaluate: the base row reads the PR's base branch; a code-red tip waits (exit 3) with every other row ok, and the fixer lands on Bryce's own `deploy:red`", () => {
  const f = fakes();
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.base.ok, true);
  f.pages.runs[0] = { ...RUN_42880431465, id: 9 }; f.pages.jobs = SPEC_RED;
  const v = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), ["base"]);
  assert.equal(v.waiting, true, "waiting, not refused");
  assert.equal(main(["--pr", "7", "--sha", HEAD], { ...f.deps, log: () => {} }), 3, "exit 3: land.yml writes `gate` pending");
  const logs = [];
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--trusted"], { ...f.deps, log: (l) => logs.push(l) }), 3, "the trusted leg holds too");
  assert.deepEqual(logs.filter((l) => /^= gate base:/.exec(l)), ["= gate base: WAIT " + HELD + HOW]);
  f.checks[1].conclusion = "failure";
  assert.equal(evaluate({ pr: 7, ...f.deps }).waiting, false, "a failed row besides base is a refusal");
  f.checks[1].conclusion = "success";
  f.pull.labels = [{ name: "priority" }]; f.events.push(ev("priority", "2026-11-11T08:00:00Z", { app: APP }));
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.base.ok, false, "the orchestrator's `priority` (Claude app) does not lift the hold");
  f.pull.labels = [{ name: "deploy:red" }]; f.events.push(ev("deploy:red", "2026-11-11T08:10:00Z"));
  const fixer = evaluate({ pr: 7, ...f.deps });
  assert.equal(fixer.ok, true, "the fixer's PR lands on Bryce's own `deploy:red`: " + fixer.rows.base.evidence);
  assert.deepEqual(f.compared, [`compare/${RUN_42880431465.head_sha}...${HEAD}`], "the proof is read once, and only for a `deploy:red` PR on a code red");
  // The fixer with nobody at the phone (2026-11-12, #5538): the worker's own `deploy:red` on a head that contains the red commit.
  f.events.length = 0; f.events.push(ev("deploy:red", "2026-11-11T08:10:00Z", { app: APP }));
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.base.ok, false, "the worker's label on a head cut before the red: held");
  f.compare.status = "ahead";
  const proven = evaluate({ pr: 7, ...f.deps });
  assert.equal(proven.ok, true, "the fix lands without Bryce: " + proven.rows.base.evidence);
  f.checks[1].conclusion = "failure";
  const redFixer = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual([redFixer.ok, redFixer.rows.ci.ok, redFixer.rows.base.ok], [false, false, true], "the proof is the ci row: a fixer whose CI is red on top of the red tip does not land");
  f.checks[1].conclusion = "success";
  f.compare.error = "HTTP 502";
  assert.deepEqual(evaluate({ pr: 7, ...f.deps }), { error: `compare 1421575a...${HEAD.slice(0, 8)}: HTTP 502` }, "an unreadable proof is an error (will retry), never a pass or a refusal");
  f.compare.error = null; f.compare.status = "diverged";
  f.pages.runs[0] = RUN_42880431465; f.pages.jobs = JOBS_42880431465; f.pull.labels = []; f.events.length = 0;
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true, "run 42880431465 (platform) holds nothing");
  const noPages = (p) => (/^actions\/workflows\/pages\.yml/.exec(p) ? { error: "HTTP 502" } : f.deps.request(p));
  assert.deepEqual(evaluate({ pr: 7, ...f.deps, request: noPages }), { error: "pages.yml runs on deploy-x: HTTP 502" }, "unreadable tip: an error (will retry), never a pass");
});

// ---- the tip Pages has not reached (2026-11-19: #5714 + #5634 red the tip; 8 PRs merged onto it) ------------------

test("base row: a PENDING pages.yml run on a red tip holds merges — the tip's own unit gate decides, the fixer still lands", () => {
  const f = fakes();
  const OLD = "0".repeat(40), BEHIND = "the newest completed pages.yml run is on 00000000 (green), not the tip tttttttt";
  // The tip's run is queued in a backlog (status=completed lists only older runs): the newest completed run is green on OLD.
  f.pages.runs[0] = { ...OWN_PAGES, id: 700, head_sha: OLD, status: "completed", conclusion: "success", created_at: "2026-11-18T23:00:00Z" };
  f.tipGate.state = "code-red"; f.tipGate.sha = TIP; f.tipGate.jobs = ["the eager shell stays inside its script budget (count and raw bytes)"];
  f.tipGate.evidence = "the tip tttttttt's own unit gate fails: \"the eager shell stays inside its script budget (count and raw bytes)\"";
  const v = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), ["base"], "the old green run no longer speaks for the tip");
  assert.deepEqual([v.waiting, v.rows.base.pending], [true, true], "WAIT, not FAIL: the next event re-gates");
  const held = (r) => r.rows.base.evidence.split(": merges wait")[0];
  assert.equal(held(v), `${BEHIND}; ${f.tipGate.evidence}`);
  assert.deepEqual(f.tipCalls.map((a) => [a.sha, a.base, a.root]), [[TIP, "deploy-x", "/nowhere"]], "the gate runs on the base branch's own head");
  const logs = [];
  assert.equal(main(["--pr", "7", "--sha", HEAD, "--trusted"], { ...f.deps, log: (l) => logs.push(l) }), 3, "land.yml's trusted-rows leg holds too (it owns the base row)");
  assert.equal(logs.at(-1), `= merge-gate waiting — open=ok hold=ok plan=ok ci=ok base=WAIT config=ok raise=ok memory=ok pr=#7 sha=${HEAD} tip=${TIP}`, "trusted reports the tip the gate judged");
  // The fixer: `deploy:red` and a head that contains the TIP sha (not the old Pages run's), CI green on top of it.
  f.pull.labels = [{ name: "deploy:red" }]; f.events.push(ev("deploy:red", "2026-11-19T00:40:00Z", { app: APP }));
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.base.ok, false, "an agent's label on a head cut before the red tip: held");
  f.compare.status = "ahead";
  const fixer = evaluate({ pr: 7, ...f.deps });
  assert.equal(fixer.ok, true, fixer.rows.base.evidence);
  assert.equal(f.compared.at(-1), `compare/${TIP}...${HEAD}`, "the proof compares against the tip sha the gate judged");
  // Bryce's own click after the tip commit also lifts it (runAt = the tip commit's date).
  f.compare.status = "diverged"; f.events.length = 0; f.events.push(ev("deploy:red", "2026-11-19T00:40:00Z"));
  const at = (p) => (p === "branches/deploy-x" ? { json: { commit: { sha: TIP, commit: { committer: { date: "2026-11-19T00:07:00Z" } } } } } : f.deps.request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: at }).rows.base.ok, true, "his click at 00:40 is newer than the 00:07 tip");
  const later = (p) => (p === "branches/deploy-x" ? { json: { commit: { sha: TIP, commit: { committer: { date: "2026-11-19T01:00:00Z" } } } } } : f.deps.request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: later }).rows.base.ok, false, "a click older than the red tip does not wave it through");
  f.pull.labels = []; f.events.length = 0;
  // A green tip gate: the normal flow does not wait for Pages.
  f.tipGate.state = "green"; f.tipGate.evidence = "the tip tttttttt's own unit gate passed (2 file(s), 3.6 s)";
  const green = evaluate({ pr: 7, ...f.deps });
  assert.equal(green.ok, true, green.rows.base.evidence);
  assert.equal(green.rows.base.evidence, `${BEHIND}; the tip tttttttt's own unit gate passed (2 file(s), 3.6 s)`);
  // A gate that cannot run fails closed as a WAIT (unverified), never a pass.
  const calls = f.tipCalls.length;
  const broken = evaluate({ pr: 7, ...f.deps, tipCheck: () => ({ error: "tip gate: worktree add tttttttt failed: disk full" }) });
  assert.deepEqual([broken.ok, broken.waiting, broken.rows.base.pending], [false, true, true]);
  assert.equal(held(broken), `${BEHIND}; tip gate: worktree add tttttttt failed: disk full: held until it runs or Pages reaches the tip`);
  // Pages has judged the tip itself: the gate is not asked; a Pages red on an older commit holds without it.
  f.pages.runs[0] = { ...OWN_PAGES, id: 800, head_sha: TIP, status: "completed", conclusion: "success" };
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true);
  f.pages.runs[0] = { ...RUN_42880431465, id: 9 }; f.pages.jobs = SPEC_RED;
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.base.ok, false, "a Pages code red on an older commit still holds");
  assert.equal(f.tipCalls.length, calls, "neither case runs the tip gate");
  // No completed pages.yml run at all: the tip gate decides.
  f.pages.runs.length = 0; f.tipGate.state = "code-red";
  const none = evaluate({ pr: 7, ...f.deps });
  assert.equal(none.rows.base.ok, false);
  assert.equal(held(none), `no completed pages.yml run on the base branch yet (tip tttttttt); ${f.tipGate.evidence}`);
});

// ---- #5407 option (b), Bryce 2026-11-11 ~09:02Z "Quick re-test at merge (Recommended)" ---------------------------

/** A fixture unit-test path no tree carries, built so the source-path lint does not read it as a reference. */
const U = (name) => ["tests", "unit", `${name}.test.mjs`].join("/");

test("#9838 crossing routes track tests when either side renames a watched path", () => {
  const W = scratch("merge-gate-rename-");
  try {
    const g = initRepo(W, { branch: "deploy-x" });
    g("config", "diff.renames", "true");
    const spline = "js/track/core/spline.js", space = "js/track/core/space.js";
    const splineDoc = path.join("archive", "spline.js"), spaceDoc = path.join("archive", "space.js");
    const trackUnit = "tests/unit/track-foundation.test.mjs";
    for (const rel of [spline, space, trackUnit]) {
      fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true });
      fs.writeFileSync(path.join(W, rel), `// ${rel}\n`);
    }
    g("add", "."); g("commit", "-qm", "base");
    const ciBase = g("rev-parse", "HEAD");
    const rename = (branch, src, dest) => {
      g("switch", "-qc", branch, ciBase);
      fs.mkdirSync(path.dirname(path.join(W, dest)), { recursive: true });
      g("mv", src, dest); g("commit", "-qm", "rename tracked source");
      return g("rev-parse", "HEAD");
    };
    const tip = rename("tip-rename", spline, splineDoc);
    const head = rename("pr-rename", space, spaceDoc);
    const ciAt = "2026-12-10T00:00:00Z";
    const paths = newerTipPaths({ cwd: W, tip, head, ciAt, ciBase });
    assert.deepEqual(paths.newer, [splineDoc, spline]);
    assert.deepEqual(paths.pr, [spaceDoc, space]);
    const select = (paths) => ({ files: paths.some((p) => p.startsWith("js/track/")) ? [trackUnit] : [] });
    const runs = [];
    const row = retestOnMerge({
      cwd: W, tip, head, ciAt, ciBase, select, estimate: () => 0,
      run: (_command, argv) => { runs.push(argv.at(-1)); return { status: 0, stdout: "" }; },
    });
    assert.equal(row.ok, true, row.evidence);
    assert.deepEqual(runs, [trackUnit]);
  } finally { fs.rmSync(W, { recursive: true, force: true }); }
});

test("#5407 retest: a tip merge newer than the CI run's base re-runs the unit tests it touched on the merge result; red, timeout or unreadable refuses", () => {
  const T = scratch("merge-gate-retest-");
  const at = (iso) => ({ ...cleanEnv(), GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso });
  const git = (cwd, env, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8", env }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true }); fs.writeFileSync(path.join(W, rel), text); };
  const W = path.join(T, "w");
  try {
    fs.mkdirSync(W);
    git(W, at("2026-11-11T00:00:00Z"), "init", "-q", "-b", "deploy-x");
    write("tools/check/offline-precache-check.cjs", "// v1\n"); write("tests/unit/tools-runnable.test.mjs", "// v1\n"); write(U("old"), "// v1\n");
    git(W, at("2026-11-11T00:00:00Z"), "add", "-A"); git(W, at("2026-11-11T00:00:00Z"), "commit", "-q", "-m", "base");
    // The PR (#5300's shape): adds usage lines to the tool, CI runs at 01:00.
    git(W, at("2026-11-11T00:30:00Z"), "checkout", "-q", "-b", "pr");
    write("tools/check/offline-precache-check.cjs", "// v1 + two usage lines\n");
    git(W, at("2026-11-11T00:30:00Z"), "commit", "-q", "-am", "the PR");
    const head = git(W, undefined, "rev-parse", "HEAD");
    git(W, undefined, "checkout", "-q", "deploy-x");
    // A tip commit well before the CI run (outside the margin) was in its merge ref: nothing to re-test.
    write(U("old"), "// v2\n"); git(W, at("2026-11-11T00:20:00Z"), "commit", "-q", "-am", "old merge");
    const ciAt = "2026-11-11T01:00:00Z";
    const calls = [];
    const run = (cmd, argv, opts) => { calls.push({ cmd, argv, cwd: opts.cwd, env: opts.env }); return { status: 0, stdout: "", stderr: "" }; };
    // The gate's selection, stubbed: a tests/unit path selects itself; the tool selects the test that pins its --help.
    const select = (paths) => ({ files: [...new Set(paths.flatMap((f) => (f === "tools/check/offline-precache-check.cjs" ? ["tests/unit/tools-runnable.test.mjs"] : f.startsWith("tests/unit/") ? [f] : [])))].sort(), reason: "matched" });
    const estimate = () => null;
    let tip = git(W, undefined, "rev-parse", "HEAD");
    const quiet = retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate });
    assert.equal(quiet.ok, true, quiet.evidence);
    assert.equal(quiet.evidence, "no tip merge since the CI run's base (created 2026-11-11T01:00:00Z, margin 15 min; no recorded base): CI tested this combination");
    assert.equal(calls.length, 0, "nothing runs when CI tested this combination");
    // #5392's shape lands AFTER the CI run: it pins the tool's --help as exact text (the test file changes).
    write("tests/unit/tools-runnable.test.mjs", "// v2: exact two-line --help\n"); git(W, at("2026-11-11T01:44:54Z"), "commit", "-q", "-am", "#5392");
    tip = git(W, undefined, "rev-parse", "HEAD");
    const t = newerTipPaths({ cwd: W, tip, head, ciAt });
    assert.deepEqual([t.commits.length, t.newer, t.pr], [1, ["tests/unit/tools-runnable.test.mjs"], ["tools/check/offline-precache-check.cjs"]]);
    const green = retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate });
    assert.equal(green.ok, true, green.evidence);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, ["tools/ci/tooling-fast.mjs", "--jobs=3", "--quiet", "--file-timeout=300", "tests/unit/tools-runnable.test.mjs"], "the merge result's tooling-fast runs the touched test");
    assert.equal(calls[0].cwd, W);
    assert.equal(calls[0].env.GITHUB_TOKEN, undefined, "the PR's code runs with the stripped environment");
    assert.equal(green.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); 1 unit file(s) re-tested on the merge result (the unit files both sides select (tooling-fast's --changed selection: newer tip 1, the PR 1) and the touched tests/unit files): tests/unit/tools-runnable.test.mjs passed`);
    // The crossing itself: the re-test is red on the merge → refused (deploy red #5396 would not have happened).
    const red = retestOnMerge({ cwd: W, tip, head, ciAt, select, estimate, run: () => ({ status: 1, stdout: "[tooling-fast] FAIL  1/1 tests/unit/tools-runnable.test.mjs exit=1\n", stderr: "" }) });
    assert.equal(red.ok, false);
    assert.equal(red.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test of 1 unit file(s) on the merge onto ${tip.slice(0, 8)} failed: [tooling-fast] FAIL  1/1 tests/unit/tools-runnable.test.mjs exit=1 — the PR and the newer tip cross; sync-pr.mjs, fix, and push (a fresh CI run)`);
    const slow = retestOnMerge({ cwd: W, tip, head, ciAt, select, estimate, run: () => ({ status: null, error: Object.assign(new Error("spawnSync node ETIMEDOUT"), { code: "ETIMEDOUT" }) }) });
    assert.equal(slow.ok, false);
    assert.equal(slow.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test of 1 unit file(s) on the merge onto ${tip.slice(0, 8)} failed: timed out after 420 s — the PR and the newer tip cross; sync-pr.mjs, fix, and push (a fresh CI run)`);
    assert.equal(red.excerpt, "FAIL  1/1 tests/unit/tools-runnable.test.mjs exit=1\n", "a FAIL with no detail keeps its line");
    // #13193: the real runner writes the log to the fd, not a pipe; the excerpt is read from it before the worktree's
    // cleanup, so it survives the log's removal, and names the subtest and its assertion while the evidence stays one line.
    const tapRun = (_cmd, _argv, opts) => {
      fs.writeSync(opts.stdio[1], [
        "[tooling-fast] FAIL  1/1 tests/unit/tools-runnable.test.mjs duration=4.3s exit=1 loadavg=5.16",
        "[tooling-fast]   | failed 1 subtest(s):",
        "[tooling-fast]   | not ok 3 - names the culprit",
        "[tooling-fast]   |   error: 'Expected values to be strictly equal:\\n\\n107 !== 108\\n'",
        "[tooling-fast] failing files: tests/unit/tools-runnable.test.mjs",
        "[tooling-fast] = run failed (0 passed, 1 failed)", ""].join("\n"));
      return { status: 1, stdout: null, stderr: null };
    };
    const kept = retestOnMerge({ cwd: W, tip, head, ciAt, select, estimate, run: tapRun });
    fs.rmSync(path.join(W, "artifacts"), { recursive: true, force: true });
    assert.equal(kept.ok, false);
    // The subtest and its assertion, not the verdict lines; the evidence stays one line, the untrusted detail out of it.
    assert.equal(kept.excerpt, [
      "FAIL  1/1 tests/unit/tools-runnable.test.mjs duration=4.3s exit=1 loadavg=5.16",
      "  | failed 1 subtest(s):",
      "  | not ok 3 - names the culprit",
      "  |   error: 'Expected values to be strictly equal:\\n\\n107 !== 108\\n'", ""].join("\n"));
    assert.equal(kept.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test of 1 unit file(s) on the merge onto ${tip.slice(0, 8)} failed: [tooling-fast] FAIL  1/1 tests/unit/tools-runnable.test.mjs duration=4.3s exit=1 loadavg=5.16 — the PR and the newer tip cross; sync-pr.mjs, fix, and push (a fresh CI run)`);
    const partial = retestOnMerge({ cwd: W, tip, head, ciAt, select, estimate, run: (c, a, o) => { tapRun(c, a, o); return { status: null, stdout: null, error: Object.assign(new Error("spawnSync node ETIMEDOUT"), { code: "ETIMEDOUT" }) }; } });
    assert.equal(partial.excerpt, kept.excerpt, "a timeout keeps the partial log's failures");
    // Un-runnable never passes: no CI time, a selection that cannot run, a git error.
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt: "", run, select, estimate }).ok, false);
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt: "", run, select, estimate }).evidence, 're-test not runnable: the CI run\'s creation time is unreadable ("")');
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt, run, estimate, select: () => ({ error: "tooling-fast selection failed: boom" }) }).evidence, "re-test not runnable: tooling-fast selection failed: boom");
    assert.equal(retestOnMerge({ cwd: W, tip: "f".repeat(40), head, ciAt, run, select, estimate }).ok, false, "an unknown tip refuses");
    // Measured too broad for the cap: refused up front, nothing runs (the cure is a sync and a fresh CI run).
    calls.length = 0;
    const asked = [];
    const broad = retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate: (files) => { asked.push(files); return 400_000; } });
    assert.equal(broad.ok, false);
    assert.deepEqual(asked, [["tests/unit/tools-runnable.test.mjs"]], "the estimate is of the files the re-test would run");
    assert.equal(broad.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test would run 1 unit file(s) (the unit files both sides select (tooling-fast's --changed selection: newer tip 1, the PR 1) and the touched tests/unit files), measured ~400 s at --jobs=3, over the 420 s cap — too broad to re-test at merge: sync-pr.mjs and push, so a fresh CI run tests this combination`);
    assert.equal(broad.broad, true, "#6667: a breadth refusal is marked, so merge-train closes a train on it stale, not red");
    assert.equal(red.broad, undefined, "a re-test that ran and failed is a real crossing");
    assert.equal(calls.length, 0);
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate: () => 30_000 }).ok, true, "a measured-small re-test runs");
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate: () => 336_000 }).ok, true, "the line is 0.8 of the cap, exclusive");
    // #5597 — only a test BOTH sides select can cross. The tool (the PR's path) and the pinned test (the tip's path)
    // each reach one test of their own and share one; all four exist on the merge result.
    for (const n of ["shared", "pr-only", "tip-only"]) write(U(n), "// fixture\n");
    const reach = { "tools/check/offline-precache-check.cjs": [U("shared"), U("pr-only")], "tests/unit/tools-runnable.test.mjs": [U("shared"), U("tip-only"), "tests/unit/tools-runnable.test.mjs"] };
    const seen = [];
    const both = (paths) => { seen.push(paths); return { files: [...new Set(paths.flatMap((f) => reach[f] || []))].sort(), reason: "matched" }; };
    calls.length = 0; asked.length = 0;
    const crossing = retestOnMerge({ cwd: W, tip, head, ciAt, run, select: both, estimate: (files) => { asked.push(files); return 226_000; } });
    assert.deepEqual(seen, [["tests/unit/tools-runnable.test.mjs", "tools/check/offline-precache-check.cjs"], ["tests/unit/tools-runnable.test.mjs"], ["tools/check/offline-precache-check.cjs"]], "the union (does it widen?), then each side alone");
    assert.deepEqual(calls.map((c) => c.argv.slice(4)), [[U("shared")]], "the test both sides reach runs; a one-sided test does not, nor a test only the tip touched that the PR side does not reach (#8389)");
    assert.deepEqual(asked, [[U("shared")]]);
    assert.deepEqual([crossing.ok, crossing.evidence], [true, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); 1 unit file(s) re-tested on the merge result (the unit files both sides select (tooling-fast's --changed selection: newer tip 3, the PR 2) and the touched tests/unit files): ${U("shared")} passed`]);
    // The #5568 shape (gate run 43975288518): the union measured over the cap, what both sides select fits. The
    // estimate decides on the planned files, so the row re-tests instead of refusing.
    const cap = (files) => (files.length > 1 ? 712_000 : 226_000);
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt, run, select: both, estimate: cap }).ok, true);
    assert.equal(cap(both(seen[0]).files), 712_000, "the union of this fixture is what the row refused before #5597");
    // A side that still selects too much is still refused: the cap is not raised.
    const wideBoth = (paths) => ({ files: [U("shared"), U("pr-only"), U("tip-only")], reason: "matched" });
    const still = retestOnMerge({ cwd: W, tip, head, ciAt, run, select: wideBoth, estimate: cap });
    assert.deepEqual([still.ok, still.evidence], [false, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test would run 3 unit file(s) (the unit files both sides select (tooling-fast's --changed selection: newer tip 3, the PR 3) and the touched tests/unit files), measured ~712 s at --jobs=3, over the 420 s cap — too broad to re-test at merge: sync-pr.mjs and push, so a fresh CI run tests this combination`]);
    // An infra path widens the union: the touched tests/unit files the PR side reaches run (here every side widens,
    // so it reaches the tip's touched test). Both sides are read (#8389), and the files are estimated like any plan:
    // a slow touched suite is refused for breadth with a reason, not SIGKILLed at the per-file cap.
    seen.length = 0; calls.length = 0; asked.length = 0;
    const infra = (paths) => { seen.push(paths); return { files: ["x"], reason: "tracked", widened: "package.json forces full suite" }; };
    const widenedBroad = retestOnMerge({ cwd: W, tip, head, ciAt, run, select: infra, estimate: (files) => { asked.push(files); return 999_000; } });
    assert.deepEqual([seen.length, asked, calls.length, widenedBroad.ok, widenedBroad.broad], [3, [["tests/unit/tools-runnable.test.mjs"]], 0, false, true]);
    assert.equal(widenedBroad.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test would run 1 unit file(s) (the touched tests/unit files (the selection widened: package.json forces full suite)), measured ~999 s at --jobs=3, over the 420 s cap — too broad to re-test at merge: sync-pr.mjs and push, so a fresh CI run tests this combination`);
    seen.length = 0; asked.length = 0;
    const widenedRow = retestOnMerge({ cwd: W, tip, head, ciAt, run, select: infra, estimate: (files) => { asked.push(files); return 30_000; } });
    assert.deepEqual([seen.length, asked.length, calls.map((c) => c.argv.slice(4))], [3, 1, [["tests/unit/tools-runnable.test.mjs"]]]);
    assert.deepEqual([widenedRow.ok, widenedRow.evidence], [true, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); 1 unit file(s) re-tested on the merge result (the touched tests/unit files (the selection widened: package.json forces full suite)): tests/unit/tools-runnable.test.mjs passed`]);
    // A side whose selection cannot be read refuses.
    assert.equal(retestOnMerge({ cwd: W, tip, head, ciAt, run, estimate, select: (paths) => (paths.length === 1 ? { error: "tooling-fast selection failed: side" } : both(paths)) }).evidence, "re-test not runnable: tooling-fast selection failed: side");
    // A merge just BEFORE the CI run's creation (inside the margin) may be missing from its merge ref: re-tested too.
    assert.equal(RETEST_MARGIN_MIN, 15);
    assert.equal(newerTipPaths({ cwd: W, tip, head, ciAt: "2026-11-11T01:50:00Z" }).commits.length, 1, "01:44:54 is inside 01:50 - 15 min");
    assert.equal(newerTipPaths({ cwd: W, tip, head, ciAt: "2026-11-11T02:00:00Z" }).commits.length, 0);
    // A date is not a commit: when the run recorded the base its merge ref sat on, every tip commit after that base
    // is re-tested even if the time window misses it (here the 00:20 "old merge" is outside 02:00 − 15 min).
    const baseSha = git(W, undefined, "rev-parse", "HEAD~2");
    const wide = newerTipPaths({ cwd: W, tip, head, ciAt: "2026-11-11T02:00:00Z", ciBase: baseSha });
    assert.deepEqual([wide.commits.length, wide.base, wide.newer], [2, baseSha, [U("old"), "tests/unit/tools-runnable.test.mjs"]]);
    // Union only: a recorded base never narrows the time window; an unknown base is ignored.
    assert.equal(newerTipPaths({ cwd: W, tip, head, ciAt, ciBase: tip }).commits.length, 1, "the window still holds #5392");
    assert.deepEqual([newerTipPaths({ cwd: W, tip, head, ciAt: "2026-11-11T02:00:00Z", ciBase: "e".repeat(40) }).commits.length], [0]);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("SPECULATIVE CI retest: the tip merges since the run are all in the head AND the run's recorded tree is this merge's → nothing re-runs; any doubt re-tests as before", () => {
  const T = scratch("merge-gate-same-tree-");
  const W = path.join(T, "w");
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: W, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true }); fs.writeFileSync(path.join(W, rel), text); };
  try {
    fs.mkdirSync(W);
    git("init", "-q", "-b", "deploy-x");
    write(U("a"), "// a\n"); git("add", "-A"); git("commit", "-q", "-m", "base");
    const B = git("rev-parse", "HEAD");
    // train N (one car) on B, and the speculative N+1 stacked on N's head
    git("checkout", "-q", "-b", "n"); write(U("n"), "// n\n"); git("add", "-A"); git("commit", "-q", "-m", "train N");
    const N = git("rev-parse", "HEAD");
    git("checkout", "-q", "-b", "next"); write(U("next"), "// n+1\n"); git("add", "-A"); git("commit", "-q", "-m", "train N+1");
    const H = git("rev-parse", "HEAD");
    // N+1's CI ran on the merge ref onto B: its tree is H's own (B is in H)
    const ciTree = git("merge-tree", "--write-tree", B, H).split("\n")[0];
    // GitHub merges N: a merge commit onto the deploy branch
    const M = git("commit-tree", `${N}^{tree}`, "-p", B, "-p", N, "-m", "Merge pull request #100");
    git("update-ref", "refs/heads/deploy-x", M);
    const calls = [];
    const run = (cmd, argv) => { calls.push(argv); return { status: 0, stdout: "", stderr: "" }; };
    const select = (paths) => ({ files: paths.filter((f) => f.startsWith("tests/unit/")), reason: "matched" });
    const args = { cwd: W, tip: M, head: H, ciAt: "2000-01-01T00:00:00Z", ciBase: B, run, select, estimate: () => null };
    const same = retestOnMerge({ ...args, ciTree });
    assert.deepEqual([same.ok, same.evidence], [true, `1 tip merge(s) since the CI run's recorded base ${B.slice(0, 8)} (${M.slice(0, 8)}) are already in the head, and the run's merge tree ${ciTree.slice(0, 8)} is this merge's own: CI tested exactly this combination`]);
    assert.equal(calls.length, 0, "nothing re-runs on the bytes CI already tested");
    // any doubt: no tree record, another tree, no recorded base, or a credited head → the re-test runs as before
    for (const a of [{ ciTree: "" }, { ciTree: "f".repeat(40) }, { ciTree, ciBase: "" }, { ciTree, credited: H }]) {
      calls.length = 0;
      const r = retestOnMerge({ ...args, ...a });
      assert.equal(r.ok, true, r.evidence);
      assert.equal(calls.length, 1, JSON.stringify(a));
    }
    // a solo PR merged onto the tip that the head does not hold: not contained, so it is re-tested
    git("checkout", "-q", "deploy-x"); write(U("solo"), "// s\n"); git("add", "-A"); git("commit", "-q", "-m", "solo");
    const S = git("rev-parse", "HEAD");
    assert.equal(sameMergeTree({ cwd: W, tip: S, head: H, ciBase: B, ciTree, commits: [S, M] }), "");
    assert.equal(sameMergeTree({ cwd: W, tip: M, head: H, ciBase: B, ciTree, commits: [M] }).length > 0, true);
    // a merge whose tree is a hand edit, not the clean merge of its parents
    write(U("edit"), "// e\n"); git("add", "-A");
    const E = git("commit-tree", git("write-tree"), "-p", B, "-p", N, "-m", "edited merge");
    assert.equal(sameMergeTree({ cwd: W, tip: E, head: H, ciBase: B, ciTree, commits: [E] }), "");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("#6667 rowLines: a breadth-only retest refusal carries RETEST_BROAD, and merge-train reads exactly that line as stale", () => {
  const ok = (e = "") => ({ ok: true, evidence: e });
  const rows = Object.fromEntries(ROWS.map((k) => [k, ok()]));
  const v = (retest) => ({ ok: false, waiting: false, rows: { ...rows, retest }, pr: 9, head: "e".repeat(40), tip: "f".repeat(40) });
  const broadLine = rowLines(v({ ok: false, evidence: "too broad", broad: true })).at(-1);
  assert.equal(broadLine, `= merge-gate refused — ${ROWS.map((k) => `${k}=${k === "retest" ? "FAIL" : "ok"}`).join(" ")} ${RETEST_BROAD} pr=#9 sha=${"e".repeat(40)} tip=${"f".repeat(40)}`);
  assert.equal(broadRetest(broadLine.slice(0, 140)), true, "the word survives land.yml's 140-character status description");
  const redLine = rowLines(v({ ok: false, evidence: "crossed" })).at(-1);
  assert.equal(broadRetest(redLine), false);
  assert.equal(redLine.split(" ").includes(RETEST_BROAD), false);
});

test("#5407 ciRecordedBase: the green run's tooling A `apex-guards` annotation names the base its merge ref sat on; unreadable is \"\"", () => {
  const B = "b".repeat(40);
  const req = (p) => p.startsWith("actions/runs/500/jobs") ? { json: { jobs: [{ id: 11, name: "Smoke (a)" }, { id: 12, name: "Structural guards (tooling A)" }] } }
    : p.startsWith("check-runs/12/annotations") ? { json: [{ title: "other", message: "x" }, { title: "apex-guards", message: `mode=changed base=${B}` }] } : { error: `unexpected ${p}` };
  assert.equal(ciRecordedBase({ id: 500 }, req), B);
  assert.equal(ciRecordedBase({ id: 500 }, (p) => (p.startsWith("check-runs/") ? { json: [{ title: "apex-guards", message: "mode=full base=none" }] } : req(p))), "");
  assert.equal(ciRecordedBase({ id: 500 }, () => ({ error: "HTTP 502" })), "");
  assert.equal(ciRecordedBase(undefined, req), "");
  // SPECULATIVE CI: the record's tree too (#6557 P1 wrote it), read in the same two calls
  const TR = "c".repeat(40);
  const withTree = (p) => (p.startsWith("check-runs/") ? { json: [{ title: "apex-guards", message: `mode=changed base=${B} tree=${TR}` }] } : req(p));
  assert.deepEqual(ciRecord({ id: 500 }, withTree), { base: B, tree: TR });
  assert.deepEqual(ciRecord({ id: 500 }, req), { base: B, tree: "" });
  assert.deepEqual(ciRecord({ id: 500 }, () => ({ error: "HTTP 502" })), { base: "", tree: "" });
});

test("#5407 #5597 retestPlan: the files both sides select plus the touched unit files, kept to files the merge has; a widened selection falls back to the touched unit files and says so", () => {
  const has = (f) => f !== U("deleted");
  const how = (n, p) => `the unit files both sides select (tooling-fast's --changed selection: newer tip ${n}, the PR ${p}) and the touched tests/unit files`;
  const union = { files: [U("a"), U("n"), U("p"), U("deleted")], reason: "matched" };
  const N = { files: [U("a"), U("n"), U("deleted")], reason: "matched" }, P = { files: [U("a"), U("p"), U("deleted")], reason: "matched" };
  assert.deepEqual(retestPlan({ newer: ["js/a.js", U("b")], pr: ["js/b.js", U("deleted")], selection: union, sides: { newer: N, pr: P }, exists: has }),
    { files: [U("a")], how: how(3, 3) }, "shared a; n and p are one-sided, b is touched only on the tip and the PR side does not select it (#8389), deleted is not on the merge");
  assert.deepEqual(retestPlan({ newer: ["js/a.js", U("b")], pr: ["js/b.js", U("c")], selection: union, sides: { newer: N, pr: { ...P, files: [...P.files, U("b")] } }, exists: has }).files,
    [U("a"), U("b"), U("c")], "a tip-touched test the PR side selects stays, and the PR's own touched test always does");
  // One side widens on its own (it pins nothing, so it may reach anything): the other side's files stand.
  const wide = { files: ["every"], reason: "no-pin-match", widened: "no-pin-match" };
  assert.deepEqual(retestPlan({ newer: [["assets", "x.bin"].join("/")], pr: ["js/b.js"], selection: union, sides: { newer: wide, pr: P }, exists: has }),
    { files: [U("a"), U("p")], how: how("every file", 3) });
  assert.deepEqual(retestPlan({ newer: ["js/a.js"], pr: [["assets", "x.bin"].join("/")], selection: union, sides: { newer: N, pr: wide }, exists: has }),
    { files: [U("a"), U("n")], how: how(3, "every file") });
  // Both widen, or no side was read: the union selection, never fewer files than it.
  assert.deepEqual(retestPlan({ newer: ["js/a.js"], pr: ["js/b.js"], selection: union, sides: { newer: wide, pr: wide }, exists: has }).files, [U("a"), U("n"), U("p")]);
  assert.deepEqual(retestPlan({ newer: ["js/a.js"], pr: ["js/b.js"], selection: union, exists: has }),
    { files: [U("a"), U("n"), U("p")], how: how("every file", "every file") });
  // A docs-only tip merge against a broad PR (#5569 × the changelog fold): only what the docs side selects too.
  assert.deepEqual(retestPlan({ newer: [["docs", "x.md"].join("/")], pr: ["js/b.js", U("p")], selection: P, sides: { newer: { files: [U("a"), U("docs")], reason: "docs-only" }, pr: P }, exists: has }).files, [U("a"), U("p")]);
  assert.deepEqual(retestPlan({ newer: ["package.json", U("b")], pr: [U("c")], selection: { files: ["x"], widened: "package.json forces full suite" }, exists: has }),
    { files: [U("b"), U("c")], how: "the touched tests/unit files (the selection widened: package.json forces full suite)" });
  assert.deepEqual(retestPlan({ newer: [["docs", "x.md"].join("/")], pr: [], selection: { files: [], reason: "docs" } }).files, []);
  assert.deepEqual([RETEST_JOBS, RETEST_FILE_TIMEOUT_S, RETEST_TIMEOUT_MS], [3, 300, 420_000], "the per-file bound stays inside the cap, and the cap is unchanged");
  // gateEstimate: the gate checkout's own tooling-fast, a number or null (never a throw, never a guess).
  const child = [];
  assert.equal(gateEstimate([U("a")], { root: "/gate", run: (cmd, argv, opts) => { child.push([argv[0], argv.at(-1), opts.cwd]); return { status: 0, stdout: "226000" }; } }), 226000);
  assert.deepEqual(child, [["--input-type=module", JSON.stringify([U("a")]), "/gate"]]);
  assert.equal(gateEstimate([], { run: () => ({ status: 1, stdout: "" }) }), null);
  assert.equal(gateEstimate([], { run: () => ({ status: 0, stdout: "null" }) }), null);
  assert.equal(gateEstimate([], { run: () => ({ status: 0, stdout: "not json" }) }), null);
  // An unmeasured file whose source declares a test past the 300 s per-file cap costs that declared timeout (#8279,
  // ai-field-spread-vm SIGKILLed at 300.1 s, 09:00Z 2026-12-03); one inside the cap, or unreadable, costs as before.
  const est = (unmeasured, src) => gateEstimate(unmeasured, { run: () => ({ status: 0, stdout: JSON.stringify({ ms: 40_000, unmeasured }) }), read: (f) => { if (!(f in src)) throw new Error("ENOENT"); return src[f]; } });
  assert.equal(est([U("slow")], { [U("slow")]: 'test("x", { timeout: 240_000 }, f);\ntest("full distance", { timeout: 600_000 }, f);' }), 600_000);
  assert.equal(est([U("fine")], { [U("fine")]: 'test("x", { timeout: 120_000 }, f);' }), 40_000);
  assert.equal(est([U("gone")], {}), 40_000);
  assert.equal(declaredTimeoutMs("test('a', { timeout: 300_000 }); setTimeout(f, 900000); const o = { timeout:5 }"), 300_000);
});

test("#5407 evaluate: the retest row is local (never --trusted), waits with a pending ci row, and a refused re-test refuses the gate", () => {
  assert.deepEqual(LOCAL_ROWS, ["gen", "ratchets", "retest"]);
  assert.deepEqual(TRUSTED_ROWS.filter((k) => k === "retest"), [], "the re-test runs PR code: not a trusted row");
  const f = fakes();
  const cross = (a) => ({ ok: true, evidence: "merges clean", tip: TIP, ratchets: { ok: true, evidence: "hold" }, retest: { ok: false, evidence: "the re-test failed" } });
  const v = evaluate({ pr: 7, ...f.deps, localMerge: cross });
  assert.deepEqual([v.ok, ROWS.filter((k) => !v.rows[k].ok)], [false, ["retest"]]);
  const none = evaluate({ pr: 7, ...f.deps, localMerge: () => ({ ok: true, evidence: "merges clean", tip: TIP, ratchets: { ok: true, evidence: "hold" } }) });
  assert.deepEqual(ROWS.filter((k) => !none.rows[k].ok), ["retest"], "a merge result with no re-test is never a pass");
  f.checks[1].status = "in_progress";
  const wait = evaluate({ pr: 7, ...f.deps });
  assert.equal(f.calls.at(-1).ciAt, null, "no green CI yet: the re-test is not run");
  assert.deepEqual([wait.ok, wait.waiting, wait.rows.retest.pending], [false, true, true], "a pending CI keeps the gate waiting, not refused");
});

// ---- #5405 option (b), Bryce 2026-11-11 ~09:10Z "Build the check (Recommended)" ---------------------------------

/** A fixture ratchets.d fragment path no tree carries, built so the source-path lint does not read it as a reference. */
const FRAG = (name) => ["tests", "data", "ratchets.d", `${name}.json`].join("/");

test("raise row reads pinned ratchet blobs locally with the same result as the Contents API", t => {
  const root = scratch("gate-ratchet-objects-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=test", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  function commit() {
    git("add", "-A");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  }
  const table = "tests/data/ratchets.json", fragments = path.posix.dirname(FRAG("first"));
  function write(file, content) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  const rows = { [table]: { tree: { widgets: { ceiling: 12, absorb: 1 }, flags: 4 } } };
  write(table, JSON.stringify(rows[table]));
  const base = commit(), versions = { [base]: { ...rows } };
  const changes = { first: { widgets: 4 }, second: { widgets: -1, flags: -2 } };
  for (const [name, tree] of Object.entries(changes)) {
    rows[FRAG(name)] = { tree };
    write(FRAG(name), JSON.stringify({ tree }));
  }
  const head = commit();
  versions[head] = rows;
  write(table, "the uncommitted working copy must never be read");
  const calls = [];
  function request(route) {
    calls.push(route);
    if (route === `compare/${base}...${head}`) return { json: { merge_base_commit: { sha: base } } };
    const [, file, ref] = /^contents\/(.+)\?ref=([a-f0-9]{40})$/.exec(route) || [];
    const files = versions[ref] || {};
    if (file === fragments && files[FRAG("first")]) {
      return { json: Object.keys(files).filter(f => f.startsWith(fragments + "/"))
        .map(f => ({ type: "file", name: path.basename(f), path: f })) };
    }
    return Object.hasOwn(files, file)
      ? { json: { encoding: "base64", content: Buffer.from(JSON.stringify(files[file])).toString("base64") } }
      : { error: "HTTP 404" };
  }
  const remote = prRaisesAt(head, base, request);
  assert.deepEqual(remote, { raises: [{ metric: "widgets", from: 12, to: 15 }] });
  assert.ok(calls.some(route => route.startsWith("contents/")));
  calls.length = 0;
  assert.deepEqual(prRaisesAt(head, base, request, root), remote);
  assert.deepEqual(calls, [`compare/${base}...${head}`], "one compare, zero per-fragment API calls");
  const unavailable = "1".repeat(40);
  versions[unavailable] = rows;
  assert.deepEqual(treeCeilingsAt(unavailable, request, root), { tree: { widgets: 15, flags: 2 }, absorb: { widgets: 1 } });
  assert.ok(calls.some(route => route.endsWith("?ref=" + unavailable)), "a missing local commit uses the immutable remote ref");

  assert.ok(treeCeilingsAt("HEAD", request, root).error, "a symbolic ref cannot read a moving local HEAD as a pinned commit");

  write(table, JSON.stringify(rows[table]));
  write(FRAG("first"), "broken JSON");
  const malformed = commit();
  fs.rmSync(path.join(root, FRAG("first")));
  fs.symlinkSync("../ratchets.json", path.join(root, FRAG("first")));
  const symbolic = commit();
  fs.rmSync(path.join(root, table));
  const missing = commit();
  calls.length = 0;
  assert.ok(treeCeilingsAt(malformed, request, root).error, "malformed committed fragment refuses the measurement");
  assert.ok(treeCeilingsAt(symbolic, request, root).error, "a symbolic link is not a ratchet fragment");
  assert.ok(treeCeilingsAt(missing, request, root).error, "missing base table refuses the measurement");
  assert.deepEqual(calls, [], "malformed committed input does not silently switch sources");
});

test("#5405 raise: a tree-wide ceiling raise needs Bryce's or an agent's ratchet-raise (D-042), bound to the head; lower, unchanged and per-file pass", () => {
  assert.equal(RAISE_LABEL, "ratchet-raise");
  const b64 = (o) => ({ json: { encoding: "base64", content: Buffer.from(JSON.stringify(o)).toString("base64") } });
  const MB = "m".repeat(40);
  // The merge base: assertPins 100 in the table plus a +5 fragment from an earlier PR; a per-file ceiling beside it.
  const at = {
    [MB]: { table: { tree: { assertPins: { ceiling: 100, slack: 5 }, bareCatches: { ceiling: 10 } }, files: { "css/hud.css": { lines: 900 } } }, frags: { [FRAG("old")]: { tree: { assertPins: 5 } } } },
    [HEAD]: { table: { tree: { assertPins: { ceiling: 100, slack: 5 }, bareCatches: { ceiling: 10 } }, files: { "css/hud.css": { lines: 900 } } }, frags: { [FRAG("old")]: { tree: { assertPins: 5 } }, [FRAG("cursor--x")]: { tree: { assertPins: 3 }, files: { "css/hud.css": { lines: 20 } } } } },
  };
  const ghRequest = (p) => {
    const m = /^contents\/(.+)\?ref=(\w+)$/.exec(p);
    if (!m) return null;
    const [, file, ref] = m, side = at[ref];
    if (!side) return { error: "HTTP 404" };
    if (file === "tests/data/ratchets.json") return b64(side.table);
    if (file === "tests/data/ratchets.d") return { json: Object.keys(side.frags).map((f) => ({ type: "file", name: f.split("/").pop(), path: f })) };
    return side.frags[file] ? b64(side.frags[file]) : { error: "HTTP 404" };
  };
  assert.deepEqual(treeCeilingsAt(MB, ghRequest), { tree: { assertPins: 105, bareCatches: 10 }, absorb: {} });
  assert.deepEqual(treeRaises({ a: 1, b: 5 }, { a: 2, b: 4, c: 9 }), [{ metric: "a", from: 1, to: 2 }], "lowered and new ceilings are no raise");
  // Deleting a tree metric removes its ceiling (ratchets.mjs measures only what ratchets.json names): a raise.
  assert.deepEqual(treeRaises({ assertPins: 8223, bareCatches: 29 }, { assertPins: 8223 }), [{ metric: "bareCatches", from: 29, to: null }]);
  // B+D (2026-11-20, docs/notes/RATCHET-REVIEW-2026-11-20.md): growth inside the BASE's absorb needs no label; past it,
  // or with a wider absorb, it does.
  const ab = { eagerCodeBytes: 5000 };
  assert.deepEqual(treeRaises({ eagerCodeBytes: 100 }, { eagerCodeBytes: 5100 }, ab, ab), [], "inside the absorb");
  assert.deepEqual(treeRaises({ eagerCodeBytes: 100 }, { eagerCodeBytes: 5101 }, ab, ab), [{ metric: "eagerCodeBytes", from: 100, to: 5101 }], "past the absorb");
  assert.deepEqual(treeRaises({ eagerCodeBytes: 100 }, { eagerCodeBytes: 200 }, {}, ab),
    [{ metric: "eagerCodeBytes", from: 100, to: 200 }, { metric: "eagerCodeBytes absorb", from: 0, to: 5000 }],
    "an absorb the base did not grant covers nothing, and granting one is itself a raise");
  assert.deepEqual(treeRaises({ eagerCodeBytes: 100 }, { eagerCodeBytes: 100 }, ab, { eagerCodeBytes: 9000 }), [{ metric: "eagerCodeBytes absorb", from: 5000, to: 9000 }],
    "widening the absorb is a raise");
  assert.deepEqual(treeRaises({ eagerCodeBytes: 100 }, {}, ab, {}), [{ metric: "eagerCodeBytes", from: 100, to: null }], "removing it is still a raise");
  assert.equal(raiseVerdict([{ metric: "bareCatches", from: 29, to: null }], [], []).evidence, "needs ratchet-raise from brycejmurrin: the diff raises a tree-wide ceiling (bareCatches 29→removed) — lower the count instead, or ask him");
  const f = fakes();
  f.files.push({ filename: FRAG("cursor--x") });
  // The PR's own ratchet-file diff (three-dot against the base) per head: the fragment's blob at C differs from the head's.
  const C = "c".repeat(40);
  const frag = (sha) => ({ filename: FRAG("cursor--x"), status: "added", sha, changes: 1, patch: `+${sha}` });
  const request = (p) => ghRequest(p) || (p.startsWith("compare/") ? { json: { merge_base_commit: { sha: MB }, files: [frag(p.endsWith(C) ? "f0" : "f1")] } }
    : p.startsWith("git/trees/") ? { json: { tree: [{ path: FRAG("cursor--x"), mode: "100644" }] } } : f.deps.request(p));
  const rowOf = () => { const v = evaluate({ pr: 7, ...f.deps, request, trusted: true }); assert.ok(v.rows, v.error); return v.rows.raise; };
  // Raise without the label: refused, naming the metric.
  let r = rowOf();
  assert.equal(r.ok, false);
  assert.equal(r.evidence, "needs ratchet-raise from brycejmurrin: the diff raises a tree-wide ceiling (assertPins 105→108) — lower the count instead, or ask him");
  // An agent's label (through the Claude app) counts since D-042 (Bryce 2026-11-20 "Routine both"), bound to the head.
  f.pull.labels = [{ name: "ratchet-raise" }]; f.events.push(ev("ratchet-raise", "2026-11-03T10:00:00Z", { app: APP }));
  r = rowOf();
  assert.equal(r.ok, true, r.evidence);
  assert.equal(r.evidence, "ratchet-raise added by agent (brycejmurrin via app claude) at 2026-11-03T10:00:00Z covers assertPins 105→108 (labelled after the head aaaaaaaa was pushed)");
  // Bryce's own removal vetoes the agent's re-add until his own click.
  f.events.push({ ...ev("ratchet-raise", "2026-11-03T10:10:00Z"), event: "unlabeled" }, ev("ratchet-raise", "2026-11-03T10:20:00Z", { app: APP }));
  r = rowOf();
  assert.equal(r.ok, false);
  assert.equal(r.evidence, "needs ratchet-raise from brycejmurrin: he removed it himself at 2026-11-03T10:10:00Z, so an agent's re-add does not count until his own (raises assertPins 105→108)");
  // A label from another login or another app never counts.
  assert.equal(raiseVerdict([{ metric: "assertPins", from: 105, to: 108 }], ["ratchet-raise"], [{ ...ev("ratchet-raise", "2026-11-03T10:00:00Z"), actor: { login: "someone" } }]).evidence,
    "needs ratchet-raise from brycejmurrin: the label was last added by someone — only his own click, or an agent's (claude app), counts (raises assertPins 105→108)");
  // Bryce's own click after the head was pushed (its first ci.yml run, 09:00): passes.
  f.events.push(ev("ratchet-raise", "2026-11-03T10:30:00Z"));
  r = rowOf();
  assert.equal(r.ok, true, r.evidence);
  assert.equal(r.evidence, "ratchet-raise added by brycejmurrin at 2026-11-03T10:30:00Z covers assertPins 105→108 (labelled after the head aaaaaaaa was pushed)");
  // A push that changes the PR's own ratchet-file diff after his label: a fresh label is needed.
  f.prRuns.push({ head_sha: "c".repeat(40), created_at: "2026-11-03T09:30:00Z", pull_requests: [{ number: 7 }] });
  f.prRuns[0].created_at = "2026-11-03T11:00:00Z";
  at["c".repeat(40)] = at[MB]; // the head he labelled raised nothing yet
  r = rowOf();
  assert.equal(r.ok, false);
  assert.equal(r.evidence, "needs a fresh ratchet-raise from brycejmurrin: a push changing the PR's own ratchet file diff (" + FRAG("cursor--x") + "; cccccccc → aaaaaaaa) came after his label at 2026-11-03T10:30:00Z (remove and re-add it)");
  // …unless the head he labelled raised as much: a sync that only brought other PRs' fragments needs no re-click.
  at[C] = at[HEAD];
  r = rowOf();
  assert.equal(r.ok, true, r.evidence);
  assert.equal(r.evidence, "ratchet-raise added by brycejmurrin at 2026-11-03T10:30:00Z covers assertPins 105→108 (the pushes since cccccccc touch a ratchet file but raise nothing beyond what he labelled there)");
  // A further raise after his click is not covered.
  at[C] = { ...at[HEAD], frags: { ...at[HEAD].frags, [FRAG("cursor--x")]: { tree: { assertPins: 1 } } } };
  assert.equal(rowOf().ok, false, "105→108 now vs 105→106 when he clicked");
  delete at[C];
  f.prRuns.pop(); f.prRuns[0].created_at = "2026-11-03T09:00:00Z";
  // A lowered ceiling (and a per-file raise beside it) needs no label.
  f.pull.labels = []; f.events.length = 0;
  at[HEAD].frags[FRAG("cursor--x")] = { tree: { assertPins: -2 }, files: { "css/hud.css": { lines: 20 } } };
  r = rowOf();
  assert.deepEqual(r, { ok: true, evidence: "no tree-wide ratchet ceiling rises or is removed in the diff (per-file ceilings are the commit hook's --auto-raise, not this row's)" });
  // No ratchet file in the diff: no reads at all.
  f.files.pop();
  assert.deepEqual(evaluate({ pr: 7, ...f.deps, trusted: true }).rows.raise, { ok: true, evidence: "no ratchet ceiling file in the diff" });
  // Unreadable ceilings are an error (the gate retries), never a pass.
  f.files.push({ filename: "tests/data/ratchets.json" });
  const broken = (p) => (p.startsWith("contents/tests/data/ratchets.json") ? { error: "HTTP 502" } : request(p));
  assert.equal(evaluate({ pr: 7, ...f.deps, request: broken, trusted: true }).error, "tests/data/ratchets.json at mmmmmmmm: HTTP 502");
  assert.equal(raiseVerdict([], [], []).ok, true);
});

test("#8670 ownerVeto: an agent's remove-and-re-add within RETAP_WINDOW_MS is not Bryce's veto; his own removal still is", () => {
  // #8659's timeline (issue #8670): labeled app=claude, unlabeled app=none 37 min later, labeled app=claude 6s after that.
  const A = "2026-12-04T16:51:30Z", U = "2026-12-04T17:28:51Z", R = "2026-12-04T17:28:57Z";
  const raises = [{ metric: "assertPins", from: 105, to: 108 }];
  const agent = (name, at) => ev(name, at, { app: APP });
  const removed = (name, at) => ev(name, at, { event: "unlabeled" });
  assert.equal(Date.parse(R) - Date.parse(U), 6_000);
  assert.equal(6_000 <= RETAP_WINDOW_MS, true);
  const retap = [agent("ratchet-raise", A), removed("ratchet-raise", U), agent("ratchet-raise", R)];
  assert.equal(ownerVeto(retap, RAISE_LABEL), null);
  const passed = raiseVerdict(raises, [RAISE_LABEL], retap);
  assert.equal(passed.ok, true);
  assert.equal(passed.evidence, "ratchet-raise added by agent (brycejmurrin via app claude) at 2026-12-04T17:28:57Z covers assertPins 105→108");
  const cfg = [agent(CONFIG_LABEL, A), removed(CONFIG_LABEL, U), agent(CONFIG_LABEL, R)];
  assert.equal(ownerVeto(cfg, CONFIG_LABEL), null);
  const routine = configVerdict(["tools/ci/pr-board.mjs"], [CONFIG_LABEL], cfg);
  assert.equal(routine.ok, true);
  assert.equal(routine.evidence, "config-ok by agent (claude app), routine paths only (brycejmurrin via app claude) at 2026-12-04T17:28:57Z covers tools/ci/pr-board.mjs");
  const prot = configVerdict(["tools/ci/merge-gate.mjs"], [CONFIG_LABEL], cfg);
  assert.equal(prot.ok, false);
  assert.equal(prot.evidence, "needs config-ok from brycejmurrin himself: an agent's label (brycejmurrin via app claude) covers routine config paths only, and the diff edits protected path(s) tools/ci/merge-gate.mjs");
  // His unlabel with no app-attributed re-add of the same label inside the window still vetoes.
  const later = "2026-12-04T17:29:51Z";
  assert.equal(Date.parse(later) - Date.parse(U), 60_000);
  assert.equal(60_000 > RETAP_WINDOW_MS, true);
  const slow = [agent("ratchet-raise", A), removed("ratchet-raise", U), agent("ratchet-raise", later)];
  assert.equal(ownerVeto(slow, RAISE_LABEL)?.created_at, U);
  const slowRow = raiseVerdict(raises, [RAISE_LABEL], slow);
  assert.equal(slowRow.ok, false);
  assert.equal(slowRow.evidence, "needs ratchet-raise from brycejmurrin: he removed it himself at 2026-12-04T17:28:51Z, so an agent's re-add does not count until his own (raises assertPins 105→108)");
  // An unrelated agent label inside the window (another label, and another app on this label) does not consume the veto.
  const unrelated = [agent("ratchet-raise", A), removed("ratchet-raise", U), agent("config-ok", R), ev("ratchet-raise", R, { app: { slug: "cursor" } }), agent("ratchet-raise", later)];
  assert.equal(ownerVeto(unrelated, RAISE_LABEL)?.created_at, U);
  const unrelatedRow = raiseVerdict(raises, [RAISE_LABEL], unrelated);
  assert.equal(unrelatedRow.ok, false);
  assert.equal(unrelatedRow.evidence, slowRow.evidence);
  // A real owner removal before the agent's own unlabel+labeled pair still vetoes, even when the agent's labeled is also within the window of the real removal.
  const prior = "2026-12-04T17:28:50Z";
  assert.equal(Date.parse(R) - Date.parse(prior), 7_000);
  assert.equal(7_000 <= RETAP_WINDOW_MS, true);
  const kept = [agent("ratchet-raise", A), removed("ratchet-raise", prior), removed("ratchet-raise", U), agent("ratchet-raise", R)];
  assert.equal(ownerVeto(kept, RAISE_LABEL)?.created_at, prior);
  const keptRow = raiseVerdict(raises, [RAISE_LABEL], kept);
  assert.equal(keptRow.ok, false);
  assert.equal(keptRow.evidence, "needs ratchet-raise from brycejmurrin: he removed it himself at 2026-12-04T17:28:50Z, so an agent's re-add does not count until his own (raises assertPins 105→108)");
  // The window is inclusive. One millisecond past it is his veto.
  const base = "2026-12-04T17:28:51.000Z";
  const edge = new Date(Date.parse(base) + RETAP_WINDOW_MS).toISOString();
  const past = new Date(Date.parse(base) + RETAP_WINDOW_MS + 1).toISOString();
  assert.equal(ownerVeto([removed("ratchet-raise", base), agent("ratchet-raise", edge)], RAISE_LABEL), null);
  assert.equal(ownerVeto([removed("ratchet-raise", base), agent("ratchet-raise", past)], RAISE_LABEL)?.created_at, base);
  // His own re-add (no app) still lifts a veto. The agent's skipped removal does not.
  assert.equal(ownerVeto([removed("ratchet-raise", U), ev("ratchet-raise", R)], RAISE_LABEL), null);
  assert.equal(ownerVeto([removed("ratchet-raise", prior), removed("ratchet-raise", U), agent("ratchet-raise", R), ev("ratchet-raise", later)], RAISE_LABEL), null);
});

test("#5405 raisesCovered: a later raise is covered only by an equal or larger one on the same metric; a removal only by a removal", () => {
  const r = (metric, from, to) => ({ metric, from, to });
  assert.equal(raisesCovered([], []), true);
  assert.equal(raisesCovered([r("a", 10, 12)], [r("a", 20, 23)]), true, "the amount counts, not the absolute (a sync moves both)");
  assert.equal(raisesCovered([r("a", 10, 14)], [r("a", 20, 23)]), false);
  assert.equal(raisesCovered([r("b", 1, 2)], [r("a", 1, 9)]), false, "another metric is a new raise");
  assert.equal(raisesCovered([r("a", 5, null)], [r("a", 5, 99)]), false, "a removal is wider than any amount");
  assert.equal(raisesCovered([r("a", 5, 99)], [r("a", 5, null)]), true);
});

test("#5405 a weekly fold (fragments deleted, the table raised by the same amounts) is no raise; a fold that really rises is", () => {
  const b64 = (o) => ({ json: { encoding: "base64", content: Buffer.from(JSON.stringify(o)).toString("base64") } });
  const side = (table, frags) => ({ table, frags });
  const reqFor = (s) => (p) => {
    const m = /^contents\/(.+)\?ref=\w+$/.exec(p);
    if (!m) return { error: `unexpected ${p}` };
    if (m[1] === "tests/data/ratchets.json") return b64(s.table);
    if (m[1] === "tests/data/ratchets.d") return Object.keys(s.frags).length ? { json: Object.keys(s.frags).map((f) => ({ type: "file", name: f.split("/").pop(), path: f })) } : { error: "HTTP 404 Not Found" };
    return s.frags[m[1]] ? b64(s.frags[m[1]]) : { error: "HTTP 404" };
  };
  // #5518's shape: rawGameReads 299 + a +5 fragment, assertPins 8223 + a −29 fragment → folded into 304 / 8194.
  const before = side({ tree: { rawGameReads: { ceiling: 299 }, assertPins: { ceiling: 8223 } } },
    { [FRAG("a")]: { tree: { rawGameReads: 5 } }, [FRAG("b")]: { tree: { assertPins: -29 } } });
  const folded = side({ tree: { rawGameReads: { ceiling: 304 }, assertPins: { ceiling: 8194 } } }, {});
  const a = treeCeilingsAt("x", reqFor(before)), b = treeCeilingsAt("y", reqFor(folded));
  assert.deepEqual([a.tree, b.tree], [{ rawGameReads: 304, assertPins: 8194 }, { rawGameReads: 304, assertPins: 8194 }], "effective ceilings, not the raw table");
  assert.deepEqual(treeRaises(a.tree, b.tree), [], "the fold moves numbers, the ceilings are equal");
  // The trap: fold-shaped, but the table rises past what the fragments carried.
  const sneaky = side({ tree: { rawGameReads: { ceiling: 310 }, assertPins: { ceiling: 8194 } } }, {});
  assert.deepEqual(treeRaises(a.tree, treeCeilingsAt("z", reqFor(sneaky)).tree), [{ metric: "rawGameReads", from: 304, to: 310 }]);
});

test("land.yml arm stops on quota during the status and armed-PR reads, even with pending post retries", () => {
  const run = LAND.jobs.arm.steps.find(step => step.id === "arm").run;
  const env = { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(),
    NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE };
  for (const key of ["GH_ARM_STATUS_ERROR", "GH_ARM_LIST_ERROR"]) {
    for (const message of ["gh: API rate limit exceeded for installation (HTTP 403)", "gh: Too Many Requests (HTTP 429)"]) {
      const result = runStep(run, { ...env, [key]: message });
      assert.notEqual(result.status, 0);
      assert.equal(result.out.backoff, "true");
      assert.equal(result.out.retry, undefined);
      assert.equal(result.calls.filter(c => c.includes("/statuses?")).length, 1, "no quota reread");
      assert.ok(!result.calls.some(c => c.includes(" pr merge ")));
      const needs = { resolve: { result: "success" }, post: { outputs: { retry: JSON.stringify([{ number: 8 }]) } },
        arm: { result: "failure", outputs: result.out } };
      assert.equal(ghExpr(LAND.jobs.retry.if, { needs }), false, "other queued retries also yield");
    }
    const transient = runStep(run, { ...env, [key]: "gh: Bad Gateway (HTTP 502)" });
    assert.equal(transient.status, 0);
    assert.deepEqual(JSON.parse(transient.out.retry), { number: 7, head: HEAD7 });
  }
});

test("land.yml arm (T2, #6382 job 138837647849): a GitHub 5xx on a first read is re-read once, then handed to retry, never exit 1", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const go = (extra = {}) => runStep(run, { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(), NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE, ...extra });
  const armed = (r) => r.calls.some((c) => c.includes(`pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`));
  for (const on of ["/issues -f", "repos/o/r/pulls/7", "/branches/"]) {
    let r = go({ GH_5XX_ON: on, GH_5XX_N: "1" });
    assert.equal(r.status, 0, `${on}: ${r.stderr}`);
    assert.ok(armed(r), `${on}: one 503, then the re-read answers: arms as before`);
    assert.equal(r.out.retry, undefined);
    r = go({ GH_5XX_ON: on, GH_5XX_N: "2" });
    assert.equal(r.status, 0, `${on}: a 5xx that outlasts the re-read is not a failed job (retry needs arm's outputs)`);
    assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 }, `${on}: handed to retry`);
    assert.equal(r.out.backoff, undefined);
    assert.ok(!armed(r), `${on}: never arms on an unread state`);
    assert.deepEqual(r.summary.split("\n").filter(Boolean), ["::notice::not arming #7: GitHub answered 5xx or an empty body twice on the arm's first reads; re-gating within the existing retry budget"]);
    assert.equal(r.calls.filter((c) => c.includes(on)).length, 2, `${on}: exactly one re-read`);
    r = go({ GH_5XX_ON: on, GH_5XX_N: "2", GH_5XX_MSG: "gh: Bad Gateway (HTTP 502)" });
    assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 }, `${on}: gh's own HTTP 502 form too`);
    r = go({ GH_5XX_ON: on, GH_5XX_N: "1", GH_5XX_MSG: "gh: Not Found (HTTP 404)" });
    assert.notEqual(r.status, 0, `${on}: a non-5xx failure still fails the job`);
    assert.equal(r.out.retry, undefined);
    r = go({ GH_5XX_ON: on, GH_5XX_N: "1", GH_5XX_MSG: "gh: API rate limit exceeded for installation (HTTP 403)" });
    assert.notEqual(r.status, 0, `${on}: the rate limit defers as before`);
    assert.equal(r.out.backoff, "true");
  }
});

test("land.yml arm (#6711, train #6702): an empty 2xx body on a first read is re-read once, then handed to retry, never exit 1", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const go = (extra = {}) => runStep(run, { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(), NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE, ...extra });
  const armed = (r) => r.calls.some((c) => c.includes(`pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`));
  // The two merge-pause reads (the Dispatch issue list, then its events: PAUSED true makes the second one run), the PR
  // read (no --jq: an empty stdout) and the tip read.
  for (const [on, extra] of [["/issues -f", {}], ["/events", { PAUSED: "true", FAKE_PAUSE_EVENTS: "[]" }], ["repos/o/r/pulls/7", {}], ["/branches/", {}]]) {
    let r = go({ ...extra, GH_EMPTY_ON: on, GH_EMPTY_N: "1" });
    assert.equal(r.status, 0, `${on}: ${r.stderr}`);
    assert.ok(armed(r), `${on}: one empty body, then the re-read answers: arms as before`);
    assert.equal(r.out.retry, undefined);
    r = go({ ...extra, GH_EMPTY_ON: on, GH_EMPTY_N: "2" });
    assert.equal(r.status, 0, `${on}: an empty body twice is not a failed job (${r.stderr})`);
    assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 }, `${on}: handed to retry`);
    assert.equal(r.out.backoff, undefined);
    assert.ok(!armed(r), `${on}: never arms on an unread state`);
    assert.deepEqual(r.summary.split("\n").filter(Boolean), ["::notice::not arming #7: GitHub answered 5xx or an empty body twice on the arm's first reads; re-gating within the existing retry budget"]);
    assert.equal(r.calls.filter((c) => c.includes(on)).length, 2, `${on}: exactly one re-read`);
    const needs = { resolve: { result: "success" }, post: { outputs: { retry: "" } }, arm: { result: "success", outputs: r.out } };
    assert.equal(ghExpr(LAND.jobs.retry.if, { needs }), true, `${on}: the retry job dispatches the re-gate`);
  }
});

function retryTrainFixture() {
  const member = { ...JSON.parse(pr7()), number: 6690, head: { sha: TIP_B, ref: "fix/member" } };
  const body = `<!-- merge-train ${JSON.stringify({ base: TIP_A, cars: [{ pr: member.number, head: member.head.sha }] })} -->`;
  return {
    FAKE_PR: pr7({ head: { sha: HEAD7, ref: "train/20261125T2140-6690" }, labels: [{ name: "land" }, { name: "train" }], body, user: { login: "github-actions[bot]" } }),
    FAKE_ARM_BOARD: JSON.stringify([member]),
  };
}

test("land.yml arm (#6711): a train whose arm fails is handed to retry, and the re-gated pass arms it; a non-train failure is not", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const train = retryTrainFixture();
  const go = (extra = {}) => runStep(run, { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), ...train, NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE, ...extra });
  const armed = (r) => r.calls.some((c) => c.includes(`pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`));
  // #6797 row 1: an infra failure (a 5xx merge answer); a deterministic refusal is final (the row-1 test).
  const failed = go({ GH_MERGE_RC: "17", GH_MERGE_STDERR: "GraphQL: Something went wrong (HTTP 502)" });
  assert.equal(failed.status, 17, "the failure stays visible");
  assert.deepEqual(JSON.parse(failed.out.retry), { number: 7, head: HEAD7 }, "the passing train is not stranded unarmed");
  assert.deepEqual(failed.summary.split("\n").filter(Boolean), ["::warning::arm of train #7 failed (exit 17); re-gating within the existing retry budget"]);
  const needs = { resolve: { result: "success" }, post: { outputs: { retry: "" } }, arm: { result: "failure", outputs: failed.out } };
  assert.equal(ghExpr(LAND.jobs.retry.if, { needs }), true, "retry runs after the failed arm");
  // #6797 row 3: the re-arm PATH, not a fresh arm. The failed arm's own `retry` output feeds the retry job; its
  // dispatch inputs (pr, head, attempt) are the state the re-gated pass starts from, and that pass arms the train.
  const dispatched = runStep(LAND.jobs.retry.steps.at(-1).run, { ATTEMPT: "0", POST_RETRY: "", ARM_RETRY: failed.out.retry });
  assert.equal(dispatched.status, 0, dispatched.stderr);
  const posts = dispatched.calls.filter((c) => c.includes("--method POST"));
  assert.deepEqual(posts, [`gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[pr]=7 -f inputs[head]=${HEAD7} -f inputs[attempt]=1`],
    "one re-gate of the failed train, at attempt 1");
  const inputs = Object.fromEntries([...posts[0].matchAll(/inputs\[(\w+)\]=(\S+)/g)].map((m) => [m[1], m[2]]));
  const next = go({ ARM: JSON.stringify({ number: Number(inputs.pr), head: inputs.head, tip: TIP_A }), ATTEMPT: inputs.attempt });
  assert.equal(next.status, 0, next.stderr);
  assert.ok(armed(next), "the re-gated pass arms the train");
  assert.equal(next.out.retry, undefined);
  // A train read that fails on 404 also hands it over; the rate limit still only defers (backoff, no retry).
  const nf = go({ GH_5XX_ON: "/branches/", GH_5XX_N: "1", GH_5XX_MSG: "gh: Not Found (HTTP 404)" });
  assert.notEqual(nf.status, 0);
  assert.deepEqual(JSON.parse(nf.out.retry), { number: 7, head: HEAD7 });
  const limited = go({ GH_5XX_ON: "/branches/", GH_5XX_N: "1", GH_5XX_MSG: "gh: API rate limit exceeded for installation (HTTP 403)" });
  assert.equal(limited.out.backoff, "true");
  assert.equal(limited.out.retry, undefined);
  // A non-train PR's failure stays a plain failure (no budget spent on it).
  const plain = go({ FAKE_PR: pr7(), GH_MERGE_RC: "17", GH_MERGE_STDERR: "unknown merge failure" });
  assert.equal(plain.status, 17);
  assert.equal(plain.out.retry, undefined);
});

test("land.yml arm (#6797 row 1): a train's failed arm is re-gated only on a read or infra failure; a refusal or a pause is final", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const train = retryTrainFixture();
  const baseModified = "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)";
  const go = (extra = {}) => runStep(run, { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), ...train, NOW_TIP: TIP_A,
    LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OWN_GATE, ATTEMPT: "0", GH_MERGE_RC: "17", ...extra });
  const merges = (r) => r.calls.filter((c) => c.includes(" pr merge ")).length;
  // Final: the merge-pause set after the refusal (the owner's own pause), a deterministic merge refusal, a veto that
  // changed under the refusal, and an unproven base-modified race already re-gated once on this head.
  for (const [extra, why] of [
    [{ GH_MERGE_STDERR: baseModified, NOW_TIP_AFTER: TIP_B, PAUSED_AFTER: "true" }, "paused after a base-modified refusal"],
    [{ GH_MERGE_STDERR: "GraphQL: Resource not accessible by integration (enablePullRequestAutoMerge)" }, "a deterministic merge refusal"],
    [{ GH_MERGE_STDERR: "unknown merge failure" }, "an unrecognised merge refusal"],
    [{ GH_MERGE_STDERR: baseModified, NOW_TIP_AFTER: TIP_A, FAKE_PR_AFTER: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) }, "`hold` set under the refusal"],
    [{ GH_MERGE_STDERR: baseModified, NOW_TIP_AFTER: TIP_A, ATTEMPT: "1" }, "an unproven base-modified race on a re-gated pass"],
  ]) {
    const r = go(extra);
    assert.equal(r.status, 17, `${why}: the failure stays visible (${r.stderr})`);
    assert.equal(r.out.retry, undefined, `${why}: no re-gate spent`);
    assert.equal(merges(r), 1, `${why}: never repeats the merge`);
    assert.doesNotMatch(r.summary, /re-gating/, why);
  }
  // Re-gated: an unproven base-modified race on the head's first pass (once), a 5xx merge answer, and a failed re-read.
  for (const [extra, why] of [
    [{ GH_MERGE_STDERR: baseModified, NOW_TIP_AFTER: TIP_A }, "an unproven base-modified race, first pass"],
    [{ GH_MERGE_STDERR: "non-200 OK status code: 502 Bad Gateway body: \"\"" }, "a 5xx merge answer"],
    [{ GH_MERGE_STDERR: "GraphQL: Something went wrong (HTTP 502)" }, "gh's own HTTP 502 form"],
    [{ GH_MERGE_STDERR: baseModified, GH_ARM_RECHECK_FAIL: "tip" }, "the tip re-read failed"],
  ]) {
    const r = go(extra);
    assert.equal(r.status, 17, `${why}: the failure stays visible (${r.stderr})`);
    assert.deepEqual(JSON.parse(r.out.retry || "null"), { number: 7, head: HEAD7 }, `${why}: handed to retry`);
    assert.equal(merges(r), 1, `${why}: never repeats the merge`);
    assert.deepEqual(r.summary.split("\n").filter(Boolean), ["::warning::arm of train #7 failed (exit 17); re-gating within the existing retry budget"], why);
  }
  const step = LAND.jobs.arm.steps.find((s) => s.id === "arm");
  assert.equal(step.env.ATTEMPT, "${{ needs.resolve.outputs.attempt }}", "the once-per-head bound reads resolve's attempt");
});

test("land.yml arm (#6797 row 2): the merge-pause re-read after a merge refusal goes through read_5xx; an empty events body twice is re-gated", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const base = { ARM: JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A }), FAKE_PR: pr7(), NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t",
    FAKE_STATUSES: OWN_GATE, ATTEMPT: "0", PAUSED_AFTER: "true" };
  // The first read sees no pause; the re-read lists the Dispatch issue, so its events read runs (and is the empty one).
  const clean = { GH_MERGE_RC: "1", GH_MERGE_STDERR: "GraphQL: Pull request Pull request is in clean status (enablePullRequestAutoMerge)",
    GH_MERGE_RC2: "0", GH_MERGE_STDERR2: "", GH_CLEAN_PATH: "true" };
  const modified = { GH_MERGE_RC: "17", GH_MERGE_STDERR: "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)", NOW_TIP_AFTER: TIP_B };
  const merges = (r) => r.calls.filter((c) => c.includes(" pr merge ")).length;
  const events = (r) => r.calls.filter((c) => c.includes("/events")).length;
  for (const [path, extra, finalRc] of [["clean status", clean, 0], ["base modified", modified, 17]]) {
    let r = runStep(run, { ...base, ...extra, GH_EMPTY_ON: "/events", GH_EMPTY_N: "2" });
    assert.equal(r.status, 0, `${path}: an empty body twice is not a failed job (${r.stderr})`);
    assert.deepEqual(JSON.parse(r.out.retry || "null"), { number: 7, head: HEAD7 }, `${path}: handed to retry`);
    assert.equal(r.out.backoff, undefined);
    assert.equal(merges(r), 1, `${path}: no second merge on an unread pause`);
    assert.equal(events(r), 2, `${path}: exactly one re-read`);
    assert.match(r.summary, /not merging #7: GitHub answered 5xx or an empty body twice on a re-read after the merge refusal; re-gating/);
    // One empty body, then the re-read answers: the owner's pause is honoured (final, no merge, no retry).
    r = runStep(run, { ...base, ...extra, GH_EMPTY_ON: "/events", GH_EMPTY_N: "1" });
    assert.equal(r.status, finalRc, `${path}: ${r.stderr}`);
    assert.equal(r.out.retry, undefined, `${path}: the pause read back is final`);
    assert.equal(merges(r), 1, `${path}: paused: no second merge`);
    assert.equal(events(r), 2, path);
  }
});

test("land.yml arm (#6045): a stale status read is re-read; a mismatch that outlasts the re-reads is re-gated, any other skip is not", () => {
  const run = LAND.jobs.arm.steps.find((s) => s.id === "arm").run;
  const ARM = JSON.stringify({ number: 7, head: HEAD7, tip: TIP_A });
  // #6042, run 44847006825 (2026-11-21): post wrote its success at 00:59:08; arm read the older pending first.
  const OLD = JSON.stringify([{ context: "gate", state: "pending", creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/44845884272" }]);
  const go = (extra = {}) => runStep(run, { ARM, FAKE_PR: pr7(), NOW_TIP: TIP_A, LAND_TOKEN: "lt", GITHUB_TOKEN: "t", FAKE_STATUSES: OLD, ...extra });
  const reads = (r) => r.calls.filter((c) => c.includes("/statuses")).length;
  let r = go({ FAKE_STATUSES_AFTER: OWN_GATE });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(reads(r), 2, "re-read once");
  assert.ok(r.calls.some((c) => c.includes(`pr merge 7 --repo o/r --auto --merge --match-head-commit ${HEAD7}`)), "the second read sees this run's success: arms");
  assert.equal(r.out.retry, undefined);
  r = go();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(reads(r), 3, "three reads, then gives up");
  assert.ok(!r.calls.some((c) => / pr merge /.test(c)), "never arms on a mismatch");
  assert.deepEqual(JSON.parse(r.out.retry), { number: 7, head: HEAD7 }, "handed to retry (RETRY_MAX per head), not stopped");
  assert.match(r.summary, /not arming #7: the newest gate status on aaaaaaaaaaaa is not this run's success \(pending .*44845884272\); re-gating within the existing retry budget/);
  for (const [extra, why] of [
    [{ FAKE_PR: pr7({ labels: [{ name: "land" }, { name: "hold" }] }) }, "`hold` set"],
    [{ FAKE_PR: pr7({ head: { sha: "d".repeat(40) } }) }, "head moved"],
    [{ PAUSED: "true" }, "merge-pause"],
    [{ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/land.yml@refs/heads/cursor/x" }, "a land.yml from another branch"],
  ]) {
    r = go(extra);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out.retry, undefined, `${why}: no re-gate`);
    assert.equal(reads(r), 0, `${why}: the gate is not read`);
    assert.ok(!r.calls.some((c) => / pr merge /.test(c)), `${why}: never arms`);
  }
});

test("land.yml post (#6045): a `ci=WAIT` posted after CI finished is re-gated at once; CI still running, or another WAIT, is not", () => {
  const run = LAND.jobs.post.steps.find((s) => s.id === "post").run;
  const { env, files } = postFixture();
  const waitLine = (rows) => `= merge-gate waiting — open=ok hold=ok plan=ok ${rows} config=ok raise=ok pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const go = (line, checks, overrides = {}) => runStep(run, { ...env, TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 3, line, tip: TIP_A }]),
    FAKE_CHECKS: postChecks(checks), ...overrides }, files);
  const states = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)).state);
  // #6040 (2026-11-21): the run read CI at 00:11, CI finished 00:20:25, the run posted ci=WAIT at 00:23:05.
  let r = go(waitLine("ci=WAIT base=ok"), { status: "completed", conclusion: "success" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(states(r), ["pending"], "the waiting verdict is still posted as measured");
  assert.deepEqual(JSON.parse(r.out.retry), [{ number: 7, head: HEAD7 }], "CI finished meanwhile: re-gated through retry");
  assert.equal(r.out.arm, "");
  r = go(waitLine("ci=WAIT base=ok"), { status: "completed", conclusion: "failure" });
  assert.deepEqual(JSON.parse(r.out.retry), [{ number: 7, head: HEAD7 }], "a red CI is settled at once too");
  r = go(waitLine("ci=WAIT base=ok"), { status: "in_progress", conclusion: null });
  assert.equal(r.out.retry, "[]", "CI still running: its own completion re-gates");
  r = go(waitLine("ci=ok base=WAIT"), { status: "completed", conclusion: "success" });
  assert.equal(r.out.retry, "[]", "a WAIT on another row (the tip's Pages lag) is not CI's to settle");
  for (const [event, ref, branch, shouldRetry] of [
    ["workflow_dispatch", "cursor/x", "cursor/x", false],
    ["schedule", "cursor/x", "cursor/x", false],
    ["workflow_dispatch", "bot/fold", "bot/other", false],
    ["workflow_dispatch", "bot/fold", "bot/fold", true],
  ]) {
    const r = go(waitLine("ci=WAIT base=ok"), { status: "completed", conclusion: "success" }, {
      FAKE_PR: pr7({ head: { sha: HEAD7, ref } }),
      FAKE_RUNS: postRuns({ event }, branch),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.out.retry), shouldRetry ? [{ number: 7, head: HEAD7 }] : [], `${event} on ${branch} for ${ref}`);
    assert.equal(r.out.arm, "");
  }
});

/** A fixture doc path, built so the docs-integrity path scan does not read it as a reference. */
const D = (name) => ["docs", `${name}.md`].join("/");

/** D-045 fixture: deploy-x with a PR head H0, then the tip moves and the PR syncs it in (a clean merge H1). */
function syncFixture(T) {
  const W = path.join(T, "w");
  const g = (...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: W, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true }); fs.writeFileSync(path.join(W, rel), text); };
  fs.mkdirSync(W);
  g("init", "-q", "-b", "deploy-x");
  write("docs/a.md", "a\n"); write(D("b"), "b\n"); g("add", "-A"); g("commit", "-q", "-m", "base");
  g("checkout", "-q", "-b", "pr"); write("docs/a.md", "pr\n"); g("commit", "-q", "-am", "the PR");
  const h0 = g("rev-parse", "HEAD");
  const tipMove = (file, text, msg) => { g("checkout", "-q", "deploy-x"); write(file, text); g("commit", "-q", "-am", msg); const t = g("rev-parse", "HEAD"); g("update-ref", "refs/remotes/origin/deploy-x", t); g("checkout", "-q", "pr"); return t; };
  const sync = () => { g("merge", "-q", "--no-ff", "-m", "sync", "deploy-x"); return g("rev-parse", "HEAD"); };
  return { W, g, write, h0, tipMove, sync };
}

test("D-045 cleanTipSync: only a two-parent, conflict-free merge of a deploy first-parent commit with no hand edit qualifies", () => {
  const T = scratch("merge-gate-credit-");
  try {
    const f = syncFixture(T);
    const t1 = f.tipMove(D("b"), "b2\n", "tip 1");
    const h1 = f.sync();
    const fp = () => new Set(f.g("rev-list", "--first-parent", "refs/remotes/origin/deploy-x").split("\n"));
    assert.deepEqual(cleanTipSync({ cwd: f.W, sha: h1, firstParents: fp() }), { ok: true, parent: f.h0, tip: t1 });
    assert.equal(cleanTipSync({ cwd: f.W, sha: f.h0, firstParents: fp() }).ok, false, "a plain commit is no sync");
    // A hand edit folded into the merge commit: the tree is not the clean merge's.
    f.g("reset", "-q", "--hard", f.h0); f.tipMove(D("b"), "b3\n", "tip 2"); f.g("merge", "-q", "--no-ff", "--no-commit", "deploy-x");
    f.write(D("c"), "hand\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "sync + edit");
    const edited = cleanTipSync({ cwd: f.W, sha: f.g("rev-parse", "HEAD"), firstParents: fp() });
    assert.deepEqual([edited.ok, edited.kind], [false, "edited"], edited.why);
    // A conflict resolved by hand.
    f.g("reset", "-q", "--hard", f.h0); f.tipMove("docs/a.md", "tip-a\n", "tip edits the PR's line");
    // A conflicting merge exits 1; it needs an identity too (a runner has none), or it stops before MERGE_HEAD.
    const conflicted = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "deploy-x"], { cwd: f.W, encoding: "utf8" });
    assert.equal(conflicted.status, 1, conflicted.stderr);
    assert.equal(spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: f.W }).status, 0, "the merge is in progress");
    f.write("docs/a.md", "resolved\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "resolve the conflict by hand");
    const resolved = cleanTipSync({ cwd: f.W, sha: f.g("rev-parse", "HEAD"), firstParents: fp() });
    assert.deepEqual([resolved.ok, resolved.kind], [false, "conflict"], resolved.why);
    // A merge of a branch that is not on the deploy branch's first-parent line.
    f.g("reset", "-q", "--hard", f.h0); f.g("checkout", "-q", "-b", "side", `${f.h0}~1`); f.write(D("d"), "d\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "side");
    f.g("checkout", "-q", "pr"); f.g("merge", "-q", "--no-ff", "-m", "merge side", "side");
    assert.equal(cleanTipSync({ cwd: f.W, sha: f.g("rev-parse", "HEAD"), firstParents: fp() }).kind, "off-deploy");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("D-045 creditPriorCi: a clean sync credits a green prior head; red, a hand edit or the chain cap give no credit; a chain walks pending hops", () => {
  const T = scratch("merge-gate-credit-");
  try {
    const f = syncFixture(T);
    f.tipMove(D("b"), "b2\n", "tip 1"); const h1 = f.sync();
    f.tipMove(D("b"), "b3\n", "tip 2"); const h2 = f.sync();
    const green = { verdict: { ok: true, evidence: "CI success (check-run 9)" }, run: { id: 90, created_at: "2026-11-21T00:00:00Z" } };
    const pending = { verdict: { ok: false, pending: true, evidence: "no CI check-run on the head yet" } };
    const red = { verdict: { ok: false, evidence: "CI failure" } };
    const ciOf = (m) => (sha) => m[sha] || pending;
    const one = creditPriorCi({ cwd: f.W, head: h1, base: "deploy-x", ciOf: ciOf({ [f.h0]: green }) });
    assert.equal(one.credit.sha, f.h0); assert.equal(one.credit.hops.length, 1); assert.equal(one.credit.run.id, 90);
    assert.equal(creditPriorCi({ cwd: f.W, head: h1, base: "deploy-x", ciOf: ciOf({ [f.h0]: red }) }).kind, "red", "a red prior head is never credited");
    const chain = creditPriorCi({ cwd: f.W, head: h2, base: "deploy-x", ciOf: ciOf({ [f.h0]: green }) });
    assert.deepEqual([chain.credit.sha, chain.credit.hops.length], [f.h0, 2], "H2 → H1 (pending) → H0 (green)");
    assert.equal(creditPriorCi({ cwd: f.W, head: h2, base: "deploy-x", ciOf: ciOf({ [h1]: red, [f.h0]: green }) }).kind, "red", "a red hop ends the walk");
    assert.equal(creditPriorCi({ cwd: f.W, head: h2, base: "deploy-x", max: 1, ciOf: ciOf({ [f.h0]: green }) }).kind, "cap", "the cap");
    assert.equal(CREDIT_CHAIN_MAX, 5);
    // A hand edit on top of the sync chain voids it.
    f.write(D("e"), "e\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "hand edit");
    assert.equal(creditPriorCi({ cwd: f.W, head: f.g("rev-parse", "HEAD"), base: "deploy-x", ciOf: ciOf({ [f.h0]: green }) }).kind, "not-merge");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("D-045 evaluate: a missing head CI takes the credit and the retest runs against the credited head; a red head CI is never credited; the summary names the credit", () => {
  const f = fakes();
  const H0 = "c".repeat(40), run0 = { id: 600, created_at: "2026-11-02T08:00:00Z" };
  const asked = [];
  const credit = (a) => { asked.push(a.head); return { credit: { sha: H0, run: run0, hops: [{}], evidence: "CI success (check-run 61)" } }; };
  f.checks.splice(1, 1); // no CI on the head yet
  const v = evaluate({ pr: 7, ...f.deps, credit });
  assert.equal(v.ok, true, JSON.stringify(v.rows));
  assert.equal(v.rows.ci.credited, H0);
  assert.deepEqual([f.calls.at(-1).credited, f.calls.at(-1).ciAt], [H0, run0.created_at], "the retest compares against the credited run");
  assert.deepEqual(rowLines(v).at(-1).split(" ").filter((w) => w.startsWith("credited=")), [`credited=${H0}`], "the summary names the credited head for land.yml post and a human");
  assert.ok(evaluate({ pr: 7, ...f.deps, credit, trusted: true }).ok, "the trusted rows credit too (land.yml post re-reads the credited head's CI)");
  const none = evaluate({ pr: 7, ...f.deps, credit: () => ({ none: "x is not a two-parent merge" }) });
  assert.deepEqual([none.waiting, none.rows.ci.credited], [true, undefined], "no credit: the row still waits for the head's own CI");
  f.checks.push(workflowCheck(f.runs[0], { conclusion: "failure" }));
  asked.length = 0;
  assert.deepEqual(ROWS.filter((k) => !evaluate({ pr: 7, ...f.deps, credit }).rows[k].ok), ["ci", "retest"]);
  assert.deepEqual(asked, [], "a finished red CI on the head is evidence: no credit is asked");
});

test("D-045 evaluate: on a credited head with no run of its own, the config and retest rows resolve against the credited run, not WAIT", () => {
  const f = fakes();
  const H0 = "c".repeat(40), run0 = { id: 600, created_at: "2026-11-02T08:00:00Z" };
  const credit = () => ({ credit: { sha: H0, run: run0, hops: [{}], evidence: "CI success (check-run 61)" } });
  f.checks.splice(1, 1);
  f.prRuns.splice(0, f.prRuns.length, { head_sha: H0, created_at: "2026-11-02T08:00:00Z", pull_requests: [{ number: 7 }] });
  // A routine config path (dispatch.yml), Bryce's config-ok after H0's run; the sync left the PR's own diff alone.
  const own = { filename: ".github/workflows/dispatch.yml", status: "modified", sha: "d1", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" };
  f.files.push({ filename: own.filename });
  f.pull.labels = [{ name: "config-ok" }]; f.events.push(ev("config-ok", "2026-11-02T09:00:00Z"));
  const request = (p) => {
    if (p === `compare/deploy-x...${H0}` || p === `compare/deploy-x...${HEAD}`) return { json: { files: [own] } };
    if (p === `git/trees/${H0}?recursive=1` || p === `git/trees/${HEAD}?recursive=1`) return { json: { tree: [{ path: own.filename, mode: "100644" }] } };
    return f.deps.request(p);
  };
  const v = evaluate({ pr: 7, ...f.deps, request, credit });
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), [], JSON.stringify(v.rows));
  assert.equal(v.rows.config.pending, undefined, "config resolved, not waiting on the head's own run");
  assert.equal(f.calls.at(-1).ciAt, run0.created_at, "the retest window opens at the credited run");
  // Without the credit, the same head waits on both rows.
  const plain = evaluate({ pr: 7, ...f.deps, request });
  assert.deepEqual(ROWS.filter((k) => plain.rows[k].pending), ["ci", "config", "retest"]);
});

test("D-045 retest: a credited head is never skipped, and a red re-test refuses", () => {
  const T = scratch("merge-gate-credit-");
  try {
    const f = syncFixture(T);
    f.write(U("x"), "// x\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "PR test");
    const h0 = f.g("rev-parse", "HEAD");
    f.g("checkout", "-q", "deploy-x"); f.write(U("y"), "// y\n"); f.g("add", "-A"); f.g("commit", "-q", "-m", "tip test");
    const tip = f.g("rev-parse", "HEAD"); f.g("checkout", "-q", "pr"); const h1 = f.sync();
    // The PR side reaches the tip's test (#8389: a tip-only touched test is re-tested only where the PR selects it).
    const select = (paths) => ({ files: [...new Set(paths.flatMap((p) => (p === U("x") ? [p, U("y")] : p.startsWith("tests/unit/") ? [p] : [])))].sort(), reason: "matched" });
    const ran = [];
    const run = (cmd, argv) => { ran.push(argv); return { status: 0, stdout: "", stderr: "" }; };
    // The CI run is far newer than every tip commit: without a credit the row would skip ("CI tested this combination").
    const ciAt = "2099-01-01T00:00:00Z";
    assert.equal(retestOnMerge({ cwd: f.W, tip, head: h1, ciAt, run, select, estimate: () => null }).ok, true);
    assert.equal(ran.length, 0, "uncredited, nothing newer than the run: skipped");
    const forced = retestOnMerge({ cwd: f.W, tip, head: h1, ciAt, credited: h0, run, select, estimate: () => null });
    assert.equal(forced.ok, true, forced.evidence);
    assert.deepEqual(ran.map((a) => a.filter((x) => x.startsWith("tests/unit/"))), [[U("x"), U("y")]], "credited: the tip's untested commit is re-tested anyway");
    const redRun = () => ({ status: 1, stdout: `[tooling-fast] FAIL  1/1 ${U("y")} exit=1\n`, stderr: "" });
    assert.equal(retestOnMerge({ cwd: f.W, tip, head: h1, ciAt, credited: h0, run: redRun, select, estimate: () => null }).ok, false, "retest red blocks");
    const empty = retestOnMerge({ cwd: f.W, tip: h0, head: h1, ciAt, credited: h0, run, select, estimate: () => null });
    assert.deepEqual([empty.ok, empty.kind], [false, "nothing"], empty.evidence);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("#8389 #8297 retest: a 600 s suite touched only on the tip is not re-tested for a PR that does not select it, the screen's bound is the row's plan, and a slow suite the PR reaches is refused with a reason, not SIGKILLed", () => {
  const T = scratch("merge-gate-tiponly-");
  const W = path.join(T, "w");
  const at = (iso) => ({ ...cleanEnv(), GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso });
  const git = (env, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: W, encoding: "utf8", env }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true }); fs.writeFileSync(path.join(W, rel), text); };
  const J = (n) => ["js", `${n}.js`].join("/");
  const SLOW = U("slow-full-vm"), MINE = U("mine"), INFRA = ["tools", "manifest.cjs"].join("/");
  // The gate's selection, stubbed: an infra path widens; js/a.js selects MINE; a tests/unit path selects itself.
  const select = (paths) => {
    const files = [...new Set(paths.flatMap((f) => (f === J("a") ? [MINE] : f.startsWith("tests/unit/") ? [f] : [])))].sort();
    return paths.includes(INFRA) ? { files: ["every"], widened: "tools/manifest.cjs forces full suite" } : { files, reason: "matched" };
  };
  // gateEstimate itself on the fixture: every file unmeasured, so a declared timeout past the per-file cap is its cost.
  const estimate = (files) => gateEstimate(files, { root: W, run: (cmd, argv) => ({ status: 0, stdout: JSON.stringify({ ms: 10_000, unmeasured: JSON.parse(argv.at(-1)) }) }) });
  const ran = [];
  const run = (cmd, argv) => { ran.push(argv.slice(4)); return { status: 0, stdout: "", stderr: "" }; };
  try {
    fs.mkdirSync(W);
    git(at("2026-12-03T10:00:00Z"), "init", "-q", "-b", "deploy-x");
    write(J("a"), "// v1\n"); write(MINE, "// v1\n"); write(INFRA, "// v1\n");
    git(at("2026-12-03T10:00:00Z"), "add", "-A"); git(at("2026-12-03T10:00:00Z"), "commit", "-q", "-m", "base");
    git(at("2026-12-03T10:10:00Z"), "checkout", "-q", "-b", "pr");
    write(J("a"), "// the PR\n"); write(MINE, "// the PR\n");
    git(at("2026-12-03T10:10:00Z"), "commit", "-q", "-am", "the PR");
    const head = git(undefined, "rev-parse", "HEAD");
    git(undefined, "checkout", "-q", "deploy-x");
    // #8390's shape, after the PR's CI run: the tip adds a gate-only suite declaring 600 s, plus an infra path (widens).
    write(SLOW, "test('full field', { timeout: 600_000 }, () => {});\n"); write(INFRA, "// v2\n");
    git(at("2026-12-03T11:37:00Z"), "add", "-A"); git(at("2026-12-03T11:37:00Z"), "commit", "-q", "-m", "#8390");
    const tip = git(undefined, "rev-parse", "HEAD");
    const ciAt = "2026-12-03T11:00:00Z";
    const t = newerTipPaths({ cwd: W, tip, head, ciAt });
    assert.deepEqual(t.newer, [SLOW, INFRA].sort());
    const exists = (f) => fs.existsSync(path.join(W, f));
    assert.ok(estimate([SLOW]) >= 600_000, "the 600 s suite alone passes the line (gateEstimate's declared-timeout rule)");
    // (1) The row: the tip-only suite is not in the plan; the PR's own touched test runs, estimated small.
    const plan = retestSelect({ newer: t.newer, pr: t.pr, select, exists });
    assert.equal(plan.widened, true);
    assert.deepEqual(plan.files, [MINE], "the tip's 600 s suite stays out: the PR side does not select it");
    const row = retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate });
    assert.equal(row.ok, true, row.evidence);
    assert.deepEqual(ran, [[MINE]]);
    // (2) The screen's bound is the row's plan, file for file, and under the line.
    const bound = retestBound(t.pr, { newer: t.newer, select, estimate, exists });
    assert.deepEqual(bound.files, plan.files);
    assert.ok(bound.ms <= RETEST_REFUSE_MS, `bound ${bound.ms}`);
    // A PR that DOES reach the slow suite (its own selection names it): planned, and the widened row refuses it for
    // breadth with the declared timeout as its reason (before: unestimated, then SIGKILLed at 300 s); the bound agrees.
    const reaches = (paths) => (paths.includes(J("a")) && !paths.includes(INFRA) ? { files: [MINE, SLOW], reason: "matched" } : select(paths));
    ran.length = 0;
    const slowRow = retestOnMerge({ cwd: W, tip, head, ciAt, run, select: reaches, estimate });
    assert.deepEqual([slowRow.ok, slowRow.broad, ran.length], [false, true, 0], slowRow.evidence);
    assert.equal(slowRow.evidence, `1 tip merge(s) since the CI run (${tip.slice(0, 8)}); the re-test would run 2 unit file(s) (the touched tests/unit files (the selection widened: tools/manifest.cjs forces full suite)), measured ~600 s at --jobs=3, over the 420 s cap — too broad to re-test at merge: sync-pr.mjs and push, so a fresh CI run tests this combination`);
    const slowBound = retestBound(t.pr, { newer: t.newer, select: reaches, estimate, exists });
    assert.deepEqual(slowBound.files, [MINE, SLOW].sort());
    assert.equal(slowBound.ms > RETEST_REFUSE_MS, !!slowRow.broad, "the screen refuses exactly what the row refuses");
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

// ---- trains as default (Bryce 2026-11-25 ~18:28Z): train #6671 re-gated 3× in 15 min, never arming, while solo merges
// kept moving the tip. While a train is in flight a passing non-train PR waits (pending) and boards the next train.
const trainPR = (o = {}) => ({ number: 6671, state: "open", draft: false, head: { sha: TIP_B, ref: "train/20261125-1734", repo: { full_name: "o/r" } },
  labels: [{ name: "land" }, { name: "train" }], ...o });

test("land.yml post (trains as default): a passing PR waits pending for the open train, no arm and no retry; exemptions arm", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const go = (extra = {}, e = env) => runStep(post.run, { ...e, ...extra }, files);
  const posted = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  let r = go({ FAKE_ARM_BOARD: JSON.stringify([trainPR()]) });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(posted(r).map((b) => [b.state, b.description]), [["pending", "= merge-gate waiting — a train is in flight; this PR boards the next train"]], "the text resolve parks with: no train number to go stale");
  const flight = (x) => x.stdout.split("\n").filter((l) => l.endsWith(" in flight"));
  assert.deepEqual(flight(r), ["PR #7: train #6671 in flight"], "the log still names the train");
  assert.equal(r.out.arm, "", "not armed: it is the next train's car");
  assert.equal(r.out.retry, "[]", "no immediate re-gate: the train's merge or close re-gates it");
  const armed = (x, why) => { assert.equal(x.status, 0, x.stderr); assert.equal(posted(x)[0]?.state, "success", why); assert.ok(x.out.arm, why); };
  // #6686 finding 1: a stacked train-next/ ref is in flight only while it backs an open `train/` PR (train, no hold):
  // its base is that PR's head (the train under it) or its sha is (its speculative PR, `train` without `land`).
  const SB = "e".repeat(40), SS = "f".repeat(40), stack = JSON.stringify([{ ref: `refs/heads/train-next/${SB}-6531-6532`, object: { sha: SS } }]);
  const spec = (o = {}) => trainPR({ number: 6690, head: { sha: SS, ref: "train/20261125T1900-6531-6532-on6687", repo: { full_name: "o/r" } }, labels: [{ name: "train" }], ...o });
  r = go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify([spec()]) });
  assert.equal(posted(r)[0].description, "= merge-gate waiting — a train is in flight; this PR boards the next train", "backed by its speculative PR; the same train-agnostic text");
  assert.deepEqual(flight(r), ["PR #7: a stacked train (#6531,#6532) in flight"], "named by its cars in the log");
  assert.equal(r.out.arm, "");
  r = go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify([trainPR({ draft: true, head: { sha: SB, ref: "train/20261125-1800", repo: { full_name: "o/r" } } })]) });
  assert.equal(posted(r)[0].state, "pending", "backed by the train under it (here a draft, so the first read did not name it)");
  armed(go({ FAKE_STACKS: stack }), "an orphan ref (no open train PR, its cars not open with `land`) parks nobody");
  // #6692 finding 1, the promote window: train N merged (its PR closed, so nothing open backs the ref), N+1 not yet
  // promoted. The ref still counts while its base is on the deploy branch and every car is open with `land`.
  const cars = [6531, 6532].map((n) => pr7({ number: n, head: { sha: HEAD7, ref: `claude/x-${n}`, repo: { full_name: "o/r" } } }));
  const onTip = (status, open = cars) => go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify(open.map((c) => JSON.parse(c))), FAKE_ARM_COMPARE: JSON.stringify({ status }) });
  r = onTip("ahead");
  assert.deepEqual(posted(r).map((b) => [b.state, b.description]), [["pending", "= merge-gate waiting — a train is in flight; this PR boards the next train"]], "promote window: pending");
  assert.equal(r.calls.filter((c) => c.includes(`/compare/${SB}...${DEPLOY_BRANCH}`)).length, 1, "one compare, of the ref's base against the deploy branch");
  assert.equal(posted(onTip("identical"))[0].state, "pending", "base is the tip itself");
  armed(onTip("diverged"), "a base not on the deploy branch (a closed, unmerged train under it) parks nobody");
  armed(onTip("ahead", cars.slice(0, 1)), "a car of the stack gone (merged, closed or lost `land`): the build restacks; nobody waits on it");
  armed(go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify(cars.map((c) => JSON.parse(c))), FAKE_ARM_COMPARE: "not json" }), "an unreadable compare waits nothing");
  armed(go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify([trainPR({ labels: [{ name: "land" }, { name: "train" }, { name: "hold" }] })]) }), "a held train under another head backs no ref");
  armed(go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify([spec({ labels: [{ name: "train" }, { name: "hold" }] })]) }), "a held speculative PR backs nothing");
  armed(go({ FAKE_STACKS: stack, FAKE_ARM_BOARD: JSON.stringify([spec({ head: { sha: SS, ref: "train/x", repo: { full_name: "fork/r" } } })]) }), "a fork's train/ PR backs nothing");
  armed(go({ FAKE_STACKS: JSON.stringify([{ ref: "refs/heads/train-next/abc-6531-6532", object: { sha: "0".repeat(40) } }]), FAKE_ARM_BOARD: JSON.stringify([spec()]) }), "an unparsable ref with an unknown sha backs nothing");
  // Exemptions and non-trains: each arms exactly as before.
  armed(go({ FAKE_ARM_BOARD: "[]" }), "no train open and no readable CI completion time: arms, as before (#7047 pins the train-first lane)");
  armed(go({ FAKE_ARM_BOARD: "not json" }), "an unreadable train list waits nothing; arm re-checks the queue");
  armed(go({ FAKE_ARM_BOARD: JSON.stringify([trainPR(), { ...trainPR({ number: 7 }) }]), FAKE_PR: pr7({ head: { sha: HEAD7, ref: "train/20261125-1800" } }), FAKE_RUNS: postRuns({}, "train/20261125-1800") }), "the train PR itself");
  const fixer = { ...env, TRUSTED: JSON.stringify([{ ...JSON.parse(env.TRUSTED)[0], fixer: true }]) };
  armed(go({ FAKE_ARM_BOARD: JSON.stringify([trainPR()]) }, fixer), "the red-tip fixer (trusted-rows fixer) still goes solo");
  for (const [why, t] of [["held train", trainPR({ labels: [{ name: "land" }, { name: "train" }, { name: "hold" }] })], ["draft train", trainPR({ draft: true })],
    ["train without `land`", trainPR({ labels: [{ name: "train" }] })], ["a fork's train/ ref", trainPR({ head: { sha: TIP_B, ref: "train/x", repo: { full_name: "fork/r" } } })],
    ["a train/ ref without the `train` label", trainPR({ labels: [{ name: "land" }] })]]) armed(go({ FAKE_ARM_BOARD: JSON.stringify([t]) }), why);
});

// #7047 (#6913 phase 2, TRAIN FIRST): the three arm cases. The first commit of #7047 pinned the tip: the fixer armed and a
// PR waited for a train in flight (#6686), but with no train open a pass armed at once. Now it boards the next train and
// kicks its build; it arms alone only after TRAIN_IDLE_MIN with no train open while green, or as the red-tip fixer.
test("#7047 arm cases: the fixer arms; no train open boards the next train and kicks its build; the idle fallback arms", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const iso = (minAgo) => new Date(Date.now() - minAgo * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
  const checks = (minAgo) => postChecks({ completed_at: iso(minAgo) });
  const closedTrain = (minAgo, o = {}) => ({ number: 6671, state: "closed", draft: false, closed_at: iso(minAgo), head: { sha: TIP_B, ref: "train/20261125-1734", repo: { full_name: "o/r" } },
    labels: [{ name: "land" }, { name: "train" }], ...o });
  // The head's `gate` statuses, newest first; waited(m) is a "no train open" post m minutes ago (this run's own URL,
  // so write_gate posts over it).
  const gateSt = (minAgo, description) => ({ context: "gate", state: "pending", description, created_at: iso(minAgo),
    creator: { login: "github-actions[bot]" }, target_url: "https://github.com/o/r/actions/runs/1" });
  const waited = (minAgo) => gateSt(minAgo, "= merge-gate waiting — no train open; this PR boards the next train (arms alone in 60 min)");
  const statuses = (...rows) => ({ FAKE_STATUSES: JSON.stringify(rows) });
  const go = (extra = {}, e = env) => runStep(post.run, { ...e, TRAIN_IDLE_MIN: String(LAND.env.TRAIN_IDLE_MIN), FAKE_ARM_BOARD: "[]", ...extra }, files);
  const posted = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  const verdict = (r) => { assert.equal(r.status, 0, r.stderr); return [posted(r)[0]?.state, Boolean(r.out.arm), r.out.kick]; };
  const waiting = (n) => `= merge-gate waiting — no train open; this PR boards the next train (arms alone in ${n} min)`;
  assert.equal(Number(LAND.env.TRAIN_IDLE_MIN), TRAIN_IDLE_MIN, "land.yml and merge-train.mjs agree");
  assert.equal(TRAIN_IDLE_MIN, 60, "Bryce's 60 min (2026-12-01 ~04:36Z; 20 in #6913 \"A\" fired before a train screen could build)");
  // 1. boards: green 5 min, no train ever closed, never told to wait: the clock starts now.
  let r = go({ FAKE_CHECKS: checks(5) });
  assert.deepEqual(verdict(r), ["pending", false, "true"], "no train open: boards the next train, no arm, kicks the build");
  assert.equal(posted(r)[0].description, waiting(60));
  assert.equal(r.out.retry, "[]", "no immediate re-gate: the sweep re-gates the pending for the fallback");
  assert.ok(r.calls.some((c) => c.includes("pulls -f state=closed")), "the newest train close is read");
  assert.ok(r.calls.some((c) => c.includes(`commits/${HEAD7}/statuses?per_page=100&page=1`)), "the head's statuses are read for the first wait");
  // train-idle-clock (2026-12-01, a backlog armed alone one by one and voided the train screen): the clock starts at
  // the FIRST "no train open" status on this head, not at CI green. (a) green 3 h, last train 2 h, never told: waits 60.
  r = go({ FAKE_CHECKS: checks(180), FAKE_CLOSED_TRAINS: JSON.stringify([closedTrain(120)]) });
  assert.deepEqual(verdict(r), ["pending", false, "true"], "(a) a backlog car green for hours, never told to wait: boards the train");
  assert.equal(posted(r)[0].description, waiting(60), "(a) IDLE_LEFT = TRAIN_IDLE_MIN");
  // (b) its first "no train open" status 61 min old: arms alone (the oldest such status counts; others are ignored).
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(180), FAKE_CLOSED_TRAINS: JSON.stringify([closedTrain(120)]),
    ...statuses(waited(6), gateSt(8, "= merge-gate waiting — train #6671 in flight; this PR boards the next train"), waited(61), { ...waited(70), context: "ci" }) })),
  ["success", true, "false"], "(b) first told to wait 61 min ago: arms alone");
  r = go({ FAKE_CHECKS: checks(180), ...statuses(waited(6), gateSt(30, "= merge-gate waiting — train #6671 in flight; this PR boards the next train")) });
  assert.equal(posted(r)[0].description, waiting(54), "only a `gate` \"no train open\" status starts the clock");
  // 2. idle fallback: told to wait 65 min ago and no train closed within 60 min — (c) a train closed since restarts it.
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(65), ...statuses(waited(65)) })), ["success", true, "false"], "green and waiting 65 min, no train ever: arms alone");
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(65), ...statuses(waited(65)), FAKE_CLOSED_TRAINS: JSON.stringify([closedTrain(80)]) })), ["success", true, "false"], "the last train closed 80 min ago: idle");
  r = go({ FAKE_CHECKS: checks(65), ...statuses(waited(65)), FAKE_CLOSED_TRAINS: JSON.stringify([closedTrain(80), closedTrain(10, { number: 6680 })]) });
  assert.deepEqual(verdict(r), ["pending", false, "true"], "(c) a train closed 10 min ago, after the first wait: not idle yet");
  assert.equal(posted(r)[0].description, waiting(50));
  r = go({ FAKE_CHECKS: checks(5), ...statuses(waited(65)) });
  assert.equal(posted(r)[0].description, waiting(55), "CI green after the first wait (a re-run on this head): the clock runs from green");
  for (const [why, t] of [["a speculative stacked PR (no `land`)", closedTrain(10, { labels: [{ name: "train" }] })], ["a fork's train/ ref", closedTrain(10, { head: { sha: TIP_B, ref: "train/x", repo: { full_name: "fork/r" } } })],
    ["a non-train PR", closedTrain(10, { head: { sha: TIP_B, ref: "claude/x", repo: { full_name: "o/r" } } })]]) {
    assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(65), ...statuses(waited(65)), FAKE_CLOSED_TRAINS: JSON.stringify([t]) })), ["success", true, "false"], `${why} is no train: idle`);
  }
  // Unreadable reads arm, as before (no veto is added on a read failure).
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(5), FAKE_CLOSED_TRAINS: "not json" })), ["success", true, "false"], "unreadable train list");
  assert.deepEqual(verdict(go()), ["success", true, "false"], "no CI completion time");
  // 3. the fixer and a train PR never wait.
  const fixer = { ...env, TRUSTED: JSON.stringify([{ ...JSON.parse(env.TRUSTED)[0], fixer: true }]) };
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(5) }, fixer)), ["success", true, "false"], "fixer: arms alone");
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(5), FAKE_PR: pr7({ head: { sha: HEAD7, ref: "train/20261125-1800" } }), FAKE_RUNS: postRuns({}, "train/20261125-1800") })), ["success", true, "false"], "a train PR itself");
  // A train in flight still wins (#6686): the PR waits for that train and kicks nothing.
  assert.deepEqual(verdict(go({ FAKE_CHECKS: checks(5), FAKE_ARM_BOARD: JSON.stringify([trainPR()]) })), ["pending", false, "false"], "train in flight: boards it, no kick");
});

// research-ci row 4 (#8583, A1): a car whose selected legs were deferred (D-061, `ci=TRAIN`) lands only as a train car,
// so its post KICKs the train build at once when no train is in flight. Before: no kick, and the car waited for the
// 30-min sweep (and then for a second car).
test("research-ci row 4: a ci=TRAIN wait kicks the train build when no train is in flight; a train in flight or a plain WAIT does not", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const line = (ci) => `= merge-gate waiting — open=ok hold=ok plan=ok ci=${ci} config=ok raise=ok gen=ok ratchets=ok retest=WAIT pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const go = (ci, extra = {}) => runStep(post.run, { ...env, TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 3, line: line(ci), tip: TIP_A }]),
    FAKE_ARM_BOARD: "[]", ...extra }, files);
  const posted = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  let r = go("TRAIN");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.kick, "true", "deferred to the train, no train open: the build starts now");
  assert.equal(r.out.arm, "", "never armed alone");
  assert.equal(r.out.retry, "[]", "no retry: only a train ends a deferral");
  assert.equal(posted(r)[0]?.state, "pending");
  r = go("TRAIN", { FAKE_ARM_BOARD: JSON.stringify([trainPR()]) });
  assert.equal(r.out.kick, "false", "a train in flight: the car boards the next one, nothing to kick");
  r = go("WAIT", { FAKE_CHECKS: JSON.stringify({ check_runs: [] }) });
  assert.equal(r.out.kick, "false", "a CI wait is not a train wait");
});

// #9340 row G: a train whose CI is red waited for the 30-min sweep before the build closed it (#9295: CI red 05:55:46,
// closed 06:05:02). post now KICKs the build on a train PR's ci=FAIL refusal; a car's red, or a train refused on
// another row, kicks nothing.
test("#9340 row G: post on a train PR refused for a red CI kicks the train build; a red car or a non-CI refusal does not", () => {
  const { env, files } = postFixture();
  const post = LAND.jobs.post.steps.find(s => s.id === "post");
  const line = (ci, plan = "ok") => `= merge-gate refused — open=ok hold=ok plan=${plan} ci=${ci} config=ok raise=ok pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const go = (l, pr) => runStep(post.run, { ...env, TRUSTED: JSON.stringify([{ number: 7, head: HEAD7, code: 2, line: l, tip: TIP_A }]),
    FAKE_ARM_BOARD: "[]", FAKE_PR: pr }, files);
  const train = pr7({ head: { sha: HEAD7, ref: "train/20261208T0545-9" } });
  let r = go(line("FAIL"), train);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.kick, "true", "a red train: the build starts now and closes it");
  assert.equal(r.out.red, "7", "the kick names the red train, so it never defers");
  assert.equal(r.out.arm, "", "never armed");
  r = go(line("FAIL"), pr7());
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.kick, "false", "a red car is the car's own work");
  assert.equal(r.out.red, "");
  r = go(line("ok", "FAIL"), train);
  assert.equal(r.out.kick, "false", "a train refused on another row: CI is not red");
  assert.equal(r.out.red, "");
});

// #9340 row G: a train whose guard, node, sweep or lint job fails mid-run kicks the build from ci.yml itself, so
// fail-fast closes it while the rest of its CI still runs (before: the next cron or sweep, 6.4-24.2 min after the first
// failure). The watch needs no job, so the slowest guard shard never delays it (#9295: shards ended 05:49-05:55).
test("#9340 row G: the red-train watch runs only on a same-repo train PR, from the deploy branch's code, and never reds CI", () => {
  // Its own workflow since 2026-12-08: as a ci.yml job its actions: write made pages.yml's call of ci.yml a
  // startup_failure (runs 48098914892, 48102138715; workflow-lint-call-permissions.test.mjs pins the class).
  const CI = parseYAML(ciWorkflow);
  assert.equal(CI.jobs["train-red-watch"], undefined, "never back in ci.yml: pages.yml calls ci.yml with a read-only token");
  assert.ok(!CI.jobs["ci-verdict"].needs.includes("train-red-watch"));
  const WATCH = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/train-red-watch.yml"), "utf8"));
  // #13184 D5: the train's own CI run starts it; a car's CI (234 skipped runs/24 h as a pull_request listener) starts nothing.
  assert.deepEqual(WATCH.on, { workflow_run: { workflows: ["CI"], types: ["requested"], branches: ["train/**"] } }, "starts with the train's CI run");
  assert.deepEqual(WATCH.permissions, {}, "the workflow token grants nothing; the job asks for its own");
  const job = WATCH.jobs["train-red-watch"];
  assert.equal(job.needs, undefined, "starts at once");
  assert.deepEqual(job.permissions, { contents: "read", actions: "write", "pull-requests": "read" }, "reads its run's jobs and the train's state, sends the dispatch and its run's cancel");
  const co = job.steps.find((st) => String(st.uses || "").startsWith("actions/checkout@"));
  assert.equal(co.with.ref, "claude/f1-game-project-26h3ng", "the deploy branch's script, never the train head's code beside actions: write");
  assert.equal(co.with["persist-credentials"], false);
  // The sparse checkout must hold every relative import of the script (the tip moved it onto tools/lib/gh-cli.mjs).
  const sparse = String(co.with["sparse-checkout"] || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const src = fs.readFileSync(path.join(ROOT, "tools/ci/leg-early-exit.mjs"), "utf8");
  for (const [, rel] of src.matchAll(/^import [^"]*"(\.{1,2}\/[^"]+)"/gm)) {
    const dep = path.posix.normalize(path.posix.join("tools/ci", rel));
    assert.ok(sparse.some((d) => dep.startsWith(`${d}/`)), `sparse-checkout ${JSON.stringify(sparse)} misses ${dep}`);
  }
  const watch = job.steps.find((st) => /leg-early-exit\.mjs --watch "\$PR"/.test(st.run || ""));
  assert.ok(watch, "the watch step");
  assert.equal(watch["continue-on-error"], true, "advisory: never reds CI");
  assert.equal(watch.env.PR, "${{ github.event.workflow_run.pull_requests[0].number }}");
  assert.equal(watch.env.HEAD_SHA, "${{ github.event.workflow_run.head_sha }}", "finds the train's ci.yml run by its head");
  const on = ({ ref = "train/20261208T0545-9", repo = "brycejmurrin/f1-game", event = "pull_request" } = {}) =>
    Boolean(evalTemplate(job.if, { github: { event_name: "workflow_run", repository: "brycejmurrin/f1-game",
      event: { workflow_run: { event, head_branch: ref, head_repository: { full_name: repo } } } } }));
  assert.equal(on(), true, "a same-repo train PR is watched");
  assert.equal(on({ ref: "claude/x" }), false, "a car's red is the car's own");
  assert.equal(on({ repo: "someone/fork" }), false, "never a fork's head");
  assert.equal(on({ event: "push" }), false, "only a train PR's CI run");
  const red = { event_name: "workflow_dispatch", ref: `refs/heads/${DEPLOY_BRANCH}`, event: { inputs: { stale: "true", red: "9" } } };
  assert.equal(!!ghExpr(LAND.jobs.train.if, { ...red, needs: { kick_defer: { outputs: {} } } }), true, "the red kick builds the train");
  assert.equal(ghExpr(LAND.concurrency.group, red), "land-red-train", "a plain kick never replaces a pending red kick");
});

test("#7047 (#6913 phase 3): post's kick dispatches the train build at once (stale sweep: train-screen + train); no kick, no build", () => {
  const run = LAND.jobs.retry.steps.at(-1).run;
  const needs = (o) => ({ needs: { resolve: { result: "success", outputs: { kick: "false" } }, post: { outputs: { retry: "[]", kick: "false", ...o } }, arm: { outputs: { retry: "" } } } });
  assert.equal(ghExpr(LAND.jobs.retry.if, needs({ kick: "true" })), true, "a kick alone starts the retry job");
  assert.equal(ghExpr(LAND.jobs.retry.if, needs({})), false);
  const go = (kick, asked = []) => runStep(run, { ATTEMPT: "0", POST_RETRY: JSON.stringify(asked), ARM_RETRY: "", KICK: kick, FAKE_WRAPPER_CHECKS: "null" });
  const posts = (r) => r.calls.filter((c) => c.includes("--method POST"));
  let r = go("true");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(posts(r), [`gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[stale]=true`]);
  assert.equal(r.calls.some((c) => c.includes("graphql")), false, "nothing to re-gate: the land queue is not read");
  assert.equal(ghExpr(LAND["run-name"], { event_name: "workflow_dispatch", event: { inputs: { stale: "true" } } }), "Land stale sweep", "the title the sweep's retry budget skips");
  for (const job of ["train-screen", "train"]) {
    assert.equal(!!ghExpr(LAND.jobs[job].if, { event_name: "workflow_dispatch", ref: `refs/heads/${DEPLOY_BRANCH}`, event: { inputs: { stale: "true" } } }), true, `${job} runs on the kick`);
  }
  assert.equal(ghExpr(LAND.concurrency.group, { event_name: "workflow_dispatch", event: { inputs: { stale: "true" } } }), "land-stale-sweep", "kicks share one pending slot with each other, never with the push and cron train runs (#9184 row 5)");
  r = runStep(run, { ATTEMPT: "0", POST_RETRY: "[]", ARM_RETRY: "", KICK: "true", RED: "9", FAKE_WRAPPER_CHECKS: "null" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(posts(r), [`gh api --method POST repos/o/r/actions/workflows/land.yml/dispatches -f ref=${DEPLOY_BRANCH} -f inputs[stale]=true -f inputs[red]=9`], "a red train's kick names it (row G, #9340)");
  assert.equal(LAND.jobs.retry.steps.at(-1).env.RED, "${{ needs.post.outputs.red }}");
  r = go("false");
  assert.deepEqual(posts(r), [], "no kick, nothing asked: no dispatch");
  r = go("true", [{ number: 7, head: HEAD7 }]);
  assert.equal(posts(r).length, 2, "a kick and a re-gate both go out");
});

// #9184 row 3a (#9104: 12 of 30 cars waited over 2 h): a car that moves aboard the open train made it stale, yet the
// train waited for its own CI before the build closed it. resolve now kicks the build at once (retry's stale sweep).
test("#9184 row 3a: a push to, or `land` lost by, a car the open train lists kicks the train build at once; an unchanged or unlisted car does not", () => {
  const pick = LAND.jobs.resolve.steps.find(s => s.id === "pick").run;
  const OLD = "d".repeat(40);
  const train = (cars, o = {}) => ({ number: 90, draft: false, head: { ref: "train/20261208T0100-7", sha: TIP_B, repo: { full_name: "o/r" } },
    labels: [{ name: "train" }, { name: "land" }], body: `## Cars\n<!-- merge-train ${JSON.stringify({ cars })} -->\n`, ...o });
  const go = (board, pr = {}, extra = {}) => runStep(pick, { EVENT: "pull_request_target", ACTION: "synchronize", PR_NUMBER: "7", FAKE_PR: pr7(pr),
    FAKE_ARM_BOARD: JSON.stringify(board), GITHUB_EVENT_PATH: "missing.json", ...extra });
  let r = go([train([{ pr: 7, head: OLD }, { pr: 8, head: TIP_A }])]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.kick, "true", "the car's head moved under train #90: build now");
  r = go([train([{ pr: 7, head: HEAD7 }])], { labels: [] }, { ACTION: "unlabeled" });
  assert.equal(r.out.kick, "true", "`land` removed from a car: build now");
  for (const [why, board, pr] of [
    ["the car is unchanged", [train([{ pr: 7, head: HEAD7 }])], {}],
    ["the car is not aboard", [train([{ pr: 8, head: OLD }])], {}],
    ["no train is open", [], {}],
    ["a held train is not in flight", [train([{ pr: 7, head: OLD }], { labels: [{ name: "train" }, { name: "land" }, { name: "hold" }] })], {}],
    ["a draft train is not in flight", [train([{ pr: 7, head: OLD }], { draft: true })], {}],
    ["a train PR is no car", [train([{ pr: 7, head: OLD }])], { head: { sha: HEAD7, ref: "train/x" } }],
  ]) {
    r = go(board, pr);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.equal(r.out.kick, "false", why);
  }
  r = go([train([{ pr: 7, head: OLD }])], {}, { GH_ARM_LIST_ERROR: "HTTP 502" });
  assert.equal(r.out.kick, "false", "an unreadable board kicks nothing (the train's own close still catches it)");
  r = runStep(pick, { EVENT: "workflow_dispatch", IN_PR: "7", IN_HEAD: HEAD7, IN_ATTEMPT: "1", FAKE_PR: pr7(), FAKE_ARM_BOARD: JSON.stringify([train([{ pr: 7, head: OLD }])]) });
  assert.equal(r.out.kick, "false", "only a direct PR event: a re-gate dispatch moved nothing");
  // resolve's kick reaches retry with post skipped, and retry's KICK carries either kick.
  const out = (pick, rows) => ({ steps: { pick: { outputs: { kick: pick } }, rows: { outputs: { kick: rows } } } });
  assert.equal(ghExpr(LAND.jobs.resolve.outputs.kick, out("true", "")), "true");
  assert.equal(ghExpr(LAND.jobs.resolve.outputs.kick, out("", "true")), "true");
  assert.equal(ghExpr(LAND.jobs.resolve.outputs.kick, out("false", "")), "false");
  const needs = (rk, pk) => ({ needs: { resolve: { result: "success", outputs: { kick: rk } }, post: { outputs: { kick: pk } }, arm: { outputs: {} } } });
  assert.equal(ghExpr(LAND.jobs.retry.if, needs("true", undefined)), true, "post skipped: resolve's kick alone starts retry");
  assert.equal(ghExpr(LAND.jobs.retry.steps.at(-1).env.KICK, needs("true", undefined)), "true");
  assert.equal(ghExpr(LAND.jobs.retry.steps.at(-1).env.KICK, needs("false", "true")), "true");
  assert.equal(ghExpr(LAND.jobs.retry.steps.at(-1).env.KICK, needs("false", "false")), "false");
});

// #9184 row 7: a `ci=TRAIN` car (D-061) can never arm alone, yet each verdict ran a post job and each sweep re-gated it
// (about 365 retry and sweep dispatches in 48 h). The rows step parks it with the same line post wrote.
test("#9184 row 7: the rows step parks a ci=TRAIN row itself (no land-gate, post, arm or retry job) and kicks only with no train in flight", () => {
  const run = LAND.jobs.resolve.steps.find(s => s.id === "rows").run;
  const AT = "2026-12-08T01:00:00Z";
  const line = (ci) => `= merge-gate waiting — open=ok hold=ok plan=ok ci=${ci} config=ok pr=#7 sha=${HEAD7} tip=${TIP_A}`;
  const gate = (state, description, at) => JSON.stringify([{ context: "gate", state, description, created_at: at }]);
  const go = (extra = {}, ci = "TRAIN") => runStep(`node() { printf '%s\\n' "$FAKE_NODE_OUT"; return 3; }\n${run}`, {
    PRS: JSON.stringify([{ number: 7, head: HEAD7 }]), VALIDATED_TIP: "", POSTONLY: "[]", AT, FAKE_NODE_OUT: line(ci), FAKE_ARM_BOARD: "[]", ...extra });
  const posted = (r) => r.calls.filter((c) => c.startsWith("body ")).map((c) => JSON.parse(c.slice(5)));
  let r = go();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([r.out.rows, r.out.gated, r.out.parked, r.out.settled, r.out.kick], ["[]", "[]", "[7]", "true", "true"], "no train in flight: parked, and the build is kicked");
  assert.deepEqual(posted(r), [{ state: "pending", context: "gate", description: [...line("TRAIN")].slice(0, 140).join(""), target_url: "https://github.com/o/r/actions/runs/1" }], "post's own text, cut to 140 as write_gate cuts it");
  assert.equal(trainOnlyGate(posted(r)[0].description), true, "merge-train still counts the car a train-only orphan");
  r = go({ FAKE_ARM_BOARD: JSON.stringify([trainPR()]) });
  assert.deepEqual([r.out.parked, r.out.kick], ["[7]", "false"], "a train in flight: parked, nothing to kick");
  r = go({ FAKE_STATUSES: gate("pending", [...line("TRAIN")].slice(0, 140).join(""), "2026-12-08T00:30:00Z") });
  assert.deepEqual([r.out.parked, posted(r).length], ["[7]", 0], "already parked: no status write");
  for (const [why, extra, ci] of [
    ["an armed or train PR goes to post", { POSTONLY: "[7]" }],
    ["a newer gate is post's to judge", { FAKE_STATUSES: gate("success", "= merge-gate passed", "2026-12-08T01:00:30Z") }],
    ["an unreadable board leaves it to post", { GH_ARM_LIST_ERROR: "HTTP 502" }],
    ["a failed write leaves it to post", { GH_POST_RC: "1" }],
    ["a CI wait is not a train wait", {}, "WAIT"],
  ]) {
    r = go(extra, ci);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual([JSON.parse(r.out.rows).map((x) => x.number), r.out.parked, r.out.settled], [[7], "[]", "false"], why);
  }
  const post = (o) => ghExpr(LAND.jobs.post.if, { needs: { resolve: { result: "success", outputs: { validated_tip: "", landable: "true", selected: "[]", notasked: "[]", disarm: "[]", ...o } } } });
  assert.equal(post({ settled: "true" }), false, "every row parked: no post job");
  assert.equal(post({ settled: "" }), true, "a failed rows step still reaches post (will retry)");
  assert.equal(post({ settled: "true", notasked: '[{"number":8}]' }), true, "post's other inputs still start it");
});

test("#9184 row 7: the sweep never re-gates a parked ci=TRAIN car; a CI completion its gate already measured starts no gate job", () => {
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const h = "1".repeat(40);
  const TRAIN_LINE = `= merge-gate waiting — open=ok hold=ok plan=ok ci=TRAIN config=ok pr=#7 sha=${h} tip=${TIP_A}`;
  const car = (o = {}) => ({ number: 7, headRefOid: h, headRefName: "claude/x", isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null, ...o });
  const sw = (description, lands = [car()]) => runStep(sweep, { FAKE_LANDS: JSON.stringify(lands), STALE_MAX: "4",
    FAKE_STATUSES: JSON.stringify({ [h]: [{ context: "gate", state: "pending", created_at: "2026-01-01T01:00:00Z", description }] }),
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:30:00Z" }] }) });
  const sent = (r) => r.calls.filter((c) => c.includes("land.yml/dispatches")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1]));
  let r = sw(TRAIN_LINE);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(sent(r), [], "deferred to the train: the build boards it, no re-gate");
  assert.deepEqual(r.stdout.split("\n").filter((l) => l.startsWith("#7:")), ["#7: deferred to the train (ci=TRAIN); the train build boards it"]);
  assert.deepEqual(sent(sw(TRAIN_LINE, [car({ autoMergeRequest: {} })])), [7], "an armed car is re-gated as before");
  assert.deepEqual(sent(sw(TRAIN_LINE.replace("ci=TRAIN", "ci=WAIT"))), [7], "a stale CI wait is re-gated as before");
  // resolve on a CI completion: the gate posted after that run finished already measured it.
  const pick = LAND.jobs.resolve.steps.find(s => s.id === "pick").run;
  const TL = TRAIN_LINE.replace(h, HEAD7);
  const done = (statuses, pr = {}) => runStep(pick, { EVENT: "workflow_run", RUN_NAME: "CI", RUN_CONCLUSION: "success", RUN_BRANCH: "claude/x", RUN_REPO: "o/r",
    RUN_SHA: HEAD7, RUN_DONE: "2026-12-08T01:00:00Z", CANDIDATES: JSON.stringify([{ number: 7, base: { ref: DEPLOY_BRANCH } }]), FAKE_PR: pr7(pr), FAKE_ARM_BOARD: "[]",
    FAKE_STATUSES: JSON.stringify(statuses) });
  const gates = (r) => JSON.parse(r.out.prs).map((p) => p.number);
  r = done([{ context: "gate", state: "pending", description: TL, created_at: "2026-12-08T01:02:00Z" }]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(gates(r), [], "the gate already measured this run: no gate job");
  for (const [why, statuses, pr] of [
    ["a gate older than the run", [{ context: "gate", state: "pending", description: TL, created_at: "2026-12-08T00:58:00Z" }], {}],
    ["a CI wait", [{ context: "gate", state: "pending", description: TL.replace("ci=TRAIN", "ci=WAIT"), created_at: "2026-12-08T01:02:00Z" }], {}],
    ["an armed car", [{ context: "gate", state: "pending", description: TL, created_at: "2026-12-08T01:02:00Z" }], { auto_merge: {} }],
    ["no gate yet", [], {}],
  ]) {
    r = done(statuses, pr);
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual(gates(r), [7], why);
  }
});

test("land.yml resolve trusted rows (trains as default): `fixer` is true only when the base row passed as the red-tip fixer", () => {
  const run = LAND.jobs.resolve.steps.find(s => s.id === "rows").run;
  const go = (base) => {
    const out = [`= gate base: ok ${base}`, `= merge-gate passed — open=ok base=ok pr=#7 sha=${HEAD7} tip=${TIP_A}`].join("\n");
    const r = runStep(`node() { printf '%s\\n' "$FAKE_NODE_OUT"; }\n${run}`, { PRS: JSON.stringify([{ number: 7, head: HEAD7 }]), VALIDATED_TIP: "", FAKE_NODE_OUT: out });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.out.rows)[0].fixer;
  };
  assert.equal(go("the deploy tip is green on code"), false);
  assert.equal(go("tip red on code at bbbbbbbb; `deploy:red` is set and this head contains the red commit bbbbbbbb: its CI ran on top of the red tip, so the ci row is the proof (the fixer)"), true);
  assert.equal(go("tip red; `priority` added by brycejmurrin in person at 2026-11-25T18:00:00Z: this PR may land over the red tip (the fixer)"), true);
});

test("land.yml kick_defer (#9184 row 5): a kick skips its screen and build while a push or cron train run has not screened", () => {
  const job = LAND.jobs.kick_defer;
  const run = job.steps.find((s) => s.id === "pending").run;
  const ev = (event_name, inputs = {}, extra = {}) => ({ event_name, ref: `refs/heads/${DEPLOY_BRANCH}`, event: { inputs, ...extra } });
  assert.equal(ghExpr(job.if, ev("workflow_dispatch", { stale: "true" })), true, "a kick reads the history");
  for (const g of [ev("push"), ev("schedule"), ev("workflow_dispatch", { pr: "7" })]) assert.equal(ghExpr(job.if, g), false, `${g.event_name} never defers`);
  assert.deepEqual(LAND.jobs["train-screen"].needs, "kick_defer");
  assert.deepEqual(LAND.jobs.train.needs, ["kick_defer", "train-screen"]);
  const pages = ev("workflow_run", {}, { workflow_run: { name: "Deploy to GitHub Pages", head_branch: DEPLOY_BRANCH, conclusion: "success" } });
  for (const name of ["train-screen", "train"]) {
    const cond = LAND.jobs[name].if;
    for (const g of [ev("push"), ev("schedule"), ev("workflow_dispatch", { stale: "true" }), pages]) {
      assert.equal(!!ghExpr(cond, { ...g, needs: { kick_defer: { outputs: {} } } }), true, `${name} runs on ${g.event_name} with no defer`);
      assert.equal(!!ghExpr(cond, { ...g, needs: { kick_defer: { outputs: { defer: "true" } } } }), false, `${name} skips on a defer`);
    }
  }
  // A fake gh filtered by the ?status= the step asks for; JOBS maps a run id to its screen job's status.
  const go = (runs, jobs = {}, fail = "") => {
    const fake = `gh() { echo "gh $*" >> "$GH_LOG"; local url=$2 q=""; set -- "\${@:3}"; while [ $# -gt 0 ]; do [ "$1" != --jq ] || q=$2; shift; done;
      [ -z "$FAIL" ] || [[ "$url" != *"$FAIL"* ]] || return 1;
      case "$url" in
        *"/runs?"*) st=$(sed -n 's/.*status=\\([a-z_]*\\).*/\\1/p' <<<"$url"); jq -r "$q" <<<"$(jq -c --arg s "$st" '{workflow_runs: [.[] | select($s == "" or .status == $s)]}' <<<"$RUNS")" ;;
        *"/jobs"*) id=$(sed -n 's#.*/runs/\\([0-9]*\\)/jobs.*#\\1#p' <<<"$url"); jq -r "$q" <<<"$(jq -c --arg i "$id" '{jobs: [{name: "merge train screen", status: (.[$i] // "completed")}]}' <<<"$JOBS")" ;;
      esac; }`;
    const r = runStep(`${fake}\n${run}`, { RUN_ID: "99", RUNS: JSON.stringify(runs), JOBS: JSON.stringify(jobs), FAIL: fail });
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const push = (id, status, event = "push") => ({ id, status, event });
  assert.equal(go([]).out.defer, undefined, "nothing pending: the kick screens");
  assert.equal(go([push(5, "queued")]).out.defer, "true", "a queued push run screens later");
  // ONE RUNS LIST (#9658, #9633 row 5a): one unfiltered runs read, statuses filtered in jq; not one read per status.
  const one = go([push(5, "completed"), push(6, "in_progress"), push(7, "waiting")], { 6: "in_progress" });
  assert.equal(one.out.defer, "true", "a waiting run defers even listed after a running one");
  assert.deepEqual(one.calls.filter((c) => c.includes("/runs?")).map((c) => /status=/.test(c)), [false], "one runs list, no ?status=");
  assert.equal(one.calls.filter((c) => c.includes("/jobs")).length, 0, "a not-started run defers before any jobs read");
  assert.equal(go([push(5, "completed")], { 5: "queued" }).out.defer, undefined, "a completed run never defers");
  assert.equal(go([push(5, "pending", "schedule")]).out.defer, "true", "a pending cron run screens later");
  assert.equal(go([push(99, "queued", "push")]).out.defer, undefined, "its own run never counts");
  // RED TRAIN (row G, #9340): a kick for a red train never defers; no other run closes it sooner.
  const red = runStep(run, { RUN_ID: "99", RED: "9" });
  assert.equal(red.status, 0, red.stderr);
  assert.equal(red.out.defer, undefined, "a red-train kick screens and builds now");
  assert.equal(red.calls.length, 0, "it reads no run history");
  assert.equal(job.steps.find((s) => s.id === "pending").env.RED, "${{ github.event.inputs.red }}");
  assert.equal(go([push(5, "queued", "workflow_dispatch")]).out.defer, undefined, "another kick is not a push or cron run");
  assert.equal(go([push(5, "in_progress")], { 5: "queued" }).out.defer, "true", "a running push run whose screen job waits in land-train-screen");
  for (const js of ["in_progress", "completed"]) assert.equal(go([push(5, "in_progress")], { 5: js }).out.defer, undefined, `a screen job ${js} already read the state`);
  assert.equal(go([push(5, "queued")], {}, "/runs?").out.defer, undefined, "unreadable history screens (fail open)");
  assert.equal(go([push(5, "in_progress")], { 5: "queued" }, "/jobs").out.defer, undefined, "an unreadable jobs list screens (fail open)");
});

test("land.yml train-screen (#9340): a screen waits for another run's train build, then reads the state it leaves", () => {
  const steps = LAND.jobs["train-screen"].steps;
  const at = (f) => steps.findIndex(f);
  const i = at((s) => s.id === "settle");
  assert.ok(i > at((s) => s.id === "noop") && i < at((s) => /actions\/checkout@/.test(s.uses || "")), "after the no-car skip, before checkout and npm ci");
  assert.equal(steps[i].if, "steps.dedupe.outputs.skip != 'true' && steps.noop.outputs.skip != 'true'", "a skipped screen never waits");
  assert.equal(LAND.jobs["train-screen"].permissions.actions, "read");
  // JOBS maps a run id to its successive jobs reads: [screen conclusion, build status or null (no build job yet)].
  const go = (runs, jobs = {}, { fail = "", tries = "3" } = {}) => {
    const fake = `gh() { echo "gh $*" >> "$GH_LOG"; local url=$2 q="" id k; set -- "\${@:3}"; while [ $# -gt 0 ]; do [ "$1" != --jq ] || q=$2; shift; done;
      [ -z "$FAIL" ] || [[ "$url" != *"$FAIL"* ]] || return 1;
      case "$url" in
        *"/runs?"*) jq -r "$q" <<<"$(jq -c '{workflow_runs: .}' <<<"$RUNS")" ;;
        *"/jobs"*) id=$(sed -n 's#.*/runs/\\([0-9]*\\)/jobs.*#\\1#p' <<<"$url"); k=$(grep -c "/runs/$id/jobs" "$GH_LOG");
          jq -r "$q" <<<"$(jq -c --arg i "$id" --argjson k "$k" '(.[$i] // [["success", "completed"]]) as $r | $r[[$k, ($r | length)] | min - 1] as $v
            | {jobs: ([{name: "merge train screen", conclusion: $v[0]}] + (if $v[1] == null then [] else [{name: "merge train", status: $v[1]}] end))}' <<<"$JOBS")" ;;
      esac; }`;
    const r = runStep(`${fake}\n${steps[i].run}`, { RUN_ID: "99", RUNS: JSON.stringify(runs), JOBS: JSON.stringify(jobs), FAIL: fail, BUILD_POLL_S: "0", CONFIRM_S: "0", BUILD_WAIT_TRIES: tries });
    assert.equal(r.status, 0, r.stderr);
    return { reads: r.calls.filter((c) => c.includes("/jobs")).length, waited: /this screen waits for it/.test(r.summary), spent: /screening anyway/.test(r.summary) };
  };
  const run = (id, event = "push") => ({ id, event, status: "in_progress" });
  const none = { reads: 0, waited: false, spent: false };
  assert.deepEqual(go([]), none, "no other run: screen at once");
  assert.deepEqual(go([run(99)], { 99: [["success", "in_progress"]] }), none, "its own run never counts");
  assert.deepEqual(go([run(5, "pull_request_target")], { 5: [["success", "in_progress"]] }), none, "a gate run has no train jobs");
  assert.deepEqual(go([run(5)], { 5: [["success", "in_progress"], ["success", "completed"]] }), { reads: 2, waited: true, spent: false }, "a build in flight: wait, then screen");
  assert.deepEqual(go([run(5, "workflow_dispatch")], { 5: [["success", null], ["success", "queued"], ["success", "completed"]] }), { reads: 3, waited: true, spent: false }, "the build job not created yet, then queued in land-train");
  assert.deepEqual(go([run(5), run(6, "schedule")], { 5: [["success", "in_progress"], ["success", "completed"]] }), { reads: 3, waited: true, spent: false }, "later polls re-read only the runs that were building");
  for (const c of ["failure", "cancelled", "skipped", null]) assert.deepEqual(go([run(5)], { 5: [[c, c === null ? null : "in_progress"]] }), { ...none, reads: 2 }, `a screen that ended ${c} (or still runs) leaves no train to wait for (read twice: SETTLE RACE, #9503)`);
  assert.deepEqual(go([run(5)], { 5: [["success", "in_progress"]] }, { tries: "2" }), { reads: 3, waited: true, spent: true }, "a build that never ends: screen anyway after the cap (fail open)");
  assert.deepEqual(go([run(5)], { 5: [["success", "in_progress"]] }, { fail: "/runs?" }), none, "an unreadable run list screens (fail open)");
  assert.deepEqual(go([run(5)], { 5: [["success", "in_progress"]] }, { fail: "/jobs" }), { ...none, reads: 2 }, "an unreadable jobs list screens (fail open), after the confirming read");
});

test("land.yml train (#9340): a build whose screen job was cancelled with no verdict is no red; a failed screen still is", () => {
  const step = LAND.jobs.train.steps.find((st) => st.name === "merge-train --build");
  assert.equal(step.env.SCREEN_RESULT, "${{ needs.train-screen.result }}");
  const lost = "= merge-train error — no valid screen verdict at screen/screen.json (the train-screen job failed?): no train opened";
  const go = (out, rc, result) => {
    const r = runStep(`node() { printf '%s\\n' "$FAKE_NODE_OUT"; return "$FAKE_NODE_RC"; }\n${step.run}`,
      { LAND_TOKEN: "fixture-land-token", PAUSED: "false", FAKE_NODE_OUT: out, FAKE_NODE_RC: String(rc), ...(result === undefined ? {} : { SCREEN_RESULT: result }) });
    return { status: r.status, noted: /the screen job was cancelled/.test(r.summary) };
  };
  assert.deepEqual(go(lost, 1, "cancelled"), { status: 0, noted: true }, "replaced while pending (run 48001276252): the newer run screens and builds");
  for (const result of ["failure", "success", "skipped", undefined]) assert.deepEqual(go(lost, 1, result), { status: 1, noted: false }, `a ${result} screen with no verdict stays red`);
  assert.deepEqual(go("= merge-train error — push refused", 1, "cancelled"), { status: 1, noted: false }, "any other build error stays red");
  assert.deepEqual(go("= merge-train idle", 0, "cancelled"), { status: 0, noted: false });
});

test("land.yml resolve trusted rows (#6686 finding 6): baseVerdict's REAL fixer output, through rowLines, sets `fixer`; a rewording fails here", () => {
  const run = LAND.jobs.resolve.steps.find(s => s.id === "rows").run;
  const go = (base) => {
    const out = rowLines({ ok: base.ok, pr: 7, head: HEAD7, tip: TIP_A, rows: { open: { ok: true, evidence: "open" }, base } }).join("\n");
    const r = runStep(`node() { printf '%s\\n' "$FAKE_NODE_OUT"; }\n${run}`, { PRS: JSON.stringify([{ number: 7, head: HEAD7 }]), VALIDATED_TIP: "", FAKE_NODE_OUT: out });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.out.rows)[0].fixer;
  };
  const red = { state: "code-red", sha: TIP_A, runAt: "2026-11-25T18:00:00Z", evidence: `pages.yml run 9 on ${TIP_A.slice(0, 8)} concluded failure on code: failed job(s) \`build\`` };
  const proof = baseVerdict(red, [{ name: FIXER_LABEL }], [], "o", { contains: true });
  assert.equal(proof.ok, true, proof.evidence);
  assert.equal(go(proof), true, "route 1: `deploy:red` and the head contains the red commit");
  const events = [{ event: "labeled", label: { name: BASE_ESCAPE_LABELS[0] }, actor: { login: "o" }, performed_via_github_app: null, created_at: "2026-11-25T18:30:00Z" }];
  const owner = baseVerdict(red, [{ name: BASE_ESCAPE_LABELS[0] }], events, "o", null);
  assert.equal(owner.ok, true, owner.evidence);
  assert.equal(go(owner), true, "route 2: the owner's own click after the red run started");
  assert.equal(go(baseVerdict({ state: "green", evidence: "pages.yml run 9 concluded success" }, [{ name: FIXER_LABEL }])), false, "a stale `deploy:red` on a green tip is no fixer");
  assert.equal(go(baseVerdict(red, [{ name: FIXER_LABEL }], [], "o", { contains: false })), false, "a waiting base row is no fixer");
});

test("retestBound (#6686 finding 5): the gate's own plan with the tip side unknown; RETEST_REFUSE_MS is the retest row's breadth line", () => {
  assert.equal(RETEST_REFUSE_MS, RETEST_TIMEOUT_MS * 0.8);
  const est = (files) => files.length * 10_000;
  const sel = (files) => ({ files: files.map((f) => U(f.replace(/\W+/g, "-"))), reason: "matched" });
  assert.deepEqual(retestBound(["js/a.js", "js/b.js"], { select: sel, estimate: est }), { ms: 20_000, files: [U("js-a-js"), U("js-b-js")], how: "the unit files both sides select (tooling-fast's --changed selection: newer tip every file, the PR 2) and the touched tests/unit files" }, "the PR side's own selection");
  const wide = retestBound(["tools/manifest.cjs", U("x")], { select: () => ({ files: ["a", "b", "c"], widened: "tools/manifest.cjs forces full suite" }), estimate: est });
  assert.deepEqual([wide.ms, wide.files], [10_000, [U("x")]], "a widened selection re-tests only the touched tests/unit files (retestPlan)");
  assert.deepEqual(retestBound(["docs/notes/MERGE-TRAIN-2026-11-18.md"], { select: () => ({ files: [] }), estimate: () => assert.fail("nothing to estimate") }).ms, 0);
  assert.deepEqual(retestBound(["js/a.js"], { select: () => ({ error: "selection failed" }) }), { error: "selection failed" });
});

test("retestBound on the real selection and the committed timings ignores this machine's own timing cache (#15415)", () => {
  // tooling-fast lays artifacts/logs/tooling-fast-timings.json over the committed table, so one slow run on a box
  // used to turn this red for good. The child that estimates is handed the committed table alone.
  const committed = path.join(ROOT, "tests/data/tooling-fast-timings.json");
  const pinned = (src) => {
    const out = src.replace("m.loadTimings()", `m.loadTimings(${JSON.stringify([committed])})`);
    assert.notEqual(out, src, "gateEstimate's child no longer calls m.loadTimings(): pin its table another way");
    return out;
  };
  // Stands in for a slow box without writing its real cache: the child reads the committed times x 5 there.
  const slowBox = (src) => `import fs from "node:fs";
const read = fs.readFileSync;
fs.readFileSync = (f, ...a) => String(f) !== ${JSON.stringify(committed)} && String(f).endsWith("tooling-fast-timings.json")
  ? JSON.stringify({ ms: Object.fromEntries(Object.entries(JSON.parse(read(${JSON.stringify(committed)}, "utf8")).ms).map(([k, v]) => [k, v * 5])) })
  : read(f, ...a);
${src}`;
  const estimateWith = (edit) => (files) => gateEstimate(files, { run: (cmd, [flag, e, src, json], o) => spawnSync(cmd, [flag, e, edit(src), json], o) });
  const fold = ["docs/notes/MERGE-TRAIN-2026-11-18.md"];
  const real = retestBound(fold, { estimate: estimateWith(pinned) });
  assert.ok(Number.isFinite(real.ms) && real.ms < RETEST_REFUSE_MS, `a docs-only fold is cheap and finite: ${JSON.stringify(real)}`);
  assert.ok(retestBound(fold, { estimate: estimateWith(slowBox) }).ms > RETEST_REFUSE_MS, "control: the unpinned estimate does read the slow box's cache");
  assert.equal(retestBound(fold, { estimate: estimateWith((src) => slowBox(pinned(src))) }).ms, real.ms, "the same result on a slow box");
});

test("retestBound with a tip side (merge-train-throughput): the screen's bound IS the retest row's plan for the same tip and PR paths, so the screen never accepts a car the row then refuses for breadth", () => {
  const T = scratch("merge-gate-bound-");
  const W = path.join(T, "w");
  const at = (iso) => ({ ...cleanEnv(), GIT_COMMITTER_DATE: iso, GIT_AUTHOR_DATE: iso });
  const git = (env, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: W, encoding: "utf8", env }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(W, rel)), { recursive: true }); fs.writeFileSync(path.join(W, rel), text); };
  const J = (n) => ["js", `${n}.js`].join("/"); // built, so the source-path lint does not read a fixture as a reference
  const unit = (f) => U(f.replace(/\W+/g, "-"));
  // The gate's selection, stubbed: each js/ file selects its own unit file; the estimate is 200 s a file.
  const select = (paths) => ({ files: paths.filter((f) => f.startsWith("js/")).map(unit), reason: "matched" });
  const estimate = (files) => files.length * 200_000;
  const run = () => ({ status: 0, stdout: "", stderr: "" });
  try {
    fs.mkdirSync(W);
    git(at("2026-12-03T00:00:00Z"), "init", "-q", "-b", "deploy-x");
    for (const f of [J("a"), J("b"), J("c"), J("d")]) { write(f, "// v1\n"); write(unit(f), "// v1\n"); }
    git(at("2026-12-03T00:00:00Z"), "add", "-A"); git(at("2026-12-03T00:00:00Z"), "commit", "-q", "-m", "base");
    git(at("2026-12-03T00:10:00Z"), "checkout", "-q", "-b", "pr");
    for (const f of [J("a"), J("b"), J("c")]) write(f, "// the PR\n");
    git(at("2026-12-03T00:10:00Z"), "commit", "-q", "-am", "the PR (three files)");
    const head = git(undefined, "rev-parse", "HEAD");
    git(undefined, "checkout", "-q", "deploy-x");
    const ciAt = "2026-12-03T01:00:00Z";
    const cases = [
      { name: "a tip that crosses one PR file", tip: [J("a"), J("d")], broad: false, files: [unit(J("a"))] },
      { name: "then a tip that crosses the other two (both tip merges are past the run)", tip: [J("b"), J("c")], broad: true, files: [unit(J("a")), unit(J("b")), unit(J("c"))] },
    ];
    let n = 0;
    for (const c of cases) {
      for (const f of c.tip) write(f, `// tip ${n}\n`);
      git(at(`2026-12-03T0${2 + n}:00:00Z`), "commit", "-q", "-am", `tip ${n++}`);
      const tip = git(undefined, "rev-parse", "HEAD");
      const t = newerTipPaths({ cwd: W, tip, head, ciAt });
      const row = retestOnMerge({ cwd: W, tip, head, ciAt, run, select, estimate });
      const bound = retestBound(t.pr, { newer: t.newer, select, estimate, exists: (f) => fs.existsSync(path.join(W, f)) });
      assert.deepEqual(bound.files, c.files, `${c.name}: the bound plans the files both sides select`);
      assert.equal(!!row.broad, bound.ms > RETEST_REFUSE_MS, `${c.name}: the row refuses for breadth exactly when the bound passes the line (${row.evidence})`);
      assert.equal(!!row.broad, c.broad, c.name);
    }
    // The old reading (no tip side) still counts the PR's whole selection: three files, ~600 s.
    assert.equal(retestBound([J("a"), J("b"), J("c")], { select, estimate }).ms, 600_000);
    // A widened union: the row runs only the touched tests/unit files (against its timeout); the bound estimates those.
    const wide = (p) => (p.includes("tools/manifest.cjs") ? { files: ["x"], widened: "manifest" } : select(p));
    assert.deepEqual(retestBound([J("a")], { newer: ["tools/manifest.cjs"], select: wide, estimate }).ms, 0);
    assert.deepEqual(retestBound([J("a"), unit(J("a")), unit(J("b"))], { newer: ["tools/manifest.cjs"], select: wide, estimate }).ms, 400_000);
    assert.deepEqual(retestBound([J("a")], { newer: [J("a")], select: () => ({ error: "selection failed" }) }), { error: "selection failed" });
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test("land.yml retry (trains as default): no solo re-gate is dispatched while a train is open; trains and deploy:red still are", () => {
  const run = LAND.jobs.retry.steps.at(-1).run;
  const node = (number, o = {}) => ({ number, isDraft: false, createdAt: "2026-11-25T18:00:00Z", headRefName: o.ref || `claude/x-${number}`, autoMergeRequest: null,
    labels: { nodes: [{ name: "land" }, ...(o.labels || [])] }, commits: { nodes: [{ commit: { status: null } }] } });
  const train = node(6671, { ref: "train/20261125-1734", labels: [{ name: "train" }] });
  const queue = (...nodes) => JSON.stringify({ data: { repository: { pullRequests: { nodes } } } });
  const go = (asked, q) => runStep(run, { ATTEMPT: "0", POST_RETRY: JSON.stringify(asked.map((n) => ({ number: n, head: HEAD7 }))), ARM_RETRY: "", FAKE_WRAPPER_CHECKS: q });
  const sent = (r) => r.calls.filter((c) => c.includes("--method POST")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1]));
  let r = go([7], queue(train, node(7)));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(sent(r), [], "#7 would only wait for train #6671");
  assert.deepEqual(r.summary.split("\n").filter(Boolean), ["::notice::#7: train first — not a train or a red-tip fixer, so no solo re-gate is dispatched; it boards the next train (the tip pass and the sweep re-gate it)"]);
  assert.deepEqual(sent(go([7, 6671], queue(train, node(7)))), [6671], "the train itself is re-gated");
  assert.deepEqual(sent(go([8], queue(train, node(8, { labels: [{ name: "deploy:red" }] })))), [8], "a deploy:red fixer is re-gated");
  assert.deepEqual(sent(go([7], queue(node(7)))), [], "#8353 row 9: no train open either, a plain PR still gets no solo re-gate");
  assert.deepEqual(sent(go([7], queue(node(7, { labels: [{ name: "priority" }] })))), [7], "a `priority` PR (a possible fixer, as resolve exempts it) is");
  assert.deepEqual(sent(go([6671], queue({ ...train, labels: { nodes: [{ name: "land" }, { name: "train" }, { name: "hold" }] } }, node(7)))), [], "a held train is in no queue");
});

test("land.yml sweep (trains as default): a PR waiting on the open train is not re-gated; once no train is open it is", () => {
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const h = "1".repeat(40);
  const car = { number: 7, headRefOid: h, headRefName: "claude/x", isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null };
  const train = { number: 6671, headRefOid: "2".repeat(40), headRefName: "train/20261125-1734", isDraft: false, labels: [{ name: "land" }, { name: "train" }], autoMergeRequest: null };
  const waiting = JSON.stringify({ [h]: [{ context: "gate", state: "pending", created_at: "2026-01-01T01:00:00Z", description: "= merge-gate waiting — train #6671 in flight; this PR boards the next train" }] });
  const sw = (lands) => runStep(sweep, { FAKE_LANDS: JSON.stringify(lands), STALE_MAX: "4", FAKE_STATUSES: waiting,
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:30:00Z" }] }) });
  const sent = (r) => r.calls.filter((c) => c.includes("land.yml/dispatches")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1]));
  let r = sw([car, train]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(sent(r).includes(7), false, "#7 waits for train #6671: no sweep churn");
  assert.deepEqual(r.stdout.split("\n").filter((l) => l.startsWith("#7:")), ["#7: a train is in flight; not re-gated until it lands (trains, red-tip fixers and armed PRs only)"]);
  assert.deepEqual(sent(sw([car])), [7], "the train is gone (merged or closed): the stale pending is re-gated");
});

// CI review 2026-12-03b #4 (lens 12 B2/N3): the park named train N, which closed within ~30 min while the text stayed;
// and in each gap between a merge and the next promotion the sweep re-gated every parked PR into the same park (64
// dispatches on 41 PRs in 8 h; #8475 #8477 #8478 spent 3 of 3).
test("land.yml sweep (CI review 2026-12-03b #4): a parked PR waits under ANY riding train and through the promote window; with no train and no stacked ref it is re-gated", () => {
  const sweep = LAND.jobs.sweep.steps.find((st) => st.name.startsWith("Re-gate the land PRs")).run;
  const h = "1".repeat(40);
  const car = { number: 7, headRefOid: h, headRefName: "claude/x", isDraft: false, labels: [{ name: "land" }], autoMergeRequest: null };
  const train = { number: 8500, headRefOid: "2".repeat(40), headRefName: "train/20261203T2337-7", isDraft: false, labels: [{ name: "land" }, { name: "train" }], autoMergeRequest: null };
  const parked = (description, state = "pending") => JSON.stringify({ [h]: [{ context: "gate", state, created_at: "2026-01-01T01:00:00Z", description }] });
  const NEW = "= merge-gate waiting — a train is in flight; this PR boards the next train", OLD = "= merge-gate waiting — train #8476 in flight; this PR boards the next train";
  const sw = (lands, statuses, extra = {}) => runStep(sweep, { FAKE_LANDS: JSON.stringify(lands), STALE_MAX: "4", FAKE_STATUSES: statuses,
    FAKE_RUNS: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:30:00Z" }] }), ...extra });
  const sent = (r) => r.calls.filter((c) => c.includes("land.yml/dispatches")).map((c) => Number(/inputs\[pr\]=(\d+)/.exec(c)[1])).filter((n) => n !== 8500);  // the train has no gate here: its own re-gate is not the subject
  const line = (r) => r.stdout.split("\n").filter((l) => l.startsWith("#7:"));
  const refs = (r) => r.calls.filter((c) => c.includes("/git/matching-refs/heads/train-next/")).length;
  const WAITS = ["#7: a train is in flight; not re-gated until it lands (trains, red-tip fixers and armed PRs only)"];
  for (const [why, text] of [["the train-agnostic text", NEW], ["a status from before the change, naming a train (#8476) that is not the open one (#8500)", OLD]]) {
    let r = sw([car, train], parked(text));
    assert.equal(r.status, 0, `${why}: ${r.stderr}`);
    assert.deepEqual([sent(r), line(r), refs(r)], [[], WAITS, 0], `${why}: a train rides, so the PR waits; no ref read`);
    // The promote window: train N merged (this push runs the sweep), N+1 is still a bare train-next/ ref. Post would
    // answer "a train is in flight" again, so the sweep spends no retry on it.
    r = sw([car], parked(text), { FAKE_STACKS: JSON.stringify([{ ref: `refs/heads/train-next/${"e".repeat(40)}-6531-6532`, object: { sha: "f".repeat(40) } }]) });
    assert.deepEqual([sent(r), line(r), refs(r)], [[], WAITS, 1], `${why}: promote window`);
    r = sw([car], parked(text));
    assert.deepEqual(sent(r), [7], `${why}: no train and no stacked ref: nothing measures it, so the sweep re-gates`);
    assert.deepEqual(sent(sw([car], parked(text), { FAKE_STACKS: "not json" })), [7], `${why}: an unreadable ref list counts as none`);
  }
  // One ref read serves every parked PR of the sweep.
  const h2 = "3".repeat(40), car2 = { ...car, number: 9, headRefOid: h2 };
  const both = JSON.stringify({ [h]: JSON.parse(parked(NEW))[h], [h2]: JSON.parse(parked(NEW))[h] });
  let r = sw([car, car2], both, { FAKE_STACKS: JSON.stringify([{ ref: "refs/heads/train-next/x" }]) });
  assert.deepEqual([sent(r), refs(r)], [[], 1]);
  // #9659 row 1: under a riding train a plain PR is not re-gated whatever its gate says (resolve would only park it);
  // with no train, another pending text and a refusal keep their own rules.
  const tipMoved = parked("= merge-gate waiting — the deploy tip moved since the gate measured aaaaaaaaaaaa (now bbbbbbbbbbbb): re-gating");
  assert.deepEqual([sent(sw([car, train], tipMoved)), sent(sw([car], tipMoved))], [[], [7]], "a tip-moved pending waits for the riding train; with none it is re-gated");
  r = sw([car, train], parked("= merge-gate refused — plan=FAIL", "failure"));
  assert.deepEqual([sent(r), line(r)], [[], WAITS], "a refusal under a riding train is not re-gated either");
  r = sw([car], parked("= merge-gate refused — plan=FAIL", "failure"));
  assert.deepEqual([sent(r), line(r)], [[], ["#7: gate is current"]], "a refusal newer than CI stays red: the sweep neither re-gates nor parks it");
});


// Gate provenance (docs/notes/GATE-PROVENANCE-2026-12-03.md): an owner-looking (unmarked) label event shadowed by an
// agent's comment, an app write in the same burst, or an app-made create is NOT his click on the base, hold and config rows.
test("provenance corroboration: shadowed owner-looking escape, hold lift and config-ok are read as an agent's", () => {
  const red = tipState({ ...RUN_42880431465, id: 9 }, SPEC_RED);
  const T = "2026-11-11T08:00:00Z", T30 = "2026-11-11T08:00:30Z";
  const agentLog = { user: { login: "brycejmurrin" }, performed_via_github_app: null, created_at: T30, body: "orchestrator: added priority so #1 goes first" };
  for (const label of BASE_ESCAPE_LABELS) {
    assert.equal(baseVerdict(red, [{ name: label }], [ev(label, T)], "brycejmurrin", null, { comments: [] }).ok, true, `${label}: his click, nothing near it`);
    const sh = baseVerdict(red, [{ name: label }], [ev(label, T)], "brycejmurrin", null, { comments: [agentLog] });
    assert.equal(sh.ok, false, `${label}: an agent logged the act 30 s later`); assert.equal(sh.pending, true);
    assert.equal(baseVerdict(red, [{ name: label }], [ev(label, T)], "brycejmurrin", null, { comments: null }).ok, false, `${label}: comments unread`);
    const burst = [ev(label, T), ev("lane:cursor", "2026-11-11T08:00:01Z", { app: { slug: "cursor" } })];
    assert.equal(baseVerdict(red, [{ name: label }], burst).ok, false, `${label}: same burst as a cursor-app write (no ctx: events only)`);
  }
  // hold: GitHub records no app on ANY unlabeled event, so an agent's DELETE reads as byOwner; its log comment shadows it.
  const T1 = "2026-11-03T10:00:00Z", T2 = "2026-11-03T11:00:00Z";
  const lift = [ev("hold", T1), ev("hold", T2, { event: "unlabeled" })];
  assert.equal(holdVerdict([], lift, "brycejmurrin", { comments: [] }).ok, true, "his own lift");
  const logged = { user: { login: "brycejmurrin" }, performed_via_github_app: { slug: "claude" }, created_at: "2026-11-03T11:00:05Z", body: "removed hold" };
  const held = holdVerdict([], lift, "brycejmurrin", { comments: [logged] });
  assert.equal(held.ok, false, "an agent's logged lift does not clear his hold");
  // config-ok: an unmarked add next to an agent's comment counts as an agent's (routine paths only).
  const files = [".claude/hooks/bash-guard.py"];
  const add = [ev(CONFIG_LABEL, T)];
  assert.equal(configVerdict(files, [CONFIG_LABEL], add, "brycejmurrin", null, { comments: [] }).ok, true, "his tap covers a protected path");
  const cv = configVerdict(files, [CONFIG_LABEL], add, "brycejmurrin", null, { comments: [agentLog] });
  assert.equal(cv.ok, false, "shadowed: read as an agent's, which never covers a protected path");
});

// #9703: a train's blanket shadow voided his own lift too, so a train hold could never clear.
test("owner train hold lift clears; builder/app hold changes cannot clear it", () => {
  const train = { number: 9669, body: `x\n${TRAIN_BODY_MARK}\n`, created_at: "2026-11-03T09:00:00Z", performed_via_github_app: null };
  const ctx = (over = {}) => ({ comments: [], issue: train, ...over });
  const T1 = "2026-11-03T10:00:00Z", T2 = "2026-11-03T10:04:00Z", T3 = "2026-11-03T10:30:00Z", T4 = "2026-11-03T10:34:00Z";
  const lift = [ev("hold", T1), ev("hold", T2, { event: "unlabeled" })];
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx()).ok, true, "his clean lift clears a train hold (the issue's control)");
  assert.equal(holdVerdict([], [...lift, ev("hold", T3), ev("hold", T4, { event: "unlabeled" })], "brycejmurrin", ctx()).ok, true, "a second clean add/lift too");
  assert.equal(holdVerdict([], [{ ...lift[0] }, { ...lift[1] }], "brycejmurrin", ctx({ issue: { ...train, body: "", head: { ref: "train/20261203T1000-1" } } })).ok, true, "a pulls row's train/ ref, same verdict");
  assert.equal(holdVerdict(["hold"], lift, "brycejmurrin", ctx()).ok, false, "a visible hold still refuses");
  // The builder's traces (LAND_TOKEN: no app marker) shadow a lift on a train.
  const builderBurst = [...lift, ev("land", "2026-11-03T10:04:01Z")];
  assert.equal(holdVerdict([], builderBurst, "brycejmurrin", ctx()).ok, false, "an unmarked write in the same burst");
  assert.equal(holdVerdict([], builderBurst, "brycejmurrin", ctx({ issue: { ...train, body: "" } })).ok, true, "the burst rule is the train's only: an ordinary PR keeps the old verdict");
  const ownerNote = { user: { login: "brycejmurrin" }, performed_via_github_app: null, created_at: "2026-11-03T10:04:30Z", body: "train rebuilt" };
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx({ comments: [ownerNote] })).ok, false, "an owner-login comment near it may be the builder's");
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx({ comments: [{ ...ownerNote, user: { login: "apex26-ci-7341[bot]" } }] })).ok, true, "another login's unsigned comment is no builder trace");
  const early = [ev("hold", "2026-11-03T09:00:20Z"), ev("hold", "2026-11-03T09:01:00Z", { event: "unlabeled" })];
  assert.equal(holdVerdict([], early, "brycejmurrin", ctx()).ok, false, "a lift within the window after the builder made the train");
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx({ issue: { ...train, created_at: undefined } })).ok, false, "a train with no creation time: fail closed");
  // App and agent writes stay shadowed exactly as on any PR; unread comments fail closed.
  assert.equal(holdVerdict([], [lift[0], ev("hold", T2, { event: "unlabeled", app: APP })], "brycejmurrin", ctx()).ok, false, "an app removal is not his");
  assert.equal(holdVerdict([], [...lift, ev("lane:claude", "2026-11-03T10:04:01Z", { app: APP })], "brycejmurrin", ctx()).ok, false, "an app burst");
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx({ comments: [{ ...ownerNote, user: { login: "x" }, body: "removed hold\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_" }] })).ok, false, "an agent's signed comment");
  assert.equal(holdVerdict([], lift, "brycejmurrin", ctx({ comments: null })).ok, false, "comments unread");
  assert.equal(holdVerdict([], [lift[0], ev("hold", T2, { event: "unlabeled", actor: "x" })], "brycejmurrin", ctx()).ok, false, "another login's removal");
  // Grants keep the blanket train rule (#9133 / #8021 m13b).
  assert.ok(scriptedShadow(lift[1], ctx({ events: lift })), "a train's owner-looking grant is still the builder's");
  assert.equal(configLabelKind(ev(CONFIG_LABEL, T2), "brycejmurrin", ctx({ events: [ev(CONFIG_LABEL, T2)] })), "agent", "config-ok on a train is not his tap");
  assert.equal(holdLiftShadow(lift[1], ctx({ events: lift, issue: { ...train, body: "" } })), scriptedShadow(lift[1], ctx({ events: lift, issue: { ...train, body: "" } })), "off a train it is scriptedShadow");
});

test("D-061: a run whose selected legs were deferred to the train lands the PR only as a train car (ci=TRAIN, not ci=WAIT)", () => {
  const f = fakes();
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true, "no deferral step: the green CI is the verdict, as before");
  f.ciJobs.push({ name: "Selected specs (verdict)", conclusion: "success", steps: [{ name: "One answer for the change-aware gate", conclusion: "success" }, { name: TRAIN_DEFER.step, conclusion: "skipped" }] });
  assert.equal(evaluate({ pr: 7, ...f.deps }).ok, true, "a skipped deferral step is no deferral");
  f.ciJobs[0].steps[1].conclusion = "success";
  const alone = evaluate({ pr: 7, ...f.deps });
  assert.equal(alone.ok, false);
  assert.equal(alone.waiting, true, "a wait, not a refusal: the train lands it");
  assert.deepEqual(ROWS.filter((k) => !alone.rows[k].ok), ["ci", "retest"]);
  assert.equal(alone.rows.ci.deferred, true);
  const line = rowLines(alone).at(-1);
  assert.ok(line.startsWith("= merge-gate waiting — "), line);
  assert.deepEqual(line.split(" ").filter((w) => w.startsWith("ci=")), ["ci=TRAIN"], "land.yml's late-WAIT re-gate keys on ` ci=WAIT `: a deferral must not spend the retry budget");
  const car = evaluate({ pr: 7, ...f.deps, forTrainCar: true });
  assert.equal(car.rows.ci.ok, true, "as a car of a train the deferred green is the car's ci row: the train runs the legs");
  f.ciJobs[0].name = "ci / Selected specs (verdict)";
  assert.equal(evaluate({ pr: 7, ...f.deps }).rows.ci.deferred, true, "a called run's `ci / ` prefix is the same job");
  f.pull.head.ref = "train/20261204T0500-7";
  f.runs[0].head_branch = f.pull.head.ref;
  const train = evaluate({ pr: 7, ...f.deps, trainCheck: () => ({ ok: true, evidence: "fake fold" }) });
  assert.equal(train.error, undefined, String(train.error));
  assert.equal(train.rows.ci.deferred, undefined, "a train head is never read for a deferral");
});

test("D-061 trainDeferral: reads the newest attempt's jobs; an unreadable list is an error, never a pass", () => {
  const jobs = (rows) => (p) => (p.startsWith("actions/runs/9/jobs?filter=latest&per_page=100&page=1") ? { json: { jobs: rows } } : { error: `unexpected ${p}` });
  const mark = { name: TRAIN_DEFER.job, steps: [{ name: TRAIN_DEFER.step, conclusion: "success" }] };
  assert.deepEqual(trainDeferral({ id: 9 }, jobs([mark])), { deferred: true, draftProof: false });
  assert.deepEqual(trainDeferral({ id: 9 }, jobs([{ ...mark, name: "Selected specs (change-aware gate) (1)" }])), { deferred: false, draftProof: false }, "the step counts only in the verdict job");
  assert.deepEqual(trainDeferral({ id: 9 }, jobs([])), { deferred: false, draftProof: false });
  assert.equal(trainDeferral({ id: 9 }, () => ({ error: "HTTP 502" })).error, "jobs of ci.yml run 9: HTTP 502");
  assert.equal(trainDeferral(undefined, jobs([])).error, "ci.yml: no run behind the green CI to read a train deferral from");
});

test("D-061 TRAIN_DEFER names ci.yml's selected-verdict job and its deferral step, gated on the select job's output", () => {
  const ci = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"));
  const v = ci.jobs["selected-verdict"];
  assert.equal(v.name, TRAIN_DEFER.job);
  const steps = v.steps.filter((st) => st.name === TRAIN_DEFER.step);
  assert.equal(steps.length, 1, "one deferral step");
  assert.match(String(steps[0].if), /needs\.select\.outputs\.selected_deferred == 'true'/);
  const at = v.steps.indexOf(steps[0]);
  assert.ok(v.steps.findIndex((st) => st.name === "One answer for the change-aware gate") < at, "after the verdict");
  assert.match(String(ci.jobs.selected.if), /needs\.select\.outputs\.selected_deferred != 'true'/, "a deferred plan skips the legs");
  const step = ci.jobs.select.steps.find((st) => st.id === "defer_selected");
  assert.equal(String(step?.run), "node tools/ci/reuse-draft-selected.mjs --defer --sel sel.json", "the select job asks reuse-draft-selected.mjs --defer");
});

// ---- D-078 (#12247; Bryce adopted #7109 M2): a ready flip that stands on its green draft run (same head, same base,
// attempt 1) skips the ready-only jobs; merge-gate re-checks that draft run and lands it only as a train car.
const DP_BASE = "b".repeat(40), DP_MOVED = "e".repeat(40);
function draftProofFixture() {
  const pull = ciSubject();
  const ready = workflowRun(pull, { id: 600, check_suite_id: 60, created_at: "2026-11-03T10:00:00Z" });
  const draft = workflowRun(pull, { id: 400, check_suite_id: 40 });
  const runs = [ready, draft];
  const dcheck = workflowCheck(draft, { id: 41, name: DRAFT_CHECK });
  const checks = { 40: [dcheck] };
  const bases = { 400: DP_BASE, 600: DP_BASE };
  const request = (p) => {
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${HEAD}`)) return { json: { workflow_runs: runs, total_count: runs.length } };
    const m = /^check-suites\/(\d+)\/check-runs\?filter=latest&check_name=([^&]+)/.exec(p);
    if (m) {
      assert.equal(decodeURIComponent(m[2]), DRAFT_CHECK, "only the draft fast tier's aggregate check is asked for");
      const rows = checks[m[1]] || [];
      return { json: { check_runs: rows, total_count: rows.length } };
    }
    return { error: `unexpected ${p}` };
  };
  const record = (run) => ({ base: bases[run.id] || "", tree: "" });
  const verdict = (o = {}) => draftProofVerdict({ pull, sha: HEAD, run: ready, request, record, ...o });
  return { pull, ready, draft, runs, dcheck, checks, bases, request, verdict };
}

test("D-078 draftProofVerdict: a green attempt-1 draft run on the same head and base proves the car", () => {
  const f = draftProofFixture();
  const v = f.verdict();
  assert.equal(v.ok, true, v.evidence);
  assert.match(v.evidence, /^draft run 400 green on attempt 1, same head aaaaaaaa and base bbbbbbbb/);
  assert.deepEqual(draftRunEvidence(f.pull, HEAD, 600, f.request), { run: f.draft, check: f.dcheck });
});

test("D-078 draftProofVerdict: no draft run, a red, cancelled or retried draft, or a moved base refuses with a fresh-push cure", () => {
  const REDO = "push a fresh commit: its ready run runs the full ready tier";
  const refusal = (v) => { assert.equal(v.ok, false); const [why, cure] = v.evidence.split(" — "); assert.equal(cure, REDO); return why; };
  let f = draftProofFixture();
  f.runs.pop();
  assert.equal(refusal(f.verdict()), "CI run 600 claims a draft proof, but no draft run on aaaaaaaa precedes it");

  f = draftProofFixture();
  assert.equal(refusal(f.verdict({ run: { ...f.ready, id: 350 } })), "CI run 350 claims a draft proof, but no draft run on aaaaaaaa precedes it", "a ready run older than every draft run stands on nothing");

  for (const conclusion of ["failure", "cancelled", "timed_out"]) {
    f = draftProofFixture();
    f.dcheck.conclusion = conclusion;
    assert.equal(refusal(f.verdict()), `CI run 600 claims a draft proof, but draft run 400 on aaaaaaaa is ${conclusion}`);
  }

  f = draftProofFixture();
  f.checks[40] = [];
  const noVerdict = "CI run 600 claims a draft proof, but draft run 400 on aaaaaaaa is not a green draft fast tier";
  assert.equal(refusal(f.verdict()), noVerdict, "a draft run cancelled before its verdict carries no draft check");

  f = draftProofFixture();
  f.draft.run_attempt = 2;
  assert.equal(refusal(f.verdict({ request: attemptsOf(400, { 1: [RED_LINT] }, f.request) })), "draft run 400 passed only on attempt 2: a pass that needed a retry is a red");

  f = draftProofFixture();
  f.bases[600] = DP_MOVED;
  assert.equal(refusal(f.verdict()), "draft run 400 tested base bbbbbbbb, ready run 600 base eeeeeeee: the base moved");
  f.bases[400] = "";
  assert.equal(refusal(f.verdict()), "draft run 400 tested base unknown, ready run 600 base eeeeeeee: the base moved", "an unread guards record is no proof");
  f.bases[400] = DP_BASE; f.bases[600] = "";
  assert.equal(refusal(f.verdict()), "draft run 400 tested base bbbbbbbb, ready run 600 base unknown: the base moved");
});

test("D-078 draftProofVerdict: only the newest earlier run counts; other PRs' and non-PR runs are skipped; an API error is an error", () => {
  let f = draftProofFixture();
  const newer = workflowRun(f.pull, { id: 450, check_suite_id: 45 });
  f.runs.push(newer);
  f.checks[45] = [workflowCheck(newer, { id: 46, name: DRAFT_CHECK, conclusion: "failure" })];
  const why = (v) => (assert.equal(v.ok, false), v.evidence.split(" — ")[0]);
  assert.equal(why(f.verdict()), "CI run 600 claims a draft proof, but draft run 450 on aaaaaaaa is failure", "an older green under a newer red is no proof (as in reuse-draft-fast.sh)");

  f = draftProofFixture();
  f.runs.push(workflowRun(f.pull, { id: 460, check_suite_id: 46, status: "completed", conclusion: "skipped" }));
  f.runs.push(workflowRun(f.pull, { id: 470, check_suite_id: 47, pull_requests: [{ ...f.pull, number: 8 }] }));
  f.runs.push(workflowRun(f.pull, { id: 480, check_suite_id: 48, event: "push", pull_requests: [] }));
  const v = f.verdict();
  assert.equal(v.ok, true, `a skipped run, another PR's run and a push run are not this PR's draft run: ${v.evidence}`);

  f = draftProofFixture();
  f.dcheck.head_sha = "c".repeat(40);
  const noVerdict = "CI run 600 claims a draft proof, but draft run 400 on aaaaaaaa is not a green draft fast tier";
  assert.equal(why(f.verdict()), noVerdict, "a check on another head is not this run's verdict");
  f = draftProofFixture();
  f.dcheck.details_url = "https://github.com/o/r/actions/runs/999/job/41";
  assert.equal(why(f.verdict()), noVerdict, "a check that points at another run is not this run's verdict");

  f = draftProofFixture();
  const down = (p) => (p.startsWith("actions/workflows/ci.yml/runs") ? { error: "HTTP 502" } : f.request(p));
  assert.equal(f.verdict({ request: down }).error, "draft proof on aaaaaaaa: HTTP 502", "unreadable evidence is an error (retry), never a pass");
  const noChecks = (p) => (p.startsWith("check-suites/") ? { error: "HTTP 503" } : f.request(p));
  assert.equal(f.verdict({ request: noChecks }).error, "draft proof on aaaaaaaa: HTTP 503");
});

test("D-078: a run marked as standing on its draft run lands only as a train car; a failed re-check refuses even a car", () => {
  const f = fakes();
  const draft = workflowRun(f.pull, { id: 400, check_suite_id: 40 });
  const dcheck = workflowCheck(draft, { id: 41, name: DRAFT_CHECK });
  const bases = { 400: DP_BASE, 500: DP_BASE };
  const guards = (id) => ({ id: id + 1, name: "Structural guards (tooling A)" });
  const request = (p) => {
    if (p.startsWith(`actions/workflows/ci.yml/runs?head_sha=${HEAD}`)) {
      const r = f.deps.request(p);
      return { json: { workflow_runs: [...r.json.workflow_runs, draft], total_count: r.json.workflow_runs.length + 1 } };
    }
    if (p.startsWith("check-suites/40/check-runs")) return { json: { check_runs: [dcheck], total_count: 1 } };
    const jobs = /^actions\/runs\/(\d+)\/jobs\?per_page=100/.exec(p);
    if (jobs) return { json: { jobs: [guards(Number(jobs[1]))] } };
    const ann = /^check-runs\/(\d+)\/annotations/.exec(p);
    if (ann) return { json: [{ title: "apex-guards", message: `base=${bases[Number(ann[1]) - 1]}` }] };
    return f.deps.request(p);
  };
  const deps = { ...f.deps, request };
  assert.equal(evaluate({ pr: 7, ...deps }).ok, true, "no mark: the green CI is the verdict, as before");
  f.ciJobs.push({ name: DRAFT_PROOF.job, conclusion: "success", steps: [{ name: "One answer for the change-aware gate", conclusion: "success" }, { name: DRAFT_PROOF.step, conclusion: "success" }] });
  const alone = evaluate({ pr: 7, ...deps });
  assert.equal(alone.error, undefined, String(alone.error));
  assert.equal(alone.ok, false);
  assert.equal(alone.waiting, true, "a wait, not a refusal: the train lands it");
  assert.equal(alone.rows.ci.deferred, true);
  assert.match(alone.rows.ci.evidence, /stands on its green draft run \(draft run 400 green on attempt 1/);
  assert.deepEqual(rowLines(alone).at(-1).split(" ").filter((w) => w.startsWith("ci=")), ["ci=TRAIN"]);
  const car = evaluate({ pr: 7, ...deps, forTrainCar: true });
  assert.equal(car.rows.ci.ok, true, car.rows.ci.evidence);
  bases[500] = DP_MOVED;
  const moved = evaluate({ pr: 7, ...deps, forTrainCar: true });
  assert.equal(moved.rows.ci.ok, false, "a car whose draft tested another base is refused, not boarded");
  assert.equal(moved.rows.ci.deferred, undefined);
  assert.equal(moved.rows.ci.evidence.split(" — ")[0], "draft run 400 tested base bbbbbbbb, ready run 500 base eeeeeeee: the base moved");
  bases[500] = DP_BASE;
  f.ciJobs[0].steps[1].conclusion = "skipped";
  assert.equal(evaluate({ pr: 7, ...deps }).ok, true, "a skipped mark step is no draft proof");
});

test("D-078 DRAFT_PROOF names ci.yml's selected-verdict job and its mark step, gated on select's draft_proof output", () => {
  const ci = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"));
  const v = ci.jobs["selected-verdict"];
  assert.equal(v.name, DRAFT_PROOF.job);
  const steps = v.steps.filter((st) => st.name === DRAFT_PROOF.step);
  assert.equal(steps.length, 1, "one mark step");
  assert.match(String(steps[0].if), /needs\.select\.outputs\.draft_proof == 'true'/);
  assert.ok(v.steps.findIndex((st) => st.name === "One answer for the change-aware gate") < v.steps.indexOf(steps[0]), "after the verdict");
  assert.match(String(ci.jobs.select.outputs.draft_proof), /steps\.draft_proof\.outputs\.draft_reuse/);
  for (const job of ["select", "node-slices"]) {
    const step = ci.jobs[job].steps.find((st) => st.id === "draft_proof");
    assert.ok(step, `${job} asks the draft proof`);
    assert.match(String(step.run), /bash tools\/ci\/reuse-draft-fast\.sh/, `${job}: the reuse-draft-fast.sh same-head, same-base guard`);
    for (const k of ["ready_for_review", "train/", "priority", "deploy:red"]) assert.ok(String(step.if).includes(k), `${job} draft_proof if: names ${k}`);
  }
  assert.equal(ci.jobs.select.steps.find((st) => st.id === "draft_proof").if, ci.jobs["node-slices"].steps.find((st) => st.id === "draft_proof").if, "select and node-slices ask under the same condition");
});

// ---- #9340 row E (Bryce 2026-12-08 ~08:01Z "Yes, reuse"): the land-gate reuses a train's local rows (gen:check, the
// scenery catalog, the ratchets) measured by the same train's earlier land run, keyed on (pr, head, tip, merge tree).
// A cached (head, tip) skips the local rows; a moved head or tip runs them.
const LC_H = "a".repeat(40), LC_T = "b".repeat(40), LC_TREE = "c".repeat(40);
const lcPassing = { train: true, pr: 9, head: LC_H, tip: LC_T, local: { tree: LC_TREE, cached: false }, rows: { gen: { ok: true, evidence: "merges clean" }, ratchets: { ok: true, evidence: "ratchets 0" } } };

test("localCacheRecord: only a train's live, passing gen and ratchets rows are cached, keyed on (pr, head, tip, tree)", () => {
  assert.deepEqual(localCacheRecord(lcPassing, "2026-12-08T08:30:00.000Z"), {
    kind: LOCAL_CACHE_KIND, v: 1, pr: 9, head: LC_H, tip: LC_T, tree: LC_TREE,
    gen: { ok: true, evidence: "merges clean" }, ratchets: { ok: true, evidence: "ratchets 0" }, at: "2026-12-08T08:30:00.000Z",
  });
  assert.equal(localCacheRecord({ ...lcPassing, train: false }), null, "a plain PR is never cached");
  assert.equal(localCacheRecord({ ...lcPassing, local: { tree: LC_TREE, cached: true } }), null, "a reused record is never re-cached");
  assert.equal(localCacheRecord({ ...lcPassing, rows: { ...lcPassing.rows, ratchets: { ok: false, evidence: "over" } } }), null, "a failing row is never cached");
  assert.equal(localCacheRecord({ ...lcPassing, local: undefined }), null, "a --trusted run measured no local rows");
});

test("localCacheHit: every key must match; a moved head or tip, another PR or merge tree, or a failed row misses", () => {
  const rec = localCacheRecord(lcPassing, "2026-12-08T08:30:00.000Z");
  const key = { pr: 9, head: LC_H, tip: LC_T, tree: LC_TREE };
  assert.equal(localCacheHit(rec, key).ok, true);
  const miss = (k, why) => { const r = localCacheHit(rec, { ...key, ...k }); assert.equal(r.ok, false, why); return r.evidence; };
  assert.equal(miss({ tip: "d".repeat(40) }, "moved tip"), "the tip moved: cached bbbbbbbb, now dddddddd");
  assert.equal(miss({ head: "e".repeat(40) }, "moved head"), "the head moved: cached aaaaaaaa, now eeeeeeee");
  assert.equal(miss({ pr: 10 }, "another PR"), "the cache is PR #9's, not #10's");
  assert.equal(miss({ tree: "f".repeat(40) }, "another tree"), "the merge tree differs: cached cccccccc, now ffffffff");
  assert.equal(localCacheHit({ ...rec, gen: { ok: false } }, key).ok, false);
  assert.equal(localCacheHit({ ...rec, kind: "other" }, key).ok, false);
  assert.equal(localCacheHit(null, key).ok, false);
});

test("localMergeGenCheck: a cached (head, tip) skips gen:check, the scenery catalog and the ratchets; a moved tip runs them", () => {
  const D = scratch("merge-gate-cache-");
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  const write = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  try {
    const remote = path.join(D, "remote.git"), W = path.join(D, "w");
    git(D, "init", "-q", "--bare", remote); git(D, "clone", "-q", remote, W); git(W, "checkout", "-q", "-b", "deploy-x");
    write(W, "docs/a.md", "base\n\n\n\nend\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "base"); git(W, "push", "-q", "origin", "deploy-x");
    git(W, "checkout", "-q", "-b", "train/x", "deploy-x"); write(W, "docs/a.md", "car\n\n\n\nend\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "car"); git(W, "push", "-q", "origin", "train/x");
    const head = git(W, "rev-parse", "train/x");
    let ran = [];
    const run = (cmd, argv) => { ran.push(cmd === "npm" ? "gen:check" : argv.includes("--with") ? "scenery" : argv.join(" ")); return { status: 0, stdout: "", stderr: "" }; };
    const ratchets = () => { ran.push("ratchets"); return { ok: true, evidence: "ratchets 0" }; };
    const gate = (cached) => localMergeGenCheck({ pr: 9, head, headRef: "train/x", cwd: W, base: "deploy-x", run, ratchets, ...(cached ? { cached } : {}) });

    const live = gate();
    assert.equal(live.ok && live.ratchets.ok, true, live.evidence);
    assert.deepEqual(ran, ["gen:check", "scenery", "ratchets"], "the first (pre-warm) run measures every local row");
    assert.equal(live.tree, git(W, "merge-tree", "--write-tree", "--no-messages", live.tip, head), "the merge tree is returned for the cache key");
    const rec = localCacheRecord({ train: true, pr: 9, head, tip: live.tip, local: { tree: live.tree, cached: false }, rows: { gen: { ok: true, evidence: live.evidence }, ratchets: live.ratchets } }, "2026-12-08T08:30:00.000Z");
    assert.ok(rec);

    ran = [];
    const reused = gate(rec);
    assert.deepEqual(ran, [], "same (head, tip): no gen:check, no scenery build, no ratchets");
    assert.equal(reused.ok, true);
    assert.equal(reused.cached, true);
    assert.equal(reused.ratchets.ok, true);
    assert.equal(reused.evidence, `${live.evidence}; reused from this train's earlier land run (2026-12-08T08:30:00.000Z) on the same head ${head.slice(0, 8)} and tip ${live.tip.slice(0, 8)} (#9340 row E)`);
    assert.equal(reused.retest, null, "no green CI to compare against here: the retest row waits, as live");
    assert.equal(git(W, "worktree", "list").split("\n").length, 1, "the throw-away worktree is removed");

    // The tip moves (another merge lands): the cache's tip no longer matches, so every local row runs again.
    git(W, "checkout", "-q", "deploy-x"); write(W, "docs/a.md", "base\n\n\n\ntip\n"); git(W, "add", "-A"); git(W, "commit", "-q", "-m", "tip moves"); git(W, "push", "-q", "origin", "deploy-x");
    ran = [];
    const moved = gate(rec);
    assert.deepEqual(ran, ["gen:check", "scenery", "ratchets"], "a moved tip runs the full local check");
    assert.equal(moved.cached, undefined);
    assert.notEqual(moved.tip, rec.tip);
  } finally { fs.rmSync(D, { recursive: true, force: true }); }
});

test("land.yml: the pre-warm leg is read-only and uploads the name the land-gate leg fetches; only a land.yml run's artifact is read", () => {
    const pre = LAND.jobs["land-prewarm"], gateJob = LAND.jobs["land-gate"];
  assert.deepEqual(pre.needs, "resolve");
  assert.ok(Object.values(pre.permissions).every((v) => v === "read"), "no write token where the merge result's scripts run");
  assert.equal(JSON.stringify(pre).includes("secrets."), false, "no secret");
  assert.deepEqual(LAND.jobs.post.needs, ["resolve", "land-gate"], "post never waits for the pre-warm");
  const NAME = "land-local-${{ matrix.pr.number }}-${{ matrix.pr.head }}-${{ matrix.pr.tip }}";
  assert.equal(pre.steps.find((st) => /upload-artifact@/.test(st.uses || "")).with.name, NAME);
  const fetch = gateJob.steps.find((st) => st.name === "Fetch the train's cached local rows");
  assert.equal(fetch.env.NAME, NAME);
  assert.equal(fetch["continue-on-error"], true, "a failed fetch runs the full local check, never fails the leg");
  const argAfter = (run, flag) => { const t = run.split(/\s+/); return t.indexOf(flag) < 0 ? null : t[t.indexOf(flag) + 1]; };
  assert.equal(argAfter(gateJob.steps.find((st) => st.name === "merge-gate --check").run, "cache=(--local-cache"), "local-cache/local-rows.json)");
  assert.equal(argAfter(pre.steps.find((st) => st.name === "merge-gate --check --cache-out").run, "--cache-out"), "local-cache/local-rows.json");
  assert.deepEqual(pre.steps.find((st) => /upload-artifact@/.test(st.uses || "")).with.path, "local-cache/local-rows.json");
  assert.equal(LAND.jobs.resolve.outputs.prewarm, "${{ steps.rows.outputs.prewarm }}");
});

test("land.yml land-gate fetch: only an artifact from this repo's land.yml on a trusted event is read; a PR's own run is skipped", () => {
  const fetch = LAND.jobs["land-gate"].steps.find((st) => st.name === "Fetch the train's cached local rows");
  const D = scratch("merge-gate-fetch-");
  try {
    const bin = path.join(D, "bin"); fs.mkdirSync(bin);
    // Newest first: a forged pull_request run, another workflow, a push off the deploy branch, another repo, then the real one.
    const runs = { 11: ".github/workflows/land.yml pull_request train/x o/r", 22: ".github/workflows/ci.yml workflow_run x o/r",
      33: ".github/workflows/land.yml push feature o/r", 44: ".github/workflows/land.yml pull_request_target x fork/r",
      55: ".github/workflows/land.yml pull_request_target train/x o/r" };
    fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash
case "$2" in
  *actions/artifacts\?name=*) printf '1 11\n2 22\n3 33\n4 44\n5 55\n' ;;
${Object.entries(runs).map(([id, line]) => `  */actions/runs/${id}) echo "${line}" ;;`).join("\n")}
  */artifacts/*/zip) a="\${2%/zip}"; echo "\${a##*/}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "unzip"), `#!/bin/bash\nprintf '{"artifact":%s}' "$(cat "$3")" > "$5/local-rows.json"\n`, { mode: 0o755 });
    const out = spawnSync("bash", ["-c", fetch.run], { cwd: D, encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", DEPLOY_BRANCH: "deploy-x", NAME: "land-local-9-h-t" } });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(D, "local-cache/local-rows.json"), "utf8")), { artifact: 5 }, "only the land.yml pull_request_target run in this repo is trusted");
    assert.equal(out.stdout.trim(), "cached local rows: artifact 5 of land run 55 (pull_request_target)");
  } finally { fs.rmSync(D, { recursive: true, force: true }); }
});

test("land.yml resolve: only a train whose sole open row is its running CI is pre-warmed", () => {
    const script = LAND.jobs.resolve.steps.find((st) => st.id === "rows").run;
  const prog = /echo "prewarm=\$\(jq -c '([\s\S]*?)' <<<"\$rows"\)"/.exec(script)?.[1];
  assert.ok(prog, "the prewarm filter is in the rows step");
  const t = "b".repeat(40);
  const r = (number, train, code, rowsText) => ({ number, head: "a".repeat(40), code, train, tip: t, line: `= merge-gate ${code === 3 ? "waiting" : "passed"} — ${rowsText} pr=#${number} sha=${"a".repeat(40)} tip=${t}` });
  const rows = [
    r(1, true, 3, "open=ok hold=ok plan=ok ci=WAIT base=ok config=ok raise=ok"),
    r(2, true, 3, "open=ok hold=ok plan=ok ci=WAIT base=WAIT config=ok raise=ok"),
    r(3, false, 3, "open=ok hold=ok plan=ok ci=WAIT base=ok config=ok raise=ok"),
    r(4, true, 0, "open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok"),
    r(5, true, 2, "open=ok hold=FAIL plan=ok ci=WAIT base=ok config=ok raise=ok"),
  ];
  const out = spawnSync("jq", ["-c", prog], { input: JSON.stringify(rows), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [{ number: 1, head: "a".repeat(40), tip: t }]);
});

// ---- #10709 H1-6: the memory row (ready-gate memoryVerdict) is re-checked at land -----------------------------

test("memory row (#10709 H1-6): ROWS pins it as a trusted row; .claude/memory/ edits need the memory-change marker or label", () => {
  assert.deepEqual([...ROWS], ["open", "hold", "plan", "ci", "base", "config", "raise", "memory", "gen", "ratchets", "retest"]);
  assert.deepEqual([TRUSTED_ROWS.indexOf("memory") >= 0, LOCAL_ROWS.indexOf("memory")], [true, -1], "GitHub reads only: no PR code runs for it");
  assert.deepEqual(memoryRow(["docs/TESTING.md"]), { ok: true, evidence: "no .claude/memory/ edits" });
  assert.equal(memoryRow([".claude/memory/x.md"], "## Plan\n").ok, false);
  assert.deepEqual(memoryRow([".claude/memory/x.md"], "memory-change: retire a stale entry\n"), { ok: true, evidence: "memory-change: body marker" });
  assert.deepEqual(memoryRow([".claude/memory/x.md"], "", [{ name: "memory-change" }]), { ok: true, evidence: "memory-change label" }, "label objects as GitHub returns them");
  const f = fakes();
  f.files.push({ filename: ".claude/memory/MEMORY.md" });
  const v = evaluate({ pr: 7, ...f.deps });
  assert.deepEqual(ROWS.filter((k) => !v.rows[k].ok), ["config", "memory"], "a memory edit is a config path too; the memory row names the marker");
  assert.equal(v.rows.memory.evidence, ".claude/memory/ edited without memory-change: marker or label (.claude/memory/MEMORY.md) — add `memory-change: <reason>` to the PR body (docs/notes/AGENT-MEMORY.md) or drop the paths");
  f.files[f.files.length - 1] = { filename: "docs/notes/AGENT-MEMORY.md", previous_filename: ".claude/memory/old.md" };
  assert.equal(evaluate({ pr: 7, ...f.deps, trusted: true }).rows.memory.ok, false, "a rename out of the memory dir counts; --trusted evaluates the row");
  f.pull.body += "memory-change: move the note to docs\n";
  assert.equal(evaluate({ pr: 7, ...f.deps, trusted: true }).rows.memory.ok, true);
  const train = evaluate({ pr: 7, ...f.deps, trusted: true, trainCheck: () => ({ ok: true, evidence: "cars ok" }), request: (p) => (p === "pulls/7" ? { json: { ...f.pull, head: { ...f.pull.head, ref: "train/x" } } } : f.deps.request(p)) });
  assert.equal(train.rows.memory.evidence, "read per car (each car's own memory row, config row above)");
});

// ---- #10653-1: any red on the head SHA wins over a newer green ------------------------------------------------

test("Land CI (#10653-1): [older red, newer green] on one SHA reports the red; a same-run re-run green is a retry red", () => {
  const f = fakes();
  const own = f.runs[0];
  f.checks[1].conclusion = "failure";
  const newer = workflowRun(f.pull, { id: 501, check_suite_id: 51 });
  f.runs.push(newer);
  f.checks.push(workflowCheck(newer, { id: 3 }));
  const e = landCiEvidence(f.pull, HEAD, f.deps.request);
  assert.deepEqual([e.run.id, e.check.id, e.check.conclusion], [own.id, 2, "failure"], "the older red wins over the newer green");
  const credit = () => { throw new Error("a red head must not ask for credit"); };
  assert.deepEqual([evaluate({ pr: 7, ...f.deps, credit }).rows.ci.ok, evaluate({ pr: 7, ...f.deps, credit }).rows.ci.evidence], [false, "CI failure"]);
  f.checks[1].conclusion = "cancelled";
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "a superseded cancel is not a red: the newer green stands");
  f.checks[1].conclusion = "success";
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "two greens: the newest");
});

// ---- #10589: a cancel at the job's timeout-minutes is red; a superseded cancel is not ----------------------------

test("ci.yml timeouts (#10589): the parser reads every job's timeout-minutes and name as the YAML does", () => {
  const table = ciJobTimeouts(ciWorkflow);
  const doc = parseYAML(ciWorkflow);
  assert.deepEqual(table.map((j) => j.id), Object.keys(doc.jobs), "one entry per job, in order");
  for (const j of table) {
    const t = doc.jobs[j.id]["timeout-minutes"];
    if (typeof t === "number") assert.equal(j.timeoutMin, t, j.id);
    else if (t == null) assert.equal(j.timeoutMin, DEFAULT_JOB_TIMEOUT_MIN, j.id);
    else {
      const lits = (String(t).match(/(?<![\w.'-])\d+(?![\w.'-])/g) || []).map(Number);
      assert.equal(j.timeoutMin, lits.length ? Math.min(...lits) : null, `${j.id}: the smallest literal of ${t}`);
    }
  }
  assert.equal(jobTimeoutMin("Structural guards (tooling A)", table), 18, "draft 30 || 18: the smaller");
  assert.equal(jobTimeoutMin("Structural guards", table), 5, "the exact name beats the matrix-suffix rule");
  assert.equal(jobTimeoutMin("CI", table), 5);
  assert.equal(jobTimeoutMin("ci / CI (draft fast tier)", table), 5, "both literals of the aggregator's name expression");
  assert.equal(jobTimeoutMin("Per-circuit geometry sweeps (2of4)", table), 35);
  assert.equal(jobTimeoutMin("Renderer specs on a real GPU (macos-latest, Metal)", table), 22);
  assert.equal(jobTimeoutMin("Selected specs (change-aware gate) (selected-1, a.spec.js)", table), null, "${{ matrix.timeout }} is unknown");
  assert.equal(jobTimeoutMin("not a ci.yml job", table), DEFAULT_JOB_TIMEOUT_MIN);
  assert.deepEqual(ciTimeouts(), table, "the gate reads its own checkout's ci.yml");
});

test("cancelled at its timeout (#10589): red in merge-gate and in land-ci-evidence; a superseded zero-failure cancel is not", () => {
  const table = ciJobTimeouts(ciWorkflow);
  const at = (min, extra = {}) => ({ started_at: "2026-12-01T10:00:00Z", completed_at: new Date(Date.parse("2026-12-01T10:00:00Z") + min * 60_000).toISOString(), ...extra });
  assert.deepEqual(RED_CONCLUSIONS, ["failure", "timed_out", "startup_failure"]);
  const timedOut = { name: "Structural guards (tooling B)", conclusion: "cancelled", ...at(18.1) };
  const superseded = { name: "Structural guards (tooling B)", conclusion: "cancelled", ...at(4) };
  assert.equal(cancelledAtTimeout(timedOut, table), 18);
  assert.equal(cancelledAtTimeout({ ...timedOut, ...at(17.5) }, table), 18, "within the 60 s slack");
  assert.equal(cancelledAtTimeout(superseded, table), 0);
  assert.equal(cancelledAtTimeout({ name: timedOut.name, conclusion: "cancelled" }, table), 0, "no timestamps: not provably a timeout");
  assert.equal(isRedJob(timedOut, table), true);
  assert.equal(isRedJob(superseded, table), false);
  assert.equal(isRedJob({ name: "Selected specs (change-aware gate) (selected-1)", conclusion: "cancelled", ...at(300) }, table), false, "an unknown (matrix) timeout is never inferred");
  // merge-gate: rootFailures and the retry row.
  assert.deepEqual(rootFailures([timedOut], table), { red: [{ name: timedOut.name, conclusion: "cancelled at its 18-min timeout" }], derived: 0 });
  assert.deepEqual(rootFailures([superseded], table), { red: [], derived: 0 });
  const verdict = (rows) => ciRetryVerdict({ id: 902, run_attempt: 2 }, (p) => (/^actions\/runs\/902\/attempts\/1\/jobs/.test(p) ? { json: { jobs: rows } } : { json: { jobs: [] } }));
  assert.deepEqual(verdict([timedOut, { name: "CI", conclusion: "failure" }]), { ok: false, evidence: "CI passed only on re-run 2 of ci.yml run 902: Structural guards (tooling B) (attempt 1: cancelled at its 18-min timeout) failed before — a pass that needed a retry is a red: push a fresh commit, or quarantine the test by name in tests/data/flaky-quarantine.json" });
  assert.equal(verdict([superseded, { name: "CI", conclusion: "failure", steps: [{ name: DERIVED_CI_JOBS.jobs["ci-verdict"].step, conclusion: "failure" }] }]).ok, true, "#8501 kept: a superseded cancel restated by the aggregator");
  // land-ci-evidence: an older `CI` check cancelled at its 5-min timeout stands in for a pending newer run; a short cancel does not.
  const f = fakes();
  const own = f.runs[0];
  const newer = workflowRun(f.pull, { id: 501, check_suite_id: 51 });
  f.runs.push(newer);
  f.checks.push(workflowCheck(newer, { id: 3, status: "in_progress", conclusion: null }));
  Object.assign(f.checks[1], { conclusion: "cancelled", ...at(5) });
  assert.deepEqual([landCiEvidence(f.pull, HEAD, f.deps.request).run.id, landCiEvidence(f.pull, HEAD, f.deps.request).check.id], [own.id, 2], "the timeout cancel is red");
  Object.assign(f.checks[1], at(1));
  assert.equal(landCiEvidence(f.pull, HEAD, f.deps.request).check.id, 3, "a superseded cancel leaves the newer run pending");
});

test("a runner-setup timeout is infra, not a red (#13780): run 50391251735 attempt 1", () => {
  const table = ciJobTimeouts(ciWorkflow);
  const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
  const step = (name, conclusion) => ({ name, conclusion });
  const freeze = (stuck = step(`Run actions/checkout@${sha}`, "cancelled")) => ({ name: "ci-freeze", conclusion: "cancelled", started_at: "2026-12-18T21:23:23Z", completed_at: "2026-12-18T21:26:24Z",
    steps: [step("Set up job", "success"), stuck, step("Decide (run, paused-tip-red or paused-switch)", "skipped"), step("Paused: CI held (resumes automatically)", "skipped"), step(`Post Run actions/checkout@${sha}`, "success"), step("Complete job", "success")] });
  const derivedRows = [
    { name: "Structural guards", conclusion: "failure", steps: [step("Set up job", "success"), step("Tooling halves must be green", "failure"), step("Complete job", "success")] },
    ...["A", "B", "C", "D"].map((h) => ({ name: `Structural guards (tooling ${h})`, conclusion: "skipped", steps: [] })),
    { name: "Selected specs (verdict)", conclusion: "failure", steps: [step("Set up job", "success"), step("One answer for the change-aware gate", "failure")] },
    { name: "CI (draft fast tier)", conclusion: "failure", steps: [step("Set up job", "success"), step("Aggregate job results", "failure")] },
  ];
  assert.equal(jobTimeoutMin("ci-freeze", table), 3, "ci.yml pins ci-freeze at 3 min");
  assert.equal(infraTimeout(freeze(), table), true);
  assert.equal(cancelledAtTimeout(freeze(), table), 0);
  assert.equal(isRedJob(freeze(), table), false);
  assert.deepEqual(rootFailures([freeze(), ...derivedRows], table), { red: [], derived: 3 }, "the aggregators restate the set-up kill");
  // The job cap reached inside the retry (#15298) is the same set-up kill; a retry that FAILS (two bad tries) is a red.
  const inRetry = freeze(step("Retry the checkout", "cancelled"));
  assert.equal(infraTimeout(inRetry, table), true);
  assert.deepEqual(rootFailures([inRetry, ...derivedRows], table), { red: [], derived: 3 });
  const retryFailed = { ...freeze(step("Retry the checkout", "failure")), conclusion: "failure" };
  assert.equal(isRedJob(retryFailed, table), true);
  // Negatives: a timeout that stuck in a real step, or a check-run without steps, stays red.
  const stuckInTest = freeze(step("Decide (run, paused-tip-red or paused-switch)", "cancelled"));
  assert.equal(infraTimeout(stuckInTest, table), false);
  assert.equal(cancelledAtTimeout(stuckInTest, table), 3);
  assert.deepEqual(rootFailures([stuckInTest, ...derivedRows], table).red[0], { name: "ci-freeze", conclusion: "cancelled at its 3-min timeout" }, "a real timeout stays a root red");
  const noSteps = { ...freeze(), steps: undefined };
  assert.equal(infraTimeout(noSteps, table), false);
  assert.equal(isRedJob(noSteps, table), true);
  const short = { ...freeze(), completed_at: "2026-12-18T21:24:00Z" };
  assert.equal(infraTimeout(short, table), false, "a short cancel is a supersede, not a timeout");
  // A real red beside the infra kill still blocks the derived restatement of that red.
  const real = [freeze(), { name: "Structural guards (tooling B)", conclusion: "failure", steps: [step("Run unit slice", "failure")] }, ...derivedRows.filter((r) => r.name !== "Structural guards (tooling B)")];
  assert.deepEqual(rootFailures(real, table).red.map((r) => r.name), ["Structural guards (tooling B)"]);
});

test("a 0-behind PR whose attempt 1 only lost a leg in checkout passes on attempt 2 (#13804): run 50414170314, #13798", () => {
  const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
  const step = (name, conclusion) => ({ name, conclusion });
  // Attempt 1 verbatim (jobs API): census cancelled at its 10-min cap inside checkout, the CI aggregator restating it.
  const census = (stuck = step(`Run actions/checkout@${sha}`, "cancelled")) => ({ name: "Parts option-resolution census", conclusion: "cancelled", started_at: "2026-12-18T23:57:14Z", completed_at: "2026-12-19T00:07:15Z",
    steps: [step("Set up job", "success"), stuck, step("Was this head already green as a draft?", "skipped"), step("Does this diff touch the car parts?", "skipped"), step("Run ./.github/actions/setup-apex", "skipped"),
      step("Run npm run test:sweeps-parts", "skipped"), step("Reused draft", "skipped"), step(`Post Run actions/checkout@${sha}`, "success"), step("Complete job", "success")] });
  const aggregator = { name: "CI", conclusion: "failure", steps: [step("Set up job", "success"), step("Aggregate job results", "failure")] };
  const verdict = (rows) => ciRetryVerdict({ id: 50414170314, run_attempt: 2 }, (p) => (/^actions\/runs\/50414170314\/attempts\/1\/jobs/.test(p) ? { json: { jobs: rows } } : { json: { jobs: [] } }));
  assert.equal(jobTimeoutMin("Parts option-resolution census"), 10, "ci.yml pins the census at 10 min");
  const ok = verdict([census(), aggregator]);
  assert.equal(ok.ok, true, "the re-run is the fresh attempt 1 a 0-behind PR cannot push for: a set-up kill is no red");
  // Rule 9 holds: the same cap reached inside the test step, or a real test failure beside the set-up kill, refuses.
  const inTest = verdict([census(step("Run npm run test:sweeps-parts", "cancelled")), aggregator]);
  assert.equal(inTest.ok, false);
  const realRed = verdict([census(), { name: "Structural guards (tooling A)", conclusion: "failure", steps: [step("Run unit slice", "failure")] }, aggregator]);
  assert.equal(realRed.ok, false);
});

// ---- #15689: a run ci-freeze paused is not a retry ------------------------------------------------------------
test("#15689 ci retry: an attempt whose only failure is the ci-freeze pause is paused, not a red; the resumed attempt is no retry", () => {
  const { freeze, ci, skipped } = pausedJobs();
  const real = [freeze, ...skipped.slice(0, 9), ci, ...skipped.slice(9)];
  assert.equal(real.length, 25);
  assert.deepEqual(rootFailures(real), { red: [], derived: 0, paused: 1 });
  const verdict = (rows, attempt = 2) => ciRetryVerdict({ id: 52723814931, run_attempt: attempt }, (p) => (/^actions\/runs\/52723814931\/attempts\/1\/jobs/.test(p) ? { json: { jobs: rows } } : { json: { jobs: [] } }));
  assert.deepEqual(verdict(real), { ok: true, evidence: 'attempt 2; attempt 1 paused by ci-freeze (it failed only at "Not paused by ci-freeze", every other job skipped): no job failed, not a retry' });
  assert.equal(verdict([freeze, { ...ci, name: "CI (draft fast tier)" }, ...skipped]).ok, true, "the draft tier's aggregator name");
  assert.equal(verdict([{ ...freeze, name: "ci / ci-freeze" }, { ...ci, name: "ci / CI" }]).ok, true, "a reusable-workflow call's `ci / ` prefix");
  // Strict: anything else failed, cancelled or unproven in that attempt and the pass is a retry again (rule 9).
  const refused = (rows, why) => { const v = verdict(rows); assert.equal(v.ok, false, why); return v.evidence; };
  const step = (name, conclusion) => ({ name, status: "completed", conclusion });
  assert.match(refused([freeze, ci, ...skipped, { name: "Workflow and shader lints", conclusion: "failure", steps: [step("actionlint", "failure")] }], "another job failed"), /Workflow and shader lints \(attempt 1: failure\), CI \(attempt 1: failure\)|CI \(attempt 1: failure\), Workflow and shader lints \(attempt 1: failure\)/);
  assert.match(refused([freeze, { ...ci, steps: [...ci.steps, step("Aggregate job results", "failure")] }, ...skipped], "a second failed step in the aggregator"), /^CI passed only on re-run 2 of ci\.yml run 52723814931: CI \(attempt 1: failure\) failed before/);
  refused([freeze, { ...ci, steps: ci.steps.map((s) => (s.conclusion === "failure" ? { ...s, name: "Aggregate job results" } : s)) }, ...skipped], "the aggregator failed at another step");
  refused([freeze, { ...ci, steps: [] }, ...skipped], "no failed step reported: not provably the pause");
  refused([freeze, { name: "CI", conclusion: "failure" }, ...skipped], "no steps at all");
  refused([ci, ...skipped], "no ci-freeze job in the attempt");
  refused([{ ...freeze, steps: freeze.steps.filter((s) => s.name !== CI_PAUSE.pausedStep) }, ci, ...skipped], "ci-freeze did not run its paused step");
  refused([{ ...freeze, steps: freeze.steps.map((s) => (s.name === CI_PAUSE.pausedStep ? { ...s, conclusion: "skipped" } : s)) }, ci, ...skipped], "the paused step was skipped: the verdict was `run`");
  refused([{ ...freeze, conclusion: "failure" }, ci, ...skipped], "ci-freeze itself failed");
  refused([freeze, ci, ...skipped, { name: "Smoke (page boots, __apex responds)", conclusion: "cancelled", steps: [] }], "a cancelled job beside the pause");
  refused([freeze, ci, ...skipped, { name: "Workflow and shader lints", conclusion: null, steps: [] }], "a job with no conclusion beside the pause");
  refused([freeze, { ...ci, conclusion: "timed_out" }, ...skipped], "a timed-out aggregator is not the pause");
  refused([freeze, { ...ci, name: "Structural guards" }, ...skipped], "another job failing at a step of that name is not the aggregator");
  // Two paused attempts, then green: still no retry. A paused attempt beside a red one: the red refuses.
  const by = (map, attempt) => ciRetryVerdict({ id: 7, run_attempt: attempt }, (p) => { const m = /^actions\/runs\/7\/attempts\/(\d+)\/jobs/.exec(p); return m ? { json: { jobs: map[m[1]] || [] } } : { error: `unexpected ${p}` }; });
  assert.equal(by({ 1: real, 2: real }, 3).evidence, 'attempt 3; attempt 1, 2 paused by ci-freeze (it failed only at "Not paused by ci-freeze", every other job skipped): no job failed, not a retry');
  assert.equal(by({ 1: real, 2: [{ name: "Structural guards (tooling A)", conclusion: "failure", steps: [step("x", "failure")] }] }, 3).ok, false, "a real red in a later attempt still refuses");
});

test("#15689 CI_PAUSE names ci.yml's and ci-freeze.mjs's own job and steps (a rename there fails here)", async () => {
  const freeze = await import("../../tools/ci/ci-freeze.mjs");
  assert.equal(CI_PAUSE.freezeJob, freeze.FREEZE_JOB);
  assert.equal(CI_PAUSE.pausedStep, freeze.PAUSED_STEP);
  const ci = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"));
  const fj = ci.jobs["ci-freeze"];
  assert.equal(fj.name || "ci-freeze", CI_PAUSE.freezeJob, "the freeze job's check-run name");
  assert.equal(fj.steps.filter((s) => s.name === CI_PAUSE.pausedStep).length, 1, "ci-freeze has the paused step");
  const agg = ci.jobs["ci-verdict"].steps;
  assert.equal(agg.filter((s) => s.name === CI_PAUSE.refusalStep).length, 1, "ci-verdict has the refusal step");
  assert.ok(agg.findIndex((s) => s.name === CI_PAUSE.refusalStep) < agg.findIndex((s) => s.name === DERIVED_CI_JOBS.jobs["ci-verdict"].step), "the refusal runs before the aggregate, so a paused run fails there alone");
  assert.deepEqual(Object.values(ci.jobs).flatMap((j) => j.steps || []).filter((s) => s.name === CI_PAUSE.refusalStep).length, 1, "no other job has a step of that name");
  assert.equal(freeze.pausedRun([pausedJobs().freeze, pausedJobs().ci]), true, "the fixture is a paused run to ci-freeze's own reader");
});

// ---- #15704: the readers of a re-run share that predicate ------------------------------------------------------
const RED_LINT = { id: 90, name: "Workflow and shader lints", conclusion: "failure", steps: [{ name: "actionlint", conclusion: "failure" }] };
/** Answers `actions/runs/<id>/attempts/<n>/jobs` from `map[n]` (rows, or { error }), else asks `next`. */
const attemptsOf = (runId, map, next = (p) => ({ error: `unexpected ${p}` })) => (p) => {
  const m = new RegExp(`^actions/runs/${runId}/attempts/(\\d+)/jobs`).exec(p);
  const rows = m && map[m[1]];
  return !rows ? next(p) : rows.error ? rows : { json: { jobs: rows, total_count: rows.length } };
};

test("#15704 retriedRun: a paused attempt is not a retry; a red beside it, an unread list or an odd attempt number stays one", () => {
  assert.equal(pausedAttempt(pausedList()), true);
  assert.equal(pausedAttempt([]), false, "no rows prove nothing");
  assert.equal(pausedAttempt([...pausedList(), RED_LINT]), false);
  const ask = (attempt, map) => retriedRun({ id: 7, run_attempt: attempt }, attemptsOf(7, map));
  assert.deepEqual(ask(1, {}), { retried: false, paused: [] });
  assert.deepEqual(ask(2, { 1: pausedList() }), { retried: false, paused: [1] });
  assert.deepEqual(ask(3, { 1: pausedList(), 2: pausedList() }), { retried: false, paused: [1, 2] });
  assert.equal(ask(3, { 1: pausedList(), 2: [RED_LINT] }).retried, true);
  assert.equal(ask(2, { 1: [...pausedList(), RED_LINT] }).retried, true);
  assert.equal(ask(2, { 1: [{ id: 1, name: "CI", conclusion: "cancelled", steps: [] }] }).retried, true, "only a pause is excused here, not a cancel");
  assert.deepEqual(ask(2, { 1: { error: "HTTP 502" } }), { retried: true, paused: [], error: "HTTP 502" }, "unread: fail closed");
  const short = retriedRun({ id: 7, run_attempt: 2 }, () => ({ json: { jobs: pausedList(), total_count: 26 } }));
  assert.deepEqual([short.retried, short.error], [true, "incomplete jobs list"], "a list the API says is longer is unread");
  for (const n of [undefined, null, 0, "2", 1.5]) assert.equal(ask(n, { 1: pausedList() }).retried, true, `run_attempt ${n}`);
});

test("#15704 landCiEvidence: a paused attempt's red CI neither hides the resumed run nor counts as an older run's red", () => {
  const f = fakes(), own = f.runs[0];
  own.run_attempt = 2;
  const job = (id, n) => ({ id, run_id: own.id, run_attempt: n, head_sha: HEAD, check_run_url: `https://api.github.com/repos/o/r/check-runs/${id}` });
  // The paused attempt 1 owns check-run 2 (its red `CI`); attempt 2 is running as check-run 3.
  const one = (rows) => rows.map((j) => (j.name === "CI" ? { ...j, id: 2 } : j));
  f.checks[1].conclusion = "failure";
  f.checks.push(workflowCheck(own, { id: 3, status: "in_progress", conclusion: null }));
  const read = (first) => landCiEvidence(f.pull, HEAD, attemptsOf(own.id, { 1: first, 2: [job(3, 2)] }, f.deps.request)).check.id;
  assert.equal(read(one(pausedList())), 3, "the resumed attempt is pending: WAIT, not the pause's FAIL");
  assert.equal(read([...one(pausedList()), RED_LINT]), 2, "a real failure beside the pause stands in");
  assert.equal(read({ error: "HTTP 502" }), 2, "unread jobs: the red stands");
  const gate = (first) => evaluate({ pr: 7, ...f.deps, request: attemptsOf(own.id, { 1: first, 2: [job(3, 2)] }, f.deps.request) }).rows.ci;
  assert.equal(gate(one(pausedList())).pending, true);
  assert.deepEqual([gate([RED_LINT]).ok, gate([RED_LINT]).pending], [false, undefined]);

  // An older run that was paused and never resumed, under a newer green one on the same sha.
  const g = fakes(), older = g.runs[0];
  g.checks[1].conclusion = "failure";
  const newer = workflowRun(g.pull, { id: 501, check_suite_id: 51 });
  g.runs.push(newer);
  g.checks.push(workflowCheck(newer, { id: 3 }));
  const over = (rows) => landCiEvidence(g.pull, HEAD, attemptsOf(older.id, { 1: rows }, g.deps.request)).check.id;
  assert.equal(over(one(pausedList())), 3, "the newer green stands");
  assert.equal(over([...one(pausedList()), RED_LINT]), 2, "an older real red still wins");
  assert.equal(over({ error: "HTTP 502" }), 2);
});

test("#15704 draftProofVerdict: a draft run ci-freeze paused, then resumed green, proves the car; a retry does not", () => {
  const f = draftProofFixture();
  f.draft.run_attempt = 2;
  const ask = (rows) => f.verdict({ request: attemptsOf(400, { 1: rows }, f.request) });
  const v = ask(pausedList("CI (draft fast tier)"));
  assert.equal(v.ok, true, v.evidence);
  assert.equal(v.evidence, "draft run 400 green on attempt 2 (attempt 1 only paused by ci-freeze), same head aaaaaaaa and base bbbbbbbb (D-078)");
  assert.equal(ask([...pausedList("CI (draft fast tier)"), RED_LINT]).evidence.split(" — ")[0], "draft run 400 passed only on attempt 2: a pass that needed a retry is a red");
  assert.equal(ask({ error: "HTTP 502" }).evidence.split(" — ")[0], "draft run 400 passed only on attempt 2 (an earlier attempt's jobs are unreadable: HTTP 502): a pass that needed a retry is a red");
  f.bases[600] = DP_MOVED;
  assert.equal(ask(pausedList("CI (draft fast tier)")).ok, false, "a moved base still refuses");
});

test("#15704 creditableCi: a prior head whose CI was only paused first can be credited; a retried one cannot", () => {
  const f = fakes(), own = f.runs[0];
  own.run_attempt = 2;
  const job = { id: 2, run_id: own.id, run_attempt: 2, head_sha: HEAD, check_run_url: "https://api.github.com/repos/o/r/check-runs/2" };
  const ask = (rows) => creditableCi(f.pull, HEAD, attemptsOf(own.id, { 1: rows, 2: [job] }, f.deps.request)).verdict;
  assert.equal(ask(pausedList()).ok, true);
  assert.deepEqual([ask([...pausedList(), RED_LINT]).ok, ask([...pausedList(), RED_LINT]).pending], [false, undefined], "a red hop ends the walk");
  assert.deepEqual(ask([{ id: 1, name: "CI", conclusion: "cancelled", steps: [] }]), { ok: false, evidence: "CI green only on attempt 2" }, "a re-run over a cancel is still no credit (D-045)");
});

// ---- retro #15683 Q11: a re-run's copied job keeps the record of the job it copies ---------------------------
test("#15683 Q11 ciRecord: a re-run copy of tooling A with no annotation reads the earlier attempt's record for the same job, head and times; nothing else", () => {
  // ci.yml run 52542926453: job 162565628888 (attempt 1) carries the record; its attempt-2 copy 162585890018 has none.
  const HEADSHA = "e8603867cb62e285d376c3e39a01c246f4626131", B = "6a0713d5e1eb0d36279c86a0c5d85d4882566d1d", TR = "08919cf470e62c7931c41fa34e6c9583acfb0ebb";
  const job = (id, run_attempt, over = {}) => ({ id, run_id: 52542926453, run_attempt, name: "Structural guards (tooling A)", conclusion: "success", head_sha: HEADSHA, started_at: "2026-12-29T14:40:08Z", completed_at: "2026-12-29T14:45:12Z", ...over });
  const note = [{ path: ".github", annotation_level: "notice", title: "apex-guards", message: `mode=full base=${B} tree=${TR}` }];
  const world = ({ latest = job(162585890018, 2), first = job(162565628888, 1), ann = { 162565628888: note, 162585890018: [] }, attempts = null } = {}) => {
    const calls = [];
    const req = (p) => {
      calls.push(p);
      const at = /^actions\/runs\/52542926453\/attempts\/(\d+)\/jobs/.exec(p);
      if (at) return attempts?.[at[1]] || (at[1] === "1" ? { json: { jobs: [{ id: 1, name: "Smoke (a)" }, first].filter(Boolean) } } : { json: { jobs: [] } });
      if (p.startsWith("actions/runs/52542926453/jobs")) return { json: { jobs: [{ id: 2, name: "Smoke (a)" }, latest] } };
      const c = /^check-runs\/(\d+)\/annotations/.exec(p);
      if (c) return ann[c[1]] === undefined ? { error: "HTTP 502" } : { json: ann[c[1]] };
      return { error: `unexpected ${p}` };
    };
    return { rec: ciRecord({ id: 52542926453, run_attempt: 2 }, req), calls };
  };
  const none = { base: "", tree: "" };
  assert.deepEqual(world().rec, { base: B, tree: TR }, "the copy stands on the record of the job it copies");
  assert.deepEqual(world({ latest: job(162585890018, 2, { name: "ci / Structural guards (tooling A)" }), first: job(162565628888, 1, { name: "ci / Structural guards (tooling A)" }) }).rec, { base: B, tree: TR });
  // The latest attempt's own record wins and nothing earlier is read.
  const B2 = "d".repeat(40);
  const own = world({ ann: { 162585890018: [{ title: "apex-guards", message: `mode=changed base=${B2}` }], 162565628888: note } });
  assert.deepEqual(own.rec, { base: B2, tree: "" });
  assert.equal(own.calls.some((p) => p.includes("/attempts/")), false, "no earlier attempt read when the latest carries a record");
  assert.equal(world({ latest: job(162565628888, 1), ann: { 162565628888: [] } }).calls.some((p) => p.includes("/attempts/")), false, "attempt 1 has nothing earlier");
  // Never another head, another job, or a job that really ran again.
  assert.deepEqual(world({ first: job(162565628888, 1, { head_sha: "f".repeat(40) }) }).rec, none, "another head sha");
  assert.deepEqual(world({ latest: job(162585890018, 2, { head_sha: undefined }), first: job(162565628888, 1, { head_sha: undefined }) }).rec, none, "no head sha to compare");
  assert.deepEqual(world({ first: job(162565628888, 1, { name: "Structural guards (tooling B)" }) }).rec, none, "another job's annotation");
  assert.deepEqual(world({ first: job(162565628888, 1, { started_at: "2026-12-29T14:39:00Z" }) }).rec, none, "other start time: not the copied job");
  assert.deepEqual(world({ first: job(162565628888, 1, { completed_at: "2026-12-29T14:44:00Z" }) }).rec, none, "other end time: not the copied job");
  assert.deepEqual(world({ first: job(162565628888, 1, { conclusion: "failure" }) }).rec, none, "the earlier job failed: the latest is a real re-run");
  assert.deepEqual(world({ latest: job(162585890018, 2, { conclusion: "failure" }) }).rec, none, "the latest copy is not a pass");
  assert.deepEqual(world({ first: job(162585890018, 1) }).rec, none, "the same job id is no earlier copy");
  assert.deepEqual(world({ first: null }).rec, none, "no such job in the earlier attempt");
  assert.deepEqual(world({ latest: job(162585890018, 2, { run_attempt: undefined }) }).rec, none, "no attempt number: nothing earlier to read");
  // Unread is never a fallback.
  assert.deepEqual(world({ ann: { 162565628888: note } }).rec, none, "the latest copy's annotations unread: no fallback");
  assert.equal(world({ ann: { 162565628888: note } }).calls.some((p) => p.includes("/attempts/")), false);
  assert.deepEqual(world({ ann: { 162585890018: [] } }).rec, none, "the earlier job's annotations unread");
  assert.deepEqual(world({ attempts: { 1: { error: "HTTP 502" } } }).rec, none, "the earlier attempt's jobs unread");
  assert.deepEqual(world({ ann: { 162565628888: [], 162585890018: [] } }).rec, none, "neither carries a record");
  // A copy of a copy (attempt 3 ← 2 ← 1): the walk goes back while each earlier job is the same copied job.
  const third = world({ latest: job(162599999999, 3), ann: { 162599999999: [], 162585890018: [], 162565628888: note },
    attempts: { 2: { json: { jobs: [job(162585890018, 2)] } }, 1: { json: { jobs: [job(162565628888, 1)] } } } });
  assert.deepEqual(third.rec, { base: B, tree: TR });
  assert.deepEqual(world({ latest: job(162599999999, 3), ann: { 162599999999: [], 162585890018: [], 162565628888: note },
    attempts: { 2: { json: { jobs: [job(162585890018, 2, { started_at: "2026-12-29T15:00:00Z" })] } }, 1: { json: { jobs: [job(162565628888, 1)] } } } }).rec, none, "a break in the chain stops the walk");
});
