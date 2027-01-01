#!/usr/bin/env node
// select-specs — per-SPEC change-aware selection for the blocking CI gate.
// @doc Per-SPEC change-aware selection for the blocking CI job: cuts at `select-budget` capacity and names every skip.
// @section runner
//
// tools/ci/pick-tests.mjs answers "which GROUPS does this change need" for a
// human with a 4-core box and no deadline. A CI job has a budget, and
// tools/ci/select-budget.mjs measured what fits: first at 79.7 s/test
// (SwiftShader, 2026-08-07), now at each spec's own llvmpipe rate or a 7.5 s
// fallback — and per-GROUP selection (71-193 tests) does not fit the gate's
// 10-minute budget (DEFAULT_BUDGET_MIN). So this selects SPECS: the groups
// pick-tests names, decomposed into their spec files, ordered smallest
// declared-test-count first (more distinct specs covered before the budget
// runs out), and cut off when the next spec's declared tests would blow the
// budget.
//
// BUDGETED, NOT SILENT — the CI caller gates on every spec this selects. The
// cut is by declared-test count, so a spec outside the budget must be NAMED;
// skipped/excluded output is part of the gate's honesty contract.
//
//   node tools/ci/select-specs.mjs --since <ref>            # spec list, one per line
//   node tools/ci/select-specs.mjs --since <ref> --json
//   node tools/ci/select-specs.mjs --since <ref> --budget-min 10
//   node tools/ci/select-specs.mjs --files js/ui/hud.js       # a hypothetical change, on any tree
import fs from "node:fs";
import path from "node:path";
import { gitOut } from "../lib/git-run.mjs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pick, stripSpecOwner, extraSpecs, jsDiffs, commentOnlyGroups, PATH_ROUTED_SPECS, pathRoutes } from "./pick-tests.mjs";
import { MEASURED, capacity, declaredTests, declaredTestsIn, caseModules, caseModuleIds, scopedCaseModules, specSecPerTest, timings, specAst, specSource } from "./select-budget.mjs";
import { loadDb, TIMINGS_FILE } from "./spec-timings.mjs";
import { ADAPTED, ADAPTED_RUNNER, isAdapted, isTwinned, twinOf } from "./twinned-specs.mjs";
import { FAT_UI_SPEC } from "./fat-shard.mjs";
import { changedPaths, firstParentChanges } from "../lib/changed-files.mjs";
import { readImpactPins, specsAffectedByImpact } from "../lib/impact-map.mjs";
import { changeKind, readyBrowserExempt, DOCS_ONLY, isSelectorDocs } from "./change-kind.mjs";
import { expandScript } from "../gen/gen-test-groups.mjs";
import { referencesIn } from "../check/cross-file-paths.mjs";
import { loadQuarantine } from "../../tests/helpers/flaky-policy.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The selected gate's settings, per select-budget's table. It has no retry so a
// failure reports promptly while smoke retains the retry used for deploy safety.
//
// 180, NOT 120. The budget model reasons about the MEAN test (79.7 s), but a
// per-test timeout has to clear the SLOWEST one, and it did not. Measured on an
// idle box, 2026-09-04, one worker, no contention:
//
//   physics-fixes    "lap distance ... through Monaco"   124.2 s   (over 120 outright)
//   (albert-park-foundation is ADAPTED: 2/2 in 4.5 s under the VM twin — no longer a timeout driver)
//
// So Monaco failed EVERY time the selector picked it, on a tree where it passes.
// Worse, the
// carry-forward cache then re-ran both first on every later push to the branch,
// which made a budget defect look like a spreading regression and cost three
// deploys. Neither is slow in the loop — Monaco's sibling test in the same file
// runs 100 steps and still takes 57 s, so ~55 s of each is Monaco boot + track
// build, which no test-side change removes. (Skipping the render via
// headless(true) was tried: 124.2 -> 120.4 s. Not the cost.)
//
// 180 clears the slowest measured spec by 44%. Re-derive ci.yml's
// `timeout-minutes` with it: cap >= (tests x timeout) + setup + margin.
export const SELECTED_GATE = { retries: 0, perTestTimeoutSec: 180 };
/** Browser-leg LANES (2026-10-15): ci.yml's `selected` job carries a job-level
 *  concurrency group `selected-lane-<lane>` with `queue: max` on pull requests,
 *  so at most LANES selected legs run fleet-wide at once and the rest wait
 *  WITHOUT holding a runner or being cancelled (up to 100 pending per group).
 *  The order is by the time each leg started waiting, and "ordering is not
 *  guaranteed" (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax,
 *  `concurrency.queue`, read 2026-11-18): plan on no order. No tool caps whole ready RUNS any more (#3013);
 *  this caps legs in GitHub.
 *  24, measured 2026-10-15 22:43Z: 17 ready runs held 2–22 legs each (median
 *  ~9, not the ~4 the first value of 12 assumed), 55 legs sat pending in lanes
 *  while only 17–22 of the 40 Linux slots ran. 24 lanes + the train's own legs
 *  (~5) + fast tiers and node rows (~6–8) + smoke (1) stays under 40.
 *  28 since 2026-11-20 (D-038): at ~18:18Z 21 legs ran while 411 waited in lanes and only 26 of the
 *  40 Linux runners were busy; 28 + GROUP_LANES (8, remote-group.mjs) = 36 at worst, so 4 runners
 *  stay free for land, Pages and the fast tier.
 *  20 since 2026-12-02 (#7517 phase 1, D1 A; #7916 m1): the browser legs were to leave ubuntu-latest for
 *  `vars.APEX_CI_BROWSER_RUNNER`, and while that variable is unset (selected legs of run 46816096049 still ran on
 *  ubuntu-latest) the GitHub-hosted fallback drops to 20, so 20 + GROUP_LANES 8 = 28 of 40 leaves 12 runners for
 *  land, Pages, the train and the fast tier. A run on the variable runner reads APEX_CI_LANES (ciLanes) instead. */
export const LANES = 20;
/** THE LANE COUNT AS A REPO VARIABLE (D-LANES, 2026-11-20). LANES above budgets GitHub's 40-slot pool. A run whose
 *  legs go to the variable runner (`vars.APEX_CI_BROWSER_RUNNER`, ci.yml `selected` runs-on) takes no slot of that
 *  pool, so ci.yml's select step hands `APEX_CI_LANES` (`vars.APEX_CI_LANES`) to this planner ONLY under the same
 *  condition as that runs-on: not pull_request_target, not a fork PR, and the runner variable set. A fork or unset
 *  case gets '' and stays at LANES, so it can never flood the GitHub-hosted pool. An integer in [1, MAX_LANES];
 *  anything else (empty, 0, 3.5, "64x", 200) is LANES. Only runs planned after the variable is set use it.
 *  docs/TESTING.md §CI runners. */
export const MAX_LANES = 128;
export function ciLanes(env = process.env) {
  const s = String(env.APEX_CI_LANES ?? "").trim();
  if (!/^\d+$/.test(s)) return LANES;
  const n = Number(s);
  return n >= 1 && n <= MAX_LANES ? n : LANES;
}

/** SMALL RUNS SKIP THE LANES (#5536, 2026-11-18). A plan of at most this many legs
 *  gets lane NO_LANE, and ci.yml gives each of its legs a group of its own
 *  (`selected-run-<run_id>-<index>`, the train's), so it pays only the runner queue.
 *  Measured 11-16 12:43Z to 11-17 16:26Z (#5536 comment of 2026-11-18): the 39 PR runs of 1-2 legs
 *  were 0.7 % of all leg job-minutes, yet their 1-minute legs queued p90 62.6 min
 *  behind wide runs (11+ legs, 97 % of leg-minutes, up to 68) that put 2-3 legs into
 *  every lane at once; run wall p90 67.6 min, estimated 20.7 without the lane.
 *  The legs, specs, caps and retries are unchanged: only the group differs. */
export const SMALL_RUN_LEGS = 2;
export const NO_LANE = -1;

/** A MERGE TRAIN SKIPS THE LANES (PR #5809, orchestrator 2026-11-18 22:17Z): a `train/*` head
 *  (tools/ci/merge-train.mjs TRAIN_PREFIX) is an ordinary `pull_request` run, so its 40-odd legs were
 *  queued in the shared PR lanes (train #5804: 42 legs pending 2.7 h behind 717). Every train leg gets
 *  NO_LANE, i.e. a group of its own per leg, so a train pays only the runner queue, as the lane comment in
 *  ci.yml always said. Read from GITHUB_HEAD_REF (set on pull_request events only); main() passes it. */
export function trainHead(env = process.env) {
  return String(env.GITHUB_HEAD_REF || "").startsWith("train/");
}

/** First lane of a run's legs: GITHUB_RUN_NUMBER mod the lane count (ciLanes, LANES by default). With every run
 *  starting at lane 0, a 9-leg run only ever fed lanes 0–8, so the low lanes
 *  queued every ready PR while the high ones idled. Rotating the start spreads
 *  legs evenly; a run's own legs still land in distinct lanes. */
export function laneBase(env = process.env) {
  const n = Number(env.GITHUB_RUN_NUMBER);
  return Number.isInteger(n) && n > 0 ? n % ciLanes(env) : 0;
}

// These specs already have their own jobs with runner-measured timeout
// policies. Re-running them in the selected job used its generic 120 s cap and
// turned a green 420 s smoke shard into a deterministic false red. Keep them
// named in the selector report, but never put them on its command. NOT A
// REQUIRED CHECK: the Smoke job is not in the branch protection's required
// contexts, so boot coverage in the required "Selected specs" gate comes from
// the boot group's other specs, which select() keeps (see BOOT_FALLBACK_REASONS).
export const FIXED_GATE_SPECS = new Set([
  "tests/specs/smoke.spec.js",
  "tests/specs/physics-characterization.spec.js",
]);

// Opt-in / manual specs: the body is behind an env gate (APEX_SHIMMER=1) and
// nightly-group.mjs lists them as manual with no pass/fail verdict. Selecting
// them without the env makes every test SKIP and the runner treat "all
// skipped" as RED (PR #968 sync: T2 circuit-racing routed material-shimmer
// after a fleet props-tris remeasure). Keep them named in the report; never
// put them on a selected command.
export const MANUAL_OPT_IN_SPECS = new Set([
  "tests/manual/material-shimmer.spec.js",
  // WebKit iPhone-path proxy (#2705): only `npm run test:webkit`
  // (APEX_WEBKIT=1 / --project=webkit). Chromium selected/oversize jobs cannot
  // launch WebKit and must not schedule this file.
  "tests/specs/webkit-boot.spec.js",
]);

/** Fold a numeric constant expression: literals, `+ - * /`, unary `-`, and a
 *  top-level const identifier already in `env` (a Map name -> number). Null
 *  when any part is not constant (15-F4: `BOOT_MS + 240_000`). */
function foldNum(n, env) {
  if (!n) return null;
  if (n.type === "Literal") return typeof n.value === "number" ? n.value : null;
  if (n.type === "Identifier") return env.has(n.name) ? env.get(n.name) : null;
  if (n.type === "UnaryExpression" && (n.operator === "-" || n.operator === "+")) {
    const v = foldNum(n.argument, env);
    return v === null ? null : (n.operator === "-" ? -v : v);
  }
  if (n.type === "BinaryExpression") {
    const a = foldNum(n.left, env), b = foldNum(n.right, env);
    if (a === null || b === null) return null;
    switch (n.operator) {
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return b === 0 ? null : a / b;
      default: return null;
    }
  }
  return null;
}

/** name -> number for every top-level `const X = <constant expr>` (exported or
 *  not) in a parsed module, plus the same from the relative modules it imports
 *  (BOOT_MS lives in tests/helpers/fixtures.js). */
function constEnv(ast, dir, depth = 0) {
  const env = new Map();
  if (depth < 3) {
    for (const d of ast.body) {
      if (d.type !== "ImportDeclaration" || !String(d.source.value).startsWith(".")) continue;
      const f = path.resolve(dir, d.source.value);
      const subAst = specAst(f);   // read and parsed once per process (#13901 m1)
      if (!subAst) continue;
      const sub = constEnv(subAst, path.dirname(f), depth + 1);
      for (const sp of d.specifiers) if (sp.type === "ImportSpecifier" && sub.has(sp.imported.name)) env.set(sp.local.name, sub.get(sp.imported.name));
    }
  }
  for (const d of ast.body) {
    const decl = d.type === "ExportNamedDeclaration" ? d.declaration : d;
    if (decl?.type !== "VariableDeclaration" || decl.kind !== "const") continue;
    for (const v of decl.declarations) {
      if (v.id?.type !== "Identifier") continue;
      const n = foldNum(v.init, env);
      if (n !== null) env.set(v.id.name, n);
    }
  }
  return env;
}

/** Largest test.setTimeout(N) a spec declares, in ms — 0 when none.
 *  THE COST MODEL'S BLIND SPOT, measured on CI run 31233088772: the selector
 *  billed every test at ~80 s, but 8 of the 10 specs it picked declare their
 *  own test.setTimeout of 180-420 s — which OVERRIDES the job's --timeout —
 *  so a "14-minute" selection signed up for 3-7 minutes per test and failed
 *  the job. A spec that reserves more than the selected gate's per-test budget
 *  cannot be billed at those rates and is excluded by name.
 *
 *  The argument is constant-folded (15-F4, 2026-10-10): `BOOT_MS + 240_000`
 *  (garage-out-before-card, 285 s) read as 0 while only literals counted. An
 *  argument that is NOT constant (a variable, a call) is unknown, and unknown
 *  is billed as `test.slow()` — over the cap — never as free. */
export function maxDeclaredTimeout(file, scope = null) {
  const abs = path.join(ROOT, file);
  let env;
  const ast = specAst(abs);   // read and parsed once per process (#13901 m1)
  if (!ast) return 0;
  const UNKNOWN = 3 * SELECTED_GATE.perTestTimeoutSec * 1000;
  let max = 0;
  const declared = (arg) => {
    if (arg.type === "Literal") return typeof arg.value === "number" ? arg.value : UNKNOWN;
    // Most specs use literal timeouts. Resolve imported constants only for expressions.
    env ??= constEnv(ast, path.dirname(abs));
    const v = foldNum(arg, env);
    return v === null ? UNKNOWN : v;
  };
  const walk = (x) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(walk);
    if (x.type === "CallExpression" && x.callee?.type === "MemberExpression"
        && x.callee.object?.name === "test" && x.callee.property?.name === "setTimeout"
        && x.arguments?.[0]) {
      max = Math.max(max, declared(x.arguments[0]));
    }
    // `test.describe.configure({ timeout })` reserves a budget the same way
    // test.setTimeout does (image-grade-visual 480 s, instanced-draw 420 s were
    // invisible to this walker and selectable), and `test.slow()` triples the
    // gate's per-test timeout.
    if (x.type === "CallExpression" && x.callee?.type === "MemberExpression"
        && x.callee.property?.name === "configure" && x.arguments?.[0]?.type === "ObjectExpression") {
      for (const p of x.arguments[0].properties || []) {
        if (p.key && (p.key.name === "timeout" || p.key.value === "timeout") && p.value) max = Math.max(max, declared(p.value));
      }
    }
    if (x.type === "CallExpression" && x.callee?.type === "MemberExpression"
        && x.callee.object?.name === "test" && x.callee.property?.name === "slow") {
      max = Math.max(max, 3 * SELECTED_GATE.perTestTimeoutSec * 1000);
    }
    for (const k of Object.keys(x)) if (k !== "loc" && k !== "range") walk(x[k]);
  };
  walk(ast);
  // A registry spec's test.setTimeout calls live in its case modules (TK2-17).
  for (const m of scope ? scopedCaseModules(file, scope) : caseModules(file)) max = Math.max(max, maxDeclaredTimeout(m));
  return max;
}

/** tests/specs/*.spec.js named by the given npm scripts (globs expanded). A wrapper line
 *  (`run-playwright.mjs --group test:x`, #5427) is read through expandScript, so its files
 *  are tests/groups.json's. */
