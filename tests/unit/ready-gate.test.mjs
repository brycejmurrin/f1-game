/* ready-gate.test.mjs — the worker's pre-flip check as behaviour: the Structural guards verdict, the local
 * tooling-fast stamp, the Plan parser (`land:` exempt), the memory marker, the PR shape (open draft, not
 * conflicting) and the CLI over a fake API and a captured receipt (AGENTS.md rule 12; evidence #1111).
 *
 * Run: node --test tests/unit/ready-gate.test.mjs
 */
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  GUARDS_A, GUARDS_B, GUARDS_C, GUARDS_D, GUARDS_JOB, guardsVerdict, newestByName, localVerdict, evaluate, shaPrefixMatch,
  stampReadySha, planHash, planVerdict, SYNC_HINT_VERDICTS, withPlan, planRefusal, memoryVerdict, withMemory, memoryRefusal, pullShapeVerdict,
  resolveSha, verdictLine, mergeableProblem, draftProblem, main,
} from "../../tools/ci/ready-gate.mjs";
import { SYNC_VERDICTS } from "../../tools/ci/needs-sync.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";

const TMP = path.join(ROOT, "artifacts", "tmp");
fs.mkdirSync(TMP, { recursive: true });
const SHA = "a".repeat(40);
const run = (name, status, conclusion, id = 1) => ({ id, name, status, conclusion, started_at: "2026-10-06T11:00:00Z" });
const ASSOC = { number: 7, head: { sha: SHA, ref: "cursor/x", repo: { id: 10 } }, base: { ref: "deploy", repo: { id: 10 } } };
const workflow = (id = 81, suite = 71, patch = {}) => ({
  id, check_suite_id: suite, run_attempt: 1, event: "pull_request", path: ".github/workflows/ci.yml",
  head_sha: SHA, head_branch: ASSOC.head.ref, head_repository: ASSOC.head.repo, repository: ASSOC.base.repo,
  pull_requests: [ASSOC], status: "completed", conclusion: "success", ...patch,
});
const check = (job, w = workflow(), app = "github-actions") => ({
  ...job, head_sha: SHA, app: { slug: app }, check_suite: { id: w.check_suite_id },
  details_url: `https://github.com/brycejmurrin/f1-game/actions/runs/${w.id}/job/${job.id}`,
});
const GREEN = { state: "passed", evidence: "Structural guards success", code: 0, sha: SHA, source: "ci" };

test("guardsVerdict: the aggregator decides; its shards are the fallback when it was cancelled/skipped; a red or running shard blocks", () => {
  assert.equal(guardsVerdict([run(GUARDS_JOB, "completed", "success")]).code, 0);
  assert.equal(guardsVerdict([run(GUARDS_JOB, "completed", "failure"), run(GUARDS_A, "completed", "success", 2)]).state, "failed");
  assert.equal(guardsVerdict([run(GUARDS_JOB, "in_progress", null)]).state, "pending");
  const shards = (d) => [run(GUARDS_JOB, "completed", "cancelled"), run(GUARDS_A, "completed", "success", 2), run(GUARDS_B, "completed", "success", 3), run(GUARDS_C, "completed", "success", 4), run(GUARDS_D, "completed", d, 5)];
  assert.equal(guardsVerdict(shards("success")).state, "passed");
  assert.equal(guardsVerdict(shards("failure")).state, "failed", "the fourth shard counts (2026-10-24)");
  assert.equal(guardsVerdict([...shards("success").slice(0, 4), run(GUARDS_D, "queued", null, 5)]).state, "pending");
  assert.equal(guardsVerdict([run(GUARDS_A, "completed", "failure"), run(GUARDS_B, "completed", "success", 2)]).state, "failed");
  assert.equal(guardsVerdict([run("CI", "completed", "success")]).state, "none");
  // WP-L8: A+B green with C/D missing is pending, never passed.
  const ab = guardsVerdict([run(GUARDS_JOB, "completed", "cancelled"), run(GUARDS_A, "completed", "success", 2), run(GUARDS_B, "completed", "success", 3)]);
  assert.deepEqual([ab.state, ab.code, ab.evidence], ["pending", 1, `${GUARDS_C}, ${GUARDS_D} missing (all four tooling shards must report)`]);
  assert.equal(guardsVerdict([run(GUARDS_A, "completed", "success"), run(GUARDS_B, "completed", "success", 2), run(GUARDS_C, "completed", "success", 3)]).state, "pending");
  assert.equal(guardsVerdict([run(GUARDS_C, "completed", "failure")]).state, "failed", "a red shard fails even when others are missing");
});

test("newestByName: the newest attempt per name wins; a skipped run never hides a real result (#3862)", () => {
  const by = newestByName([run(GUARDS_JOB, "completed", "failure", 1), run(GUARDS_JOB, "completed", "success", 2), run(GUARDS_JOB, "completed", "skipped", 3)]);
  assert.equal(by.get(GUARDS_JOB).id, 2);
  assert.equal(guardsVerdict([run(GUARDS_JOB, "completed", "success", 1), run(GUARDS_JOB, "completed", "skipped", 2)]).state, "passed");
  assert.equal(newestByName([{ ...run(GUARDS_JOB, "queued", null, 0), started_at: null }, run(GUARDS_JOB, "completed", "success", 1)]).get(GUARDS_JOB).id, 1, "a queued attempt without started_at cannot reuse an old pass");
});

