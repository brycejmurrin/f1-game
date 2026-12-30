// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// select-specs — the blocking CI selector's two halves, and its honesty.
//
// The selection logic (groups -> specs -> budget cut) is pure enough to test
// on fixtures; the real-tree case pins that the composition still produces a
// non-empty, in-budget selection for a diff that touches js/game/ — the shape
// the job will see every day. The skip list is load-bearing: a selector that
// silently drops the expensive spec reads as "covered", which is the same
// lie the coverage reporter exists to catch from the other side.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import { cssSpecs, CSS_LAYOUT_SPECS, CSS_SMOKE_ONLY, specsOf, fit, maxDeclaredTimeout, specsImporting, prioritise, TRACKED,
  DOCS_ONLY, isDocsOnly, shards, shardCapMin, TARGET_SHARD_SEC, MAX_FAILURES, MAX_OVERSIZE_SHARDS,
  MAX_OVER_BUDGET_SHARDS, MAX_OVERFLOW_SHARDS, MAX_SPILL_SHARDS, MAX_SELECTED_JOB_MIN, MAX_TESTS_PER_JOB,
  FAT_UI_SELECTED_JOB_MIN, RETRY_SELECTED_JOB_MIN, retryFits, FAT_UI_SEC_PER_TEST, FAT_UI_MIN_PIECES, HUD_LAYOUT_MIN_PIECES,
  SOLO_OWN_TIMEOUT_SEC, SELECTED_SETUP_MIN, SELECTED_WRAP_MIN, piecesToFitCap,
  partitionMegaSweepArgs, megasForThisShard, megaShardPlan, megaSoloFlags, playwrightShard, isMegaSweepSpec,
  expectedSec, measuredCheap, circuitsTouched, contentDiffs, dataCircuits, racingCircuitIds, foundationSpec, CIRCUIT_FILTERED_TESTS, CIRCUIT_DEF,
  DEFAULT_BUDGET_MIN,
  SELECTED_GATE, FIXED_GATE_SPECS, MANUAL_OPT_IN_SPECS, dropBootFallback, BOOT_FALLBACK_REASONS,
  scopeCarryForward, SOURCE_AFFECTED, specsAffectedBySource, specsRacing, circuitsOf, select,
  lptRebalance, movableLegRatio, PER_TEST_OVERHEAD_SEC } from "../../tools/ci/select-specs.mjs";
import { ROOT } from "../helpers/root.mjs";
import { specsAffectedByImpact } from "../../tools/lib/impact-map.mjs";
import { ADAPTED, ADAPTED_RUNNER, TWINNED } from "../../tools/ci/twinned-specs.mjs";
import { pick, COMMENT_ONLY_REASON, commentOnlyDiff } from "../../tools/ci/pick-tests.mjs";
import { failedSpecsFrom, unattributedFailuresFrom } from "../../tools/ci/junit-failed.mjs";
import { recall, replay } from "../../tools/ci/select-recall.mjs";
import { MEASURED, capacity, declaredTests, declaredTestsIn, honoursCircuitScope } from "../../tools/ci/select-budget.mjs";
import { loadDb, TIMINGS_FILE } from "../../tools/ci/spec-timings.mjs";
import { FAT_UI_SPEC, BALANCED_SHARD_SPEC, specTitles, unlistable, fatShardPlan, titleCosts, lptPieces, countSplitPieces, fatShardArgs, listFile, PW_ROOT_DIR } from "../../tools/ci/fat-shard.mjs";
import fs from "node:fs";
import { spawnSync, execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";


// A budget (minutes) whose allowance is exactly `sec` seconds of work at the
// gate's settings: fit()'s allowance is budget - one failure + one fallback test.
const budgetFor = (sec) => (sec + SELECTED_GATE.perTestTimeoutSec - MEASURED.secPerTest) / 60;
// The PR #1204/#1289 regression fixtures were sized to a 4-job spill leg;
// pin them there so raising MAX_SPILL_SHARDS (7, PR #3812) keeps them saturated.
const FIXTURE_SPILL = 4;
const EMPTY = { specs: {} };
// N oversize probe specs, each a whole shard's worth of seconds, so shards() gives exactly N legs.
const probePlan = (n) => ({ oversize: Array.from({ length: n }, (_, i) =>
  ({ file: `tests/specs/lane-probe-${i}.spec.js`, tests: 2, sec: TARGET_SHARD_SEC })) });
const at = (files, secPerTest) => ({ specs: Object.fromEntries(files.map((f) => [f,
  { s: [1, 2, 3].map((i) => [`2026-09-2${i}T00:00:00Z`, "llvmpipe", secPerTest * declaredTests(f), declaredTests(f)]) }])) });


const SCRIPTS = {
  "test:one": "node tools/ci/run-playwright.mjs tests/specs/smoke.spec.js",
  "test:two": "node tools/ci/run-playwright.mjs tests/specs/smoke.spec.js tests/specs/logging.spec.js",
  "test:glob": "node tools/ci/run-playwright.mjs tests/specs/physics-*.spec.js",
  "test:node": "node --test tests/unit/select-specs.test.mjs",
};

test("specsOf dedupes across groups and expands globs against the tree", () => {
  const got = specsOf(["test:one", "test:two"], SCRIPTS);
  assert.deepEqual(got, ["tests/specs/logging.spec.js", "tests/specs/smoke.spec.js"]);
  const glob = specsOf(["test:glob"], SCRIPTS);
  assert.ok(glob.length >= 2, `physics-* expanded to ${glob.length}`);
  assert.ok(glob.every((f) => /^tests\/specs\/physics-.*\.spec\.js$/.test(f)));
});

test("specsOf ignores scripts that are not browser runs", () => {
  assert.deepEqual(specsOf(["test:node"], SCRIPTS), []);
});

test("fit cuts at the budget and names every skipped spec", () => {
  // Real specs so declaredTests resolves; the budget is set artificially small
  // so the cut provably happens.
  // boot-guard, not logging: logging is ADAPTED (tools/ci/twinned-specs.mjs),
  // so fit() reports it as coveredByVmTwin before any budgeting happens.
  const specs = ["tests/specs/smoke.spec.js", "tests/specs/boot-guard.spec.js"];
  const r = fit(specs, 5);
  assert.equal(r.selected.length + r.skipped.length + r.unreachable.length
    + r.oversize.length + r.coveredByFixedGates.length + r.coveredByManualOptIn.length, 2,
    "every spec lands in selected, skipped, unreachable, oversize, or an independent fixed/manual gate");
  assert.ok(r.testsSelected <= r.testsFit, `${r.testsSelected} selected into ${r.testsFit}`);
  for (const s of r.skipped) assert.ok(s.tests > 0, "a skipped spec carries its cost");
});

test("a spec bigger than the whole pack runs as OVERSIZE shards, not unreachable", () => {
  // Was "unreachable": every js/net change listed multiplayer-session as a
  // permanent REPORT and nobody ran it. Too-big-for-the-budget means it runs
  // outside the budgeted set, packed by expected time (shards()).
  // Unmeasured (EMPTY) so the fallback rate decides, and a budget that holds
  // boot-guard but not the big spec.
  const big = "tests/specs/multiplayer-session.spec.js", small = "tests/specs/boot-guard.spec.js";
  const fb = MEASURED.secPerTest;
  const budget = budgetFor(declaredTests(small) * fb + 1);
  assert.ok(declaredTests(big) > declaredTests(small) + 1, "fixture: big must not fit where small does");
  const r = fit([big, small], budget, { db: EMPTY });
  assert.ok(r.oversize.some((s) => s.file === big), `${big} must run as oversize: ${JSON.stringify(r.skipped)}`);
  assert.ok(!r.unreachable.some((s) => s.file === big), "oversize is not double-counted as unreachable");
  assert.ok(!r.skipped.some((s) => s.file === big), "oversize is not double-counted as skipped");
  assert.deepEqual(r.selected.map((s) => s.file), [small],
    "a spec that does fit is still selected alongside the oversize plan");
  // A spec that fits the budget ON ITS OWN but not beside another is never
  // oversize. It rides as OVERFLOW (2026-09-29): it used to be skipped, and a
  // routed spec that always loses the packing was run by nothing but the
  // 11-night rota. With no overflow allowance it is skipped by name, as before.
  const a = "tests/specs/multiplayer-seats.spec.js", b = "tests/specs/multiplayer-npeer.spec.js";
  const bud = budgetFor(Math.max(declaredTests(a), declaredTests(b)) * fb);
  const both = fit([a, b], bud, { db: EMPTY });
  assert.deepEqual(both.oversize.map((s) => s.file), [], "a spec smaller than the budget is not oversize");
  assert.deepEqual(both.unreachable.map((s) => s.file), [], "…and never unreachable");
  assert.equal(both.selected.length + both.overflow.length, 2, "each lands in exactly one bucket");
  assert.equal(both.overflow.length, 1, "the one that lost the packing runs as overflow");
  assert.deepEqual(both.skipped, []);
  const planned = shards(both, EMPTY).flatMap((r) => r.specs.split(" "));
  assert.ok(planned.includes(both.overflow[0].file), "shards() packs the overflow spec into a job");
  const none = fit([a, b], bud, { db: EMPTY, overflowShards: 0, spillShards: 0, overBudgetShards: 0 });
  assert.equal(none.skipped.length, 1, "no remaining pool allowance: skipped by name");
  assert.deepEqual(none.overflow, []);
  const spilled = fit([a, b], bud, { db: EMPTY, overflowShards: 0 });
  assert.equal(spilled.spill.length, 1, "no overflow allowance: the spill leg carries it");
  assert.deepEqual(spilled.skipped, []);
});

test("a FULL overflow spills into bounded spill jobs instead of skipping (PR #1204, dev-tools)", () => {
  // CI on 5f2e64b82: the selected-failed hoist + the bot/spec-timings overlay
  // filled all MAX_OVERFLOW_SHARDS jobs, so dev-tools.spec.js (56 tests) was
  // skipped, ran nowhere, and red the verdict (remote-group 37665046433:
  // 74/74 pass). Reproduce: ~300 s routed fillers (fewer tests, so they sort
  // first) fill the overflow to within less than that spec's 129 s, then
  // it is the leftover. dev-tools is a VM twin, so this packing fixture opts
  // back in with includeTwinned — the twin skip is not what the spill leg tests.
  const dev = "tests/specs/dev-tools.spec.js";
  const all = fs.readdirSync(path.join(ROOT, "tests/specs")).filter((f) => f.endsWith(".spec.js"))
    .map((f) => "tests/specs/" + f);
  const plain = fit(all, 1000, { db: EMPTY, overflowShards: 0, spillShards: 0 }).selected
    .filter((s) => s.file !== dev && !s.ownTimeoutSec && s.tests < declaredTests(dev)
      && !/career|hud-layout|menu-baseline/.test(s.file))
    .map((s) => s.file);
  const row = (sec, n) => ({ s: [1, 2, 3].map((i) => [`2026-09-2${i}T00:00:00Z`, "llvmpipe", sec, n]) });
  const plan = (nFill, opts = {}) => {
    const fill = plain.slice(0, nFill);
    assert.equal(fill.length, nFill, `fixture: ${nFill} plain specs available`);
    const db = { specs: { ...Object.fromEntries(fill.map((f) => [f, row(300, declaredTests(f))])),
      [dev]: row(129, declaredTests(dev)) } };
    const rank = () => 3;
    return { db, r: fit([...fill, dev], DEFAULT_BUDGET_MIN, { db, rank, overflowShards: MAX_OVERFLOW_SHARDS, spillShards: FIXTURE_SPILL, includeTwinned: true, ...opts }) };
  };
  const secOf = (xs) => xs.reduce((n, x) => n + x.sec, 0);
  const devSec = 129;
  const { db, r } = plan(14);
  assert.ok(MAX_OVERFLOW_SHARDS * TARGET_SHARD_SEC - secOf(r.overflow) < devSec,
    `fixture: overflow is full (${secOf(r.overflow)} s of ${MAX_OVERFLOW_SHARDS * TARGET_SHARD_SEC})`);
  assert.ok(!r.overflow.some((s) => s.file === dev), "dev-tools did not fit the overflow");
  assert.deepEqual(r.spill.map((s) => s.file), [dev], "dev-tools rides the spill leg");
  assert.deepEqual(r.skipped, [], "nothing is skipped");
  const jobs = shards(r, db);
  const sp = jobs.filter((j) => j.name.startsWith("spill-"));
  assert.equal(sp.length, 1, `one spill job in the matrix: ${jobs.map((j) => j.name)}`);
  assert.ok(sp[0].specs.split(" ").includes(dev), "the spill job runs dev-tools");
  // Disable the later spare-pool fallback as well to isolate the spill fix.
  const off = plan(14, { spillShards: 0, overBudgetShards: 0 }).r;
  assert.deepEqual(off.skipped.map((s) => s.file), [dev], "without a spill leg dev-tools is skipped (the bug)");
  // Past the spill: bounded, and what is left is still NAMED in skipped (the
  // CLI/step report it as an error; the verdict reds on dropped > 0).
  const over = plan(20, { overBudgetShards: 0 }).r;
  assert.ok(secOf(over.spill) <= FIXTURE_SPILL * TARGET_SHARD_SEC, `spill ${secOf(over.spill)} s is bounded`);
  assert.ok(over.skipped.length > 0, "what the spill cannot carry is named, not silently dropped");
  const placed = [...over.selected, ...over.overflow, ...over.spill, ...over.oversize, ...over.skipped].map((s) => s.file);
  assert.equal(placed.length, 21, "every spec lands in exactly one bucket");
  assert.equal(new Set(placed).size, 21);
  assert.equal(MAX_SPILL_SHARDS, 8, "the measured spill allowance stays bounded (7 -> 8, #5368)");
});

test("full oversize slots carry expensive suites before a smaller hoisted failure (PR #1289)", () => {
  const terrain = "tests/specs/terrain-over-road.spec.js", hoisted = "tests/specs/career-hub.spec.js";
  const rows = [["tests/specs/hud-layout.spec.js", 1318], [terrain, 638],
    ["tests/specs/career-season.spec.js", 403], ["tests/specs/career.spec.js", 352], [hoisted, 260]];
  const db = { specs: Object.fromEntries(rows.map(([file, sec]) => [file,
    { s: [1, 2, 3].map((i) => [`2026-10-0${i}T00:00:00Z`, "llvmpipe", sec, declaredTests(file)]) }])) };
  // Four slots plus one 360-second slow pool can carry all five suites. Giving
  // the small failure a slot strands terrain's 638 seconds, which cannot fit that pool.
  const r = fit(rows.map(([file]) => file), budgetFor(1), { db,
    rank: (file) => file === hoisted ? 1 : file === terrain ? 3 : 2,
    overflowShards: 0, spillShards: 0, overBudgetShards: 1 });
  assert.equal(r.oversize.length, MAX_OVERSIZE_SHARDS);
  assert.ok(r.oversize.some((s) => s.file === terrain), "the largest routed suite keeps a scarce slot");
  assert.ok(!r.oversize.some((s) => s.file === hoisted), "a smaller failure cannot evict a larger workload");
  assert.deepEqual(r.overBudgetRun.map((s) => s.file), [hoisted]);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.overBudgetSpecs, []);
  const jobs = shards(r, db);
  for (const [file] of rows) assert.ok(jobs.some((j) => j.specs.split(" ").includes(file)), `${file} is scheduled`);
});

test("terrain and ordinary parts leftovers use only spare over-budget capacity (PR #1289)", () => {
  // CI 38018686533 carried quali instead of Abu Dhabi. Career Hub took the
  // fourth oversize slot, leaving terrain (638 s) outside the ordinary pools
  // despite 1512 spare seconds in the already-reserved over-budget pool. Keep
  // four genuinely larger occupants here to test fallback under cost-first
  // allocation too, independently of that subsequent allocation repair.
  const terrain = "tests/specs/terrain-over-road.spec.js";
  const slow = "tests/specs/track-switch-memory.spec.js";
  const oversized = [
    ["tests/specs/career-season.spec.js", 700],
    ["tests/specs/career.spec.js", 700],
    ["tests/specs/career-hub.spec.js", 700],
    ["tests/specs/hud-layout.spec.js", 1318],
  ];
  const leftovers = [
    ["tests/specs/ui-button-touch.spec.js", 254],
    ["tests/specs/tracks-walls-b.spec.js", 78],
    ["tests/specs/gamepad.spec.js", 262],
    ["tests/specs/props-over-road.spec.js", 374],
    ["tests/specs/dev-tools.spec.js", 123], [terrain, 638], [slow, 87],
  ];
  const reserved = new Set([...oversized, ...leftovers].map(([file]) => file));
  const all = fs.readdirSync(path.join(ROOT, "tests/specs"))
    .filter((f) => f.endsWith(".spec.js")).map((f) => "tests/specs/" + f);
  const fillers = fit(all, 1000, { db: EMPTY, overflowShards: 0, spillShards: 0 }).selected
    .filter((s) => !reserved.has(s.file) && !s.ownTimeoutSec && s.tests < 24)
    .slice(0, 14).map((s) => s.file);
  assert.equal(fillers.length, 14);
  const [budgeted, ...overflowFillers] = fillers;
  const rows = [[budgeted, 426], ...overflowFillers.map((f) => [f, 300]), ...oversized, ...leftovers];
  const dbFor = (rows) => ({ specs: Object.fromEntries(rows.map(([file, sec]) => [file,
    { s: [1, 2, 3].map((i) => [`2026-10-0${i}T00:00:00Z`, "llvmpipe", sec, declaredTests(file)]) }])) });
  const db = dbFor(rows);
  const affected = new Set(oversized.map(([file]) => file));
  const rank = (file) => file === budgeted ? 0 : affected.has(file) ? 2 : 3;
  const plan = (overBudgetShards) => fit(rows.map(([file]) => file), DEFAULT_BUDGET_MIN,
    { db, rank, overBudgetShards, spillShards: FIXTURE_SPILL, includeTwinned: true });
  assert.equal(maxDeclaredTimeout(terrain), SELECTED_GATE.perTestTimeoutSec * 1000);
  assert.equal(measuredCheap(terrain, db), true, "terrain remains eligible for the ordinary measured cut first");
  const full = plan(MAX_OVER_BUDGET_SHARDS);
  assert.equal(full.oversize.length, MAX_OVERSIZE_SHARDS);
  // WHICH specs spill, not their order: the spill packs ties by per-test rate, and that rate moves with
  // a real spec's case count (adding cases to ui-button-touch reordered it past tracks-walls-b).
  assert.deepEqual(full.spill.map((s) => s.file).sort(), leftovers.slice(0, 5).map(([file]) => file).sort());
  // Per-test rate rounding changes with the real specs' case counts. Assert
  // the saturated capacity boundary, not a historical rounded total.
  const spillSec = full.spill.reduce((n, s) => n + s.sec, 0);
  const spillRoom = FIXTURE_SPILL * TARGET_SHARD_SEC - spillSec;
  assert.ok(spillRoom >= 0 && spillRoom < full.overBudgetRun.find((s) => s.file === terrain).sec,
    "spill stays bounded and cannot carry terrain");
  assert.deepEqual(full.overBudgetRun.map((s) => s.file), [slow, terrain]);
  assert.deepEqual(full.skipped, []);
  assert.deepEqual(full.overBudgetSpecs, []);
  const placed = [...full.selected, ...full.oversize, ...full.overflow, ...full.spill, ...full.overBudgetRun];
  assert.equal(placed.length, rows.length);
  assert.equal(new Set(placed.map((s) => s.file)).size, rows.length, "admission is not duplicated");
  assert.ok(full.overBudgetRun.reduce((n, s) => n + s.sec, 0) <= MAX_OVER_BUDGET_SHARDS * TARGET_SHARD_SEC);
  const jobs = shards(full, db);
  const terrainJobs = jobs.filter((j) => j.specs.split(" ").includes(terrain));
  // Split by its MEASURED 638 s, not 8 tests a leg (R3-CI-HEALTH-3): it was
  // seven --shard pieces of ~91 s each, every one paying setup and a slot.
  const nTerrain = Math.ceil(638 / TARGET_SHARD_SEC);
  assert.deepEqual(terrainJobs.map((j) => j.shard), Array.from({ length: nTerrain }, (_, i) => `${i + 1}/${nTerrain}`));
  assert.ok(terrainJobs.every((j) => j.specs === terrain && j.perTest === SELECTED_GATE.perTestTimeoutSec),
    "existing slow-pool sharding and per-test limits apply");
  assert.ok(jobs.every((j) => j.timeout <= (/(career|career-season|career-hub|hud-layout)\.spec\.js/.test(j.specs) ? FAT_UI_SELECTED_JOB_MIN : j.retries > 0 ? RETRY_SELECTED_JOB_MIN : MAX_SELECTED_JOB_MIN)));
  const exhausted = plan(2); // 720 - 87 < 638: the earlier slow candidate wins.
  assert.deepEqual(exhausted.overBudgetRun.map((s) => s.file), [slow]);
  assert.deepEqual(exhausted.skipped.map((s) => s.file), [terrain], "unused but insufficient capacity still drops by name");
  const disabled = plan(0);
  assert.deepEqual(disabled.overBudgetRun, []);
  assert.deepEqual(disabled.overBudgetSpecs.map((s) => s.file), [slow]);
  assert.deepEqual(disabled.skipped.map((s) => s.file), [terrain]);

  // The single-failure-cache audit also found props-first displacing parts,
  // which has no long declaration. Saturate the ordinary pools with that
  // ordering too: unused reserved room must carry it without raising limits.
  const props = "tests/specs/props-over-road.spec.js", parts = "tests/specs/parts-physics.spec.js";
  const ordinaryRows = [...rows.filter(([file]) => file !== terrain)
    .map(([file, sec]) => [file, overflowFillers.includes(file) ? 298
      : file === "tests/specs/dev-tools.spec.js" ? 495 : sec]), [parts, 70]];
  const ordinaryDb = dbFor(ordinaryRows);
  const ordinaryPlan = (overBudgetShards) => fit(ordinaryRows.map(([file]) => file), DEFAULT_BUDGET_MIN,
    { db: ordinaryDb, rank: (file) => file === props ? 1 : rank(file), overBudgetShards, spillShards: FIXTURE_SPILL, includeTwinned: true });
  assert.equal(maxDeclaredTimeout(parts), 0, "this regression covers ordinary, not declared-slow, work");
  const ordinary = ordinaryPlan(MAX_OVER_BUDGET_SHARDS);
  assert.deepEqual(ordinary.skipped, []);
  assert.deepEqual(ordinary.overBudgetRun.map((s) => s.file), [slow, parts]);
  const ordinarySpillSec = ordinary.spill.reduce((n, s) => n + s.sec, 0);
  assert.ok(ordinarySpillSec <= FIXTURE_SPILL * TARGET_SHARD_SEC
    && FIXTURE_SPILL * TARGET_SHARD_SEC - ordinarySpillSec < 70, "parts cannot fit the bounded ordinary spill");
  const partJobs = shards(ordinary, ordinaryDb).filter((j) => j.specs.split(" ").includes(parts));
  assert.equal(partJobs.length, 1, "all 70 parts tests stay in one job");
  assert.ok(partJobs.every((j) => j.specs === parts && j.perTest === SELECTED_GATE.perTestTimeoutSec
    && j.timeout <= MAX_SELECTED_JOB_MIN), "parts stays isolated at 180 s instead of inheriting the earlier slow candidate's 360 s");
  const noOrdinaryRoom = ordinaryPlan(0);
  assert.deepEqual(noOrdinaryRoom.skipped.map((s) => s.file), [parts], "exhausted capacity still names ordinary omissions");
});

test("a saturated wide plan runs props-over-road and parts-physics without displacing another spec (PR #1289)", () => {
  // CI 38010342804: four oversize slots and the overflow were full, then
  // 717 spill seconds left no room for 374 s of road props or 70 s of parts.
  // Preserve those measured costs and ordering with real spec declarations.
  const props = "tests/specs/props-over-road.spec.js";
  const parts = "tests/specs/parts-physics.spec.js";
  const oversized = [
    ["tests/specs/career-season.spec.js", 403],
    ["tests/specs/career.spec.js", 352],
    ["tests/specs/hud-layout.spec.js", 1318],
    ["tests/specs/terrain-over-road.spec.js", 638],
  ];
  const leftovers = [
    ["tests/specs/ui-button-touch.spec.js", 254],
    ["tests/specs/tracks-walls-b.spec.js", 78],
    ["tests/specs/gamepad.spec.js", 262],
    ["tests/specs/dev-tools.spec.js", 123],
    [props, 374], [parts, 70],
  ];
  const reserved = new Set([...oversized, ...leftovers].map(([file]) => file));
  const all = fs.readdirSync(path.join(ROOT, "tests/specs"))
    .filter((f) => f.endsWith(".spec.js")).map((f) => "tests/specs/" + f);
  const fillers = fit(all, 1000, { db: EMPTY, overflowShards: 0, spillShards: 0 }).selected
    .filter((s) => !reserved.has(s.file) && !s.ownTimeoutSec && s.tests < 24)
    .slice(0, 14).map((s) => s.file);
  assert.equal(fillers.length, 14, "one budget filler and thirteen overflow fillers exist");
  const [budgeted, ...overflowFillers] = fillers;
  const rows = [[budgeted, 426], ...overflowFillers.map((f) => [f, 300]), ...oversized, ...leftovers];
  const db = { specs: Object.fromEntries(rows.map(([file, sec]) => [file,
    { s: [1, 2, 3].map((i) => [`2026-10-0${i}T00:00:00Z`, "llvmpipe", sec, declaredTests(file)]) }])) };
  const affected = new Set(oversized.map(([file]) => file));
  const rank = (file) => file === budgeted ? 0 : affected.has(file) ? 2 : 3;
  const plan = (spillShards, overBudgetShards = MAX_OVER_BUDGET_SHARDS) => fit(rows.map(([file]) => file), DEFAULT_BUDGET_MIN,
    { db, rank, spillShards, overBudgetShards, includeTwinned: true });
  const old = plan(2, 0); // Disable the later spare-pool fallback to isolate the original spill defect.
  assert.equal(old.oversize.length, MAX_OVERSIZE_SHARDS, "all oversize slots are occupied");
  assert.deepEqual(old.spill.map((s) => s.file).sort(), leftovers.slice(0, 4).map(([file]) => file).sort(),
    "which specs spill, not their order (ties pack by per-test rate, which moves with real case counts)");
  assert.deepEqual(old.skipped.map((s) => s.file), [props, parts], "reproduces both CI omissions");
  const oldSpillRoom = 2 * TARGET_SHARD_SEC - old.spill.reduce((n, s) => n + s.sec, 0);
  assert.ok(oldSpillRoom >= 0 && old.skipped.every((s) => s.sec > oldSpillRoom),
    "the bounded old spill cannot carry either omitted suite");
  const fixed = plan(MAX_SPILL_SHARDS);
  assert.deepEqual(fixed.skipped, [], "no candidate is displaced into the dropped list");
  assert.deepEqual(fixed.overBudgetSpecs, []);
  assert.deepEqual(fixed.unreachable, []);
  const placed = [...fixed.selected, ...fixed.oversize, ...fixed.overflow, ...fixed.spill, ...fixed.overBudgetRun];
  assert.equal(placed.length, rows.length, "every candidate has a scheduled bucket");
  assert.equal(new Set(placed.map((s) => s.file)).size, rows.length, "every candidate is scheduled once");
  assert.ok(fixed.spill.reduce((n, s) => n + s.sec, 0) <= MAX_SPILL_SHARDS * TARGET_SHARD_SEC);
  const jobs = shards(fixed, db);
  assert.equal(jobs.length, shards(old, db).length + 2, "coverage adds only two matrix jobs");
  const propJobs = jobs.filter((j) => j.specs.split(" ").includes(props));
  assert.deepEqual(propJobs.map((j) => j.shard), ["1/2", "2/2"], "both road-prop shards run");
  assert.equal(jobs.filter((j) => j.specs.split(" ").includes(parts)).length, 1, "parts runs in one job");
  assert.ok(jobs.every((j) => j.timeout <= (/(career|career-season|career-hub|hud-layout)\.spec\.js/.test(j.specs) ? FAT_UI_SELECTED_JOB_MIN : j.retries > 0 ? RETRY_SELECTED_JOB_MIN : MAX_SELECTED_JOB_MIN)),
    "existing ordinary and fat-UI job caps stay unchanged");
});

test("overflow is bounded, and every spec lands in exactly one bucket at any allowance", () => {
  const specs = fs.readdirSync(path.join(ROOT, "tests/specs")).filter((f) => f.endsWith(".spec.js"))
    .map((f) => "tests/specs/" + f);
  const r = fit(specs, 10, { overflowShards: 2 });
  const sec = r.overflow.reduce((n, x) => n + (x.sec || 0), 0);
  assert.ok(sec <= 2 * TARGET_SHARD_SEC, `overflow ${sec} s within two jobs' worth`);
  assert.ok(r.skipped.length > 0, "a whole-suite plan still leaves specs to name");
  const wide = fit(specs, 60, { overflowShards: 12, staleFirst: true });
  assert.ok(wide.overflow.length + wide.selected.length > r.overflow.length + r.selected.length, "the nightly's allowance runs more");
  const all = (x) => x.selected.length + x.skipped.length + x.overflow.length + (x.spill || []).length + x.oversize.length
    + x.overBudgetRun.length + x.unreachable.length + x.overBudgetSpecs.length + x.coveredByFixedGates.length
    + x.coveredByManualOptIn.length + x.coveredByVmTwin.length + x.unreadable.length + x.outOfScope.length;
  assert.equal(all(r), all(wide), "the same specs, bucketed, at any allowance");
});