export function specsOf(scriptNames, scripts) {
  const out = new Set();
  for (const name of scriptNames) {
    const cmd = expandScript(scripts[name]);
    if (!cmd) continue;
    for (const m of cmd.match(/tests\/specs\/[^\s"']+\.spec\.js/g) || []) {
      if (!m.includes("*")) { out.add(m); continue; }
      const re = new RegExp("^" + path.basename(m).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*") + "$");
      for (const f of fs.readdirSync(path.join(ROOT, "tests", "specs")))
        if (re.test(f)) out.add(`tests/specs/${f}`);
    }
  }
  return [...out].sort();
}

// A spec the change AFFECTS (edited, previously failed, or importing a changed
// helper) that does not fit the main budget is not dropped: it runs outside the
// budgeted set, packed with the rest by measured time (shards(), below). Bounded,
// so a helper edit that touches 59 specs cannot fan out into 59 runners — the
// rest are named as skipped, which is the honesty contract this file has always had.
// Raised to 4 (2026-10-07): terrain-over-road billed at its real 56 tests
// (select-budget.mjs auditTracks()) is ~767 s, so on a wide diff it takes an
// oversize slot beside hud-layout and career — at 3, props-over-road (416 s,
// too big for overflow) spilled to skipped and dropped=1 red the verdict on
// the #1180 tip's plan (`--since 2f50ad2c`). 4 carries all four. The unit
// test still bounds this at 4.
export const MAX_OVERSIZE_SHARDS = 4;
// A ROUTED spec that loses the budget to smaller ones is not dropped either: up
// to this many TARGET_SHARD_SEC jobs' worth of them ride as OVERFLOW, which
// shards() packs with everything else. Before this, "SKIPPED (over budget)"
// was the verdict for a routed spec on every diff that also routed smaller
// ones, so menu-traversal and ui-redesign broke on the deploy branch after two
// menu PRs and only the 11-night rota would ever have run them (2026-09-29).
// Leftovers are still skipped BY NAME — and since 2026-10-04 a name is a RED
// on a pull request (ci.yml selected-verdict fails on dropped > 0), so the
// allowance is sized to carry a typical multi-area diff: `--since HEAD~10` on
// the 2026-10-04 tip (67 files) squeezed out 14 routed specs, ~1,900 s of
// expected work, which two jobs' worth dropped and six carry. Raised to 7
// (2026-10-04, PR #915): a synced 84-file bug-hunt batch with the
// bot/spec-timings overlay still dropped tracks-walls + props-over-road at 6
// (overflow 2740/2880 s) and cleared both at 7. Raised to 8 (2026-10-05,
// PR #951): a synced bug-hunt batch with the failing-spec hoist dropped
// tracks-walls + dev-tools at 7 (Selected specs verdict on run 37327254206).
// Raised to 9 (2026-10-06, PR #1077): a wide UI diff (Home resize + layers
// :modal ranking) packed 21 overflow specs and dropped hud-layout.spec.js
// (32 tests, ~182 s measured) with dropped=1 on run 37438922786.
// Raised to 11 (2026-10-06, PR #1021): after taking js/game.js and the
// fixtures.js re-export out of the garage-defaults diff (GarageDefaults still
// supplies Mercedes on a miss), bot/spec-timings still billed hud-layout at
// 829 s — over one TARGET_SHARD_SEC job, so overflow refused it at 9 even
// with leftover room. 10 shards still dropped dev-tools (129 s) after
// hud-layout took the leftover; 11 carries both. A sibling 9→12 raise on
// 7cf57c60d is superseded: routing shrink makes 12 unnecessary.
export const MAX_OVERFLOW_SHARDS = 11;
// SPILL, NOT SKIP (2026-10-07, PR #1204). When the overflow room is full a
// leftover used to land in `skipped`: the selected-failed hoist plus the
// bot/spec-timings overlay filled all 11 overflow jobs and dev-tools.spec.js
// (56 tests) ran nowhere, so the verdict went red on a spec that passes
// (remote-group run 37665046433 on 5f2e64b82: 74/74). Leftovers now ride a
// bounded SPILL leg of this many TARGET_SHARD_SEC jobs' worth, packed into
// their own `spill-<k>` jobs and logged with a SPILL line. Only what the spill
// cannot carry is left in `skipped`, and that is reported as an ERROR (never
// a quiet skip): it runs nowhere and the verdict reds on it.
// PR #1289, CI 38010342804: the exact timing overlay and failing-spec hoist
// filled 717 of 720 spill seconds, dropping props-over-road (374 s) and
// parts-physics (70 s). One extra allowance merely displaced dev-tools;
// four carry every candidate with two extra matrix jobs. Keep the verdict
// strict: anything beyond this bounded allowance is still a named failure.
// 4 -> 7 (2026-10-26, PR #3812, Bryce: "Raise to 7"): a tests/helpers change
// routes the whole suite; at 4 career-season, career-hub and props-over-road
// ran nowhere. Measured on --since <merge-base>: 4 -> 3 skipped, 5 -> 2,
// 6 -> 1, 7 -> 0 (58 shards, +6 jobs).
// 7 -> 8 (2026-11-10, #5368, Bryce: "you fix 5368"): the same whole-suite route
// (`--files tests/helpers/fixtures.js` on tip 7ad0ee9) ran props-over-road (52 tests)
// nowhere at 7. Measured with MAX_OVER_BUDGET_SHARDS 9: spill 7 -> 1 dropped, 8 -> 0.
export const MAX_SPILL_SHARDS = 8;
// ROUTED DECLARED-SLOW SPECS RUN TOO (2026-10-04). A spec that declares a
// per-test timeout >= the gate's 180 s and is merely ROUTED (rank 3) used to
// land in overBudgetSpecs and never run on any PR or train: 41 of them on
// `--since HEAD~10` (career, gamepad, menu-keyboard, quali, camera-tuner,
// webgl/tlx probes, ui-scale, 13 circuit foundations…), covered only by the
// 11-night rota, while post-edit.sh told every new spec author to declare
// > 180 s to join them. They now ride in their OWN pool — packed into
// `overbudget-<k>` jobs, never beside the budgeted specs, each job's kill
// timer derived from the largest declared per-test figure it carries — with
// its own allowance of this many TARGET_SHARD_SEC jobs. Only what that pool
// cannot afford is left in overBudgetSpecs, by name, and on a pull request a
// name is a red verdict.
// 8 -> 9 (2026-11-10, #5368, Bryce: "you fix 5368"): a tests/helpers/fixtures.js
// change (whole-suite route, tip 7ad0ee9) DROPPED new-hooks.spec.js (540 s/test) with
// the pool full at 8. Measured with MAX_SPILL_SHARDS 8: over-budget 8 -> 1 dropped, 9 -> 0.
export const MAX_OVER_BUDGET_SHARDS = 9;
// THE NIGHTLY'S POOL (2026-11-20). The schedule run routes a day's union diff (reason=infra: near the whole
// suite), and at 9 the pool was full: nightly 44739348355 (322c63a3) DROPPED perf-boost-press-pipelines and
// race-cycle-memory and its verdict went red with no test failing (three red nightlies, 11-18..11-20). Measured on
// tip a671f12b with the bot/spec-timings overlay, `--files tests/helpers/fixtures.js` (the whole-suite route) at
// 60 min / 12 overflow: 9 -> 1 dropped (quali, 3148 s run), 11 -> 0 (3608 s of 3960). 12 = 4320 s, ~20 % headroom.
// ci.yml passes it ONLY on `schedule` (OVER_BUDGET_SHARDS); PR, train and dispatch plans keep MAX_OVER_BUDGET_SHARDS.
export const NIGHTLY_OVER_BUDGET_SHARDS = 12;

// THE JOB'S WORST CASE IS BOUNDED BY --max-failures, NOT BY "EVERY TEST TIMES
// OUT" (2026-09-29). ci.yml runs the selection with --max-failures=3, so a job
// can spend at most its expected run plus three per-test timeouts before
// Playwright stops it GRACEFULLY (reporters finalise, junit carries the
// failures). The old cap assumed all N tests would time out (N x 180 s), which
// sharded tracks-walls — 63 tests, ~3.5 min measured on llvmpipe — across three
// runners to keep a kill timer under 90 minutes that no run could reach.
// Every job costs one of the account's concurrent slots — 20 on 2026-09-29
// (docs/notes/CI-CAPACITY-2026-09-29.md: 200-290 jobs queued for 7 h), 40
// standard / 5 macOS since the GitHub Pro upgrade of 2026-09-30 — so a split
// that buys nothing is paid for in queue time by every other PR.
export const MAX_FAILURES = 3;
// A job's EXPECTED work before shards() splits or stops packing: close to the
// fixed gate's own critical path (vm-a, ~6 min), so the selection is rarely
// the last job to finish.
export const TARGET_SHARD_SEC = 360;
// The kill timer's CEILING: what shardCapMin may grant a packed leg. Passing
// legs still finish in about 10 minutes of runner time (career shards were
// 27-34 min when shardCapMin priced three 540 s timeouts); the ceiling is room
// for a slow runner, not "every test times out" — --max-failures still stops a
// red early. It was 10 until 2026-10-10 (R3-CI-HEALTH-6), which gave a leg
// packed to TARGET_SHARD_SEC only ~1.6x its work: ship 37996125261 selected-5
// was killed at 9.7 min after `+ pass 101/104` (561 s of passing tests against
// 360 s billed) and 38020479662 selected-2 at 10.3 min after 85/87, both runs
// then `cancelled`. 18 holds 2x a full leg's work plus setup and wrap-up.
export const MAX_SELECTED_JOB_MIN = 18;
// Fat UI files (career*, hud-layout) were one job of 2 workers (PR #1075; the
// "--shard splits GROUPS" premise was the mega peel, fixed in #1113 — the
// config is fullyParallel). Since 2026-10-15 they run as ≥2 native --shard
// pieces of ONE worker each (FAT_UI_MIN_PIECES). PR #1075 run 37446472987: career
// 27/37 passed then cancelled at 9 min (~39 s/test); career-season 15/36
// at 6 min (~46 s/test). spec-timings still reflect fake-shard leftovers
// so billed seconds are a lie; floor the plan and the kill timer here.
export const FAT_UI_SEC_PER_TEST = 45;
// HUD46 tests bill17.25 minutes before setup. CI38623761327 completed all
// assertions but was cancelled at18m27: the packed-leg18min ceiling left no
// wrap-up margin. Let the existing2x-work + timeout + setup formula grant
// headroom, bounded at50min; retries and max-failures stay unchanged.
export const FAT_UI_SELECTED_JOB_MIN = 50;
// A RETRY LEG'S CEILING (2026-12-01). A quarantined spec's leg runs --retries=1,
// so its kill timer must hold two of the spec's own timeouts plus setup and
// wrap-up, or the quarantine is inert: PR #7824 run 46569872916 (attempts 1-2)
// oversize-perf-boost-press-pipelines-gl declares 900 s per test, was clamped to
// MAX_SELECTED_JOB_MIN = 18, and was `cancelled` at 18.3 min with no junit for the
// quarantine reader. 40 holds 2 x 15 min + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN.
// Only legs with retries > 0 get it; a leg whose retry still cannot fit plans
// --retries=0 (retryFits) so its one timeout writes a junit the quarantine reads.
export const RETRY_SELECTED_JOB_MIN = 40;
export const retryFits = (perTestSec, retries, maxMin) =>
  Math.ceil(Math.max(0, perTestSec) / 60) * (1 + retries) + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN <= maxMin;
// A fat UI spec always runs as at least this many native --shard pieces of ONE
// worker each (2026-10-15; it was one leg of two workers): two workers on a
// 2-vCPU llvmpipe runner starve each other's boots (Pages 38695272346,
// oversize-career: 45 s boot timeout while the sibling worker built three tracks).
export const FAT_UI_MIN_PIECES = 2;
// hud-layout has stayed above 11 minutes per native half in recent Actions
// runs (p50 ~700 s per half). Keep each runner below the 50-minute fat-UI
// ceiling with three pieces while the smaller career specs retain the two
// piece floor. This is a bounded fan-out increase for the measured outlier.
// FOUR since 2026-10-24 (BUILD-HUNT-2026-10-24 B5): at three, the slowest
// third (10.9 min mean, 6.8–12.7) was the longest job of 11 of 15 Pages
// trains that selected hud-layout (~28.5 min of legs per run). A fourth leg
// costs one more setup (~1.5 job-min) and takes ~2.5 min off those trains.
export const HUD_LAYOUT_MIN_PIECES = 4;
// Over-budget / high-timeout specs with NO CI measurement: Playwright --shard
// so each leg has this many tests, not one 30-minute packed file. A spec with
// a measured median is split by its measured TIME instead (shards(),
// R3-CI-HEALTH-3): new-hooks declares 540 s a test and runs ~6, and this
// count rule made seven 46 s jobs of it — 20 of the 30 legs of ship run
// 38041862767 ran under 2 min of tests, each paying setup and a queue slot.
export const MAX_TESTS_PER_JOB = 8;
// Specs that declare this much (or more) per test NEVER share a Chromium: unmeasured, they never share a
// selected job; measured, they may share an over-budget leg, each in a Playwright process of its own
// (shards() MEASURED SOLO-CLASS SPEC PACKS; run-playwright partitionMegaSweepArgs).
// terrain-over-road still declares 1500 s for an all-circuits walk (props-
// over-road left that set on 2026-09-30 — one test per circuit at 120 s);
// billed at the unmeasured fallback they look like 8–38 s and pack next to a
// title-menu or foundation Navigate. Under llvmpipe that walk then runs for
// 5–10 min, poisons Chromium, and the next page.goto hangs at the 180 s gate
// (PR #604 runs 36817164457 / 36815567820: ERR_ABORTED / Navigate 190 s on the
// same worker; siblings on a fresh worker pass in ~8 s). menu-baseline is solo
// for goldens; these are solo so nothing inherits their browser.
export const SOLO_OWN_TIMEOUT_SEC = 3 * SELECTED_GATE.perTestTimeoutSec;

/** True when a concrete spec file declares a solo-class per-test budget
 *  (terrain-over-road's 1500 s all-circuits walk; props-over-road left that
 *  set on 2026-09-30 — one test per circuit at 120 s). */
export function isMegaSweepSpec(file) {
  if (!file || typeof file !== "string") return false;
  const rel = file.replace(/^\.\//, "");
  if (!/\.spec\.js$/.test(rel) || rel.includes("*")) return false;
  try {
    if (!fs.existsSync(path.join(ROOT, rel))) return false;
  } catch { return false; }
  return maxDeclaredTimeout(rel) / 1000 >= SOLO_OWN_TIMEOUT_SEC;
}

/** Peel mega-sweep specs out of a Playwright argv so they never share a
 *  Chromium with siblings. The selected gate already solos them (shards());
 *  browser-group.yml / `npm run test:circuits -- --shard=i/n` still packs them
 *  via Playwright's count shard — run 36911235525: props-over-road 410 s then
 *  qatar-foundation Navigate hung 190 s on the same worker (retry on a fresh
 *  worker: 23.6 s). `run-playwright.mjs` uses this so every group path inherits
 *  the same isolation. Flags and globs stay in `rest`. */
export function partitionMegaSweepArgs(args) {
  const mega = [], rest = [];
  for (const a of args || []) {
    if (isMegaSweepSpec(a)) mega.push(a);
    else rest.push(a);
  }
  // Selected-gate oversize jobs are already a SINGLE mega + --shard=i/n
  // (tlx-probes test.slow() → 540 s). Peeling dropped --shard (megaSoloFlags)
  // and ran all 17 tests on shard 1 inside a 6 min cap billed for 6 tests
  // (PR #1113 job 112373879955; siblings 2/3 and 3/3 were empty greens).
  // Only peel when a mega shares the argv with another spec file.
  const specLike = (a) => typeof a === "string" && !a.startsWith("-")
    && (/\.spec\.js$/.test(a) || a.includes("*") || /^tests\//.test(a));
  const otherSpecs = rest.filter(specLike);
  if (mega.length === 1 && otherSpecs.length === 0) {
    return { mega: [], rest: args || [], peeled: false };
  }
  return { mega, rest, peeled: mega.length > 0 };
}

/** Parse `--shard=i/n` or `--shard i/n` from argv. null when unsharded. */
export function playwrightShard(args) {
  const list = args || [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    let m = /^--shard=(\d+)\/(\d+)$/.exec(a);
    if (!m && a === "--shard") m = /^(\d+)\/(\d+)$/.exec(list[i + 1] || "");
    if (m) return { index: +m[1], total: +m[2] };
  }
  return null;
}

/** WHICH SHARD RUNS EACH MEGA SOLO (test audit T1, 2026-10-05). Every peeled
 *  mega ran on shard 1, so the nightly modes group put career (101 tests) AND
 *  quali (20) on one runner: shard 1 1827 s against 185/276/410 s for 2-4
 *  (run 37195789273); hooks 1040 s vs 170/111/229 s. Longest-first onto the
 *  least-loaded shard (LPT) spreads them by expected seconds — declared tests
 *  x the spec's per-test rate. The rate comes from the COMMITTED timings file
 *  only, never the APEX_SPEC_TIMINGS overlay: every shard must compute the
 *  same plan from the same commit, or a mega runs twice or not at all. Ties
 *  break on the path, so the plan is a pure function of (megas, total). */
export function megaShardPlan(mega, total, db = loadDb(path.join(ROOT, TIMINGS_FILE))) {
  const plan = new Map();
  if (!(total >= 1)) return plan;
  const rows = [...new Set(mega)].map((f) => ({ f, sec: (declaredTests(f) || 1) * specSecPerTest(f, db).sec }))
    .sort((a, b) => b.sec - a.sec || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  const load = new Array(total).fill(0);
  for (const r of rows) {
    let k = 0;
    for (let i = 1; i < total; i++) if (load[i] < load[k]) k = i;
    load[k] += r.sec;
    plan.set(r.f, k + 1);
  }
  return plan;
}

/** The peeled megas THIS invocation runs: all of them unsharded, else the
 *  ones megaShardPlan gives this shard. Each mega runs on exactly one shard. */
export function megasForThisShard(args, mega, db) {
  const s = playwrightShard(args);
  if (!s) return [...mega];
  const plan = megaShardPlan(mega, s.total, db);
  return mega.filter((f) => plan.get(f) === s.index);
}

// Value-taking options from Playwright 1.63.0 lib/program.js testOptions.
// Boolean flags must not swallow the next positional spec. Optional choice
// modes only consume a recognised mode; otherwise Playwright uses its preset.
const MEGA_VALUE_FLAGS = new Set([
  "--add-reporter", "--browser", "-c", "--config", "--global-timeout",
  "-g", "--grep", "-G", "--grep-invert", "--last-failed-file",
  "--max-failures", "--output", "--project", "--repeat-each", "--reporter",
  "--retries", "--run-agents", "--test-list", "--test-list-invert",
  "--timeout", "--trace", "--tsconfig", "--ui-host", "--ui-port",
  "--update-source-method", "-j", "--workers",
]);
const MEGA_OPTIONAL_MODES = new Map([
  ["--debug", new Set(["inspector", "cli"])],
  ["-u", new Set(["all", "changed", "missing", "none"])],
  ["--update-snapshots", new Set(["all", "changed", "missing", "none"])],
]);

/** Keep solo flags and their values, dropping --shard and positional specs.
 * Optional arbitrary refs (--only-changed) and multi-project values should use
 * equals/repeated flags to avoid ambiguity with positional test filters. */
export function megaSoloFlags(args) {
  const out = [];
  const list = args || [];
  for (let i = 0; i < list.length; i++) {
    const a = String(list[i]);
    if (a === "--") break; // everything after the delimiter is positional
    if (a === "--shard" || /^--shard=/.test(a)) {
      if (a === "--shard") i++;
      continue;
    }
    if (!a.startsWith("-")) continue;
    out.push(list[i]);
    if (/=/.test(a) || i + 1 >= list.length) continue;
    const next = String(list[i + 1]);
    const modes = MEGA_OPTIONAL_MODES.get(a);
    if ((MEGA_VALUE_FLAGS.has(a) && !next.startsWith("-")) || (modes && modes.has(next))) {
      out.push(list[++i]);
    }
  }
  return out;
}

// Minutes a job may take before the runner kills it: TWICE its expected work
// (runner variance — 561 s of passing tests ran in a leg billed 360 s), plus
// one per-test timeout at the slowest timeout in it (one more per retry, on a
// quarantine leg) so a single hung test fails by its own timeout instead of
// killing the job, plus setup (npm ci + chromium + Mesa) and wrap-up — under
// `maxMin`. A ceiling, not the spend: a passing run never approaches it. A
// killed job reads as "0 failures", which this file's history shows hiding a
// dead deploy, so the cap is derived from the plan, never guessed. Until
// 2026-10-10 it was work + 5 min under a 10 min ceiling, i.e. ~1.6x for a full
// leg, while this comment promised 2x (R3-CI-HEALTH-6).
export const SELECTED_SETUP_MIN = 3;
// Wrap-up (junit upload) + Mesa apt variance. PR #1109 image-grade-visual
// 1of2: 5/5 passed in 379 s after 113 s Mesa; the 8 min cap (workMin 5 +
// setup 3) killed the job during artifact upload. PR #1113 tlx-probes 1of3
// billed 6 tests / 6 min then mega-peel dropped --shard and ran all 17.
export const SELECTED_WRAP_MIN = 2; // selected wrap-up headroom (PR #1109/#1113/#1114)
export const shardCapMin = (expectedSec, perTestSec = SELECTED_GATE.perTestTimeoutSec, maxMin = MAX_SELECTED_JOB_MIN, retries = 0) => {
  const workMin = Math.ceil(Math.max(0, expectedSec) / 60);
  const timeoutMin = Math.ceil(Math.max(0, perTestSec) / 60) * (1 + Math.max(0, retries));
  return Math.min(maxMin, Math.max(6, 2 * workMin + timeoutMin + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN));
};

/** HOW MANY NATIVE `--shard=i/n` PIECES A LEG NEEDS SO ITS CAP CAN HOLD IT
 *  (Actions audit C4, 2026-10-14). shardCapMin clamps at `maxMin`, so a leg
 *  whose expected work plus setup and wrap-up exceeds that ceiling is killed by
 *  design: ship 38525816649 oversize-hud-layout billed 945 s (42 tests, two
 *  workers) under an 18 min cap that could never hold 15.75 min of work + 3 of
 *  setup + 2 of wrap-up — cancelled at 39/42 with 0 failed, and 38522250272's
 *  hud-layout leg (923 s) the same way; the verdict then read "left no junit".
 *  The answer is more pieces, never a longer cap or test timeout: the smallest
 *  n with `sec / n` minutes + SELECTED_SETUP_MIN + SELECTED_WRAP_MIN inside
 *  `maxMin`, bounded by the test count (an empty shard is a green leg that ran
 *  nothing). config `fullyParallel: true` makes Playwright --shard split by
 *  TEST (https://playwright.dev/docs/test-sharding). */
export function piecesToFitCap(sec, tests = Infinity, maxMin = MAX_SELECTED_JOB_MIN) {
  const room = maxMin - SELECTED_SETUP_MIN - SELECTED_WRAP_MIN;
  if (!(room > 0) || !(sec > 0)) return 1;
  const n = Math.ceil(sec / 60 / room);
  return Math.max(1, Math.min(n, Math.max(1, Math.floor(tests) || 1)));
}


/** Seconds one row of the plan is expected to take: its tests at the spec's
 *  own measured rate, or the fallback (select-budget's MEASURED). */
export const expectedSec = (r, db = timings()) => r.tests * specSecPerTest(r.file, db).sec;

/** A spec may bypass its declared per-test budget when CI has MEASURED it at a
 *  third of the gate's timeout or less (3+ samples, a CI bucket). The
 *  declaration is a ceiling its author wrote for the slowest box; the
 *  measurement is what the gate's own runner does. The declared figure still
 *  sets the job's kill timer (shardCapMin reads ownTimeoutSec), because
 *  test.setTimeout overrides --timeout. */
export function measuredCheap(file, db = timings()) {
  const m = specSecPerTest(file, db);
  return m.source === "measured" && m.sec * 3 <= SELECTED_GATE.perTestTimeoutSec;
}

/** Cut the spec list to what fits `budgetMin` surviving one timeout.
 *  `rank(file)` orders the cut: lower ranks fill the budget first (prioritise()
 *  defines the scale — 0 edited, 1 previously failed, 2 imports a changed
 *  helper, 3 routed by a path rule), ties smallest-first. Affected specs
 *  (rank < 3) that miss the budget go to `oversize` instead of `skipped`.
 *
 *  BILLED IN SECONDS, PER SPEC (2026-09-24). The cut used to count TESTS
 *  against `cap.tests`, i.e. every test in the tree at the 2026-08-07 mean
 *  (79.7 s) — so select-budget's per-spec median (`specSecPerTest`, 3+ CI
 *  samples) was reported and never used, and a 2-test spec measured at 7 s a
 *  test cost the budget as much as two boot-heavy ones. Now a spec costs
 *  `tests x its own rate`, and the allowance is the same budget expressed in
 *  seconds: `(budget - one failure) + one test at the fallback rate`, which
 *  is exactly `cap.tests` x the fallback's boundary — an UNMEASURED selection
 *  cuts where the fallback says (7.5 s/test since 2026-09-29, the llvmpipe
 *  p75). `db` pins the timing history (tests pass an empty one). */
export function fit(specs, budgetMin, { rank = () => 3, db = timings(), overflowShards = MAX_OVERFLOW_SHARDS,
  overBudgetShards = MAX_OVER_BUDGET_SHARDS, spillShards = MAX_SPILL_SHARDS, staleFirst = false,
  includeTwinned = false, scope = null, noDrop = false, changed = null } = {}) {
  const m = { ...MEASURED, ...SELECTED_GATE };
  const cap = capacity(budgetMin, 1, m);
  const allowanceSec = cap.budgetSec - cap.perFailureSec + m.secPerTest;
  const costOf = (r) => r.tests * specSecPerTest(r.file, db).sec;
  const counted = [], overBudgetSpecs = [], coveredByFixedGates = [], coveredByManualOptIn = [], coveredByVmTwin = [], coveredByPathRoute = [];
  const outOfScope = [];
  const unreadable = [];
  for (const file of specs) {
    const tests = scope ? declaredTestsIn(file, scope) : declaredTests(file);
    // A SPEC THIS TOOL CANNOT READ IS NOT A SPEC IT MAY IGNORE. This used to
    // `continue` into no bucket at all, so a path that is missing, renamed or
    // unparseable left the selection with no trace anywhere in the report —
    // in a file whose whole contract is that nothing is dropped silently.
    // Reachable today: hand fit() a path that does not exist and it disappears.
    if (tests == null) { unreadable.push({ file, tests: null }); continue; }
    // A roster spec whose own APEX_CIRCUITS loop holds none of the scoped circuits (tracks-walls-a when the circuit
    // is in b's half) would run ZERO tests: a leg of its own fails the verdict, so it runs nowhere, by name (#6036).
    if (scope && tests === 0 && declaredTests(file) > 0) { outOfScope.push({ file, tests: 0, circuits: scope.join(",") }); continue; }
    if (FIXED_GATE_SPECS.has(file)) {
      coveredByFixedGates.push({ file, tests });
      continue;
    }
    if (MANUAL_OPT_IN_SPECS.has(file)) {
      coveredByManualOptIn.push({ file, tests });
      continue;
    }
    // A spec whose assertions a VM twin replays test-for-test, in a node group
    // the Pages gate runs unconditionally. Running the browser copy here spends
    // SwiftShader minutes the budget then denies to a spec with NO twin, which
    // is the opposite of what a budgeted gate is for. tools/ci/twinned-specs.mjs
    // holds the pairs and the drift check that keeps the substitution honest —
    // it is on the fast gate, so a twin that stops covering fails there rather
    // than leaving the spec quietly unchecked in both places.
    if (!includeTwinned && isTwinned(file)) {
      // A hand twin is a different node file. An ADAPTED spec hosts the VM block
      // itself and ADAPTED_RUNNER executes it: twinOf returns the spec, so naming
      // that path as `twin` listed the spec as its own twin (#8563 m4). The
      // browser plan still skips it; the row says the block is spec-hosted.
      coveredByVmTwin.push(isAdapted(file)
        ? { file, tests, specHosted: true, runner: ADAPTED_RUNNER }
        : { file, tests, twin: twinOf(file) });
      continue;
    }
    // A PATH-ROUTED spec (pick-tests PATH_ROUTED_SPECS, #13678 item 4) runs its browser loop only when the diff
    // reaches its geometry; any other diff is covered by its node twin (test:sweeps, not a vm slice: its own bucket,
    // so pick-unit-slices' dropped-twin hosts never look for it), reported by name. `changed` null
    // (a direct fit() call with no diff) keeps the browser copy.
    if (!includeTwinned && Array.isArray(changed) && Object.hasOwn(PATH_ROUTED_SPECS, file) && !pathRoutes(file, changed)) {
      coveredByPathRoute.push({ file, tests, twin: PATH_ROUTED_SPECS[file].twin, group: PATH_ROUTED_SPECS[file].group });
      continue;
    }
    const own = maxDeclaredTimeout(file, scope);
    // >=, NOT >. A spec that declares EXACTLY the gate's budget is saying it
    // needs all of it, with nothing left for a runner slower than the box that
    // number was measured on — and the gate's runner always is. Under `>` such
    // a spec is SELECTED and then killed at its own declared figure, which
    // reads as a code failure and is not one.
    //
    // This was not hypothetical: raising the gate 120 -> 180 s silently pulled
    // in the five specs that declare exactly 180 s (audio-smoke,
    // material-shimmer, qatar/spa/suzuka-foundation), every one of them
    // boot-heavy and previously excluded. audio-smoke measures 115.5 s SOLO on
    // an idle 4-core. Raising a gate must never enrol specs that opted out of
    // the lower one; with `>=` the boundary moves with the gate instead.
    // OVER BUDGET IS NOT THE SAME ANSWER FOR AN EDITED SPEC AS FOR A ROUTED ONE,
    // and this used to `continue` before either had a rank. 56 of 119 specs
    // declare >= the gate, so 47% of the suite could never be selected — not
    // even by a diff that edits the spec itself. Four of the five changes
    // select-recall.mjs records as CAUGHT are in that 56, so the harness was
    // measuring a selector the gate does not run.
    //
    // The `>=` reasoning below is untouched and still right: a spec that
    // declares the whole budget has opted out of the BUDGETED shard, and
    // raising the gate must never enrol it. What it may not do is opt out of
    // running when you just edited it — that case has its own shard already
    // (oversize), and it is billed at the spec's own declared figure.
    //
    // MEASURED BEATS DECLARED (2026-09-29). The declaration is only a proxy for
    // "this spec is slow"; 30 specs now have llvmpipe history, and the proxy
    // was wrong in the direction that hid them — imola-foundation declares
    // 420 s and runs in ~30 s, bahrain-foundation 300 s and ~20 s. A spec CI
    // has measured at a third of the gate's timeout or less joins the budget
    // like any other, carrying its declared figure so its job's kill timer
    // still clears it. Unmeasured, the declaration stands, as above.
    if (own >= SELECTED_GATE.perTestTimeoutSec * 1000) {
      if (measuredCheap(file, db)) { counted.push({ file, tests, ownTimeoutSec: own / 1000 }); continue; }
      counted.push({ file, tests, overBudget: true, ownTimeoutSec: own / 1000 });
      continue;
    }
    counted.push({ file, tests });
  }
  // AFFECTED FIRST, then smallest-first. The cut used to be smallest-first
  // alone with the priority applied AFTER it as a mere reordering, so a changed
  // 10-test spec was omitted whenever smaller routed specs had already filled
  // the 10-test cap — the one spec the change most needed was the one dropped.
  // A budget that cannot afford the spec you just edited is not "change-aware".
  for (const r of counted) { r.rank = rank(r.file); r.sec = Math.round(expectedSec(r, db)); }
  // STALE FIRST (the nightly lane): among equals, the spec whose last recorded
  // CI run is OLDEST goes first — never-run before everything — so a day's
  // union diff, which routes nearly every spec, spends its jobs on the specs
  // nothing has run lately rather than on the smallest ones.
  const lastRun = (f) => { const x = db && db.specs && db.specs[f]; const arr = (x && x.s) || []; return arr.length ? arr[arr.length - 1][0] : ""; };
  const order = staleFirst
    ? (a, b) => a.rank - b.rank || (lastRun(a.file) < lastRun(b.file) ? -1 : lastRun(a.file) > lastRun(b.file) ? 1 : 0) || a.tests - b.tests
    : (a, b) => a.rank - b.rank || a.tests - b.tests;
  counted.sort(order);
  const selected = [], skipped = [], unreachable = [], oversize = [], overBudgetPool = [];
  let used = 0, usedSec = 0;
  for (const r of counted) {
    // An over-budget spec never joins the budgeted set. Affected (rank < 3)
    // it runs outside it, its job's cap derived from its own declared timeout;
    // merely routed, it joins the over-budget pool (MAX_OVER_BUDGET_SHARDS).
    if (r.overBudget) {
      if (r.rank < 3) oversize.push(r);
      else overBudgetPool.push(r);
      continue;
    }
    // A spec bigger than the budget still RUNS (oversize): shards() packs it
    // with the rest by expected seconds and splits it across Playwright
    // `--shard=i/n` jobs only when its own expected run exceeds
    // TARGET_SHARD_SEC. Naming it unreachable is what the undercount used to
    // avoid for tracks-walls — billed as 4, packed, then cancelled at 63/76
    // with 0 failures. MAX_OVERSIZE_SHARDS still bounds the fan-out; overflow
    // is skipped BY NAME below. Ordinary "bigger than the budget" is oversize
    // for every rank — affected or merely routed.
    const cost = costOf(r);
    if (usedSec + cost <= allowanceSec) { selected.push(r); used += r.tests; usedSec += cost; continue; }
    if (r.rank < 3 || cost > allowanceSec) oversize.push(r);
    else skipped.push(r);
  }
  // A single oversize entry whose expected run needs more than eight
  // TARGET_SHARD_SEC jobs is unreachable for real: the fan-out guard. Nothing
  // measured in the tree is within an order of magnitude of it (the largest
  // whole spec measures ~3.5 min on llvmpipe); it exists so a mis-billed
  // expansion cannot schedule dozens of runners.
  {
    const keep = [], tooBig = [];
    for (const r of oversize) {
      if (Math.ceil(expectedSec(r, db) / TARGET_SHARD_SEC) > MAX_OVERSIZE_SHARDS * 8) tooBig.push(r);
      else keep.push(r);
    }
    oversize.length = 0;
    oversize.push(...keep);
    unreachable.push(...tooBig);
  }
  // The oversize list is bounded; the overflow is skipped BY NAME, never silently.
  // Largest expected workloads first, priority for ties. A small hoisted
  // failure must not evict a larger required suite that cannot fit another
  // pool. Main/overflow/spill still run failures first; all suites must run.
  oversize.sort((a, b) => expectedSec(b, db) - expectedSec(a, db) || a.rank - b.rank);
  const oversizeRun = oversize.slice(0, MAX_OVERSIZE_SHARDS);
  // An over-budget spill must NOT fall into skipped → overflow. Overflow bills
  // at the measured/fallback rate, so a 1500 s all-circuits sweep looks like
  // 8 s, packs into a shared selected job, and poisons the next Navigate
  // (PR #604). Keep it SKIPPED by name; the overflow filter below also
  // refuses it so a future order change cannot re-admit it.
  // A declared-slow spill goes to the over-budget pool instead, which bills it
  // in its own jobs with its own declared per-test figure.
  for (const r of oversize.slice(MAX_OVERSIZE_SHARDS)) (r.overBudget ? overBudgetPool : skipped).push(r);
  // OVERFLOW: skipped specs that fit one job each, up to `overflowShards` jobs'
  // worth of expected seconds, in the same order as the budgeted cut.
  // Never overflow a mega-sweep (overBudget with a solo-class declaration, or
  // ownTimeoutSec past SOLO_OWN_TIMEOUT_SEC): its fallback bill is a lie about
  // wall time, and packing it is how props/terrain-over-road reached selected
  // next to a Navigate victim (PR #604). Ordinary gate-boundary declarations
  // (180 s) may still overflow — they are not the all-circuits poison class.
  const overflow = [];
  {
    let room = overflowShards * TARGET_SHARD_SEC;
    const left = [];
    skipped.sort(order);
    for (const r of skipped) {
      const sec = r.sec != null ? r.sec : Math.round(expectedSec(r, db));
      const own = r.ownTimeoutSec || 0;
      // A solo-class declaration never packs as overflow: it goes to the
      // over-budget pool below, whose jobs shards() gives it alone.
      if (own >= SOLO_OWN_TIMEOUT_SEC) { overBudgetPool.push(r); continue; }
      // A leftover billed over TARGET_SHARD_SEC still runs as overflow while
      // room lasts (PR #1021: hud-layout 829 s). shards() splits it the same
      // way the over-budget pool does. Solo-class stays diverted above.
      if (sec <= room) { overflow.push(r); room -= sec; } else left.push(r);
    }
    skipped.length = 0;
    skipped.push(...left);
  }
  // TOO BIG FOR ONE OVERFLOW JOB (2026-10-06, PR #1021). Overflow only packs
  // specs that fit TARGET_SHARD_SEC. A leftover billed over that — hud-layout
  // at 829 s on bot/spec-timings, Selected-specs verdict dropped=21 then
  // dropped=1 on run 37472255445 — cannot ride there even with spare overflow
  // seconds. Promote it to oversize while a slot remains: shards() already
  // splits oversize items across --shard=i/n. Solo-class declarations stay
  // in skipped for the over-budget pool below.
  {
    const keep = [];
    for (const r of skipped) {
      const sec = r.sec != null ? r.sec : Math.round(expectedSec(r, db));
      const own = r.ownTimeoutSec || 0;
      if (own >= SOLO_OWN_TIMEOUT_SEC) { keep.push(r); continue; }
      if (sec > TARGET_SHARD_SEC && oversizeRun.length < MAX_OVERSIZE_SHARDS) oversizeRun.push(r);
      else keep.push(r);
    }
    skipped.length = 0;
    skipped.push(...keep);
  }
  // THE SPILL LEG (MAX_SPILL_SHARDS, above): what overflow and the oversize
  // promotion could not place, up to `spillShards` jobs' worth, in the same
  // order. Solo-class declarations never spill (the over-budget pool owns them).
  const spill = [];
  {
    let room = spillShards * TARGET_SHARD_SEC;
    const keep = [];
    for (const r of skipped) {
      const sec = r.sec != null ? r.sec : Math.round(expectedSec(r, db));
      if ((r.ownTimeoutSec || 0) < SOLO_OWN_TIMEOUT_SEC && sec <= room) { spill.push(r); room -= sec; }
      else keep.push(r);
    }
    skipped.length = 0;
    skipped.push(...keep);
  }
  // THE OVER-BUDGET POOL: up to `overBudgetShards` jobs' worth of expected
  // seconds, in the same order as the budgeted cut. A spec whose own expected
  // run exceeds a job is still admitted while room lasts — shards() splits it
  // with --shard=i/n. What does not fit is named in overBudgetSpecs (dropped).
  const overBudgetRun = [];
  {
    let room = overBudgetShards * TARGET_SHARD_SEC;
    overBudgetPool.sort(order);
    for (const r of overBudgetPool) {
      const sec = r.sec != null ? r.sec : Math.round(expectedSec(r, db));
      if (sec <= room) { overBudgetRun.push(r); room -= sec; continue; }
      overBudgetSpecs.push({ file: r.file, tests: r.tests, ownTimeoutSec: r.ownTimeoutSec });
    }
    // Ordinary leftovers may use reserved capacity left AFTER the pool's
    // existing slow candidates. A changed failure cache must not strand room
    // while dropping terrain or parts. Isolate each fallback so it cannot
    // inherit another candidate's longer per-test timeout when packed.
    const keep = [];
    for (const r of skipped) {
      const sec = r.sec != null ? r.sec : Math.round(expectedSec(r, db));
      if (sec <= room) {
        overBudgetRun.push({ ...r, capacityFallback: true }); room -= sec;
      } else keep.push(r);
    }
    skipped.length = 0;
    skipped.push(...keep);
  }
  // THE NO-DROP TAIL (2026-11-21, Bryce: "Fix the issues now"). The caps above size the pools; they no
  // longer decide what runs. In 48 h the orchestrator hand-dispatched 85 browser-group runs plus a draft->ready
  // flip each, because a wide PR's ready plan DROPPED routed specs with overflow and spill full (#5978: gamepad,
  // menu-keyboard, time-trial, props-over-road, ui-button-touch). Measured on tip d1f9eafc with the
  // bot/spec-timings overlay, `--files tests/helpers/fixtures.js`: 6 skipped + new-hooks over the pool. The
  // lanes (LANES / APEX_CI_LANES, ciLanes) already bound how many legs run at once, so an extra leg queues;
  // it cannot flood the runner pool. With `noDrop` every leftover rides on: an ordinary spec in its own
  // spill job(s), a declared-slow spec in its own over-budget job(s), each marked `tail`. select() turns it on
  // for every plan but the draft's (`--overflow-shards 0`: the 5-min draft plan warns on a drop by design).
  // `unreachable` (the fan-out guard against a mis-billed spec) and `unreadable` are untouched.
  if (noDrop) {
    for (const r of skipped) spill.push({ ...r, tail: true });
    skipped.length = 0;
    const poolByFile = new Map(overBudgetPool.map((r) => [r.file, r]));
    for (const s of overBudgetSpecs) overBudgetRun.push({ ...(poolByFile.get(s.file) || s), tail: true });
    overBudgetSpecs.length = 0;
  }
  return { selected, skipped, unreachable, oversize: oversizeRun, overflow, spill, overBudgetRun, overBudgetSpecs, coveredByFixedGates, coveredByManualOptIn, coveredByVmTwin, coveredByPathRoute,
    unreadable, outOfScope,
    testsSelected: used, testsFit: cap.tests, secSelected: Math.round(usedSec), secFit: Math.round(allowanceSec), cap };
}

/** WALL A PACKED TEST COSTS BEYOND ITS BILLED SECONDS (#13678 item 2): the page boot, fixture set-up and reporter
 *  write each test pays, which spec-timings' per-test medians under-count on a leg of many short tests. An
 *  estimate, not a measurement: refit it from planned `sec` vs step time once the post-merge runs exist (the
 *  #13678 Done-when measures them). It weighs only the LPT rebalance below; billing and kill timers stay on `sec`. */
export const PER_TEST_OVERHEAD_SEC = 2;

/** Rebalance one pool's FFD bins by LONGEST-PROCESSING-TIME-first over the SAME bin count (#13678 item 2;
 *  ruling https://github.com/brycejmurrin/f1-game/pull/13818#issuecomment-7858150361). FFD fills the first bins
 *  to TARGET_SHARD_SEC and leaves the last one light (run 50363228700: 478 s vs 246 s legs); LPT puts each item,
 *  heaviest first, on the lightest leg, weighing `sec + tests * PER_TEST_OVERHEAD_SEC`. The leg count never
 *  changes, and the result is kept only when its heaviest leg is lighter than FFD's, so packing never gets worse.
 *  @param {Array<{items: Array<{sec: number, tests: number}>, sec: number, pool: *}>} bins one pool's FFD bins
 *  @returns {Array<{items: Array, sec: number}> | null} new contents per bin, in bin order, or null to keep FFD */
export function lptRebalance(bins, overhead = PER_TEST_OVERHEAD_SEC) {
  if (!bins || bins.length < 2) return null;
  const w = (it) => (it.sec || 0) + (it.tests || 0) * overhead;
  const load = (items) => items.reduce((s, it) => s + w(it), 0);
  const before = Math.max(...bins.map((b) => load(b.items)));
  const items = bins.flatMap((b) => b.items).sort((a, b) => w(b) - w(a));
  const out = bins.map(() => ({ items: [], sec: 0, w: 0 }));
  for (const it of items) {
    let lo = out[0];
    for (const b of out) if (b.w < lo.w) lo = b;
    lo.items.push(it); lo.sec += it.sec; lo.w += w(it);
  }
  if (out.some((b) => !b.items.length)) return null;
  const after = Math.max(...out.map((b) => b.w));
  if (!(after < before)) return null;
  return out.map(({ items: its, sec }) => ({ items: its, sec }));
}

/** Max/min wall ratio of the legs packing can move (#13678 Done-when, ≤ 1.4): the packed `selected-`,
 *  `packed-` and `overbudget-` bins. Oversize, spill and solo legs (one spec over TARGET_SHARD_SEC, or a
 *  peeled one) are reported beside it by the caller, never counted (ruling 7858150361).
 *  @param {Array<{name: string, sec: number}>} jobs shards() output
 *  @returns {number | null} null with fewer than two movable legs */
export function movableLegRatio(jobs) {
  const secs = (jobs || []).filter((j) => /^(selected|packed|overbudget)-\d+$/.test(j.name)).map((j) => j.sec);
  if (secs.length < 2) return null;
  const lo = Math.min(...secs);
  return lo > 0 ? Math.max(...secs) / lo : null;
}

/** The matrix the CI gate runs, PACKED BY EXPECTED SECONDS (2026-09-29).
 *
 *  Every row the plan carries — the budgeted selection and each oversize spec —
 *  becomes one item costed at its measured (or fallback) rate. An item whose
 *  own expected run exceeds TARGET_SHARD_SEC is split across Playwright
 *  `--shard=i/n` jobs; everything else is packed first-fit-decreasing into as
 *  few jobs as fit TARGET_SHARD_SEC each. Before this, each oversize spec was
 *  its own job and a loop-expanded one was split by a worst case no run could
 *  reach: a typical circuit PR asked for 3-7 selected jobs doing 0.2-1.5 min
 *  of work apiece, each holding one of 20 slots (40 since Pro, 2026-09-30) behind a 26-minute queue.
 *
 *  Three kinds of item never share a job: a `--shard` piece (the flag applies
 *  to the whole command), a spec carrying menu-baseline (its goldens are
 *  SwiftShader captures, so ci.yml drops llvmpipe for any job naming it), and
 *  a mega-sweep whose declared per-test budget is SOLO_OWN_TIMEOUT_SEC or more
 *  (all-circuits props/terrain walks — see that constant). The over-budget
 *  pool (routed specs declaring >= the gate's per-test timeout) packs in its
 *  OWN bins, `overbudget-<k>`, so a declared 300-540 s figure never raises the
 *  kill timer of the budgeted jobs.
 *
 *  EVERY JOB NAME IS UNIQUE (2026-10-04). The budgeted bins were all named
 *  `selected`, and ci.yml keyed the failing-spec cache and the timings
 *  artifact on the name: run 37198214523's three `selected` jobs raced for one
 *  cache key (two "Unable to reserve cache") and uploaded three artifacts
 *  called `spec-timings-junit-selected-selected`. Budgeted bins are now
 *  `selected-<i>`, and a final pass suffixes any repeat. */
export function shards(r, db = timings(), quarantine = loadQuarantine(), base = laneBase(), train = false, lanes = ciLanes()) {
  const items = [];
  const cost = (x) => (x.sec != null ? x.sec : expectedSec(x, db));
  for (const s of [...(r.selected || []).map((x) => ({ ...x, budgeted: true })), ...(r.oversize || []), ...(r.overflow || []),
                   ...(r.overBudgetRun || []).map((x) => ({ ...x, pool: true })),
                   ...(r.spill || []).map((x) => ({ ...x, pool: "spill" }))]) {
    const sec = cost(s);
    const perTest = Math.max(SELECTED_GATE.perTestTimeoutSec, s.ownTimeoutSec || 0);
    const base = path.basename(s.file, ".spec.js");
    const nTime = Math.max(1, Math.ceil(sec / TARGET_SHARD_SEC));
    // A spec that DECLARES the gate's per-test timeout or more is split by its
    // MEASURED time when CI has measured it (R3-CI-HEALTH-3): legs of at most
    // TARGET_SHARD_SEC, each killed no sooner than 2x its work plus one of the
    // spec's own declared timeouts (shardCapMin, up to the ceiling). By test
    // count (MAX_TESTS_PER_JOB) only when its cost is the fallback guess.
    const declaredSlow = (s.ownTimeoutSec || 0) >= SELECTED_GATE.perTestTimeoutSec;
    const measured = specSecPerTest(s.file, db).source === "measured";
    const nTests = declaredSlow && !measured ? Math.max(1, Math.ceil(s.tests / MAX_TESTS_PER_JOB)) : 1;
    // A QUARANTINED spec (tests/data/flaky-quarantine.json) runs in a leg of
    // its own with one retry (R3-CI-HEALTH-4): the gate is otherwise
    // --retries=0, so a quarantined flake could never pass on retry and the
    // quarantine was inert here. Nothing else ever shares that retry.
    const retries = quarantine.has(s.file) ? 1 : 0;
    // Fat UI files (career*, hud-layout) run 2 workers per leg, billed at
    // FAT_UI_SEC_PER_TEST. ONE leg while it fits its cap; a leg that cannot
    // (piecesToFitCap — hud-layout 945 s under 18 min, C4 2026-10-14) splits
    // into native --shard=i/n pieces, still 2 workers each.
    // Pages 37420997285 oversize-career-1of5 (101 tests, ~22 min, its four
    // siblings empty) was NOT Playwright sharding by group: the 4of5 log reads
    // "peeled 1 mega-sweep spec(s) from the shared shard ... mega solos only"
    // — run-playwright's mega peel dropped --shard and ran the whole file on
    // the one shard megaShardPlan picked. partitionMegaSweepArgs no longer
    // peels a lone spec + --shard (PR #1113), and the config's
    // `fullyParallel: true` shards by test.
    // At most one --shard piece per test: PR #6525 run 45577534643 cut a 1-test
    // spec into 1of2/2of2 and Playwright gave 2of2 nothing ("ran zero tests").
    const maxPieces = Math.max(1, Math.floor(s.tests) || 1);
    const fatUi = FAT_UI_SPEC.test(s.file);
    if (fatUi) {
      // ONE WORKER PER PIECE, AT LEAST TWO PIECES (2026-10-15). The two-worker
      // leg put two Chromiums on a 2-vCPU llvmpipe runner: Pages 38695272346
      // oversize-career died in boot() (no __apex in 45 s, the Bahrain menu
      // backdrop not even started until 44.6 s) while the sibling worker ran
      // three track builds back-to-back; 36 of 37 tests and both sibling
      // career legs passed, and nothing in the diff touched boot. Native
      // --shard=i/n pieces with one worker each keep the same wall time
      // (half the tests per runner), give every test the whole runner, and
      // cost one more job start per fat spec — bounded fleet-wide by the lanes.
      const workers = 1;
      const secFat = Math.max(1, sec, s.tests * FAT_UI_SEC_PER_TEST);
      const minPieces = /(?:^|\/)hud-layout\.spec\.js$/.test(s.file)
        ? HUD_LAYOUT_MIN_PIECES : FAT_UI_MIN_PIECES;
      // Never more pieces than tests: an empty --shard runs nothing and fails selected-verdict.
      const nFat = Math.min(maxPieces, Math.max(minPieces, piecesToFitCap(secFat, s.tests, FAT_UI_SELECTED_JOB_MIN)));
      for (let i = 1; i <= nFat; i++) {
        items.push({ solo: true, name: `oversize-${base}-${i}of${nFat}`, files: [s.file],
          shard: `${i}/${nFat}`, tests: Math.ceil(s.tests / nFat),
          sec: secFat / nFat, perTest, workers, maxCapMin: FAT_UI_SELECTED_JOB_MIN, retries });
      }
      continue;
    }
    const want = Math.max(nTime, nTests, piecesToFitCap(sec, s.tests));
    const n = Math.min(want, maxPieces);
    // A piece the test count will not let us split further gets the fat-UI
    // ceiling when the packed one cannot hold it: a too-long test is the
    // spec's problem, not a kill timer's.
    const maxCapMin = want > n && piecesToFitCap(sec / n) > 1 ? FAT_UI_SELECTED_JOB_MIN : undefined;
    if (n > 1) {
      for (let i = 1; i <= n; i++) {
        items.push({ solo: true, name: `oversize-${base}-${i}of${n}`, files: [s.file], shard: `${i}/${n}`,
          tests: Math.ceil(s.tests / n), sec: sec / n, perTest, workers: 1, retries, maxCapMin });
      }
      continue;
    }
    // A MEASURED SOLO-CLASS SPEC PACKS (#6557 P6, 2026-11-25). The declaration (SOLO_OWN_TIMEOUT_SEC) kept two
    // dangers off a shared leg: an unmeasured walk billed at the fallback rate (8-38 s on paper, 5-10 min on a
    // runner), and a long walk poisoning the Chromium its leg-mates reuse. A measured median answers the first; the
    // second is run-playwright's: partitionMegaSweepArgs peels every such spec (isMegaSweepSpec, the same
    // declaration) out of a shared argv into a Playwright process of its own. So a measured one that fits one
    // leg (n === 1 here) packs into the over-budget pool's bins (`overbudget-<k>`, never a budgeted `selected-<i>`
    // whose kill timer it would raise), longest-first to TARGET_SHARD_SEC, its declared per-test figure still
    // pricing the leg's cap (shardCapMin). Before: ~9 legs of 0.5-4 min each on a wide train plan (camera, debris,
    // ctx-lost-retry, perf-frametime, race-cycle-memory, phone-shipped-defaults, ...), each a runner start.
    const declaredSolo = (s.ownTimeoutSec || 0) >= SOLO_OWN_TIMEOUT_SEC;
    const measuredSoloPacks = declaredSolo && measured && !s.capacityFallback && !/menu-baseline/.test(s.file) && retries === 0;
    const solo = !!s.capacityFallback || /menu-baseline/.test(s.file) || (declaredSolo && !measuredSoloPacks) || retries > 0;
    items.push({ solo, budgeted: measuredSoloPacks ? false : !!s.budgeted,
      pool: measuredSoloPacks && s.pool !== "spill" ? true : (s.pool || false), name: `oversize-${base}`,
      files: [s.file], shard: "", tests: s.tests, sec, perTest, workers: 1, retries, maxCapMin });
  }
  const bins = [];
  for (const it of items.filter((x) => x.solo)) bins.push({ ...it, items: [it] });
  // First-fit-decreasing, the over-budget pool and the spill in bins of their own.
  for (const pool of [false, true, "spill"]) {
    const packable = items.filter((x) => !x.solo && x.pool === pool).sort((a, b) => b.sec - a.sec);
    const open = [];
    for (const it of packable) {
      const bin = open.find((b) => b.sec + it.sec <= TARGET_SHARD_SEC);
      if (bin) { bin.items.push(it); bin.sec += it.sec; continue; }
      const fresh = { items: [it], sec: it.sec, pool };
      open.push(fresh); bins.push(fresh);
    }
    // FFD fixes HOW MANY legs; LPT then evens them out (#13678 item 2).
    const even = lptRebalance(open);
    if (even) for (let j = 0; j < open.length; j++) Object.assign(open[j], even[j]);
  }
  let k = 0, sel = 0, ob = 0, sp = 0;
  const out = bins.map((b, i) => {
    const files = b.items.flatMap((x) => x.files);
    const budgeted = b.items.some((x) => x.budgeted);
    const name = b.solo ? b.name
      : budgeted ? `selected-${++sel}`
      : b.pool === "spill" ? `spill-${++sp}`
      : b.pool ? `overbudget-${++ob}`
      : b.items.length === 1 ? b.items[0].name : `packed-${++k}`;
    const perTest = Math.max(...b.items.map((x) => x.perTest));
    const sec = Math.round(b.sec);
    const workers = Math.max(1, ...b.items.map((x) => x.workers || 1));
    const planned = Math.max(0, ...b.items.map((x) => x.retries || 0));
    // A retry leg's ceiling holds every attempt's timeout (RETRY_SELECTED_JOB_MIN); a leg with no retry keeps its own.
    const maxCapMin = Math.max(MAX_SELECTED_JOB_MIN, planned > 0 ? RETRY_SELECTED_JOB_MIN : 0,
      ...b.items.map((x) => x.maxCapMin || MAX_SELECTED_JOB_MIN));
    // ci.yml passes it as --retries: 1 only on a quarantined spec's own leg, and
    // only when the retry fits that leg's cap; else 0, so a timeout leaves a junit.
    const retries = planned > 0 && retryFits(perTest, planned, maxCapMin) ? planned : 0;
    return { name, specs: files.join(" "), shard: b.solo ? b.shard : "",
      tests: b.items.reduce((n, x) => n + x.tests, 0), sec, perTest, workers, retries,
      timeout: shardCapMin(sec, perTest, maxCapMin, retries),
      // APEX_CIRCUITS for the job: empty = every circuit (see select()).
      circuits: (r.circuits || []).join(","),
      // The leg's concurrency lane on a pull request (ci.yml `selected`): legs
      // cycle through `lanes` groups (ciLanes) from laneBase(), so a run's own legs never
      // queue behind each other and runs do not all pile into lane 0. A plan of
      // SMALL_RUN_LEGS or fewer legs gets NO_LANE below.
      lane: (base + i) % lanes };
  });
  // Unique names: a matrix name keys ci.yml's timings artifact, and a repeat
  // there is an upload that collides.
  const seen = new Map();
  for (const j of out) {
    const n = (seen.get(j.name) || 0) + 1;
    seen.set(j.name, n);
    if (n > 1) j.name = `${j.name}-${n}`;
  }
  if (train || out.length <= SMALL_RUN_LEGS) for (const j of out) j.lane = NO_LANE;
  // The budgeted `selected-<i>` jobs first: the ones a reader looks for.
  const isSel = (j) => j.name.startsWith("selected-");
  return out.sort((a, b) => (isSel(a) === isSel(b) ? 0 : isSel(a) ? -1 : 1));
}

/** A TRAIN STARTS ITS LIKELIEST RED FIRST (research-ci row 8, 2026-12-04). The 40-job pool starts a matrix in the
 *  order it is listed, and a red train is closed by its first failure (p50 17.7 min to that failure, 12-03b #9). So
 *  a train's legs are listed by the lowest select() rank among their specs: 0 a car edited the spec, 1 it failed on
 *  the deploy branch's last run or a red train before this one (--failed-from, --must-run-from: the recent root
 *  failures), 2 it imports or is pinned to a changed path, 3 merely routed. Meta's predictive test selection, used to
 *  ORDER only: the same legs, specs, names, caps and retries run; a tie keeps shards()'s order (stable sort).
 *  @param {Array<{specs: string}>} legs shards() output
 *  @param {(file: string) => number} rank select()'s rank scale; a spec it does not know is 3
 *  @returns the same leg objects, reordered */
export function riskOrder(legs, rank) {
  const risk = (j) => Math.min(3, ...String(j.specs || "").split(/\s+/).filter(Boolean).map((f) => {
    const n = rank(f);
    return Number.isFinite(n) ? n : 3;
  }));
  return legs.map((j, i) => ({ j, i, r: risk(j) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.j);
}

// TRACKED (infra) PATHS — a change here makes the SELECTION ITSELF untrustworthy,
// so the honest answer is "this job cannot help; the gates cover it", never a
// quiet empty selection. Named after Datadog TIA's "tracked files" and Fowler's
// account of Google Testar, which records the same blind spot: a tool that
// derives impact from code cannot see impact arriving through data or config.
//
// The hole this closes, measured: tests/helpers/fixtures.js is imported by 59
// specs, but pick-tests routes ^tests/ to `audit` — not a browser group — so
// editing the file EVERY spec depends on selected ZERO specs and the job said
// nothing to run. A selector that is silent precisely when everything is
// affected is worse than no selector.
export const TRACKED = [
  /^package(-lock)?\.json$/,          // scripts + dependency versions
  /^playwright\.config\.js$/,         // projects, timeouts, the reporter
  /^playwright\.gpu\.config\.js$/,    // Metal owns this config; keep the boot floor without RUNNER_PATHS fanout
  // `tools/ci/` selection machinery. Only manifest.cjs still sits at the
  // tools/ root. Changes to a selector, planner, base resolver or runner must
  // fail safe to the full gate instead of trusting routing produced by the
  // same diff.
  // A path inside a regex literal is invisible to a rename; the lint in
  // tests/unit/select-specs.test.mjs now fails on any member that matches no
  // tracked file, which is what pick-tests.mjs's RULES have had all along.
  // A module those planners IMPORT decides the selection as much as they do (#7089, hunt #7249 row 6): the
  // docs-only classifier (change-kind, and the docs-fast list tooling-fast runs for it), the changed-path
  // reader, the impact map, the timings reader and the twin observer. select-specs.test.mjs fails on any
  // tools/ci or tools/lib module a planner imports that this list misses.
  /^tools\/(ci\/)?(manifest\.cjs|pick-tests\.mjs|select-specs\.mjs|select-budget\.mjs|run-playwright\.mjs|fat-shard\.mjs|pick-unit-slices\.mjs|node-plan\.mjs|geometry-paths\.mjs|twinned-specs\.mjs|ci-select-specs-step\.sh|ci-resolve-before\.sh|change-kind\.mjs|docs-fast-tests\.mjs|tooling-fast\.mjs|tooling-fast-select\.mjs|lib\/node-floor\.mjs|spec-timings\.mjs|test-observed\.mjs)$/,
  /^tools\/lib\/(changed-files|impact-map|git-run)\.mjs$/,
  /^tests\/helpers\/(fixtures|global-setup|live-reporter)\.js$/,  // EVERY spec's plumbing
  /^\.github\//,                      // the job that runs the selection
  /^(index\.html|sw\.js|version\.json)$/,   // the shell, its precache, its cache key
  /^tests\/data\//,                   // data-driven inputs: no import graph sees these
];

// A CIRCUIT-SCOPED CHANGE (2026-09-29). Most of the branches racing for the
// 20 runner slots on 2026-09-29 (40 standard / 5 macOS since 2026-09-30) were circuit waves: every file they touched
// was one circuit's def, its scenery callback, or that circuit's rows in a
// per-circuit baseline. The routing saw `test:circuits` — 25 specs across 52
// circuits — plus, for the baseline, an "infra" warning, and then EXCLUDED
// the one spec about the circuit that changed (imola-foundation, for its
// declared 420 s) while running other circuits' foundations. These name the
// circuit instead: its own foundation spec becomes AFFECTED (it always runs),
// other circuits' foundation specs are not candidates, and the plan carries
// the ids so per-circuit loops (APEX_CIRCUITS) test only what moved.
export const CIRCUIT_FILE = /^js\/circuits\/(?:scenery\/)?([a-z0-9_]+)\.js$/;
// Def vs scenery: both name the circuit for APEX_CIRCUITS / own foundation, but
// only a DEF edit changes geometry that other specs race (T2 / #878 Bahrain
// startFrac → steering.spec). A scenery-only Monza PR matching CIRCUIT_FILE
// still ran specsRacing(["monza"]) — monza is the fixtures' default — and
// billed ~120 unrelated specs; CI then DROPPED 11 and packed assets-api until
// a 45 s waitForFunction timed out (PR #1015 run 37446466249).
export const CIRCUIT_DEF = /^js\/circuits\/([a-z0-9_]+)\.js$/;
// Per-circuit Must-landmark registry and that circuit's foundation spec.
// tests/data/landmarks/<id>.json matches TRACKED (`^tests/data/`) otherwise,
// so a new registry file made the selected gate "not circuit-only" and dropped
// fleet specs it could not afford (PR #1015: props-over-road, tracks-walls,
// parts-physics). Filename IS the circuit id, same as CIRCUIT_FILE.
export const CIRCUIT_LANDMARK = /^tests\/data\/landmarks\/([a-z0-9_]+)\.json$/;
// TK2-17 (#3039): one circuit's foundation cases are either its own ADAPTED
// `<id>-foundation.spec.js` (albert-park, cota, imola: vm-page runs them) or the
// case module `tests/specs/foundation/<id>.js` that FOUNDATION_REGISTRY registers.
// The registry spec itself is NOT here: an edit to it edits the per-circuit loop
// (CIRCUIT_FILTERED_TESTS), so it runs whole.
export const FOUNDATION_REGISTRY = "tests/specs/circuit-foundation.spec.js";
export const CIRCUIT_FOUNDATION = /^tests\/specs\/(?:foundation\/([a-z0-9_]+)\.js|(?!circuit-foundation\.)([a-z0-9-]+)-foundation\.spec\.js)$/;
// Data files keyed `{ <category>: { <circuit id>: … } }`: a change here is
// scoped to the ids whose rows differ. Reading them needs the base, so a
// base git cannot show leaves the file TRACKED, exactly as before.
// Also `{ <circuit id>: <number> }` (flat), e.g. the props triangle budget.
const PER_CIRCUIT_DATA = new Set([
  "tests/data/scenery-audit-baseline.json",
  "tools/track/props-tris-baseline.json",
  "tools/track/clip-baseline.json",
  "tools/track/coplanar-baseline.json",
]);
// Tests that read APEX_CIRCUITS to narrow their per-circuit loop. Editing one
// of THESE is not circuit-scoped: the edit is to the loop, so it runs whole.
export const CIRCUIT_FILTERED_TESTS = new Set([
  "tests/specs/tracks-walls.spec.js",
  "tests/specs/tracks-walls-a.spec.js",
  "tests/specs/tracks-walls-b.spec.js",
  // props-over-road: one test per circuit since 2026-09-30 (was a single
  // 1500 s all-circuits body the selected gate excluded). Honours
  // APEX_CIRCUITS so a circuit-only PR does not bill the whole roster.
  "tests/specs/props-over-road.spec.js",
  // The circuit foundations, one spec since TK2-17 (#3039): a one-circuit diff
  // runs only that circuit's cases (tests/helpers/foundation-roster.js).
  FOUNDATION_REGISTRY,
  "tests/unit/elevation-tracks-vm.test.mjs",
  // The fleet sweeps (2026-09-30): each narrows its roster loop, or the roster
  // floor it holds a scoped audit CLI to (tools/lib/circuit-scope.cjs).
  "tests/unit/prop-clipping.test.mjs",
  "tests/unit/scenery-grounding.test.mjs",
  // 2026-10-15 (#2210): gates the scoped roster, no longer a fixed 3-circuit sample.
  "tests/unit/scenery-ground-audit.test.mjs",
  "tests/unit/coplanar-faces.test.mjs",
  "tests/unit/props-tri-ratchet.test.mjs",
  "tests/unit/road-under-floor.test.mjs",
  // pit-complex is NOT scoped: its mouth test counts qualifying circuits
  // across the roster and its other tests build fixed circuits regardless.
  "tests/unit/shared-track-foundation-characterization.test.cjs",
  // Second pass (2026-09-30, measured on #510's scoped run: lamp-fixture-anchor
  // 54 s, pit-signs 69 s, props-over-road 68 s of a 344 s sweeps step).
  "tests/unit/lamp-fixture-anchor.test.mjs",
  "tests/unit/pit-signs.test.mjs",
  "tests/unit/props-over-road.test.mjs",
  // #13751: every circuit's curated turns ride a kerb that matches the drawn one.
  "tests/unit/kerb-coverage.test.mjs",
]);
// Paths that cannot change what a browser spec or a per-circuit loop sees, so
// they do not break a circuit scope: prose, and node unit files other than
// the filtered ones (the node gate runs every one of them regardless).
const scopeNeutral = (f) => DOCS_ONLY.some((re) => re.test(f))
  || (/^tests\/unit\//.test(f) && !CIRCUIT_FILTERED_TESTS.has(f))
  // The selector itself does not change what a circuit spec sees. Without this,
  // CIRCUIT_LANDMARK cannot land on the PR that needs it: adding the classifier
  // made the diff "not circuit-only" and dropped the fleet specs the classifier
  // was meant to keep affordable (PR #1015: props-over-road, tracks-walls,
  // parts-physics).
  || f === "tools/ci/select-specs.mjs";
/** The spec that runs circuit `id`'s foundation cases: its own ADAPTED file when
 *  one exists, else the registry when it has a case module for `id`, else the
 *  per-circuit path (absent: the caller's existsSync filter drops it). */
export const foundationSpec = (id) => {
  const own = `tests/specs/${id.replace(/_/g, "-")}-foundation.spec.js`;
  if (fs.existsSync(path.join(ROOT, own))) return own;
  return caseModuleIds(FOUNDATION_REGISTRY).includes(id) ? FOUNDATION_REGISTRY : own;
};
const FOUNDATION = /^tests\/specs\/(.+)-foundation\.spec\.js$/;
/** The specs whose case modules include `f` (tests/specs/<dir>/<x>.js): an edit
 *  there is an edit to those specs (changedSpecs, rank 0). */
export function specsRegistering(f, root = ROOT) {
  if (!/^tests\/specs\/[^/]+\/[^/]+\.js$/.test(f)) return [];
  return fs.readdirSync(path.join(root, "tests/specs")).filter((n) => n.endsWith(".spec.js"))
    .map((n) => `tests/specs/${n}`).filter((s) => caseModules(s).includes(f)).sort();
}

/* WHICH CIRCUITS DOES A SCRIPT BUILD? (2026-09-30) Every game-vm-b twin races
 * a fixed circuit — monza for 30 of 40, a handful on spa, baku, monaco,
 * bahrain, zandvoort, jeddah, shanghai, singapore, redbull — so a circuit-only
 * diff to imola ran both halves (4 min of runner) for nothing. Read from the
 * files, never listed: the circuit ids a file (or a tests/helpers module it
 * imports) names as a string literal, plus every foundation circuit for a file
 * that globs the `*-foundation.spec.js` twins. A file that walks the whole
 * roster (the manifest's CIRCUITS, a loop over Tracks.LIST) builds EVERY
 * circuit and keeps its script in the plan — fail safe, as everything here. */
const CIRCUIT_IDS = () => require_cjs("../manifest.cjs").CIRCUITS;
const require_cjs = (rel) => createRequire(import.meta.url)(rel);
const WHOLE_ROSTER = [/manifest\.cjs"\)\.CIRCUITS/, /for\s*\([^)]*\bof\s+[\w.]*Tracks\.LIST\b/, /Tracks\.LIST\.(map|forEach|filter|some|every|reduce|flatMap)\(/,
  /readdirSync\([^)]*circuits/];
const FOUNDATION_GLOB = /-foundation\.spec\.js/;
const foundationIds = () => [...fs.readdirSync(path.join(ROOT, "tests/specs"))
  .filter((f) => f.endsWith("-foundation.spec.js") && `tests/specs/${f}` !== FOUNDATION_REGISTRY)
  .map((f) => f.replace("-foundation.spec.js", "").replace(/-/g, "_")), ...caseModuleIds(FOUNDATION_REGISTRY)].sort();

/** The circuit ids one test file can build: a Set, or `null` for the whole roster. */
export function circuitsOf(file, seen = new Set()) {
  if (seen.has(file)) return new Set();
  seen.add(file);
  // The ADAPTED runner names no circuit: it spawns one child per ADAPTED spec,
  // so it builds the UNION of theirs (cota-foundation.spec.js -> cota, monza).
  // Read as an empty set, a `cota` diff made node-plan skip test:vm-page and
  // the circuit's own foundation spec ran nowhere on the PR (ledger L9).
  if (file === ADAPTED_RUNNER) {
    const ids = new Set();
    for (const spec of Object.keys(ADAPTED)) {
      const sub = circuitsOf(spec);
      if (sub === null) return null;
      for (const id of sub) ids.add(id);
    }
    return ids;
  }
  const text = specSource(path.join(ROOT, file));   // read once per process (#13901 m1)
  if (text == null) return null;   // unreadable: assume everything
  if (WHOLE_ROSTER.some((re) => re.test(text))) return null;
  const ids = new Set();
  if (FOUNDATION_GLOB.test(text) && /readdirSync\(/.test(text)) for (const id of foundationIds()) ids.add(id);
  for (const id of CIRCUIT_IDS()) if (new RegExp(`["'\`]${id}["'\`]`).test(text)) ids.add(id);
  // A spec's case modules (`./foundation/<id>.js`, TK2-17) are followed like its helpers.
  const caseImport = /^tests\/specs\/[^/]+\.spec\.js$/.test(file)
    ? /(?:from|require\()\s*["'](\.\.\/helpers\/[^"']+|\.\/[^"']+)["']/g : /(?:from|require\()\s*["'](\.\.\/helpers\/[^"']+)["']/g;
  for (const m of text.matchAll(caseImport)) {
    const sub = circuitsOf(path.posix.join(path.posix.dirname(file), m[1]), seen);
    if (sub === null) return null;
    for (const id of sub) ids.add(id);
  }
  return ids;
}

/* THE HIDDEN CIRCUIT DEPENDENCY (test audit T2, 2026-10-05). A circuit edit
 * routes to `circuits` and its own foundation spec, but most specs RACE a
 * fixed circuit — monza is the fixtures' default, a score of others race
 * bahrain or monaco — and read targets off its geometry. #878 moved Bahrain's
 * startFrac and steering.spec's racing-line assist went red on six unrelated
 * PRs, because no ship run had selected it. circuitsOf() already reads which
 * circuits a test file builds (literals, its helper imports one hop), so a
 * touched circuit routes every spec that names it, generated at run time from
 * the files, never listed. They join the ROUTED candidates (rank 3) and
 * compete for the budget like a group's specs: a monza edit may route most of
 * the tree, and fit() cuts and names the rest exactly as it always has. A
 * roster walker (circuitsOf null) is the `circuits` group's business. */
export function specsRacing(ids, root = ROOT) {
  if (!ids.length) return [];
  const out = [];
  for (const name of fs.readdirSync(path.join(root, "tests", "specs")).filter((f) => f.endsWith(".spec.js")).sort()) {
    const rel = `tests/specs/${name}`;
    const built = circuitsOf(rel);
    if (built && ids.some((id) => built.has(id))) out.push(rel);
  }
  return out;
}

/** Circuit ids a per-circuit data file's rows changed for, or null when the
 *  diff cannot be read (then the file stays infra unless the rest of the diff
 *  already named a circuit — see circuitsTouched). */
export function dataCircuits(file, ref, root = ROOT, afterRef) {
  const read = (txt) => { try { return JSON.parse(txt); } catch { return null; } };
  let before, after;
  const readRef = (sha) => read(gitOut(["show", `${sha}:${file}`], {
    cwd: root, stdio: ["ignore", "pipe", "ignore"],
    ...(afterRef ? { env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } } : {}),
  }));
  // A blob:none CI checkout (ci.yml select job) has HEAD blobs from checkout
  // but not the base version of a *changed* file. `git show ref:file` then
  // exits non-zero (persist-credentials: false cannot lazy-fetch). Returning
  // {} here used to mark every circuit as moved. Returning null lets
  // circuitsTouched pin the file to circuits the rest of the diff already
  // named (PR #1015 run 37425354715: scoped=false, DROPPED 8).
  try {
    before = readRef(ref);
    after = afterRef ? readRef(afterRef) : read(fs.readFileSync(path.join(root, file), "utf8"));
  } catch { return null; }
  if (!before || !after) return null;
  const ids = new Set();
  const flat = [before, after].every((o) => Object.entries(o)
    .every(([k, v]) => k.startsWith("//") || v === null || typeof v !== "object"));
  if (flat) {
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)]))
      if (!id.startsWith("//") && JSON.stringify(before[id]) !== JSON.stringify(after[id])) ids.add(id);
    return ids;
  }
  for (const cat of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (cat.startsWith("//")) continue;
    const a = before[cat] || {}, b = after[cat] || {};
    if (typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b)) return null;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) ids.add(id);
  }
  return ids;
}

/** `{ ids, scoped, dataResolved }`: the circuits a diff touches, whether EVERY
 *  changed path is one of them, and the per-circuit data files resolved to ids
 *  (the caller stops calling those infra). */
export function circuitsTouched(changed, ref, root = ROOT, afterRef) {
  const ids = new Set(), dataResolved = [];
  let scoped = changed.length > 0;
  const unresolvedData = [];
  for (const f of changed) {
    const m = CIRCUIT_FILE.exec(f);
    if (m) { ids.add(m[1]); continue; }
    const lm = CIRCUIT_LANDMARK.exec(f);
    if (lm) { ids.add(lm[1]); dataResolved.push(f); continue; }
    const fd = CIRCUIT_FOUNDATION.exec(f);
    if (fd) { ids.add((fd[1] || fd[2]).replace(/-/g, "_")); continue; }
    if (PER_CIRCUIT_DATA.has(f)) {
      const d = ref ? dataCircuits(f, ref, root, afterRef) : null;
      if (d) { d.forEach((id) => ids.add(id)); dataResolved.push(f); continue; }
      unresolvedData.push(f);
      continue;
    }
    if (scopeNeutral(f)) continue;
    scoped = false;
  }
  // Two-pass: a baseline the base git cannot show (blob:none) does not break
  // scope when the rest of the diff already named the circuit. Alone, it
  // stays infra. Order of `git diff --name-only` is not a contract.
  for (const f of unresolvedData) {
    if (ids.size) { dataResolved.push(f); continue; }
    scoped = false;
  }
  return { ids: [...ids].sort(), scoped: scoped && ids.size > 0, dataResolved };
}

/** Circuit ids whose DEF file (`js/circuits/<id>.js`, not scenery/) is in the
 *  diff — the only ids specsRacing should see. Scenery / landmarks /
 *  foundation / baseline rows still fill circuitsTouched().ids. */
export function racingCircuitIds(changed) {
  const ids = new Set();
  for (const f of changed) {
    const m = CIRCUIT_DEF.exec(f);
    if (m) ids.add(m[1]);
  }
  return [...ids].sort();
}

// DOCS-ONLY IS "NOTHING TO SELECT", NOT "UNMATCHED". The deploy push's own trigger
// (pages.yml since 2026-10-16; ci.yml has no paths-ignore) already ignores these
// paths, but workflow_call does not honour paths-ignore, so the DEPLOY path saw a
// docs diff, matched no rule, and failed closed: a red Pages run for a change that
// ships no code. Measured on an AGENTS.md-only deploy. The list (DOCS_ONLY) lives
// in change-kind.mjs beside the other three prose owners and is re-exported here;
// select-specs.test.mjs pins it to pages.yml's paths-ignore.
export { DOCS_ONLY };
// ...but a path under those trees is prose only when change-kind says so: a
// hook script or settings.json is executable config (audit W31 row 3), and
// tooling-fast's docs-only mode reads this same predicate.
export const isDocsOnly = (changed) =>
  changed.length > 0 && changed.every(isSelectorDocs) && changeKind(changed) === "docs";

// SOURCE → SPEC pins that must run as AFFECTED (rank 2), not merely routed.
// career.spec.js declares 540 s/test, so the modes-group path rule alone puts
// it in overBudgetSpecs and the selected gate never runs it — PR #611's
// EXPORT/IMPORT reuse of .cr-slot-del shipped green for that reason. A pin
// here elevates the spec to oversize when its UI / backup module changes.
export const SOURCE_AFFECTED = [
  [/^js\/career\/(career-ui|career-backup)\.js$/, "tests/specs/career.spec.js"],
  [/^js\/career\/(career-ui|career-backup)\.js$/, "tests/specs/career-season.spec.js"],
  [/^js\/career\/(career-ui|career-backup)\.js$/, "tests/specs/career-hub.spec.js"],
  [/^css\/career\.css$/, "tests/specs/career-hub.spec.js"],
  [/^css\/career\.css$/, "tests/specs/career.spec.js"],
  // THE START RACE INTRO (garage drive-out + card): quali.spec and steering.spec
  // launch races through it (#mb-race → rs-go) and wait BOOT_MS for the grid.
  // A ui/car route never picked them, so #1290 shipped red there (Browser group
  // input 38015514694, Pages 38016755004); real-race owns the JUMP IN card.
  ...["quali", "steering", "real-race"].map((s) => [/^js\/(ui\/loading-screen|garage\/(setup-camera|arrival))\.js$/, `tests/specs/${s}.spec.js`]),
  // The drive-out / card order itself (#14322): the card half has no other pin here.
  [/^js\/ui\/loading-(screen|card)\.js$/, "tests/specs/garage-out-before-card.spec.js"],
  // UI SIZE's RANGE (#5383): a phone's minimum moved 40 -> 70 in js/ui/scale.js (#5229) and the two specs that
  // drive the slider to its low end were not routed, so the merge went red on Pages (run #5057) and was reverted.
  ...["time-trial", "title-fit"].map((s) => [/^js\/ui\/scale\.js$/, `tests/specs/${s}.spec.js`]),
  // The standalone controller's pairing, layout and dialog assertions live in title-fit (#9706).
  [/^(controller\.html|js\/input\/phone-pad-page\.js)$/, "tests/specs/title-fit.spec.js"],
  // SPEC-LESS DIRS (audit4 D1 / ci-7d C7, 2026-10-26): 13 game merges in 7 d
  // touched these with only boot-guard / logging / smoke routed. The off-thread
  // track build ships ON with a spare core, so a circuit build and a track
  // switch are its browser evidence; bitmap decode feeds the garage livery
  // atlas. js/overlay and js/share are node-covered (overlay-feed, share-card*),
  // js/xr has its own job, js/roster.js is generated (jsCoverageGaps skips it).
  ...["track-switch-release", "circuit-foundation"].map((s) => [/^js\/track\/build-(worker|client)\.js$/, `tests/specs/${s}.spec.js`]),
  [/^js\/workers\/bitmap-decode-(worker|client)\.js$/, "tests/specs/garage-livery-fit.spec.js"],
  // THE MENU IDLE GATE holds menuFinish's program warm while the garage is up; a warm started under an open
  // garage veiled a bay that had drawn (trains #8238/#8240). The spec that measures that bay runs on its edits.
  [/^js\/core\/menu-sheet-gate\.js$/, "tests/specs/garage-first-frame.spec.js"],
  // ARRANGE's safe-area clamp (#6596): his saved placement on the iPhone 15 insets, emulated.
  [/^js\/ui\/screen-(placement|regions)\.js$/, "tests/specs/arrange-safe-area.spec.js"],
  // THE SHIPPED RENDERER (audit W31 row 12, 2026-11-10): every other driven race
  // to the flag runs GLX, so a three.js-WebGPU reload after the finish shipped
  // unseen. Any renderer, loop or vendored-library edit runs the unpinned spec.
  [/^(js\/render\/|js\/game\.js$|vendor\/)/, "tests/specs/shipped-defaults.spec.js"],
  // TLX ON WEBGPU (#13546, Retro H1): the path Bryce plays (D-013) had no pre-merge boot; render-boot pins
  // tlxForceGL under llvmpipe. The SwiftShader WebGPU boot runs on any three.js-backend or backend-picker edit.
  [/^js\/render\/(three\/|gfx\.js$)/, "tests/specs/render-boot-webgpu.spec.js"],
  // ROUTED TO SPECS THAT DO NOT EXERCISE THEM (#5241 G4). js/fx/ goes to group `ui`, whose specs run the GLX pin and
  // assert no fx layer; the one spec that asserts one (M6: the skid batch after a driven slide, on the three.js path
  // players get) is tlx-probes in `gfx`. #5181 changed js/fx/skidmarks.js and ran 60 specs, not that one.
  [/^js\/fx\//, "tests/specs/tlx-probes.spec.js"],
  // sw.js is TRACKED (reason `infra`) and its pick-tests rule names a node group only, so a sw.js-only diff had an
  // EMPTY browser plan: the spec that boots the real worker and checks its precache did not run on #5187 / #5188.
  // #7473 G4 (#8013 m3): the cache-hit spec alone never boots a stalled install or an offline reload, so sw.js also
  // routes the two specs that do: the stall-reload repair and the offline precache walk.
  ...["perf-sw-cache-hit", "stall-reload-sw", "offline-precache"].map((s) => [/^sw\.js$/, `tests/specs/${s}.spec.js`]),
  // THE SAVE ROUND TRIP (#7505 R1, #7507): persistence-dom (group `hooks`) waits on `__apex.career()?.obj`, but these
  // sources route only modes / state-unit / ui, so #7485 turned the tip red with the one spec that reads them unrun.
  [/^js\/(career\/(career|save-migrate|career-planning)|ui\/(save-health|select-screen))\.js$/, "tests/specs/persistence-dom.spec.js"],
  // THE CIRCUIT OUTLINE (#15330): SELECT's goldens are the only pixels that show the map preview; TITLE and GARAGE draw
  // none. #15278 changed the map points in tracks.js, its train ran no menu-baseline, and Pages 52559597223 went red.
  // The files on that path, by apex-lsp callers: the picker (paintTrackPreviewMaps), TrackMaps.draw, the worker's
  // preview centreline, buildCenterline + buildMap, and the control points and spline those read. No other js/track/ file.
  [/^js\/(ui\/(select-screen|track-maps)|track\/(tracks|build-client|build-worker|core\/(def|spline)))\.js$/, "tests/specs/menu-baseline.spec.js"],
  // ITS TWO OTHER INPUTS (#15329): bahrain.js, the circuit SELECT opens on (its points, length and elevation are in the
  // goldens), and the goldens themselves: #15325 and #15326 refreshed two and no run proved them.
  [/^(js\/circuits\/bahrain\.js|tests\/specs\/menu-baseline\.spec\.js-snapshots\/.+)$/, "tests/specs/menu-baseline.spec.js"],
  // THE GARAGE GOLDENS (#15737): #15512 reworded a part in parts.js, no run compared the picture, and every full run went
  // red until 9d55b23f66. Every file that writes the text in those two shots: the parts catalog, the sheet, the INSPECT
  // card, the team and driver, the shipped fit, the CORNER MODE label, the F1/F2/F3/GT picker and the scroll thumbs.
  [/^(js\/(car\/parts|garage\/(setup-sheet|setup-camera|experience)|data\/(teams|garage-defaults)|ui\/scroll-fade)\.js|car-studio\/garage\.mjs)$/, "tests/specs/menu-baseline.spec.js"],
];

/** Specs that prove nothing about a particular module: they boot the page or
 *  read the log ring. A js dir whose only route is one of these has no
 *  browser coverage of its own (ci-7d C7). */
export const GENERIC_BOOT_SPECS = new Set([
  "tests/specs/boot-guard.spec.js", "tests/specs/smoke.spec.js", "tests/specs/logging.spec.js",
]);
/** Generated js files: their source is covered where it lives (AGENTS.md rule 11). */
const GENERATED_JS = new Set(["js/roster.js", "js/track/circuit-meta.js"]);

let unitSources = null;
/** Unit test files whose source names `file` (its repo path, or its path
 *  under js/ without the extension: how the VM loaders and readers spell it). */
export function nodeTestsNaming(file, root = ROOT) {
  if (!unitSources || unitSources.root !== root) {
    const dir = path.join(root, "tests/unit");
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.test\.(mjs|cjs|js)$/.test(f)) : [];
    unitSources = { root, rows: files.map((f) => [`tests/unit/${f}`, fs.readFileSync(path.join(dir, f), "utf8")]) };
  }
  const bare = file.replace(/^js\//, "").replace(/\.js$/, "");
  return unitSources.rows.filter(([, src]) => src.includes(file) || src.includes(bare)).map(([f]) => f);
}

/** Touched js DIRS with neither a module-specific browser spec routed (pick
 *  rules, SOURCE_AFFECTED, the narrow impact map; generic boot specs excluded)
 *  nor a unit test naming one of its touched files. selected-verdict reds a
 *  pull request on any (ci-7d C7: a dir that reaches only the boot specs ships
 *  with no evidence about itself). `routeOf(file)` is injectable for tests. */
export function jsCoverageGaps(changed, { root = ROOT, routeOf = null, impactPins = null, diffs = null } = {}) {
  const scripts = routeOf ? null : JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
  const browserOf = routeOf || ((f) => {
    const g = pick([f], { diffs });
    stripSpecOwner(g);
    const groups = [...g.keys()].map((n) => `test:${n}`).filter((sc) => scripts[sc] && scripts[sc].includes("run-playwright"));
    impactPins ??= readImpactPins(root);
    return [...specsOf(groups, scripts), ...specsAffectedBySource([f], root), ...specsAffectedByImpact([f], root, impactPins)];
  });
  const dirs = new Map();
  for (const f of changed) {
    if (!/^js\/.+\.js$/.test(f) || GENERATED_JS.has(f) || !fs.existsSync(path.join(root, f))) continue;
    // A comment-only JS diff changed no statement, so it is not a hole in the dir's coverage.
    if (!routeOf && commentOnlyGroups(pick([f], { diffs }))) continue;
    const dir = path.posix.dirname(f);
    const row = dirs.get(dir) || { dir, files: [], browser: new Set(), node: new Set() };
    row.files.push(f);
    for (const sp of browserOf(f)) if (!GENERIC_BOOT_SPECS.has(sp)) row.browser.add(sp);
    for (const t of nodeTestsNaming(f, root)) row.node.add(t);
    dirs.set(dir, row);
  }
  return [...dirs.values()].filter((r) => !r.browser.size && !r.node.size).map((r) => ({ dir: r.dir, files: r.files }));
}
export function specsAffectedBySource(changed, root = ROOT) {
  const hit = new Set();
  for (const f of changed) {
    for (const [re, spec] of SOURCE_AFFECTED) {
      if (re.test(f) && fs.existsSync(path.join(root, spec))) hit.add(spec);
    }
  }
  return [...hit];
}

// ─── import graph (Playwright's --only-changed, computed here) ────────────────
//
// Playwright ships `--only-changed=<ref>`, which walks the suite's IMPORT graph
// to find affected specs. In most repos that would replace the path RULES
// wholesale. Here it would find almost nothing: Apex 26's specs do not import
// js/ at all — they load the game over HTTP — so no import graph can connect
// js/game.js to a spec. The two are complementary, not competing: RULES cover
// source -> spec (invisible to any import graph in an IIFE + script-tag app),
// and the graph covers helper/spec -> spec PRECISELY, which is exactly where
// the RULES are weakest (^tests/ routes to `audit` and nothing else).
export function specsImporting(changed, root = ROOT) {
  const narrow = changed.filter((f) => /^tests\/helpers\/.+\.[cm]?js$/.test(f));
  if (!narrow.length) return [];
  const reverse = new Map(), specs = new Set();
  function scan(rel) {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = `${rel}/${entry.name}`;
      if (entry.isDirectory()) { scan(file); continue; }
      if (!/\.[cm]?js$/.test(entry.name)) continue;
      if (file.endsWith(".spec.js")) specs.add(file);
      let refs = [];
      const src = specSource(path.join(root, file));   // read once per process (#13901 m1)
      if (src == null) continue;
      try { refs = referencesIn(src, file).refs || []; }
      catch { continue; }
      for (const ref of refs) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), ref.spec));
        if (!reverse.has(target)) reverse.set(target, new Set());
        reverse.get(target).add(file);
      }
    }
  }
  scan("tests/helpers"); scan("tests/specs");
  const visited = new Set(narrow), queue = [...narrow], hit = new Set();
  for (let i = 0; i < queue.length; i++) {
    for (const consumer of reverse.get(queue[i]) || []) {
      if (specs.has(consumer)) hit.add(consumer);
      if (!visited.has(consumer)) { visited.add(consumer); queue.push(consumer); }
    }
  }
  return [...hit].sort();
}

