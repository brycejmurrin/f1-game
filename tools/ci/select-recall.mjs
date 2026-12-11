#!/usr/bin/env node
// select-recall — WOULD THE SELECTOR HAVE CAUGHT IT?
// @doc Would the selector have caught it? Replays `select-specs` against real past regressions and asserts recall.
// @section runner
//
// Facebook's Predictive Test Selection (arXiv:1810.05286) reports the number
// that matters for a selector, and it is not the one everybody quotes: their
// deployed model reports ">95% of individual test failures" but ">99.9% of
// FAULTY CHANGES". The gap is the whole point — a bad change is usually caught
// by several tests, so missing individual tests barely dents the odds of
// catching the change. A selector must therefore be judged on faulty-change
// recall, never on how much of the suite it reproduces.
//
// This repo has no ML model and does not need one; it has something better for
// the purpose — a written history of real regressions with the spec that caught
// each one. CASES below is that history. The harness replays today's selector
// against each case's changed-file set and asserts the catching spec is in the
// selection (or that the case is honestly reported as infra/over-budget).
//
// ANTI-VACUITY IS THE POINT. A selector that quietly stopped selecting anything
// would still "pass" a test that only checked it does not crash; every case
// here names a spec that MUST appear, so a broken selector fails loudly.
//
//   node tools/ci/select-recall.mjs          # the table
//   node tools/ci/select-recall.mjs --json
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pick, commentOnlyGroups } from "./pick-tests.mjs";
import { specsOf, fit, specsImporting, prioritise, TRACKED } from "./select-specs.mjs";
import { selectToolingFastChanged } from "./tooling-fast.mjs";
import fs from "node:fs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Real regressions from this repo's own record. `catches` is the spec that
// actually reported the failure — not a spec that merely looks related.
export const CASES = [
  {
    name: "side-flip moved kerbs/barriers on all 40 circuits (89ce4f2f)",
    changed: ["js/track/tracks.js", "js/track/core/geom.js"],
    catches: "tests/specs/terrain-over-road.spec.js",
  },
  {
    // CLOSED ON THE SELECTED GATE (2026-09-30). Was "MISSED but NAMED" because
    // the catching spec declared 1500 s against the gate's 180 s per-test
    // cap. props-over-road.spec.js is now one test per circuit at 120 s, so a
    // js/track edit can select it again. tests/unit/props-over-road.test.mjs
    // still runs the VM build in test:sweeps (Pages gate); the browser copy
    // sees pack geometry the VM does not (docs/notes/DEFECT-LEDGER.md).
    name: "street-barrier chord-cut hung a panel over the racing line (c0bd0abe)",
    changed: ["js/track/tracks.js"],
    catches: "tests/specs/props-over-road.spec.js",
  },
  {
    name: "MUSIC & SOUND panel extracted out of game.js (bb4268b0)",
    changed: ["js/audio/panel.js", "js/game.js"],
    catches: "tests/specs/audio-smoke.spec.js",
  },
  {
    name: "hold-button input net #4 (716bd1a2)",
    changed: ["js/input/input.js"],
    catches: "tests/specs/touch-steer.spec.js",
  },
  {
    name: "a narrow helper changes — import graph, not the path rules",
    changed: ["tests/helpers/qr-camera.js"],
    catches: "tests/specs/multiplayer-scan.spec.js",
  },
];

/* GUARDS CASES (lens 11 N8, 2026-12-03). Every case above is a browser spec, so the harness could not see the one
   selection escape of the 48 h it was reviewed over: a UNIT test the `tooling-fast --changed` selection (CI's guards
   shards on a narrowed PR, the local floor, the merge gate's re-test) left out. Same contract: `catches` is the file
   that actually reported the failure, and it must be in the selection for the car's own changed paths. */
export const GUARDS_CASES = [
  {
    name: "two circuit defs changed length; the def-factory golden went red on the train, not the car (#8283 -> #8321)",
    changed: ["js/circuits/indianapolis.js", "js/circuits/jacarepagua.js", "docs/tracks/indianapolis.md", "docs/tracks/jacarepagua.md"],
    catches: "tests/unit/track-def-factory.test.mjs",
  },
];

/** Replay `tooling-fast --changed` against each guards case. `hit`: the catching unit file is selected (a widened
 *  selection runs the whole floor, which holds it). */
export function guardsRecall(cases = GUARDS_CASES, select = selectToolingFastChanged) {
  return cases.map((c) => {
    const r = select(c.changed);
    return { ...c, reason: r.reason, hit: r.files.includes(c.catches), n: r.files.length };
  });
}