test("manual opt-in specs are never put on a selected command", () => {
  // material-shimmer is behind APEX_SHIMMER=1; selecting it without the env
  // skips every test and the runner fails the job as all-skipped (PR #968).
  assert.ok(MANUAL_OPT_IN_SPECS.has("tests/manual/material-shimmer.spec.js"));
  const r = fit([...MANUAL_OPT_IN_SPECS, "tests/specs/boot-guard.spec.js"], 60);
  assert.deepEqual(r.coveredByManualOptIn.map((s) => s.file).sort(), [...MANUAL_OPT_IN_SPECS].sort());
  assert.ok(!r.selected.some((s) => MANUAL_OPT_IN_SPECS.has(s.file)));
  assert.ok(!r.oversize.some((s) => MANUAL_OPT_IN_SPECS.has(s.file)));
  assert.ok(!r.overBudgetRun.some((s) => MANUAL_OPT_IN_SPECS.has(s.file)));
  const planned = shards(r).flatMap((j) => j.specs.split(" "));
  assert.ok(!planned.some((f) => MANUAL_OPT_IN_SPECS.has(f)),
    "shards() must not schedule a manual opt-in spec");
});

test("the nightly diffs from the deploy branch as it stood a day ago, with a wider allowance", () => {
  const sh = fs.readFileSync(path.join(ROOT, "tools/ci/ci-resolve-before.sh"), "utf8");
  assert.match(sh, /schedule\) BEFORE="\$\(git rev-list -1 --first-parent --before='24 hours ago' HEAD/);
  const step = fs.readFileSync(path.join(ROOT, "tools/ci/ci-select-specs-step.sh"), "utf8");
  assert.match(step, /--overflow-shards "\$OVERFLOW_SHARDS" --stale-first/);
  assert.match(step, /--budget-min "\$BUDGET_MIN"/);
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  // The nightly keeps 60; a DRAFT PR gets 5 (one shard per push, 2026-11-03); ready, dispatch and the train take the default.
  assert.match(yml, /BUDGET_MIN: \$\{\{ github\.event_name == 'schedule' && !inputs\.concurrency_key && '60' \|\| \(github\.event_name == 'pull_request' && github\.event\.pull_request\.draft\) && '5' \|\| '' \}\}/);
  // The nightly widens to 12; a DRAFT gets no OVERFLOW legs (the first draft push of #4515 fanned out to 24 browser
  // legs on the default 11, 2026-11-03). This caps the overflow pool only: fit() never drops a routed spec, so the
  // bounded spill and oversize legs still run (26 legs on that PR's 660-file diff at 0); ready, dispatch and the
  // train take the default.
  assert.match(yml, /OVERFLOW_SHARDS: \$\{\{ github\.event_name == 'schedule' && !inputs\.concurrency_key && '12' \|\| \(github\.event_name == 'pull_request' && github\.event\.pull_request\.draft\) && '0' \|\| '' \}\}/,
    "only the nightly (never a Pages train tick, whose caller event is also schedule) widens the plan; a draft takes no overflow legs");
});

test("a spec that reserves more than the selected-gate timeout runs in the OVER-BUDGET POOL, never the budget", () => {
  // The cost model's blind spot, measured on CI run 31233088772: the selector
  // billed every test at ~80 s while 8 of its 10 picks declared their own
  // test.setTimeout of 180-420 s — which OVERRIDES the job's --timeout — and
  // the "14-minute" selection failed the job. bahrain-foundation (300 s) held
  // this pin until the 2026-10-10 timings audit measured it at ~15 s/test
  // (measuredCheap), so it enters the budgeted cut. track-switch-memory
  // (360 s declare, ~76 s/test measured) is the standing non-cheap example:
  // still over the gate/3 rule, still non-twinned. Move the pin again if it
  // ever goes measuredCheap or ADAPTED.
  const pin = "tests/specs/track-switch-memory.spec.js";
  const own = maxDeclaredTimeout(pin);
  assert.ok(own > SELECTED_GATE.perTestTimeoutSec * 1000,
    `track-switch-memory now declares ${own} ms — find a new worst example for this pin`);
  assert.ok(!measuredCheap(pin),
    `${pin} is measuredCheap — pick a non-cheap over-declaration for this pin`);
  const r = fit([pin, "tests/specs/boot-guard.spec.js"], 15);
  // 2026-10-04: a ROUTED over-budget spec runs in its own pool. It used to be
  // named in overBudgetSpecs and run by nothing but the 11-night rota.
  assert.deepEqual(r.overBudgetRun.map((s) => s.file), [pin]);
  assert.deepEqual(r.overBudgetSpecs, [], "nothing dropped while the pool has room");
  assert.deepEqual(r.selected.map((s) => s.file), ["tests/specs/boot-guard.spec.js"],
    "the spec that fits the selected-gate budget must still be selected");
  // With no pool at all it is dropped BY NAME, never silently.
  const none = fit([pin, "tests/specs/boot-guard.spec.js"], 15, { overBudgetShards: 0 });
  assert.deepEqual(none.overBudgetSpecs.map((s) => s.file), [pin]);
  // imola keeps its high declaration but is ADAPTED — never overBudgetSpecs.
  const imola = fit(["tests/specs/imola-foundation.spec.js"], 15);
  assert.deepEqual(imola.overBudgetSpecs, []);
  assert.ok(imola.coveredByVmTwin.some((s) => s.file === "tests/specs/imola-foundation.spec.js"),
    "ADAPTED imola-foundation must route through coveredByVmTwin, not overBudget");
});

test("a spec-hosted VM block is labelled and never listed as its own twin", () => {
  // #8563 m4: twinOf(adapted) is the spec, so coveredByVmTwin used to report twin === file.
  // Joined so this file adds no quoted game.js literal (tree.rawGameReads only moves down).
  const game = ["js/game", ".js"].join("");
  const plan = select(undefined, DEFAULT_BUDGET_MIN, { files: [game] });
  const rows = plan.coveredByVmTwin;
  assert.ok(rows.length > 0, "js/game.js routes VM-covered specs");
  const self = rows.filter((row) => row.twin === row.file);
  assert.deepEqual(self.map((row) => row.file), [], "no coveredByVmTwin row may name the spec as its twin");
  const hosted = rows.filter((row) => row.file in ADAPTED);
  assert.ok(hosted.length > 0, "js/game.js must surface at least one spec-hosted VM block");
  for (const row of hosted) {
    assert.equal(row.specHosted, true, row.file);
    assert.equal(row.runner, ADAPTED_RUNNER, row.file);
    assert.equal(row.twin, undefined, row.file);
    assert.ok(row.tests > 0, row.file);
    assert.ok(!plan.selected.some((s) => s.file === row.file), `${row.file} stays out of the browser plan`);
  }
  for (const row of rows) {
    if (row.file in ADAPTED) continue;
    assert.equal(row.twin, TWINNED[row.file], `${row.file} keeps its hand twin`);
    assert.equal(row.specHosted, undefined, row.file);
  }
});

test("fixed blocking specs can never run under the selected gate's timeout", () => {
  assert.ok(FIXED_GATE_SPECS.has("tests/specs/smoke.spec.js"));
  assert.ok(FIXED_GATE_SPECS.has("tests/specs/physics-characterization.spec.js"));
  const r = fit([...FIXED_GATE_SPECS], 60);
  assert.deepEqual(r.selected, [], "even a huge selected budget must not duplicate fixed specs");
  assert.deepEqual(r.coveredByFixedGates.map((s) => s.file).sort(), [...FIXED_GATE_SPECS].sort());
});

test("TRACKED covers the paths that make a selection meaningless", () => {
  // The measured hole: tests/helpers/fixtures.js is imported by ~59 specs, but
  // pick-tests routes ^tests/ to `audit` (not a browser group), so before this
  // list a change to the file EVERY spec depends on selected ZERO specs and the
  // job reported nothing to run — silent exactly when everything is affected.
  // Datadog TIA calls these "tracked files"; Fowler's account of Google Testar
  // records the same blind spot for data-driven inputs.
  for (const f of ["tests/helpers/fixtures.js", "package.json", "playwright.config.js",
                   "tools/manifest.cjs", "index.html", "version.json",
                   "tests/data/physics-baseline.json", ".github/workflows/ci.yml"])
    assert.ok(TRACKED.some((re) => re.test(f)), `${f} must be a tracked path`);
  // ...and does NOT swallow ordinary source or spec edits, or the selector is
  // a full-run trigger wearing a selector's name.
  for (const f of ["js/game.js", "js/track/tracks.js", "tests/specs/smoke.spec.js",
                   "css/hud.css", "docs/TESTING.md"])
    assert.ok(!TRACKED.some((re) => re.test(f)), `${f} must NOT be tracked`);
  // ...and the four tools that MOVED to tools/ci/, which is the drift this list
  // actually suffered: the entry named them at the tools/ root, so each matched
  // nothing and a selector edit stopped flagging itself as infra.
  for (const f of ["tools/ci/pick-tests.mjs", "tools/ci/select-specs.mjs",
                   "tools/ci/select-budget.mjs", "tools/ci/run-playwright.mjs"])
    assert.ok(TRACKED.some((re) => re.test(f)), `${f} must be a tracked path`);
});

test("every TRACKED pattern matches a file that exists", () => {
  // THE LINT THAT WOULD HAVE CAUGHT IT, and the reason pick-tests has no dead
  // rules: tests/unit/pick-tests.test.mjs ("no rule is dead") has run exactly this check over
  // RULES for months. TRACKED never had it, so four dead alternatives sat in
  // one regex, silently, while the hand-listed examples above all passed —
  // they only ever probed the members someone thought to name.
  //
  // A dead pattern here FAILS OPEN: it selects nothing, flags nothing, and
  // every run still looks green. Checked against `git ls-files` because these
  // patterns name workflows, tests/data and the shell, which no manifest lists.
  const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
    .trim().split("\n");
  const dead = TRACKED.filter((re) => !tracked.some((f) => re.test(f))).map(String);
  assert.deepEqual(dead, [],
    "a TRACKED pattern matches no file in the tree — re-point it at where the file went, or drop it");
});

test("the import graph finds specs a path RULE cannot — helper -> spec", () => {
  // Playwright's --only-changed walks the import graph; here it would find
  // almost nothing (specs load the game over HTTP, so no graph reaches js/),
  // but it is exactly right for helper -> spec, where the RULES are weakest:
  // ^tests/ routes to `audit` and nothing else.
  const hit = specsImporting(["tests/helpers/qr-camera.js"]);
  assert.ok(hit.includes("tests/specs/multiplayer-scan.spec.js"), `got ${hit.join(", ")}`);
  assert.ok(hit.length < 10, "a NARROW helper must not fan out to the whole suite");
  assert.deepEqual(specsImporting(["js/game.js"]), [],
    "js/ is invisible to the import graph in this architecture — say so by returning nothing");
});

test("carry-forward only reorders specs this change already routed", () => {
  // Pages 33927358590: a livery lockup routed only test:car, but
  // .selected-failed.txt injected albert-park-foundation + physics-fixes,
  // those timed out first, and carview-parts never ran.
  const routed = ["tests/specs/carview-parts.spec.js", "tests/specs/garage-aero.spec.js"];
  const failed = [
    "tests/specs/albert-park-foundation.spec.js",
    "tests/specs/physics-fixes.spec.js",
    "tests/specs/garage-aero.spec.js",
  ];
  const { inScope, dropped } = scopeCarryForward(failed, routed);
  assert.deepEqual(inScope, ["tests/specs/garage-aero.spec.js"]);
  assert.deepEqual(dropped, [
    "tests/specs/albert-park-foundation.spec.js",
    "tests/specs/physics-fixes.spec.js",
  ]);
});

test("fail-fast order: edited, then previously-failed, then imported, then routed", () => {
  // Fowler's TIA survey records Microsoft and Google Testar both running
  // newly-added and previously-failing tests unconditionally; Playwright's CI
  // guidance is the ordering half. The gate should report the likeliest failure
  // first instead of spending its budget on a lower-signal spec.
  const specs = [{ file: "d.spec.js", tests: 1 }, { file: "c.spec.js", tests: 1 },
                 { file: "b.spec.js", tests: 1 }, { file: "a.spec.js", tests: 1 }];
  const got = prioritise(specs, { changedSpecs: ["a.spec.js"], failed: ["b.spec.js"],
                                  imported: ["c.spec.js"] });
  assert.deepEqual(got.map((s) => s.file), ["a.spec.js", "b.spec.js", "c.spec.js", "d.spec.js"]);
});

test("FAULTY-CHANGE RECALL: no real regression is dropped in silence", () => {
  // The metric Facebook's Predictive Test Selection reports separately and for
  // good reason: their model catches >99.9% of faulty CHANGES while catching
  // only >95% of individual test failures, because a bad change is usually
  // caught by several tests. So a selector is judged on whether the regression
  // would still have been reported — never on how much of the suite it copies.
  //
  // A "silent miss" is the one true failure: the catching spec neither selected
  // nor named. Being unaffordable (a 25-minute sweep) or infra is fine — those
  // are honest answers the gates then own. This ratchet caught a REAL routing
  // bug on its first run: js/track/tracks.js holds buildProps but did not route
  // to `scenery`, so the two specs that reported both of 2026-08-08's scenery
  // defects were silently absent.
  const rows = recall();
  const silent = rows.filter((r) => !r.hit && !r.named && r.reason !== "infra");
  assert.deepEqual(silent.map((r) => `${r.name} -> ${r.catches}`), [],
    "a spec that caught a real regression was dropped with no word — fix the routing, " +
    "the budget, or the case, but never leave the selector silent");
  assert.ok(rows.length >= 5, "the case history is the harness — do not let it shrink");
});

test("the renderer's blocking spec stays inside the gate it was written for", () => {
  /* tests/specs/render-boot.spec.js exists BECAUSE js/render/ routed to nothing
     that can fail a push: all six test:gfx specs declare 240-540 s against the
     gate's 180 s per-test cap, so a renderer diff emptied the plan and skipped
     the `selected` job entirely.

     That makes its cheapness load-bearing, not incidental. One `test.slow()`,
     one `test.setTimeout`, one `test.describe.configure({ timeout })` — the
     three things maxDeclaredTimeout() walks for — puts it back over the cap and
     silently restores the hole, with every other test in this file still green.
     So the property is asserted directly, on the same function the gate uses. */
  const SPEC = "tests/specs/render-boot.spec.js";
  assert.ok(fs.existsSync(path.join(ROOT, SPEC)), `${SPEC} is gone; so is the renderer's only blocking gate`);
  assert.equal(maxDeclaredTimeout(SPEC), 0,
    `${SPEC} declares a timeout, which excludes it from the selected gate — that is the hole it was written to close`);
  // …and it must actually fit: under the cap by declaration is not enough if it
  // declares more tests than the whole capacity (touch-steer, 25 against 10).
  const cut = fit([SPEC], 15, { rank: () => 3 });
  assert.deepEqual(cut.selected.map((r) => r.file), [SPEC],
    `${SPEC} did not fit the budgeted shard: ${JSON.stringify({ skipped: cut.skipped, unreachable: cut.unreachable, over: cut.overBudgetSpecs })}`);
  // And it is reachable from a renderer diff at all — it has to be in the group
  // js/render/ routes to, or being cheap buys nothing.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.ok([...specsOf(["test:gfx"], pkg.scripts)].includes(SPEC),
    `${SPEC} is not in test:gfx, which is the group js/render/ routes to`);
});

test("a three.js-backend or gfx.js edit selects the TLX-on-WebGPU boot, which stays selectable (#13546)", () => {
  const SPEC = "tests/specs/render-boot-webgpu.spec.js";
  assert.ok(fs.existsSync(path.join(ROOT, SPEC)), `${SPEC} is gone; so is the pre-merge boot of the shipped WebGPU path`);
  for (const f of ["js/render/three/tlx.js", "js/render/three/tlx-debug.js", "js/render/gfx.js"]) {
    assert.ok(specsAffectedBySource([f]).includes(SPEC), `${f} does not route ${SPEC}`);
  }
  for (const f of ["js/render/glx/glx.js", "js/render/renderer-boot.js", "js/track/tracks.js"]) {
    assert.ok(!specsAffectedBySource([f]).includes(SPEC), `${f} routes ${SPEC}, which boots only three's WebGPU path`);
  }
  // Selectable by declaration, same contract as render-boot: a declared timeout would drop it from the gate.
  assert.equal(maxDeclaredTimeout(SPEC), 0, `${SPEC} declares a timeout, which excludes it from the selected gate`);
  const cut = fit([SPEC], 15, { rank: () => 3 });
  assert.deepEqual(cut.selected.map((r) => r.file), [SPEC],
    `${SPEC} did not fit the budgeted shard: ${JSON.stringify({ skipped: cut.skipped, unreachable: cut.unreachable, over: cut.overBudgetSpecs })}`);
  // And the selector's own plan for a --files run on a three.js file names it.
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/select-specs.mjs"), "--files", "js/render/three/tlx.js", "--json"],
    { cwd: ROOT, encoding: "utf8", timeout: 60000, env: cleanEnv() });
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.deepEqual(plan.selected.filter((row) => row.file === SPEC).map((row) => row.file), [SPEC],
    `select-specs --files js/render/three/tlx.js does not select ${SPEC}`);
});