// ALWAYS-RUN, and FAIL-FAST ORDER. Both are standard TIA practice this
// selector lacked. Fowler's survey records Microsoft's TIA and Google's Testar
// each running newly-added and previously-failing tests UNCONDITIONALLY: a new
// test has no history to select on, and a test that failed last time is the
// single best predictor of failing again. Playwright's own CI guidance is the
// ordering half — run the changed specs FIRST so the likeliest failure reports
  // first, since the gate should report the likeliest failure as early as possible.
//
// Priority, highest first:
//   0  the spec file itself is in the diff (you just edited it)
//   1  it failed on the previous run (carried in via --failed-from)
//   2  it imports a helper that changed (import graph)
//   3  a pick-tests RULE routed its group here
export function prioritise(specs, { changedSpecs = [], failed = [], imported = [] } = {}) {
  const rank = (f) => changedSpecs.includes(f) ? 0 : failed.includes(f) ? 1
    : imported.includes(f) ? 2 : 3;
  return [...specs].sort((a, b) => rank(a.file) - rank(b.file) || a.tests - b.tests);
}

/** Previously-failing specs only ride along when this change already routes
 *  to them. Carry-forward is fail-fast ORDER, not a second selector.
 *
 *  Pages 33927358590 (livery lockup, groups: test:car) unioned
 *  albert-park-foundation + physics-fixes from .selected-failed.txt into the
 *  candidate set, ran them first, hit max-failures=3 at 180 s, and never
 *  reached carview-parts. The same three circuit specs then wrote themselves
 *  back into the cache — a budget flake became a branch-wide red. */