/** Replay the selector against a case's changed-file list (no git needed). `opts.diffs` is the per-file
 *  unified diff `pick()` takes. This replay has no git base of its own — the cases are path lists — so a
 *  path with no diff stays on the code path. */
export function replay(changed, budgetMin = 15, opts = {}) {
  const tracked = changed.filter((f) => TRACKED.some((re) => re.test(f)));
  if (tracked.length) return { reason: "infra", tracked, selected: [] };
  const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
  const diffs = opts.diffs ?? {};
  const g = pick(changed, { diffs });
  // Docs tier: every file's own diff is comment-only. A file pick() did not prove (no diff, a non-JS
  // path, a tracked path already returned above) keeps the code path.
  if (changed.length && changed.every((f) => commentOnlyGroups(pick([f], { diffs })))) {
    return { reason: "docs", tracked: [], groups: [], oversize: [], overflow: [], spill: [],
      overBudgetRun: [], selected: [], skipped: [], unreachable: [], overBudget: [] };
  }
  const groups = [...g.keys()].map((n) => `test:${n}`)
    .filter((s) => scripts[s] && scripts[s].includes("run-playwright")).sort();
  const changedSpecs = changed.filter((f) => /^tests\/specs\/.+\.spec\.js$/.test(f));
  const imported = specsImporting(changed);
  const candidates = [...new Set([...changedSpecs, ...imported, ...specsOf(groups, scripts)])];
  /* THE SAME RANK THE GATE USES. This called fit() with no `rank` at all, so
     every candidate defaulted to 3 — "merely routed by a path rule" — while the
     real gate ranks 0 edited / 1 previously failed / 2 imports a changed helper
     / 3 routed (see select-specs.mjs main()). A harness that models a DIFFERENT
     selector is not evidence about the one that ships, and it is the reason
     every one of these five cases read "MISSED but NAMED": at rank 3 an
     over-budget spec can only ever be excluded. */
  const rank = (f) => changedSpecs.includes(f) ? 0 : imported.includes(f) ? 2 : 3;
  const cut = fit(candidates, budgetMin, { rank });
  return { reason: "matched", groups,
    // Oversize is a RUN, not a miss: an affected spec that will not fit the
    // budgeted shard gets one of its own. Counting it as "named" would score a
    // spec that actually executes as a miss.
    oversize: (cut.oversize || []).map((s) => s.file),
    // Overflow is a RUN too: a routed spec packed into an extra budgeted shard.
    overflow: (cut.overflow || []).flat().map((s) => s.file),
    // So is the spill leg (2026-10-07): overflow-full leftovers in `spill-<k>` jobs.
    spill: (cut.spill || []).map((s) => s.file),
    // The over-budget pool is a RUN as well (2026-10-04): a routed spec that
    // declares >= the gate's per-test timeout gets an `overbudget-<k>` job.
    overBudgetRun: (cut.overBudgetRun || []).map((s) => s.file),
    selected: prioritise(cut.selected, { changedSpecs, imported }).map((s) => s.file),
    skipped: cut.skipped.map((s) => s.file),
    // `unreachable` is the third NAMED bucket (a spec bigger than the whole
    // cap). It is still named in the selector's output, so recall must count
    // it as named — otherwise splitting the report reads as a new silence.
    unreachable: (cut.unreachable || []).map((s) => s.file),
    overBudget: cut.overBudgetSpecs.map((s) => s.file) };
}

