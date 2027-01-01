// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// tooling-fast-runner — the scheduler and the bounds of tools/ci/tooling-fast.mjs.
//
// Two behaviours added 2026-09-25, each pinned by running the real runner:
//   * LONGEST FIRST: files start in recorded-duration order (unmeasured first),
//     so a slow file never starts last and runs alone while the pool idles;
//   * A HUNG FILE FAILS BY NAME: node's --test-timeout bounds each test, and a
//     per-file wall kills a child that never exits — instead of the file running
//     to the CI job's timeout-minutes and the job reporting a nameless `cancelled`.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS_FAST_TEST_FILES } from "../../tools/ci/docs-fast-tests.mjs";
import { spawnSync } from "node:child_process";
import { nodeRun } from "../helpers/node-run.mjs";
import { verificationIdentity, beginVerification, finishVerification, readVerification, verificationPath, verificationMarker } from "../../tools/ci/verification-receipt.mjs";
import { buildToolingFastPinIndex, estimateToolingFast, runToolingFast, scheduleLongestFirst, loadTimings, mergeMeasuredTimings, capTimingSample, TIMING_OUTLIER_FACTOR, TIMINGS_FILE, TOOLING_FAST_FILES,
  parseToolingFastArgv, TOOLING_FAST_USAGE, tapFailureDetail, applyFileShard, tapSummary, emptyRunReason, UNIT_ENTRY, eligibleGuardPass, ALL_SKIP_OK,
  loadCachedPinIndex, pinIndexStamp, AWAIT_POLL_MS,
  selectToolingFastChanged, shardsCoveringFiles, DEFAULT_JOBS, AUTO_JOBS, AUTO_JOBS_MAX_LOAD, autoJobs, LOAD_SENSITIVE_FILES, JOBS_BACKOFF_LOAD,
  effectiveJobs, readLoad1, changedHeader, EMPTY_DIFF_MESSAGE,
  isScriptTagOnlyIndexHtmlDiff, isScriptsOnlyPackageJsonDiff, isVersionOnlySwJsDiff, unifiedDiffContentLines, widenedLine, ciShardFiles,
  LONG_RUN_HINT, LONG_RUN_MS, NARROW_INFRA_TESTS, guardsScope, buildDataDirReaders, closingLine, workflowFailureAnnotations,
  gateVmMatches, gateVmPool, gateVmLine, CSS_SCAN_TEST_RE, ROSTER_SOURCE_RE, ROSTER_READER_MAX_MS, rosterReaders,
  GUARDS_HARD_FULL, TRAIN_HEAD_RE, CSS_TREE_SCAN_VIA_TOOL, cssTreeScanners, groupsMembershipDelta, mergeInProgress, mergeInProgressMessage,
  lastReport }
  from "../../tools/ci/tooling-fast.mjs";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { guardsRanFiles } from "../../tools/ci/tooling-fast-select.mjs";
import { defaultFiles } from "../../tools/check/vstd-lint.mjs";
import { GUARDS_CASES, guardsRecall } from "../../tools/ci/select-recall.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";




const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "apex-tf-"));