export function scopeCarryForward(failed, routed) {
  const allow = new Set(routed);
  const inScope = [], dropped = [];
  for (const f of failed) (allow.has(f) ? inScope : dropped).push(f);
  return { inScope, dropped };
}

// The boot group reaches the gates only through pick-tests' two blanket
// rules ("any source edit: does the page still boot", "script tags + DOM
// shell"). select() USED to drop it here (2026-09-02: boot-guard and logging
// timed out the then-120 s gate on starved runners), handing "does the page
// still boot" to the Smoke job — which is NOT a required check and is skipped
// on draft PRs and deploy pushes, so a boot-breaking diff could merge green
// (round-3 8-F2). select() now keeps the group: boot-guard measures ~6 s on
// llvmpipe under the 180 s gate, logging runs as its VM twin, and dev-tools
// competes for the budget like any routed spec. node-plan.mjs still drops it
// for the VM plan (vm-page), which is what these reasons remain for.
export const BOOT_FALLBACK_REASONS = new Set([
  "any source edit: does the page still boot",
  "script tags + DOM shell",
]);
export function dropBootFallback(groups) {
  const reasons = groups.get("tiny");
  if (!reasons) return false;
  for (const why of reasons) if (!BOOT_FALLBACK_REASONS.has(why)) return false;
  groups.delete("tiny");
  return true;
}