test("shaPrefixMatch: mutual prefixes of at least 7 hex", () => {
  assert.equal(shaPrefixMatch("abcdef1", "abcdef1234567890"), true);
  assert.equal(shaPrefixMatch("abcdef1234567890", "abcdef1"), true);
  assert.equal(shaPrefixMatch("abcdef1", "abcdef2"), false);
  assert.equal(shaPrefixMatch("abc", "abcdef1"), false);
});

/** A stamp + suite log pair under a scratch dir; `tree` makes a tree stamp, the log carries the same tree. */
function stamp(dirPrefix, { sha = SHA, tree = "", log = "= run passed", logTree = tree } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, dirPrefix));
  const stampPath = path.join(dir, "ready.sha"), logPath = path.join(dir, "suite.log");
  stampReadySha(sha, { tree, stampPath });
  fs.writeFileSync(logPath, `${logTree ? `= tree ${logTree}\n` : ""}${log}\n`);
  return { dir, opts: { stampPath, logPath, treeOf: () => TREE } };
}
const TREE = "c".repeat(40);

test("localVerdict: a bare-sha stamp matches the tip by prefix; the suite log must say passed; a tree stamp must be the tip's tree and the log's run", () => {
  const cases = [
    [stamp("rg-ok-"), SHA, "passed"],
    [stamp("rg-other-", { sha: "b".repeat(40) }), SHA, "failed"],
    [stamp("rg-red-", { log: "= run passed\n= run failed" }), SHA, "failed"],
    [stamp("rg-nolog-", { log: "nothing" }), SHA, "none"],
    [stamp("rg-tree-", { tree: TREE }), SHA, "passed"],
    [stamp("rg-tree-moved-", { tree: "d".repeat(40) }), SHA, "failed"],
    [stamp("rg-tree-log-", { tree: TREE, logTree: "d".repeat(40) }), SHA, "none"],
  ];
  try {
    for (const [s, tip, state] of cases) assert.equal(localVerdict(tip, s.opts).state, state, localVerdict(tip, s.opts).evidence);
    assert.equal(localVerdict(SHA, { ...cases[0][0].opts, stampPath: path.join(TMP, "missing.sha") }).state, "none");
    assert.equal(localVerdict("not-a-sha", cases[0][0].opts).state, "none");
    assert.equal(stampReadySha("zz"), false); assert.equal(stampReadySha(SHA, { tree: "short", stampPath: "/nowhere" }), false);
  } finally { for (const [s] of cases) fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test("a tree stamp agrees with the tip once exactly the verified edits are committed (work-tree-id)", async () => {
  const { workTreeId, commitTreeId } = await import("../../tools/lib/work-tree-id.mjs");
  const dir = fs.mkdtempSync(path.join(TMP, "ready-gate-tree-"));
  const g = gitIn(dir);
  try {
    initRepo(dir);
    fs.writeFileSync(path.join(dir, "a.js"), "1\n"); commitAll(dir, "base");
    assert.equal(workTreeId(dir), commitTreeId("HEAD", dir), "a clean tree is HEAD's tree");
    fs.writeFileSync(path.join(dir, "a.js"), "2\n"); fs.writeFileSync(path.join(dir, "new.test.mjs"), "x\n");
    const dirty = workTreeId(dir);
    assert.notEqual(dirty, commitTreeId("HEAD", dir));
    commitAll(dir, "the verified edits");
    const tip = g("rev-parse", "HEAD");
    assert.equal(commitTreeId("HEAD", dir), dirty, "commit exactly what was verified and the gate's comparison agrees");
    const s = stamp("rg-real-tree-", { sha: tip, tree: dirty });
    assert.equal(localVerdict(tip, { ...s.opts, treeOf: (sha) => commitTreeId(sha, dir) }).state, "passed");
    fs.rmSync(s.dir, { recursive: true, force: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test("evaluate (#10653-3, D-046): a pending draft CI run blocks the flip even with a green local stamp; no CI run at all falls back to the stamp", () => {
  const s = stamp("rg-d046-");
  try {
    const pending = evaluate({ sha: SHA, request: github({ checks: [run(GUARDS_JOB, "in_progress", null)] }), localOpts: s.opts });
    assert.deepEqual([pending.state, pending.code, pending.source], ["pending", 1, "ci"], "the stamp does not stand in for a live draft run");
    assert.equal(pending.evidence.endsWith(" — D-046: the draft CI run must finish before the ready flip (a local stamp does not stand in for a live run); re-run with --wait"), true, pending.evidence);
    const queued = evaluate({ sha: SHA, request: github({ checks: [] }), localOpts: s.opts });
    assert.deepEqual([queued.state, queued.source], ["pending", "ci"], "a run with no guards check yet is live too");
    const none = evaluate({ sha: SHA, request: github({ workflows: [], checks: [] }), localOpts: s.opts });
    assert.deepEqual([none.state, none.source], ["passed", "local"], "no ci.yml run on the tip: the stamp decides");
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test("evaluate: CI decides when it has; a none CI falls back to a green local stamp, a pending one waits; an API error with no stamp is exit 3", () => {
  const s = stamp("rg-eval-");
  const checks = (...runs) => github({ checks: runs });
  try {
    assert.equal(evaluate({ sha: SHA, request: checks(run(GUARDS_JOB, "completed", "success")), localOpts: s.opts }).source, "ci");
    const red = evaluate({ sha: SHA, request: checks(run(GUARDS_JOB, "completed", "failure")), localOpts: s.opts });
    assert.deepEqual([red.state, red.code], ["failed", 1], "CI failure refuses even with a local stamp");
    const pending = evaluate({ sha: SHA, request: checks(run(GUARDS_JOB, "in_progress", null)), localOpts: s.opts });
    assert.deepEqual([pending.state, pending.source], ["pending", "ci"], "D-046: a live draft run waits");
    const down = evaluate({ sha: SHA, request: () => ({ error: "HTTP 502" }), localOpts: s.opts });
    assert.deepEqual([down.state, down.source], ["passed", "local-fallback"]);
    const none = evaluate({ sha: SHA, request: () => ({ error: "HTTP 502" }), localOpts: { ...s.opts, stampPath: path.join(TMP, "missing.sha") } });
    assert.deepEqual([none.state, none.code], ["unknown", 3]);
    assert.equal(evaluate({ sha: SHA, localOnly: true, request: () => { throw new Error("no API in --local"); }, localOpts: s.opts }).source, "local");
    // pagination: a later page's error fails closed
    let page = 0;
    const paged = (p) => { page++; return p.includes("page=2") ? { error: "HTTP 500" } : { json: { workflow_runs: Array.from({ length: 100 }, (_, i) => workflow(i + 1)), total_count: 150 } }; };
    assert.equal(evaluate({ sha: SHA, request: paged, localOpts: { ...s.opts, stampPath: path.join(TMP, "missing.sha") } }).code, 3);
    assert.equal(page, 2);
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test("ready gate refuses foreign suite and cross-suite shard assembly", () => {
  const localOpts = { exists: () => false };
  const verify = (options, pull = ASSOC) => evaluate({ sha: SHA, pull, request: github(options), localOpts });
  const passed = run(GUARDS_JOB, "completed", "success", 50);
  const failed = run(GUARDS_JOB, "completed", "failure", 40);
  const own = workflow();
  const otherPr = workflow(82, 72, { pull_requests: [{ ...ASSOC, number: 8 }] });
  const dispatch = workflow(83, 73, { event: "workflow_dispatch" });
  const wrongBase = workflow(84, 74, { pull_requests: [{ ...ASSOC, base: { ...ASSOC.base, ref: "other" } }] });
  const wrongWorkflow = workflow(85, 75, { path: ".github/workflows/other.yml" });
  const missingPr = workflow(86, 76, { pull_requests: [] });
  const ambiguousPr = workflow(87, 77, { pull_requests: [ASSOC, { ...ASSOC, number: 8 }] });
  const wrongRepository = workflow(88, 78, { head_repository: { id: 99 } });
  const foreign = [otherPr, dispatch, wrongBase, wrongWorkflow, missingPr, ambiguousPr, wrongRepository];
  const supplied = [check(failed, own), check(passed, own, "not-actions"), ...foreign.map((w) => check(passed, w))];
  assert.equal(verify({ workflows: [own, ...foreign], checks: supplied }).state, "failed");
  assert.equal(verify({ workflows: [own, ...foreign], checks: supplied.slice(1) }).code, 1);
  assert.equal(verify({ checks: [check(passed), { ...check(failed), details_url: check(failed, otherPr).details_url }] }).state, "passed");
  const older = workflow(80, 70);
  const shards = [GUARDS_A, GUARDS_B, GUARDS_C, GUARDS_D].map((name, i) => run(name, "completed", "success", 100 + i));
  assert.equal(verify({ checks: shards }).state, "passed");
  assert.equal(verify({ workflows: [own, older], checks: [...shards.slice(0, 2), ...shards.slice(2).map((j) => check(j, older))] }).state, "pending");
  assert.equal(verify({ workflows: [own, older], checks: [run(GUARDS_JOB, "completed", "skipped"), ...shards.map((j) => check(j, older))] }).state, "passed", "a CI-ignored suite does not hide the earlier evidence");
  assert.equal(verify({ workflows: [own, older], checks: shards.map((j) => check(j, older)) }).state, "pending", "an unreported newer suite does not reuse an older pass");
  const unpinned = evaluate({ sha: SHA, request: github({ workflows: [own, otherPr], checks: [passed] }), localOpts });
  assert.match(unpinned.evidence, /pass --pr/);
});

test("ready gate uses only checks from the selected suite's current attempt", () => {
  const rerun = workflow(81, 71, { run_attempt: 2 });
  const shards = [GUARDS_A, GUARDS_B, GUARDS_C, GUARDS_D].map((name, i) => run(name, "completed", "success", 200 + i));
  const checks = [run(GUARDS_JOB, "completed", "success", 100), ...shards];
  const old = { id: 100, head_sha: SHA, run_id: 81, run_attempt: 1, check_run_url: "https://api.github.com/repos/brycejmurrin/f1-game/check-runs/100" };
  const jobs = shards.map(({ id }) => ({ ...old, id, run_attempt: 2, check_run_url: `https://api.github.com/repos/brycejmurrin/f1-game/check-runs/${id}` }));
  const verify = (selected) => evaluate({
    sha: SHA, pull: ASSOC, localOpts: { exists: () => false }, request: github({ workflows: [rerun], checks, jobs: selected }),
  });
  assert.equal(verify([old, ...jobs.slice(0, 3)]).state, "pending", "a previous attempt's green aggregator cannot clear an incomplete rerun");
  assert.equal(verify([old, ...jobs]).state, "passed", "four guards from one suite and attempt clear the fallback");
});

const body = (plan) => `## Goal\nfix it\n\n## Plan\n${plan}\n\n## Status\n- [ ] not a plan item\n`;

test("planVerdict: ticked, struck, deferred and `land:` items close; unticked ones stay open; only the Plan section counts", () => {
  assert.deepEqual(planVerdict(body("- [x] a\n- [ ] ~~b~~ — dropped\n- [~] c\n- [ ] Deferred: d\n- [ ] land: flip ready, add `land`\n- [ ] **land:** bold")), { state: "done", items: 6, open: [] });
  const open = planVerdict(body("- [x] a\n- [ ] write the test\n- [ ] \n- [ ] READY to ORCH A via agent-msg"));
  assert.deepEqual([open.state, open.items, open.open], ["open", 4, ["write the test", "(empty item)"]], "the older `READY to` terminal item is still exempt");
  assert.equal(planVerdict(body("- [x] a\n<!-- - [ ] example in a comment -->")).state, "done", "HTML comments are not items");
  assert.equal(planVerdict("## Goal\nx\n").state, "none");
  assert.equal(planVerdict(body("prose only")).state, "none");
  const tpl = fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8");
  assert.equal(planVerdict(tpl).state, "open", "the untouched template is open");
  const cursor = `## Plan\n- [ ] outer stale\n<!-- CURSOR_AGENT_PR_BODY_BEGIN -->\n## Plan\n- [x] agent ticked\n<!-- CURSOR_AGENT_PR_BODY_END -->`;
  assert.equal(planVerdict(cursor).state, "done", "Cursor's agent slice wins when it carries a Plan (#2899)");
});

test("planVerdict: every ## Plan section counts and fenced items never do (#10509 H1-4, H1-5)", () => {
  assert.deepEqual(planVerdict("## Plan\n- [x] a\n## Notes\nx\n## Plan\n- [ ] x\n").open, ["x"], "a second Plan section is read");
  assert.equal(planVerdict(body("- [x] a\n```\n- [ ] fenced\n```")).state, "done", "a fenced item is not open");
  assert.equal(planVerdict("## Plan\n```\n- [ ] only fenced\n```\n").state, "none", "a Plan of fenced items only has no items");
});

test("planHash: a one-Plan body hashes as before; an edit in a second Plan section moves the hash", () => {
  const one = body("- [x] a\n- [ ] b");
  assert.equal(planHash(one), planHash(one + "\n## Later\nmore prose"), "outside the Plan does not move it");
  const two = "## Plan\n- [x] a\n## Notes\nx\n## Plan\n- [ ] x\n";
  assert.notEqual(planHash(two), planHash(two.replace("- [ ] x", "- [x] x")));
});

test("the sync hint names every needs-sync SYNC_VERDICTS entry (#10509 H7-3)", () => {
  assert.deepEqual([...SYNC_HINT_VERDICTS], [...SYNC_VERDICTS], "ready-gate's copy matches needs-sync");
  const out = [];
  assert.equal(main(["--max-behind"], { log: (...a) => out.push(a.join(" ")) }), 1);
  const said = /needs-sync\.mjs says (\S+)/.exec(out.join("\n"));
  assert.deepEqual(said && said[1].split("|"), [...SYNC_VERDICTS], "the --max-behind refusal names every sync verdict");
});

test("planVerdict on edited bodies (moved from pr-body.test.mjs): a struck or deferred item closes, `**now:**` stays open", () => {
  const plan = "<!-- example:\n       - [x] done — sample\n       - [ ] todo -->\n- [ ] **now:** first step\n- [ ] second step\n- [x] third — sha";
  assert.deepEqual(planVerdict(body(plan)).open, ["**now:** first step", "second step"], "commented example items do not count");
  assert.deepEqual(planVerdict(body(plan.replace("- [ ] second step", "- [ ] ~~second step~~ — covered by #5"))).open.length, 1, "struck closes");
  assert.deepEqual(planVerdict(body(plan.replace("- [ ] second step", "- [~] second step"))).open.length, 1, "deferred closes");
});

test("#5404 option (a): the template's `**now:**` item is open at ready time, and the refusal says to tick it or fold it into `land:`", () => {
  const v = withPlan(GREEN, body("- [x] a\n- [ ] now: wait for CI\n- [ ] land: x"));
  assert.deepEqual([v.state, v.code, v.plan.open], ["plan-open", 1, ["now: wait for CI"]]);
  assert.equal(v.evidence.split("; ")[1], "the `**now:**` item counts: at the ready flip tick it with its evidence, or move what is left of it into the `land:` item (skill steward §Land)");
  assert.equal(withPlan(GREEN, body("- [x] a\n- [ ] land: wait for CI, then `land`")).code, 0, "folded into land: the Plan is closed");
  const tpl = fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8");
  assert.equal(tpl.split("\n").map((l) => l.trim()).filter((l) => l === "it counts as OPEN for the gate: before the ready flip tick it with its evidence, or").length, 1, "the template says it");
});

test("withPlan: an open Plan turns a green tip into plan-open (exit 1); no Plan warns; red and no-PR pass through", () => {
  const v = withPlan(GREEN, body("- [ ] one\n- [ ] two\n- [ ] three\n- [ ] four"));
  assert.deepEqual([v.state, v.code], ["plan-open", 1]);
  assert.ok(v.evidence.startsWith('4 of 4 Plan item(s) open: "one", "two", "three", ...'), v.evidence);
  assert.equal(withPlan(GREEN, body("- [x] one")).code, 0);
  assert.equal(withPlan(GREEN, "## Goal\nx").state, "plan-missing");
  assert.equal(withPlan(GREEN, "## Goal\nx", "fold-bot[bot]").code, 0);
  assert.equal(withPlan({ ...GREEN, state: "failed", code: 1 }, body("- [ ] x")).state, "failed");
  assert.equal(withPlan(GREEN, null), GREEN);
});

test("memoryVerdict / withMemory: .claude/memory/ edits need `memory-change: <reason>` or the label; a missing file list fails closed", () => {
  assert.equal(memoryVerdict(["js/core/log.js"]).state, "ok");
  assert.equal(memoryVerdict([".claude/memory/MEMORY.md"], { body: "touches memory" }).state, "memory-leak", "a bare word is no marker");
  assert.equal(memoryVerdict([".claude/memory/MEMORY.md"], { body: "memory-change:" }).state, "memory-leak", "a marker needs a reason");
  assert.equal(memoryVerdict([".claude/memory/MEMORY.md"], { body: "memory-change: retire a stale entry" }).state, "ok");
  assert.equal(memoryVerdict([".claude/memory/x.md"], { labels: ["Memory-Change"] }).state, "ok");
  assert.equal(memoryVerdict(["./.claude/memory/x.md"]).state, "memory-leak");
  assert.deepEqual([withMemory(GREEN, [".claude/memory/x.md"]).state, withMemory(GREEN, [".claude/memory/x.md"]).code], ["memory-leak", 1]);
  assert.equal(withMemory(GREEN, null, { filesError: "HTTP 500" }).state, "memory-unknown");
  assert.equal(withMemory(GREEN, null).code, 0, "no file list and no error: nothing to judge");
  assert.equal(withMemory({ ...GREEN, state: "failed", code: 1 }, [".claude/memory/x.md"]).state, "failed");
});

/** A fake GitHub for the PR, its files, and workflow, suite and attempt evidence. */
function github({ files = [{ filename: "js/core/log.js" }], pull = {}, checks = [run(GUARDS_JOB, "completed", "success")], workflows = [workflow()], jobs = [] } = {}) {
  const pr = { ...ASSOC, state: "open", draft: true, mergeable_state: "clean", body: body("- [x] done"), title: "t", labels: [], changed_files: files.length, ...pull };
  return (p) => {
    if (p === "pulls/7") return { json: pr };
    if (p.startsWith("pulls/7/files")) { const page = Number((p.match(/[?&]page=(\d+)/) || [])[1] || 1); return { json: files.slice((page - 1) * 100, page * 100) }; }
    if (p.startsWith("actions/workflows/ci.yml/runs?")) return { json: { workflow_runs: workflows } };
    if (p.startsWith("actions/runs/81/attempts/2/jobs?")) return { json: { jobs } };
    const suite = Number(p.match(/^check-suites\/(\d+)\/check-runs\?/)?.[1]);
    if (suite) return { json: { check_runs: checks.map((c) => c.check_suite ? c : check(c, workflows[0])).filter((c) => c.check_suite.id === suite) } };
    return { error: `unexpected ${p}` };
  };
}

test("resolveSha --pr: head, body, labels, draft/state and the full file list (both rename paths); a short or failed list is filesError", () => {
  const many = Array.from({ length: 150 }, (_, i) => ({ filename: `f${i}` }));
  const r = resolveSha({ pr: 7, request: github({ files: many, pull: { labels: [{ name: "priority" }], draft: false, state: "closed" } }) });
  assert.deepEqual([r.sha, r.pr, r.branch, r.labels, r.draft, r.state, r.files.length, r.filesError], [SHA, 7, "cursor/x", ["priority"], false, "closed", 150, null]);
  const ren = resolveSha({ pr: 7, request: github({ files: [{ filename: "docs/x.md", previous_filename: ".claude/memory/x.md" }] }) });
  assert.deepEqual(ren.files, ["docs/x.md", ".claude/memory/x.md"]);
  assert.ok(/incomplete files list: received 1 of 3/.test(resolveSha({ pr: 7, request: github({ files: [{ filename: "a" }], pull: { changed_files: 3 } }) }).filesError));
  const down = resolveSha({ pr: 7, request: (p) => (p === "pulls/7" ? github()(p) : { error: "HTTP 500" }) });
  assert.deepEqual([down.files, down.filesError], [null, "HTTP 500"]);
  assert.ok(/HTTP 404/.test(resolveSha({ pr: 7, request: () => ({ error: "HTTP 404" }) }).error));
  assert.ok(resolveSha({ pr: "x" }).error);
  assert.equal(resolveSha({ sha: "deadbeefcafe" }).sha, "deadbeefcafe", "a bare hex tip not in this clone passes through");
});

test("the PR shape: an open draft that is not conflicting; dirty refuses, unknown asks for a re-read, ready/closed have nothing to flip", () => {
  assert.equal(mergeableProblem("clean"), null); assert.equal(mergeableProblem("behind"), null);
  assert.equal(mergeableProblem("dirty").state, "dirty"); assert.equal(mergeableProblem("unknown").state, "unknown");
  assert.equal(draftProblem({ state: "open", draft: true }), null);
  assert.equal(draftProblem({ state: "open", draft: false }).state, "not-draft");
  assert.equal(draftProblem({ state: "closed", draft: false, merged: true }).state, "closed");
  assert.ok(verdictLine({ ...GREEN }).includes(`sha=${SHA} source=ci`), "the line carries the FULL sha (#2430)");
});

test("pullShapeVerdict refuses Plan and memory before Structural guards (cheap shape gate)", () => {
  const base = { pr: 7, body: body("- [x] done"), author: "u", files: ["js/core/log.js"], labels: [], filesError: null };
  assert.equal(pullShapeVerdict(base), null);
  assert.equal(pullShapeVerdict({ ...base, body: body("- [ ] open") }).state, "plan-open");
  assert.equal(memoryRefusal([".claude/memory/x.md"]).state, "memory-leak");
});

test("main --pr --precheck: shape ok exits 0 without calling judge; plan-open exits 1 without judge", () => {
  const judged = [];
  const deps = (request) => ({
    request, judge: (a) => { judged.push(a); return evaluate({ ...a, localOpts: { exists: () => false } }); },
    log: (...a) => logs.push(a.join(" ")),
  });
  const logs = [];
  assert.equal(main(["--pr", "7", "--precheck"], deps(github())), 0);
  assert.equal(judged.length, 0, "precheck must not call judge");
  assert.ok(logs.some((l) => l.includes("precheck-passed")), logs.join("\n"));
  logs.length = 0; judged.length = 0;
  assert.equal(main(["--pr", "7", "--precheck"], deps(github({ pull: { body: body("- [ ] open") } }))), 1);
  assert.equal(judged.length, 0, "plan-open must short-circuit before judge");
});

test("main --pr --precheck: a clean shape writes no pass receipt", () => {
  const receipts = [];
  const logs = [];
  assert.equal(main(["--pr", "7", "--precheck"], {
    request: github(),
    judge: (a) => evaluate({ ...a, localOpts: { exists: () => false } }),
    receipt: (d) => receipts.push(d),
    log: (...a) => logs.push(a.join(" ")),
  }), 0);
  assert.equal(receipts.length, 0, "precheck pass must not write a ready-gate receipt");
});

test("main --pr: green draft + closed Plan exits 0 and writes an ok receipt; each refusal exits 1 with a refused receipt; unknown re-reads; API error exits 3", () => {
  const s = stamp("rg-main-");
  const receipts = [], logs = [], slept = [], judged = [];
  const deps = (request) => ({
    request, judge: (a) => { judged.push(a); return evaluate({ ...a, localOpts: s.opts }); },
    receipt: (d) => receipts.push(d), sleep: (x) => slept.push(x), log: (...a) => logs.push(a.join(" ")),
  });
  try {
    judged.length = 0;
    assert.equal(main(["--pr", "7"], deps(github())), 0);
    assert.deepEqual({ ...receipts.at(-1), planHash: /^[0-9a-f]{64}$/.test(receipts.at(-1).planHash) }, { pr: 7, head: SHA, ok: true, evidence: "", planHash: true });
    assert.ok(logs.at(-1).startsWith(`[ready-gate] = ready-gate passed — Structural guards success sha=${SHA}`), logs.at(-1));
    const judgedBefore = judged.length;
    assert.equal(main(["--pr", "7"], deps(github({ pull: { body: body("- [ ] open") } }))), 1);
    assert.equal(judged.length, judgedBefore, "plan-open short-circuits before Structural guards");
    assert.ok(receipts.at(-1).ok === false && receipts.at(-1).evidence.startsWith("plan-open:"), JSON.stringify(receipts.at(-1)));
    assert.equal(main(["--pr", "7"], deps(github({ files: [{ filename: ".claude/memory/x.md" }] }))), 1);
    assert.ok(receipts.at(-1).evidence.startsWith("memory-leak:"));
    assert.equal(main(["--pr", "7"], deps(github({ checks: [run(GUARDS_JOB, "completed", "failure")] }))), 1);
    assert.equal(main(["--pr", "7"], deps(github({ pull: { draft: false } }))), 1);
    assert.ok(receipts.at(-1).evidence.startsWith("not-draft:"));
    assert.equal(main(["--pr", "7"], deps(github({ pull: { mergeable_state: "dirty" } }))), 1);
    assert.ok(receipts.at(-1).evidence.startsWith("conflicting:"));
    const states = ["unknown", "unknown", "clean"];
    let reads = 0;
    const flaky = (p) => (p === "pulls/7" ? { json: { ...github()(p).json, mergeable_state: states[Math.min(reads++, 2)] } } : github()(p));
    assert.equal(main(["--pr", "7"], deps(flaky)), 0, "clean on the third read");
    assert.deepEqual(slept, [2, 4]);
    slept.length = 0; reads = 0; states.fill("unknown");
    assert.equal(main(["--pr", "7"], deps(flaky)), 1);
    assert.deepEqual(slept, [2, 4, 8], "three re-reads, then conflicting refuses");
    const n = receipts.length;
    assert.equal(main(["--pr", "7"], deps(() => ({ error: "HTTP 500" }))), 3);
    assert.equal(receipts.length, n, "no receipt on an API error");
    assert.equal(main(["--sha", SHA, "--local"], deps(() => { throw new Error("no API"); })), 0, "--local never calls GitHub");
    assert.equal(receipts.length, n, "no receipt without --pr");
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test("--wait judges the latest PR snapshot and keeps its original head pin", () => {
  const openPlan = body("- [ ] Verify");
  const donePlan = body("- [x] Verify");
  const initial = { sha: SHA, pr: 7, state: "open", draft: true, mergeableState: "clean", files: [], labels: [] };
  for (const [before, after, expected, state] of [
    [{ body: donePlan }, { body: donePlan }, 0, "passed"],
    [{ body: donePlan }, { body: openPlan }, 1, "plan-open"],
    [{ body: donePlan }, { draft: false }, 1, "not-draft"],
    [{ body: donePlan }, { mergeableState: "dirty" }, 1, "conflicting"],
    [{ body: donePlan }, { sha: "b".repeat(40) }, 1, "moved"],
    [{ body: donePlan }, { error: "offline" }, 3, "unknown"],
  ]) {
    const snapshots = [{ ...initial, ...before }, { ...initial, ...before, ...after }];
    const checks = [{ ...GREEN, state: "pending", code: 1 }, GREEN];
    const receipts = [], lines = [];
    const rc = main(["--pr", "7", "--wait"], {
      resolve: () => snapshots.shift(), judge: () => checks.shift(), sleep: () => {}, now: () => 1,
      receipt: r => receipts.push(r), log: (...args) => lines.push(args.join(" ")),
    });
    assert.equal(rc, expected, state);
    assert.ok(lines.some(line => line.includes(`= ready-gate ${state}`)), lines.join("\n"));
    if (["moved", "unknown"].includes(state)) assert.equal(receipts.length, 0);
    else {
      assert.equal(receipts[0].ok, expected === 0);
      assert.equal(receipts[0].planHash, planHash(after.body ?? before.body));
    }
  }
});

test("nextAction: the flip and the land label are gh api REST lines, never the retired GitHub MCP (#8056 P4)", async () => {
  const { nextAction } = await import("../../tools/ci/ready-gate.mjs");
  const land = "next: gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f 'labels[]=land'   (one POST per issue, several labels[] allowed; skill steward references/labels.md)";
  assert.deepEqual(nextAction("passed", 7), ["next: gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review", land]);
  assert.deepEqual(nextAction("not-draft", 7), [`${land}   (already ready: flip nothing; add land only)`]);
  assert.equal(nextAction("refused", 7), null);
  assert.equal(nextAction("passed", 0), null);
});

test("a ready PR that already carries `land` is not told to add it again (#11958)", async () => {
  const { nextAction, draftProblem: dp } = await import("../../tools/ci/ready-gate.mjs");
  const opts = { labels: [{ name: "lane:claude" }, { name: "land" }] };
  assert.equal(nextAction("not-draft", 7, undefined, opts), null);
  assert.deepEqual(nextAction("passed", 7, undefined, { labels: ["land"] }),
    ["next: gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review"]);
  assert.equal(dp({ state: "open", draft: false, labels: ["land"] }).evidence,
    "PR is already ready for review and carries `land`: let the gate check run");
  assert.equal(dp({ state: "open", draft: false, labels: ["lane:claude"] }).evidence,
    "PR is already ready for review: add the `land` label and let the gate check run");
});

test("ship-pr: runs ready-gate; a pass prints the REST flip and the land label call, a refusal prints neither; nothing is flipped itself", async () => {
  const { main: ship, nextCalls } = await import("../../tools/ci/ship-pr.mjs");
  const out = [], seen = [];
  const go = (argv, code) => { out.length = 0; return [ship(argv, { run: (a) => (seen.push(a), code), log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { body: "" } }), getComments: () => ({ json: [] }), env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_ship_pr_test" } }), out.join("\n")]; };
  let [rc, text] = go(["--pr", "7"], 0);
  assert.equal(rc, 0);
  assert.deepEqual(seen.at(-1), ["--pr", "7"]);
  const parts = ["gh api -X POST repos/brycejmurrin/f1-game/pulls/7/ccr/ready_for_review", "a later push: re-run ship-pr", "10 min", "gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f 'labels[]=land'"];
  assert.deepEqual(parts.filter((x) => !text.includes(x)), [], "both calls, the re-run note and the receipt-age note are printed");
  [rc, text] = go(["--pr", "7"], 1);
  assert.equal(rc, 1);
  assert.deepEqual(parts.filter((x) => text.includes(x)), [], "a refusal prints neither call");
  [rc] = go(["--pr", "x; rm"], 0);
  assert.equal(rc, 1, "a non-numeric PR is a usage error");
  assert.equal(nextCalls(9, "o/r").length, 4, "step 0 (unsubscribe first), the flip, the label, the one-call form");
});

test("ship-pr on plan-open prints the exact Plan edit: each open line, its ticked and struck forms, the now: fold and a missing land: line (retro 2026-11-25 item 7)", async () => {
  const { main: ship, planEdit, LAND_LINE } = await import("../../tools/ci/ship-pr.mjs");
  const body = ["## Goal", "x", "## Plan", "- [x] tests green — abc", "- [ ] **now:** wire the alarm", "  * [ ] docs row", "- [ ] ~~old~~ — dropped", "## Verified", "- [ ] not a plan item"].join("\n");
  const lines = planEdit(body, "0123456789abcdef", 7);
  const EV = "'01234567: <evidence: the verdict line, test or run that proves it>'";
  const GB = "node tools/ci/gh-body.mjs --pr 7";
  assert.deepEqual(lines, [
    "Plan edit (2 open of 4): prefer the ONE combined gh-body call at the end (one body PATCH); the per-item lines pick tick or strike per item; then re-run ship-pr.",
    "  was:    - [ ] **now:** wire the alarm",
    `  tick:   ${GB} --tick 'wire the alarm' --evidence ${EV}`,
    `  strike: ${GB} --drop 'wire the alarm' --why '<why>'`,
    `  or fold what is left into the land: line: ${LAND_LINE} (after: wire the alarm)`,
    "  was:      * [ ] docs row",
    `  tick:   ${GB} --tick 'docs row' --evidence ${EV}`,
    `  strike: ${GB} --drop 'docs row' --why '<why>'`,
    `  add as the LAST Plan item (it never blocks): ${GB} --append '${LAND_LINE}'`,
    `  all in ONE call (one PATCH; swap a --tick for --drop <key> --why '<why>' to strike): ${GB} --tick 'wire the alarm' --evidence ${EV} --tick 'docs row' --evidence ${EV} --append '${LAND_LINE}'`,
  ], "each open line as it stands, its gh-body tick / strike commands, the now: fold, a missing land: line, then ONE combined call; nothing outside ## Plan");
  // #9657: the combined call, run through gh-body's own argv → ops → applyOps, ticks both items in ONE result (one PATCH).
  const { planOps, applyOps } = await import("../../tools/ci/gh-body.mjs");
  const cmd = lines.at(-1).slice(lines.at(-1).indexOf(GB) + GB.length);
  const words = [...cmd.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map((m) => m[1] !== undefined ? m[1].replace(/'\\''/g, "'") : m[2]);
  const seq = [];
  for (let i = 0; i < words.length; i += 2) seq.push({ name: words[i], value: words[i + 1] });
  const plan = planOps(seq);
  assert.ok(!plan.error, plan.error);
  const res = applyOps(body, plan.ops);
  assert.ok(!res.error, res.error);
  assert.equal(res.changes.length, 3, "two ticks and the land: append, all in one result");
  const ticked = res.body.split("\n").filter((l) => /\[x\] .*(wire the alarm|docs row)/.test(l));
  assert.equal(ticked.length, 2, `both open items ticked in one body:\n${res.body}`);
  assert.deepEqual(planEdit(res.body, "s").filter((l) => !l.includes("land:")), [], "after the one call only the land: line is open");
  const withLand = body.replace("## Verified", "- [ ] land: ready → land → gate\n## Verified");
  assert.equal(planEdit(withLand, "s").filter((l) => l.startsWith("  add as the LAST")).length, 0, "a Plan with a land: line is not told to add one");
  assert.deepEqual(planEdit("## Plan\n- [x] done — s\n- [ ] land: go", "s"), [], "a closed Plan needs no edit");
  assert.deepEqual(planEdit("no plan", "s"), []);
  const out = [];
  assert.equal(ship(["--pr", "7"], { run: () => 1, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { body, head: { sha: "0123456789abcdef" } } }), getComments: () => ({ json: [] }) }), 1);
  assert.equal(out[0], lines[0], "the refusal prints the edit first");
  assert.equal(out.at(-1), "ready-gate refused #7: fix what its `= ready-gate` line names, then re-run ship-pr (no flip, no `land` yet)");
});

test("a body with no ## Plan: ready-gate and the merge gate agree (both refuse; a bot's PR passes both)", async () => {
  // merge-gate.mjs planRow refuses a Plan-less body (except a *[bot] author) and ready-gate used to pass it with a
  // warning, so a PR cleared ready-gate and then failed the merge gate. This pins the two to the same answer.
  const { planRow } = await import("../../tools/ci/merge-gate.mjs");
  const body = "## Goal\nx";
  for (const author of ["someone", "fold-bot[bot]"]) {
    const gate = planRow(body, author), ready = withPlan(GREEN, body, author);
    assert.equal(ready.code === 0, gate.ok, `${author}: ready-gate code ${ready.code} vs merge-gate plan row ok=${gate.ok}`);
  }
});

test("#11486 P2: a non-finite or negative --timeout is refused with exit 1 and the usage line", () => {
  for (const bad of [["--wait", "--timeout", "abc"], ["--wait", "--timeout", "-5"], ["--wait", "--timeout"]]) {
    const out = [];
    const resolve = () => { throw new Error("resolve must not run on a bad --timeout"); };
    assert.equal(main(bad, { log: (...a) => out.push(a.join(" ")), resolve }), 1, bad.join(" "));
    assert.match(out.join("\n"), /--timeout needs a finite, non-negative number/);
    assert.match(out.join("\n"), /^usage: node tools\/ci\/ready-gate\.mjs/m);
  }
});