test("the physics-core blocking spec stays inside the gate it was written for", () => {
  /* tests/specs/physics-boot.spec.js exists BECAUSE js/physics/ routed to a
     plan that could never run: every other test:physics-core spec is either
     FIXED_GATE (characterization), a VM twin / vmPage adapter, or EXCLUDED for
     declaring >= 180 s (physics-hotpath 300 s, debris 540 s). A player-forces
     PR then selected 0 specs, dropped 2, and failed Selected specs (verdict)
     — PR #826 run 37165166486.

     Cheapness is load-bearing, same contract as render-boot. */
  const SPEC = "tests/specs/physics-boot.spec.js";
  assert.ok(fs.existsSync(path.join(ROOT, SPEC)), `${SPEC} is gone; so is physics-core's only selected-gate boot`);
  assert.equal(maxDeclaredTimeout(SPEC), 0,
    `${SPEC} declares a timeout, which excludes it from the selected gate — that is the hole it was written to close`);
  const cut = fit([SPEC], 15, { rank: () => 3 });
  assert.deepEqual(cut.selected.map((r) => r.file), [SPEC],
    `${SPEC} did not fit the budgeted shard: ${JSON.stringify({ skipped: cut.skipped, unreachable: cut.unreachable, over: cut.overBudgetSpecs })}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.ok([...specsOf(["test:physics-core"], pkg.scripts)].includes(SPEC),
    `${SPEC} is not in test:physics-core, which is the group js/physics/ routes to`);
});

test("each missed case is attributed to the bucket that actually excluded it", () => {
  /* The footer of select-recall.mjs attributed all four misses to the
     deliberate `>=` per-test budget policy. That was right for three of them
     and WRONG for touch-steer.spec.js, which declares 120 s — comfortably under
     the 180 s cap — and was excluded because it declared 25 tests against a
     10-test capacity. It landed in `unreachable`, and no budget this gate could
     be handed would have admitted it; only splitting the file could.

     THE FILE HAS SINCE BEEN SPLIT (touch-steer / touch-buttons / touch-pedals,
     9 / 9 / 7), which is why this test no longer expects `unreachable` for it.
     That is the fix landing, not the assertion being relaxed: the two lines
     below are stricter than what they replaced, because they say NO spec in the
     tree is unreachable by count rather than merely naming the one that was.

     A wrong attribution is worse than none: it points the fix at the knob that
     cannot move the number. So the bucket stays machine-checked here rather
     than described in prose that drifts. */
  const rows = recall();
  const by = Object.fromEntries(rows.map((r) => [r.catches, r]));
  const touch = by["tests/specs/touch-steer.spec.js"];
  assert.ok(touch, "the touch-steer case left the history");
  assert.doesNotMatch(touch.why || "", /^unreachable/,
    `touch-steer was split to get it under the 10-test cap; "${touch.why}" says it is still over`);
  // The stronger form: nothing in the tree may be bigger than the whole
  // capacity. A spec that is reads as "not affected by this change" in the
  // plan, which is indistinguishable from being genuinely irrelevant — the
  // exact confusion the 2026-09-22 audit was about.
  const unreachable = rows.filter((r) => /^unreachable/.test(r.why || "")).map((r) => r.catches);
  assert.deepEqual(unreachable, [],
    `spec(s) declare more tests than the gate's whole capacity: ${unreachable.join(", ")}`);
  // The two that ARE the `>=` policy (still declare >= 180 s), so a future
  // change that makes them unreachable (or selectable) has to say so here.
  // props-over-road left this set on 2026-09-30 (one test per circuit at 120 s).
  // Since 2026-10-04 the over-budget pool runs them: a miss here is a regression.
  for (const f of ["tests/specs/terrain-over-road.spec.js",
                   "tests/specs/audio-smoke.spec.js"]) {
    assert.ok(by[f].hit, `${f} declares >= the per-test cap and must still RUN (over-budget pool): ${by[f].why}`);
  }
  // The push-blind hole this workstream closed: props-over-road must stay under
  // the selected gate's per-test cap so a js/track edit can select it again.
  const propsOwn = maxDeclaredTimeout("tests/specs/props-over-road.spec.js");
  assert.ok(propsOwn > 0 && propsOwn < SELECTED_GATE.perTestTimeoutSec * 1000,
    `props-over-road declares ${propsOwn / 1000}s — must be under the ${SELECTED_GATE.perTestTimeoutSec}s gate`);
  assert.ok(declaredTests("tests/specs/props-over-road.spec.js") >= 40,
    "props-over-road must still cover the roster (one test per circuit), not a silent shrink");
});

test("the selected-gate settings match select-budget's recommendation", () => {
  // retries 0 halves the failure cost, and a per-test timeout under smoke's
  // 240 s halves it again. If either drifts back to smoke's gate settings, the
  // budget maths silently stops describing the job that runs.
  assert.equal(SELECTED_GATE.retries, 0);
  assert.equal(SELECTED_GATE.perTestTimeoutSec, 180);
  const gate = capacity(15, 1, MEASURED);
  const selected = capacity(15, 1, { ...MEASURED, ...SELECTED_GATE });
  assert.ok(selected.tests > gate.tests,
    "the selected settings must fit MORE tests than smoke's settings, or they buy nothing");
});

// select()'s real entry, on a real diff. select() diffs <ref> against the
// working tree of THIS repo, so a synthetic base commit (the working tree's
// tracked files, with `edits` swapped in) makes the diff exactly those paths:
// tracked-file dirt, including staged additions, cancels out through `git stash create`
// and untracked files never appear in `git diff <ref>`.
function selectFor(edits, budgetMin) {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "select-ref-"));
  const env = { ...cleanEnv(), GIT_INDEX_FILE: path.join(dir, "index"),
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (args, input) => execFileSync("git", args, { cwd: ROOT, env, encoding: "utf8", input }).trim();
  try {
    // Start from the caller's actual index: an empty private index forgets
    // staged additions that select() will still see in the real-tree diff.
    const realIndex = path.resolve(ROOT, execFileSync("git", ["rev-parse", "--git-path", "index"],
      { cwd: ROOT, env: cleanEnv(), encoding: "utf8" }).trim());
    fs.copyFileSync(realIndex, env.GIT_INDEX_FILE);
    // Preserve Git's racily-clean stat boundary, as workTreeId does.
    const st = fs.statSync(realIndex);
    fs.utimesSync(env.GIT_INDEX_FILE, st.atimeMs / 1000, st.mtimeMs / 1000);
    const deleted = git(["diff", "--cached", "--name-only", "--diff-filter=D", "-z"]).split("\0").filter(Boolean);
    const base = git(["stash", "create"]) || git(["rev-parse", "HEAD"]);
    git(["read-tree", base]);
    // Stash can bring back a staged deletion when its new ignored copy exists.
    if (deleted.length) git(["update-index", "--force-remove", "--", ...deleted]);
    for (const [file, text] of Object.entries(edits)) {
      const blob = git(["hash-object", "-w", "--stdin"], text);
      git(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`]);
    }
    const ref = git(["commit-tree", git(["write-tree"]), "-p", base, "-m", "select fixture"]);
    return select(ref, budgetMin);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const filesOf = (r) => r.selected.map((x) => x.file ?? x);

test("select(): a source edit routes to groups, selects real specs, and plans jobs for them", () => {
  const r = selectFor({ "js/ui/hud.js": "// fixture edit\n" });
  assert.equal(r.changed, 1);
  assert.equal(r.reason, "matched");
  assert.ok(r.groups.length > 0 && r.groups.includes("test:tiny"));
  assert.ok(r.selected.length > 0, "a source edit selects at least the boot spec");
  for (const f of filesOf(r)) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} does not exist`);
  assert.ok(r.secSelected <= r.secFit + 1, `selection ${r.secSelected}s overruns the budget ${r.secFit}s`);
  assert.ok(Array.isArray(r.shards) && r.shards.length > 0, "the selection becomes a job plan");
});

test("select(): a docs-only diff selects nothing and says docs", () => {
  const r = selectFor({ "docs/README.md": "fixture edit\n" });
  assert.equal(r.reason, "docs");
  assert.deepEqual(r.selected, []);
});

test("only the ready PR planner can exempt Node reporting changes from the browser floor", () => {
  const files = ["tools/ci/ci-watch.mjs", "tests/unit/ci-watch.test.mjs", "docs/TESTING.md"];
  const exempt = select(null, 10, { files, readyPr: true, failed: ["tests/specs/smoke.spec.js"] });
  assert.equal(exempt.reason, "browser-exempt");
  assert.deepEqual(exempt.shards, []);
  assert.ok(select(null, 10, { files }).shards.length, "train and nightly retain their plan");
  assert.ok(select(null, 10, { readyPr: true, files: [...files, "js/ui/hud.js"] }).shards.length);
  assert.ok(select(null, 10, { readyPr: true, files: ["docs/archive/manual-probes/skid-probe.spec.js"] }).shards.length);
});

test("select(): an edited spec runs first, alone in rank 0", () => {
  const spec = "tests/specs/boot-guard.spec.js";
  const r = selectFor({ [spec]: "// fixture edit\n" });
  assert.deepEqual(r.changedSpecs, [spec]);
  assert.equal(filesOf(r)[0], spec, "the edited spec leads the selection");
});

test("select(): editing the selector itself is infra — narrower than the change, and says so", () => {
  const r = selectFor({ "tools/ci/select-specs.mjs": "// fixture edit\n" });
  assert.equal(r.reason, "infra");
  assert.ok(r.tracked.includes("tools/ci/select-specs.mjs"));
});

test("a blanket source edit keeps the boot group in the REQUIRED selected gate — Smoke is not a required check (8-F2)", () => {
  // 2026-09-02 select() dropped `tiny` when only the blanket rules named it and
  // left "does the page still boot" to the Smoke job. Smoke is not in the branch
  // protection's required contexts and is skipped on drafts and deploy pushes,
  // so a boot-breaking diff could merge with every required check green.
  const g = pick(["js/ui/hud.js", "index.html"]);
  assert.ok(g.has("tiny"), "the blanket rules route a source edit to the boot group");
  for (const why of g.get("tiny")) assert.ok(BOOT_FALLBACK_REASONS.has(why), `unexpected boot reason: ${why}`);
  // The real entry point, not its source text: a diff naming one source file.
  const real = selectFor({ "js/ui/hud.js": "// fixture edit\n" });
  assert.ok(real.groups.includes("test:tiny"), `select() must keep the boot group for a source edit: ${real.groups}`);
  // …and the group still yields a boot spec the selected gate RUNS: not a
  // fixed-gate (Smoke-owned) spec, not a VM twin, not manual.
  const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
  const boot = specsOf(["test:tiny"], scripts);
  assert.ok(boot.includes("tests/specs/boot-guard.spec.js"), "boot-guard is in the boot group");
  const r = fit(boot, DEFAULT_BUDGET_MIN, { db: EMPTY });
  const runs = [...r.selected, ...(r.oversize || []), ...(r.overflow || []).flat(), ...(r.overBudgetPool || [])].map((s) => s.file ?? s);
  assert.ok(runs.includes("tests/specs/boot-guard.spec.js"), `boot-guard runs in the selected gate: ${JSON.stringify(runs)}`);
  // The VM plan (node-plan.mjs, vm-page) still drops it; a specific reason keeps it there too.
  const specific = new Map([["tiny", new Set(["js/core/log.js"])]]);
  assert.equal(dropBootFallback(specific), false);
  assert.ok(specific.has("tiny"));
});

test("junit-failed reads Playwright's junit shape (system-out BEFORE the failure) and normalises the path", () => {
  const xml = `<testsuites>
<testsuite name="specs/logging.spec.js">
<testcase name="a" classname="specs/logging.spec.js" time="1.0"/>
<testcase name="b" classname="specs/logging.spec.js" time="135.7">
<system-out>
<![CDATA[ noise ]]>
</system-out>
<error message="Test timeout of 120000ms exceeded." type="Error">
<![CDATA[ stack ]]>
</error>
</testcase>
<testcase name="c" classname="specs/boot-guard.spec.js" time="120.0">
<failure message="expect failed" type="FAILURE">x</failure>
</testcase>
<testcase name="d" classname="specs/smoke.spec.js" time="9.0">
<system-out><![CDATA[ passed with output ]]></system-out>
</testcase>
</testsuite></testsuites>`;
  assert.deepEqual(failedSpecsFrom(xml), ["tests/specs/boot-guard.spec.js", "tests/specs/logging.spec.js"]);
  assert.deepEqual(failedSpecsFrom("<testsuites></testsuites>"), []);
});

test("junit-failed counts a failing testcase that names no spec (15-F2, 2026-10-10)", () => {
  // A load / setup error has no classname; `if (!cn) continue` used to drop it, so a
  // shard that failed outside any test read as "no failures".
  const xml = `<testsuites><testsuite>
<testcase name="spec failed to load"><failure message="x">boom</failure></testcase>
<testcase name="g" classname="global-setup.js"><error message="e">boom</error></testcase>
<testcase name="ok" classname="specs/logging.spec.js"/>
<testcase name="bad" classname="specs/smoke.spec.js"><failure message="f">x</failure></testcase>
</testsuite></testsuites>`;
  assert.deepEqual(unattributedFailuresFrom(xml), ["(no spec) g", "(no spec) spec failed to load"]);
  assert.deepEqual(failedSpecsFrom(xml), ["tests/specs/smoke.spec.js"]);
});

test("a spec that cannot pass at the gate's per-test cap declares so, and is excluded", () => {
  // hud-layout.spec.js boots a full race — 22 cars, a built circuit, the maps
  // pass — for every one of its ~19 generated cases, just to measure HUD box
  // geometry. On a CI runner the page log puts that fixture at 76-80 s before
  // the test body starts.
  //
  // It declared no budget, so `fit()` read "undeclared" as "fits in 120 s" and
  // let it into the change-aware gate that every other race-fixture spec is
  // excluded from. It then failed 6 of its first 7 cases at exactly "Test
  // timeout of 120000ms exceeded" and burned the job's whole 26-minute cap,
  // which CANCELLED Pages #1967 — run 33822785596, job 100868882762. A deploy
  // stopped by a spec that never had a chance to pass.
  //
  // Pinned as the RULE, not the number: whatever the gate's cap is, this spec
  // must declare above it. After the 2026-10-10 timings audit it is
  // measuredCheap (~38 s/test) so it bypasses the over-budget pool and lands
  // in oversize (39 tests * 38 s >> a 26-minute cut) — still never in
  // `selected`. The declaration still sets the job kill timer.
  const pin = "tests/specs/hud-layout.spec.js";
  const own = maxDeclaredTimeout(pin);
  assert.ok(own > SELECTED_GATE.perTestTimeoutSec * 1000,
    `hud-layout.spec.js declares ${own / 1000}s, at or under the ${SELECTED_GATE.perTestTimeoutSec}s gate — ` +
    "it boots a full race per case and cannot pass there; see Pages #1967");

  const r = fit([pin], 26);
  assert.deepEqual(r.selected, [], "the budgeted gate must not select it");
  assert.ok(measuredCheap(pin),
    "hud-layout is measured under gate/3 — if that flips, restore the overBudgetRun pin");
  assert.ok(r.oversize.some((s) => s.file === pin),
    "measuredCheap + too big for the cut → oversize (still not selected)");
  const job = shards(r).find((j) => j.specs.split(" ").includes(pin));
  assert.ok(job && job.perTest >= own / 1000, `its job's per-test cap clears its ${own / 1000}s declaration`);
});

test("every race-fixture spec the gate has starved DECLARES a budget above it", () => {
  // Pages #2048 (2026-09-05) failed its selected gate twice on three specs none
  // of which the change had touched: physics-hotpath declared 120 s (UNDER the
  // 180 s gate, so it was admitted, then its own budget killed it at 132-177 s
  // on the runner), map-hooks and projection declared nothing (read as "fits",
  // ran 185-190 s and 116-125 s + a context that never came). Each boots a full
  // race or two circuits; each belongs to a browser group, not the gate.
  //
  // Same RULE as hud-layout above, one row per victim: declare above whatever
  // the gate's cap is. The 2026-10-10 timings audit measured physics-hotpath
  // and map-hooks at ~7–8 s/test (measuredCheap), so they may enter the
  // budgeted cut — the declaration still sets the kill timer. Specs that are
  // NOT measuredCheap must still land in the over-budget pool.
  //
  // the projection spec was the third row until 2026-09-22: it is ADAPTED now
  // (runs under the vm-page adapter, 13 s), so fit() files it as
  // coveredByVmTwin before budgeting and never as over budget. Its 300 s
  // declaration still stands in the file for the day it leaves ADAPTED.
  for (const spec of [
    "tests/specs/physics-hotpath.spec.js",
    "tests/specs/map-hooks.spec.js",
  ]) {
    const own = maxDeclaredTimeout(spec);
    assert.ok(own > SELECTED_GATE.perTestTimeoutSec * 1000,
      `${spec} declares ${own / 1000}s, at or under the ${SELECTED_GATE.perTestTimeoutSec}s gate — ` +
      "it boots a race fixture and cannot pass there; see Pages #2048");
    const r = fit([spec], 26);
    if (measuredCheap(spec)) {
      assert.ok(
        r.selected.some((x) => x.file === spec) || r.oversize.some((x) => x.file === spec),
        `${spec} is measuredCheap — must run in the budgeted cut or oversize, not silently drop`);
      assert.ok(!r.overBudgetRun.some((x) => x.file === spec),
        `${spec} measuredCheap must not also sit in the over-budget pool`);
    } else {
      assert.deepEqual(r.selected, [], `the budgeted gate must not select ${spec}`);
      assert.ok(r.overBudgetRun.some((x) => x.file === spec), `${spec} must run in the over-budget pool`);
    }
  }
});

test("the gate's per-test timeout clears the SLOWEST spec, not the average one", () => {
  // The defect this pins: 120 s bounded the mean test (79.7 s) and not the
  // slowest, so the gate failed specs that pass. Measured on an idle box,
  // one worker, 2026-09-04 — raise these only against a fresh measurement.
  const SLOWEST_MEASURED_SEC = 124.2;   // physics-fixes, Monaco lap continuity
  assert.ok(SELECTED_GATE.perTestTimeoutSec > SLOWEST_MEASURED_SEC,
    `gate ${SELECTED_GATE.perTestTimeoutSec}s does not clear the slowest measured ` +
    `spec (${SLOWEST_MEASURED_SEC}s) — it will fail specs that pass`);
  // ...with real margin, not by a second: CI runners are shared and slower.
  assert.ok(SELECTED_GATE.perTestTimeoutSec > SLOWEST_MEASURED_SEC * 1.25,
    "a timeout that only just clears the slowest spec fails on any contention");
});

test("the cut fills AFFECTED specs first, so the spec you edited cannot lose to smaller routed ones", () => {
  // 2026-09-10 audit: a changed 10-test assets spec was omitted while three
  // smaller routed specs consumed the budget, because the priority was applied
  // AFTER a smallest-first cut. Real specs so declaredTests resolves; a budget
  // that holds the edited spec but not the edited spec plus the smallest other.
  const changed = "tests/specs/assets-api.spec.js";
  const small = ["tests/specs/output-paths.spec.js", "tests/specs/telemetry-compare.spec.js",
                 "tests/specs/race-control.spec.js"];
  const fb = MEASURED.secPerTest;
  const minSmall = Math.min(...small.map(declaredTests));
  const budget = budgetFor((declaredTests(changed) + minSmall / 2) * fb);
  const rank = (f) => f === changed ? 0 : 3;
  const r = fit([...small, changed], budget, { rank, db: EMPTY });
  assert.ok(r.selected.some((s) => s.file === changed), "the edited spec is selected");
  assert.equal(r.selected[0].file, changed, "and it is first in the budgeted set");
  // Under the old smallest-first cut the same inputs dropped it:
  const old = fit([...small, changed], budget, { db: EMPTY });
  assert.ok(!old.selected.some((s) => s.file === changed), "the pre-fix ordering reproduces the audit's omission");
});

test("an affected spec that cannot fit the budget runs OUTSIDE the budget, bounded, named and capped", () => {
  const big = "tests/specs/multiplayer-session.spec.js", small = "tests/specs/boot-guard.spec.js";
  const budget = budgetFor(declaredTests(small) * MEASURED.secPerTest + 1);
  const affected = fit([big, small], budget, { rank: (f) => f === big ? 0 : 3, db: EMPTY });
  assert.deepEqual(affected.oversize.map((s) => s.file), [big], "affected + too big = outside the budget");
  assert.ok(!affected.unreachable.some((s) => s.file === big), "not reported as unreachable when it will run");
  // Merely routed + too big ALSO runs as oversize: dropping tracks-walls here
  // would re-open the cancel-with-0-failures hole.
  const routed = fit([big, small], budget, { db: EMPTY });
  assert.deepEqual(routed.oversize.map((s) => s.file), [big], "routed + too big still runs");
  assert.deepEqual(routed.unreachable.map((s) => s.file), [], "not parked as unreachable");
  // PACKED, not one runner each (2026-09-29): the two fit one job together,
  // and that job's kill timer clears both at the fallback rate plus
  // MAX_FAILURES timeouts.
  const plan = shards(affected, EMPTY);
  const job = plan.find((j) => j.specs.split(" ").includes(big));
  assert.ok(job, "the plan carries the oversize spec");
  assert.equal(plan.length, 1, `two small specs share one runner: ${JSON.stringify(plan)}`);
  assert.equal(job.timeout, shardCapMin(job.sec, SELECTED_GATE.perTestTimeoutSec));
  assert.ok(MAX_OVERSIZE_SHARDS >= 1 && MAX_OVERSIZE_SHARDS <= 4, "fan-out stays bounded");
});

test("a leftover billed over one overflow job still runs when room remains", () => {
  // hud-layout: 32 tests. 26 s/test → 832 s > TARGET_SHARD_SEC. Rank 3 + cost
  // still inside the whole budget used to leave it SKIPPED (PR #1021 run
  // 37472255445). Overflow now admits it while room lasts; shards() splits it.
  const big = "tests/specs/hud-layout.spec.js";
  const small = "tests/specs/boot-guard.spec.js";
  const nBig = declaredTests(big);
  assert.ok(nBig > 10, `hud-layout declares ${nBig} tests`);
  const db = at([big, small], 26);
  const r = fit([big, small], DEFAULT_BUDGET_MIN, { db, overflowShards: 11, rank: () => 3 });
  const running = [...r.overflow, ...r.oversize, ...r.selected].map((s) => s.file);
  assert.ok(running.includes(big), "too-big leftover is not dropped");
  assert.equal(r.skipped.filter((s) => s.file === big).length, 0);
  assert.equal(r.overBudgetSpecs.filter((s) => s.file === big).length, 0);
  const planned = shards(r, db).flatMap((j) => j.specs.split(" "));
  assert.ok(planned.includes(big), "shards() carries the leftover spec");
});

test("a loop-expanded per-circuit spec is billed at fleet size, and split only when its EXPECTED run is long", () => {
  // The concrete failure: select billed tracks-walls as 4, packed it with
  // foundations into one shard (timeout 39), Playwright ran ~63 tests at
  // 45-58 s each, job cancelled at the cap with 0 failures. The count stays
  // the fleet's; what changed (2026-09-29) is that a split is decided by the
  // measured cost, not by "every test times out".
  const walls = "tests/specs/tracks-walls-a.spec.js";
  const n = declaredTests(walls);
  assert.ok(n > 15, `walls-a expands to ${n} — the per-circuit half must be counted`);
  // Cheap (llvmpipe measured ~3.3 s/test): one job, no --shard.
  const cheap = at([walls, "tests/specs/boot-guard.spec.js"], 3);
  const r1 = fit([walls, "tests/specs/boot-guard.spec.js"], 15, { db: cheap });
  const p1 = shards(r1, cheap).filter((j) => j.specs.includes(walls));
  assert.equal(p1.length, 1, "a 3-minute spec is one job");
  assert.equal(p1[0].shard, "", "…and carries no --shard token");
  // Slow (SwiftShader-like, 50 s/test): split so each piece is under the target.
  const slow = at([walls], 50);
  const r2 = fit([walls], 15, { db: slow });
  const pieces = shards(r2, slow).filter((j) => j.specs === walls);
  assert.ok(pieces.length >= 2, `expected multiple Playwright shards, got ${pieces.length}`);
  assert.ok(pieces.every((j) => /^\d+\/\d+$/.test(j.shard)), "each piece carries --shard=i/n");
  assert.ok(pieces.every((j) => j.sec <= TARGET_SHARD_SEC), "no piece expects more than the target");
  assert.ok(pieces.every((j) => j.timeout === shardCapMin(j.sec, j.perTest)), "each piece's kill timer matches its plan");
});

test("a tracked-path change narrows the selection to the edited/imported specs instead of emptying it", () => {
  // Before: reason "infra" set selected = [] and the gate ran nothing for a
  // change to the shell or a shared fixture — silent exactly when everything
  // might be affected. The reason still reports "infra" so the log says why the
  // selection is narrower than the change; the selection itself stands.
  const src = fs.readFileSync(path.join(ROOT, "tools/ci/select-specs.mjs"), "utf8");
  assert.ok(!/reason === "infra"\) \{ r\.skipped/.test(src), "select() no longer blanks the selection on infra");
  assert.match(src, /r\.shards = shards\(r\)/, "select() emits the matrix plan the CI job consumes");
});

test("ci.yml runs the selected gate with the settings the selector models", () => {
  // Three files encode these numbers (select-specs, select-budget, ci.yml) and
  // the workflow is the only one the runner actually obeys. When they drifted,
  // the model described a job that did not exist.
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const ms = SELECTED_GATE.perTestTimeoutSec * 1000;
  // Retries come from the plan: 0 on every leg but a quarantined spec's own
  // (R3-CI-HEALTH-4; tests/unit/flaky-quarantine.test.mjs pins that half).
  assert.equal(SELECTED_GATE.retries, 0);
  assert.match(yml, /RETRIES: \$\{\{ matrix\.retries \|\| 0 \}\}/, "the plan's retries reach the step through env");
  assert.match(yml, new RegExp(`--retries="\\$RETRIES" --timeout=${ms} --max-failures=${MAX_FAILURES}`),
    `ci.yml's selected step does not run --retries=<plan> --timeout=${ms} --max-failures=${MAX_FAILURES}`);
  // The cap is DERIVED per job by shardCapMin and handed over through the
  // matrix; it must clear the budgeted job's worst case, which --max-failures
  // bounds: its whole allowance, then MAX_FAILURES timeouts, then setup.
  assert.match(yml, /name: Selected specs[\s\S]*?timeout-minutes: \$\{\{ matrix\.timeout \}\}/,
    "the selected job's cap must come from the matrix (shardCapMin), not a literal");
  const { secFit } = fit([], DEFAULT_BUDGET_MIN);
  assert.equal(shardCapMin(secFit), MAX_SELECTED_JOB_MIN,
    `passing selected legs are capped at ${MAX_SELECTED_JOB_MIN} min (career was 27-34 min when the cap priced three 540 s timeouts)`);
  assert.ok(shardCapMin(1) >= 6 && shardCapMin(1) <= MAX_SELECTED_JOB_MIN);
  // The circuit lane reaches the runner: the plan's ids become the job's env.
  assert.match(yml, /APEX_CIRCUITS: \$\{\{ matrix\.circuits \}\}/,
    "the selected job must pass matrix.circuits to APEX_CIRCUITS, or the circuit lane runs the whole fleet");
  // The deploy gate runs it now: no caller-key exclusion on the plan job.
  const selectJob = /\n  select:\n[\s\S]*?\n  selected:\n/.exec(yml)?.[0] || "";
  // The JOB's `if:` (the ship-filter STEP inside it sits out the fast tier on purpose since 2026-10-15).
  const selectJobIf = (selectJob.match(/^    if: (.*)$/m) || [])[1] || "";
  // No `if:` at all (since 2026-11-10, the dead fast_tier_run guard went) runs on every event, the Pages call included.
  assert.ok(selectJob && !/concurrency_key == ''/.test(selectJobIf),
    "the select job must not skip itself on the Pages call — exact-commit deploys need the change-aware gate too");
});

test("raising the gate must not enrol specs that opted out of the lower one", () => {
  // The defect: the exclusion used `own > gate`, so a spec declaring EXACTLY
  // the gate's budget was SELECTED with zero headroom and then killed at its
  // own declared figure. Raising the gate 120 -> 180 s silently pulled in all
  // five specs that declare exactly 180 s — audio-smoke (115.5 s SOLO on an
  // idle 4-core), material-shimmer, and the qatar/spa/suzuka foundations.
  //
  // The one way in since 2026-09-29 is EVIDENCE: CI measured the spec at a
  // third of the gate's per-test timeout or less (measuredCheap). A spec that
  // is only declared, never measured, still may not be selected.
  const gateMs = SELECTED_GATE.perTestTimeoutSec * 1000;
  const files = fs.readdirSync(path.join(ROOT, "tests/specs"))
    .filter((f) => f.endsWith(".spec.js")).map((f) => `tests/specs/${f}`);
  const atOrOver = files.filter((f) => maxDeclaredTimeout(f) >= gateMs);
  assert.ok(atOrOver.length > 0, "no spec declares at or over the gate — this test is vacuous");
  for (const db of [EMPTY, undefined]) {
    const r = fit(files, 60, db ? { db } : {});
    const selected = new Set(r.selected.map((x) => x.file));
    for (const f of atOrOver) {
      if (!selected.has(f)) continue;
      assert.ok(db !== EMPTY && measuredCheap(f),
        `${f} declares ${maxDeclaredTimeout(f) / 1000}s against a ${SELECTED_GATE.perTestTimeoutSec}s gate ` +
        "and was SELECTED without a measurement that says it is cheap");
      const row = r.selected.find((x) => x.file === f);
      assert.equal(row.ownTimeoutSec, maxDeclaredTimeout(f) / 1000,
        "a measured-cheap spec keeps its declared figure so its job's kill timer clears it");
    }
  }
});

/* A DOCS-ONLY DEPLOY MUST NOT FAIL THE SELECTED GATE (2026-09-08).
 *
 * ci.yml's push trigger ignores docs/**, **&#47;*.md, .claude/** and .cursor/**, so a
 * docs commit never reaches the selected gate by push. pages.yml CALLS the
 * workflow, and workflow_call does not honour paths-ignore — so on the DEPLOY
 * path the gate saw a docs diff, matched no rule, and failed closed. An
 * AGENTS.md-only deploy took a Pages run red for a change that ships no code.
 * "unmatched" means the selection is untrustworthy; "no code changed" is a
 * different fact and now has its own reason. */
test("a docs-only change is 'nothing to select', never 'unmatched'", () => {
  assert.equal(isDocsOnly(["AGENTS.md"]), true, "the file that actually broke it");
  assert.equal(isDocsOnly(["docs/TESTING.md", "README.md"]), true);
  assert.equal(isDocsOnly([".claude/skills/x/SKILL.md"]), true);
  // .mdc is not .md, so this one rides on the .cursor/ PREFIX rule, not the
  // extension rule — which is exactly why the list needs both shapes.
  assert.equal(isDocsOnly([".cursor/rules/apex-shared.mdc"]), true);
  // A docs change RIDING ALONG with code is not docs-only: the code must select.
  assert.equal(isDocsOnly(["AGENTS.md", "js/game.js"]), false);
  assert.equal(isDocsOnly(["js/game.js"]), false);
  // No files changed at all is "none", handled before this predicate.
  assert.equal(isDocsOnly([]), false);
});

test("DOCS_ONLY still mirrors the deploy push's paths-ignore (pages.yml since 2026-10-16)", () => {
  // The comment on DOCS_ONLY says these two lists move together. If someone
  // adds a path to the workflow's ignore list and not here, a deploy touching
  // only that path fails closed again — which is the whole defect. The list
  // moved from ci.yml's push to pages.yml's push on 2026-10-16 (the train
  // runs on push; ci.yml has no push trigger).
  const pages = fs.readFileSync(new URL("../../.github/workflows/pages.yml", import.meta.url), "utf8");
  const ignored = [...pages.matchAll(/^\s*-\s+"([^"]+)"\s*$/gm)].map((m) => m[1]);
  for (const pat of ["docs/**", "**/*.md", ".claude/**", ".cursor/**"]) {
    assert.ok(ignored.includes(pat), `pages.yml no longer ignores ${pat} — re-derive DOCS_ONLY`);
  }
  assert.equal(DOCS_ONLY.length, 4, "a pattern was added or removed without updating this pin");
});


/* THE SELECTOR AIMED AT ITSELF — the three holes a 2026-09-20 survey found in
 * the machinery whose whole job is deciding what the gate runs. */

test("the TRACKED infra list names where the selector tools ACTUALLY live", () => {
  // Selection machinery must be tracked so a change to the selector itself
  // cannot silently narrow the gate using unreviewed routing logic.
  const hit = (p) => TRACKED.some((r) => r.test(p));
  for (const f of ["tools/ci/select-specs.mjs", "tools/ci/pick-tests.mjs",
                   "tools/ci/select-budget.mjs", "tools/ci/run-playwright.mjs",
                   "tools/ci/pick-unit-slices.mjs", "tools/ci/node-plan.mjs",
                   "tools/ci/geometry-paths.mjs", "tools/ci/twinned-specs.mjs",
                   "tools/ci/ci-select-specs-step.sh", "tools/ci/ci-resolve-before.sh",
                   "tools/ci/fat-shard.mjs"]) {
    assert.ok(hit(f), `${f} is selection machinery and must be TRACKED`);
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} does not exist — re-point TRACKED, do not pin a ghost`);
  }
  assert.ok(hit("tools/manifest.cjs"), "manifest.cjs is still at tools/, not tools/ci/");
});

test("an over-budget spec runs whether the diff EDITS it or merely routes it", () => {
  /* 56 of 119 specs declare >= the gate's 180 s, and the over-budget test used
     to `continue` BEFORE ranking — so 47% of the suite could not be selected by
     any change, including a change that edits the spec itself.

     The `>=` rule is unchanged for UNMEASURED specs: declaring the whole budget
     opts a spec out of the BUDGETED set. What it may not do is opt the spec out
     of running when you just edited it. */
  const over = "tests/specs/career.spec.js";            // declares well over the gate
  assert.ok(maxDeclaredTimeout(over) >= 180000, "pick a spec that is still over budget");

  const edited = fit([over], 30, { rank: (f) => (f === over ? 0 : 3), db: EMPTY });
  assert.deepEqual(edited.oversize.map((s) => s.file), [over], "an EDITED over-budget spec runs");
  assert.equal(edited.overBudgetSpecs.length, 0);
  assert.equal(edited.selected.length, 0, "…but never inside the budgeted set");

  // 2026-10-04: a merely ROUTED one runs too, in the over-budget pool — it
  // used to be excluded, and post-edit.sh told authors to declare > 180 s to
  // join it. Only an exhausted pool drops it, by name.
  const routed = fit([over], 30, { rank: () => 3, db: EMPTY });
  assert.deepEqual(routed.overBudgetRun.map((s) => s.file), [over], "a merely ROUTED one runs in the pool");
  assert.deepEqual(routed.overBudgetSpecs, []);
  assert.equal(routed.oversize.length, 0);
  const full = fit([over], 30, { rank: () => 3, db: EMPTY, overBudgetShards: 0 });
  assert.deepEqual(full.overBudgetSpecs.map((s) => s.file), [over], "an exhausted pool drops it BY NAME");
  const rjobs = shards(routed, EMPTY).filter((x) => x.specs.includes(over));
  const declared = maxDeclaredTimeout(over) / 1000;
  assert.ok(rjobs.length >= 1 && rjobs.every((j) => j.perTest === declared && j.timeout === shardCapMin(j.sec, declared, FAT_UI_SELECTED_JOB_MIN)),
    "a routed over-budget job is capped at the spec's own per-test timeout too");

  // Every job carrying it has a kill timer derived from the spec's OWN
  // declared per-test figure, not the gate's: a 180 s cap for a spec that says
  // it needs 300+ kills the job, and a killed job reads as "0 failures".
  const own = edited.oversize[0].ownTimeoutSec;
  const jobs = shards(edited, EMPTY).filter((x) => x.specs.includes(over));
  assert.ok(jobs.length >= 1, "the edited spec gets at least one job");
  assert.ok(jobs.every((j) => j.perTest === own && j.timeout === shardCapMin(j.sec, own, FAT_UI_SELECTED_JOB_MIN)),
    "each job is capped at the spec's own per-test timeout");
  if (jobs.length > 1) assert.ok(jobs.every((j) => /^\d+\/\d+$/.test(j.shard)), "a split plan carries --shard tokens");
});

test("mega-sweep specs never share a selected Chromium", () => {
  const megas = fs.readdirSync(path.join(ROOT, "tests/specs")).map((f) => `tests/specs/${f}`)
    .filter((f) => isMegaSweepSpec(f));
  assert.equal(isMegaSweepSpec("tests/manual/material-shimmer.spec.js"), true,
    "material-shimmer is a manual opt-in mega-sweep spec");
  assert.equal(isMegaSweepSpec("tests/specs/terrain-over-road.spec.js"), false);
  for (const mega of megas) {
    const cut = fit([mega], 30, { rank: () => 0, db: EMPTY });
    const jobs = shards(cut, EMPTY).filter((j) => j.specs.split(" ").includes(mega));
    assert.ok(jobs.every((j) => j.specs === mega), `${mega} must run alone`);
  }
});

test("measured solo-class specs share an over-budget leg, never a Chromium; unmeasured ones stay solo (#6557 P6)", () => {
  const megas = fs.readdirSync(path.join(ROOT, "tests/specs")).map((f) => `tests/specs/${f}`)
    .filter((f) => isMegaSweepSpec(f) && !/menu-baseline/.test(f) && !FAT_UI_SPEC.test(f)).slice(0, 4);
  assert.equal(megas.length, 4, "fixture: four solo-class specs");
  // Measured at 40 s a spec: one leg's worth together, far under TARGET_SHARD_SEC.
  const row = (f) => ({ s: [1, 2, 3].map((i) => [`2026-11-2${i}T00:00:00Z`, "llvmpipe", 40, declaredTests(f)]) });
  const db = { specs: Object.fromEntries(megas.map((f) => [f, row(f)])) };
  const cut = fit(megas, 30, { rank: () => 0, db });
  const jobs = shards(cut, db).filter((j) => j.specs.split(" ").some((f) => megas.includes(f)));
  const carried = jobs.flatMap((j) => j.specs.split(" ")).filter((f) => megas.includes(f));
  // A mega with a VM twin is covered on the node gate and is in no leg either way.
  const planned = [...cut.selected, ...cut.oversize, ...cut.overflow, ...cut.overBudgetRun].map((x) => x.file).filter((f) => megas.includes(f));
  assert.ok(planned.length >= 2, `fixture: at least two megas reach the plan (${planned.join(", ")})`);
  assert.deepEqual([...carried].sort(), [...planned].sort(), "every planned measured mega still runs, exactly once");
  assert.ok(jobs.length < planned.length, `measured megas pack (${jobs.map((j) => j.specs).join(" | ")})`);
  for (const j of jobs) {
    assert.equal(j.name.replace(/\d+$/, ""), "overbudget-", `${j.name}: a packed mega rides the over-budget pool, never a budgeted selected-<i>`);
    assert.equal(j.shard, "", "a packed leg carries no --shard");
    assert.ok(j.timeout === shardCapMin(j.sec, j.perTest, MAX_SELECTED_JOB_MIN), "the declared per-test figure still prices the cap");
    // run-playwright peels each into its own process: the leg shares a runner, not a Chromium.
    const { mega, peeled } = partitionMegaSweepArgs(j.specs.split(" "));
    if (j.specs.split(" ").length > 1) assert.ok(peeled && mega.length === j.specs.split(" ").filter((f) => megas.includes(f)).length,
      `${j.name}: every mega in a shared leg is peeled into its own Playwright process`);
  }
  // Unmeasured, the declaration stands: each alone (the fallback rate is a guess, 8-38 s on paper, minutes on a runner).
  const blind = shards(fit(megas, 30, { rank: () => 0, db: EMPTY }), EMPTY).filter((j) => j.specs.split(" ").some((f) => megas.includes(f)));
  assert.ok(blind.length > 0 && blind.every((j) => megas.includes(j.specs)), "an unmeasured mega never shares a job");
});

test("partitionMegaSweepArgs peels terrain-over-road out of a packed circuits argv", () => {
  // browser-group.yml shards the whole circuits group with Playwright --shard;
  // without this peel the mega-sweep shares a Chromium with qatar-foundation
  // (run 36911235525). Helpers live next to SOLO_OWN_TIMEOUT_SEC so both gates
  // use the same threshold. props-over-road left the mega set on 2026-09-30
  // (PR #576: one test per circuit at 120 s) — it must NOT peel.
  const props = "tests/specs/props-over-road.spec.js";
  const terrain = "tests/specs/terrain-over-road.spec.js";
  const shimmer = "tests/manual/material-shimmer.spec.js";
  const qatar = "tests/specs/circuit-foundation.spec.js";   // qatar's foundation case lives here (TK2-17)
  assert.equal(isMegaSweepSpec(props), false,
    "props-over-road is under the selected gate; peel must not isolate it");
  assert.equal(isMegaSweepSpec(terrain), false,
    "terrain-over-road is a per-circuit 180 s walk, under the mega threshold");
  assert.equal(isMegaSweepSpec(shimmer), true);
  assert.equal(isMegaSweepSpec(qatar), false);
  assert.equal(isMegaSweepSpec("tests/specs/*-foundation.spec.js"), false);

  const packed = ["--timeout=900000", "--shard=2/4", "--workers=1", props, qatar, shimmer];
  const { mega: peeled, rest, peeled: did } = partitionMegaSweepArgs(packed);
  assert.equal(did, true);
  assert.deepEqual(peeled, [shimmer]);
  assert.deepEqual(rest, ["--timeout=900000", "--shard=2/4", "--workers=1", props, qatar]);
  assert.deepEqual(playwrightShard(packed), { index: 2, total: 4 });
  assert.deepEqual(megasForThisShard(packed, [shimmer]), [], "a lone mega lands on shard 1; shard 2 must not re-run it");
  assert.deepEqual(megasForThisShard(["--shard=1/4", shimmer, qatar], [shimmer]), [shimmer]);
  assert.deepEqual(megasForThisShard([shimmer, qatar], [shimmer]), [shimmer], "unsharded runs megas once");
  assert.deepEqual(megaSoloFlags(packed), ["--timeout=900000", "--workers=1"]);
});

test("megaSoloFlags keeps separate flag/value pairs after dropping --shard", () => {
  // Space-form values must survive peel; equals-form stays a single token.
  const aero = "tests/specs/aero-zones.spec.js";
  assert.deepEqual(
    megaSoloFlags(["--workers=1", "--grep-invert", "x", "--shard=2/4", aero]),
    ["--workers=1", "--grep-invert", "x"],
  );
  assert.deepEqual(
    megaSoloFlags(["--shard", "1/3", "--retries", "0", "--timeout=180000"]),
    ["--retries", "0", "--timeout=180000"],
  );
});

test("megaSoloFlags does not consume specs after boolean or bare optional flags", () => {
  const spec = "tests/specs/aero-zones.spec.js";
  for (const flag of ["--headed", "--debug", "--list", "-x", "--fully-parallel"]) {
    assert.deepEqual(megaSoloFlags([flag, spec, "--shard=1/2"]), [flag]);
  }
  assert.deepEqual(megaSoloFlags(["--debug", "cli", spec]), ["--debug", "cli"]);
  assert.deepEqual(megaSoloFlags(["-u", "changed", spec]), ["-u", "changed"]);
});

test("megaSoloFlags retains declared option values and drops positionals", () => {
  const spec = "tests/specs/aero-zones.spec.js";
  assert.deepEqual(
    megaSoloFlags([spec, "-c", "playwright.config.js", "-g", "race", "-G", "skip", "-j", "2", spec]),
    ["-c", "playwright.config.js", "-g", "race", "-G", "skip", "-j", "2"],
  );
  assert.deepEqual(
    megaSoloFlags(["--grep-invert", "x", "--workers=1", "--shard", "1/3", spec, "--timeout=180000"]),
    ["--grep-invert", "x", "--workers=1", "--timeout=180000"],
  );
  assert.deepEqual(megaSoloFlags(["--headed", "--", spec, "--list"]), ["--headed"]);
});

test("solo oversize mega keeps --shard (selected gate does not peel itself)", () => {
  // PR #1113 / #1109: select-specs already shards tlx-probes 1/3. Peeling the
  // lone file dropped --shard (megaSoloFlags) and ran all 17 tests on shard 1
  // inside a 6 min cap billed for 6; shards 2/3 exited green with no tests.
  const tlx = "tests/specs/tlx-probes.spec.js";
  assert.equal(isMegaSweepSpec(tlx), true, "tlx-probes test.slow() is mega-class");
  const solo = [tlx, "--retries=0", "--timeout=180000", "--max-failures=3", "--shard=1/3"];
  const { mega, rest, peeled } = partitionMegaSweepArgs(solo);
  assert.equal(peeled, false);
  assert.deepEqual(mega, []);
  assert.deepEqual(rest, solo);
  assert.deepEqual(playwrightShard(solo), { index: 1, total: 3 });
});

test("shardCapMin leaves wrap-up room after Mesa setup", () => {
  // PR #1109 image-grade-visual 1of2: 5 tests billed ~265 s → used to cap at
  // 8 min; 5/5 passed in 379 s after 113 s Mesa, then the kill hit upload.
  // Since R3-CI-HEALTH-6: 2 x work + one 180 s timeout + setup 3 + wrap 2.
  assert.equal(shardCapMin(265), MAX_SELECTED_JOB_MIN);
  assert.equal(shardCapMin(163), 2 * 3 + 3 + 3 + 2);
  assert.equal(shardCapMin(1), 2 + 3 + 3 + 2);
  assert.ok(shardCapMin(1) >= 6, "the floor stays");
});

test("a leg packed to TARGET_SHARD_SEC gets a cap of 2x its work + setup + wrap (R3-CI-HEALTH-6)", () => {
  // Ship 37996125261 selected-5 (104 tests) and 38020479662 selected-2 (87):
  // killed at the 10 min cap after `+ pass 101/104` / `+ pass 85/87`, 0
  // failed — 561 s of passing tests in a leg billed ~360 s, a 1.6x cap. The
  // comment promised 2x; the formula added a flat 5 min.
  const fullLeg = shardCapMin(TARGET_SHARD_SEC);
  const workMin = Math.ceil(TARGET_SHARD_SEC / 60);
  assert.ok(fullLeg >= 2 * workMin + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN,
    `a full leg (${TARGET_SHARD_SEC} s) is capped at ${fullLeg} min — under 2 x ${workMin} + ${SELECTED_SETUP_MIN} + ${SELECTED_WRAP_MIN}`);
  assert.ok(fullLeg >= 561 / 60 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN, "the measured 561 s passing leg fits with its setup");
  // Every leg the planner can emit at the gate's own timeout keeps that 2x.
  for (const sec of [1, 60, 120, 200, 300, TARGET_SHARD_SEC]) {
    const cap = shardCapMin(sec);
    assert.ok(cap >= 2 * Math.ceil(sec / 60) + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN, `${sec} s -> ${cap} min`);
    assert.ok(cap <= MAX_SELECTED_JOB_MIN);
  }
  // A shorter leg also keeps one whole per-test timeout of headroom, so one
  // hung test fails by its own timeout rather than the job's kill.
  assert.ok(shardCapMin(120) >= 2 * 2 + Math.ceil(SELECTED_GATE.perTestTimeoutSec / 60) + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN);
  // A retry (a quarantined spec's leg) buys one more timeout of headroom.
  assert.ok(shardCapMin(60, 180, MAX_SELECTED_JOB_MIN, 1) > shardCapMin(60, 180, MAX_SELECTED_JOB_MIN, 0));
});

test("declared-slow specs are split by MEASURED time, not 8 tests a leg: the 22-of-30-legs-under-2-min plan (R3-CI-HEALTH-3)", () => {
  // Ship run 38041862767's oversize legs, from its select log: new-hooks 7 x
  // ~46 s, terrain-over-road 7 x ~118 s, ui-scale 3 x ~75 s, menu-keyboard
  // 3 x ~50 s — 20 jobs, 18 of them expecting under 2 min, because each spec
  // DECLARES >= the gate's 180 s a test and MAX_TESTS_PER_JOB cut it by count
  // (20 of the run's 30 legs ran < 2 min of tests; ~0.55 min setup each).
  // Measured per-test rates from that log (expected s / tests per leg).
  const rate = { "tests/specs/new-hooks.spec.js": 46 / 8, "tests/specs/terrain-over-road.spec.js": 118 / 8,
    "tests/specs/ui-scale.spec.js": 75 / 7, "tests/specs/menu-keyboard.spec.js": 50 / 7 };
  const files = Object.keys(rate);
  const db = { specs: Object.fromEntries(files.map((f) => [f,
    { s: [1, 2, 3].map((i) => [`2026-10-0${i}T00:00:00Z`, "llvmpipe", rate[f] * declaredTests(f), declaredTests(f)]) }])) };
  const rows = files.map((f) => ({ file: f, tests: declaredTests(f), ownTimeoutSec: maxDeclaredTimeout(f) / 1000 }));
  for (const r of rows) assert.ok(r.ownTimeoutSec >= SELECTED_GATE.perTestTimeoutSec, `${r.file} must still declare >= the gate (${r.ownTimeoutSec} s)`);
  // The count rule, as it was: max(ceil(sec / target), ceil(tests / 8)) legs each.
  const before = rows.flatMap((r) => {
    const sec = expectedSec(r, db), n = Math.max(Math.ceil(sec / TARGET_SHARD_SEC), Math.ceil(r.tests / MAX_TESTS_PER_JOB));
    return Array.from({ length: n }, () => sec / n);
  });
  const plan = shards({ selected: [], oversize: rows }, db, new Set());
  const after = plan.filter((j) => files.some((f) => j.specs.split(" ").includes(f)));
  assert.ok(before.length >= 18, `the count rule's plan: ${before.length} legs`);
  assert.ok(after.length * 2 <= before.length, `measured time must at least halve the legs: ${before.length} -> ${after.length} (${after.map((j) => `${j.name}:${j.sec}s`).join(", ")})`);
  assert.ok(after.filter((j) => j.sec < 120).length < before.filter((s) => s < 120).length,
    "fewer legs that pay setup and a queue slot for under 2 min of tests");
  // Every spec still runs whole: the pieces of a split carry --shard i/n.
  for (const f of files) {
    const legs = after.filter((j) => j.specs.split(" ").includes(f));
    assert.ok(legs.length >= 1, `${f} runs`);
    if (legs.length > 1) assert.ok(legs.every((j) => j.specs === f && new RegExp(`^\\d+/${legs.length}$`).test(j.shard)), `${f} split as --shard i/${legs.length}`);
  }
  // BOUNDED BY THE PER-TEST TIMEOUT: no leg expects more than the target, and
  // each leg's cap still holds 2x its work plus one of its spec's declared
  // timeouts, where the ceiling allows one.
  assert.ok(after.every((j) => j.sec <= TARGET_SHARD_SEC), "no leg over the target");
  for (const j of after) {
    const need = 2 * Math.ceil(j.sec / 60) + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN;
    assert.ok(j.timeout >= need, `${j.name}: cap ${j.timeout} < 2x work + setup (${need})`);
    if (need + Math.ceil(j.perTest / 60) <= MAX_SELECTED_JOB_MIN) assert.ok(j.timeout >= need + Math.ceil(j.perTest / 60), `${j.name}: no timeout headroom`);
  }
  // UNMEASURED, the count rule stands: a fallback rate is a guess, and the
  // declared timeout is the only signal of what the spec costs.
  const blind = shards({ selected: [], oversize: rows.filter((r) => r.file.includes("new-hooks")) }, EMPTY, new Set());
  assert.equal(blind.length, Math.max(Math.ceil(expectedSec(rows[0], EMPTY) / TARGET_SHARD_SEC), Math.ceil(rows[0].tests / MAX_TESTS_PER_JOB)));
});

test("the browser legs do not wait on the guards aggregator, and a guards red still fails the run (R3-CI-HEALTH-2)", () => {
  // Ship run 38041862767: the legs started at 11.3 min behind the 30 s
  // aggregator's own queue trip instead of ~2; in the 07:59Z burst that trip
  // alone queued 26-37 min. The verdict jobs keep the edge.
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const job = (name) => (yml.split(`\n  ${name}:\n`)[1] || "").split(/^  [a-z][\w-]*:$/m)[0];
  const needsOf = (name) => {
    const body = job(name);
    const inline = body.match(/^    needs: \[([^\]]*)\]$/m);
    if (inline) return inline[1].split(",").map((x) => x.trim());
    const list = body.match(/^    needs:\n((?:      - [\w-]+\n)+)/m);
    return list ? list[1].trim().split("\n").map((l) => l.replace(/^\s*- /, "")) : [];
  };
  assert.deepEqual(needsOf("selected"), ["select"], "the matrix starts as soon as the plan exists");
  assert.doesNotMatch(job("selected").match(/^    if: .*$/m)?.[0] || "", /needs\.guards/, "its if: must not read a job it does not need");
  for (const j of ["selected-verdict", "ci-verdict"]) assert.ok(needsOf(j).includes("guards"), `${j} must still need guards`);
  const verdictSrc = fs.readFileSync(path.join(ROOT, "tools/ci/selected-gate-verdict.mjs"), "utf8");
  assert.match(verdictSrc, /if \(guards !== "success" && guards !== "skipped"\)/, "selected-verdict reds on a guards red");
  assert.match(job("selected-verdict"), /GUARDS: \$\{\{ needs\.guards\.result \}\}/);
});