// THE BUDGETED SELECTION'S MINUTES (2026-09-29: 15 -> 10). At the old 79.7 s
// fallback, "15 minutes" bought ~1 minute of real llvmpipe work; billed at
// measured rates the same figure would buy ~12 minutes and make this job the
// slowest in the run. Ten minutes surviving one 180 s timeout leaves ~7
// minutes of expected work, inside the fixed gate's own ~6-minute wall.
export const DEFAULT_BUDGET_MIN = 10;

// CSS needs real layout coverage too. Keep the change-aware set small instead
// of selecting the entire UI group; fit()/shards() retain the normal budgets.
export function cssSpecs(changed) {
  const files = changed.filter((f) => /^css\//.test(f));
  if (!files.length) return [];
  const specs = new Set(["tests/specs/css-player-smoke.spec.js"]);
  // menu-destinations.css paints the title's door grid (its coarse-pointer rules restyle the doors on a phone), which
  // the blessed title PNGs see: until #13163 m1 it reached neither menu-baseline nor bryce-phone-paint.
  if (files.some((f) => /^css\/(menus|menu-destinations|title|carsetup|tokens|select|fonts-hud|components|responsive|dialogs|dialog-platform|overlays|garage-experience)\.css$/.test(f))) specs.add("tests/specs/menu-baseline.spec.js");
  // Home layout CSS also moves doors that only exist mid-season. Ship CI
  // 39017766676 (086e55bf, #2633): #menu-garage was laid over PLAY's 6th cell,
  // so #mb-standings (hidden until round 1 ends) could not be clicked. A fresh
  // title never shows it, so menu-baseline stayed green. season + ui-audit both
  // finish a round and click it.
  if (files.some((f) => /^css\/(menus|menu-destinations|overlays|experience)\.css$/.test(f))) {
    specs.add("tests/specs/season.spec.js");
    specs.add("tests/specs/ui-audit.spec.js");
  }
  // The smoke above is ONE boot at 844x390 on the default profile: it proves a control can be tapped, never how
  // big it paints or whether a sheet fits a phone. The specs that MEASURE a stylesheet's surface at phone shapes
  // ran only for a JS diff, so a pure-CSS change to the HUD, the pause sheet or the title could land with none of
  // them (docs/archive/notes/TEST-TRUTH-HUNT-2026-11-09.md G1). Route each sheet to the layout spec that measures it.
  for (const [re, add] of CSS_LAYOUT_SPECS) {
    if (files.some((f) => re.test(f))) for (const spec of add) specs.add(spec);
  }
  return [...specs];
}

// THE FLOOR (audit W31, 2026-11-10). When the selector cannot place a change
// it selects MORE, never nothing. Before this, an infra-only diff (this
// selector, ci.yml, package-lock, playwright.config.js) selected zero specs
// and the verdict read the empty plan as a pass; so did a code diff whose
// only browser route was nothing at all (a tools/ file, a vendored library).
// The floor is the `test:tiny` set (boot-guard, logging, smoke): the cheapest
// "does the page still boot" evidence. An EMPTY plan is a pass only for a
// docs-only (or empty) diff. A TWINNED floor spec (logging.spec.js, ADAPTED) is left
// out, as perGroupSpecs does: the browser plan drops it for its VM twin anyway, and
// #5241 G3 would then force that twin's node slice (vm-page-a) onto every code diff,
// which node-plan.mjs rules out ("a plain js/ edit does not run vm-page for logging's
// twin alone"). boot-guard and smoke are the floor's browser evidence.
export const FLOOR_GROUP = "test:tiny";
export function floorSpecs(scripts = pkgScripts()) {
  return specsOf([FLOOR_GROUP], scripts).filter((f) => fs.existsSync(path.join(ROOT, f)) && !isTwinned(f));
}
const pkgScripts = () => JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;

// THE RUNNER ITSELF: a change to the Playwright config, the fixture every spec
// imports, its global setup/reporter, or the runner wrapper can break any
// browser group in a way only that group sees. So such a diff runs ONE
// representative spec from EVERY browser group the selected legs can run
// (the default project: no --project pin, no env prefix), the cheapest by
// measured time, on top of whatever else it routes.
export const RUNNER_PATHS = [
  /^playwright\.config\.js$/,
  /^tests\/helpers\/(fixtures|global-setup|live-reporter)\.js$/,
  /^tools\/ci\/run-playwright\.mjs$/,
];
// A readable spec with at least one declared test (null = unreadable, not "zero").
const hasTests = (f) => { const n = declaredTests(f); return Number.isFinite(n) && n >= 1; };
// A REPRESENTATIVE NEVER TAKES OVER-BUDGET POOL ROOM (2026-11-11, #5304's first full-tier run). A spec that
// declares >= the gate's per-test timeout (and is not measured cheap) can only run in the capped over-budget
// pool; the single-spec perf/memory
// groups (perf-race-entry 1200 s, perf-boost-press-pipelines-gl 900 s, perf-session-budgets 720 s,
// stall-reload-sw 600 s) filled it and pushed out a ROUTED spec (new-hooks.spec.js), which the verdict
// rightly redded. A representative now comes only from specs the budgeted shards take. A group with none
// gets no fan-out representative and is NAMED (`unrepresented`): the select summary and the verdict line say
// "not run on this PR: <groups>, nightly rota covers them". A diff that touches such a spec or its source still
// routes it as usual; only the runner fan-out case changes, and nothing is exempt from the dropped count.
export function perGroupPlan(scripts = pkgScripts(), db = timings()) {
  const out = [], unrepresented = [];
  for (const [name, line] of Object.entries(scripts).sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.startsWith("test:") || name === "test") continue;
    const cmd = expandScript(line);   // a wrapper's flags (--project=…) live in tests/groups.json
    if (!/^node tools\/ci\/run-playwright\.mjs\b/.test(cmd) || /--project=/.test(cmd)) continue;
    const pool = specsOf([name], scripts).filter((f) => fs.existsSync(path.join(ROOT, f))
      && !FIXED_GATE_SPECS.has(f) && !MANUAL_OPT_IN_SPECS.has(f) && !isTwinned(f) && hasTests(f));
    if (!pool.length) continue;
    // The same test the plan uses to send a spec to the over-budget pool (counted[].overBudget, above).
    const shardable = pool.filter((f) => maxDeclaredTimeout(f) < SELECTED_GATE.perTestTimeoutSec * 1000 || measuredCheap(f, db));
    if (!shardable.length) { unrepresented.push(name); continue; }
    // Billed once per spec, not once per comparison (#13901 m1: the comparator re-ran the AST walks).
    const cost = new Map(shardable.map((f) => [f, declaredTests(f) * specSecPerTest(f, db).sec]));
    out.push(shardable.sort((a, b) => cost.get(a) - cost.get(b) || a.localeCompare(b))[0]);
  }
  return { specs: [...new Set(out)].sort(), unrepresented: unrepresented.sort() };
}
export function perGroupSpecs(scripts = pkgScripts(), db = timings()) {
  return perGroupPlan(scripts, db).specs;
}