export function recall(cases = CASES) {
  return cases.map((c) => {
    const r = replay(c.changed);
    const hit = r.selected.includes(c.catches) || (r.oversize || []).includes(c.catches)
      || (r.overflow || []).includes(c.catches) || (r.spill || []).includes(c.catches)
      || (r.overBudgetRun || []).includes(c.catches);
    // A case is "reported" when the selector either picked the catching spec or
    // said plainly that it could not help (infra) / could not afford it. Silence
    // is the only real failure: a selection that omits the spec with no word.
    const named = r.reason === "infra"
      || (r.skipped || []).includes(c.catches) || (r.overBudget || []).includes(c.catches)
      || (r.unreachable || []).includes(c.catches);
    const inOversize = (r.oversize || []).includes(c.catches);
    // WHICH bucket named it, not merely THAT one did. The three misses are not
    // one problem: an over-budget spec is excluded by a POLICY that a split or
    // a faster spec would lift, while an unreachable one is arithmetically
    // impossible for any budget — 25 tests against a 10-test cap. Lumping them
    // under one verdict string is what let this file's own footer attribute
    // all four misses to the `>=` policy, which was wrong for touch-steer.
    const why = (r.overBudget || []).includes(c.catches) ? "over budget (declares >= the per-test cap)"
      : (r.unreachable || []).includes(c.catches) ? "unreachable (more tests than the WHOLE cap)"
      : (r.skipped || []).includes(c.catches) ? "skipped (did not fit today)"
      : r.reason === "infra" ? "infra — the gates own it"
      : null;
    return { ...c, reason: r.reason, hit, named, oversize: inOversize, why,
             rank: r.selected.indexOf(c.catches), n: r.selected.length };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = recall();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(rows.concat(guardsRecall().map((r) => ({ ...r, kind: "guards" }))), null, 2)); process.exit(0); }
  const hits = rows.filter((r) => r.hit).length;
  console.log(`FAULTY-CHANGE RECALL: ${hits}/${rows.length} caught outright\n`);
  for (const r of rows) {
    const verdict = r.hit ? `CAUGHT (rank ${r.rank + 1} of ${r.n})`
      : r.reason === "infra" ? "reported as infra — gates own it"
      : r.named ? `MISSED but NAMED — ${r.why}`
      : "SILENTLY MISSED";
    console.log(`  ${r.hit ? "+" : r.named || r.reason === "infra" ? "~" : "x"} ${r.name}`);
    console.log(`      catches ${r.catches}  ->  ${verdict}`);
  }
  /* A RATCHET, NOT A TARGET. Before 2026-09-20 this printed 0/5 and exited 0,
     and it was scoring a selector the gate does not run (replay() passed no
     rank, so every candidate looked "merely routed"). Fixed, it catches 1 of 5
     outright.

     THE OTHER FOUR ARE NOT ONE PROBLEM, and this footer said they were until
     2026-09-22. Two remaining (terrain-over-road 1500 s, audio-smoke 180 s)
     are specs a PATH RULE routes that declare >= the gate's per-test budget,
     excluded by the deliberate `>=` policy in select-specs.mjs.
     props-over-road left that set on 2026-09-30 (one test per circuit at
     120 s). touch-steer.spec.js was excluded by ARITHMETIC (25 tests against
     a 10-test cap) and has since been split. Attributing every miss to the
     `>=` policy pointed the fix at the wrong knob, which is why the verdict
     line above now names the bucket for each row rather than listing all
     three.

     All remaining over-budget misses are real limits of the selected gate,
     and ones that should be read rather than buried under a routine line.

     2026-10-04: routed declared-slow specs run in the over-budget pool
     (select-specs.mjs MAX_OVER_BUDGET_SHARDS), so terrain-over-road and
     audio-smoke are CAUGHT and the floor rose 1 -> 5: every reproduction in
     CASES is now caught outright, and losing one is a regression.

     Raise this when the selector genuinely improves. Never lower it to make a
     red go away: below the floor means recall REGRESSED, which is the whole
     point of keeping five reproductions of faults that actually shipped. */
  const RECALL_FLOOR = 5;
  if (hits < RECALL_FLOOR) {
    console.log(`\nRECALL REGRESSED: ${hits}/${rows.length} caught, floor is ${RECALL_FLOOR}.`);
    console.log("A change made the selector worse at the faults it is known to catch.");
    process.exitCode = 1;
  }
  const guards = guardsRecall();
  console.log(`\nGUARDS (tooling-fast --changed) RECALL: ${guards.filter((r) => r.hit).length}/${guards.length}\n`);
  for (const r of guards) {
    console.log(`  ${r.hit ? "+" : "x"} ${r.name}`);
    console.log(`      catches ${r.catches}  ->  ${r.hit ? `SELECTED (${r.reason}, ${r.n} files)` : `MISSED (${r.reason}, ${r.n} files)`}`);
  }
  if (guards.some((r) => !r.hit)) {
    console.log("\nGUARDS RECALL REGRESSED: --changed no longer selects a unit test that caught a real regression.");
    process.exitCode = 1;
  }
  const silent = rows.filter((r) => !r.hit && !r.named && r.reason !== "infra");
  if (silent.length) {
    console.log(`\n${silent.length} SILENT MISS(ES) — the selector dropped a spec that caught a real`);
    console.log("regression, and said nothing. That is the failure mode this harness exists for.");
    process.exitCode = 1;
  }
}