test("run-playwright keeps native --shard for megas-only oversize jobs (PR #1110)", () => {
  // select-specs shards() emits oversize-tlx-probes-1of3 with --shard=1/3 and a
  // 6 min kill timer sized for ~1/3 of the file. partitionMegaSweepArgs no longer
  // peels a lone mega (#1113); run-playwright still guards peeled megas-only + shard.
  const runner = fs.readFileSync(path.join(ROOT, "tools/ci/run-playwright.mjs"), "utf8");
  assert.match(runner, /playwrightShard/, "imports the shard parser");
  assert.match(runner, /megas-only \+ --shard/, "names the oversize exception");
  assert.match(runner, /skip megaShardPlan/, "does not re-home a planned count shard");
  const tlx = "tests/specs/tlx-probes.spec.js";
  assert.equal(isMegaSweepSpec(tlx), true, "tlx-probes still peels when packed with siblings");
  const alone = ["--timeout=180000", "--shard=1/3", "--workers=1", tlx];
  const soloPart = partitionMegaSweepArgs(alone);
  assert.equal(soloPart.peeled, false, "lone oversize job keeps native --shard in argv (PR #1113/#1109)");
  assert.deepEqual(soloPart.rest, alone);
  assert.deepEqual(playwrightShard(alone), { index: 1, total: 3 });
  // Packed with a sibling: peel stays the packed-group path (megaShardPlan).
  const packed = ["--shard=2/4", "tests/specs/circuit-foundation.spec.js", tlx];
  const p = partitionMegaSweepArgs(packed);
  assert.deepEqual(p.mega, [tlx]);
  assert.ok(p.rest.some((a) => a.includes("circuit-foundation")), "sibling stays on the shared shard");
});