// EXTRA_ROUTES (vendor/, the standalone pages, agent config) moved into
// pick-tests' RULES (#7253 P3a): pick() is the one path→group router, so the
// local CLI, node-plan, select-recall and this selector cannot disagree.
// pickAll stays as an alias for any out-of-tree caller.
export const pickAll = pick;

/** Stylesheet -> the browser specs that measure what it lays out, at phone shapes. tokens/responsive/components
 *  feed every surface, so they take all of them. A sheet not listed keeps the smoke only (its row says so in
 *  tests/unit/select-specs.test.mjs, which also checks every css/ file is classified). */
const HUD_LAYOUT = ["tests/specs/hud-layout.spec.js", "tests/specs/ui-scale.spec.js"];
const SHEET_LAYOUT = ["tests/specs/ui-resize.spec.js"];
const TITLE_LAYOUT = ["tests/specs/title-fit.spec.js"];
const GARAGE_LAYOUT = ["tests/specs/garage-aero.spec.js"];
// The one spec that judges PAINTED px (text >= 12, taps >= 44, safe box) at Bryce's own windows and live export, on
// the title and the race HUD among others (#13163 m1, m2): hud-layout and ui-scale measure each element's own px,
// so a HUD, touch or title-door sheet change could shrink what his thumb gets with only those green.
export const BRYCE_PHONE_PAINT = ["tests/specs/bryce-phone-paint.spec.js"];
export const CSS_LAYOUT_SPECS = [
  [/^css\/screen-arranger\.css$/, ["tests/specs/appearance-orientation.spec.js"]],
  [/^css\/(hud|hud-formats|touch-controls|touch-button-colors|helmet-visor|fonts-hud)\.css$/, HUD_LAYOUT],
  [/^css\/touch-button-colors\.css$/, ["tests/specs/touch-pedals.spec.js"]],
  [/^css\/(dialogs|dialog-platform|overlays|settings|settings-controls)\.css$/, SHEET_LAYOUT],
  [/^css\/(title|menus|menu-destinations)\.css$/, TITLE_LAYOUT],
  [/^css\/(garage-experience|carsetup)\.css$/, GARAGE_LAYOUT],
  [/^css\/(tokens|responsive|components)\.css$/, [...HUD_LAYOUT, ...SHEET_LAYOUT, ...TITLE_LAYOUT, ...GARAGE_LAYOUT]],
  [/^css\/(hud|touch-controls|responsive|menu-destinations)\.css$/, BRYCE_PHONE_PAINT],
];
/** Sheets whose surface no phone-shape layout spec measures yet: the smoke (and menu-baseline where listed) only. */
export const CSS_SMOKE_ONLY = /^css\/(appearance-studio|career-experience|career|cockpit-preview|data|editor|experience|ghost-challenge|home-grouped|loading|paddock|photo-studio|player-tools|race-setup|save-health|select|track-detail|tuner|watch-transport)\.css$/;