test("verification receipts separate a suite verdict from current source applicability", () => {
  const dir = tmp(), logPath = path.join(dir, "suite.log");
  const source = { root: dir, head: "a".repeat(40), tree: "b".repeat(40) };
  try {
    fs.mkdirSync(path.join(dir, "tests", "unit"), { recursive: true });
    fs.writeFileSync(path.join(dir, "tests", "unit", "tooling-fast-runner.test.mjs"), "// selected fixture\n");
    fs.writeFileSync(path.join(dir, "example"), "example suite\n");
    fs.writeFileSync(path.join(dir, "another"), "another suite\n");
    assert.equal(readVerification(logPath, source).status, "unknown");
    fs.writeFileSync(logPath, "= run passed (1 passed, 0 failed)\n");
    const started = beginVerification({ logPath, files: ["tests/unit/tooling-fast-runner.test.mjs"], source });
    fs.writeFileSync(logPath, verificationMarker(started) + "\n= run passed (1 passed, 0 failed)\n");
    assert.equal(readVerification(logPath, source).status, "unknown", "a started run is not a pass");
    finishVerification(started, { logPath, source, ok: true });
    const current = readVerification(logPath, { ...source, head: "c".repeat(40) });
    assert.equal(current.status, "current", "committing the tested bytes preserves evidence");
    assert.equal(current.verdict, "passed");
    assert.deepEqual(current.files, ["tests/unit/tooling-fast-runner.test.mjs"]);
    assert.equal(readVerification(logPath, { ...source, tree: "d".repeat(40) }).status, "stale");
    assert.equal(readVerification(logPath, { ...source, root: "another-checkout" }).status, "stale");
    assert.equal(readVerification(logPath, { ...source, tree: null }).status, "unknown");
    fs.appendFileSync(logPath, "appended unrelated run\n");
    assert.equal(readVerification(logPath, source).reason, "log differs from completed run");
    const failed = beginVerification({ logPath, files: ["example"], source });
    fs.writeFileSync(logPath, verificationMarker(failed) + "\n= run failed (0 passed, 1 failed)\n");
    finishVerification(failed, { logPath, source, ok: false });
    assert.equal(readVerification(logPath, source).verdict, "failed", "a matching source cannot promote a failure");
    const changed = beginVerification({ logPath, files: ["example"], source });
    fs.writeFileSync(logPath, verificationMarker(changed) + "\n= run passed (1 passed, 0 failed)\n");
    finishVerification(changed, { logPath, source: { ...source, tree: "e".repeat(40) }, ok: true });
    assert.equal(readVerification(logPath, source).reason, "source changed during verification");
    const old = beginVerification({ logPath, files: ["example"], source });
    const latest = beginVerification({ logPath, files: ["another"], source });
    assert.equal(finishVerification(old, { logPath, source, ok: true }), null, "an older runner cannot replace the new receipt");
    fs.writeFileSync(logPath, verificationMarker(old) + "\n= run failed (0 passed, 1 failed)\n");
    assert.equal(finishVerification(latest, { logPath, source, ok: true }), null, "a newer receipt cannot adopt an older runner's log");
    assert.equal(JSON.parse(fs.readFileSync(verificationPath(logPath), "utf8")).id, latest.id);
    fs.rmSync(logPath);
    finishVerification(latest, { logPath, source, ok: true });
    assert.equal(readVerification(logPath, source).status, "unknown");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("receipt hashes detect ignored selected suites changed or deleted after a completed run", () => {
  const dir = tmp(), logPath = path.join(dir, "artifacts", "suite.log");
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    assert.equal(git("init", "-q").status, 0);
    fs.writeFileSync(path.join(dir, ".gitignore"), "artifacts/\n");
    assert.equal(git("add", ".").status, 0);
    fs.mkdirSync(path.dirname(logPath));
    const selected = path.join(dir, "artifacts", "selected.test.mjs");
    const link = path.join(dir, "artifacts", "linked.test.mjs");
    fs.symlinkSync("selected.test.mjs", link);
    for (const file of ["artifacts/selected.test.mjs", selected, "artifacts/linked.test.mjs"]) {
      fs.writeFileSync(selected, "original\n");
      const source = verificationIdentity(dir);
      const started = beginVerification({ logPath, files: [file], source });
      fs.writeFileSync(logPath, verificationMarker(started) + "\n= run passed\n");
      finishVerification(started, { logPath, source: verificationIdentity(dir), ok: true });
      assert.equal(readVerification(logPath, source).status, "current");
      fs.writeFileSync(selected, "modified\n");
      assert.equal(verificationIdentity(dir).tree, source.tree);
      assert.equal(readVerification(logPath, verificationIdentity(dir)).status, "stale");
      fs.unlinkSync(selected);
      assert.equal(verificationIdentity(dir).tree, source.tree);
      assert.equal(readVerification(logPath, verificationIdentity(dir)).status, "stale");
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("receipt hashes detect ignored selected input changes during the run even after restoration", () => {
  const dir = tmp(), logPath = path.join(dir, "artifacts", "suite.log");
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    assert.equal(git("init", "-q").status, 0);
    fs.writeFileSync(path.join(dir, ".gitignore"), "artifacts/\n");
    assert.equal(git("add", ".").status, 0);
    fs.mkdirSync(path.dirname(logPath));
    const selected = path.join(dir, "artifacts", "selected.test.mjs");
    const source = verificationIdentity(dir);
    for (const change of ["edit", "delete"]) {
      fs.writeFileSync(selected, "original\n");
      const started = beginVerification({ logPath, files: ["artifacts/selected.test.mjs"], source });
      fs.writeFileSync(logPath, verificationMarker(started) + "\n= run passed\n");
      if (change === "edit") fs.writeFileSync(selected, "modified\n"); else fs.unlinkSync(selected);
      assert.equal(verificationIdentity(dir).tree, source.tree);
      finishVerification(started, { logPath, source: verificationIdentity(dir), ok: true });
      fs.writeFileSync(selected, "original\n");
      const result = readVerification(logPath, source);
      assert.equal(result.status, "stale");
      assert.equal(result.reason, "selected input changed during verification");
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("legacy or missing selected-input snapshots retain the historical verdict without proving currency", () => {
  const dir = tmp(), logPath = path.join(dir, "suite.log");
  const source = { root: dir, head: "a".repeat(40), tree: "b".repeat(40) };
  try {
    const selected = path.join(dir, "selected.test.mjs");
    fs.writeFileSync(selected, "original\n");
    const started = beginVerification({ logPath, files: [selected], source });
    fs.writeFileSync(logPath, verificationMarker(started) + "\n= run passed\n");
    const finished = finishVerification(started, { logPath, source, ok: true });
    delete finished.inputHashes; delete finished.endInputHashes;
    fs.writeFileSync(verificationPath(logPath), JSON.stringify(finished));
    assert.equal(readVerification(logPath, source).status, "unknown");
    assert.equal(readVerification(logPath, source).verdict, "passed");
    fs.unlinkSync(selected);
    const missing = beginVerification({ logPath, files: [selected], source });
    fs.writeFileSync(logPath, verificationMarker(missing) + "\n= run passed\n");
    finishVerification(missing, { logPath, source, ok: true });
    assert.equal(readVerification(logPath, source).status, "unknown");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("verification source identity includes dirty and untracked inputs but ignores artifacts", () => {
  const dir = tmp();
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    assert.equal(git("init", "-q").status, 0);
    fs.writeFileSync(path.join(dir, ".gitignore"), "artifacts/\n");
    fs.writeFileSync(path.join(dir, "input.js"), "original\n");
    assert.equal(git("add", ".").status, 0);
    const before = verificationIdentity(dir);
    assert.match(before.tree, /^[0-9a-f]{40,64}$/);
    fs.mkdirSync(path.join(dir, "artifacts"));
    fs.writeFileSync(path.join(dir, "artifacts", "output.json"), "evidence\n");
    assert.equal(verificationIdentity(dir).tree, before.tree);
    fs.writeFileSync(path.join(dir, "input.js"), "modified\n");
    const dirty = verificationIdentity(dir);
    assert.notEqual(dirty.tree, before.tree);
    fs.writeFileSync(path.join(dir, "untracked.js"), "new input\n");
    assert.notEqual(verificationIdentity(dir).tree, dirty.tree);
    fs.rmSync(path.join(dir, "input.js"));
    assert.notEqual(verificationIdentity(dir).tree, dirty.tree);
    assert.equal(verificationIdentity(path.join(dir, "absent")).tree, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("longest recorded duration first; unmeasured files ahead of all, in list order", () => {
  const files = ["a", "b", "c", "d", "e"];
  const order = scheduleLongestFirst(files, { a: 100, b: 5000, d: 5000, e: 20 });
  assert.deepEqual(order, ["c", "b", "d", "a", "e"],
    "c has no timing (first), b and d tie at the top (list order kept), then descending");
  assert.deepEqual(scheduleLongestFirst(files, {}), files, "no timings at all is list order");
  assert.deepEqual(files, ["a", "b", "c", "d", "e"], "the input list is not mutated");
});

test("timing estimate reports total and worker critical path", () => {
  const e = estimateToolingFast(["a", "b", "c"], { a: 100, b: 500, c: 200 }, 2);
  assert.equal(e.totalMs, 800);
  assert.equal(e.criticalPathMs, 500);
  assert.deepEqual(e.workerMs, [500, 300]);
  const unknown = estimateToolingFast(["a", "missing"], { a: 100 }, 2);
  assert.deepEqual(unknown.unmeasured, ["missing"]);
});

test("mergeMeasuredTimings caps a single outlier against committed baselines (#15415)", () => {
  const committed = { "tests/unit/merge-gate.test.mjs": 94_850 };
  const prev = {};
  const poisoned = { "tests/unit/merge-gate.test.mjs": 400_660 };
  const ms = mergeMeasuredTimings(prev, poisoned, committed);
  assert.equal(ms["tests/unit/merge-gate.test.mjs"], 94_850, `>${TIMING_OUTLIER_FACTOR}x stays at baseline`);
  assert.equal(capTimingSample(400_660, 94_850), 94_850);
  assert.equal(mergeMeasuredTimings(prev, { a: 250 }, { a: 100 }).a, 250, "a sample within 3x updates");
});

test("local measurements override the committed table", () => {
  const dir = tmp();
  try {
    const committed = path.join(dir, "committed.json"), local = path.join(dir, "local.json");
    fs.writeFileSync(committed, JSON.stringify({ ms: { x: 1, y: 2 } }));
    fs.writeFileSync(local, JSON.stringify({ ms: { y: 9 } }));
    assert.deepEqual(loadTimings([committed, local]), { x: 1, y: 9 });
    assert.deepEqual(loadTimings([path.join(dir, "absent.json")]), {}, "a missing table is no hint, never an error");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the committed timing table is well-formed and names real tooling-fast files", () => {
  const t = JSON.parse(fs.readFileSync(TIMINGS_FILE, "utf8"));
  const entries = Object.entries(t.ms || {});
  assert.ok(entries.length > 50, `only ${entries.length} recorded durations — the table is not doing its job`);
  for (const [f, ms] of entries) assert.ok(Number.isFinite(ms) && ms >= 0, `${f}: ${ms}`);
  const listed = new Set(TOOLING_FAST_FILES);
  const known = entries.filter(([f]) => listed.has(f)).length;
  assert.ok(known > entries.length / 2, "most recorded files must still be on the tooling-fast list");
});

test("a runner schedules by the table it is given, and logs the order it used", async () => {
  const dir = tmp();
  try {
    const mk = (n) => { const f = path.join(dir, `${n}.test.mjs`); fs.writeFileSync(f, `import test from "node:test"; test("${n}", () => {});\n`); return f; };
    const [fast, slow] = [mk("fast"), mk("slow")];
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast([fast, slow], { jobs: 1, logPath, localTimingsPath: null,
      timings: { [path.relative(path.resolve(import.meta.dirname, "../.."), fast)]: 10,
                 [path.relative(path.resolve(import.meta.dirname, "../.."), slow)]: 9000 } });
    assert.equal(r.ok, true);
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /order=longest-first \(2 with a recorded duration, 0 unmeasured/);
    assert.ok(log.indexOf("START 1/2 ") < log.indexOf("slow.test.mjs"), "slow starts first");
    assert.match(log, /START 1\/2 \S*slow\.test\.mjs/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const guardsFirstLines = (text) => text.split("\n").filter((l) => l.startsWith("[tooling-fast] guards-first: "));

test("guards first (#8584 row 2): a guards red stops the run before the rest start, and names the red and the skipped count", async () => {
  const dir = tmp();
  try {
    const mk = (n, body = "") => { const f = path.join(dir, `${n}.test.mjs`); fs.writeFileSync(f, `import test from "node:test"; import assert from "node:assert/strict"; test("${n}", () => { ${body} });\n`); return f; };
    const red = mk("guard-red", "assert.equal(1, 2);");
    const green = mk("guard-green");
    const rest = [mk("rest-a"), mk("rest-b"), mk("rest-c")];
    const run = (files, guardsFirst) => runToolingFast(files, { jobs: 2, order: "list", isolatedFiles: [], localTimingsPath: null,
      logPath: path.join(dir, "suite.log"), guardsFirst });
    const r = await run([...rest, red, green], [red, green]);
    assert.equal(r.ok, false);
    assert.equal(r.notStarted, 3, "none of the three non-guards files started");
    assert.deepEqual(r.results.map((x) => path.basename(x.file)).sort(), ["guard-green.test.mjs", "guard-red.test.mjs"]);
    const log = fs.readFileSync(path.join(dir, "suite.log"), "utf8");
    const redLine = `[tooling-fast] guards-first: 1 red in the guards tier (${path.relative(ROOT, red)}); 3 of 5 file(s) skipped - fix the red, then re-run`;
    assert.deepEqual(guardsFirstLines(log), ["[tooling-fast] guards-first: 2 guards file(s) before the other 3; a red there stops the run", redLine]);
    assert.deepEqual(guardsFirstLines(lastReport(log).lines.join("\n")), [redLine], "--last keeps the guards-first verdict line");

    const g = await run([...rest, green], [green]);
    assert.equal(g.ok, true);
    assert.equal(g.notStarted, 0);
    const starts = fs.readFileSync(path.join(dir, "suite.log"), "utf8").split("\n").filter((l) => / START /.test(l));
    assert.equal(path.basename(starts[0].split(" ")[3]), "guard-green.test.mjs", "the guards tier starts first");
    assert.equal(starts.length, 4);

    const only = await run([red, green], [red, green]);
    assert.equal(only.results.length, 2, "an all-guards selection is one pool: nothing to skip");
    assert.deepEqual(guardsFirstLines(fs.readFileSync(path.join(dir, "suite.log"), "utf8")), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an uncommitted merge (#8584 row 1): mergeInProgress names MERGE_HEAD and the unmerged paths; the refusal says commit first", () => {
  const dir = tmp();
  try {
    const git = initRepo(dir, { branch: "tip" });
    const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
    put("a.txt", "base\n"); put("b.txt", "1\n"); git("add", "."); git("commit", "-qm", "base");
    assert.equal(mergeInProgress(dir), null, "no merge, no refusal");
    git("checkout", "-qb", "work"); put("a.txt", "mine\n"); git("commit", "-qam", "mine");
    git("checkout", "-q", "tip"); put("b.txt", "2\n"); git("commit", "-qam", "tip moves");
    git("checkout", "-q", "work");
    git("merge", "-q", "--no-commit", "--no-ff", "tip");
    const clean = mergeInProgress(dir);
    assert.equal(clean.sha, git("rev-parse", "tip"));
    assert.deepEqual(clean.unmerged, [], "a clean uncommitted merge");
    assert.equal(mergeInProgressMessage(clean), `[tooling-fast] merge in progress (MERGE_HEAD ${clean.sha.slice(0, 7)}): commit the merge first ` +
      "(sync-pr.md:37); the committed sync scopes the floor to what the merge decided");
    git("merge", "--abort");
    git("checkout", "-q", "tip"); put("a.txt", "theirs\n"); git("commit", "-qam", "tip conflicts");
    git("checkout", "-q", "work");
    assert.throws(() => git("merge", "-q", "tip"), "a.txt conflicts");
    const conflicted = mergeInProgress(dir);
    assert.deepEqual(conflicted.unmerged, ["a.txt"]);
    assert.equal(mergeInProgressMessage(conflicted), `[tooling-fast] merge in progress (MERGE_HEAD ${conflicted.sha.slice(0, 7)}; 1 unmerged path(s)): ` +
      "resolve them, then commit the merge first (sync-pr.md:37); the committed sync scopes the floor to what the merge decided");
    git("add", "a.txt"); git("commit", "-q", "--no-edit");
    assert.equal(mergeInProgress(dir), null, "the committed merge is a sync again: syncMergeScope's case");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a hung FILE fails by name at the file wall, and its process group is killed", async () => {
  const dir = tmp();
  try {
    const hung = path.join(dir, "hung.test.mjs");
    const pidFile = path.join(dir, "pid");
    // The test itself passes; the file never exits (a live interval) — the
    // shape --test-timeout cannot see, because no test is running.
    fs.writeFileSync(hung, `import test from "node:test"; import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);
test("passes, then the file hangs", () => {});
`);
    const logPath = path.join(dir, "suite.log");
    const t0 = Date.now();
    const r = await runToolingFast([hung], { jobs: 1, logPath, localTimingsPath: null, fileTimeoutMs: 3000 });
    assert.equal(r.ok, false);
    assert.ok(Date.now() - t0 < 20000, "the wall must stop it, not the test runner's patience");
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /FAIL {2}1\/1 \S*hung\.test\.mjs .*reason=timeout/, "the verdict names the file and why");
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    await new Promise((res) => setTimeout(res, 300));
    // Dead = gone, or a zombie awaiting a reaper (a container's PID 1 may never
    // reap it; kill(pid, 0) still succeeds on a zombie, so read the state).
    let state = "gone";
    try { state = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1][0]; } catch (_) { /* gone */ }
    if (state === "gone") assert.throws(() => process.kill(pid, 0), "no /proc entry, and no process either");
    assert.ok(state === "gone" || state === "Z", `the grandchild running the file must be dead, not orphaned (state ${state})`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a hung TEST fails as `not ok` with its name via --test-timeout", async () => {
  const dir = tmp();
  try {
    const f = path.join(dir, "stuck.test.mjs");
    fs.writeFileSync(f, `import test from "node:test";
test("waits forever", (t) => new Promise(() => {
  const keepAlive = setTimeout(() => {}, 60000);
  // This fixture tests test cancellation, not an unrelated open-handle leak.
  // The hung-FILE fixture above covers handles surviving a completed test.
  t.after(() => clearTimeout(keepAlive));
}));
`);
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast([f], { jobs: 1, logPath, localTimingsPath: null, testTimeoutMs: 500, fileTimeoutMs: 30000 });
    assert.equal(r.ok, false);
    const log = fs.readFileSync(logPath, "utf8");
    // Node applies the bound to the file's own top-level test too (measured), so
    // the name reported is the file's or the test's, whichever expires first.
    assert.match(log, /not ok \d+ - \S*(stuck\.test\.mjs|waits forever)/, "the stuck file or test is named");
    assert.match(log, /test timed out after 500ms/);
    assert.doesNotMatch(log, /reason=timeout/, "the per-test bound fired, not the file wall");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #3885: node 22's `--test` parent re-orders a deferred 0xFF byte when a pipe
// read ends inside a result frame's header, then spins forever draining the
// frame (100 % CPU, SIGTERM ignored). A file whose LAST stdout bytes are an
// unfinished frame header is the deterministic form of that read; under the
// default per-file subprocess it ran to the file wall. See TEST_ISOLATION_FLAG.
test("stdout ending in a partial v8 frame header does not hang the runner (#3885)", async () => {
  const dir = tmp();
  try {
    const f = path.join(dir, "partial-header.test.mjs");
    fs.writeFileSync(f, `import test from "node:test";
test("writes FF 0F 00 last", () => { process.stdout.write(Buffer.from([0xff, 0x0f, 0x00])); });
`);
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast([f], { jobs: 1, logPath, localTimingsPath: null, fileTimeoutMs: 15000 });
    const log = fs.readFileSync(logPath, "utf8");
    assert.doesNotMatch(log, /reason=timeout/, "the runner must exit, not spin until the file wall");
    assert.equal(r.ok, true, log);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The runner parses TAP failure blocks, independently of the host Node's
// default reporter and this suite's inherited NODE_TEST_CONTEXT.
test("a failed child preserves named TAP subtests and assertion diagnostics", async () => {
  const dir = tmp();
  const seen = [], log0 = console.log, actions0 = process.env.GITHUB_ACTIONS;
  try {
    process.env.GITHUB_ACTIONS = "true";
    console.log = (...args) => seen.push(args.join(" "));
    const file = path.join(dir, "assertion.test.mjs");
    fs.writeFileSync(file, `import test from "node:test"; import assert from "node:assert/strict";
test("the arithmetic contract fails", () => assert.equal(1, 2));
`);
    const logPath = path.join(dir, "suite.log");
    const result = await runToolingFast([file], { jobs: 1, logPath, localTimingsPath: null, workflowAnnotations: true });
    assert.equal(result.ok, false);
    assert.equal(result.failed, 1);
    assert.equal(result.results[0].exit, 1);
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /failed 1 subtest\(s\):/);
    assert.match(log, /not ok 1 - the arithmetic contract fails/);
    assert.match(log, /expected: 2/);
    assert.match(log, /actual: 1/);
    assert.match(log, /operator: 'strictEqual'/);
    assert.doesNotMatch(log, /reason=timeout/);
    const commands = seen.filter((line) => line.startsWith("::error "));
    assert.deepEqual(commands, [`::error file=tools/ci/tooling-fast.mjs,title=Tooling-fast failure::Unavailable or unsafe test path: exit; exit=1; signal=none; durationMs=${Math.round(result.results[0].durationMs)}`]);
    assert.equal(seen.at(-2), commands[0], "the annotation precedes the unchanged final verdict");
    assert.equal(seen.at(-1), "[tooling-fast] = run failed (0 passed, 1 failed)", "the original verdict remains red");
    assert.equal(log, [...seen.slice(0, -2), seen.at(-1)].join("\n") + "\n", "workflow commands leave the persisted runner log unchanged");

    seen.length = 0;
    const nested = await runToolingFast([file], { jobs: 1, logPath, localTimingsPath: null });
    assert.deepEqual({ ok: nested.ok, failed: nested.failed, exit: nested.results[0].exit }, { ok: false, failed: 1, exit: 1 });
    assert.deepEqual(seen.filter((line) => line.startsWith("::error ")), [], "imported runners default off even in Actions");
  } finally {
    console.log = log0;
    if (actions0 === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = actions0;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("workflow failure annotations escape properties and never execute child TAP or unsafe paths", () => {
  const failure = { file: ["tests", "unit", "percent%, label.test.mjs"].join("/"), ok: false, exit: 1, durationMs: 12.4 };
  const commands = workflowFailureAnnotations([{ ...failure, stdout: "\n::error file=other::forged\r\n", stderr: "secret TAP" }], { GITHUB_ACTIONS: "true" });
  const escapedFile = ["tests", "unit", "percent%25%2C label.test.mjs"].join("/");
  const escapedMessage = ["tests", "unit", "percent%25, label.test.mjs: exit; exit=1; signal=none; durationMs=12"].join("/");
  assert.deepEqual(commands, [`::error file=${escapedFile},title=Tooling-fast failure::${escapedMessage}`]);
  for (const file of [undefined, "", "../outside", "safe/../outside", "safe/./file", "/absolute", "C:\\outside", "bad:name", "bad\r\n::error::forged", "x".repeat(257)]) {
    const [command] = workflowFailureAnnotations([{ ...failure, file }], { GITHUB_ACTIONS: "true" });
    assert.equal(command, "::error file=tools/ci/tooling-fast.mjs,title=Tooling-fast failure::Unavailable or unsafe test path: exit; exit=1; signal=none; durationMs=12");
  }
  const longFile = "x".repeat(256);
  assert.deepEqual(workflowFailureAnnotations([{ ...failure, file: longFile }], { GITHUB_ACTIONS: "true" }),
    [`::error file=${longFile},title=Tooling-fast failure::${longFile}: exit; exit=1; signal=none; durationMs=12`]);
});

test("workflow annotations require Actions and explicit failures and retain structured outcome distinctions", () => {
  const failure = { file: "tests/unit/tooling-fast-runner.test.mjs", ok: false, exit: 1, durationMs: 25 };
  for (const env of [{}, { GITHUB_ACTIONS: "false" }, { GITHUB_ACTIONS: "TRUE" }])
    assert.deepEqual(workflowFailureAnnotations([failure], env), [], "local output gets no workflow commands");
  assert.deepEqual(workflowFailureAnnotations([{ ...failure, ok: true }, { ...failure, ok: undefined }], { GITHUB_ACTIONS: "true" }), []);
  const outcomes = workflowFailureAnnotations([
    { ...failure, exit: null, signal: "SIGKILL", timedOut: true },
    { ...failure, exit: null, missing: true }, { ...failure, exit: 0, empty: true },
    { ...failure, signal: "SIGTERM\n::error::forged", durationMs: Infinity },
  ], { GITHUB_ACTIONS: "true" });
  const prefix = "::error file=tests/unit/tooling-fast-runner.test.mjs,title=Tooling-fast failure::tests/unit/tooling-fast-runner.test.mjs: ";
  assert.deepEqual(outcomes, [
    prefix + "timeout; exit=unknown; signal=SIGKILL; durationMs=25",
    prefix + "missing-file; exit=unknown; signal=none; durationMs=25",
    prefix + "empty-run; exit=0; signal=none; durationMs=25",
    prefix + "exit; exit=1; signal=none; durationMs=unknown",
  ]);
});

test("workflow errors cap file annotations at nine and reserve the tenth for omitted failures", () => {
  const failures = Array.from({ length: 12 }, (_, n) => ({ file: `failure-${n}.test.mjs`, ok: false, exit: 1, durationMs: n }));
  const env = { GITHUB_ACTIONS: "true" };
  const expected = Array.from({ length: 9 }, (_, n) => `::error file=failure-${n}.test.mjs,title=Tooling-fast failure::failure-${n}.test.mjs: exit; exit=1; signal=none; durationMs=${n}`);
  assert.deepEqual(workflowFailureAnnotations(failures.slice(0, 9), env), expected);
  assert.deepEqual(workflowFailureAnnotations([{ ...failures[0], ok: true }, ...failures], env), [
    ...expected, "::error file=tools/ci/tooling-fast.mjs,title=Tooling-fast failure::3 additional failed files omitted from annotations; see the tooling-fast log.",
  ]);
});

test("tapFailureDetail keeps deepEqual body rows and indexed actual members", () => {
  const tap = [
    "not ok 1 - ceiling breach",
    "  ---",
    "  error: |-",
    "    Expected values to be strictly deep-equal:",
    "    + actual - expected",
    "",
    "    + [",
    "    +   'js/net/lobby.js lines: 1895 > 1894 (+1)'",
    "    + ]",
    "    - []",
    "",
    "  name: 'AssertionError'",
    "  expected:",
    "  actual:",
    "    0: 'js/net/lobby.js lines: 1895 > 1894 (+1)'",
    "  operator: 'deepStrictEqual'",
    "  ...",
  ].join("\n");
  const detail = tapFailureDetail(tap).join("\n");
  assert.match(detail, /js\/net\/lobby\.js lines: 1895 > 1894 \(\+1\)/);
  assert.match(detail, /0: 'js\/net\/lobby\.js/);
  assert.match(detail, /operator: 'deepStrictEqual'/);
});

test("deepequal TAP failures keep the actual member list and error body", async () => {
  // The defect this exists for: Structural guards #841 (2026-10-04) failed
  // ratchets.test.mjs with empty Expected/Received because the runner kept
  // only the `actual:` / `expected:` keys and dropped `0: '…'` rows and the
  // `error: |-` deepEqual dump — so nobody could see which metric was over.
  const dir = tmp();
  try {
    const file = path.join(dir, "deepeq.test.mjs");
    fs.writeFileSync(file, `import test from "node:test"; import assert from "node:assert/strict";
test("ceiling breach", () => assert.deepEqual(["js/net/lobby.js lines: 1895 > 1894 (+1)"], []));
`);
    const logPath = path.join(dir, "suite.log");
    const result = await runToolingFast([file], { jobs: 1, logPath, localTimingsPath: null });
    assert.equal(result.ok, false);
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /not ok 1 - ceiling breach/);
    assert.match(log, /js\/net\/lobby\.js lines: 1895 > 1894 \(\+1\)/);
    assert.match(log, /operator: 'deepStrictEqual'/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("--quiet keeps START/PASS in the log only; the console still carries FAIL, its detail and the verdict", async () => {
  const dir = tmp();
  const seen = [];
  const log0 = console.log;
  try {
    const ok = path.join(dir, "ok.test.mjs");
    const bad = path.join(dir, "bad.test.mjs");
    fs.writeFileSync(ok, `import test from "node:test"; test("fine", () => {});\n`);
    fs.writeFileSync(bad, `import test from "node:test"; import assert from "node:assert/strict";\ntest("quiet contract fails", () => assert.equal(1, 2));\n`);
    const logPath = path.join(dir, "suite.log");
    console.log = (...a) => seen.push(a.join(" "));
    const r = await runToolingFast([ok, bad], { jobs: 1, logPath, localTimingsPath: null, quiet: true });
    console.log = log0;
    assert.equal(r.failed, 1);
    const out = seen.join("\n");
    assert.ok(!/\] (START|PASS) /.test(out), out);
    assert.ok(/\] FAIL +\d\/2 \S*bad\.test\.mjs/.test(out) && out.includes("not ok 1 - quiet contract fails"), out);
    assert.ok(/= run failed/.test(out), out);
    const log = fs.readFileSync(logPath, "utf8");
    assert.ok(/\] START /.test(log) && /\] PASS +\d\/2 \S*ok\.test\.mjs/.test(log), log);
    assert.equal(parseToolingFastArgv(["--changed", "--quiet"]).quiet, true);
    assert.ok(TOOLING_FAST_USAGE.includes("--quiet"));
  } finally {
    console.log = log0;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: default --jobs stays 1 (AGENTS.md rule 4 load limits); --changed is a first-class flag", () => {
  assert.equal(DEFAULT_JOBS, 1);
  const d = parseToolingFastArgv([]);
  assert.equal(d.jobs, 1);
  assert.equal(parseToolingFastArgv(["--changed"]).changed, true);
  assert.match(TOOLING_FAST_USAGE, /--changed/);
});

test("CLI auto width (B4): --jobs=2 only on a quiet box with no live browser run; an explicit --jobs always wins", () => {
  assert.equal(AUTO_JOBS, 2);
  assert.equal(AUTO_JOBS_MAX_LOAD, 2);
  assert.deepEqual(autoJobs({ busy: false, load1: 0.4 }), { jobs: 2, why: "no live browser run, loadavg 0.40 < 2" });
  assert.equal(autoJobs({ busy: true, load1: 0.1 }).jobs, 1, "rule 4: never a wide node run on top of a browser run");
  assert.equal(autoJobs({ busy: false, load1: 2 }).jobs, 1, "a busy box stays serial");
  assert.equal(autoJobs({ busy: null, load1: 0.1 }).jobs, 1, "unknown occupancy is treated as busy");
  assert.equal(autoJobs({ busy: false, load1: NaN }).jobs, 1, "unknown load stays serial");
  assert.equal(parseToolingFastArgv([]).jobsExplicit, false);
  assert.equal(parseToolingFastArgv(["--jobs=4"]).jobsExplicit, true);
  assert.equal(parseToolingFastArgv(["--jobs=4"]).jobs, 4);
});

test("explicit --jobs backs off to 1 only when 1-min loadavg is above the ceiling", () => {
  const atCeil = effectiveJobs(3, JOBS_BACKOFF_LOAD);
  assert.equal(atCeil.jobs, 3);
  assert.equal(atCeil.backedOff, false);
  const hot = effectiveJobs(3, JOBS_BACKOFF_LOAD + 0.01);
  assert.equal(hot.jobs, 1);
  assert.equal(hot.backedOff, true);
  assert.equal(hot.requested, 3);
  const alreadyOne = effectiveJobs(1, 20);
  assert.equal(alreadyOne.jobs, 1);
  assert.equal(alreadyOne.backedOff, false);
  assert.ok(Number.isFinite(readLoad1()));
});

test("load backoff applies on local runs only, not when skipBackoff is set for CI", () => {
  const hot = JOBS_BACKOFF_LOAD + 0.01;
  assert.equal(effectiveJobs(4, hot, JOBS_BACKOFF_LOAD, { skipBackoff: true }).jobs, 4);
  assert.equal(effectiveJobs(4, hot).jobs, 1);
});

test("runEntries refills a slot when a file finishes instead of batching on the slowest", async () => {
  const dir = tmp();
  try {
    const events = path.join(dir, "events.jsonl");
    const mk = (name, ms) => {
      const file = path.join(dir, name + ".test.mjs");
      fs.writeFileSync(file, `import test from "node:test"; import fs from "node:fs";
const e = a => fs.appendFileSync(${JSON.stringify(events)}, JSON.stringify({ name: ${JSON.stringify(name)}, action: a }) + "\\n");
test(${JSON.stringify(name)}, async () => { e("start"); await new Promise(r => setTimeout(r, ${ms})); e("end"); });\n`);
      return file;
    };
    const long = mk("long", 400);
    const short1 = mk("short-1", 80);
    const short2 = mk("short-2", 80);
    const logPath = path.join(dir, "suite.log");
    const result = await runToolingFast([long, short1, short2], { jobs: 2, order: "list", logPath, readLoad1: () => 0 });
    assert.equal(result.ok, true);
    const history = fs.readFileSync(events, "utf8").trim().split("\n").map(JSON.parse);
    const idx = (name, action) => history.findIndex((e) => e.name === name && e.action === action);
    assert.ok(idx("short-2", "start") > idx("long", "start"));
    assert.ok(idx("short-2", "start") < idx("long", "end"), "the third file must start before the long file ends");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const floorEventSuite = () => {
  const dir = tmp();
  const events = path.join(dir, "events.jsonl");
  const mk = (name, body) => {
    const file = path.join(dir, name + ".test.mjs");
    fs.writeFileSync(file, `import test from "node:test"; import fs from "node:fs";
const e = a => fs.appendFileSync(${JSON.stringify(events)}, JSON.stringify({ name: ${JSON.stringify(name)}, action: a }) + "\\n");
test(${JSON.stringify(name)}, async () => { e("start"); ${body} e("end"); });\n`);
    return file;
  };
  const history = () => fs.readFileSync(events, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
  return { dir, mk, history, logPath: path.join(dir, "suite.log") };
};

test("load-sensitive floor files run alone and honor a rising load reader", async () => {
  const { dir, mk, history, logPath } = floorEventSuite();
  try {
    const hotMarker = path.join(dir, "hot.marker");
    const sensitive = mk("sensitive", `await new Promise(r => setTimeout(r, 60)); fs.writeFileSync(${JSON.stringify(hotMarker)}, "1");`);
    const sensitiveRel = path.relative(ROOT, sensitive);
    const ordinaryA = mk("ordinary-a", "await new Promise(r => setTimeout(r, 150));");
    const ordinaryB = mk("ordinary-b", "await new Promise(r => setTimeout(r, 150));");
    const result = await runToolingFast([sensitive, ordinaryA, ordinaryB], {
      jobs: 3,
      order: "list",
      logPath,
      loadSensitiveFiles: [sensitiveRel],
      skipLoadBackoff: false,
      readLoad1: () => (fs.existsSync(hotMarker) ? 8 : 2),
    });
    assert.equal(result.ok, true);
    const events = history();
    const active = new Set();
    let maxOrdinary = 0;
    for (const event of events) {
      if (event.action === "start") {
        if (event.name === "sensitive") assert.equal(active.size, 0, "load-sensitive must not overlap another file");
        active.add(event.name);
        maxOrdinary = Math.max(maxOrdinary, [...active].filter((n) => n.startsWith("ordinary")).length);
      } else active.delete(event.name);
    }
    assert.equal(maxOrdinary, 1, "load rose during the run so parallel width backed off to 1");
    const backoffLines = fs.readFileSync(logPath, "utf8").split("\n")
      .filter((l) => l.startsWith("[tooling-fast] jobs=1 (load backoff"));
    assert.equal(backoffLines.length, 1, backoffLines.join(" | ") || "(none)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("every load-sensitive roster path is exclusive under guards-first and parallel phases", async () => {
  const { dir, mk, history, logPath } = floorEventSuite();
  try {
    const guard = mk("guard", "await new Promise(r => setTimeout(r, 30));");
    const ordinary = mk("ordinary", "await new Promise(r => setTimeout(r, 30));");
    const sensitive = mk("load-sensitive", "await new Promise(r => setTimeout(r, 50));");
    const sensitiveRel = path.relative(ROOT, sensitive);
    const result = await runToolingFast([ordinary, sensitive, guard], {
      jobs: 3,
      order: "list",
      logPath,
      guardsFirst: [guard, sensitive],
      loadSensitiveFiles: [sensitiveRel],
    });
    assert.equal(result.ok, true);
    const events = history();
    const active = new Set();
    for (const event of events) {
      if (event.action === "start") {
        if (event.name === "load-sensitive") assert.equal(active.size, 0);
        active.add(event.name);
      } else active.delete(event.name);
    }
    const serialLines = fs.readFileSync(logPath, "utf8").split("\n")
      .filter((l) => l.startsWith("[tooling-fast] load-sensitive serial:"));
    assert.equal(serialLines.length, 1, serialLines[0] || "(none)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("--changed selects pinned unit tests for a tool edit, not the full suite", () => {
  const all = ["tests/unit/behind-ship.test.mjs", "tests/unit/agent-config.test.mjs", "tests/unit/a11y-opts.test.mjs",
    "tests/unit/test-bg-outcome.test.mjs"];
  const pinIndex = new Map([["tools/ci/test-bg.mjs", new Set(["tests/unit/agent-config.test.mjs"])]]);
  const r = selectToolingFastChanged(["tools/ci/test-bg.mjs"], { allFiles: all, pinIndex,
    scripts: { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" } });
  assert.equal(r.reason, "matched");
  assert.deepEqual(r.files, ["tests/unit/agent-config.test.mjs"]);
  assert.ok(r.files.length < all.length);
  // Which CI halves run those files follows the CI split (time-balanced since 2026-10-21), not a stride.
  const covering = ["1/4", "2/4", "3/4", "4/4"].filter((sp) => ciShardFiles(all, sp).some((f) => r.files.includes(f)));
  assert.deepEqual(shardsCoveringFiles(r.files, all), covering);
  assert.ok(covering.length >= 1);
});

test("a file pin does not inherit a generic top-level tree pin", () => {
  const exact = "tests/unit/" + "exact.test.mjs";
  const dir = "tests/unit/" + "dir.test.mjs";
  const tree = "tests/unit/" + "tree.test.mjs";
  const all = [exact, dir, tree];
  const pinIndex = new Map([
    ["js/ui/hud.js", new Set([exact])],
    ["js/ui", new Set([dir])],
    ["js", new Set([tree])],
  ]);
  const r = selectToolingFastChanged(["js/ui/hud.js"], { allFiles: all, pinIndex,
    scripts: { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" } });
  assert.deepEqual(r.files.sort(), [dir, exact].sort());
});

test("a css/ edit selects every css-* scan, which reads css/ by directory and pins no sheet (#8353 row 7)", () => {
  const scan = "tests/unit/" + "css-layers.test.mjs", other = "tests/unit/" + "hud-x.test.mjs";
  const r = selectToolingFastChanged(["css/hud.css"], { allFiles: [scan, other], pinIndex: new Map([["css/hud.css", new Set([other])]]),
    scripts: { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" } });
  assert.deepEqual(r.files.sort(), [other, scan].sort());
  assert.deepEqual([scan, other].filter((f) => CSS_SCAN_TEST_RE.test(f)), [scan]);
  // The real floor: a CSS-only change used to select 0 of them.
  const real = new Set(selectToolingFastChanged(["css/dialogs.css"]).files);
  const scans = [...TOOLING_FAST_FILES].filter((f) => CSS_SCAN_TEST_RE.test(f));
  assert.equal(scans.length >= 10, true, `only ${scans.length} css-* files on the floor`);
  assert.deepEqual(scans.filter((f) => !real.has(f)), [], "every css-* scan is selected by a css/ edit");
});

// Lens 11 N2: #8283 edited two circuit defs, --changed selected 89 files without track-def-factory, train #8321 went red.
test("a circuit or track-engine edit also selects the whole-roster readers, capped by committed timing", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const pinned = "tests/unit/" + "pinned.test.mjs", reader = "tests/unit/" + "reader.test.mjs", other = "tests/unit/" + "other.test.mjs";
  const circuit = ["js/circuits", "x.js"].join("/"), engine = ["js/track", "y.js"].join("/"), ui = ["js/ui", "z.js"].join("/");
  const opts = { allFiles: [pinned, reader, other], scripts, rosterReaders: [reader],
    pinIndex: new Map([[circuit, new Set([pinned])], [engine, new Set([pinned])], [ui, new Set([pinned])]]) };
  assert.deepEqual(selectToolingFastChanged([circuit], opts).files, [pinned, reader]);
  assert.deepEqual(selectToolingFastChanged([engine], opts).files, [pinned, reader]);
  assert.deepEqual(selectToolingFastChanged([ui], opts).files, [pinned], "only js/circuits and js/track reach the roster readers");
  // Additive only: an edit no test pins still fails safe to the whole floor.
  const unpinned = selectToolingFastChanged([circuit], { ...opts, pinIndex: new Map() });
  assert.equal(unpinned.reason, "no-pin-match");
  assert.deepEqual(unpinned.files, opts.allFiles);
  assert.equal(ROSTER_SOURCE_RE.test(["js/circuits/scenery", "x.js"].join("/")), true);
  assert.equal(ROSTER_SOURCE_RE.test(["js/tracks", "x.js"].join("/")), false, "anchored directories");

  // The detector and the cap, pure: over the cap stays out, unmeasured stays in, a non-reader never joins.
  const slow = "tests/unit/" + "slow.test.mjs", unmeasured = "tests/unit/" + "new.test.mjs";
  const got = rosterReaders([reader, slow, unmeasured, other, "// comment row"], {
    timings: { [reader]: ROSTER_READER_MAX_MS, [slow]: ROSTER_READER_MAX_MS + 1, [other]: 5 },
    wholeRoster: (f) => f !== other });
  assert.deepEqual(got, [reader, unmeasured]);

  // The real floor: the test that caught #8283 is a roster reader and a one-circuit edit selects it.
  const real = rosterReaders();
  const tdf = "tests/unit/track-def-factory.test.mjs";
  assert.deepEqual([tdf].filter((f) => !real.includes(f)), [], "track-def-factory reads every circuit through Tracks.LIST");
  assert.equal(real.length >= 10, true, `only ${real.length} roster readers found: the detector broke`);
  const table = loadTimings([TIMINGS_FILE]);
  assert.deepEqual(real.filter((f) => table[f] > ROSTER_READER_MAX_MS), [], "no reader over the cap");
  const sel = selectToolingFastChanged([["js/circuits", "indianapolis.js"].join("/")]);
  assert.equal(sel.reason, "matched");
  assert.deepEqual(real.filter((f) => !sel.files.includes(f)), [], "every capped roster reader is selected by a circuit edit");
  const noCircuit = selectToolingFastChanged([["js/audio", "announcer.js"].join("/")]);
  assert.deepEqual(noCircuit.files.filter((f) => f === tdf), [], "an unrelated edit does not pay for the roster readers");
});

test("#14322: a circuit scenery edit selects both scenery pins, only for a circuit a pin builds", () => {
  const pins = ["scenery-baked-models-pin", "scenery-small-carves-pin"].map((n) => `tests/unit/${n}.test.mjs`);
  const picked = (id) => {
    const sel = selectToolingFastChanged([["js/circuits/scenery", `${id}.js`].join("/")]);
    assert.equal(sel.reason, "matched", id);
    return pins.filter((f) => sel.files.includes(f));
  };
  for (const id of ["monza", "cota", "singapore", "qatar"]) assert.deepEqual(picked(id), pins, id);
  assert.deepEqual(picked("monaco"), [], "neither pin builds monaco");
});

test("select-recall guards cases: --changed selects the unit test that caught each real escape (#8283 -> track-def-factory)", () => {
  const rows = guardsRecall();
  assert.equal(rows.length >= 1, true, "the guards case history is the harness: do not let it shrink");
  assert.deepEqual(rows.filter((r) => !r.hit).map((r) => `${r.name} -> ${r.catches} (${r.reason})`), []);
  const first = rows.find((r) => r.catches === "tests/unit/track-def-factory.test.mjs");
  assert.equal(first?.reason, "matched", "caught by a narrow selection, not by a widen to the whole floor");
  for (const c of GUARDS_CASES) assert.equal(fs.existsSync(path.join(ROOT, c.catches)), true, `${c.catches} left the tree: fix the case`);
  // Anti-vacuity: a selector that stops selecting the catching file fails the harness.
  assert.equal(guardsRecall(GUARDS_CASES, () => ({ reason: "matched", files: [] })).every((r) => !r.hit), true);
});

// Lens 18 N2: run 47170975047 failed net-lobby-lifecycle, a topical test the diff's own source pinned; tests/groups.json
// in the same diff widened the selection to the floor, which holds no topical test, so the local floor dropped it.
test("a widened selection keeps the topical tests the changed paths pin (and a changed topical test itself)", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const floorA = "tests/unit/" + "floor-a.test.mjs", floorB = "tests/unit/" + "floor-b.test.mjs";
  const topPinned = "tests/unit/" + "topical-pinned.test.mjs", topEdited = "tests/unit/" + "topical-edited.test.mjs", topOther = "tests/unit/" + "topical-other.test.mjs";
  const src = ["js/net", "lobby.js"].join("/"), groups = ["tests", "groups.json"].join("/");
  const opts = { allFiles: [floorA, floorB], topicalFiles: [topPinned, topEdited, topOther], scripts,
    pinIndex: new Map([[src, new Set([topPinned, floorA])]]) };
  const narrow = selectToolingFastChanged([src], opts);
  assert.deepEqual([narrow.reason, narrow.files], ["matched", [floorA, topPinned]]);
  const wide = selectToolingFastChanged([src, groups, topEdited], opts);
  assert.equal(wide.reason, "run-all-path");
  assert.equal(wide.because, groups);
  assert.deepEqual(wide.files, [floorA, floorB, topPinned, topEdited], "the whole floor AND the pinned / edited topical tests; not the unrelated one");
  assert.deepEqual(wide.topical, [topPinned, topEdited]);
  assert.deepEqual(narrow.files.filter((f) => !wide.files.includes(f)), [], "widening never drops a file the narrow selection had");
  // Nothing pinned: the widened list is the floor, as before.
  const plain = selectToolingFastChanged([groups], opts);
  assert.deepEqual(plain.files, [floorA, floorB]);
  assert.equal("topical" in plain, false);
  // The real floor, the incident's shape: a js/net edit beside a run-all path keeps net-lobby-lifecycle.
  // A helper no listed test imports still widens (dom-vm.mjs routes to its importers since retro 2026-12-08 r2).
  const real = selectToolingFastChanged([src, ["tests/helpers", "iphone15.mjs"].join("/")]);
  const lobby = "tests/unit/net-lobby-lifecycle.test.mjs";
  assert.deepEqual(TOOLING_FAST_FILES.filter((f) => f === lobby), [], "net-lobby-lifecycle is a topical test, not a floor file");
  assert.deepEqual([lobby].filter((f) => !selectToolingFastChanged([src]).files.includes(f)), [], "the narrow selection has it");
  assert.equal(real.reason, "run-all-path");
  assert.deepEqual([lobby].filter((f) => !real.files.includes(f)), [], "the widened selection still runs it");
  assert.deepEqual(TOOLING_FAST_FILES.filter((f) => !f.startsWith("//") && !real.files.includes(f)), [], "and the whole floor");
});

// Lens 18: #8351 went red twice on css/overlays.css in class-usage and scroll-strips, whole-tree scanners not named css-*.
test("a css/ edit also selects the whole-tree CSS scanners that are not named css-* (class-usage, scroll-strips)", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const sheet = ["css", "overlays.css"].join("/");
  const lister = "tests/unit/" + "lists-css.test.mjs", sources = "tests/unit/" + "all-sheets.test.mjs", one = "tests/unit/" + "one-sheet.test.mjs";
  const slow = "tests/unit/" + "slow-lister.test.mjs", viaTool = CSS_TREE_SCAN_VIA_TOOL[0];
  // Assembled, so this file does not read as a CSS scanner itself.
  const dir = JSON.stringify("css"), listing = `const CSS = path.join(ROOT, ${dir}); for (const f of fs.readdirSync(CSS)) read(f);`;
  const src = {
    [lister]: listing,
    [slow]: listing,
    [sources]: `import { ${["CSS", "SOURCES"].join("_")} } from "../helpers/css-source.mjs";`,
    [one]: `fs.readFileSync(path.join(ROOT, ${dir}, "hud.css")); fs.readdirSync(somewhereElse);`,
  };
  const found = cssTreeScanners([lister, slow, sources, one, viaTool, "// comment row"],
    { read: (f) => src[f] || "", timings: { [slow]: ROSTER_READER_MAX_MS + 1, [lister]: 10 } });
  assert.deepEqual(found, [lister, sources, viaTool], "a directory lister and an all-sheets reader; not a one-sheet reader, not one over the cap");
  // The selector adds them on a css/ edit only.
  const opts = { allFiles: [lister, one], scripts, cssScanners: [lister], pinIndex: new Map([[sheet, new Set([one])], [["js/ui", "a.js"].join("/"), new Set([one])]]) };
  assert.deepEqual(selectToolingFastChanged([sheet], opts).files, [lister, one]);
  assert.deepEqual(selectToolingFastChanged([["js/ui", "a.js"].join("/")], opts).files, [one], "a js/ edit does not pay for the CSS scanners");
  // The real floor: the two files that failed #8351 are selected for the sheet that broke them.
  const real = selectToolingFastChanged([sheet]).files;
  assert.deepEqual(["tests/unit/class-usage.test.mjs", "tests/unit/scroll-strips.test.mjs"].filter((f) => !real.includes(f)), [],
    "both scan all of css/ and must run on a css/ edit");
  assert.deepEqual(cssTreeScanners().filter((f) => !real.includes(f)), []);
  assert.deepEqual(CSS_TREE_SCAN_VIA_TOOL.filter((f) => !fs.existsSync(path.join(ROOT, f))), [], "a named scanner left the tree");
});

// #14353: #14293 added a DOM event name, passed its own CI without apex-events-names, and failed train #14343.
test("a js/ edit also selects the whole-tree js/ scanners, which name no js/ file (apex-events-names)", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const file = ["js/race", "start-lights.js"].join("/"), sheet = ["css", "overlays.css"].join("/");
  const t = (n) => "tests/unit/" + `${n}.test.mjs`;
  // Assembled, so this file does not read as a js/ scanner itself.
  const dir = JSON.stringify("js"), list = "readdirSync" + "(d)", walker = "../helpers/" + "walker.mjs", lint = "tools/check/" + "x-lint.mjs";
  const src = {
    [t("own-walk")]: `const f = (d) => fs.${list}; f(path.join(ROOT, ${dir}));`,
    [t("roots")]: `const f = (d) => fs.${list}; f([${dir}, "tools"]);`,
    [t("url")]: `fs.${list}; new URL("../../${"js"}/", import.meta.url);`,
    [t("walk-import")]: `import { walk } from "${walker}"; walk(${dir});`,
    [t("helper-default")]: `import { jsFiles } from "../helpers/${"default.mjs"}"; jsFiles();`,
    [t("via-tool")]: `run("${lint}");`,
    [t("slow")]: `fs.${list}; walk(${dir});`,
    [t("one-file")]: `fs.${list}; path.join(ROOT, ${dir}, "one.js"); [${dir}, "a.js"].join("/");`,
    [t("fixture")]: `fs.${list}; fs.mkdirSync(path.join(box, ${dir}));`,
    [t("no-list")]: `walk(${dir});`,
    ["tests/helpers/" + "walker.mjs"]: `export const walk = (d) => fs.${list};`,
    ["tests/helpers/" + "default.mjs"]: `export function jsFiles(d = ${dir}, out = []) { fs.${list}; }`,
    [lint]: `fs.${list}; scan(path.join(root, ${dir}));`,
  };
  src[t("ignored")] = `// ${"pin-ignore"}: js/ css/\n${src[t("own-walk")]}`;
  const allFiles = Object.keys(src).filter((f) => f.startsWith("tests/unit/")), one = t("one-file");
  const opts = { allFiles, scripts, jsScan: { read: (f) => src[f] || "", timings: { [t("slow")]: ROSTER_READER_MAX_MS + 1 } },
    pinIndex: new Map([[file, new Set([one])], [sheet, new Set([one])]]) };
  // `one` by its pin; the rest as scanners: not a fixture's mkdir, not a file under js/, not over the cap, not pin-ignored.
  assert.deepEqual(selectToolingFastChanged([file], opts).files, ["own-walk", "roots", "url", "walk-import", "helper-default", "via-tool", "one-file"].map(t));
  assert.deepEqual(selectToolingFastChanged([sheet], opts).files, [one], "a css/ edit does not pay for the js/ scanners");
  assert.equal(selectToolingFastChanged([file], { ...opts, pinIndex: new Map() }).reason, "no-pin-match", "a scanner never narrows an unpinned edit");
  // The real floor: apex-events-names failed #14343 on this file; docs-integrity passes the always-on gate as a scanner.
  const real = selectToolingFastChanged([file]).files;
  const want = ["apex-events-names", "docs-integrity", "class-usage", "store-registry", "html-sink-lint", "settings-defaults"].map(t);
  assert.deepEqual(want.filter((f) => !real.includes(f)), []);
});

// #15813: jsScannersFor scopes scanners to the changed file's exports, imports and classic-script globals.
test("jsScannersFor keeps a scanner that names the changed file's export or classic global, and drops an unrelated one", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const t = (n) => "tests/unit/" + `${n}.test.mjs`;
  const file = ["js/audio", "engine-fixture.js"].join("/");
  const dir = JSON.stringify("js"), list = "readdirSync" + "(d)";
  const src = {
    [t("export-hit")]: `fs.${list}; walk(${dir}); void "GameAudio";`,
    [t("import-hit")]: `fs.${list}; walk(${dir}); void "GameAudioSignal";`,
    [t("path-hit")]: `fs.${list}; walk(${dir}); read(${JSON.stringify(file)});`,
    [t("unrelated")]: `import { pinVerdict } from "../../tools/check/${"ratchets"}.mjs"; read(${JSON.stringify(["js/ui", "hud.js"].join("/"))});`,
    [t("pinned")]: "",
    [t("safety-walk")]: `fs.${list}; walk(${dir});`,
    ["tools/check/" + "ratchets.mjs"]: `fs.${list}; walk(${dir});`,
  };
  const jsSrc = `"use strict";\nvar GameAudio = (function () {\n  return typeof GameAudioSignal !== "undefined" ? GameAudioSignal : null;\n})();\n`;
  const opts = {
    allFiles: Object.keys(src).filter((f) => f.startsWith("tests/unit/")),
    scripts,
    jsScan: { read: (f) => src[f] || "", timings: {} },
    jsFileSrc: (f) => (f === file ? jsSrc : null),
    pinIndex: new Map([[file, new Set([t("pinned")])]]),
  };
  const got = selectToolingFastChanged([file], opts).files;
  assert.deepEqual(["export-hit", "import-hit", "path-hit", "pinned", "safety-walk"].map(t).filter((f) => !got.includes(f)), [],
    "export, import/global, path and whole-tree walk stay");
  assert.deepEqual(got.filter((f) => f === t("unrelated")), [], "a scanner whose closed js/ list misses the change is dropped");
});

test("jsScannersFor keeps the #14353 safety scanners on a js/audio/engine.js edit and selects fewer than the unscoped floor", () => {
  const file = ["js/audio", "engine.js"].join("/");
  const t = (n) => "tests/unit/" + `${n}.test.mjs`;
  const real = selectToolingFastChanged([file]);
  const want = ["apex-events-names", "docs-integrity", "class-usage", "store-registry", "html-sink-lint", "settings-defaults"].map(t);
  assert.deepEqual(want.filter((f) => !real.files.includes(f)), []);
  assert.equal(real.reason, "matched");
  assert.ok(real.files.length < 246, `narrowed selection ${real.files.length} is below the unscoped 246`);
  const audio = selectToolingFastChanged([["js/audio", "signal.js"].join("/")]).files;
  assert.deepEqual(want.filter((f) => !audio.includes(f)), [], "a sibling audio module keeps the same safety scanners");
});

// #15266: #15238's raw speed threshold passed its own checks without vstd-invariant and failed train #15264.
test("a js/ edit also selects the scanners that take their js/ list from the manifest roster (vstd-invariant)", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const t = (n) => "tests/unit/" + `${n}.test.mjs`;
  const file = ["js/input", "adaptive-assists.js"].join("/");
  // Assembled, so this file does not read as a roster scanner itself.
  const man = `require("../../tools/${"manifest"}.cjs");`, lint = "tools/check/" + "y-lint.mjs";
  const lazy = "/^" + "LAZY_/", values = "Object.values(M." + "DEFERRED)", quoted = JSON.stringify("DEFERRED");
  const src = {
    [t("own-lazy")]: `${man} Object.keys(M).filter((k) => ${lazy}.test(k));`,
    [t("own-lists")]: `${man} [...M.FULL, ...${values}.flat()];`,
    [t("own-keys")]: `${man} ["FULL", ${quoted}].map((k) => M[k]);`,
    [t("via-tool")]: `import { roster } from "../../${lint}";`,
    [t("slow")]: `${man} ${lazy};`,
    [t("one-list")]: `${man} M.FULL.includes("x"); M.LAZY_RACE;`,
    [t("loader")]: `import { gameSource } from "../helpers/${"loader.mjs"}";`,
    [t("no-manifest")]: `[...M.FULL, ...${values}];`,
    [t("pinned")]: "",
    ["tests/helpers/" + "loader.mjs"]: `${man} ${lazy};`,
    [lint]: `require("../${"manifest"}.cjs"); [M.FULL, ...${values}];`,
  };
  src[t("ignored")] = `// ${"pin-ignore"}: js/\n${src[t("own-lazy")]}`;
  const opts = { allFiles: Object.keys(src).filter((f) => f.startsWith("tests/unit/")), scripts, pinIndex: new Map([[file, new Set([t("pinned")])]]),
    jsScan: { read: (f) => src[f] || "", timings: { [t("slow")]: ROSTER_READER_MAX_MS + 1 } } };
  assert.deepEqual(selectToolingFastChanged([file], opts).files, ["own-lazy", "own-lists", "own-keys", "via-tool", "pinned"].map(t));
  // The real floor and the draft tier's guards scope, for every file the lint reads by default.
  const vstd = t("vstd-invariant");
  const guards = guardsRanFiles([file], "pull_request");
  assert.equal(guards.mode, "changed");
  assert.deepEqual([guards, selectToolingFastChanged([file])].map((sel) => sel.files.filter((f) => f === vstd)), [[vstd], [vstd]],
    "the guards scope and the local floor both run it, once");
  assert.deepEqual(defaultFiles().filter((f) => !selectToolingFastChanged([f]).files.includes(vstd)), []);
});

test("gate-only VM suites: an exact pin reports them as vm, never in files (#8353 row 7)", () => {
  const vmFile = "tests/unit/" + "x-vm.test.mjs", src = "js/physics/" + "ai-drive.js", sibling = "js/physics/" + "consts.js";
  const index = new Map([[src, new Set([vmFile])], ["js/physics", new Set([vmFile])]]);
  assert.deepEqual(gateVmMatches([src], { vmFiles: [vmFile], index }), [vmFile]);
  assert.deepEqual(gateVmMatches([sibling], { vmFiles: [vmFile], index }), [], "no directory walk");
  assert.deepEqual(gateVmMatches([vmFile], { vmFiles: [vmFile], index: new Map() }), [vmFile], "an edited VM file is its own match");
  // The real tree: the pool is the CI-only game-vm group, and ai-drive.js reaches ai-field-spread-vm.
  const spread = "tests/unit/ai-field-spread-vm.test.mjs";
  const pool = gateVmPool();
  assert.equal(new Set(pool).has(spread), true);
  assert.deepEqual(pool.filter((f) => TOOLING_FAST_FILES.indexOf(f) >= 0), [], "a floor file is never in the VM pool");
  const sel = selectToolingFastChanged([src]);
  assert.equal(new Set(sel.vm).has(spread), true, JSON.stringify(sel.vm));
  assert.deepEqual(sel.files.filter((f) => sel.vm.indexOf(f) >= 0), [], "vm stays out of files (the merge gate and guards read files)");
  // A caller with its own floor list (merge-gate's tests, these tests) gets no vm unless it asks.
  const own = selectToolingFastChanged(["js/" + "x.js"], { allFiles: ["tests/unit/" + "a.test.mjs"], pinIndex: new Map() });
  assert.equal(own.vm, undefined);
});

test("--with-vm parses, and the vm line names the files or the command that runs them", () => {
  assert.equal(parseToolingFastArgv(["--changed", "--with-vm"]).withVm, true);
  assert.equal(parseToolingFastArgv(["--changed"]).withVm, false);
  assert.equal(TOOLING_FAST_USAGE.split(/\s+/).filter((w) => w === "[--with-vm]").length, 1);
  const vm = ["tests/unit/" + "a-vm.test.mjs"];
  assert.equal(gateVmLine([], false), null);
  assert.equal(gateVmLine(vm, false), "[tooling-fast] 1 gate-only VM suite(s) name a changed path (a-vm.test.mjs); CI runs them in vm-a/vm-b. " +
    "Run them too: node tools/ci/tooling-fast.mjs --changed --with-vm --jobs=3 --quiet --bg");
  assert.equal(gateVmLine(vm, true), "[tooling-fast] --with-vm: +1 gate-only VM suite(s) that name a changed path (a-vm.test.mjs)");
});

test("--changed fail-safes to the full list on infra paths", () => {
  const all = ["tests/unit/behind-ship.test.mjs", "tests/unit/agent-config.test.mjs"];
  const r = selectToolingFastChanged(["tests/groups.json"], { allFiles: all,
    scripts: { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" } });
  assert.equal(r.reason, "run-all-path");
  assert.deepEqual(r.files, all);
});

test("--changed: a tests/data file selects the unit files that pin it; an unpinned one fail-safes to full", () => {
  const a = "tests/unit/" + "a.test.mjs";
  const all = [a, "tests/unit/" + "b.test.mjs"];
  const pinIndex = new Map([["tests/data/flaky-quarantine.json", new Set([a])]]);
  const pinned = selectToolingFastChanged(["tests/data/flaky-quarantine.json"], { allFiles: all, pinIndex });
  assert.deepEqual(pinned.files, [a]);
  const unpinned = selectToolingFastChanged(["tests/data/flaky-quarantine.json"], { allFiles: all, pinIndex: new Map() });
  assert.equal(unpinned.reason, "tests-data-unpinned");
  assert.deepEqual(unpinned.files, all);
});

test("--changed: the html-sink allowlist selects its lint test, never the full floor (#9551 m1)", () => {
  // Assembled so this selector test does not itself pin the data file.
  const data = ["tests/data", "html-sink-allowlist.json"].join("/");
  const lint = ["tests/unit", "html-sink-lint.test.mjs"].join("/");
  // The pin index maps the allowlist to the lint test (its ALLOWLIST literal), and the selection carries that pinner.
  const pinners = [...(buildToolingFastPinIndex([lint]).get(data) || [])];
  assert.deepEqual(pinners, [lint]);
  const sel = selectToolingFastChanged([data]);
  assert.equal(sel.reason, "matched");
  assert.deepEqual(pinners.filter((f) => !sel.files.includes(f)), [], sel.files.join(", "));
  assert.ok(sel.files.length < 60, `${sel.files.length} files selected`);
});

test("branch ratchet fragments include baseline and directory consumers alongside directly affected game tests", () => {
  const frag = ["tests/data/ratchets.d", "topic.json"].join("/");
  // Assemble the fixture path so this selector test does not become a consumer of the game camera.
  const path = ["js/camera", "extra-rigs.js"].join("/"), game = "tests/unit/extra-rigs.test.mjs";
  const sel = selectToolingFastChanged([frag, path, game]);
  assert.equal(sel.reason, "matched");
  for (const f of [game, "tests/unit/ratchets.test.mjs", "tests/unit/deploy-ratchet-fragments.test.mjs",
    "tests/unit/merge-gate.test.mjs"]) assert.ok(sel.files.includes(f), f);
  assert.equal(guardsScope([frag, path, game], "pull_request").mode, "changed");
  assert.equal(selectToolingFastChanged([frag, path, "unrouted.xyz"]).reason, "unmatched");
  // Lens 11 #7 (2026-12-04): a listed unit test is selected as itself, so it no longer needs its game source beside it.
  assert.equal(guardsScope([frag, game], "pull_request").mode, "changed");
  assert.equal(guardsScope([frag, path, "tests/unit/tooling-fast-runner.test.mjs"], "pull_request").mode, "changed");
  assert.equal(guardsScope([frag, path, "tools/ci/tooling-fast.mjs"], "pull_request").mode, "full");
  assert.equal(guardsScope([frag, path, game], "push").mode, "full");
  assert.equal(selectToolingFastChanged([frag], { pinIndex: new Map() }).reason, "tests-data-unpinned");
  assert.equal(guardsScope([frag.replace(".json", ".txt")], "pull_request").mode, "full");
});

// #5461: the CI guards tier on a prose PR is `tooling-fast --changed`, and its docs-only set left knowledge-retention
// out, so a 43 KB note merged green and reddened the deploy tip. The set is the list the pre-commit hook runs too.
test("docs-only mode runs the shared docs list, knowledge-retention included, on the real floor (#5461)", () => {
  const sel = selectToolingFastChanged(["docs/notes/" + "BIG-2026-11-11.md"], { pinIndex: new Map() });
  assert.equal(sel.reason, "docs-only");
  assert.deepEqual([...sel.files].sort(), [...DOCS_FAST_TEST_FILES].sort(),
    "every listed docs test is in the floor and selected: a list entry the floor lacks would silently not run");
  // That the hook runs this same list, knowledge-retention included, is proven by behaviour in pre-commit-guards
  // ("a 41 KB note is refused", and the hook's own file count equals the list's length), not by a pin on its text.
});

// x-test-selection F1: the list holds the tests that read ALL prose; a test that reads one doc (AGENTS.md rule text,
// docs/PHYSICS.md's channel table, docs/TESTING.md) is found by its pin or its quoted path, so a prose PR runs it.
test("docs-only mode adds every floor or topical test that names the edited prose file", () => {
  for (const [doc, readers] of [
    ["AGENTS.md", ["tests/unit/ci-pages-train.test.mjs", "tests/unit/queue-depth.test.mjs", "tests/unit/bash-guard-hardening.test.mjs"]],
    ["docs/PHYSICS.md", ["tests/unit/curvature-channels.test.mjs"]],
    ["docs/TESTING.md", ["tests/unit/test-groups.test.mjs"]],
    ["docs/GFX-CONTRACT.md", ["tests/unit/gfx-backend-canary.test.mjs"]],
  ]) {
    const sel = selectToolingFastChanged([doc]);
    assert.equal(sel.reason, "docs-only", doc);
    assert.deepEqual([...DOCS_FAST_TEST_FILES, ...readers].filter((t) => !sel.files.includes(t)), [], `${doc}: tests not selected`);
  }
  const all = ["tests/unit/" + "a.test.mjs", "tests/unit/docs-integrity.test.mjs", "tests/unit/" + "b.test.mjs"];
  const pinned = selectToolingFastChanged(["docs/" + "X.md"], { allFiles: all, pinIndex: new Map([["docs/" + "X.md", new Set(["tests/unit/" + "b.test.mjs"])]]) });
  assert.deepEqual(pinned.files, ["tests/unit/docs-integrity.test.mjs", "tests/unit/" + "b.test.mjs"], "the pin adds b, not a");
});

test("--changed selector: one case per branch (empty, docs-only, tracked, unmatched, no-pin-match, matched)", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const all = ["tests/unit/" + "a.test.mjs", "tests/unit/docs-integrity.test.mjs", "tests/unit/" + "b.test.mjs"];
  const sel = (changed, extra = {}) => selectToolingFastChanged(changed, { allFiles: all, pinIndex: new Map(), scripts, ...extra });

  const empty = sel([]);
  assert.deepEqual([empty.reason, empty.files, empty.changed], ["empty", [], 0]);

  const docs = sel(["docs/README.md"]);
  assert.equal(docs.reason, "docs-only");
  assert.deepEqual(docs.files, ["tests/unit/docs-integrity.test.mjs"], "prose runs only the docs tests");

  // A dependencies edit is not scripts-only (#2890), so it still fails safe; pinned here so the case never reads the checkout's real diff.
  const pkgPair = { name: "f1-game", scripts: { a: "1" }, dependencies: { x: "1" } };
  const tracked = sel(["package.json"], { filePairs: { "package.json": { before: JSON.stringify(pkgPair), after: JSON.stringify({ ...pkgPair, dependencies: { x: "2" } }) } } });
  assert.equal(tracked.reason, "tracked");
  assert.equal(tracked.because, "package.json");
  assert.deepEqual(tracked.files, all, "a selector-machinery edit fails safe to the whole floor");

  const unmatched = sel(["totally/unknown.bin"]);
  assert.equal(unmatched.reason, "unmatched");
  assert.equal(unmatched.because, "totally/unknown.bin");
  assert.deepEqual(unmatched.files, all);

  const none = sel(["js/ui/hud.js"]);
  assert.equal(none.reason, "no-pin-match", "claimed by the floor but pinned by no unit test: run everything, not nothing");
  assert.deepEqual(none.files, all);

  const hit = sel(["js/ui/hud.js"], { pinIndex: new Map([["js/ui/hud.js", new Set(["tests/unit/" + "b.test.mjs"])]]) });
  assert.equal(hit.reason, "matched");
  assert.deepEqual(hit.files, ["tests/unit/" + "b.test.mjs"]);
  assert.equal(hit.changed, 1);
});

test("--changed selector with the REAL pin index: a tooling edit selects some pinned unit tests, never an empty set", () => {
  const r = selectToolingFastChanged(["tools/ci/sweep-shards.mjs"], { scripts: { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" } });
  assert.ok(["matched", "no-pin-match", "unmatched", "run-all-path", "tracked"].includes(r.reason), r.reason);
  assert.ok(r.files.length > 0, "the real pin index must yield files (empty would verify nothing)");
  assert.ok(r.files.every((f) => f.startsWith("tests/unit/")), "only unit files");
});

test("--bail stops STARTING files after the first failure and says how many it skipped", async () => {
  const dir = tmp();
  try {
    const mk = (n, body) => { const f = path.join(dir, `${n}.test.mjs`); fs.writeFileSync(f, `import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";\n${body}\n`); return f; };
    const marker = path.join(dir, "third-ran");
    const files = [
      mk("a-fails", `test("a", () => assert.equal(1, 2));`),
      mk("b-passes", `test("b", () => {});`),
      mk("c-marks", `test("c", () => fs.writeFileSync(${JSON.stringify(marker)}, "x"));`),
    ];
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast(files, { jobs: 1, order: "list", bail: true, logPath, localTimingsPath: null });
    assert.equal(r.ok, false);
    assert.equal(r.failed, 1);
    assert.equal(r.notStarted, 2, "the two files after the failure never started");
    assert.equal(fs.existsSync(marker), false, "a file after the first failure must not run under --bail");
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /bail: stopped starting files after the first failure; 2 of 3 file\(s\) not started/);
    assert.match(log, /= run failed \(0 passed, 1 failed\)/, "the verdict line keeps its shape (test-bg and session-status anchor on it)");
    // Without --bail the same list runs to the end.
    const full = await runToolingFast(files, { jobs: 1, order: "list", logPath: path.join(dir, "full.log"), localTimingsPath: null });
    assert.equal(full.notStarted, 0);
    assert.equal(full.passed + full.failed, 3);
    assert.equal(fs.existsSync(marker), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI: --bail is a first-class flag and defaults off", () => {
  assert.equal(parseToolingFastArgv([]).bail, false);
  assert.equal(parseToolingFastArgv(["--bail", "--shard=1/2"]).bail, true);
  assert.match(TOOLING_FAST_USAGE, /--bail/);
});

test("selected preflight guards run once before isolated tests and honor bail", async () => {
  const dir = tmp();
  try {
    const file = (name) => path.join(dir, `${name}.test.mjs`);
    const guard = file("guard"), isolated = file("isolated"), ordinary = file("ordinary");
    const logPath = path.join(dir, "suite.log");
    const source = 'import test from "node:test"; test("passes", () => {});';
    const files = [ordinary, isolated, guard];
    const options = { order: "list", jobs: 1, logPath, localTimingsPath: null,
      preflightFiles: [guard, file("unselected")], isolatedFiles: [guard, isolated] };
    for (const name of files) fs.writeFileSync(name, source);
    const green = await runToolingFast(files, options);
    assert.equal(green.ok, true);
    assert.deepEqual(green.results.map((r) => path.basename(r.file)), [guard, isolated, ordinary].map((name) => path.basename(name)));

    fs.writeFileSync(guard, 'import test from "node:test"; test("fails", () => { throw Error("guard red"); });');
    const red = await runToolingFast(files, { ...options, bail: true });
    assert.equal(red.ok, false);
    assert.equal(red.notStarted, 2);
    assert.deepEqual(red.results.map((r) => path.basename(r.file)), [path.basename(guard)]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #3951: ci.yml's guards shards ask --print-scope whether to run the whole floor.
test("guards scope: a pull request narrows to --changed unless it touches shared tooling; every other event is full", () => {
  const js = ["js/perf/governor.js", "css/hud.css"];
  assert.equal(guardsScope(js, "pull_request").mode, "changed");
  assert.equal(guardsScope(["docs/TESTING.md", "AGENTS.md"], "pull_request").mode, "changed", "docs-only narrows too");
  for (const f of ["tools/ci/tooling-fast.mjs", ".github/workflows/ci.yml", "package.json", "package-lock.json"]) {
    const r = guardsScope([...js, f], "pull_request");
    assert.equal(r.mode, "full", `${f} keeps the whole floor`);
    assert.match(r.reason, new RegExp(f.replace(/[.]/g, "\\.")));
  }
  for (const ev of ["push", "schedule", "workflow_dispatch", undefined]) {
    assert.equal(guardsScope(js, ev).mode, "full", `${ev}: only a pull request narrows (the deploy push and the train stay full)`);
  }
  assert.equal(guardsScope([], "pull_request").mode, "full", "an empty diff stays full (--changed exits 3 on one)");
  // Joined, not literal: these two paths do not exist, and docs-integrity checks every path a comment or string names.
  assert.equal(guardsScope([["toolsy", "x.js"].join("/"), ["js", "tests", "x.js"].join("/")], "pull_request").mode, "changed",
    "prefixes are anchored directories");
  assert.equal(parseToolingFastArgv(["--print-scope"]).printScope, true);
  assert.match(TOOLING_FAST_USAGE, /--print-scope/);
});

// Lens 11 improvement 7: 96 of 237 merged PRs ran the whole floor on CI only for their own unit test or a pinned tool.
test("guards scope: own listed unit tests, pinned tools and pinned tests/data narrow; shared tooling, unknowns and train heads stay full", () => {
  const scope = (paths, opts = {}) => guardsScope(paths, "pull_request", opts);
  const js = ["js/perf", "governor.js"].join("/");
  const own = "tests/unit/" + "own.test.mjs", pinner = "tests/unit/" + "pinner.test.mjs", ghost = "tests/unit/" + "ghost-unlisted.test.mjs";
  const tool = ["tools/check", "thing.mjs"].join("/"), loose = ["tools/check", "nobody-names-me.mjs"].join("/");
  const data = ["tests/data", "thing.json"].join("/");
  const narrowSel = () => ({ reason: "matched", files: [pinner] });
  const fake = { listed: new Set([own, pinner]), pinIndex: new Map([[tool, new Set([pinner])], [data, new Set([pinner])]]), select: narrowSel };

  // NARROWED: the diff's own listed test, a tool a listed test names exactly, a tests/data file the selection pins.
  for (const paths of [[own], [js, own], [tool], [js, tool, own], [data, own]]) {
    assert.deepEqual(scope(paths, fake), { mode: "changed", reason: `${paths.length} path(s) covered by changed-file selection` }, paths.join(" + "));
  }
  // The real floor: this file and a same-named game test alone, and a tool its test imports by relative path.
  assert.equal(scope(["tests/unit/tooling-fast-runner.test.mjs"]).mode, "changed");
  assert.equal(scope([["tests/unit", "extra-rigs.test.mjs"].join("/")]).mode, "changed");
  assert.equal(scope([["tools/check", "class-usage.mjs"].join("/")]).mode, "changed", "class-usage.test.mjs imports it");

  // STILL FULL, each for its own path: the hard list wins even beside covered paths.
  for (const f of [["tests/helpers", "dom-vm.mjs"].join("/"), ["tools/lib", "game-vm.cjs"].join("/"), ["tools/ci", "pick-tests.mjs"].join("/"),
    ["tools/hooks", "x.mjs"].join("/"), [".github", "labels.json"].join("/"), "package.json", "package-lock.json",
    ["tests/data", "ratchets.json"].join("/"), ["tools", "manifest.cjs"].join("/"), ["tools/gen", "gen-shell.mjs"].join("/")]) {
    assert.deepEqual(scope([js, own, tool, f], fake), { mode: "full", reason: `${f} is tooling` });
  }
  // Review of #8526 finding 2: the manifest and a generator stay full even when a listed test names the exact file.
  for (const f of [["tools", "manifest.cjs"].join("/"), ["tools/gen", "gen-shell.mjs"].join("/")]) {
    const pinned = { ...fake, pinIndex: new Map([...fake.pinIndex, [f, new Set([pinner])]]) };
    assert.deepEqual(scope([f], pinned), { mode: "full", reason: `${f} is tooling` }, f);
    assert.equal(GUARDS_HARD_FULL.some((re) => re.test(f)), true, f);
  }
  // Negative: the hard list is anchored; a neighbour of the manifest or of tools/gen/ is judged by its pins.
  for (const f of [["tools", "manifest-check.mjs"].join("/"), ["tools", "generic.mjs"].join("/"), ["tools/check", "gen", "x.mjs"].join("/")]) {
    assert.equal(GUARDS_HARD_FULL.some((re) => re.test(f)), false, f);
  }
  // STILL FULL: what no pin can vouch for.
  for (const f of [ghost, loose, ["tests/unit", "fake-audio-vm.cjs"].join("/"), ["tests/specs", "boot-guard.spec.js"].join("/"),
    ["tests/fixtures", "x.json"].join("/")]) {
    assert.deepEqual(scope([js, own, f], fake), { mode: "full", reason: `${f} is tooling` }, f);
  }
  // STILL FULL: a covered-looking diff whose --changed selection widens anyway (an unpinned tests/data file).
  const widened = () => ({ reason: "tests-data-unpinned", because: data, widened: `${data} forces full suite`, files: [own, pinner] });
  assert.deepEqual(scope([own, data], { ...fake, select: widened }), { mode: "full", reason: `${data} widens the selection` });
  assert.equal(scope([["tests/data", "nobody-pins-this.json"].join("/")]).mode, "full", "the real selector widens on an unpinned data file");
  assert.equal(scope([["tools", "manifest.cjs"].join("/")]).mode, "full");

  // TRAIN HEADS: the fold always runs the whole floor, whatever its paths; any other head ref changes nothing.
  for (const paths of [[js], [own], [js, tool, own]]) {
    assert.deepEqual(scope(paths, { ...fake, headRef: "train/20261203T2300-8438-8446-on8485" }),
      { mode: "full", reason: "train head train/20261203T2300-8438-8446-on8485" });
    assert.equal(scope(paths, { ...fake, headRef: "claude/train/x" }).mode, "changed", "anchored: only a train/* head");
  }
  assert.equal(TRAIN_HEAD_RE.test("train/x"), true);
  assert.equal(GUARDS_HARD_FULL.every((re) => re instanceof RegExp), true);
});

// Review of #8526 finding 3: trains are the only net under a narrowing hole, so the CLI ci.yml reads must say full.
test("--print-scope: a pull_request run on a train/* head prints mode=full; another head is not called a train", () => {
  const run = (headRef) => {
    const r = nodeRun("tools/ci/tooling-fast.mjs", ["--print-scope"], { GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: headRef }, { timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(r.stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  };
  assert.deepEqual(run("train/x"), { mode: "full", reason: "train head train/x" });
  const other = run("claude/train/x");
  assert.equal(["full", "changed"].includes(other.mode), true, other.mode);
  assert.notEqual(other.reason, "train head claude/train/x");
});

// Review of #8526 finding 1: a test that sweeps a tests/data directory never pins the file it reads there.
test("--changed: a pinned tests/data file also selects the tests that read its directory; an unpinned one stays full", () => {
  const pinner = "tests/unit/" + "pinner.test.mjs", sweep = "tests/unit/" + "sweep.test.mjs", subSweep = "tests/unit/" + "sub-sweep.test.mjs";
  const other = "tests/unit/" + "other.test.mjs";
  const all = [pinner, sweep, subSweep, other];
  const data = ["tests/data", "thing.json"].join("/"), sub = ["tests/data", "sub", "x.json"].join("/");
  const pinIndex = new Map([[data, new Set([pinner])], [sub, new Set([pinner])]]);
  const dataDirReaders = new Map([[sweep, ["tests/data"]], [subSweep, ["tests/data/sub"]]]);
  assert.deepEqual(selectToolingFastChanged([data], { allFiles: all, pinIndex, dataDirReaders }).files, [pinner, sweep]);
  assert.deepEqual(selectToolingFastChanged([sub], { allFiles: all, pinIndex, dataDirReaders }).files, [pinner, sweep, subSweep]);
  const unpinned = selectToolingFastChanged([["tests/data", "nobody.json"].join("/")], { allFiles: all, pinIndex, dataDirReaders });
  assert.equal(unpinned.reason, "tests-data-unpinned", "a sweep never vouches for a file no test names");
  assert.deepEqual(unpinned.files, all);

  // The scanner: a readdir of a directory, a glob, a template path and a split join all record a directory; a plain
  // file literal records nothing (the pin index already has it).
  const D = ["tests", "data"].join("/");
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "tf-datadir-"));
  try {
    fs.mkdirSync(path.join(dir, D, "sub"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tests/unit"), { recursive: true });
    const q = (s) => JSON.stringify(s);
    const U = (n) => ["tests", "unit", `${n}.test.mjs`].join("/");
    const src = {
      [U("readdir")]: `fs.readdirSync(${q(D + "/sub")});`,
      [U("glob")]: `glob(${q(D + "/*.json")});`,
      [U("tmpl")]: "read(`" + D + "/sub/${n}.json" + "`);",
      [U("join")]: `path.join(ROOT, ${q("tests")}, ${q("data")}, ${q("pin.json")});`,
      [U("up")]: `path.resolve(here, ${q("..")}, ${q("data")});`,
      [U("plain")]: `read(${q(D + "/pin.json")});`,
    };
    for (const [f, s] of Object.entries(src)) fs.writeFileSync(path.join(dir, f), s);
    const got = buildDataDirReaders(Object.keys(src), dir);
    assert.deepEqual(Object.fromEntries(got), {
      [U("readdir")]: [D + "/sub"], [U("glob")]: [D], [U("tmpl")]: [D + "/sub"], [U("join")]: [D], [U("up")]: [D],
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Lens 11 N7: every new unit test registers in tests/groups.json, and that one path ran the whole floor on 46 of 237 PRs.
test("tests/groups.json: added or moved file entries narrow to those files and the membership tests; anything else widens", () => {
  const G = ["tests", "groups.json"].join("/");
  const a = "tests/unit/" + "a.test.mjs", b = "tests/unit/" + "b.test.mjs", fresh = "tests/unit/" + "fresh.test.mjs", contract = "tests/unit/" + "groups-contract.test.mjs";
  const doc = (over = {}) => JSON.stringify({ _doc: "x", toolingFast: ["// section", a, contract], groups: { "test:one": { runner: "node", files: [b] }, "test:two": { runner: "node", files: [] } }, ...over });
  const before = doc();
  // The pure classifier.
  assert.deepEqual(groupsMembershipDelta(before, before), { benign: true, files: [] });
  assert.deepEqual(groupsMembershipDelta(before, doc({ toolingFast: ["// section", a, contract, fresh] })), { benign: true, files: [fresh] }, "an added floor file");
  assert.deepEqual(groupsMembershipDelta(before, doc({ groups: { "test:one": { runner: "node", files: [b, fresh] }, "test:two": { runner: "node", files: [] } } })),
    { benign: true, files: [fresh] }, "an added group file");
  assert.deepEqual(groupsMembershipDelta(before, doc({ groups: { "test:one": { runner: "node", files: [] }, "test:two": { runner: "node", files: [b] } } })),
    { benign: true, files: [b] }, "a moved file");
  assert.deepEqual(groupsMembershipDelta(before, doc({ toolingFast: ["// section", contract, a] })), { benign: true, files: [] }, "a reorder moves nothing between lists");
  const refused = {
    "a file left every list": doc({ toolingFast: ["// section", contract] }),
    "a group setting changed": doc({ groups: { "test:one": { runner: "playwright", files: [b] }, "test:two": { runner: "node", files: [] } } }),
    "a group was added": doc({ groups: { "test:one": { runner: "node", files: [b] }, "test:two": { runner: "node", files: [] }, "test:three": { runner: "node", files: [fresh] } } }),
    "a group was removed": doc({ groups: { "test:one": { runner: "node", files: [b] } } }),
    "a comment row changed": doc({ toolingFast: ["// another section", a, contract] }),
    "another key changed": doc({ _doc: "y" }),
    "not JSON": "{",
  };
  for (const [why, after] of Object.entries(refused)) assert.deepEqual(groupsMembershipDelta(before, after), { benign: false, files: [] }, why);

  // The selector: the added file runs, with the tests that pin groups.json; a non-membership edit still runs everything.
  // test:audit claims tests/groups.json in pick-tests' receipt; without it the path reads as unmatched.
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs", "test:audit": "node tools/ci/run-group.mjs test:audit" };
  const all = [a, contract, fresh];
  const pinIndex = new Map([[G, new Set([contract])]]);
  const added = doc({ toolingFast: ["// section", a, contract, fresh] });
  const narrow = selectToolingFastChanged([G, fresh], { allFiles: all, scripts, pinIndex, filePairs: { [G]: { before, after: added } } });
  assert.deepEqual([narrow.reason, narrow.files], ["matched", [contract, fresh]]);
  const alone = selectToolingFastChanged([G], { allFiles: all, scripts, pinIndex, filePairs: { [G]: { before, after: added } } });
  assert.deepEqual(alone.files, [contract, fresh], "the registered file is seeded even when the diff does not carry it");
  // Rows only (a file left every list, a comment row): routed to the groups.json readers since retro 2026-12-08 r2
  // (groupsRowDelta; tests/unit/tooling-fast-widen.test.mjs pins the route). Every other refusal still widens.
  const rowsOnly = new Set(["a file left every list", "a comment row changed"]);
  for (const [why, after] of Object.entries(refused)) {
    const wide = selectToolingFastChanged([G, fresh], { allFiles: all, scripts, pinIndex, filePairs: { [G]: { before, after } } });
    if (rowsOnly.has(why)) { assert.deepEqual([wide.widened, wide.files.includes(contract)], [undefined, true], why); continue; }
    assert.deepEqual([wide.reason, wide.because, wide.files], ["run-all-path", G, all], why);
  }
  // A caller with its own file list and no before/after pair keeps the old fail-safe (an unreadable base reads the same).
  assert.equal(selectToolingFastChanged([G], { allFiles: all, scripts, pinIndex }).reason, "run-all-path");

  // The CI guards scope follows the same call.
  const listed = new Set(all);
  assert.equal(guardsScope([G, fresh], "pull_request", { listed, allFiles: all, scripts, pinIndex, filePairs: { [G]: { before, after: added } } }).mode, "changed");
  assert.deepEqual(guardsScope([G, fresh], "pull_request", { listed, allFiles: all, scripts, pinIndex, filePairs: { [G]: { before, after: refused["a group was added"] } } }),
    { mode: "full", reason: `${G} widens the selection` });
  assert.equal(guardsScope([G, fresh], "pull_request", { listed, allFiles: all, scripts, pinIndex, headRef: "train/x", filePairs: { [G]: { before, after: added } } }).mode, "full");
});

test("CLI: --help and unknown flags never start the suite", () => {
  assert.match(TOOLING_FAST_USAGE, /--jobs=N/);
  assert.equal(parseToolingFastArgv(["--help"]).help, true);
  assert.equal(parseToolingFastArgv(["-h"]).help, true);
  assert.throws(() => parseToolingFastArgv(["--help-me"]), /unknown flag --help-me/);
  assert.throws(() => parseToolingFastArgv(["--paralel"]), /unknown flag --paralel/);
  const ok = parseToolingFastArgv(["--jobs=3", "--record", "tests/unit/behind-ship.test.mjs"]);
  assert.equal(ok.help, false);
  assert.equal(ok.jobs, 3);
  assert.equal(ok.record, true);
  assert.deepEqual(ok.files, ["tests/unit/behind-ship.test.mjs"]);
  const sh = parseToolingFastArgv(["--shard=1/2", "--jobs=4"]);
  assert.equal(sh.shard, "1/2");
  assert.deepEqual(applyFileShard(["a", "b", "c", "d"], "1/2"), ["a", "c"]);
  assert.deepEqual(applyFileShard(["a", "b", "c", "d"], "2/2"), ["b", "d"]);
  assert.throws(() => applyFileShard(["a"], "3/2"), /bad --shard/);
});

// TF1 — exit 0 is not a verdict. Each fixture is run through the real runner.
test("tapSummary / emptyRunReason read the TAP footer", () => {
  const foot = (o) => Object.entries({ tests: 0, suites: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...o })
    .map(([k, v]) => `# ${k} ${v}`).join("\n");
  assert.equal(emptyRunReason(foot({ tests: 3, pass: 3 })), null);
  assert.equal(emptyRunReason(foot({ tests: 3, pass: 1, skipped: 2 })), null, "some skips are fine while something passed");
  assert.match(emptyRunReason(foot({ tests: 0 })), /zero tests/);
  assert.match(emptyRunReason(foot({ tests: 3, skipped: 3 })), /no test passed/);
  assert.match(emptyRunReason(foot({ tests: 2, todo: 2 })), /no test passed/);
  assert.match(emptyRunReason(foot({ tests: 4, pass: 1 })), /only 1 of 4/);
  assert.match(emptyRunReason("no footer at all"), /no TAP footer/);
  // node counts a test-less file as ONE passing test named after the file:
  // Fixture labels borrow REAL repo paths (the comment-citation guard requires every
  // path-shaped token to exist); the TAP text is synthetic.
  const self = "TAP version 13\nok 1 - tests/unit/a11y-pwa-pass.test.mjs\n" + foot({ tests: 1, pass: 1 });
  assert.match(emptyRunReason(self, "tests/unit/a11y-pwa-pass.test.mjs"), /registered no tests/);
  const entry = `TAP version 13\nok 1 - ${UNIT_ENTRY}\n` + foot({ tests: 1, pass: 1 });
  assert.equal(emptyRunReason(entry, "tests/unit/a11y-pwa-pass.test.mjs"), emptyRunReason(self, "tests/unit/a11y-pwa-pass.test.mjs"), "node names the entry file it was given");
  assert.equal(emptyRunReason("ok 1 - a real single test\n" + foot({ tests: 1, pass: 1 }), "tests/unit/ai-band.test.mjs"), null);
  assert.deepEqual(ALL_SKIP_OK, {}, "the opt-out list starts empty: every entry needs a written reason");
});

test("a file that runs zero tests, skips every test, or calls process.exit(0) FAILS the runner; a real pass still passes", async () => {
  const dir = tmp();
  try {
    const mk = (n, body) => { const f = path.join(dir, `${n}.test.mjs`); fs.writeFileSync(f, body); return f; };
    const files = {
      zero: mk("zero", `export const x = 1;\n`),
      allskip: mk("allskip", `import test from "node:test"; test("a", { skip: true }, () => {}); test("b", { todo: true }, () => {});\n`),
      exit0: mk("exit0", `import test from "node:test"; test("never runs", () => {}); process.exit(0);\n`),
      good: mk("good", `import test from "node:test"; test("ok", () => {}); test("skipped one", { skip: true }, () => {});\n`),
    };
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast(Object.values(files), { jobs: 1, logPath, localTimingsPath: null, order: "list" });
    const byName = Object.fromEntries(r.results.map((x) => [path.basename(x.file, ".test.mjs"), x.ok]));
    assert.deepEqual(byName, { zero: false, allskip: false, exit0: false, good: true });
    assert.equal(r.ok, false);
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /FAIL .*zero\.test\.mjs .*reason=empty-run/);
    assert.match(log, /FAIL .*allskip\.test\.mjs .*reason=empty-run/);
    assert.match(log, /FAIL .*exit0\.test\.mjs .*reason=empty-run/);
    assert.match(log, /PASS .*good\.test\.mjs/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a file that throws while loading FAILS the runner by name, before or after its first test (#16409 r1)", async () => {
  const dir = tmp();
  try {
    const mk = (n, body) => { const f = path.join(dir, `${n}.test.mjs`); fs.writeFileSync(f, `import test from "node:test";\n${body}`); return f; };
    const files = {
      crashlate: mk("crashlate", `test("registered first", () => {});\nthrow new Error("boom at load");\n`),
      crashearly: mk("crashearly", `throw new Error("boom before any test");\n`),
      badimport: mk("badimport", `import "./absent.mjs";\ntest("never registered", () => {});\n`),
      // The file sees the process it saw when node was given it directly, and hands nested runs no entry variable.
      good: mk("good", `import assert from "node:assert/strict";\nimport { fileURLToPath } from "node:url";\n`
        + `const argv1 = process.argv[1];\nawait Promise.resolve();\n`
        + `test("same argv, clean env", () => { assert.equal(argv1, fileURLToPath(import.meta.url)); assert.equal(process.env.APEX_UNIT_FILE, undefined); });\n`),
    };
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast(Object.values(files), { jobs: 1, logPath, localTimingsPath: null, order: "list" });
    const byName = Object.fromEntries(r.results.map((x) => [path.basename(x.file, ".test.mjs"), x.ok]));
    assert.deepEqual(byName, { crashlate: false, crashearly: false, badimport: false, good: true });
    assert.equal(r.ok, false);
    const log = fs.readFileSync(logPath, "utf8");
    // Each crashed file is a failing test under its own name, with the load error printed.
    const wanted = { crashlate: "boom at load", crashearly: "boom before any test", badimport: "absent.mjs" };
    const unnamed = Object.entries(wanted).filter(([name, error]) =>
      !log.split("\n").some((l) => l.includes("not ok") && l.endsWith(`${name}.test.mjs loads`)) || !log.includes(error));
    assert.deepEqual(unnamed, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("isolated performance benchmarks run serially before ordinary files run in parallel with contiguous progress indices", async () => {
  const dir = tmp();
  try {
    const events = path.join(dir, "events.jsonl");
    const mk = (name, body) => {
      const file = path.join(dir, name + ".test.mjs");
      fs.writeFileSync(file, `import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const event = action => fs.appendFileSync(${JSON.stringify(events)}, JSON.stringify({ name: ${JSON.stringify(name)}, action }) + "\\n");
test(${JSON.stringify(name)}, async () => { event("start"); ${body} event("end"); });\n`);
      return file;
    };
    const isolatedA = mk("isolated-a", "await new Promise(resolve => setTimeout(resolve, 250));");
    const isolatedB = mk("isolated-b", "await new Promise(resolve => setTimeout(resolve, 250));");
    const isolatedNames = new Set(["isolated-a", "isolated-b"]);
    const markerA = path.join(dir, "a-started"), markerB = path.join(dir, "b-started");
    const rendezvous = (own, other) => `fs.writeFileSync(${JSON.stringify(own)}, "started");
const deadline = Date.now() + 10000;
while (!fs.existsSync(${JSON.stringify(other)}) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
assert.ok(fs.existsSync(${JSON.stringify(other)}), "ordinary files must run concurrently");`;
    const a = mk("ordinary-a", rendezvous(markerA, markerB));
    const b = mk("ordinary-b", rendezvous(markerB, markerA));
    const logPath = path.join(dir, "suite.log");
    const result = await runToolingFast([a, isolatedA, b, isolatedB], { jobs: 2, order: "list", isolatedFiles: [isolatedA, isolatedB], logPath, readLoad1: () => 0 });
    assert.equal(result.ok, true);
    assert.equal(result.passed, 4); assert.equal(result.failed, 0); assert.equal(result.notStarted, 0);
    const history = fs.readFileSync(events, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(history.slice(0, 4), [
      { name: "isolated-a", action: "start" }, { name: "isolated-a", action: "end" },
      { name: "isolated-b", action: "start" }, { name: "isolated-b", action: "end" },
    ]);
    const active = new Set(); let maxOrdinary = 0;
    for (const event of history) {
      if (event.action === "start") {
        if (isolatedNames.has(event.name)) assert.equal(active.size, 0, "isolated benchmarks must not overlap any child");
        else assert.equal([...active].some(name => isolatedNames.has(name)), false, "an ordinary child overlaps an isolated benchmark");
        active.add(event.name); maxOrdinary = Math.max(maxOrdinary, [...active].filter(name => !isolatedNames.has(name)).length);
      } else active.delete(event.name);
    }
    assert.equal(maxOrdinary, 2, "ordinary children still use both permitted slots");
    assert.equal(active.size, 0);
    const log = fs.readFileSync(logPath, "utf8");
    assert.match(log, /isolated prefix=.*isolated-a\.test\.mjs,.*isolated-b\.test\.mjs before parallel pool/);
    assert.match(log, /START 1\/4 \S*isolated-a\.test\.mjs/);
    assert.match(log, /START 2\/4 \S*isolated-b\.test\.mjs/);
    assert.match(log, /START 3\/4 \S*ordinary-a\.test\.mjs/);
    assert.match(log, /START 4\/4 \S*ordinary-b\.test\.mjs/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

for (const failIsolated of [true, false]) test(`isolated scheduling counts unstarted files under bail after ${failIsolated ? "isolated" : "ordinary"} failure`, async () => {
  const dir = tmp();
  try {
    const events = path.join(dir, "events");
    const mk = (name, fail) => {
      const file = path.join(dir, name + ".test.mjs");
      fs.writeFileSync(file, `import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
test(${JSON.stringify(name)}, () => { fs.appendFileSync(${JSON.stringify(events)}, ${JSON.stringify(name + "\n")}); assert.equal(${fail}, false); });\n`);
      return file;
    };
    const ordinary = mk("ordinary", !failIsolated), isolated = mk("isolated", failIsolated), later = mk("later", false);
    const result = await runToolingFast([ordinary, isolated, later], { jobs: 1, order: "list", bail: true,
      isolatedFiles: [isolated], logPath: path.join(dir, "suite.log") });
    assert.equal(result.ok, false); assert.equal(result.failed, 1);
    assert.equal(result.passed, failIsolated ? 0 : 1);
    assert.equal(result.notStarted, failIsolated ? 2 : 1);
    assert.deepEqual(fs.readFileSync(events, "utf8").trim().split("\n"), failIsolated ? ["isolated"] : ["isolated", "ordinary"]);
    assert.match(fs.readFileSync(path.join(dir, "suite.log"), "utf8"),
      new RegExp(`bail: stopped starting files after the first failure; ${result.notStarted} of 3 file\\(s\\) not started`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --changed follow-up: an empty diff must never read as a green run, and the header must say why it fell back.
test("--changed: every selector result carries the real diff size; a fallback names the path that forced it", () => {
  const all = ["tests/unit/docs-integrity.test.mjs", "tests/unit/agent-config.test.mjs"];
  const opts = { allFiles: all, pinIndex: new Map(), scripts: {} };
  const empty = selectToolingFastChanged([], opts);
  assert.deepEqual([empty.reason, empty.files, empty.changed], ["empty", [], 0]);
  const runAll = selectToolingFastChanged(["tools/lib/hud-survey-matrix.mjs", "docs/README.md"], opts);   // tools/lib/ is a run-all path (the real #2663 case)
  assert.equal(runAll.reason, "run-all-path");
  assert.equal(runAll.changed, 2, "a whole-floor fallback used to print changed=0");
  assert.equal(runAll.because, "tools/lib/hud-survey-matrix.mjs", "the first matching run-all path is named");
  assert.equal(runAll.files.length, all.length);
});

test("--changed header: reason, real diff size, files, because=<path>; the empty message tells the caller what to do", () => {
  assert.equal(changedHeader({ reason: "run-all-path", changed: 3, because: "tools/lib/hud-survey-matrix.mjs", shards: ["1/2", "2/2"] }, 662),
    "[tooling-fast] --changed reason=run-all-path changed=3 files=662 because=tools/lib/hud-survey-matrix.mjs shards=1/2,2/2");
  assert.equal(changedHeader({ reason: "matched", changed: 5, shards: [] }, 52), "[tooling-fast] --changed reason=matched changed=5 files=52 shards=none");
  assert.match(EMPTY_DIFF_MESSAGE, /EMPTY diff against origin\/claude\/f1-game-project-26h3ng — nothing was selected, nothing verified \(exit 3\)/);
  assert.match(EMPTY_DIFF_MESSAGE, /without --changed/);
});

test("--changed CLI: an empty selection reports reason=empty and the message tells the caller to drop --changed", () => {
  const r = selectToolingFastChanged([], { allFiles: ["tests/unit/" + "a.test.mjs"] });
  assert.equal(r.reason, "empty");
  assert.deepEqual(r.files, [], "nothing selected → the CLI exits 3 instead of running an empty floor");
  assert.match(changedHeader({ reason: r.reason, changed: 0, shards: r.shards }, 1), /reason=empty changed=0 files=1 shards=none/);
});

// #11484 m2 — a removed `--x: 1` (or added `++i`) inside a hunk is content, not a ---/+++ file header.
test("#11484 unifiedDiffContentLines: ---/+++ are headers only outside a hunk", () => {
  const diff = "diff --git a/index.html b/index.html\n--- a/index.html\n+++ b/index.html\n@@ -10,2 +10,2 @@\n" +
    "---x: 1\n+  <script src=\"js/game.js?v=dev\"></script>\n \n";
  assert.deepEqual(unifiedDiffContentLines(diff), ["--x: 1", "  <script src=\"js/game.js?v=dev\"></script>"]);
  assert.equal(isScriptTagOnlyIndexHtmlDiff(diff), false, "the dropped style line keeps the diff off the script-tag path");
  const two = "--- a/a.html\n+++ b/a.html\n@@ -1 +1 @@\n-old\n+new\n--- a/b.html\n+++ b/b.html\n@@ -1,0 +2 @@\n+++i;\n";
  assert.deepEqual(unifiedDiffContentLines(two), ["old", "new", "++i;"], "the next file's headers after a closed hunk stay headers");
});

// #2890 — script-tag / scripts-only / version-only infra must not widen to the full suite.
test("#2890 classifiers: script-tag index.html, scripts-only package.json, version-only sw.js", () => {
  assert.equal(isScriptTagOnlyIndexHtmlDiff(
    "diff --git a/index.html b/index.html\n--- a/index.html\n+++ b/index.html\n@@ -10 +10 @@\n+  <script src=\"js/game.js?v=dev\"></script>\n"), true);
  assert.equal(isScriptTagOnlyIndexHtmlDiff(
    "--- a/index.html\n+++ b/index.html\n@@ -1 +1 @@\n-<title>Apex</title>\n+<title>Apex 26</title>\n"), false);
  const pkgBase = { name: "f1-game", version: "0.0.0", scripts: { test: "node --test" }, dependencies: { x: "1" } };
  assert.equal(isScriptsOnlyPackageJsonDiff(
    JSON.stringify(pkgBase),
    JSON.stringify({ ...pkgBase, scripts: { test: "node --test", "test:x": "node x" }, version: "0.0.1" })), true);
  assert.equal(isScriptsOnlyPackageJsonDiff(
    JSON.stringify(pkgBase),
    JSON.stringify({ ...pkgBase, dependencies: { x: "2" } })), false);
  assert.equal(isVersionOnlySwJsDiff(
    "--- a/sw.js\n+++ b/sw.js\n@@ -19 +19 @@\n-const CACHE_PREFIX = \"apex26-\";\n+const CACHE_PREFIX = \"apex26-v2-\";\n"), true);
  assert.equal(isVersionOnlySwJsDiff(
    "--- a/sw.js\n+++ b/sw.js\n@@ -1 +1 @@\n-const NAV_RACE_MS = 3000;\n+const NAV_RACE_MS = 4000;\n"), false, "NAV_RACE_MS is not a cache/version constant name");
});

test("#2890 --changed: script-tag-only index.html selects a named set, not the full suite", () => {
  const seeds = NARROW_INFRA_TESTS["index.html"];
  const all = [...seeds, "tests/unit/agent-config.test.mjs", "tests/unit/behind-ship.test.mjs"];
  const r = selectToolingFastChanged(["index.html"], {
    allFiles: all, pinIndex: new Map(), scripts: {},
    fileDiffs: { "index.html": "--- a/index.html\n+++ b/index.html\n@@ -10 +10 @@\n+<script src=\"js/core/log.js?v=dev\"></script>\n" },
  });
  assert.equal(r.reason, "narrow-infra");
  assert.ok(r.files.length < all.length, `expected narrow, got ${r.files.length}/${all.length}`);
  assert.deepEqual(r.files.sort(), seeds.filter((f) => all.includes(f)).sort());
  assert.equal(r.widened, undefined);
});

test("#2890 --changed: scripts-only package.json does not widen", () => {
  const seeds = NARROW_INFRA_TESTS["package.json"];
  const all = [...seeds, "tests/unit/agent-config.test.mjs"];
  const before = JSON.stringify({ name: "f1-game", version: "0.0.0", scripts: { a: "1" }, dependencies: { x: "1" } });
  const after = JSON.stringify({ name: "f1-game", version: "0.0.1", scripts: { a: "1", b: "2" }, dependencies: { x: "1" } });
  const r = selectToolingFastChanged(["package.json"], {
    allFiles: all, pinIndex: new Map(), scripts: { a: "1", b: "2" },
    filePairs: { "package.json": { before, after } },
  });
  assert.ok(r.reason === "narrow-infra" || r.reason === "matched", r.reason);
  assert.ok(r.files.length < all.length);
  assert.ok(r.files.every((f) => seeds.includes(f)));
});

test("#2890 --changed: sw.js version-only bump does not widen", () => {
  const seeds = NARROW_INFRA_TESTS["sw.js"];
  const all = [...seeds, "tests/unit/agent-config.test.mjs"];
  const r = selectToolingFastChanged(["sw.js"], {
    allFiles: all, pinIndex: new Map(), scripts: {},
    fileDiffs: { "sw.js": "--- a/sw.js\n+++ b/sw.js\n@@ -19 +19 @@\n-const CACHE_PREFIX = \"apex26-\";\n+const CACHE_PREFIX = \"apex26-x-\";\n" },
  });
  assert.ok(r.files.length < all.length);
  assert.ok(r.files.every((f) => seeds.includes(f)));
});

test("#2890 --changed: non-benign index.html still widens and names WIDENED:", () => {
  const all = ["tests/unit/load-order.test.mjs", "tests/unit/agent-config.test.mjs", "tests/unit/behind-ship.test.mjs"];
  const r = selectToolingFastChanged(["index.html"], {
    allFiles: all, pinIndex: new Map(), scripts: {},
    fileDiffs: { "index.html": "--- a/index.html\n+++ b/index.html\n@@ -1 +1 @@\n-<title>A</title>\n+<title>B</title>\n" },
  });
  assert.equal(r.reason, "tracked");
  assert.equal(r.files.length, all.length);
  assert.equal(r.because, "index.html");
  assert.equal(r.widened, "index.html non-script change");
  assert.equal(widenedLine(r, all.length), `WIDENED: index.html non-script change (${all.length} files)`);
});

test("#2890 --changed CLI prints WIDENED first and the long-run hint when estimated over ~2 min (source pin)", () => {
  const src = fs.readFileSync(fileURLToPath(new URL("../../tools/ci/tooling-fast.mjs", import.meta.url)), "utf8");
  assert.match(src, /widenedLine\(changedMeta/);
  // One pin on the gate itself (the two bare-name pins it replaces matched the export and the estimator alone).
  assert.match(src, /\(est\.criticalPathMs \|\| 0\) >= LONG_RUN_MS\) console\.log\(LONG_RUN_HINT\)/);
  assert.ok(LONG_RUN_MS >= 120_000);
  // AGENTS.md rules 3-4: the floor's own flags, one background task, no nohup/& (#5712).
  assert.match(LONG_RUN_HINT, /tooling-fast\.mjs --changed --jobs=3 --quiet --await /);
  assert.doesNotMatch(LONG_RUN_HINT, /then --last/, "#12857 m1: the hint names the one-call --await, not --bg then --last");
  assert.doesNotMatch(LONG_RUN_HINT, /nohup|&\s*\(/);
});

test("applyFileShard with timings packs longest first onto the least-loaded shard; unmeasured files cost the median", () => {
  const files = ["a", "b", "c", "d", "e", "f"];
  const t = { a: 100, b: 90, c: 60, d: 50, e: 40, f: 10 };
  // LPT: a->s1 (100), b->s2 (90), c->s2 (150), d->s1 (150), e->s1 on the tie (190), f->s2 (160). List order is kept.
  assert.deepEqual(applyFileShard(files, "1/2", t), ["a", "d", "e"]);
  assert.deepEqual(applyFileShard(files, "2/2", t), ["b", "c", "f"]);
  // A file with no recorded time costs the median of the table (60 here): same plan as giving it that time.
  const more = [...files, "z"];
  for (const spec of ["1/2", "2/2"]) {
    assert.deepEqual(applyFileShard(more, spec, t), applyFileShard(more, spec, { ...t, z: 60 }), spec);
  }
  // Three and four shards (ci.yml since 2026-10-24) still partition the list.
  for (const n of [3, 4]) {
    const parts = Array.from({ length: n }, (_, i) => applyFileShard(more, `${i + 1}/${n}`, t));
    assert.deepEqual(parts.flat().sort(), [...more].sort());
    assert.equal(new Set(parts.flat()).size, more.length);
  }
  const parts = ["1/3", "2/3", "3/3"].map((s3) => applyFileShard(more, s3, t));
  assert.deepEqual(parts.flat().sort(), [...more].sort());
  assert.equal(new Set(parts.flat()).size, more.length);
});

test("applyFileShard: equal costs, or no table at all, reproduce the old stride", () => {
  const files = ["a", "b", "c", "d", "e"];
  assert.deepEqual(applyFileShard(files, "1/2", { a: 5, b: 5, c: 5, d: 5, e: 5 }), ["a", "c", "e"]);
  assert.deepEqual(applyFileShard(files, "2/2", { a: 5, b: 5, c: 5, d: 5, e: 5 }), ["b", "d"]);
  assert.deepEqual(applyFileShard(files, "2/2", {}), ["b", "d"]);
  assert.deepEqual(applyFileShard(files, "1/2"), ["a", "c", "e"]);
  assert.throws(() => applyFileShard(files, "0/2", { a: 1 }), /bad --shard/);
});

test("ciShardFiles: the two CI halves partition the list, balanced by the committed table, slowest files apart", () => {
  const all = TOOLING_FAST_FILES;
  const table = loadTimings([TIMINGS_FILE]);
  const known = Object.values(table).filter((v) => typeof v === "number").sort((x, y) => x - y);
  const median = known[known.length >> 1];
  const cost = (f) => (typeof table[f] === "number" ? table[f] : median);
  const sum = (fs0) => fs0.reduce((acc, f) => acc + cost(f), 0);
  const a = ciShardFiles(all, "1/2"), b = ciShardFiles(all, "2/2");
  assert.equal(a.length + b.length, all.length);
  assert.equal(new Set([...a, ...b]).size, all.length, "no file runs twice, none is dropped");
  const ratio = (x, y) => Math.max(sum(x), sum(y)) / Math.min(sum(x), sum(y));
  // The stride this replaced was 1407 s vs 770 s of recorded work on 2026-10-20 (tooling A hit its 12 min cap twice
  // that night) and flips with every file added, because an insertion moves every later file to the other half.
  const strideRatio = ratio(applyFileShard(all, "1/2"), applyFileShard(all, "2/2"));
  assert.ok(ratio(a, b) <= 1.05, `halves ${Math.round(sum(a) / 1000)} s vs ${Math.round(sum(b) / 1000)} s`);
  assert.ok(ratio(a, b) <= strideRatio, "never worse than the stride");
  const [first, second] = [...all].sort((x, y) => cost(y) - cost(x));
  assert.notEqual(a.includes(first), a.includes(second), "the two slowest files are not in the same half");
  // Every shard computes the same plan from the same inputs, and shardsCoveringFiles reads the same split.
  assert.deepEqual(ciShardFiles(all, "1/2"), a);
  assert.deepEqual(shardsCoveringFiles([a[0]], all, 2), ["1/2"]);
  assert.deepEqual(shardsCoveringFiles([b[0]], all, 2), ["2/2"]);
});

test("buildToolingFastPinIndex resolves relative import specifiers against the importing test (#3907)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pin-rel-"));
  fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
  fs.writeFileSync(path.join(root, "tests/unit/verify-live.test.mjs"),
    'import { a } from "../../tools/ci/verify-live.mjs";\nimport h from "./helper.mjs";\n');
  const index = buildToolingFastPinIndex(["tests/unit/verify-live.test.mjs"], root);
  assert.ok(index.get("tools/ci/verify-live.mjs").has("tests/unit/verify-live.test.mjs"));
  assert.ok(!index.has("tools/ci"), "relative pins are exact, not directory-wide");
  assert.ok(!index.has("tests/unit"), "a sibling import must not pin the whole test directory");
});

test("--changed selects a test that imports its subject by relative path (#3907)", () => {
  const r = selectToolingFastChanged(["tools/ci/verify-live.mjs"]);
  assert.deepEqual(r.files.filter((f) => f === "tests/unit/verify-live.test.mjs"), ["tests/unit/verify-live.test.mjs"]);
});

test("closingLine: the verdict is the LAST output line of a CLI run, red or green (efficiency review finding 4)", async () => {
  assert.equal(closingLine(true, 3, 0), "= tooling-fast passed (3 files, 0 failed)");
  assert.equal(closingLine(false, 3, 1), "= tooling-fast failed (3 files, 1 failed)");
  const { spawnSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "tf-closing-"));
  try {
    const bad = path.join(dir, "bad.test.mjs");
    fs.writeFileSync(bad, 'import t from "node:test";import a from "node:assert";t("x",()=>{a.equal(1,2)});\n');
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/tooling-fast.mjs"), path.relative(ROOT, bad), "--jobs=1", "--quiet"],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.equal(r.stdout.trimEnd().split("\n").pop(), "= tooling-fast failed (1 files, 1 failed)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── #8052 R1: --bg detaches the floor into one branch log and prints the waiter; --last reads it back ──────────
// Exact-equality asserts throughout: the strongest check, and no source-pin growth (assertPins ratchet).
test("--bg / --last are accepted flags, listed in --help", () => {
  const p = parseToolingFastArgv(["--changed", "--jobs=3", "--quiet", "--bg"]);
  assert.deepEqual([p.bg, p.changed, p.files], [true, true, null], "--bg is a flag, never a file");
  assert.equal(parseToolingFastArgv(["--last"]).last, true);
  const words = TOOLING_FAST_USAGE.split(/[\s[\]]+/);
  assert.deepEqual(["--bg", "--last"].filter((f) => !words.includes(f)), []);
  assert.throws(() => parseToolingFastArgv(["--lastt"]), /unknown flag/);
});

test("--bg returns at once with a pid and a wait-for line whose regex matches the log's verdict line (fake run)", async () => {
  const { startBg, floorLogPath, FLOOR_VERDICT_RE, closingLine: close } = await import("../../tools/ci/tooling-fast.mjs");
  const dir = tmp();
  const prevCursor = process.env.CURSOR_AGENT, prevCodex = process.env.CODEX_THREAD_ID;
  delete process.env.CURSOR_AGENT;
  delete process.env.CODEX_THREAD_ID;
  let seen = null;
  let r;
  let cursor;
  try {
    r = startBg(["--changed", "--jobs=3", "--quiet", "--bg"], { branch: "claude/x-1", logDir: dir,
      spawnChild: (cmd, args, opts) => {
        seen = { cmd, args, opts };
        // The fake run writes what the real one ends with: the closing line, then the shell trailer.
        fs.writeSync(opts.stdio[1], `[tooling-fast] FAIL  1/2 tests/unit/wait-for.test.mjs duration=1s exit=1\n${close(false, 2, 1)}\n= bg exit 1\n`);
        return { pid: 4242, unref() {} };
      } });
    process.env.CURSOR_AGENT = "1";
    cursor = startBg(["--changed", "--quiet", "--bg"], { branch: "claude/x-cursor", logDir: dir,
      spawnChild: () => ({ pid: 4243, unref() {} }) });
  } finally {
    if (prevCursor === undefined) delete process.env.CURSOR_AGENT;
    else process.env.CURSOR_AGENT = prevCursor;
    if (prevCodex === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = prevCodex;
  }
  assert.equal(r.pid, 4242);
  assert.equal(r.log, path.join(dir, "floor-claude-x-1.log"));
  assert.equal(floorLogPath("claude/x-1", dir), r.log);
  assert.equal(seen.opts.detached, true);
  assert.deepEqual(seen.args.slice(4), ["--changed", "--jobs=3", "--quiet"], "the child is never told --bg again (no recursion)");
  assert.equal(r.waiter, `node tools/ci/wait-for.mjs --background --timeout 45 --log-matches ${path.relative(ROOT, r.log)} '^= '`);
  assert.equal(cursor.waiter, `node tools/ci/wait-for.mjs --log-matches ${path.relative(ROOT, cursor.log)} '^= ' --timeout 9 # exit 124: run once more, then report`);
  const re = new RegExp(FLOOR_VERDICT_RE, "m");
  const text = fs.readFileSync(r.log, "utf8");
  assert.equal(text.match(re)?.index, text.indexOf("= tooling-fast failed"), "the waiter fires on the closing verdict line");
  assert.equal(re.test("[tooling-fast] = run passed (1 passed, 0 failed)"), false, "the prefixed per-run line does not fire it early");
  assert.equal(re.test("= bg exit 1"), true, "a run that died before its verdict still releases the waiter");
});

test("--last re-prints the verdict and FAIL blocks of a fixture log; exit 2 with a hint when no log exists", async () => {
  const { lastReport } = await import("../../tools/ci/tooling-fast.mjs");
  const log = [
    "[tooling-fast] --bg start at=2026-12-01T19:00:00Z argv=--changed --quiet --bg",
    "[tooling-fast] --changed reason=diff changed=3 files=2 because= shards=none",
    "[tooling-fast] START 1/2 tests/unit/wait-for.test.mjs",
    "[tooling-fast] FAIL  1/2 tests/unit/wait-for.test.mjs duration=1.0s exit=1",
    "[tooling-fast]   | not ok 1 - adds",
    "[tooling-fast] PASS  2/2 tests/unit/ci-watch.test.mjs duration=1.0s exit=0",
    "[tooling-fast] failing files: tests/unit/wait-for.test.mjs",
    "[tooling-fast] = run failed (1 passed, 1 failed)",
    "= tooling-fast failed (2 files, 1 failed)",
    "= bg exit 1",
  ];
  const r = lastReport(log.join("\n"), "artifacts/logs/floor-x.log");
  assert.equal(r.code, 1);
  // START and PASS lines drop out: --last is the verdict and its FAIL blocks, not the whole log.
  assert.deepEqual(r.lines, ["[tooling-fast] --last artifacts/logs/floor-x.log", log[0], log[1], log[3], log[4], log[6], log[7], log[8], log[9]]);
  assert.equal(lastReport(log.join("\n").replace("failed (2 files, 1 failed)", "passed (2 files, 0 failed)")).code, 0);
  assert.deepEqual(lastReport(null, "artifacts/logs/floor-x.log"), { code: 2, lines: [
    "[tooling-fast] --last: no floor log at artifacts/logs/floor-x.log; start one with: node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg"] });
  const prevCursor = process.env.CURSOR_AGENT, prevCodex = process.env.CODEX_THREAD_ID;
  delete process.env.CURSOR_AGENT;
  delete process.env.CODEX_THREAD_ID;
  let running;
  let cursorArm, codexArm;
  try {
    running = lastReport("[tooling-fast] --bg start at=x\n[tooling-fast] START 1/2 a", "artifacts/logs/floor-x.log", 77);
    process.env.CODEX_THREAD_ID = "fixture";
    codexArm = lastReport("[tooling-fast] --bg start at=x\n[tooling-fast] START 1/2 a", "artifacts/logs/floor-x.log", 77);
    delete process.env.CODEX_THREAD_ID;
    process.env.CURSOR_AGENT = "1";
    cursorArm = lastReport("[tooling-fast] --bg start at=x\n[tooling-fast] START 1/2 a", "artifacts/logs/floor-x.log", 77);
  } finally {
    if (prevCursor === undefined) delete process.env.CURSOR_AGENT;
    else process.env.CURSOR_AGENT = prevCursor;
    if (prevCodex === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = prevCodex;
  }
  assert.equal(running.code, 3);
  assert.equal(running.lines.at(-1), "[tooling-fast] --last: no verdict yet (still running, pid 77); arm: " +
    "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches artifacts/logs/floor-x.log '^= '");
  assert.deepEqual(codexArm.lines, cursorArm.lines, "both foreground hosts get the short waiter");
  assert.equal(cursorArm.lines.at(-1), "[tooling-fast] --last: no verdict yet (still running, pid 77); arm: " +
    "node tools/ci/wait-for.mjs --log-matches artifacts/logs/floor-x.log '^= ' --timeout 9 # exit 124: run once more, then report");
  assert.equal(lastReport("[tooling-fast] START 1/2 a\n= bg exit 137").code, 1, "a run killed before its verdict is a red");
  assert.equal(lastReport("[tooling-fast] START 1/2 a\n= bg exit 0").code, 1, "a clean exit with no verdict line is not green, and not 'running' forever");
});

test("background progress is scoped to its log, live runner and recent heartbeat", async () => {
  const { startBg, readFloorProgress, lastReport } = await import("../../tools/ci/tooling-fast.mjs");
  const dir = tmp();
  try {
    let id;
    const result = startBg(["--quiet", "--bg"], { branch: "test", logDir: dir, spawnChild: (_cmd, _args, opts) => {
      id = opts.env.APEX_TOOLING_PROGRESS_ID;
      return { pid: 42 };
    } });
    const log = fs.readFileSync(result.log, "utf8");
    const now = Date.now();
    const snapshot = { pid: 43, updatedAt: now, phase: "testing", total: 4, completed: 1, failed: 0, activeCount: 2,
      active: ["a.test.mjs", "b.test.mjs"].map(file => `tests/unit/${file}`) };
    fs.writeFileSync(path.join(dir, `floor-progress-${id}.json`), JSON.stringify(snapshot));
    const read = (text, pid, at = now) => readFloorProgress(text, pid, { logDir: dir, now: at });
    assert.deepEqual(read(log, 43), snapshot);
    assert.equal(read(log, 42), null);
    assert.equal(read(log, 43, now + 11_000), null);
    const newer = startBg(["--bg"], { branch: "test", logDir: dir, spawnChild: () => ({ pid: 42 }) });
    assert.equal(read(fs.readFileSync(newer.log, "utf8"), 43), null);
    const waiting = lastReport(log, result.log, 43, snapshot);
    assert.equal(waiting.code, 3);
    const activeLabel = snapshot.active.map(file => JSON.stringify(file)).join(", ");
    assert.equal(waiting.lines.some((line) => line.includes(`1/4 completed, 0 failed, 2 active (${activeLabel})`)), true);
    const ended = lastReport(`${log}= bg exit 137\n`, result.log, 43, snapshot);
    assert.equal(ended.code, 1);
    assert.equal(ended.lines.some((line) => line.includes("progress:")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("background progress reports the active test while the fixture is still held", async () => {
  const dir = tmp();
  try {
    const fixture = path.join(dir, "held.test.mjs");
    const release = path.join(dir, "release");
    fs.writeFileSync(fixture, `import {test} from 'node:test'; import {existsSync} from 'node:fs';
      import {setTimeout} from 'node:timers/promises';
      test('held', async () => { while (!existsSync(${JSON.stringify(release)})) await setTimeout(20); });`);
    const snapshots = [];
    const result = await runToolingFast([fixture], { logPath: path.join(dir, "fixture.log"), quiet: true, testTimeoutMs: 8000,
      progress: (snapshot) => {
        snapshots.push(snapshot);
        if (snapshot.activeCount) fs.writeFileSync(release, "");
      } });
    assert.equal(result.ok, true);
    assert.equal(snapshots[0].completed, 0);
    assert.equal(snapshots.some(({ active }) => active.some((file) => file.endsWith("/held.test.mjs"))), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("guard results accept only a complete TAP pass or the normal optional twinned E2E skip", (t) => {
  const previous = process.env.APEX_RUNNER_E2E;
  delete process.env.APEX_RUNNER_E2E;
  t.after(() => {
    if (previous === undefined) delete process.env.APEX_RUNNER_E2E;
    else process.env.APEX_RUNNER_E2E = previous;
  });
  const file = "tests/unit/twinned-specs.test.mjs";
  const summary = (skip, todo = 0) => `# tests 2\n# pass ${2 - skip - todo}\n# fail 0\n# skipped ${skip}\n# todo ${todo}\n# cancelled 0\n`;
  const optional = "ok 2 - run-playwright on a fully twinned spec runs only the node twin (E2E, APEX_RUNNER_E2E=1) # SKIP set APEX_RUNNER_E2E=1 (by hand or in a serial lane): spawns the real runner\n";
  assert.equal(eligibleGuardPass(file, summary(0)), true);
  assert.equal(eligibleGuardPass(file, optional + summary(1)), true);
  assert.equal(eligibleGuardPass(file, "ok 2 - lost coverage # SKIP unavailable\n" + summary(1)), false);
  assert.equal(eligibleGuardPass("tests/unit/" + "other.test.mjs", optional + summary(1)), false);
  assert.equal(eligibleGuardPass(file, summary(0, 1)), false);
  process.env.APEX_RUNNER_E2E = "1";
  assert.equal(eligibleGuardPass(file, optional + summary(1)), false);
});

// #7935 m6: the floor's data (lib/node-floor.mjs) and the --changed selection (tooling-fast-select.mjs) left this
// runner; tooling-fast.mjs re-exports both so merge-gate's retest (it imports the MERGE RESULT's tooling-fast.mjs),
// verify-change, run-group and the rest keep one import. And the two import cycles stay broken.
test("module split: tooling-fast re-exports node-floor and tooling-fast-select by identity", async () => {
  const tf = await import("../../tools/ci/tooling-fast.mjs");
  const floor = await import("../../tools/ci/lib/node-floor.mjs");
  const sel = await import("../../tools/ci/tooling-fast-select.mjs");
  const plan = await import("../../tools/ci/node-plan.mjs");
  for (const [name, v] of Object.entries(sel)) assert.equal(tf[name], v, `tooling-fast.mjs re-exports ${name} from tooling-fast-select.mjs`);
  for (const name of ["TOOLING_FAST_FILES", "TIMINGS_FILE", "loadTimings", "CI_SHARDS", "shardsCoveringFiles", "topicalPool",
    "isPlanNeutralData", "applyFileShard", "ciShardFiles"]) assert.equal(tf[name], floor[name], `tooling-fast.mjs re-exports ${name}`);
  assert.equal(plan.ALWAYS_ON_TOPICAL, floor.ALWAYS_ON_TOPICAL, "node-plan re-exports the floor's ALWAYS_ON_TOPICAL");
  for (const name of ["selectToolingFastChanged", "selectSyncMerge", "guardsScope", "estimateToolingFast", "loadTimings"])
    assert.equal(typeof tf[name], "function", `merge-gate's retest calls m.${name} on the merge result's tooling-fast.mjs`);
});

test("no import cycle through tooling-fast, node-plan, needs-sync or pr-board (#7935 m6)", () => {
  const rel = (f) => path.relative(ROOT, f).replace(/\\/g, "/");
  const edges = (file) => [...fs.readFileSync(path.join(ROOT, file), "utf8").matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s+["'](\.{1,2}\/[^"']+)["']/gms)]
    .map((m) => rel(path.resolve(ROOT, path.dirname(file), m[1])));
  const roots = ["tools/ci/tooling-fast.mjs", "tools/ci/tooling-fast-select.mjs", "tools/ci/lib/node-floor.mjs", "tools/ci/node-plan.mjs",
    "tools/ci/needs-sync.mjs", "tools/ci/pr-board.mjs"];
  for (const start of roots) {
    const seen = new Set();
    const stack = [[start, [start]]];
    while (stack.length) {
      const [file, trail] = stack.pop();
      for (const next of edges(file)) {
        assert.notEqual(next, start, `import cycle: ${[...trail, next].join(" -> ")}`);
        if (seen.has(next) || !next.startsWith("tools/") || !fs.existsSync(path.join(ROOT, next))) continue;
        seen.add(next);
        stack.push([next, [...trail, next]]);
      }
    }
  }
  assert.deepEqual(edges("tools/ci/lib/node-floor.mjs"), ["tools/gen/gen-test-groups.mjs"], "node-floor is a leaf over groups.json");
});

// --await (#10554): one background call starts the floor (or attaches), blocks, prints the verdict; exit = verdict.
function awaitStub({ logs, pids = [null], startedAt = 0 }) {
  const calls = { start: [] };
  let i = 0, p = 0, t = startedAt;
  return {
    calls,
    deps: {
      log: "artifacts/logs/floor-x.log",
      read: () => logs[Math.min(i++, logs.length - 1)],
      livePid: () => pids[Math.min(p++, pids.length - 1)],
      mtime: () => 0,
      start: (argv) => { calls.start.push(argv); return { pid: 77 }; },
      alive: () => true,
      sleep: async () => { t += 1000; },
      now: () => t,
      timeoutMs: 10_000,
    },
  };
}

test("--await starts the floor once, blocks until the verdict, and its code matches the verdict", async () => {
  const { awaitFloor, parseToolingFastArgv } = await import("../../tools/ci/tooling-fast.mjs");
  assert.equal(parseToolingFastArgv(["--changed", "--await"]).await, true);
  const head = "[tooling-fast] --bg start at=x progress=00000000-0000-0000-0000-000000000000 argv=--changed\n";
  const red = `${head}[tooling-fast] FAIL tests/unit/agent-config.test.mjs\n[tooling-fast] failing files: tests/unit/agent-config.test.mjs\n= tooling-fast failed (3 files, 1 failed)\n= bg exit 1\n`;
  const s = awaitStub({ logs: [null, head, head, red], startedAt: 1e9 });
  const r = await awaitFloor(["--changed", "--quiet", "--await"], s.deps);
  assert.deepEqual(s.calls.start, [["--changed", "--quiet"]], "started exactly once, --await stripped");
  assert.equal(r.code, 1);
  assert.equal(r.attached, false);
  assert.deepEqual(r.lines.filter((l) => l.startsWith("[tooling-fast] failing files:") || l.startsWith("= tooling-fast")),
    ["[tooling-fast] failing files: tests/unit/agent-config.test.mjs", "= tooling-fast failed (3 files, 1 failed)"], "the verdict names the failing files");
  const green = awaitStub({ logs: [null, `${head}= tooling-fast passed (3 files, 0 failed)\n`] });
  assert.equal((await awaitFloor(["--await"], green.deps)).code, 0);
  const died = awaitStub({ logs: [null, `${head}= bg exit 137\n`] });
  assert.equal((await awaitFloor(["--await"], died.deps)).code, 1, "a run that died before its verdict is red");
  const slow = awaitStub({ logs: [null, head] });
  assert.equal((await awaitFloor(["--await"], slow.deps)).code, 124, "the timeout is not a verdict");
});

test("a second --await while a run is live attaches to it and never starts another", async () => {
  const { awaitFloor } = await import("../../tools/ci/tooling-fast.mjs");
  const head = "[tooling-fast] --bg start at=x progress=00000000-0000-0000-0000-000000000000 argv=--changed\n";
  const live = awaitStub({ logs: [head, head, `${head}= tooling-fast passed (2 files, 0 failed)\n`], pids: [55] });
  const r = await awaitFloor(["--changed", "--await"], live.deps);
  assert.deepEqual(live.calls.start, [], "no second run");
  assert.equal(r.attached, true);
  assert.equal(r.code, 0);
  // Just started: the log is fresh but the runner has not registered its pid yet.
  const fresh = awaitStub({ logs: [head, `${head}= tooling-fast passed (2 files, 0 failed)\n`], startedAt: 5000 });
  fresh.deps.mtime = () => 4000;
  assert.equal((await awaitFloor(["--await"], fresh.deps)).attached, true);
  assert.deepEqual(fresh.calls.start, []);
  // A live foreground run that logs elsewhere: wait it out, start nothing, exit 2.
  const fg = awaitStub({ logs: [`${head}= tooling-fast passed (1 files, 0 failed)\n`], pids: [66, 66, null] });
  const f = await awaitFloor(["--await"], fg.deps);
  assert.deepEqual(fg.calls.start, []);
  assert.equal(f.code, 2);
});

// #16087: a group kill or a container restart takes the runner and its `= bg exit` wrapper: no verdict will ever come.
test("--await fails early when the run's pid is gone with no verdict, with and without a log", async () => {
  const { awaitFloor, AWAIT_GONE_MS } = await import("../../tools/ci/tooling-fast.mjs");
  const head = "[tooling-fast] --bg start at=x progress=00000000-0000-0000-0000-000000000000 argv=--changed\n";
  const early = async (s, limit) => {
    const t0 = s.deps.now();
    s.deps.timeoutMs = 45 * 60_000;
    const r = await awaitFloor(["--await"], s.deps);
    assert.equal(r.code, 1, r.lines.join("\n"));
    assert.match(r.lines.at(-1), /the run is gone \(no live pid\) and left no verdict/);
    assert.ok(!r.lines.some((l) => l.includes("still running")), r.lines.join("\n"));
    assert.ok(s.deps.now() - t0 <= limit, `waited ${s.deps.now() - t0} ms`);
    return r;
  };
  for (const log of [head, null]) {
    const attached = awaitStub({ logs: [log], pids: [55, 55, 55, null] });
    assert.equal((await early(attached, AWAIT_GONE_MS + 5000)).attached, true);
    assert.deepEqual(attached.calls.start, []);
    const started = awaitStub({ logs: [null, log] });
    let polls = 0;
    started.deps.alive = (pid) => { assert.equal(pid, 77); return ++polls < 3; };
    assert.equal((await early(started, AWAIT_GONE_MS + 5000)).attached, false);
  }
  // Attached to a just-started run that never registers a pid: bounded by the start window, not 45 min.
  const never = awaitStub({ logs: [head], startedAt: 5000 });
  never.deps.mtime = () => 4000;
  assert.equal((await early(never, 35_000)).attached, true);
  // The trailer that lands just after the pid goes still wins.
  const late = awaitStub({ logs: [head, head, head, `${head}= tooling-fast passed (2 files, 0 failed)\n`], pids: [55, null] });
  assert.equal((await awaitFloor(["--await"], late.deps)).code, 0);
});

// ── #12857 m1: a repeat --last on the same live run names only the --await one-call form, not the waiter ────────
test("a repeat --last on a live run prints the --await line, not the waiter; the first --last is unchanged", async () => {
  const { lastReport, lastRepeat, AWAIT_COMMAND, LAST_REPEAT_MS } = await import("../../tools/ci/tooling-fast.mjs");
  const prevCursor = process.env.CURSOR_AGENT, prevCodex = process.env.CODEX_THREAD_ID;
  delete process.env.CURSOR_AGENT; delete process.env.CODEX_THREAD_ID;
  try {
    const log = "[tooling-fast] --bg start at=2026-12-17T01:00:00.000Z progress=x argv=--changed\n[tooling-fast] START 1/2 a";
    const rel = "artifacts/logs/floor-x.log";
    let stored = null, t = 1_000_000;
    const seams = () => ({ marker: "m.json", now: t, read: () => stored, write: (_p, v) => { stored = v; } });
    const waiter = "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches artifacts/logs/floor-x.log '^= '";
    // First --last: exactly the old report (the waiter to arm).
    const first = lastRepeat(log, rel, 77, seams());
    assert.equal(first, false);
    const r1 = lastReport(log, rel, 77, null, { repeat: first });
    assert.equal(r1.code, 3);
    assert.equal(r1.lines.at(-1), `[tooling-fast] --last: no verdict yet (still running, pid 77); arm: ${waiter}`);
    assert.deepEqual(r1, lastReport(log, rel, 77), "the first --last is byte-identical to the pre-#12857 report");
    // Second --last on the same live run a minute later: only the --await line.
    t += 60_000;
    const again = lastRepeat(log, rel, 77, seams());
    assert.equal(again, true);
    const r2 = lastReport(log, rel, 77, null, { repeat: again });
    assert.equal(r2.code, 3);
    assert.match(r2.lines.at(-1), new RegExp(`polled again: block on it in ONE call \\(attaches to the live run\\): ${AWAIT_COMMAND.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
    assert.equal(AWAIT_COMMAND, "node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await");
    assert.equal(r2.lines.some((l) => l.includes("wait-for.mjs")), false, "no waiter on a repeat");
    // Not a repeat: past the window, a new run (new --bg start line), no live pid, or a verdict.
    t += LAST_REPEAT_MS;
    assert.equal(lastRepeat(log, rel, 77, seams()), false, "outside the window");
    t += 1000;
    assert.equal(lastRepeat(log.replace("01:00:00", "01:30:00"), rel, 77, seams()), false, "a new run");
    t += 1000;
    assert.equal(lastRepeat(log.replace("01:00:00", "01:30:00"), rel, null, seams()), false, "no live run");
    assert.equal(lastRepeat(`${log.replace("01:00:00", "01:30:00")}\n= tooling-fast passed (2 files, 0 failed)`, rel, 77, seams()), false, "verdict");
  } finally {
    if (prevCursor === undefined) delete process.env.CURSOR_AGENT; else process.env.CURSOR_AGENT = prevCursor;
    if (prevCodex === undefined) delete process.env.CODEX_THREAD_ID; else process.env.CODEX_THREAD_ID = prevCodex;
  }
});

// #12858 row 1: a floor ended by a signal says so, so nobody re-runs it as a red test.
test("a floor killed by SIGTERM prints the environment verdict line, and --last reads it as no green", async () => {
  const { killedLine } = await import("../../tools/ci/tooling-fast.mjs");
  assert.equal(killedLine("SIGTERM"), "= tooling-fast killed by signal 15: environment, not a test");
  assert.equal(killedLine(9), "= tooling-fast killed by signal 9: environment, not a test");
  const dir = tmp();
  try {
    const pidFile = path.join(dir, "pid");
    const hung = path.join(dir, "hung.test.mjs");
    fs.writeFileSync(hung, `import test from "node:test"; import fs from "node:fs";
test("runs until the floor is killed", () => new Promise(() => { fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000); }));
`);
    const driver = path.join(dir, "floor.mjs");
    const mod = new URL("../../tools/ci/tooling-fast.mjs", import.meta.url).href;
    fs.writeFileSync(driver, `import { runToolingFast } from ${JSON.stringify(mod)};
await runToolingFast([${JSON.stringify(hung)}], { jobs: 1, order: "list", logPath: ${JSON.stringify(path.join(dir, "suite.log"))}, isolatedFiles: [], fileTimeoutMs: 60000 });
`);
    const { spawn } = await import("node:child_process");
    const env = cleanEnv();
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [driver], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    const t0 = Date.now();
    while (!fs.existsSync(pidFile) && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(pidFile), "the fixture file started");
    child.kill("SIGTERM");
    const code = await new Promise((r) => child.on("close", (c) => r(c)));
    assert.equal(code, 143);
    assert.match(out, /^= tooling-fast killed by signal 15: environment, not a test$/m);
    assert.match(fs.readFileSync(path.join(dir, "suite.log"), "utf8"), /killed by signal 15: environment, not a test/);
    const r = lastReport(`${out}= bg exit 143\n`);
    assert.equal(r.code, 1, "a killed floor is never green");
    assert.ok(r.lines.some((l) => /killed by signal 15/.test(l)), "--last keeps the verdict line");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a test process killed by a signal the floor did not send fails with the environment line", async () => {
  const dir = tmp();
  try {
    const f = path.join(dir, "oom.test.mjs");
    // The OOM killer's shape: SIGKILL to the file's whole process group, from outside the floor.
    fs.writeFileSync(f, `import test from "node:test"; import fs from "node:fs";
test("killed from outside", () => {
  const pgid = Number(fs.readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[2]);
  process.kill(-pgid, "SIGKILL");
  return new Promise(() => {});
});
`);
    const logPath = path.join(dir, "suite.log");
    const r = await runToolingFast([f], { jobs: 1, order: "list", logPath, isolatedFiles: [], fileTimeoutMs: 30000 });
    assert.equal(r.ok, false);
    assert.equal(r.killedBy, "SIGKILL");
    assert.match(fs.readFileSync(logPath, "utf8"), /died by SIGKILL, a signal this floor did not send: environment, not a test/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #12858 row 2: a host-wide floor semaphore under the git common dir.
test("floor slots: max(1, cores/2), an override, a queue that runs once the slot frees, and a dead PID's lock reclaimed", async () => {
  const { floorSlotCount, tryFloorSlot, acquireFloorSlot, releaseFloorSlot } = await import("../../tools/ci/tooling-fast.mjs");
  assert.equal(floorSlotCount(1, {}), 1);
  assert.equal(floorSlotCount(4, {}), 2);
  assert.equal(floorSlotCount(7, {}), 3);
  assert.equal(floorSlotCount(4, { APEX_FLOOR_SLOTS: "1" }), 1);
  assert.equal(floorSlotCount(4, { APEX_FLOOR_SLOTS: "0" }), 2, "a non-positive override is ignored");
  const dir = tmp();
  const { spawn } = await import("node:child_process");
  const holder = () => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const a = holder();
  const b = holder();
  try {
    // Floor A holds the only slot; floor B queues, says so once, and runs when A releases.
    const first = tryFloorSlot({ dir, slots: 1, pid: a.pid });
    assert.equal(first.slot, 0);
    assert.equal(fs.readFileSync(first.file, "utf8"), String(a.pid));
    const said = [];
    let polls = 0;
    const second = await acquireFloorSlot({ dir, slots: 1, pid: b.pid, pollMs: 1, out: (l) => said.push(l),
      sleep: async () => { if (++polls === 3) releaseFloorSlot(first.file, a.pid); } });
    assert.equal(second.slot, 0);
    assert.equal(polls, 3, "B waited while A held the slot");
    assert.deepEqual(said, ["[tooling-fast] waiting for a floor slot (1/1 busy)"], "one line per busy-count change");
    releaseFloorSlot(second.file, a.pid);
    assert.equal(fs.readFileSync(second.file, "utf8"), String(b.pid), "release leaves another pid's lock alone");
    // B dies holding the slot: the next floor reclaims it without waiting.
    b.kill("SIGKILL");
    await new Promise((r) => b.on("exit", r));
    await new Promise((r) => setTimeout(r, 50));
    const third = await acquireFloorSlot({ dir, slots: 1, pid: process.pid, sleep: async () => assert.fail("a dead PID's slot is free") });
    assert.equal(third.slot, 0);
    assert.equal(fs.readFileSync(third.file, "utf8"), String(process.pid));
    assert.deepEqual(fs.readdirSync(dir), ["slot-0.lock"], "no temp or reclaim files left behind");
    // Two slots: a second floor takes the free one at once.
    const other = tryFloorSlot({ dir, slots: 2, pid: a.pid });
    assert.equal(other.slot, 1);
    assert.deepEqual(tryFloorSlot({ dir, slots: 2, pid: 999999999, alive: () => true }), { busy: 2 });
  } finally {
    a.kill("SIGKILL");
    b.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── pin-ignore lanes (#14051, rulings c7893300686 / c7893339758) ─────────────────────────────────────────────────
// A tooling test that quotes game paths only as fixture strings carries `// pin-ignore: js/ css/ index.html`, so a
// js/-only diff stops selecting it. Pinned here: the marker parses, it never sits on a game guard, a js/-only diff
// loses no guard it selected before, and the saved floor time is >= 0.4 (js/game.js) and >= 0.5 (js/ui/hud.js).
const { GAME_REL } = await import("../helpers/game-source.mjs");
const PIN_IGNORE_GUARDS = ["load-order", "game-ctx-surface", "game-ctx-closed", "global-registry", "page-closure",
  "vm-filename-lint", "dom-id-literals", "shell-ids", "class-usage", "vstd-invariant", "transition-direct-calls",
  "trail-brake-turnin", "ai-drive", "track-graph", "race-control", "lod-select", "circuit-def-fields",
  "gfx-backend-canary", "flyby-shots", "cockpit-wheels", "session-entry-vm", "track-designer-dom"]
  .map((n) => `tests/unit/${n}.test.mjs`);
// A test that boots the game through the VM harness is a game guard whatever else it names.
const BOOTS_GAME_VM = /(?:require|import)\b[^\n]*(?:tools\/lib\/(?:game-vm|track-build-vm)\.cjs)/;

test("pinIgnorePrefixes: one comment line, path-shaped prefixes only", async () => {
  const { pinIgnorePrefixes } = await import("../../tools/ci/tooling-fast-select.mjs");
  assert.deepEqual(pinIgnorePrefixes("// pin-ignore: js/ css/ index.html (#1: why)\nimport x"), ["js/", "css/", "index.html"]);
  assert.deepEqual(pinIgnorePrefixes(` * pin-ignore: js/ui/ ${GAME_REL}`), ["js/ui/", GAME_REL]);
  assert.deepEqual(pinIgnorePrefixes('const s = "pin-ignore: js/";'), [], "a string is no marker");
  assert.deepEqual(pinIgnorePrefixes("// no marker"), []);
});

test("pin-ignore lanes: js/-only diffs drop fleet tests, never a game guard (#14051)", async () => {
  const { selectToolingFastChanged, pinIgnorePrefixes } = await import("../../tools/ci/tooling-fast-select.mjs");
  const { topicalPool } = await import("../../tools/ci/lib/node-floor.mjs");
  const files = [...new Set([...TOOLING_FAST_FILES, ...topicalPool()])].filter((f) => !f.startsWith("//"));
  const src = new Map(files.map((f) => [f, fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), "utf8") : ""]));
  const marked = files.filter((f) => pinIgnorePrefixes(src.get(f)).length);
  assert.ok(marked.length >= 30, `the fleet tests carry the marker (${marked.length})`);
  const guards = new Set([...PIN_IGNORE_GUARDS, ...files.filter((f) => BOOTS_GAME_VM.test(src.get(f)))]);
  assert.deepEqual(marked.filter((f) => guards.has(f)), [], "a game guard carries a pin-ignore marker");
  const before = buildToolingFastPinIndex(files, ROOT, { pinIgnore: () => [] });
  const after = buildToolingFastPinIndex(files, ROOT);
  const ms = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/tooling-fast-timings.json"), "utf8")).ms;
  const sum = (sel) => sel.files.reduce((t, f) => t + (ms[f] || 0), 0);
  for (const [diff, floor] of [[GAME_REL, 0.4], ["js/ui/hud.js", 0.5]]) {
    // The marker's saving on the PINNED tests: the js/ scanners (#14353) run on both sides whatever a pin says.
    const jsScan = { read: () => "" };
    const a = selectToolingFastChanged([diff], { pinIndex: before, jsScan }), b = selectToolingFastChanged([diff], { pinIndex: after, jsScan });
    assert.equal(b.reason, "matched", `${diff}: still a narrow selection`);
    const lost = a.files.filter((f) => !b.files.includes(f));
    assert.deepEqual(lost.filter((f) => guards.has(f) || !marked.includes(f)), [], `${diff}: only marked fleet tests drop`);
    const saved = 1 - sum(b) / sum(a);
    assert.ok(saved >= floor, `${diff}: saved ${saved.toFixed(3)} of the --changed floor ms, want >= ${floor}`);
  }
});

test("#14833: the floor's guards cache write goes through seedGuards, and its lines reach the console and --last", async () => {
  const dir = tmp();
  try {
    const file = path.join(dir, "g.test.mjs");
    fs.writeFileSync(file, `import test from "node:test";\ntest("ok", () => {});\n`);
    const rel = path.relative(ROOT, file), logPath = path.join(dir, "floor.log");
    const trees = [];
    const r = await runToolingFast([rel], { logPath, quiet: true, verification: true, localTimingsPath: null,
      guardsSeed: true, guardsSeedRoster: [rel],
      seedGuards: async (tree) => { trees.push(tree); return { wrote: false, lines: ["guards-seed: OVER   x.js lines: 3 > ceiling 2 (+1)"] }; } });
    assert.equal(r.ok, true);
    assert.deepEqual(trees, [verificationIdentity(ROOT).tree], "one write, for the tree the run proved");
    const last = lastReport(fs.readFileSync(logPath, "utf8")).lines;
    assert.deepEqual(last.filter((l) => l.startsWith("[tooling-fast] guards-seed: ")), ["[tooling-fast] guards-seed: OVER   x.js lines: 3 > ceiling 2 (+1)"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("loadCachedPinIndex reuses a stamp-matched cache and rebuilds after a source edit", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "apex-pin-cache-"));
  try {
    const unit = "tests/" + "unit/";
    const jsDir = "js/";
    fs.mkdirSync(path.join(root, unit), { recursive: true });
    fs.mkdirSync(path.join(root, jsDir), { recursive: true });
    const testFile = unit + "pin-cache.test.mjs";
    const firstPin = jsDir + "cached-pin.js";
    const secondPin = jsDir + "other-pin.js";
    fs.writeFileSync(path.join(root, testFile), `const p = "${firstPin}";\n`);
    fs.writeFileSync(path.join(root, firstPin), "const CachedPin = 1;\n");
    const cachePath = path.join(root, "pin-index.json");
    const files = [testFile];
    const built = buildToolingFastPinIndex(files, root);
    const first = loadCachedPinIndex(files, { root, cachePath });
    assert.deepEqual([...first.get(firstPin) || []], [...built.get(firstPin) || []]);
    const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    assert.equal(cached.stamp, pinIndexStamp(files, root));
    const second = loadCachedPinIndex(files, { root, cachePath });
    assert.deepEqual([...second.get(firstPin) || []], [testFile]);
    fs.writeFileSync(path.join(root, testFile), `const p = "${secondPin}";\n`);
    fs.writeFileSync(path.join(root, secondPin), "const OtherPin = 1;\n");
    const rebuilt = loadCachedPinIndex(files, { root, cachePath });
    assert.equal(rebuilt.has(firstPin), false);
    assert.deepEqual([...rebuilt.get(secondPin) || []], [testFile]);
    assert.notEqual(JSON.parse(fs.readFileSync(cachePath, "utf8")).stamp, cached.stamp);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("--await polls faster than the old 2 s floor so a short run is not padded by a full poll interval", () => {
  assert.equal(AWAIT_POLL_MS, 250);
  assert.ok(AWAIT_POLL_MS < 2000);
});