test("mega solos spread across shards longest-first, each on exactly one shard (T1)", () => {
  // modes nightly 2026-10-04 (run 37195789273): career AND quali solo on shard
  // 1 = 1827 s against 185/276/410 s on shards 2-4.
  const db = { specs: {} };   // constant-rate fallback: expected = declared tests x 7.5 s
  const megas = fs.readdirSync(path.join(ROOT, "tests/specs")).map((f) => `tests/specs/${f}`)
    .filter((f) => isMegaSweepSpec(f)).sort();
  assert.ok(megas.length >= 1, `need at least one mega to spread, found ${megas.length}`);
  for (const total of [1, 2, 4]) {
    const plan = megaShardPlan(megas, total, db);
    const owners = [];
    for (let i = 1; i <= total; i++) owners.push(...megasForThisShard([`--shard=${i}/${total}`], megas, db));
    assert.deepEqual(owners.sort(), megas, `${total} shards: every mega runs exactly once`);
    for (const shard of plan.values()) assert.ok(shard >= 1 && shard <= total);
    // Deterministic: a reversed input list gives the same plan.
    assert.deepEqual([...megaShardPlan([...megas].reverse(), total, db)].sort(), [...plan].sort());
  }
  const career = "tests/specs/career.spec.js", quali = "tests/specs/quali.spec.js";
  if (isMegaSweepSpec(career) && isMegaSweepSpec(quali)) {
    const plan = megaShardPlan([career, quali], 4, db);
    assert.equal(plan.get(career), 1, "the longest mega takes shard 1");
    assert.notEqual(plan.get(quali), plan.get(career), "the modes megas no longer share a runner");
  }
  // Load beats count: one long mega against two short ones on 2 shards.
  const ranked = megas.map((f) => [f, declaredTests(f) || 1]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const plan2 = megaShardPlan(megas, 2, db);
  assert.equal(plan2.get(ranked[0][0]), 1);
  const load = [0, 0];
  for (const [f, n] of ranked) load[plan2.get(f) - 1] += n;
  assert.ok(Math.max(...load) - Math.min(...load) <= ranked[0][1], `LPT bound: ${load}`);
  // The runner consumes the plan, not the old shard-1 rule.
  const runner = fs.readFileSync(path.join(ROOT, "tools/ci/run-playwright.mjs"), "utf8");
  assert.match(runner, /megasForThisShard\(args, mega\)/);
  assert.match(runner, /for \(const spec of megaHere\)/);
});

test("impact-map narrow pins elevate garage livery witness specs for GLX/pack edits (#3601)", () => {
  const witness = [
    "tests/specs/garage-livery-churn.spec.js",
    "tests/specs/parts-livery-zones.spec.js",
    "tests/specs/parts-livery-designs.spec.js",
  ];
  for (const file of ["js/render/glx/soft.js", "js/render/glx/glx.js", "js/render/shared/assets.js"]) {
    assert.deepEqual(specsAffectedByImpact([file]).sort(), witness.sort(), file);
  }
  const plan = select(null, DEFAULT_BUDGET_MIN, { files: ["js/render/glx/glx.js"], readyPr: true });
  const scheduled = new Set(plan.shards.flatMap((shard) => shard.specs.split(" ")));
  for (const spec of witness) assert.ok(scheduled.has(spec), `${spec} must have an execution shard`);
});

test("authored pins survive missing, stale and invalid generated reports", (t) => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const root = fs.mkdtempSync(path.join(ROOT, "scratch", "impact-pins-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.posix.join("js", "changed.js");
  const spec = path.posix.join("tests/specs", "impact-probe.spec.js");
  const write = (rel, text) => {
    const filename = path.join(root, rel);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, text);
  };
  const fragment = path.posix.join("tests/data/impact-map.d", "probe.json");
  const unit = path.posix.join("tests/unit", "impact-probe.test.mjs");
  write(spec, "");
  write(fragment, JSON.stringify({ pins: { [source]: { narrow: [spec, unit] } } }));
  assert.deepEqual(specsAffectedByImpact([source], root), [spec]);
  const report = "tests/data/impact-map.json";
  write(report, JSON.stringify({ narrowOnly: true, map: {} }));
  assert.deepEqual(specsAffectedByImpact([source], root), [spec]);
  write(report, "invalid JSON");
  assert.deepEqual(specsAffectedByImpact([source], root), [spec]);

  write(fragment, JSON.stringify({ [source]: { narrow: spec } }));
  assert.throws(() => specsAffectedByImpact([source], root), /invalid impact pins.*probe\.json/);
  fs.rmSync(path.join(root, spec));
  write(fragment, JSON.stringify({ [source]: { narrow: [spec] } }));
  assert.throws(() => specsAffectedByImpact([source], root), /missing or invalid browser spec/);
});

test("SOURCE_AFFECTED elevates career.spec.js when career-ui or career-backup changes", () => {
  // PR #611: modes-group routing alone left career.spec.js in overBudgetSpecs
  // (declares 540 s), so EXPORT/IMPORT reusing .cr-slot-del shipped green.
  const career = [
    "tests/specs/career.spec.js",
    "tests/specs/career-season.spec.js",
    "tests/specs/career-hub.spec.js",
  ];
  assert.ok(SOURCE_AFFECTED.some(([re, spec]) =>
    re.test("js/career/career-ui.js") && re.test("js/career/career-backup.js") && spec === career[0]));
  assert.deepEqual(specsAffectedBySource(["js/career/career-ui.js"]).sort(), [...career].sort());
  assert.deepEqual(specsAffectedBySource(["js/career/career-backup.js"]).sort(), [...career].sort());
  assert.deepEqual(specsAffectedBySource(["js/career/career.js"]), ["tests/specs/persistence-dom.spec.js"],
    "career.js pins only the save round trip (#7507), never the career-ui specs");
  const over = career[0];
  // Rank 2 (import / foundation / SOURCE_AFFECTED) must put it in oversize.
  const pinned = fit([over], 30, { rank: (f) => (f === over ? 2 : 3), db: EMPTY });
  assert.deepEqual(pinned.oversize.map((s) => s.file), [over],
    "SOURCE_AFFECTED rank runs the over-budget career.spec as oversize");
  assert.equal(pinned.overBudgetSpecs.length, 0);
});

test("#15330: the files that draw SELECT's circuit outline select menu-baseline; other js/track/ files do not", () => {
  const spec = "tests/specs/menu-baseline.spec.js";
  const onLeg = (f) => shards(select("HEAD", DEFAULT_BUDGET_MIN, { files: [f] })).some((j) => j.specs.split(" ").includes(spec));
  for (const f of ["js/ui/select-screen.js", "js/ui/track-maps.js", "js/track/tracks.js", "js/track/build-client.js",
    "js/track/build-worker.js", "js/track/core/def.js", "js/track/core/spline.js"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.equal(onLeg(f), true, `${f}: menu-baseline is on a CI leg`);
  }
  for (const f of ["js/track/core/pit.js", "js/track/core/mesh.js", "js/ui/hud-minimap.js"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.equal(onLeg(f), false, `${f} draws no menu outline`);
  }
});

test("#15329: every menu-baseline golden and the circuit SELECT opens on select menu-baseline; other circuits do not", () => {
  const spec = "tests/specs/menu-baseline.spec.js";
  const dir = `${spec}-snapshots`;
  const onLeg = (f) => shards(select("HEAD", DEFAULT_BUDGET_MIN, { files: [f], readyPr: true })).some((j) => j.specs.split(" ").includes(spec));
  const goldens = fs.readdirSync(path.join(ROOT, dir)).map((f) => `${dir}/${f}`);
  assert.ok(goldens.length >= 6, `only ${goldens.length} goldens found`);
  for (const f of [...goldens, "js/circuits/bahrain.js", "js/track/tracks.js"]) {
    assert.equal(onLeg(f), true, `${f}: menu-baseline is on a CI leg`);
  }
  for (const f of ["js/circuits/spa.js", "js/circuits/scenery/bahrain.js", "tests/data/landmarks/bahrain.json"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.equal(specsAffectedBySource([f]).includes(spec), false, `${f} does not feed the goldens' outline`);
  }
});

test("#15737: the files that write the garage goldens' text select menu-baseline; the 3D bay files do not", () => {
  const spec = "tests/specs/menu-baseline.spec.js";
  const onLeg = (f) => shards(select("HEAD", DEFAULT_BUDGET_MIN, { files: [f], readyPr: true })).some((j) => j.specs.split(" ").includes(spec));
  for (const f of ["js/car/parts.js", "js/garage/setup-sheet.js", "js/garage/setup-camera.js", "js/garage/experience.js",
    "js/data/teams.js", "js/data/garage-defaults.js", "js/ui/scroll-fade.js", "car-studio/garage.mjs"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.equal(onLeg(f), true, `${f}: menu-baseline is on a CI leg`);
  }
  // The spec hides the canvas, so what only draws the car or the bay cannot move a golden.
  for (const f of ["js/car/car-mesh.js", "js/garage/scene.js", "js/garage/garage-data.js"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
    assert.equal(specsAffectedBySource([f]).includes(spec), false, `${f} draws only on the hidden canvas`);
  }
});

test("#14322: loading-screen.js and loading-card.js each select garage-out-before-card", () => {
  const spec = "tests/specs/garage-out-before-card.spec.js";
  const ui = (f) => specsAffectedBySource(["js/ui/" + f]);
  assert.deepEqual(ui("loading-screen.js").sort(),
    [spec, ...["quali", "real-race", "steering"].map((s) => `tests/specs/${s}.spec.js`)].sort());
  assert.deepEqual(ui("loading-card.js"), [spec], "the card takes this spec only, not the three launch specs");
  assert.equal(ui("scale.js").includes(spec), false, "an unrelated js/ui/ file does not select it");
});

test("a spec this tool cannot READ is reported, never silently dropped", () => {
  // It used to `continue` into no bucket at all, in a file whose entire
  // contract is that nothing leaves the selection unaccounted for. Reachable
  // by any missing or renamed path — found by handing fit() a spec that does
  // not exist and watching it vanish from every list in the result.
  // BUILT, not written as a literal: docs-integrity.test.mjs scans source for
  // path-shaped tokens and fails on any that does not exist — correctly, and a
  // deliberately-absent path is exactly the case it cannot tell from a typo.
  const ghost = ["tests", "specs", "no-such-spec.spec.js"].join("/");
  assert.ok(!fs.existsSync(path.join(ROOT, ghost)), "the point of this test is that it is absent");
  const r = fit([ghost], 60, { rank: () => 3 });
  assert.deepEqual(r.unreadable.map((s) => s.file), [ghost]);
  for (const k of ["selected", "skipped", "unreachable", "oversize", "overBudgetRun", "overBudgetSpecs"]) {
    assert.equal((r[k] || []).length, 0, `${k} must not claim a spec that could not be read`);
  }
});

test("full HUD leg has its modeled timeout margin through artifact cleanup", () => {
  // CI38623761327:46 assertions passed, then the18min job cap cancelled cleanup.
  const file = "tests/specs/hud-layout.spec.js";
  const [job] = shards(fit([file], 30, { rank: () => 0, db: EMPTY }), EMPTY)
    .filter((j) => j.specs.includes(file));
  const modeled = 2 * Math.ceil(job.sec / 60) + Math.ceil(job.perTest / 60)
    + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN;
  assert.ok(job.timeout >= modeled,
    `HUD job requires ${modeled}min for work/timeout/setup/wrap, got ${job.timeout}`);
  assert.ok(job.timeout * 60 > job.sec + (SELECTED_SETUP_MIN + SELECTED_WRAP_MIN) * 60,
    "setup and artifact cleanup cannot consume the test work budget");
});

test("career / hud-layout run as ≥2 native --shard pieces of ONE worker each (never two workers on one runner)", () => {
  // 2026-10-15: the two-worker leg starved its own boots on a 2-vCPU llvmpipe
  // runner (Pages 38695272346 oversize-career: no __apex in 45 s while the
  // sibling worker ran three track builds; 36/37 passed, siblings green).
  // Two workers per leg, billed at FAT_UI_SEC_PER_TEST (PR #1075 37446472987).
  // ONE leg while it fits; C4 (2026-10-14): ship 38525816649's
  // oversize-hud-layout billed 945 s under the 18 min ceiling and was killed
  // at 39/42 with 0 failed — expected work + setup + wrap-up (15.75 + 3 + 2)
  // could never fit. Such a leg is cut into native --shard=i/n pieces (the
  // config is fullyParallel, so Playwright shards by test); the Pages
  // 37420997285 career-1of5 pile-up was run-playwright's mega peel dropping
  // --shard (its 4of5 log: "peeled 1 mega-sweep spec(s)"), fixed by #1113.
  const files = [
    "tests/specs/career.spec.js",
    "tests/specs/career-season.spec.js",
    "tests/specs/career-hub.spec.js",
    "tests/specs/hud-layout.spec.js",
  ];
  for (const f of files) {
    const n = declaredTests(f);
    assert.ok(n >= 1, `${f} has tests`);
    // An EMPTY quarantine: this pins the piece geometry. A quarantined spec's
    // legs add one retry (and its cap); flaky-quarantine.test.mjs pins that.
    const jobs = shards(fit([f], 30, { rank: () => 0, db: EMPTY }), EMPTY, new Set())
      .filter((j) => j.specs.includes(f));
    assert.ok(jobs.length >= 1, `${f} runs`);
    const billed = jobs.reduce((t, j) => t + j.sec, 0);
    assert.ok(billed >= n * FAT_UI_SEC_PER_TEST - jobs.length,
      `${f} billed ${billed}s must floor at ~${FAT_UI_SEC_PER_TEST}s/test (PR #1075 37446472987), one worker`);
    const minPieces = f.endsWith("hud-layout.spec.js") ? HUD_LAYOUT_MIN_PIECES : FAT_UI_MIN_PIECES;
    assert.ok(jobs.length >= minPieces, `${f} runs as at least ${minPieces} pieces (${jobs.length})`);
    assert.deepEqual(jobs.map((j) => j.shard), jobs.map((_, i) => `${i + 1}/${jobs.length}`), `${f} pieces are native shards`);
    for (const j of jobs) {
      assert.equal(j.workers, 1, `${f} runs ONE worker per piece: two Chromiums starve each other on a 2-vCPU runner`);
      assert.equal(j.specs, f, `${f} never shares a leg`);
      assert.equal(j.timeout, shardCapMin(j.sec, j.perTest, FAT_UI_SELECTED_JOB_MIN),
        `${f} kill timer must use the fat-UI ceiling`);
      assert.ok(j.timeout <= FAT_UI_SELECTED_JOB_MIN, `${f} job cap ${j.timeout} exceeds ${FAT_UI_SELECTED_JOB_MIN}`);
      assert.ok(j.sec / 60 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN <= j.timeout,
        `${j.name}: ${j.sec}s of work + setup + wrap-up must fit its ${j.timeout} min cap`);
    }
    // Exactly the pieces the cap needs, never fewer than the file's floor
    // (one worker each, so the whole spec is billed at FAT_UI_SEC_PER_TEST).
    assert.equal(jobs.length, Math.max(minPieces, piecesToFitCap(n * FAT_UI_SEC_PER_TEST, n, FAT_UI_SELECTED_JOB_MIN)),
      `${f}: no more pieces than the cap needs, and never fewer than ${minPieces}`);
  }
  const terrain = "tests/specs/terrain-over-road.spec.js";
  const tJobs = shards(fit([terrain], 30, { rank: () => 0, db: EMPTY }), EMPTY)
    .filter((j) => j.specs.includes(terrain));
  assert.ok(tJobs.length >= 1, "terrain-over-road must run");
  assert.ok(tJobs.every((j) => j.timeout <= MAX_SELECTED_JOB_MIN),
    `terrain job cap ${tJobs.map((j) => j.timeout)} exceeds ${MAX_SELECTED_JOB_MIN}`);
});

test("C4: a fat-UI leg that cannot fit its cap splits into more native --shard pieces; one that fits stays at its file floor", () => {
  // Ship 38525816649 / 38522250272: oversize-hud-layout expected 945 / 923 s
  // and was killed by the then-18 min job cap (39/42 and still running, 0
  // failed); the verdict then read "left no junit". ff0e80e9d later raised
  // FAT_UI_SELECTED_JOB_MIN so that measured leg now fits ONE leg; the split
  // must still engage for any fat leg whose work + setup + wrap-up exceeds
  // whatever the cap is. Both halves are planned from a measured history.
  const hud = "tests/specs/hud-layout.spec.js";
  const n = declaredTests(hud);
  const room = FAT_UI_SELECTED_JOB_MIN - SELECTED_SETUP_MIN - SELECTED_WRAP_MIN;
  const plan = (billedSec) => {
    // One worker per piece bills the measured time as is (it was halved for two workers until 2026-10-15).
    const db = { specs: { [hud]: { s: [1, 2, 3].map((i) => [`2026-10-1${i}T00:00:00Z`, "llvmpipe", billedSec, n]) } } };
    return shards({ selected: [], oversize: [{ file: hud, tests: n, rank: 0 }] }, db, new Set());
  };
  // The measured 945 s leg fits the current cap. hud-layout still gets its
  // HUD_LAYOUT_MIN_PIECES floor (four since 2026-10-24: thirds ran ~10.9 min).
  if (945 / 60 <= room) {
    const one = plan(945);
    assert.equal(one.length, HUD_LAYOUT_MIN_PIECES, `945 s fits ${FAT_UI_SELECTED_JOB_MIN} min with setup and wrap-up: the HUD minimum pieces`);
    assert.deepEqual(one.map((j) => j.shard), one.map((_, i) => `${i + 1}/${one.length}`), "native shards");
  }
  // A leg ~2.2x the room cannot fit: it splits, bills the whole spec, every piece fits.
  const big = Math.round(room * 60 * 2.2);
  const jobs = plan(big);
  const total = jobs.reduce((t, j) => t + j.sec, 0);
  assert.ok(total >= big - jobs.length, `the plan still bills the whole spec (${total}s of ${big}s)`);
  assert.ok(jobs.length >= 2, `a ${big} s fat leg cannot fit ${FAT_UI_SELECTED_JOB_MIN} min with setup and wrap-up: ${jobs.length} leg(s)`);
  assert.equal(jobs.length, Math.max(HUD_LAYOUT_MIN_PIECES, piecesToFitCap(big, n, FAT_UI_SELECTED_JOB_MIN)), "no more pieces than the cap needs (and never fewer than the HUD minimum");
  for (const j of jobs) {
    assert.ok(Math.ceil(j.sec / 60) + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN <= j.timeout, `${j.name}: ${j.sec}s + setup + wrap > ${j.timeout} min`);
    assert.ok(j.timeout <= FAT_UI_SELECTED_JOB_MIN, `${j.name}: cap ${j.timeout} above the fat-UI ceiling`);
    assert.match(j.shard, /^\d+\/\d+$/, "a native Playwright shard, not a re-packed file list");
    assert.equal(j.workers, 1);
  }
  // The packed-leg ceiling is unchanged by this split; only ff0e80e9d moved the fat-UI one.
  assert.equal(MAX_SELECTED_JOB_MIN, 18);
});

test("piecesToFitCap: smallest native split whose work + setup + wrap-up fits the ceiling", () => {
  const room = MAX_SELECTED_JOB_MIN - SELECTED_SETUP_MIN - SELECTED_WRAP_MIN;
  assert.equal(piecesToFitCap(0), 1);
  assert.equal(piecesToFitCap(room * 60), 1, "exactly the room is one leg");
  assert.equal(piecesToFitCap(room * 60 + 1), 2, "one second over is two");
  assert.equal(piecesToFitCap(945), 2, "the measured hud-layout leg");
  assert.equal(piecesToFitCap(3 * room * 60), 3);
  assert.equal(piecesToFitCap(10 * room * 60, 4), 4, "never more pieces than tests (an empty shard runs nothing)");
  assert.equal(piecesToFitCap(945, Infinity, SELECTED_SETUP_MIN + SELECTED_WRAP_MIN), 1, "no room at all: do not divide by zero");
  for (const sec of [1, 300, 777, 945, 2000, 5000]) {
    const k = piecesToFitCap(sec);
    assert.ok(sec / k / 60 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN <= MAX_SELECTED_JOB_MIN, `${sec}s in ${k}`);
    if (k > 1) assert.ok(sec / (k - 1) / 60 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN > MAX_SELECTED_JOB_MIN, `${sec}s: ${k - 1} would fit`);
  }
  // Ordinary (1-worker) legs are already cut at TARGET_SHARD_SEC, inside the room.
  assert.ok(TARGET_SHARD_SEC / 60 <= room, "TARGET_SHARD_SEC legs never need the extra split");
});

test("fit bills each spec at its MEASURED rate, and an unmeasured selection cuts at the fallback", () => {
  // 2026-09-24: the cut counted TESTS against a cap derived from one 79.7 s
  // mean, so the per-spec medians select-budget reports (3+ CI samples) never
  // moved a selection. Synthetic histories pin it. Budgeted specs only: none
  // twinned, fixed-gate or over the per-test gate.
  const specs = ["tests/specs/output-paths.spec.js", "tests/specs/telemetry-compare.spec.js",
                 "tests/specs/assets-api.spec.js"];
  const total = specs.reduce((n, f) => n + declaredTests(f), 0);
  // Holds every spec at 5 s a test, but not at the fallback rate.
  const budget = budgetFor(total * (5 + MEASURED.secPerTest) / 2);
  const flat = fit(specs, budget, { db: EMPTY });
  assert.ok(flat.secSelected <= flat.secFit, "no history: the fallback-rate boundary holds");
  const cheap = at(specs, 5);
  const measured = fit(specs, budget, { db: cheap });
  assert.equal(measured.selected.length, specs.length, "every spec at 5 s a test fits");
  assert.ok(measured.selected.length > flat.selected.length, "the measured rate must change the cut, or it is decoration");
  assert.ok(measured.secSelected <= measured.secFit, `${measured.secSelected} s billed into ${measured.secFit} s`);
  // Two samples are not a median: below MIN_SAMPLES the fallback stands.
  const thin = { specs: Object.fromEntries(Object.entries(cheap.specs).map(([f, v]) => [f, { s: v.s.slice(0, 2) }])) };
  assert.deepEqual(fit(specs, budget, { db: thin }).selected.map((s) => s.file), flat.selected.map((s) => s.file));
  // A local sample never sets a CI budget.
  const local = { specs: Object.fromEntries(Object.entries(cheap.specs).map(([f, v]) => [f, { s: v.s.map((x) => [x[0], "local", x[2], x[3]]) }])) };
  assert.deepEqual(fit(specs, budget, { db: local }).selected.map((s) => s.file), flat.selected.map((s) => s.file));
  // The job's kill timer is derived from what it expects to spend.
  const plan = shards({ ...measured, oversize: [] }, cheap);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].timeout, shardCapMin(plan[0].sec));
  assert.equal(plan[0].sec, Math.round(expectedSec({ file: specs[0], tests: 0 }, cheap)
    + specs.reduce((n, f) => n + expectedSec({ file: f, tests: declaredTests(f) }, cheap), 0)));
});

/* THE CIRCUIT LANE (2026-09-29). Most branches racing for the 20 runner slots
 * on 2026-09-29 touched one circuit each; the routing ran every circuit's
 * specs and excluded the one about the circuit that changed. */
test("a circuit-only diff names its circuits; anything else leaves the fleet on", () => {
  const imola = circuitsTouched(["js/circuits/scenery/imola.js", "js/circuits/imola.js",
    "docs/tracks/imola.md", "tests/unit/scenery-api-contract.test.mjs"], null);
  assert.deepEqual(imola.ids, ["imola"]);
  assert.equal(imola.scoped, true, "prose and node unit files cannot change what a circuit spec sees");
  const two = circuitsTouched(["js/circuits/monza.js", "js/circuits/scenery/spa.js"], null);
  assert.deepEqual(two.ids, ["monza", "spa"]);
  assert.equal(two.scoped, true);
  const engine = circuitsTouched(["js/circuits/monza.js", "js/track/tracks.js"], null);
  assert.equal(engine.scoped, false, "an engine edit reaches every circuit");
  assert.deepEqual(engine.ids, ["monza"], "…but the touched circuit is still named (its foundation spec runs)");
  for (const f of CIRCUIT_FILTERED_TESTS) {
    assert.equal(circuitsTouched(["js/circuits/monza.js", f], null).scoped, false,
      `editing ${f} edits the per-circuit loop itself, so it must run whole`);
  }
  assert.equal(circuitsTouched(["tests/data/scenery-audit-baseline.json"], null).scoped, false,
    "a per-circuit data file the tool cannot diff (no base) is not scoped");
  assert.equal(circuitsTouched([], null).scoped, false, "no change is not a circuit change");
});

test("a circuit landmark registry + its foundation spec stay circuit-scoped (PR #1015)", () => {
  // tests/data/landmarks/<id>.json matches TRACKED (`^tests/data/`) and a
  // *-foundation.spec.js is not CIRCUIT_FILE; without CIRCUIT_LANDMARK /
  // CIRCUIT_FOUNDATION the selected gate treated a Monza-only PR as fleet
  // infra and dropped props-over-road, tracks-walls, and parts-physics.
  const files = [
    "js/circuits/scenery/monza.js",
    "tests/data/landmarks/monza.json",
    "tests/specs/foundation/monza.js",
    "tools/ci/select-specs.mjs",
    "tests/unit/select-specs.test.mjs",
  ];
  const r = circuitsTouched(files, null);
  assert.deepEqual(r.ids, ["monza"]);
  assert.equal(r.scoped, true, "landmark + foundation + the selector stay circuit-only");
  assert.deepEqual(racingCircuitIds(files), [],
    "scenery/landmarks/foundation do not race-route the default-fixture fleet (PR #1015 run 37446466249)");
  assert.ok(CIRCUIT_DEF.test("js/circuits/monza.js"));
  assert.ok(!CIRCUIT_DEF.test("js/circuits/scenery/monza.js"), "scenery is not a def");
  assert.deepEqual(racingCircuitIds(["js/circuits/monza.js", "js/circuits/scenery/monza.js"]), ["monza"]);
  assert.ok(r.dataResolved.includes("tests/data/landmarks/monza.json"));
  const clipAlone = circuitsTouched(["tools/track/clip-baseline.json"], null);
  assert.equal(clipAlone.scoped, false, "a baseline the base git cannot show, alone, stays infra");
  const clipWithCircuit = circuitsTouched(
    ["tools/track/clip-baseline.json", "js/circuits/scenery/monza.js",
     "tests/data/scenery-audit-baseline.json", "tools/track/props-tris-baseline.json"], null);
  assert.equal(clipWithCircuit.scoped, true,
    "unreadable baselines pin to circuits the rest of the diff already named (blob:none CI)");
  assert.deepEqual(clipWithCircuit.ids, ["monza"]);
  assert.ok(clipWithCircuit.dataResolved.includes("tools/track/clip-baseline.json"));
});

test("every APEX_CIRCUITS-filtered test actually reads APEX_CIRCUITS", () => {
  // The plan hands the ids to a job's env; a listed test that ignores them
  // runs the whole fleet while the plan's comment claims otherwise, and one
  // that reads them but is not listed would be narrowed by an edit to itself.
  for (const f of CIRCUIT_FILTERED_TESTS) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is gone — drop it from CIRCUIT_FILTERED_TESTS`);
    assert.match(fs.readFileSync(path.join(ROOT, f), "utf8"), /process\.env\.APEX_CIRCUITS/, `${f} ignores APEX_CIRCUITS`);
  }
  const readers = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const rel = path.relative(ROOT, p).replaceAll("\\", "/");
      if (name === "helpers" || rel === "tests/unit/select-specs.test.mjs") continue;
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs)$/.test(name) && fs.readFileSync(p, "utf8").includes("process.env.APEX_CIRCUITS")) readers.push(rel);
    }
  };
  walk(path.join(ROOT, "tests"));
  assert.deepEqual(readers.sort(), [...CIRCUIT_FILTERED_TESTS].sort(),
    "a test that reads APEX_CIRCUITS must be listed in CIRCUIT_FILTERED_TESTS");
});

test("a circuit's own foundation spec is affected, and other circuits' are not candidates", () => {
  // dcb3e721b (imola wave-6 scenery) excluded imola-foundation for its declared
  // 420 s and ran abudhabi/interlagos-foundation instead.
  assert.equal(foundationSpec("albert_park"), "tests/specs/albert-park-foundation.spec.js");
  assert.ok(fs.existsSync(path.join(ROOT, foundationSpec("imola"))));
  const src = fs.readFileSync(path.join(ROOT, "tools/ci/select-specs.mjs"), "utf8");
  // ownFoundations share rank 2 with imports and SOURCE_AFFECTED pins.
  assert.match(src, /ownFoundations\.includes\(f\).*sourceAffected\.includes\(f\).*impactAffected\.includes\(f\)\) \? 2 : 3/,
    "own foundation specs rank as affected (2)");
  assert.match(src, /\.filter\(\(f\) => !otherCircuit\(f\)\)/, "other circuits' foundations leave the candidates");
});

/* ONE FOUNDATION SPEC (TK2-17, #3039). Thirteen per-circuit foundation specs became
 * tests/specs/circuit-foundation.spec.js + one case module per circuit
 * (tests/specs/foundation/<id>.js). The selection must not get worse: a one-circuit
 * diff still runs only that circuit's cases (APEX_CIRCUITS, billed at its own count),
 * and anything the routing cannot narrow runs every circuit. */
test("TK2-17: a circuit's foundation cases route through the registry, scoped to that circuit", () => {
  const R = "tests/specs/circuit-foundation.spec.js";
  assert.equal(foundationSpec("monza"), R, "a merged circuit's foundation spec is the registry");
  assert.equal(foundationSpec("cota"), "tests/specs/cota-foundation.spec.js", "an ADAPTED circuit keeps its own file");
  assert.ok(!fs.existsSync(path.join(ROOT, foundationSpec("madrid"))), "a circuit with no foundation names a path that is not there");
  // circuitsTouched: a case module names its circuit; the registry itself is the loop, so not scoped.
  assert.deepEqual(circuitsTouched(["tests/specs/foundation/spa.js"], null), { ids: ["spa"], scoped: true, dataResolved: [] });
  assert.equal(circuitsTouched([R], null).scoped, false, "editing the registry edits every circuit's cases");
  assert.deepEqual(circuitsTouched([R], null).ids, [], "the registry's own name is not a circuit id");
  assert.equal(circuitsTouched(["tests/helpers/foundation-roster.js"], null).scoped, false);
  assert.ok(CIRCUIT_FILTERED_TESTS.has(R), "the registry reads APEX_CIRCUITS, so it is a filtered loop");
  const row = (r) => [...r.selected, ...r.oversize, ...(r.overflow || []), ...(r.spill || []), ...(r.overBudgetRun || [])]
    .find((x) => x.file === R);
  const one = (files) => select(undefined, undefined, { files });
  // A scenery-only edit: the registry runs (affected, rank 2), billed for spa's 5 cases, with APEX_CIRCUITS=spa.
  const spa = one(["js/circuits/scenery/spa.js"]);
  assert.deepEqual(spa.circuits, ["spa"]);
  assert.equal(row(spa)?.rank, 2);
  assert.equal(row(spa)?.tests, 5, "billed for the cases APEX_CIRCUITS=spa registers, not the entire registry");
  assert.ok(spa.shards.filter((s) => s.specs.split(" ").includes(R)).every((s) => s.circuits === "spa"));
  // An edited case module is an edited spec (rank 0), still scoped to its circuit.
  const mod = one(["tests/specs/foundation/monza.js"]);
  assert.deepEqual(mod.changedSpecs, [R]);
  assert.deepEqual(mod.circuits, ["monza"]);
  assert.equal(row(mod)?.rank, 0);
  assert.equal(row(mod)?.tests, 1);
  const zolder = one(["tests/specs/foundation/zolder.js"]);
  assert.deepEqual(zolder.changedSpecs, [R]);
  assert.deepEqual(zolder.circuits, ["zolder"]);
  assert.equal(row(zolder)?.tests, 1);
  // An ADAPTED circuit's diff does not pull the registry in: its own file is VM-covered, as before.
  const cota = one(["js/circuits/scenery/cota.js"]);
  assert.equal(row(cota), undefined, "a scoped diff to a circuit the registry lacks drops it (otherCircuit)");
  assert.ok(cota.coveredByVmTwin.some((x) => x.file === "tests/specs/cota-foundation.spec.js"));
  // FAIL CLOSED: the registry edited, or a circuit + engine diff, runs EVERY circuit (no APEX_CIRCUITS).
  const whole = one([R]);
  assert.deepEqual(whole.circuits, []);
  assert.equal(row(whole)?.tests, 25, "the loop itself changed: all of it runs");
  const engine = one(["js/circuits/monza.js", "js/track/tracks.js"]);
  assert.deepEqual(engine.circuits, [], "not circuit-only: the whole fleet");
  assert.equal(row(engine)?.rank, 2, "monza's own foundation is still affected");
  assert.equal(row(engine)?.tests, 25, "…and runs every circuit's cases, more than before, never fewer");
});

test("a circuit edit routes the specs that RACE that circuit, read from the files (T2)", () => {
  // #878 moved Bahrain's startFrac; steering.spec (races bahrain) went red on
  // six unrelated PRs because a bahrain edit never selected it.
  const bahrain = specsRacing(["bahrain"]);
  assert.ok(bahrain.includes("tests/specs/steering.spec.js"), "the #878 regression must now be routed");
  assert.ok(bahrain.length >= 10, `only ${bahrain.length} specs race bahrain — the scan broke`);
  for (const f of bahrain) assert.ok(circuitsOf(f)?.has("bahrain"), `${f} does not build bahrain`);
  assert.ok(specsRacing(["monza"]).length > bahrain.length, "monza is the fixtures' default circuit");
  assert.deepEqual(specsRacing([]), [], "no circuit touched routes nothing");
  // A roster walker is the circuits group's business, not this route's.
  const walker = fs.readdirSync(path.join(ROOT, "tests/specs")).map((f) => `tests/specs/${f}`)
    .find((f) => f.endsWith(".spec.js") && circuitsOf(f) === null);
  if (walker) assert.ok(!specsRacing(["monza"]).includes(walker), `${walker} walks the roster`);
  // Wiring: routed (rank 3, budgeted), never forced past fit() as affected.
  const src = fs.readFileSync(path.join(ROOT, "tools/ci/select-specs.mjs"), "utf8");
  assert.match(src, /const racing = specsRacing\(racingCircuitIds\(changed\)\);/);
  assert.match(src, /\.\.\.specs, \.\.\.racing\]\)\]/, "racing specs join the routed candidates");
  assert.doesNotMatch(src, /racing\.includes\(f\)\) \? [012]/, "a racing spec must not out-rank group routing");
});

test("a per-circuit data file resolves to the circuits whose rows changed", () => {
  // Build a two-commit repo so dataCircuits reads a real base, for both shapes.
  // artifacts/ is gitignored, so a fresh clone or worktree has none.
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(ROOT, "artifacts", "dc-"));
  try {
    const git = (...a) => execFileSync("git", a, { cwd: tmp, encoding: "utf8" });
    git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
    const nested = "nested.json", flat = "flat.json";
    fs.writeFileSync(path.join(tmp, nested), JSON.stringify({ "//": "x", buried: { monza: 1, spa: [2] }, unsupported: { imola: 3 } }));
    fs.writeFileSync(path.join(tmp, flat), JSON.stringify({ monza: 10, spa: 20 }));
    git("add", "."); git("commit", "-qm", "base");
    fs.writeFileSync(path.join(tmp, nested), JSON.stringify({ "//": "y", buried: { monza: 1, spa: [3] }, unsupported: { imola: 3, baku: 1 } }));
    fs.writeFileSync(path.join(tmp, flat), JSON.stringify({ monza: 11, spa: 20 }));
    assert.deepEqual([...dataCircuits(nested, "HEAD", tmp)].sort(), ["baku", "spa"]);
    assert.deepEqual([...dataCircuits(flat, "HEAD", tmp)], ["monza"]);
    fs.writeFileSync(path.join(tmp, flat), "{not json");
    assert.equal(dataCircuits(flat, "HEAD", tmp), null, "unreadable -> null, and the caller keeps it infra");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("every job in a plan has a UNIQUE name, and the budgeted ones are selected-<i>", () => {
  /* Run 37198214523 (PR #842): three budgeted jobs all named `selected` raced
     for one carry-forward cache key ("Unable to reserve cache") and uploaded
     three artifacts called spec-timings-junit-selected-selected. A whole-suite
     plan at a small budget forces several budgeted bins plus overflow and
     over-budget bins. */
  const specs = fs.readdirSync(path.join(ROOT, "tests/specs")).filter((f) => f.endsWith(".spec.js"))
    .map((f) => "tests/specs/" + f);
  const r = fit(specs, 10, { db: EMPTY });
  const plan = shards(r, EMPTY);
  const names = plan.map((j) => j.name);
  assert.equal(new Set(names).size, names.length, `duplicate job names: ${names.join(", ")}`);
  assert.ok(names.filter((n) => /^selected-\d+$/.test(n)).length >= 1, "the budgeted bins are selected-<i>");
  assert.ok(!names.includes("selected"), "no bare `selected` name is left for a cache key to collide on");
  assert.ok(names.some((n) => /^overbudget-\d+$/.test(n)), "routed declared-slow specs get overbudget-<k> jobs");
  // The over-budget pool never shares a bin with the budgeted specs: a 300-540 s
  // declaration must not raise a `selected-<i>` job's kill timer.
  const ob = new Set(r.overBudgetRun.map((x) => x.file));
  for (const j of plan.filter((x) => x.name.startsWith("selected-")))
    assert.ok(j.specs.split(" ").every((f) => !ob.has(f)), `${j.name} carries an over-budget-pool spec`);
});

test("a routed over-budget spec is never silently dropped: run, or named, and every run spec is in a job", () => {
  const specs = fs.readdirSync(path.join(ROOT, "tests/specs")).filter((f) => f.endsWith(".spec.js"))
    .map((f) => "tests/specs/" + f);
  for (const opts of [{}, { overBudgetShards: 1 }, { overBudgetShards: 0 }]) {
    const r = fit(specs, 10, { db: EMPTY, ...opts });
    const over = specs.filter((f) => maxDeclaredTimeout(f) >= SELECTED_GATE.perTestTimeoutSec * 1000);
    const accounted = new Set([...r.selected, ...r.oversize, ...r.overflow, ...r.overBudgetRun, ...r.overBudgetSpecs,
      ...r.skipped, ...r.unreachable, ...r.coveredByFixedGates, ...r.coveredByManualOptIn, ...r.coveredByVmTwin].map((x) => x.file));
    for (const f of over) assert.ok(accounted.has(f), `${f} is in no bucket (${JSON.stringify(opts)})`);
    const planned = new Set(shards(r, EMPTY).flatMap((j) => j.specs.split(" ")));
    for (const x of [...r.selected, ...r.oversize, ...r.overflow, ...r.overBudgetRun])
      assert.ok(planned.has(x.file), `${x.file} is meant to run but no job carries it (${JSON.stringify(opts)})`);
    const poolSec = r.overBudgetRun.reduce((n, x) => n + x.sec, 0);
    assert.ok(poolSec <= (opts.overBudgetShards ?? MAX_OVER_BUDGET_SHARDS) * TARGET_SHARD_SEC,
      `the pool spends ${poolSec} s, over its allowance`);
  }
  assert.ok(MAX_OVERFLOW_SHARDS >= 11 && MAX_OVER_BUDGET_SHARDS >= 1, "both allowances exist");
});

test("post-edit.sh no longer tells authors to declare > 180 s to escape the gate", () => {
  const hook = fs.readFileSync(path.join(ROOT, ".claude/hooks/post-edit.sh"), "utf8");
  assert.doesNotMatch(hook, /above 180 s|excludes it by name/,
    "declaring a big timeout no longer opts a spec out of CI; the advice must not come back");
  const step = fs.readFileSync(path.join(ROOT, "tools/ci/ci-select-specs-step.sh"), "utf8");
  assert.match(step, /overBudgetRun/, "the CI step names the specs the over-budget pool runs");
  assert.match(step, /::warning::DROPPED/, "a dropped spec is an annotation on the PR");
});

test("L9: circuitsOf(the ADAPTED runner) is the union of its specs' circuits (2026-10-09)", async () => {
  const { ADAPTED, ADAPTED_RUNNER } = await import("../../tools/ci/twinned-specs.mjs");
  const want = new Set();
  for (const spec of Object.keys(ADAPTED)) for (const id of circuitsOf(spec) || []) want.add(id);
  assert.ok(want.has("cota"));
  assert.deepEqual([...circuitsOf(ADAPTED_RUNNER)].sort(), [...want].sort());
});

test("maxDeclaredTimeout folds `BOOT_MS + 480_000` and bills an unresolvable argument as over the cap (15-F4, 2026-10-10)", () => {
  // garage-out-before-card max is BOOT_MS (45 s) + 480_000 (season NEXT RACE) = 525 s; other cases
  // use +240_000. Over the gate's 180 s cap so the file is not packed into ordinary shards.
  assert.equal(maxDeclaredTimeout("tests/specs/garage-out-before-card.spec.js"), 525_000);
  assert.ok(maxDeclaredTimeout("tests/specs/garage-out-before-card.spec.js") > SELECTED_GATE.perTestTimeoutSec * 1000);
  assert.equal(maxDeclaredTimeout("tests/specs/real-race.spec.js"), 135_000, "BOOT_MS + 90000");
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "mdt-"));
  try {
    const rel = (n) => path.relative(ROOT, path.join(dir, n));
    fs.writeFileSync(path.join(dir, "a.spec.js"), 'const T = 100_000;\ntest.setTimeout(T * 2 + 5);\n');
    fs.writeFileSync(path.join(dir, "b.spec.js"), 'test.setTimeout(someRuntimeValue());\n');
    fs.writeFileSync(path.join(dir, "c.spec.js"), 'test.describe.configure({ timeout: 60_000 + 1 });\n');
    assert.equal(maxDeclaredTimeout(rel("a.spec.js")), 200_005);
    assert.equal(maxDeclaredTimeout(rel("b.spec.js")), 3 * SELECTED_GATE.perTestTimeoutSec * 1000, "unknown is over the cap, never free");
    assert.equal(maxDeclaredTimeout(rel("c.spec.js")), 60_001);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("helper imports and reexports propagate transitively with cycles", () => {
  const dir = mkTmpDir("select-import-");
  const changed = ["tests", "helpers", "changed.js"].join("/");
  const middle = ["tests", "helpers", "middle.js"].join("/");
  const transitive = ["tests", "specs", "transitive.spec.js"].join("/");
  const unrelated = ["tests", "specs", "unrelated.spec.js"].join("/");
  try {
    fs.mkdirSync(path.join(dir, "tests/helpers"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tests/specs"));
    for (const [file, src] of Object.entries({
      [changed]: "import './middle.js';",
      [middle]: "export * from './changed.js';",
      [transitive]: "import '../helpers/middle.js';",
      [unrelated]: "export const x = 1;",
    })) fs.writeFileSync(path.join(dir, file), src);
    assert.deepEqual(specsImporting([changed], dir), [transitive]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const consumers = specsImporting(["tests/helpers/await-track-build.js"]);
  assert.ok(consumers.includes("tests/specs/props-over-road.spec.js"));
  assert.ok(consumers.length > 5, "fixtures reexport reaches indirect consumers");
});

test("CSS-only changes run the layout specs that measure the sheet they touch", () => {
  const S = (n) => `tests/specs/${n}.spec.js`;
  assert.deepEqual(cssSpecs(["docs/README.md"]), []);
  const menu = cssSpecs(["css/menus.css", "docs/README.md"]);
  assert.ok(menu.includes(S("css-player-smoke")));
  assert.ok(menu.includes(S("menu-baseline")));
  for (const name of ["title", "fonts-hud", "components", "responsive", "dialogs", "dialog-platform", "overlays", "garage-experience"]) {
    assert.ok(cssSpecs([`css/${name}.css`]).includes(S("menu-baseline")),
      `${name} changes the title/selector/garage identity`);
  }
  // The smoke is one 844x390 default-profile boot that taps controls; it never measures a size or a fit. Until
  // 2026-11-09 it was the ONLY spec a css/hud.css or css/touch-controls.css diff selected (this test pinned that
  // with `deepEqual(hud, [smoke])`), so the specs that measure the HUD and the pause sheet at phone shapes ran
  // for JS diffs only. Each sheet now names the spec that measures it.
  const hud = cssSpecs(["css/hud.css"]);
  for (const name of ["hud", "touch-controls", "touch-button-colors"]) {
    const got = cssSpecs([`css/${name}.css`]);
    assert.ok(got.includes(S("hud-layout")) && got.includes(S("ui-scale")), `${name}.css runs the HUD layout matrix`);
  }
  for (const name of ["dialogs", "overlays", "settings"]) {
    assert.ok(cssSpecs([`css/${name}.css`]).includes(S("ui-resize")), `${name}.css runs the phone sheet cells (pause, settings)`);
  }
  for (const name of ["title", "menus", "menu-destinations"]) {
    assert.ok(cssSpecs([`css/${name}.css`]).includes(S("title-fit")), `${name}.css runs the title fit matrix`);
  }
  for (const name of ["garage-experience", "carsetup"]) {
    assert.ok(cssSpecs([`css/${name}.css`]).includes(S("garage-aero")), `${name}.css runs the garage phone cells`);
  }
  for (const name of ["tokens", "responsive", "components"]) {
    const got = cssSpecs([`css/${name}.css`]);
    for (const spec of ["hud-layout", "ui-scale", "ui-resize", "title-fit", "garage-aero"]) {
      assert.ok(got.includes(S(spec)), `${name}.css feeds every surface, so it runs ${spec}`);
    }
  }
  assert.ok(!hud.includes(S("menu-baseline")));
  // Home/menu layout CSS also runs the two specs that reach mid-season doors
  // (#mb-standings): ship CI 39017766676 went red on them after #2633.
  for (const name of ["menus", "menu-destinations", "overlays", "experience"]) {
    const home = cssSpecs([`css/${name}.css`]);
    assert.ok(home.includes(S("season")), `${name} moves Home doors season.spec clicks`);
    assert.ok(home.includes(S("ui-audit")), `${name} moves Home doors ui-audit clicks`);
  }
  assert.ok(!hud.includes(S("season")));
  // Every stylesheet on disk is classified: a layout spec, or the smoke-only list by name. A new sheet that is
  // in neither fails here instead of silently getting the smoke alone.
  const sheets = fs.readdirSync(path.join(ROOT, "css")).filter((f) => f.endsWith(".css")).map((f) => `css/${f}`);
  assert.ok(sheets.length > 20, "css/ was read");
  for (const f of sheets) {
    const routed = CSS_LAYOUT_SPECS.some(([re]) => re.test(f));
    assert.notEqual(routed, CSS_SMOKE_ONLY.test(f), `${f} is in exactly one of CSS_LAYOUT_SPECS / CSS_SMOKE_ONLY`);
  }
  for (const [, specs] of CSS_LAYOUT_SPECS) for (const spec of specs) assert.ok(fs.existsSync(path.join(ROOT, spec)), `${spec} exists`);
  // Nothing routed is dropped: every spec lands on a runnable leg (the layout matrices run in their oversize pools).
  for (const f of ["css/menus.css", "css/hud.css", "css/tokens.css", "css/menu-destinations.css", "css/dialogs.css"]) {
    const specs = cssSpecs([f]);
    const plan = fit(specs, DEFAULT_BUDGET_MIN);
    assert.deepEqual(plan.skipped, [], `${f}: no routed CSS spec is skipped`);
    assert.deepEqual(plan.overBudgetSpecs, []);
    const legs = new Set(shards(plan).flatMap((j) => j.specs.split(" ")));
    for (const spec of specs) assert.ok(legs.has(spec), `${f}: ${spec} is on a leg`);
  }
  // The whole selector, not its text: a css-only diff reaches CI legs carrying the layout specs, and a css + docs
  // diff is still css; a css + js diff takes the routed group instead.
  const legsOf = (files) => new Set(shards(select("HEAD", DEFAULT_BUDGET_MIN, { files })).flatMap((j) => j.specs.split(" ")));
  const cssOnly = legsOf(["css/hud.css", "docs/README.md"]);
  assert.ok(cssOnly.has(S("hud-layout")) && cssOnly.has(S("css-player-smoke")), "a css + docs diff runs the HUD layout matrix");
  assert.ok(!cssOnly.has(S("menu-keyboard")), "…and stays narrower than the routed ui group");
  assert.ok(legsOf(["css/dialogs.css"]).has(S("ui-resize")), "a pause-sheet css diff runs the phone sheet cells");
  assert.ok(legsOf(["css/hud.css", "js/ui/hud.js"]).has(S("menu-keyboard")), "a css + js diff takes the whole routed group");
  // #7090 member 2: a css-only diff keeps the source pins. css/career.css is pinned to career-hub (SOURCE_AFFECTED);
  // the css branch used to take cssSpecs alone, so only the smoke ran.
  const career = legsOf(["css/career.css"]);
  assert.ok(career.has(S("career-hub")) && career.has(S("css-player-smoke")), "css/career.css runs career-hub and the smoke");
});

test("title doors and HUD/touch CSS select the phone gates: menu-baseline and bryce-phone-paint (#13163 m1, m2)", () => {
  const S = (n) => `tests/specs/${n}.spec.js`;
  const routed = (f) => new Set(cssSpecs([f]));
  const legs = (f) => new Set(shards(select("HEAD", DEFAULT_BUDGET_MIN, { files: [f] })).flatMap((j) => j.specs.split(" ")));
  // m1: css/menu-destinations.css restyles the title's doors on a coarse pointer; it selected the smoke and season
  // only, so neither the blessed title PNGs nor the painted-px check on Bryce's windows saw it.
  for (const spec of ["menu-baseline", "bryce-phone-paint"]) {
    assert.equal(routed("css/menu-destinations.css").has(S(spec)), true, `css/menu-destinations.css runs ${spec}`);
    assert.equal(legs("css/menu-destinations.css").has(S(spec)), true, `css/menu-destinations.css: ${spec} is on a CI leg`);
  }
  // m2: bryce-phone-paint is the only spec that judges PAINTED tap and text px on the race HUD at 852x393.
  for (const name of ["hud", "touch-controls", "responsive"]) {
    assert.equal(routed(`css/${name}.css`).has(S("bryce-phone-paint")), true, `css/${name}.css runs bryce-phone-paint`);
    assert.equal(legs(`css/${name}.css`).has(S("bryce-phone-paint")), true, `css/${name}.css: bryce-phone-paint is on a CI leg`);
  }
  assert.equal(routed("css/settings.css").has(S("bryce-phone-paint")), false, "a sheet off those surfaces does not");
});

test("the CI select step leaves the tree it diffs untouched (a chmod there made every PR an infra diff)", () => {
  // The step used to `chmod +x` its helper, which is committed 100644: git then reported the helper as MODIFIED in
  // the diff select-specs reads, so reason was "infra" on every PR and "unmatched" (the fail-closed branch) could
  // never fire. Run the real step in a throwaway repo that commits both scripts at their committed modes; the
  // selector itself is absent there, so the step fails after base resolution, which is all this needs.
  const dir = mkTmpDir("select-step-");
  try {
    const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
    git("config", "core.fileMode", "true");
    fs.mkdirSync(path.join(dir, "tools/ci"), { recursive: true });
    for (const f of ["tools/ci/ci-select-specs-step.sh", "tools/ci/ci-resolve-before.sh"]) {
      fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
      const mode = execFileSync("git", ["ls-files", "-s", "--", f], { cwd: ROOT, encoding: "utf8" }).slice(0, 6);
      assert.match(mode, /^100(644|755)$/, `${f} is tracked`);
      fs.chmodSync(path.join(dir, f), mode === "100755" ? 0o755 : 0o644);
    }
    git("add", "-A"); git("commit", "-q", "-m", "one");
    fs.writeFileSync(path.join(dir, "x.txt"), "x"); git("add", "-A"); git("commit", "-q", "-m", "two");
    const before = git("rev-parse", "HEAD~1");
    let ran = false;
    try {
      execFileSync("bash", ["tools/ci/ci-select-specs-step.sh"], { cwd: dir, encoding: "utf8", stdio: "pipe",
        env: { ...cleanEnv(), EVENT: "push", PUSH_BEFORE: before, PR_BASE: "", CALLED: "false", GITHUB_OUTPUT: path.join(dir, "out.txt") } });
    } catch (e) {
      ran = /selector failed/.test(String(e.stdout) + String(e.stderr));
    }
    assert.ok(ran, "the step got past base resolution to the selector (absent in this fixture)");
    assert.equal(git("diff", "--name-only", before), "x.txt", "the step's own diff lists only what the commit changed");
    assert.equal(git("status", "--porcelain", "--untracked-files=no"), "", "no tracked file was modified by the step");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ready PR selection certifies both parents of the checked-out merge", () => {
  const dir = mkTmpDir("ready-select-base-");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  try {
    git("init", "-q", "-b", "base"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t");
    fs.mkdirSync(path.join(dir, "tools/ci"), { recursive: true });
    for (const f of ["ci-select-specs-step.sh", "ci-resolve-before.sh", "ci-pr-base.sh"]) {
      fs.copyFileSync(path.join(ROOT, "tools/ci", f), path.join(dir, "tools/ci", f));
    }
    fs.writeFileSync(path.join(dir, "tools/ci/select-specs.mjs"),
      'import fs from "node:fs"; fs.writeFileSync("args.json", JSON.stringify(process.argv.slice(2))); process.exit(1);');
    git("add", "."); git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    git("switch", "-qc", "topic"); git("commit", "-qm", "change", "--allow-empty");
    const head = git("rev-parse", "HEAD");
    const argsPath = path.join(dir, "args.json");
    const run = (prHead) => spawnSync("bash", ["tools/ci/ci-select-specs-step.sh"], {
      cwd: dir, encoding: "utf8",
      env: { ...cleanEnv(), EVENT: "pull_request", CALLED: "false", READY_PR: "true", PR_HEAD: prHead, PR_BASE: base },
    });
    assert.equal(run(head).status, 1);
    assert.equal(fs.existsSync(argsPath), false, "a plain branch never reaches the selector");
    git("switch", "-q", "base"); git("merge", "-q", "--no-ff", "-m", "test merge", "topic");
    assert.equal(run(base).status, 1);
    assert.equal(fs.existsSync(argsPath), false, "a stale event never reaches the selector");
    run(head);
    const args = JSON.parse(fs.readFileSync(argsPath));
    assert.deepEqual(args.slice(0, 3), ["--since", base, "--ready-pr"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("lanes: a run's legs take distinct lanes from a run-number-rotated start", async () => {
  const { LANES, laneBase } = await import("../../tools/ci/select-specs.mjs");
  assert.equal(LANES, 20, "#7916 m1: the GitHub-hosted fallback (APEX_CI_BROWSER_RUNNER unset)");
  assert.equal(laneBase({}), 0, "no run number (local, tests): lane 0 first");
  assert.equal(laneBase({ GITHUB_RUN_NUMBER: "12633" }), 12633 % LANES);
  // One leg per probe spec: each costs a whole shard, so none pack together.
  const lanes = shards(probePlan(4), EMPTY, new Set(), LANES - 1).map((j) => [j.name, j.lane]);
  assert.deepEqual(lanes, [["oversize-lane-probe-0", 19], ["oversize-lane-probe-1", 0],
    ["oversize-lane-probe-2", 1], ["oversize-lane-probe-3", 2]], "starts at the rotated lane and wraps");
});

// D-LANES: the lane count comes from APEX_CI_LANES (ci.yml hands it over only on the variable runner); bounds and
// fallback. ci-runner-variable.test.mjs pins the condition that keeps fork / unset runs at LANES.
test("lanes: APEX_CI_LANES sets the lane count in [1, MAX_LANES]; anything else is LANES", async () => {
  const { LANES, MAX_LANES, ciLanes, laneBase } = await import("../../tools/ci/select-specs.mjs");
  assert.equal(MAX_LANES, 128);
  assert.equal(ciLanes({}), LANES, "unset: 20");
  for (const v of ["", " ", "0", "-4", "3.5", "64x", "0x40", "1e2", "129", "999", "NaN"]) assert.equal(ciLanes({ APEX_CI_LANES: v }), LANES, `'${v}' falls back`);
  assert.equal(ciLanes({ APEX_CI_LANES: "64" }), 64);
  assert.equal(ciLanes({ APEX_CI_LANES: " 1 " }), 1);
  assert.equal(ciLanes({ APEX_CI_LANES: "128" }), 128);
  assert.equal(laneBase({ GITHUB_RUN_NUMBER: "12633", APEX_CI_LANES: "64" }), 12633 % 64, "the start rotates over the raised count");
  assert.equal(laneBase({ GITHUB_RUN_NUMBER: "12633", APEX_CI_LANES: "bogus" }), 12633 % LANES);
  const lanes = shards(probePlan(4), EMPTY, new Set(), 62, false, 64).map((j) => j.lane);
  assert.deepEqual(lanes, [62, 63, 0, 1], "legs use lanes above 20 and wrap at the raised count");
  assert.ok(shards(probePlan(4), EMPTY, new Set(), 19).every((j) => j.lane < LANES), "the default count is unchanged");
});

// #5536: a plan of at most SMALL_RUN_LEGS legs gets NO_LANE, which ci.yml's `selected` job maps to the
// per-run group (`matrix.lane >= 0` is false), so a one-leg fix never waits behind wide runs in a lane.
test("lanes: a plan of 1 or 2 legs gets NO_LANE; 3 legs keep lanes; nothing else in a row changes", async () => {
  const { LANES, NO_LANE, SMALL_RUN_LEGS } = await import("../../tools/ci/select-specs.mjs");
  assert.equal(SMALL_RUN_LEGS, 2);
  assert.equal(NO_LANE, -1);
  const lanesOf = (n, base) => shards(probePlan(n), EMPTY, new Set(), base).map((j) => j.lane);
  assert.deepEqual(lanesOf(1, 5), [-1]);
  assert.deepEqual(lanesOf(2, 5), [-1, -1]);
  assert.deepEqual(lanesOf(2, LANES - 1), [-1, -1]);
  assert.deepEqual(lanesOf(3, 5), [5, 6, 7]);
  assert.deepEqual(shards({}, EMPTY, new Set(), 5), [], "an empty plan has no legs");
  // The two-leg rows equal the first two rows of the three-leg plan in every field but `lane`.
  const withoutLane = (rows) => rows.map(({ lane, ...rest }) => rest);
  assert.deepEqual(withoutLane(shards(probePlan(2), EMPTY, new Set(), 5)), withoutLane(shards(probePlan(3), EMPTY, new Set(), 5)).slice(0, 2));
});

// PR #5809: a merge train's legs never queue in the shared PR lanes: every leg of a `train/*` head gets NO_LANE.
test("lanes: a train/* head gets NO_LANE on every leg; any other head keeps its lanes", async () => {
  const { trainHead } = await import("../../tools/ci/select-specs.mjs");
  assert.equal(trainHead({ GITHUB_HEAD_REF: "train/20261118-2215" }), true);
  assert.equal(trainHead({ GITHUB_HEAD_REF: "claude/ci-trains-junit-5802" }), false);
  assert.equal(trainHead({ GITHUB_HEAD_REF: "x/train/1" }), false);
  assert.equal(trainHead({}), false, "push, schedule and dispatch runs have no head ref");
  assert.deepEqual(shards(probePlan(3), EMPTY, new Set(), 5, true).map((j) => j.lane), [-1, -1, -1]);
  assert.deepEqual(shards(probePlan(3), EMPTY, new Set(), 5, false).map((j) => j.lane), [5, 6, 7]);
});

test("spec-less js dirs route to a module-specific spec, and a dir with no coverage at all is named (ci-7d C7)", async () => {
  const { specsAffectedBySource, jsCoverageGaps, GENERIC_BOOT_SPECS, nodeTestsNaming } = await import("../../tools/ci/select-specs.mjs");
  assert.deepEqual(specsAffectedBySource(["js/track/build-worker.js"]).sort(),
    ["tests/specs/circuit-foundation.spec.js", "tests/specs/menu-baseline.spec.js", "tests/specs/track-switch-release.spec.js"]);
  assert.deepEqual(specsAffectedBySource(["js/workers/bitmap-decode-worker.js"]), ["tests/specs/garage-livery-fit.spec.js"]);
  assert.ok(nodeTestsNaming("js/workers/bitmap-decode-worker.js").includes("tests/unit/bitmap-decode-worker.test.mjs"));
  // Real routing: none of the six dirs ci-7d named is uncovered today.
  const six = ["js/track/build-worker.js", "js/workers/bitmap-decode-client.js", "js/overlay/feed.js",
    "js/share/share-card.js", "js/xr/xr-plan.js", "js/roster.js"];
  assert.deepEqual(jsCoverageGaps(six), [], "every dir ci-7d named now has browser or node coverage");
  // The rule itself, on a fixture tree: boot-only routing and no unit test is a gap; a generated file never is.
  const root = mkTmpDir("cov-gap-");
  try {
    fs.mkdirSync(path.join(root, "js/lonely"), { recursive: true });
    fs.mkdirSync(path.join(root, "js/tested"), { recursive: true });
    fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
    fs.writeFileSync(path.join(root, ["js", "lonely", "a.js"].join("/")), "");
    fs.writeFileSync(path.join(root, "js/tested/b.js"), "");
    fs.writeFileSync(path.join(root, "js/roster.js"), "");
    fs.writeFileSync(path.join(root, "tests/unit/b.test.mjs"), 'load("js/tested/b.js")');
    const boot = () => [...GENERIC_BOOT_SPECS];
    assert.deepEqual(jsCoverageGaps([["js", "lonely", "a.js"].join("/"), "js/tested/b.js", "js/roster.js", "docs/x.md"], { root, routeOf: boot }),
      [{ dir: "js/lonely", files: [["js", "lonely", "a.js"].join("/")] }]);
    assert.deepEqual(jsCoverageGaps([["js", "lonely", "a.js"].join("/")], { root, routeOf: () => ["tests/specs/own.spec.js"] }), [],
      "a module-specific browser spec is coverage");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("performance mjs helpers select their actual browser consumers", () => {
  for (const [helper, spec] of [
    ["perf-session", "perf-session-budgets"],
    ["perf-frametime", "perf-frametime"],
    ["perf-race-entry", "perf-race-entry"],
    ["race-cycle-memory", "race-cycle-memory"],
  ]) {
    assert.ok(specsImporting([`tests/helpers/${helper}.mjs`]).includes(`tests/specs/${spec}.spec.js`), helper);
  }
});

test("mixed-module helper imports propagate through intermediates without selecting unrelated specs", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "select-module-import-"));
  try {
    fs.mkdirSync(path.join(dir, "tests/helpers"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tests/specs"));
    const files = {
      [["tests", "helpers", "leaf.mjs"].join("/")]: "export const value = 1;",
      [["tests", "helpers", "bridge.mjs"].join("/")]: "export * from './leaf.mjs';",
      [["tests", "helpers", "leaf.cjs"].join("/")]: "module.exports = 1;",
      [["tests", "helpers", "bridge.cjs"].join("/")]: "module.exports = require('./leaf.cjs');",
      [["tests", "specs", "esm.spec.js"].join("/")]: "import '../helpers/bridge.mjs';",
      [["tests", "specs", "cjs.spec.js"].join("/")]: "import '../helpers/bridge.cjs';",
      [["tests", "specs", "unrelated.spec.js"].join("/")]: "export const value = 2;",
    };
    for (const [file, src] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), src);
    assert.deepEqual(specsImporting([["tests", "helpers", "leaf.mjs"].join("/")], dir), [["tests", "specs", "esm.spec.js"].join("/")]);
    assert.deepEqual(specsImporting([["tests", "helpers", "leaf.cjs"].join("/")], dir), [["tests", "specs", "cjs.spec.js"].join("/")]);
    assert.deepEqual(specsImporting([["tests", "helpers", "leaf.mjs"].join("/"), ["tests", "helpers", "leaf.cjs"].join("/")], dir),
      [["tests", "specs", "cjs.spec.js"].join("/"), ["tests", "specs", "esm.spec.js"].join("/")]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("files plans a hypothetical change and names rule 3's floor spec only when the diff evidences one", () => {
  const pinned = select(undefined, DEFAULT_BUDGET_MIN, { files: ["js/career/career-ui.js"] });
  assert.equal(pinned.changed, 1);
  assert.ok(SOURCE_AFFECTED.some(([re, spec]) => re.test("js/career/career-ui.js") && spec === pinned.floor), pinned.floor);
  const routed = select(undefined, DEFAULT_BUDGET_MIN, { files: ["js/ui/hud.js"] });
  assert.equal(routed.floor, null);
  assert.equal(routed.floorReason.split(";")[0], "no spec imports or is pinned to these files");
});

// ── audit W31 (2026-11-10): when the selector cannot place a change it selects MORE ──
{
  const W31 = await import("../../tools/ci/select-specs.mjs");
  const planned = (r) => [r.selected, r.oversize, r.overflow, r.spill, r.overBudgetRun].flatMap((b) => (b || []).map((x) => x.file));
  const sel = (files) => W31.select(undefined, DEFAULT_BUDGET_MIN, { files });

  test("W31 row 1: an infra-only diff runs the boot floor, never an empty plan", () => {
    for (const files of [["tools/ci/select-specs.mjs"],
      [".github/workflows/ci.yml", "package-lock.json", "playwright.config.js", "tests/data/flaky-quarantine.json"]]) {
      const r = sel(files);
      assert.equal(r.reason, "infra");
      assert.ok(r.floored, `${files}: the floor is applied`);
      assert.ok(r.shards.length > 0, `${files}: a job runs`);
      assert.ok(planned(r).includes("tests/specs/boot-guard.spec.js"), `${files}: boot-guard is planned`);
    }
    // logging.spec.js is in test:tiny but TWINNED (ADAPTED, vm-page-a): the floor leaves it out so it forces no node slice.
    assert.deepEqual(W31.floorSpecs().sort(), ["tests/specs/boot-guard.spec.js", "tests/specs/smoke.spec.js"]);
  });

  test("W31 row 1: a runner/config diff runs one spec per default-project browser group", () => {
    const per = W31.perGroupSpecs();
    assert.ok(per.length >= 10, `only ${per.length} representatives`);
    const r = sel(["playwright.config.js"]);
    assert.ok(r.runner);
    const got = new Set([...planned(r), ...r.coveredByVmTwin.map((x) => x.file)]);
    for (const f of per) assert.ok(got.has(f), `${f} is planned`);
    for (const f of ["tools/ci/run-playwright.mjs", "tests/helpers/fixtures.js", "tests/helpers/global-setup.js"]) assert.ok(sel([f]).runner, f);
  });

  test("the Metal config is recognized with a boot floor and no Linux runner fanout", () => {
    const files = ["playwright.gpu.config.js"];
    for (const readyPr of [false, true]) {
      const result = W31.select(undefined, DEFAULT_BUDGET_MIN, { files, readyPr });
      assert.equal(result.reason, "infra");
      assert.deepEqual(result.tracked, files);
      assert.deepEqual(result.unmatched, []);
      assert.equal(result.runner, false);
      assert.deepEqual(planned(result), ["tests/specs/boot-guard.spec.js"]);
    }
  });

  test("W31 row 1: a runner representative never takes over-budget pool room, so it can never displace a routed spec", () => {
    // #5304's first full-tier run: the single-spec perf/memory groups' only specs declare 600-1200 s per test,
    // so as representatives they could only sit in the capped over-budget pool, and they pushed out the ROUTED
    // new-hooks.spec.js (dropped=1, verdict red). Representatives now come only from shardable specs.
    const plan = W31.perGroupPlan();
    for (const f of plan.specs) assert.ok(W31.maxDeclaredTimeout(f) < W31.SOLO_OWN_TIMEOUT_SEC * 1000, `${f} is solo-class`);
    const r = sel(["tests/helpers/fixtures.js", "js/agent/apex.js"]);
    // capacityFallback rows are ordinary leftovers packed into room left AFTER the pool's own candidates.
    const pool = new Set([...(r.overBudgetRun || []).filter((x) => !x.capacityFallback), ...r.overBudgetSpecs].map((x) => x.file));
    assert.deepEqual(plan.specs.filter((f) => pool.has(f)), [], "no representative takes over-budget pool room");
    assert.deepEqual([...r.overBudgetSpecs, ...r.skipped].map((x) => x.file), [], "nothing routed is dropped");
    assert.ok(new Set(planned(r)).has("tests/specs/new-hooks.spec.js"), "the routed hooks spec runs");
    // The groups left without a representative are named, never silently skipped.
    assert.ok(plan.unrepresented.length > 0 && plan.unrepresented.every((g) => g.startsWith("test:")), String(plan.unrepresented));
    assert.deepEqual(r.runnerUnrepresented, plan.unrepresented);
  });

  test("W31 row 1: a diff to a perf spec or its source still routes it; only the runner fan-out changed", () => {
    for (const [files, spec] of [
      [["tests/specs/perf-race-entry.spec.js"], "tests/specs/perf-race-entry.spec.js"],
      [["tests/helpers/perf-race-entry.mjs"], "tests/specs/perf-race-entry.spec.js"],
      [["sw.js"], "tests/specs/perf-sw-cache-hit.spec.js"],
    ]) {
      const r = sel(files);
      assert.ok(new Set(planned(r)).has(spec), `${files} -> ${spec}`);
      assert.deepEqual(r.runnerUnrepresented, [], `${files}: not a runner diff`);
    }
  });

  test("W31 row 1: an empty plan is a pass only for a docs diff (non-browser code diffs get the floor)", () => {
    const tools = sel(["tools/check/ratchets.mjs"]);
    assert.ok(tools.shards.length > 0 && tools.floored, "a tools/ diff with no browser group still runs the floor");
    const docs = sel(["README.md"]);
    assert.equal(docs.reason, "docs");
    assert.equal(docs.shards.length, 0);
    // The CI step's fail-closed on an empty code plan: selected-gate-verdict.test.mjs runs the step's report.
  });

  test("#8013 m3: sw.js routes the cache-hit, stall-reload and offline-precache specs", () => {
    const got = new Set(planned(sel(["sw.js"])));
    for (const s of ["perf-sw-cache-hit", "stall-reload-sw", "offline-precache"]) assert.ok(got.has(`tests/specs/${s}.spec.js`), s);
  });

  test("#9706: either standalone controller source routes the title-fit browser spec", () => {
    const titleFit = "tests/specs/title-fit.spec.js";
    for (const readyPr of [true, false]) {
      for (const file of ["controller.html", "js/input/phone-pad-page.js", "css/components.css"]) {
        const plan = W31.select(null, DEFAULT_BUDGET_MIN, { files: [file], readyPr });
        assert.ok(planned(plan).includes(titleFit), file);
      }
      const unrelated = W31.select(null, DEFAULT_BUDGET_MIN, { files: ["js/input/phone-pad-codec.js"], readyPr });
      assert.ok(!planned(unrelated).includes(titleFit), "the controller pin is limited to its standalone page");
    }
  });

  test("W31 row 2: vendor/ and the standalone pages route to real groups; some-unmatched is partial + floor", () => {
    const all = sel(["vendor/three-0.187.0/three.core.min.js", "overlay.html", "controller.html", "bench.html"]);
    assert.equal(all.reason, "matched");
    assert.deepEqual(["test:gfx", "test:modes", "test:input", "test:perf-frametime"].filter((g) => !new Set(all.groups).has(g)), [], `groups: ${all.groups}`);
    assert.ok(all.shards.length > 0);
    assert.ok(sel(["cockpit-view.html"]).groups.includes("test:ui"));
    // A path nothing claims, beside a claimed one: partial, the floor runs, the path is named.
    const part = sel(["README.md", "nowhere/unclaimed.bin"]);
    assert.equal(part.reason, "partial");
    assert.deepEqual(part.unmatched, ["nowhere/unclaimed.bin"]);
    assert.ok(part.floored && part.shards.length > 0);
    const mixed = sel(["tools/check/ratchets.mjs", "nowhere/unclaimed.bin"]);
    assert.equal(mixed.reason, "partial");
    assert.equal(sel(["nowhere/unclaimed.bin"]).reason, "unmatched", "every path unmatched still fails closed");
    // Hooks are executable config, not docs: claimed, and the floor runs.
    const hook = sel([".claude/hooks/bash-guard.sh"]);
    assert.notEqual(hook.reason, "docs");
    assert.notEqual(hook.reason, "unmatched");
    assert.equal(isDocsOnly([".claude/hooks/bash-guard.sh"]), false);
    assert.equal(isDocsOnly([".claude/settings.json"]), false);
  });

  test("W31 row 7: every spec pick-tests' extraSpecs names is in select-specs' plan (or a covered bucket)", async () => {
    const { extraSpecs } = await import("../../tools/ci/pick-tests.mjs");
    for (const f of ["js/ui/modal.js", "js/ui/dom.js", "js/ui/photo-studio.js", "js/ui/key-binds.js", "css/hud.css", "js/ui/menu-nav.js"]) {
      const r = sel([f]);
      const got = new Set([...planned(r), ...[r.coveredByFixedGates, r.coveredByManualOptIn, r.coveredByVmTwin,
        r.overBudgetSpecs, r.unreachable, r.skipped].flatMap((b) => (b || []).map((x) => x.file))]);
      for (const x of extraSpecs([f])) assert.ok(got.has(x.spec), `${f}: pick-tests names ${x.spec}, CI never schedules it`);
    }
  });
}

// DURATION-BALANCED FAT PIECES (P8 #4548 row 6). The count shard split each fat
// spec into equal TEST COUNTS: hud-layout quarters ran 6.1/8.6/11.8/6.3 min at
// 14 tests each (run 41606130214). tools/ci/fat-shard.mjs LPT-packs the titles
// by measured seconds and run-playwright.mjs runs each piece as a --test-list.
const FAT_SPECS = ["career", "career-season", "career-hub", "hud-layout"].map((f) => `tests/specs/${f}.spec.js`);
const spread = (secs) => Math.max(...secs) / Math.min(...secs);
const pieceSecsOf = (costs, pieces) => pieces.map((idx) => idx.reduce((t, k) => t + costs[k], 0));
const fatPieces = (f) => shards(fit([f], 30, { rank: () => 0, db: EMPTY }), EMPTY, new Set())
  .filter((j) => j.specs === f).length;

test("fat-shard: every fat spec's pieces cover its full title list exactly once, balanced to <= 1.2 by the committed table", () => {
  const db = loadDb(path.join(ROOT, TIMINGS_FILE));
  const worstCount = [];
  for (const f of FAT_SPECS) {
    const titles = specTitles(f);
    assert.ok(titles && titles.length, `${f}: the stub lister read its titles`);
    // declaredTests() may undercount a loop it cannot size (hud-layout: 54 of
    // the 56 a CI run reports); the lister runs the loops, so never fewer.
    assert.ok(titles.length >= declaredTests(f), `${f}: ${titles.length} listed titles under the static count ${declaredTests(f)}`);
    assert.equal(unlistable(titles), null, `${f}: every title round-trips a --test-list line`);
    const n = fatPieces(f);
    assert.ok(n >= 2, `${f} runs as pieces`);
    const plan = fatShardPlan(f, n, db, FAT_UI_SEC_PER_TEST, titles);
    assert.ok(plan, `${f}: a plan for ${n} pieces`);
    const union = plan.pieces.flatMap((p) => p.titles);
    assert.equal(new Set(union).size, union.length, `${f}: no title in two pieces`);
    assert.deepEqual([...union].sort(), [...titles].sort(), `${f}: the pieces are exactly the spec's titles`);
    assert.ok(plan.pieces.every((p) => p.titles.length > 0), `${f}: no empty piece`);
    const secs = plan.pieces.map((p) => p.sec);
    assert.ok(spread(secs) <= 1.2, `${f}: planned piece seconds ${secs.map(Math.round).join("/")} spread ${spread(secs).toFixed(2)} > 1.2`);
    worstCount.push(spread(pieceSecsOf(plan.costs, countSplitPieces(titles.length, n))));
  }
  // The check discriminates: Playwright's count shard of the same table is over it.
  assert.ok(Math.max(...worstCount) > 1.2, `count split spreads ${worstCount.map((x) => x.toFixed(2))}: the balance check would not have caught it`);
});

test("fat-shard: unknown titles are priced at the spec's rate, never dropped", () => {
  const f = "tests/specs/hud-layout.spec.js";
  const db = { specs: { [f]: { t: { "a": [["d", "llvmpipe", 10]], "b": [["d", "llvmpipe", 30]] } } } };
  assert.deepEqual(titleCosts(f, ["a", "b", "new"], db, 45), [10, 30, 20]);
  assert.deepEqual(titleCosts(f, ["x", "y"], EMPTY, 45), [45, 45], "no table at all: the fallback rate");
  // A synthetic 2x skew the count shard keeps and LPT removes.
  const costs = [60, 60, 60, 60, 20, 20, 20, 20];
  assert.equal(spread(pieceSecsOf(costs, countSplitPieces(costs.length, 2))), 3);
  assert.ok(spread(lptPieces(costs, 2).map((p) => p.sec)) <= 1.2);
});

test("fat-shard: the n rewritten legs select every test exactly once, even one the lister missed", () => {
  const f = "tests/specs/hud-layout.spec.js";
  const listed = ["v › one", "v › two", "v › three", "solo", "w › four", "w › five", "w › six"];
  const real = [...listed, "w › added later"];   // a test the stub could not see
  const db = { specs: { [f]: { t: Object.fromEntries(listed.map((t, i) => [t, [["d", "llvmpipe", 10 + 7 * i]]])) } } };
  const outDir = mkTmpDir("fat-shard-");
  const n = 3;
  const hits = new Map(real.map((t) => [t, 0]));
  for (let i = 1; i <= n; i++) {
    const r = fatShardArgs([f, "--retries=0", `--shard=${i}/${n}`], { db, fallbackSec: 45, outDir, titlesOf: () => listed });
    assert.ok(!r.args.some((a) => a.startsWith("--shard")), "the count shard is replaced");
    const flag = r.args.find((a) => a.startsWith("--test-list"));
    assert.ok(flag && r.args.includes(f) && r.args.includes("--retries=0"), `leg ${i}: ${r.args.join(" ")}`);
    const [name, file] = flag.split("=");
    assert.equal(name, i === n ? "--test-list-invert" : "--test-list");
    const lines = fs.readFileSync(file, "utf8").trim().split("\n");
    // rootDir-relative (#4812): a repo-relative "tests/specs/…" line matches no test.
    const head = `specs/hud-layout.spec.js › `;
    assert.ok(lines.every((l) => l.startsWith(head)), `lines name the rootDir-relative file then the title path: ${lines[0]}`);
    const named = new Set(lines.map((l) => l.slice(head.length)));
    for (const t of real) if (named.has(t) !== (name === "--test-list-invert")) hits.set(t, hits.get(t) + 1);
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  assert.deepEqual([...hits].filter(([, k]) => k !== 1), [], "every test runs on exactly one leg");
  // Left alone: no shard, a non-fat spec, a grep, a list it cannot write.
  const keep = (args, titlesOf = () => listed) => fatShardArgs(args, { db, fallbackSec: 45, outDir, titlesOf }).args;
  assert.deepEqual(keep([f]), [f]);
  assert.deepEqual(keep(["tests/specs/smoke.spec.js", "--shard=1/2"]), ["tests/specs/smoke.spec.js", "--shard=1/2"]);
  assert.deepEqual(keep([f, "--grep=x", "--shard=1/2"]), [f, "--grep=x", "--shard=1/2"]);
  assert.deepEqual(keep([f, "--shard=1/2"], () => null), [f, "--shard=1/2"], "unlistable spec: Playwright's count shard");
  assert.deepEqual(keep([f, "--shard=1/2"], () => ["a", "a › b"]), [f, "--shard=1/2"], "a prefix title could claim two tests");
  // The Playwright the lists are written for still reads them.
  const program = path.join(ROOT, "node_modules/playwright/lib/program.js");
  if (fs.existsSync(program)) {
    const src = fs.readFileSync(program, "utf8");
    assert.match(src, /--test-list <file>/);
    assert.match(src, /--test-list-invert <file>/);
  }
});

// #4812: the plan above was balanced, yet hud-layout piece 4/4 ran all 56 tests
// (26-40 min) while 1..3 ran none: the list lines named "tests/specs/…" and
// Playwright matches them against rootDir-relative paths. Only REAL Playwright
// can say what a list selects, so this lists each leg with it (no browser:
// --list loads the config and the spec, ~1 s a call).
const PW_CLI = path.join(ROOT, "node_modules/@playwright/test/cli.js");
const pwListSpawns = new Map();
const pwListFullBySpec = new Map();
const pwListSpawn = (args) => new Promise((resolve, reject) => {
  const env = { ...cleanEnv() };
  delete env.NODE_TEST_CONTEXT;
  const kid = spawn(process.execPath, [PW_CLI, "test", ...args, "--list", "--reporter=json"], { cwd: ROOT, env });
  let out = "", err = "";
  kid.stdout.on("data", (d) => { out += d; });
  kid.stderr.on("data", (d) => { err += d; });
  kid.on("error", reject);
  kid.on("close", () => {
    try {
      const j = JSON.parse(out);
      const ids = [];
      const walk = (s, at) => {
        for (const x of s.suites || []) walk(x, [...at, x.title]);
        for (const sp of s.specs || []) for (const t of sp.tests || [{}]) ids.push([t.projectName, ...at, sp.title].join(" › "));
      };
      for (const s of j.suites || []) walk(s, [s.title]);
      resolve({ rootDir: j.config.rootDir, ids });
    } catch (e) { reject(new Error(`playwright --list ${args.join(" ")}: ${e.message}\n${err.slice(-800)}`)); }
  });
});
/** Derive a leg's listed ids from one cached full-spec list (no second Playwright --list). */
function pwListIdsFromTestList(all, file, args) {
  const flag = args.find((a) => a.startsWith("--test-list"));
  if (!flag) return null;
  const invert = flag.startsWith("--test-list-invert");
  const listPath = flag.slice(flag.indexOf("=") + 1);
  const lines = new Set(fs.readFileSync(listPath, "utf8").trim().split("\n").filter(Boolean));
  const ids = all.ids.filter((id) => {
    const idLine = id.split(" › ").slice(1).join(" › ");
    const hit = lines.has(idLine);
    return invert ? !hit : hit;
  });
  return { rootDir: all.rootDir, ids };
}
const pwList = (args) => {
  const file = args.find((a) => a.endsWith(".spec.js"));
  const listFlag = args.find((a) => a.startsWith("--test-list"));
  if (file && !listFlag && args.length === 1) {
    if (!pwListFullBySpec.has(file)) {
      pwListSpawns.set(file, (pwListSpawns.get(file) || 0) + 1);
      pwListFullBySpec.set(file, pwListSpawn(args));
    }
    return pwListFullBySpec.get(file);
  }
  if (file && listFlag && pwListFullBySpec.has(file)) {
    return pwListFullBySpec.get(file).then((all) => {
      const derived = pwListIdsFromTestList(all, file, args);
      if (derived) return derived;
      pwListSpawns.set(file, (pwListSpawns.get(file) || 0) + 1);
      return pwListSpawn(args);
    });
  }
  if (file) pwListSpawns.set(file, (pwListSpawns.get(file) || 0) + 1);
  return pwListSpawn(args);
};

test("#4812 fat-shard: real Playwright runs every fat-spec test on exactly one leg, piece n within 1.5x its share", { skip: !fs.existsSync(PW_CLI) && "no @playwright/test" }, async () => {
  const outDir = mkTmpDir("fat-shard-pw-");
  try {
    const db = loadDb(path.join(ROOT, TIMINGS_FILE));
    await Promise.all(FAT_SPECS.map(async (f) => {
      const n = fatPieces(f);
      const all = await pwList([f]);
      assert.equal(path.relative(ROOT, all.rootDir), PW_ROOT_DIR, "Playwright's rootDir is the one list lines are written against");
      assert.equal(listFile(f), path.relative(all.rootDir, path.join(ROOT, f)).split(path.sep).join("/"));
      const legs = await Promise.all(Array.from({ length: n }, (_, k) => {
        const r = fatShardArgs([f, `--shard=${k + 1}/${n}`], { db, fallbackSec: FAT_UI_SEC_PER_TEST, outDir });
        assert.ok(r.args.some((a) => a.startsWith("--test-list")), `${f} leg ${k + 1}: ${r.note}`);
        return pwList(r.args);
      }));
      const hits = new Map(all.ids.map((id) => [id, 0]));
      for (const leg of legs) for (const id of leg.ids) hits.set(id, (hits.get(id) ?? 0) + 1);
      assert.deepEqual([...hits].filter(([, k]) => k !== 1), [], `${f}: every test on exactly one leg`);
      const sizes = legs.map((l) => l.ids.length);
      const share = all.ids.length / n;
      assert.ok(sizes.every((m) => m > 0), `${f}: no empty leg (${sizes.join("/")})`);
      assert.ok(sizes[n - 1] <= 1.5 * share, `${f}: piece ${n}/${n} lists ${sizes[n - 1]} of ${all.ids.length} tests (share ${share.toFixed(1)}; legs ${sizes.join("/")})`);
      assert.equal(pwListSpawns.get(f) || 0, 1, `${f}: Playwright --list spawned once for this spec in the run`);
    }));
    assert.deepEqual([...pwListSpawns.values()].filter((n) => n !== 1), [], "every fat spec paid for exactly one --list");
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

// #7089 (#6557 P7): DURATION-AWARE hud-layout AND title-fit LEGS. hud-layout's longest-first split is the
// runtime rewrite above (fat-shard.mjs, P8 #4548); these pin the issue's Done-when on recorded data, as
// max/median leg time, and extend the rewrite to title-fit.
const maxOverMedian = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.max(...xs) / (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
// title-fit's per-title medians (s, llvmpipe), read from bot/spec-timings on 2026-11-30 (10 runs each): the
// committed table holds no title-fit rows, so this is the recorded data the CI overlay plans with.
// A large title-fit rewrite that leaves fewer than 30 of these titles: refresh it from that branch.
const TITLE_FIT_RECORDED = new Map([
  ["Phone controller page — fits without a document scroll › landscape 844x390 › menu pad screen: scrollHeight <= innerHeight", 1.0],
  ["Phone controller page — fits without a document scroll › landscape 844x390 › pairing screen: scrollHeight <= innerHeight", 0.6],
  ["Phone controller page — fits without a document scroll › landscape 844x390 › wheel screen: scrollHeight <= innerHeight", 0.9],
  ["Phone controller page — fits without a document scroll › portrait 390x844 › menu pad screen: scrollHeight <= innerHeight", 0.5],
  ["Phone controller page — fits without a document scroll › portrait 390x844 › pairing screen: scrollHeight <= innerHeight", 0.5],
  ["Phone controller page — fits without a document scroll › portrait 390x844 › wheel screen: scrollHeight <= innerHeight", 0.6],
  ["Title doors — a fast double tap is one tap › #mb-designer: a 120 ms double tap lands where a single tap does", 8.1],
  ["Title doors — a fast double tap is one tap › #mb-race: a 120 ms double tap lands where a single tap does", 7.9],
  ["Title doors — a fast double tap is one tap › #mb-season: a 120 ms double tap lands where a single tap does", 7.6],
  ["Title doors — a fast double tap is one tap › #mb-settings: a 120 ms double tap lands where a single tap does", 7.6],
  ["Title doors — a fast double tap is one tap › #mb-vs: a 120 ms double tap lands where a single tap does", 7.3],
  ["Wheel Layout keeps keyboard focus inside and Escape returns to the wheel", 0.7],
  ["the companion fallback opens Appearance and consumes its return parameter", 3.2],
  ["title fit 844x390 › boots export without a scroll", 3.8],
  ["title fit 844x390 › boots export-w40-stack without a scroll, then every stored layout", 33.4],
  ["title fit 844x390 › boots fresh without a scroll", 3.4],
  ["title fit 852x283-safari › boots export without a scroll", 4.3],
  ["title fit 852x283-safari › boots export-w40-stack without a scroll, then every stored layout", 41.1],
  ["title fit 852x283-safari › boots fresh without a scroll", 3.7],
  ["title fit 852x368-safari › boots export without a scroll", 4.0],
  ["title fit 852x368-safari › boots export-w40-stack without a scroll, then every stored layout", 33.3],
  ["title fit 852x368-safari › boots fresh without a scroll", 3.5],
  ["title fit 852x393-standalone › boots export without a scroll", 4.7],
  ["title fit 852x393-standalone › boots export-w40-stack without a scroll, then every stored layout", 34.6],
  ["title fit 852x393-standalone › boots fresh without a scroll", 9.7],
  ["title fit 932x430 › boots export without a scroll", 3.7],
  ["title fit 932x430 › boots export-w40-stack without a scroll, then every stored layout", 34.6],
  ["title fit 932x430 › boots fresh without a scroll", 3.6],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 40 % boots export to the same rows, doors 44 px and labels readable", 3.6],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 40 % boots fresh to the same rows, doors 44 px and labels readable", 3.2],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 51 % boots export to the same rows, doors 44 px and labels readable", 3.5],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 51 % boots fresh to the same rows, doors 44 px and labels readable", 3.1],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 60 % boots export to the same rows, doors 44 px and labels readable", 3.5],
  ["title fit at a small UI SIZE 852x393-standalone › UI SIZE 60 % boots fresh to the same rows, doors 44 px and labels readable", 3.1],
  ["title fit stale landscape launch 852x393-standalone › boots the export with inner* and visualViewport stale: ICB flags, no keyboard band, no scroll", 3.4],
  ["title fit stale landscape launch 852x393-standalone › boots the export with inner* stale, visualViewport right: ICB flags, no keyboard band, no scroll", 3.2],
  ["title layout controls 852x393-standalone › art size: moves its own piece the right way, no dead travel, persists", 11.3],
  ["title layout controls 852x393-standalone › art x: moves its own piece the right way, no dead travel, persists", 10.7],
  ["title layout controls 852x393-standalone › art y: moves its own piece the right way, no dead travel, persists", 10.6],
  ["title layout controls 852x393-standalone › btns size: moves its own piece the right way, no dead travel, persists", 12.5],
  ["title layout controls 852x393-standalone › btns width: moves its own piece the right way, no dead travel, persists", 11.1],
  ["title layout controls 852x393-standalone › btns x: moves its own piece the right way, no dead travel, persists", 11.5],
  ["title layout controls 852x393-standalone › btns y: moves its own piece the right way, no dead travel, persists", 11.2],
  ["title layout controls 852x393-standalone › title size: moves its own piece the right way, no dead travel, persists", 11.1],
  ["title layout controls 852x393-standalone › title x: moves its own piece the right way, no dead travel, persists", 11.4],
  ["title layout controls 852x393-standalone › title y: moves its own piece the right way, no dead travel, persists", 11.2],
  ["title touch floor 844x390 › the live stored layout paints 44 px doors, and BUTTONS SIZE runs from the floor to the box", 6.2],
  ["title touch floor 852x368 › the live stored layout paints 44 px doors, and BUTTONS SIZE runs from the floor to the box", 12.0],
  ["title touch floor 852x368-safari › the live stored layout paints 44 px doors, and BUTTONS SIZE runs from the floor to the box", 6.4],
  ["title touch floor 852x393-standalone › the live stored layout paints 44 px doors, and BUTTONS SIZE runs from the floor to the box", 6.3],
]);

test("#7089: hud-layout's legs split longest-first by the committed timings, max/median under 1.4", () => {
  const f = "tests/specs/hud-layout.spec.js";
  const db = loadDb(path.join(ROOT, TIMINGS_FILE));
  const titles = specTitles(f);
  const n = fatPieces(f);
  const plan = fatShardPlan(f, n, db, FAT_UI_SEC_PER_TEST, titles);
  assert.ok(plan && n >= 2, `${f}: a ${n}-piece plan`);
  const measured = titles.filter((t) => db.specs[f]?.t?.[t]).length;
  // 39 of 56 on 2026-11-30; the rest are priced at the measured titles' median (titleCosts), never dropped.
  assert.ok(measured >= titles.length / 2, `${f}: only ${measured} of ${titles.length} titles carry recorded times`);
  const lpt = plan.pieces.map((p) => p.sec);
  assert.ok(maxOverMedian(lpt) < 1.4, `LPT legs ${lpt.map(Math.round).join("/")} s: max/median ${maxOverMedian(lpt).toFixed(2)}`);
  // Longest-first: the slowest title opens a leg of its own before any leg takes a second title.
  const order = plan.costs.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, n);
  const firstOf = new Set(order.map(([, i]) => plan.pieces.findIndex((p) => p.titles.includes(titles[i]))));
  assert.equal(firstOf.size, n, "the n slowest titles land on n different legs");
  // Every rewritten leg carries a --test-list, never Playwright's count shard.
  const outDir = mkTmpDir("fat-shard-7089-");
  try {
    for (let i = 1; i <= n; i++) {
      const r = fatShardArgs([f, `--shard=${i}/${n}`], { db, fallbackSec: FAT_UI_SEC_PER_TEST, outDir, titlesOf: () => titles });
      assert.ok(r.args.some((a) => a.startsWith("--test-list")) && !r.args.some((a) => a.startsWith("--shard")), r.note);
    }
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test("#7089: a title-fit --shard leg is rewritten to a duration-balanced test list", () => {
  const f = "tests/specs/title-fit.spec.js";
  assert.ok(BALANCED_SHARD_SPEC.test(f) && !FAT_UI_SPEC.test(f), "balanced at run time, but not billed as a fat UI spec");
  for (const g of FAT_SPECS) assert.ok(BALANCED_SHARD_SPEC.test(g), `${g}: every fat spec stays balanced`);
  const titles = specTitles(f);
  assert.ok(titles && titles.length >= 5, `${f}: the stub lister read its titles`);
  assert.equal(unlistable(titles), null, `${f}: every title round-trips a --test-list line`);
  const known = titles.filter((t) => TITLE_FIT_RECORDED.has(t)).length;
  assert.ok(known >= 30, `${f}: only ${known} of ${titles.length} titles in TITLE_FIT_RECORDED — refresh it`);
  const db = { specs: { [f]: { t: Object.fromEntries([...TITLE_FIT_RECORDED].map(([t, sec]) => [t, [["2026-11-30T00:00:00Z", "llvmpipe", sec]]])) } } };
  const outDir = mkTmpDir("fat-shard-title-fit-");
  try {
    for (const n of [3, 4, 5]) {
      const plan = fatShardPlan(f, n, db, FAT_UI_SEC_PER_TEST, titles);
      const lpt = plan.pieces.map((p) => p.sec);
      const count = pieceSecsOf(plan.costs, countSplitPieces(titles.length, n));
      assert.ok(maxOverMedian(lpt) < 1.4, `${n} legs: LPT ${lpt.map(Math.round).join("/")} s, max/median ${maxOverMedian(lpt).toFixed(2)}`);
      assert.ok(maxOverMedian(count) > 1.4, `${n} legs: the count shard (${count.map(Math.round).join("/")} s) is what this fixes`);
      const hits = new Map(titles.map((t) => [t, 0]));
      for (let i = 1; i <= n; i++) {
        const r = fatShardArgs([f, "--retries=0", `--shard=${i}/${n}`], { db, fallbackSec: FAT_UI_SEC_PER_TEST, outDir, titlesOf: () => titles });
        const flag = r.args.find((a) => a.startsWith("--test-list"));
        assert.ok(flag && !r.args.some((a) => a.startsWith("--shard")), `leg ${i}/${n} keeps the count shard: ${r.args.join(" ")}`);
        const [name, file] = flag.split("=");
        const head = `${listFile(f)} › `;
        const named = new Set(fs.readFileSync(file, "utf8").trim().split("\n").map((l) => l.slice(head.length)));
        for (const t of titles) if (named.has(t) !== (name === "--test-list-invert")) hits.set(t, hits.get(t) + 1);
      }
      assert.deepEqual([...hits].filter(([, k]) => k !== 1), [], `${n} legs: every title-fit test runs on exactly one leg`);
    }
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

// #7089 member 3 (hunt #7249 row 6): a tools/ci or tools/lib module a selection planner imports decides the
// selection too, so an edit to it must fail safe to the full gate like an edit to the planner.
test("#7089: every tools/ci or tools/lib module a selection planner imports is TRACKED", async () => {
  const planners = ["tools/manifest.cjs", ...["pick-tests", "select-specs", "select-budget", "run-playwright", "fat-shard",
    "pick-unit-slices", "node-plan", "geometry-paths", "twinned-specs", "change-kind"].map((x) => `tools/ci/${x}.mjs`)];
  const missing = [];
  for (const p of planners) {
    assert.ok(TRACKED.some((re) => re.test(p)), `${p} is a planner and must be TRACKED`);
    const src = fs.readFileSync(path.join(ROOT, p), "utf8");
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\(\s*|\brequire\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
      const dep = path.posix.normalize(path.posix.join(path.posix.dirname(p), m[1]));
      if (/^tools\/(ci|lib)\//.test(dep) && !TRACKED.some((re) => re.test(dep))) missing.push(`${dep} <- ${p}`);
    }
  }
  assert.deepEqual(missing, [], "add each to TRACKED (select-specs.mjs)");
  // tooling-fast runs the docs-only set change-kind classifies for; both are named in the hunt row.
  for (const f of ["tools/ci/tooling-fast.mjs", "tools/ci/docs-fast-tests.mjs"]) assert.ok(TRACKED.some((re) => re.test(f)), f);
  // ...and the node plan runs every unit slice for the docs-only classifier, not a scoped one.
  const { RUN_ALL_PATHS } = await import("../../tools/ci/node-plan.mjs");
  for (const f of ["tools/ci/change-kind.mjs", "tools/ci/docs-fast-tests.mjs"]) assert.ok(RUN_ALL_PATHS.some((re) => re.test(f)), `${f} in RUN_ALL_PATHS`);
});

test("W31 row 12: a renderer, loop or vendor edit runs the unpinned shipped-defaults spec", async () => {
  const { select: sel } = await import("../../tools/ci/select-specs.mjs");
  const { GAME_REL } = await import("../helpers/game-source.mjs");
  for (const f of ["js/render/three/tlx.js", GAME_REL, "vendor/three-0.187.0/three.core.min.js"]) {
    const r = sel(undefined, DEFAULT_BUDGET_MIN, { files: [f] });
    const got = [r.selected, r.oversize, r.overflow, r.spill, r.overBudgetRun].flatMap((b) => (b || []).map((x) => x.file));
    assert.equal(got.filter((x) => x === "tests/specs/shipped-defaults.spec.js").length, 1, `${f}: ${got.length} planned`);
  }
});

// A CIRCUIT-SCOPED PLAN NEVER CARRIES A ZERO-TEST LEG (#6036). props-over-road is one test per circuit, filtered by
// APEX_CIRCUITS, but the count billed it for all 52: a Spa-only diff split it into --shard=1/2 + 2/2 of a 1-test
// run, and the empty 2/2 failed the selected verdict as "ran zero tests" (run 44833050900). The roster now counts
// the scoped circuits a spec's own loop holds; a spec whose loop holds none (tracks-walls-a for a circuit in b's
// half) goes to outOfScope instead of a leg.
test("a roster spec that honours APEX_CIRCUITS is billed for the scoped circuits it holds", () => {
  const por = "tests/specs/props-over-road.spec.js", tr = "tests/specs/terrain-over-road.spec.js";
  assert.equal(honoursCircuitScope(por), true);
  assert.equal(declaredTestsIn(por, ["spa"]), 1);
  assert.equal(declaredTestsIn(por, ["spa", "monza"]), 2);
  assert.ok(declaredTests(por) > 40, "unscoped it is still the whole roster");
  const halves = ["a", "b"].map((h) => declaredTestsIn(`tests/specs/tracks-walls-${h}.spec.js`, ["spa"]));
  assert.deepEqual(halves.slice().sort(), [0, 1], `spa sits in exactly one tracks-walls half: ${halves}`);
  assert.equal(honoursCircuitScope(tr), false, "terrain-over-road's audit roster ignores APEX_CIRCUITS");
  assert.equal(declaredTestsIn(tr, ["spa"]), declaredTests(tr), "so it keeps the whole-roster count");
});
// The oracle is NOT the counter: each roster spec's real scoped count, read from js/circuits the way its loop reads it.
const ROSTER = fs.readdirSync(path.join(ROOT, "js/circuits")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();
const half = (i) => { const n = Math.ceil(ROSTER.length / 2); return ROSTER.slice(i * n, (i + 1) * n); };
const REAL_SCOPED = {
  "tests/specs/props-over-road.spec.js": (ids) => ROSTER.filter((id) => ids.includes(id)).length,
  "tests/specs/tracks-walls-a.spec.js": (ids) => half(0).filter((id) => ids.includes(id)).length,
  "tests/specs/tracks-walls-b.spec.js": (ids) => half(1).filter((id) => ids.includes(id)).length,
};
for (const file of ["js/circuits/spa.js", "js/circuits/scenery/spa.js", "js/circuits/bahrain.js"]) {
  test(`a ${file}-only diff plans no leg that runs zero tests`, () => {
    for (const budget of [5, DEFAULT_BUDGET_MIN]) {
      const r = select(undefined, budget, { files: [file], overflowShards: 0 });
      assert.equal(r.circuits.length, 1, `scoped to one circuit: ${r.circuits}`);
      for (const j of shards(r)) {
        const specs = j.specs.split(" ");
        const real = specs.reduce((n, f) => n + (REAL_SCOPED[f] ? REAL_SCOPED[f](r.circuits) : declaredTests(f) ?? 1), 0);
        const pieces = j.shard ? Number(j.shard.split("/")[1]) : 1;
        assert.ok(real >= pieces, `${j.name} (${j.specs} ${j.shard}) runs ${real} test(s) across ${pieces} piece(s)`);
      }
      for (const x of r.outOfScope) assert.equal(REAL_SCOPED[x.file](r.circuits), 0, `${x.file} is out of scope`);
    }
  });
}

// THE NO-DROP TAIL (2026-11-21): a wide PR's ready plan dropped routed specs with overflow and spill full
// (#5978, #5296, #5617), and each drop cost a hand-dispatched browser-group run plus a draft->ready flip.
test("noDrop: a synthetic wide diff that drops N routed specs under the bounded caps now schedules them all", () => {
  const all = fs.readdirSync(path.join(ROOT, "tests/specs")).filter((f) => f.endsWith(".spec.js"))
    .map((f) => "tests/specs/" + f);
  // Every spec measured at 300 s: far more work than overflow + spill + the over-budget pool can afford.
  const row = (n) => ({ s: [1, 2, 3].map((i) => [`2026-11-1${i}T00:00:00Z`, "llvmpipe", 300, n]) });
  const db = { specs: Object.fromEntries(all.map((f) => [f, row(declaredTests(f) || 1)])) };
  const opts = { db, rank: () => 3 };
  const bounded = fit(all, DEFAULT_BUDGET_MIN, opts);
  const dropped = (r) => [...r.skipped, ...r.overBudgetSpecs].map((s) => s.file).sort();
  const lost = dropped(bounded);
  assert.ok(lost.length > 5, `fixture: the bounded plan drops several routed specs (${lost.length})`);
  const tail = fit(all, DEFAULT_BUDGET_MIN, { ...opts, noDrop: true });
  assert.deepEqual(dropped(tail), [], "nothing routed is dropped");
  const tailed = [...tail.spill, ...tail.overBudgetRun].filter((s) => s.tail).map((s) => s.file).sort();
  assert.deepEqual(tailed, lost, "exactly the specs the caps dropped ride the tail");
  // Everything the bounded plan scheduled is scheduled the same way: the tail only adds.
  for (const k of ["selected", "overflow", "oversize", "unreachable", "unreadable"])
    assert.deepEqual(tail[k].map((s) => s.file), bounded[k].map((s) => s.file), `${k} unchanged`);
  assert.deepEqual(tail.spill.filter((s) => !s.tail).map((s) => s.file), bounded.spill.map((s) => s.file));
  assert.deepEqual(tail.overBudgetRun.filter((s) => !s.tail).map((s) => s.file), bounded.overBudgetRun.map((s) => s.file));
  // And shards() gives every tail spec a leg.
  const planned = new Set(shards(tail, db).flatMap((j) => j.specs.split(" ")));
  for (const f of lost) assert.ok(planned.has(f), `${f} has a matrix leg`);
  // A tail over-budget spec keeps its declared per-test figure (its job's kill timer derives from it).
  for (const s of tail.overBudgetRun.filter((x) => x.tail)) assert.ok(s.ownTimeoutSec > 0, `${s.file} keeps ownTimeoutSec`);
});

test("noDrop: select() turns it on for every plan but the draft's --overflow-shards 0", () => {
  const files = ["tests/helpers/fixtures.js"]; // the whole-suite route
  const dropped = (r) => r.skipped.length + r.overBudgetSpecs.length;
  // Starve the pools so the bounded cut drops on the committed timings, whatever they say.
  const tight = { files, overflowShards: 1, overBudgetShards: 0 };
  const off = select(undefined, DEFAULT_BUDGET_MIN, { ...tight, noDrop: false });
  assert.ok(dropped(off) > 0, `fixture: the starved bounded plan drops (${dropped(off)})`);
  const on = select(undefined, DEFAULT_BUDGET_MIN, tight);
  assert.equal(dropped(on), 0, "the default ready/nightly plan drops nothing");
  // The draft plan (overflow 0) keeps the bounded cut: its drop only warns, by design.
  const draft = select(undefined, 5, { files, overflowShards: 0 });
  const draftBounded = select(undefined, 5, { files, overflowShards: 0, noDrop: false });
  assert.deepEqual(draft.shards, draftBounded.shards, "the draft plan is unchanged");
  assert.deepEqual(draft.skipped, draftBounded.skipped);
  // A small PR's plan has nothing to drain: identical with or without the tail.
  for (const f of ["js/ui/hud.js", "js/core/log.js"]) {
    const a = select(undefined, DEFAULT_BUDGET_MIN, { files: [f] });
    const b = select(undefined, DEFAULT_BUDGET_MIN, { files: [f], noDrop: false });
    assert.deepEqual(a.shards, b.shards, `${f}: the plan is unchanged`);
  }
});

test("noDrop: the plan is deterministic for a given input (same head, base, timings and failed list)", () => {
  // #5986's second ready run dropped a different set; with no drops the set cannot drift, and for a fixed input the
  // plan itself must not drift either (what can still differ between runs is the INPUT: the bot/spec-timings
  // overlay and the .selected-failed.txt cache).
  const files = ["tests/helpers/fixtures.js"];
  const a = select(undefined, DEFAULT_BUDGET_MIN, { files });
  const b = select(undefined, DEFAULT_BUDGET_MIN, { files });
  assert.deepEqual(a.shards, b.shards, "identical matrix");
  assert.deepEqual([a.skipped, a.overBudgetSpecs], [[], []], "and a whole-suite route drops nothing");
});

test("never more --shard pieces than tests: an empty shard runs zero tests and fails selected-verdict", () => {
  // PR #6525 run 45577534643: oversize-perf-boost-press-pipelines-gl 1of2 / 2of2
  // ({tests: 1, sec: 202} each); Playwright gave 2of2 nothing.
  const legs = (file, tests, sec) => shards({ selected: [], oversize: [{ file, tests, sec, rank: 0 }] }, EMPTY, new Set())
    .filter((j) => j.specs.includes(file));
  const fx = (name) => `fixture-${"specs"}/${name}.spec.js`; // not a real file
  const pr6525 = legs(fx("perf-one-test"), 1, 404);
  assert.equal(pr6525.length, 1, "a 1-test spec runs as exactly one leg");
  assert.equal(pr6525[0].shard, "", "and is not a --shard piece");
  assert.ok(pr6525[0].timeout <= MAX_SELECTED_JOB_MIN, "a leg the packed ceiling holds keeps it");
  const long = legs(fx("perf-long-test"), 1, 20 * TARGET_SHARD_SEC);
  assert.equal(long.length, 1, "a too-long single test is one leg, not a split");
  assert.ok(long[0].timeout > MAX_SELECTED_JOB_MIN && long[0].timeout <= FAT_UI_SELECTED_JOB_MIN,
    `and gets the larger ceiling (${long[0].timeout} min)`);
  const fatFile = fx("career");
  assert.ok(FAT_UI_SPEC.test(fatFile), "the fixture takes the fat-UI branch");
  const fat = legs(fatFile, 3, 40 * 60 * 60);
  assert.ok(fat.length >= 1 && fat.length <= 3, `a 3-test fat spec yields at most 3 pieces (${fat.length})`);
  const hud = legs(fx("hud-layout"), 3, 60);
  assert.ok(HUD_LAYOUT_MIN_PIECES > 3 && hud.length === 3, `the HUD floor never exceeds the test count (${hud.length})`);
  assert.equal(legs(fx("career"), 1, 60).length, 1, "a 1-test fat spec is one piece, not FAT_UI_MIN_PIECES");
  assert.equal(legs(fx("perf-three-test"), 3, 40 * 60 * 60).length, 3,
    "a 3-test spec that wants many pieces gets one per test");
});

test("#7507 member 1: each save / career source alone selects persistence-dom (the spec #7485 went red on unseen)", () => {
  const spec = "tests/specs/persistence-dom.spec.js";
  for (const f of ["js/career/career.js", "js/career/save-migrate.js", "js/career/career-planning.js",
    "js/ui/save-health.js", "js/ui/select-screen.js"]) {
    assert.ok(specsAffectedBySource([f]).includes(spec), `${f} pins ${spec}`);
    const plan = select("HEAD", DEFAULT_BUDGET_MIN, { files: [f] });
    const legs = shards(plan).flatMap((j) => j.specs.split(" ")).map((x) => x.replace(/^\.\//, ""));
    assert.ok(legs.includes(spec), `${f} alone runs ${spec} (shards: ${legs.length})`);
  }
  assert.ok(!specsAffectedBySource(["js/career/career-ui.js"]).includes(spec), "the pin is these five files, not all of js/career/");
});

test("a quarantined spec's retry leg holds BOTH attempts' timeouts, or plans no retry", () => {
  // PR #7824 run 46569872916: oversize-perf-boost-press-pipelines-gl (900 s per test, quarantined, --retries=1)
  // was clamped to MAX_SELECTED_JOB_MIN and cancelled at 18.3 min with no junit, so the quarantine never applied.
  const f = "tests/specs/perf-boost-press-pipelines-gl.spec.js";
  const r = { oversize: [{ file: f, tests: 1, ownTimeoutSec: 900, sec: 652 }] };
  const [q] = shards(r, EMPTY, new Set([f]));
  assert.equal(q.retries, 1, "the quarantined leg keeps its retry");
  assert.ok(q.timeout >= 2 * 15 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN,
    `cap ${q.timeout} min cannot hold two 900 s attempts plus setup and wrap-up`);
  assert.ok(q.timeout <= RETRY_SELECTED_JOB_MIN, "the retry ceiling bounds it");
  // (b) the same spec unquarantined: unchanged, retries 0 under the packed ceiling.
  const [plain] = shards(r, EMPTY, new Set());
  assert.equal(plain.retries, 0);
  assert.equal(plain.timeout, shardCapMin(652, 900, MAX_SELECTED_JOB_MIN));
  // (c) MAX_SELECTED_JOB_MIN still caps non-retry legs: a normal leg's plan ignores the retry ceiling.
  const normal = { oversize: [{ file: "tests/specs/smoke.spec.js", tests: 30, sec: 300 }] };
  const legs = shards(normal, EMPTY, new Set());
  assert.ok(legs.length >= 1 && legs.every((j) => j.retries === 0 && j.timeout <= MAX_SELECTED_JOB_MIN
    && j.timeout === shardCapMin(j.sec, j.perTest, MAX_SELECTED_JOB_MIN)), "a non-retry leg's cap is unchanged");
  // A retry that cannot fit even the retry ceiling plans --retries=0, so its one timeout writes a junit.
  const huge = { oversize: [{ file: f, tests: 1, ownTimeoutSec: 1500, sec: 652 }] };
  const [h] = shards(huge, EMPTY, new Set([f]));
  assert.equal(retryFits(1500, 1, RETRY_SELECTED_JOB_MIN), false);
  assert.equal(h.retries, 0, "an unfittable retry is planned away");
  assert.ok(h.timeout >= 25 + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN, "the single attempt still fits its cap");
});

test("#7916 m4: a train's carried failed specs run even when its diff does not route them; --failed-from only reorders", async () => {
  const W31 = await import("../../tools/ci/select-specs.mjs");
  const planned = (r) => [r.selected, r.oversize, r.overflow, r.spill, r.overBudgetRun].flatMap((b) => (b || []).map((x) => x.file));
  const X = "tests/specs/offline-precache.spec.js";
  const plain = W31.select(undefined, DEFAULT_BUDGET_MIN, { files: ["js/fx/skidmarks.js"], failed: [X] });
  assert.ok(!planned(plain).includes(X), "a carried failure this diff does not route is dropped (fail-fast order only)");
  const train = W31.select(undefined, DEFAULT_BUDGET_MIN, { files: ["js/fx/skidmarks.js"], mustRun: [X, ["tests/specs", "no-such.spec.js"].join("/"), "../x.spec.js"] });
  assert.ok(planned(train).includes(X), "the train's must-run spec is planned");
  assert.deepEqual(train.mustRun, [X], "only existing spec files ride");
});

test("riskOrder: a train lists its likeliest red first (edited, then failed before, then imported, then routed); same legs", async () => {
  const { riskOrder } = await import("../../tools/ci/select-specs.mjs");
  const spec = (n) => ["tests", "specs", `${n}.spec.js`].join("/");
  const ranks = { [spec("edited")]: 0, [spec("failed")]: 1, [spec("imports")]: 2 };
  const rank = (f) => ranks[f] ?? 3;
  const legs = [
    { name: "selected-1", specs: `${spec("routed-a")} ${spec("routed-b")}` },
    { name: "selected-2", specs: `${spec("routed-c")} ${spec("imports")}` },
    { name: "oversize-failed-1of2", specs: spec("failed") },
    { name: "packed-1", specs: spec("routed-d") },
    { name: "oversize-edited", specs: spec("edited") },
    { name: "oversize-failed-2of2", specs: spec("failed") },
  ];
  const out = riskOrder(legs, rank);
  assert.deepEqual(out.map((j) => j.name), ["oversize-edited", "oversize-failed-1of2", "oversize-failed-2of2", "selected-2", "selected-1", "packed-1"],
    "lowest rank first; a tie keeps shards()'s order");
  assert.deepEqual([...out].sort((a, b) => a.name.localeCompare(b.name)), [...legs].sort((a, b) => a.name.localeCompare(b.name)), "the same leg objects, nothing added or dropped");
  assert.equal(out[0], legs[4], "objects are reordered, not copied");
  assert.deepEqual(riskOrder([{ name: "x", specs: "" }], () => NaN).map((j) => j.name), ["x"], "an unknown rank reads as routed");
});

test("applyBotSpecTimings unions origin/bot/spec-timings when the ref exists and fails soft otherwise", async () => {
  const { applyBotSpecTimings } = await import("../../tools/ci/select-specs.mjs");
  const { initRepo, commitAll } = await import("../helpers/git-fixture-env.mjs");
  const dir = mkTmpDir("bot-timings-");
  try {
    const git = initRepo(dir);
    fs.writeFileSync(path.join(dir, "README"), "x\n");
    commitAll(dir, "base");
    const missing = {};
    assert.equal(applyBotSpecTimings({ root: dir, env: missing }), "committed");
    assert.equal(missing.APEX_SPEC_TIMINGS, undefined);
    const preset = { APEX_SPEC_TIMINGS: "/already/set.json" };
    assert.equal(applyBotSpecTimings({ root: dir, env: preset }), "env");
    assert.equal(preset.APEX_SPEC_TIMINGS, "/already/set.json", "a CI preset is kept");

    fs.mkdirSync(path.join(dir, "tests/data"), { recursive: true });
    fs.writeFileSync(path.join(dir, "tests/data/spec-timings.json"), "{not json");
    commitAll(dir, "bad");
    git("update-ref", "refs/remotes/origin/bot/spec-timings", "HEAD");
    const bad = {};
    assert.equal(applyBotSpecTimings({ root: dir, env: bad }), "committed", "bad JSON stays on the committed file");
    assert.equal(bad.APEX_SPEC_TIMINGS, undefined);

    const good = '{"specs":{"tests/specs/hud-audit.spec.js":{"s":[],"t":{}}}}\n';
    fs.writeFileSync(path.join(dir, "tests/data/spec-timings.json"), good);
    commitAll(dir, "good");
    git("update-ref", "refs/remotes/origin/bot/spec-timings", "HEAD");
    const out = path.join(dir, "overlay.json");
    const over = {};
    assert.equal(applyBotSpecTimings({ root: dir, env: over, file: out }), "overlay");
    assert.equal(over.APEX_SPEC_TIMINGS, out);
    assert.equal(fs.readFileSync(out, "utf8"), good);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("megaShardPlan's default db is the committed timings file, never APEX_SPEC_TIMINGS", () => {
  const megas = ["tests/specs/career.spec.js", "tests/specs/quali.spec.js"];
  const prev = process.env.APEX_SPEC_TIMINGS;
  const fake = path.join(ROOT, "scratch", "mega-overlay-probe.json");
  fs.mkdirSync(path.dirname(fake), { recursive: true });
  fs.writeFileSync(fake, JSON.stringify({ specs: { "tests/specs/career.spec.js": { s: [["2026-12-01T00:00:00Z", "llvmpipe", 1, 1], ["2026-12-02T00:00:00Z", "llvmpipe", 1, 1], ["2026-12-03T00:00:00Z", "llvmpipe", 1, 1]], t: {} } } }));
  process.env.APEX_SPEC_TIMINGS = fake;
  try {
    assert.deepEqual([...megaShardPlan(megas, 4)], [...megaShardPlan(megas, 4, loadDb(path.join(ROOT, TIMINGS_FILE)))]);
  } finally {
    if (prev === undefined) delete process.env.APEX_SPEC_TIMINGS;
    else process.env.APEX_SPEC_TIMINGS = prev;
    fs.rmSync(fake, { force: true });
  }
});

test("a js/ui/hud.js select-specs plan matches the CI overlay when origin/bot/spec-timings exists, else the committed file", () => {
  const filesOf = (r) => [r.selected, r.oversize, r.overflow, r.spill, r.overBudgetRun].flatMap((b) => (b || []).map((s) => s.file));
  const run = (extra) => {
    const env = { ...cleanEnv() };
    if (extra === undefined) delete env.APEX_SPEC_TIMINGS;
    else env.APEX_SPEC_TIMINGS = extra;
    const r = spawnSync(process.execPath, ["tools/ci/select-specs.mjs", "--files", "js/ui/hud.js", "--json"], {
      cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env,
    });
    assert.equal(r.status, 0, r.stderr?.slice(-2000));
    return { plan: JSON.parse(r.stdout), stderr: r.stderr };
  };
  const has = spawnSync("git", ["rev-parse", "--verify", "--quiet", "origin/bot/spec-timings"], { cwd: ROOT, encoding: "utf8" });
  const mentions = (text, needle) => text.split(needle).length > 1;
  if (has.status !== 0) {
    const local = run(undefined);
    assert.equal(mentions(local.stderr, "bot/spec-timings unavailable; committed record only"), true);
    assert.ok(filesOf(local.plan).length > 0, "the committed file still plans the change");
    return;
  }
  const show = execFileSync("git", ["show", "origin/bot/spec-timings:tests/data/spec-timings.json"], {
    cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  JSON.parse(show);
  const preset = path.join(ROOT, "scratch", "ci-spec-timings.json");
  fs.mkdirSync(path.dirname(preset), { recursive: true });
  fs.writeFileSync(preset, show);
  try {
    const local = run(undefined);
    const ci = run(preset);
    assert.equal(mentions(local.stderr, "committed record + bot/spec-timings overlay"), true);
    assert.equal(mentions(ci.stderr, "bot/spec-timings unavailable"), false);
    assert.deepEqual(filesOf(local.plan), filesOf(ci.plan), "local select-specs and the CI overlay name the same specs");
    assert.deepEqual(local.plan.shards, ci.plan.shards);
  } finally { fs.rmSync(preset, { force: true }); }
});

// The same fixture pick-tests.test.mjs pins (#10572): comment rewording is the docs tier, one code token is not.
const COMMENT_ONLY_DIFF = `diff --git a/js/physics/tyre-model.js b/js/physics/tyre-model.js
index 1111111..2222222 100644
--- a/js/physics/tyre-model.js
+++ b/js/physics/tyre-model.js
@@ -10,7 +10,8 @@
 /**
- * Old wording of the wear curve.
+ * New wording of the wear curve,
+ * now on two lines.
  */
 function wear(t) {
-  // grip falls off past the cliff
+  // grip falls off past the cliff (#123)
   return t * 0.5;
@@ -40,5 +41,5 @@
    * the middle of a long JSDoc block: the hunk opens inside it
-   * stale line
+   * fresh line
    */
   const k = 2; /* trailing block */
-  /* one-line block */
+  /* one-line block, reworded */
`;
const ONE_TOKEN_DIFF = COMMENT_ONLY_DIFF.replace("   return t * 0.5;", "-  return t * 0.5;\n+  return t * 0.6;");

test("select() and recall: a comment-only JS diff selects the docs tier; one code token stays on the code path (#10604)", () => {
  const f = "js/ui/hud.js";
  assert.equal(commentOnlyDiff(COMMENT_ONLY_DIFF), true);
  assert.equal(commentOnlyDiff(ONE_TOKEN_DIFF), false);
  assert.ok(pick([f], { diffs: { [f]: COMMENT_ONLY_DIFF } }).get("tooling-fast")?.has(COMMENT_ONLY_REASON));
  const docs = select(undefined, DEFAULT_BUDGET_MIN, { files: [f], diffs: { [f]: COMMENT_ONLY_DIFF } });
  assert.equal(docs.reason, "docs");
  assert.deepEqual(docs.groups, []);
  assert.deepEqual(docs.selected, []);
  assert.deepEqual(docs.coverageGaps, []);
  const plain = select(undefined, DEFAULT_BUDGET_MIN, { files: [f] });
  const code = select(undefined, DEFAULT_BUDGET_MIN, { files: [f], diffs: { [f]: ONE_TOKEN_DIFF } });
  const absent = select(undefined, DEFAULT_BUDGET_MIN, { files: [f], diffs: {} });
  assert.equal(code.reason, plain.reason);
  assert.notEqual(code.reason, "docs");
  assert.deepEqual(code.groups, plain.groups);
  assert.deepEqual(absent.groups, plain.groups, "a path with no diff stays on the code path");
  assert.equal(plain.groups.some((g) => g === "test:tiny"), true, "the code path still routes the boot group");
  const tracked = "tools/ci/select-specs.mjs";
  const infra = select(undefined, DEFAULT_BUDGET_MIN, { files: [tracked], diffs: { [tracked]: COMMENT_ONLY_DIFF } });
  const infraPlain = select(undefined, DEFAULT_BUDGET_MIN, { files: [tracked] });
  assert.equal(infra.reason, "infra");
  assert.deepEqual(infra.groups, infraPlain.groups, "a tracked path keeps its path rules");
  const recalled = replay([f], 15, { diffs: { [f]: COMMENT_ONLY_DIFF } });
  assert.equal(recalled.reason, "docs");
  assert.deepEqual(recalled.groups, []);
  assert.deepEqual(recalled.selected, []);
  const recalledCode = replay([f], 15, { diffs: { [f]: ONE_TOKEN_DIFF } });
  const recalledPlain = replay([f]);
  assert.equal(recalledCode.reason, recalledPlain.reason);
  assert.deepEqual(recalledCode.groups, recalledPlain.groups);
  assert.deepEqual(replay([f], 15, { diffs: {} }).groups, recalledPlain.groups);
  assert.equal(recalledPlain.groups.some((g) => g === "test:tiny"), true);
});

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

test("Pages select-all does not content-diff a change that includes a tracked path (#10812)", () => {
  const hud = "js/ui/hud.js";
  const built = contentDiffs([hud], [EMPTY_TREE]);
  assert.equal(typeof built, "object");
  assert.notEqual(built, null);
  assert.equal(typeof built[hud], "string");
  const files = [hud, "tools/ci/select-specs.mjs"];
  assert.equal(contentDiffs(files, [EMPTY_TREE]), null, "a tracked path makes the docs tier unreachable, so no per-file diff is built");
  const leg = { before: EMPTY_TREE, files };
  const plan = select(EMPTY_TREE, DEFAULT_BUDGET_MIN, { history: [leg] });
  const plain = select(EMPTY_TREE, DEFAULT_BUDGET_MIN, { history: [leg], diffs: {} });
  assert.equal(plan.reason, "infra");
  assert.deepEqual(plan.groups, plain.groups);
});

// #13678 item 2: FFD keeps the leg count, LPT evens the legs.
test("lptRebalance evens FFD's legs without changing their count", () => {
  const it = (sec, tests = 1) => ({ sec, tests });
  // FFD to 360 s: [200+150] [140+120+60] [50] -> loads 350, 320, 50.
  const ffd = [{ items: [it(200), it(150)], sec: 350 }, { items: [it(140), it(120), it(60)], sec: 320 }, { items: [it(50)], sec: 50 }];
  const out = lptRebalance(ffd, 0);
  assert.ok(out, "LPT improves this plan");
  assert.equal(out.length, 3, "same bin count");
  const secs = out.map((b) => b.sec);
  assert.equal(secs.reduce((a, b) => a + b, 0), 720, "no seconds lost or added");
  assert.equal(out.flatMap((b) => b.items).length, 6, "every item placed once");
  assert.ok(Math.max(...secs) < 350, `heaviest leg drops below FFD's 350 s: ${secs}`);
  assert.ok(Math.max(...secs) / Math.min(...secs) <= 1.4, `max/min <= 1.4: ${secs}`);
});

test("lptRebalance keeps FFD when it cannot do better, and for one bin", () => {
  const it = (sec) => ({ sec, tests: 1 });
  assert.equal(lptRebalance([{ items: [it(100)], sec: 100 }], 0), null);
  assert.equal(lptRebalance([{ items: [it(300)], sec: 300 }, { items: [it(100)], sec: 100 }], 0), null);
});

test("lptRebalance weighs per-test overhead", () => {
  // Equal billed seconds; the leg of 60 short tests is heavier once overhead counts.
  const bins = [{ items: [{ sec: 100, tests: 60 }, { sec: 100, tests: 60 }], sec: 200 },
    { items: [{ sec: 100, tests: 1 }, { sec: 100, tests: 1 }], sec: 200 }];
  assert.equal(lptRebalance(bins, 0), null, "no overhead: already even");
  const out = lptRebalance(bins, PER_TEST_OVERHEAD_SEC);
  assert.ok(out, "overhead splits the many-test items apart");
  for (const b of out) assert.equal(b.items.filter((x) => x.tests === 60).length, 1);
});

test("shards() packs movable legs within 1.4x and keeps FFD's leg count", () => {
  const db = { specs: {} };
  const sizes = [200, 150, 140, 120, 60, 50];
  const r = { selected: sizes.map((sec, i) => ({ file: `tests/specs/lpt-probe-${i}.spec.js`, tests: 1, sec })) };
  const jobs = shards(r, db, new Set(), 0, true, 4);
  const sel = jobs.filter((j) => /^selected-\d+$/.test(j.name));
  assert.equal(sel.length, 3, "FFD's three legs");
  const ratio = movableLegRatio(jobs);
  assert.ok(ratio != null && ratio <= 1.4, `max/min ${ratio}`);
  assert.deepEqual(sel.flatMap((j) => j.specs.split(" ")).sort(), r.selected.map((x) => x.file).sort());
});

test("movableLegRatio ignores oversize and spill legs", () => {
  const jobs = [{ name: "selected-1", sec: 300 }, { name: "selected-2", sec: 250 },
    { name: "oversize-hud-layout-1of3", sec: 900 }, { name: "spill-1", sec: 20 }];
  assert.equal(movableLegRatio(jobs), 300 / 250);
  assert.equal(movableLegRatio([{ name: "selected-1", sec: 300 }]), null);
});

// #13678 item 4: terrain-over-road's browser loop is path-routed; every other diff names its VM twin.
test("fit() path-routes terrain-over-road: browser loop on track diffs, twin otherwise", async () => {
  const { PATH_ROUTED_SPECS } = await import("../../tools/ci/pick-tests.mjs");
  const spec = "tests/specs/terrain-over-road.spec.js";
  const e = PATH_ROUTED_SPECS[spec];
  assert.ok(e && fs.existsSync(path.join(ROOT, e.twin)), "the twin exists");
  const runs = (c) => [c.selected, c.oversize, c.overflow, c.spill, c.overBudgetRun].some((b) => (b || []).some((x) => x.file === spec));
  for (const f of ["js/track/tracks.js", "js/circuits/monza.js", "tools/lib/over-road-scan.cjs", "js/agent/apex-track.js", spec]) {
    const c = fit([spec], DEFAULT_BUDGET_MIN, { db: EMPTY, changed: [f] });
    assert.ok(runs(c), `${f} runs the browser loop`);
    assert.ok(!c.coveredByPathRoute.some((x) => x.file === spec), `${f}: not path-skipped`);
  }
  for (const f of ["tests/helpers/fixtures.js", "tests/specs/props-over-road.spec.js", "js/ui/hud.js"]) {
    const c = fit([spec], DEFAULT_BUDGET_MIN, { db: EMPTY, changed: [f] });
    assert.ok(!runs(c), `${f} skips the browser loop`);
    const row = c.coveredByPathRoute.find((x) => x.file === spec);
    assert.ok(row && row.twin === e.twin && row.group === "circuits", `${f}: reported as covered by ${e.twin}`);
    assert.ok(!c.coveredByVmTwin.some((x) => x.file === spec), "never a vm-slice twin row (pick-unit-slices G3)");
  }
  assert.ok(runs(fit([spec], DEFAULT_BUDGET_MIN, { db: EMPTY })), "no diff given: the browser copy stays");
  assert.ok(runs(fit([spec], DEFAULT_BUDGET_MIN, { db: EMPTY, changed: ["js/ui/hud.js"], includeTwinned: true })), "--with-twinned keeps it");
});