/** The revision list `changedPaths` already used for this change, without the trailing `--`.
 *  Explicit file lists have no base: the caller passes fixture diffs or the path rules answer. */
function revisionArgs(change, { readyPr, explicitFiles }) {
  if (explicitFiles) return null;
  if (change.after && change.before) return [change.before, change.after, "--no-renames"];
  if (!change.before) return null;
  return readyPr ? [change.before, "HEAD"] : [change.before];
}

/** Per-file content diffs for one change, or null when they cannot change the tier.
 *  A TRACKED path forces reason "infra", and comment-only cannot apply to it, so a
 *  content diff cannot take the docs tier. Pages' empty-tree select-all is that
 *  case: one `git diff` per JS file, then the same infra answer. Null means the
 *  diffs were not built; the caller keeps the code path. */
export function contentDiffs(files, diffArgs) {
  if (!diffArgs) return null;
  if (files.some((f) => TRACKED.some((re) => re.test(f)))) return null;
  return jsDiffs(files, diffArgs);
}

function routesFor({ files: changed, before, after, diffs: givenDiffs }, { scripts, impactPins, readyPr }) {
  // `routing` is what the group map, the source pins and the extras see. A css
  // file does NOT route as its js owner: CSS_LAYOUT_SPECS keeps a css diff
  // narrow (Bryce, decision on #5304, 2026-11-10: "option 1, tip wins").
  const routing = changed;
  const circ = circuitsTouched(changed, before, ROOT, after);
  const tracked = changed.filter((f) => TRACKED.some((re) => re.test(f)) && !circ.dataResolved.includes(f));
  // A TRACKED path stays on its path rules even when the diff looks like comments: the selection
  // machinery is the fail-safe, and the classifier's blind spots must not narrow it.
  const diffs = {};
  for (const f of changed) {
    if (givenDiffs?.[f] == null || TRACKED.some((re) => re.test(f))) continue;
    diffs[f] = givenDiffs[f];
  }
  const g = pick(routing, { diffs });   // Map: group -> reasons (pick-tests' native shape)
  // An edited spec already runs first, alone (changedSpecs, rank 0); its
  // group-mates are not this diff's business (pick-tests SPEC_OWNER_REASON).
  stripSpecOwner(g);
  // The boot group stays (BOOT_FALLBACK_REASONS): Smoke is not a required check.
  const browserGroups = [...g.keys()].map((n) => `test:${n}`)
    .filter((s) => scripts[s] && scripts[s].includes("run-playwright")).sort();
  const specs = specsOf(browserGroups, scripts);
  // Same three-way contract as pick-tests --json: "unmatched" means files
  // changed but no rule claimed them — the selection is NOT trustworthy and
  // the caller must fall back to a full run, not to running nothing.
  const kind = changeKind(changed);
  // Every file's own diff is comment-only (a tracked path was withheld above, so it cannot pass this).
  const commentOnly = changed.length > 0 && tracked.length === 0
    && changed.every((f) => commentOnlyGroups(pick([f], { diffs })));
  const lightDiff = (readyPr ? readyBrowserExempt(changed) : kind === "docs") || commentOnly;
  // The three always-run inputs, unioned into the candidate set BEFORE the cut
  // so they compete for the budget on merit rather than being bolted on after.
  // An edited case module (tests/specs/foundation/<id>.js) is an edit to the spec
  // that registers it; on a circuit-only diff APEX_CIRCUITS then runs just its cases.
  const changedSpecs = [...new Set(changed.flatMap((f) => (/^tests\/specs\/.+\.spec\.js$/.test(f) ? [f] : specsRegistering(f))))]
    .filter((f) => fs.existsSync(path.join(ROOT, f)));
  const imported = specsImporting(changed);
  // The touched circuits' own foundation specs are AFFECTED, like an import;
  // on a circuit-scoped diff another circuit's foundation is not a candidate.
  const ownFoundations = [...new Set(circ.ids.map(foundationSpec))].filter((f) => fs.existsSync(path.join(ROOT, f)));
  // Source modules whose browser gate is over-budget when merely routed (see
  // SOURCE_AFFECTED) — same rank-2 elevation as an import / own foundation.
  const sourceAffected = specsAffectedBySource(routing);
  const impactAffected = specsAffectedByImpact(changed, ROOT, impactPins);
  // The specs pick-tests names that its group RULES cannot (a spec loading a
  // module standalone, the shared UI layer): ONE function, pick-tests'
  // extraSpecs(), so the local answer and CI's plan cannot disagree (W31 row 7).
  const extraRows = extraSpecs(routing);
  const extras = extraRows.map((r) => r.spec);
  const standalone = extraRows.filter((r) => r.kind === "loads-module-standalone").map((r) => r.spec);
  // Paths no rule claims. All of them: fail closed ("unmatched"). Some of them:
  // "partial" — the floor runs and the paths are named (W31 row 2).
  const unmatched = changed.filter((f) => !pick([f], { diffs }).size && !TRACKED.some((re) => re.test(f))
    && !DOCS_ONLY.some((re) => re.test(f)));
  const runner = changed.some((f) => RUNNER_PATHS.some((re) => re.test(f)));
  const runnerPlan = runner ? perGroupPlan() : { specs: [], unrepresented: [] };
  const otherCircuit = (f) => {
    const m = FOUNDATION.exec(f);
    return circ.scoped && m && !ownFoundations.includes(f) && !changedSpecs.includes(f);
  };
  // Specs that race a touched circuit (specsRacing, T2): routed, budgeted.
  const racing = specsRacing(racingCircuitIds(changed));
  const routed = [...new Set([...changedSpecs, ...imported, ...ownFoundations, ...sourceAffected, ...impactAffected,
    ...standalone, ...extras, ...runnerPlan.specs, ...specs, ...racing])]
    .filter((f) => !otherCircuit(f));
  // A css-only diff keeps its narrow sheet->spec map AND the source/impact pins
  // (#7090 member 2): css/career.css pins career-hub, which cssSpecs alone dropped.
  const candidates = lightDiff ? [] : kind === "css"
    ? [...new Set([...cssSpecs(changed), ...sourceAffected, ...impactAffected])] : routed;
  return { circ, tracked, unmatched, browserGroups, changedSpecs, imported, racing, runner, runnerPlan, candidates,
    standalone, ownFoundations, sourceAffected, impactAffected, commentOnly,
    kind, floorOnly: !lightDiff && changed.length > 0 && unmatched.length < changed.length && !candidates.length,
    routed: lightDiff ? [] : routed };
}

