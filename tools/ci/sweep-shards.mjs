#!/usr/bin/env node
/** @doc Deterministic measured-time packing for the geometry sweep CI matrix.
 *
 * Assign geometry sweep files to balanced CI shards.
 *
 * The old planner split package.json's test:sweeps list by count.  That put
 * several 90–190 second fleet checks on the same shard while other shards
 * finished almost immediately.  This planner uses bounded, measured file
 * weights and deterministic LPT packing.  Unknown files get a conservative
 * fallback so adding a suite cannot silently make one shard enormous.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { groupFiles, loadGroups } from "../gen/gen-test-groups.mjs";

const SWEEP_TIMINGS_SEC = Object.freeze({
  "tests/unit/baked-model-road-guard.test.mjs": 8.121,
  "tests/unit/bank-normal.test.mjs": 2.671,
  "tests/unit/barrier-runoff-jumps.test.mjs": 67.314,
  "tests/unit/build-steps.test.mjs": 25.081,
  "tests/unit/build-worker.test.mjs": 27.821,
  "tests/unit/car-front-wing-width.test.mjs": 21.204,
  "tests/unit/chunked-surface-ids.test.mjs": 156.036,
  "tests/unit/coplanar-faces.test.mjs": 162.380,
  "tests/unit/corner-frames-roster.test.mjs": 46.982,
  "tests/unit/debris-hazard-hint.test.mjs": 13.798,
  "tests/unit/drape-normal-unit.test.mjs": 40.754,
  "tests/unit/driving-line-opts.test.mjs": 0.184,
  "tests/unit/driving-line.test.mjs": 0.193,
  "tests/unit/elevation-smoothness.test.mjs": 17.356,
  "tests/unit/facade-surface.test.mjs": 10.770,
  "tests/unit/fence-board-limit.test.mjs": 53.956,
  "tests/unit/festive-lights.test.mjs": 162.400,
  "tests/unit/footprint-rejected-baseline.test.mjs": 42.637,
  "tests/unit/grid-boxes.test.mjs": 30.667,
  "tests/unit/ground-fallback-baseline.test.mjs": 41.805,
  "tests/unit/kerb-berm-surface.test.mjs": 8.508,
  "tests/unit/kerb-coverage.test.mjs": 40.614,
  "tests/unit/kerb-stripes.test.mjs": 4.785,
  "tests/unit/lamp-fixture-anchor.test.mjs": 70.026,
  "tests/unit/lamp-mast-placement.test.mjs": 7.378,
  "tests/unit/lamp-posts-all-round.test.mjs": 80.012,
  "tests/unit/lod-census.test.mjs": 38.934,
  "tests/unit/pit-complex.test.mjs": 104.110,
  "tests/unit/pit-own-building.test.mjs": 3.449,
  "tests/unit/pit-signs.test.mjs": 97.555,
  "tests/unit/prop-clipping.test.mjs": 98.592,
  "tests/unit/props-hi-detail.test.mjs": 6.003,
  "tests/unit/props-over-road.test.mjs": 94.157,
  "tests/unit/props-tri-ratchet.test.mjs": 94.673,
  "tests/unit/road-under-floor.test.mjs": 86.528,
  "tests/unit/scenery-ground-audit.test.mjs": 190.124,
  "tests/unit/scenery-grounding.test.mjs": 107.780,
  "tests/unit/scenery-seats.test.mjs": 17.578,
  "tests/unit/shared-track-foundation-characterization.test.cjs": 88.373,
  "tests/unit/spline-project-height.test.mjs": 2.548,
  "tests/unit/stand-curve-gap-fleet.test.mjs": 30.542,
  "tests/unit/street-edge-wraps.test.mjs": 6.020,
  "tests/unit/terrain-over-road-fleet.test.mjs": 147.179,
  "tests/unit/track-build-vm-release.test.mjs": 11.735,
  "tests/unit/track-detail.test.mjs": 13.501,
  "tests/unit/track-line-circuits.test.mjs": 55.004,
  "tests/unit/track-themes-build.test.mjs": 164.288,
  "tests/unit/track-validate-fleet.test.mjs": 14.123,
  "tests/unit/water-local-level.test.mjs": 3.154,
});

// #13906: the 20 suites added after the first table are local solo wall times (node --test, one file,
// 2026-12-19; calibration suites ran 0.62-1.41x their CI figure, mean ~0.97, so unscaled).
// Fallback weight: the median of the first table's measured suite totals. sweep-shards.test.mjs fails a
// committed test:sweeps suite with no entry, so this only weighs a suite between its addition and that
// test (a local run, or a caller's own `timings`); it keeps one shard from swallowing it meanwhile.
const UNKNOWN_SWEEP_SEC = 27.821;

/** One suite's measured seconds, or the fallback weight for an unmeasured one. */
export const sweepSeconds = (file) => Number(SWEEP_TIMINGS_SEC[file]) || UNKNOWN_SWEEP_SEC;

export function planSweepShards(files, { shards = 4, timings = SWEEP_TIMINGS_SEC } = {}) {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`invalid shard count: ${shards}`);
  const names = [...files].map(String);
  if (!names.length) throw new Error("test:sweeps names ZERO suites");
  if (new Set(names).size !== names.length) throw new Error("test:sweeps contains duplicate suites");
  const bins = Array.from({ length: shards }, () => ({ seconds: 0, files: [] }));
  const weighted = names.map((file, index) => ({ file, index, seconds: Number(timings[file]) || UNKNOWN_SWEEP_SEC }));
  weighted.sort((a, b) => b.seconds - a.seconds || a.index - b.index);
  for (const item of weighted) {
    const bin = bins.reduce((best, candidate) => candidate.seconds < best.seconds ? candidate : best);
    bin.files.push(item.file);
    bin.seconds += item.seconds;
  }
  return bins.map((bin) => ({
    seconds: Math.round(bin.seconds * 1000) / 1000,
    files: bin.files.sort((a, b) => names.indexOf(a) - names.indexOf(b)),
  }));
}

/** test:sweeps' suites, from tests/groups.json (package.json's line is a wrapper since #5427). */
export function sweepFiles(groupsPath = "tests/groups.json") {
  return groupFiles("test:sweeps", loadGroups(groupsPath));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const valueAfter = (flag, fallback) => {
    const i = args.indexOf(flag);
    return i >= 0 ? (args[i + 1] || fallback) : fallback;
  };
  const shard = Number(valueAfter("--shard", 0));
  const shards = Number(valueAfter("--shards", 4));
  const files = sweepFiles(valueAfter("--groups", "tests/groups.json"));
  const plan = planSweepShards(files, { shards });
  if (!Number.isInteger(shard) || shard < 1 || shard > plan.length) {
    console.error(`--shard must be between 1 and ${plan.length}`);
    process.exit(2);
  }
  const chosen = plan[shard - 1];
  if (args.includes("--json")) console.log(JSON.stringify({ shard, shards, ...chosen }));
  else {
    console.log(`--- suite shard ${shard}of${shards}: ${chosen.files.length}/${files.length} suites (~${chosen.seconds}s) ---`);
    for (const file of chosen.files) console.log(file);
    console.log("--------------------");
  }
}