export function select(changedRef, budgetMin = DEFAULT_BUDGET_MIN, opts = {}) {
  // Paths from ordinary diffs include rename sources (ledger M36). Pages
  // routes each first-parent diff against the runnable specs at the tip,
  // then packs their union once under the existing budget and gate policy.
  const explicitFiles = opts.files != null && !opts.history;
  const changes = (opts.history ?? [{ before: changedRef,
    files: opts.files ?? changedPaths(opts.readyPr ? [changedRef, "HEAD", "--"] : [changedRef, "--"]) }])
    .map((change) => ({ ...change,
      diffs: opts.diffs ?? contentDiffs(change.files, revisionArgs(change, { readyPr: !!opts.readyPr, explicitFiles })) ?? {} }));
  const changed = [...new Set(changes.flatMap((change) => change.files))];
  const scripts = pkgScripts();
  const impactPins = readImpactPins();
  const routes = changes.map((change) => routesFor(change, { scripts, impactPins, readyPr: opts.readyPr }));
  const union = (read) => [...new Set(routes.flatMap(read))];
  const tracked = union((r) => r.tracked), unmatched = union((r) => r.unmatched);
  const changedSpecs = union((r) => r.changedSpecs), imported = union((r) => r.imported), racing = union((r) => r.racing);
  const standalone = union((r) => r.standalone), ownFoundations = union((r) => r.ownFoundations);
  const sourceAffected = union((r) => r.sourceAffected), impactAffected = union((r) => r.impactAffected);
  const browserGroups = union((r) => r.browserGroups).sort();
  const runner = routes.some((r) => r.runner);
  const runnerUnrepresented = union((r) => r.runnerPlan.unrepresented).sort();
  const ids = union((r) => r.circ.ids).sort();
  const scoped = ids.length > 0 && routes.every((r) => r.circ.scoped || r.kind === "docs" || r.kind === "empty");
  const failed = (opts.failed || []).filter((f) => fs.existsSync(path.join(ROOT, f)));
  const { inScope: failedInScope, dropped: failedDropped } = scopeCarryForward(failed, union((r) => r.routed));
  // FAILED SPECS RIDE ON (#7916 m4): a train PR's manifest names the specs the red trains before it failed. Unlike
  // --failed-from (fail-fast ORDER only, scoped to what this diff routes) these run whether or not the half of the
  // cars aboard routes them: that is the point of carrying them (a bisect half that skips X proves nothing about X).
  const mustRun = [...new Set(opts.mustRun || [])].filter((f) => /^tests\/specs\/.+\.spec\.js$/.test(f) && fs.existsSync(path.join(ROOT, f)));
  let candidates = [...new Set([...union((r) => r.candidates), ...mustRun])];
  const browserExempt = opts.readyPr && readyBrowserExempt(changed);
  const commentOnly = routes.length > 0 && routes.every((r) => r.commentOnly);
  const proseDocs = !opts.readyPr && changeKind(changed) === "docs";
  const lightDiff = browserExempt || proseDocs || commentOnly;
  const reason = !changed.length ? "none"
    : browserExempt ? "browser-exempt"
    : (proseDocs || commentOnly) ? "docs"
    : tracked.length ? "infra"
    : unmatched.length === changed.length ? "unmatched"
    : unmatched.length ? "partial"
    : "matched";
  const rank = (f) => changedSpecs.includes(f) ? 0 : failedInScope.includes(f) || mustRun.includes(f) ? 1
    : (standalone.includes(f) || imported.includes(f) || ownFoundations.includes(f) || sourceAffected.includes(f) || impactAffected.includes(f)) ? 2 : 3;
  // The plan's APEX_CIRCUITS (circuits, below): a registry spec is billed for the cases it will register.
  const fitOpts = { rank, overflowShards: opts.overflowShards ?? MAX_OVERFLOW_SHARDS,
    overBudgetShards: opts.overBudgetShards ?? MAX_OVER_BUDGET_SHARDS, staleFirst: !!opts.staleFirst,
    scope: scoped ? ids : null, changed,
    // No routed spec is dropped (fit()'s NO-DROP TAIL) unless the caller asked for no overflow at all: the
    // draft plan (`--overflow-shards 0`) keeps the bounded cut and its drop warns. opts.noDrop overrides.
    noDrop: opts.noDrop ?? (opts.overflowShards ?? MAX_OVERFLOW_SHARDS) > 0 };
  let cut = fit(candidates, budgetMin, fitOpts);
  // THE FLOOR: infra and partial diffs always carry it; any other non-docs diff
  // whose plan came out with nothing to run gets it too. Never an empty plan
  // for a code diff ("unmatched" already fails closed in the CI step).
  const runs = (c) => [c.selected, c.oversize, c.overflow, c.spill, c.overBudgetRun].some((b) => (b || []).length);
  const historyFloor = opts.history && routes.some((r) => r.floorOnly);
  let floored = false;
  if (!lightDiff && changed.length && reason !== "unmatched"
      && (reason === "infra" || reason === "partial" || historyFloor || !runs(cut))) {
    const add = floorSpecs().filter((f) => !candidates.includes(f));
    if (add.length) { candidates = [...candidates, ...add]; cut = fit(candidates, budgetMin, fitOpts); }
    floored = true;
  }
  // "infra" no longer EMPTIES the selection. A tracked-path change (the shell,
  // a fixture every spec imports, this selector) can affect any spec, which is
  // a reason to distrust the routing, not a reason to run nothing: the specs
  // this diff edited or imports are still the best-evidenced ones to run, and
  // the fixed gates still own the rest. The warning stays so the log says why
  // the selection is narrower than the change.
  // `circuits` is set only when EVERY changed path is circuit-scoped: it is
  // what lets a per-circuit loop skip the other 51 circuits, so a diff that
  // also touches the engine must leave it empty (the whole fleet runs).
  const r = { reason, changed: changed.length, tracked, unmatched, floored, runner, runnerUnrepresented, groups: browserGroups,
              circuits: scoped ? ids : [], circuitsTouched: ids,
              changedSpecs, imported, racing, failed: failedInScope, failedDropped, mustRun, ...cut,
              selected: prioritise(cut.selected, { changedSpecs, failed: failedInScope, imported }) };
  r.shards = shards(r);
  if (trainHead()) {
    for (const j of r.shards) j.lane = NO_LANE; // a merge train never queues in the PR lanes (PR #5809)
    r.shards = riskOrder(r.shards, rank);
  }
  const mergedDiffs = {};
  for (const change of changes) for (const [k, v] of Object.entries(change.diffs || {})) {
    mergedDiffs[k] = mergedDiffs[k] ? `${mergedDiffs[k]}\n${v}` : v;
  }
  r.coverageGaps = lightDiff ? [] : jsCoverageGaps(changed, { impactPins, diffs: mergedDiffs });
  // AGENTS.md rule 3's pre-push floor is ONE spec. Name it only when the diff evidences one (edited, failed before,
  // imports or is pinned to a changed file: rank <= 2); a routed-only group member is no better than its peers.
  const best = [...r.selected, ...r.oversize].filter((x) => x.rank <= 2).sort((a, b) => a.rank - b.rank)[0];
  r.floor = best ? best.file : null;
  if (!best) r.floorReason = r.selected.length ? `no spec imports or is pinned to these files; ${r.selected.length} are routed by group (${browserGroups.join(", ")}) — pick by name, or run the group on the PR` : "no browser spec is routed";
  return r;
}

/** Point APEX_SPEC_TIMINGS at origin/bot/spec-timings when that ref is already
 *  local, the same overlay ci-select-specs-step.sh exports after its fetch.
 *  select-budget unions it; the committed file stays the floor. A missing ref,
 *  a missing blob or bad JSON leaves the env unset. A value already set (the
 *  CI step) is kept. megaShardPlan does not read this env (committed file
 *  only). No fetch: a local plan uses the ref the caller already has. */
export function applyBotSpecTimings({ root = ROOT, env = process.env, file } = {}) {
  if (env.APEX_SPEC_TIMINGS) return "env";
  // The bot branch accumulates every deploy run and is larger than Node's
  // default 1 MiB execFileSync buffer (the committed file alone is ~0.8 MiB); git-run allows 64 MiB.
  const git = (args) => gitOut(args, { cwd: root });
  let text;
  try {
    git(["rev-parse", "--verify", "--quiet", "origin/bot/spec-timings"]);
    text = gitOut(["show", "origin/bot/spec-timings:tests/data/spec-timings.json"], { cwd: root, trim: false });
  } catch {
    return "committed";
  }
  try { JSON.parse(text); }
  catch { return "committed"; }
  const out = file || path.join(root, "artifacts", "bot-spec-timings.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  env.APEX_SPEC_TIMINGS = out;
  return "overlay";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const si = argv.indexOf("--since");
  const usage = "usage: node tools/ci/select-specs.mjs (--since <ref> | --files <path,path>) [--pages-history] [--budget-min N] [--overflow-shards N] [--over-budget-shards N] [--failed-from file] [--must-run-from file] [--stale-first] [--ready-pr] [--json]";
  if (argv.includes("--help") || argv.includes("-h")) { console.log(usage); process.exit(0); }
  const fl = argv.indexOf("--files");
  const files = fl >= 0 && argv[fl + 1] ? argv[fl + 1].split(",").map((f) => f.trim()).filter(Boolean) : undefined;
  if ((si < 0 || !argv[si + 1]) && !files) {
    console.error(usage);
    process.exit(2);
  }
  const bi = argv.indexOf("--budget-min");
  // Previously-failing specs, one path per line — CI carries this across runs
  // (actions/cache) so the best single failure predictor survives the runner.
  const fi = argv.indexOf("--failed-from");
  // A train's carried failures (#7916 m4): run even when this diff does not route them (select opts.mustRun).
  const mi = argv.indexOf("--must-run-from");
  let mustRun = [];
  if (mi >= 0 && argv[mi + 1]) {
    try { mustRun = fs.readFileSync(argv[mi + 1], "utf8").split("\n").map((x) => x.trim()).filter(Boolean); } catch { /* none */ }
  }
  let failed = [];
  if (fi >= 0 && argv[fi + 1]) {
    try { failed = fs.readFileSync(argv[fi + 1], "utf8").split("\n").map((s) => s.trim()).filter(Boolean); }
    catch { /* absent on the first run, and on any run after a cache miss */ }
  }
  const oi = argv.indexOf("--overflow-shards");
  const overflowShards = oi >= 0 && Number.isInteger(Number(argv[oi + 1])) ? Number(argv[oi + 1]) : undefined;
  const ui = argv.indexOf("--over-budget-shards");
  const overBudgetShards = ui >= 0 && Number.isInteger(Number(argv[ui + 1])) ? Number(argv[ui + 1]) : undefined;
  let before = si >= 0 ? argv[si + 1] : undefined;
  let history;
  if (argv.includes("--pages-history")) {
    if (!before || files || argv.includes("--ready-pr")) {
      console.error("--pages-history requires --since and a committed Pages checkout");
      process.exit(2);
    }
    const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"; // ci-resolve-before.sh's full-selection sentinel
    if (before !== emptyTree) {
      try {
        history = firstParentChanges(before, "HEAD");
        console.error(`Routing ${history.length} first-parent change(s) since verified Pages commit ${before}`);
      } catch (error) {
        console.error(`::warning::SELECTING EVERYTHING on a Pages call: ${error.message}`);
        before = emptyTree;
      }
    }
  }
  const timingsSource = applyBotSpecTimings();
  if (timingsSource === "overlay") console.error("timings: committed record + bot/spec-timings overlay");
  else if (timingsSource === "committed") console.error("timings: bot/spec-timings unavailable; committed record only");
  const r = select(before, bi >= 0 ? Number(argv[bi + 1]) : DEFAULT_BUDGET_MIN,
    { failed, mustRun, overflowShards, overBudgetShards, staleFirst: argv.includes("--stale-first"), readyPr: argv.includes("--ready-pr"), files, history });
  if (argv.includes("--json")) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  console.error(r.floor ? `FLOOR SPEC (rule 3): ${r.floor}` : `NO FLOOR SPEC: ${r.floorReason}`);
  console.error(`${r.changed} changed file(s) [${r.reason}] -> groups: ${r.groups.join(", ") || "(none)"}`);
  if (r.reason === "infra") console.error(
    `SELECTION NARROWER THAN THE CHANGE: this diff touches ${r.tracked.length} tracked/infra path(s) ` +
    `(${r.tracked.slice(0, 4).join(", ")}${r.tracked.length > 4 ? ", …" : ""}) — a change there can affect ` +
    `any spec; the edited/imported specs below still run, and the fixed GATES own the rest.`);
  if (r.reason === "unmatched") console.error(
    "SELECTION NOT TRUSTWORTHY: files changed but no pick-tests rule claimed them.");
  if (r.reason === "partial") console.error(
    `SELECTION PARTIAL: ${r.unmatched.length} path(s) no rule claims (${r.unmatched.slice(0, 6).join(", ")}${r.unmatched.length > 6 ? ", …" : ""}); the boot floor runs for them — add a route.`);
  if (r.floored) console.error(`FLOOR: the ${FLOOR_GROUP} specs (boot) are in the plan — a code diff never runs nothing`);
  if (r.runner) console.error("RUNNER CHANGED: one spec from every browser group is in the plan");
  if (r.runnerUnrepresented?.length) console.error(
    `NOT RUN ON THIS PR (runner fan-out; every spec in the group is over budget): ${r.runnerUnrepresented.join(", ")}, nightly rota covers them`);
  if (r.racing?.length) console.error(
    `RACES A TOUCHED CIRCUIT (${r.circuitsTouched.join(", ")}): ${r.racing.length} spec(s) routed, budgeted like a group's`);
  for (const s of r.failedDropped || []) console.error(
    `CARRY-FORWARD DROPPED (not routed by this change): ${s}`);
  console.error(`budget fits ${r.secFit} s — ${r.testsFit} tests at the ${MEASURED.secPerTest} s fallback, measured specs at ` +
    `their own median (retries ${SELECTED_GATE.retries}, ${SELECTED_GATE.perTestTimeoutSec}s/test, surviving 1 timeout); ` +
    `selected ${r.testsSelected} tests, ${r.secSelected} s`);
  for (const s of r.overBudgetSpecs) console.error(
    `DROPPED (declares ${s.ownTimeoutSec}s/test and the over-budget pool is full): ${s.file}`);
  for (const s of r.coveredByFixedGates) console.error(
    `COVERED BY FIXED BLOCKING GATE: ${s.file} (${s.tests} tests)`);
  for (const s of r.coveredByManualOptIn || []) console.error(
    `COVERED BY MANUAL OPT-IN (env-gated; not a selected-gate verdict): ${s.file} (${s.tests} tests)`);
  for (const s of r.coveredByVmTwin || []) console.error(s.specHosted
    ? `COVERED BY A SPEC-HOSTED VM BLOCK ON THE NODE GATE: ${s.file} (${s.tests} tests) -> ${s.runner}`
    : `COVERED BY A VM TWIN ON THE NODE GATE: ${s.file} (${s.tests} tests) -> ${s.twin}`);
  for (const s of r.coveredByPathRoute || []) console.error(
    `PATH-ROUTED (no ${s.group} path in the diff; browser loop on those diffs and the tip sweep): ${s.file} (${s.tests} tests) -> twin ${s.twin}`);
  for (const s of r.unreachable) console.error(
    `UNREACHABLE (declares ${s.tests} tests, over the whole ${r.secFit} s budget — this gate can ` +
    `NEVER run it): ${s.file}`);
  for (const s of r.spill || []) console.error(
    s.tail ? `SPILL TAIL (overflow and spill full; runs in its own spill job past the ${MAX_SPILL_SHARDS} x ${TARGET_SHARD_SEC} s pool, never dropped): ${s.file} (${s.tests} tests)`
      : `SPILL (overflow full; runs in a spill job, ${MAX_SPILL_SHARDS} x ${TARGET_SHARD_SEC} s pool): ${s.file} (${s.tests} tests)`);
  for (const s of r.skipped) console.error(
    `ERROR: NOT RUN ANYWHERE (overflow and spill are both full — the verdict reds on this): ${s.file} (${s.tests} tests)`);
  for (const s of r.overBudgetRun || []) console.error(
    `OVER-BUDGET POOL (routed; declares ${s.ownTimeoutSec}s/test, runs in an overbudget job): ${s.file} (${s.tests} tests)`);
  for (const s of r.oversize) console.error(
    `OVERSIZE (outside the budget, packed by expected time, ~${s.sec} s` +
    `${s.overBudget ? `, cap from its own ${s.ownTimeoutSec}s/test` : ""}): ${s.file} (${s.tests} tests)`);
  for (const j of r.shards) console.error(
    `JOB ${j.name}: ${j.tests} tests, ~${j.sec} s expected, ${j.timeout} min cap${j.shard ? `, --shard=${j.shard}` : ""}: ${j.specs}`);
  for (const g of r.coverageGaps || []) console.error(
    `NO COVERAGE (no module-specific browser spec routed and no unit test names it; selected-verdict reds a PR): ${g.dir} (${g.files.join(", ")})`);
  // Printed LAST and loudly: this is the bucket that means the tool could not
  // read a candidate at all, which is the one state its report must never omit.
  for (const s of r.unreadable || []) console.error(
    `UNREADABLE (missing, renamed or unparseable — NOT selected and NOT covered): ${s.file}`);
  for (const s of r.selected) console.log(s.file);
  for (const s of r.oversize) console.log(s.file);
  for (const s of r.overflow || []) console.log(s.file);
  for (const s of r.spill || []) console.log(s.file);
  for (const s of r.overBudgetRun || []) console.log(s.file);
}
