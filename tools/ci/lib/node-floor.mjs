// node-floor.mjs — what the node test floor IS: the tooling-fast file list, the always-on topical groups beside it,
// the committed timings and the CI shard split, and the one "plan-neutral data" predicate. Imported by tooling-fast.mjs
// (the runner), tooling-fast-select.mjs (`--changed`) and node-plan.mjs (CI's node plan); it imports none of them.
// @doc The floor's data: TOOLING_FAST_FILES, ALWAYS_ON_TOPICAL, topicalPool, timings, CI shard split, isPlanNeutralData.
// @section runner
//
// Before #7935 m6 these lived in tooling-fast.mjs and node-plan.mjs, which imported each other (node-plan read
// TOOLING_FAST_FILES, tooling-fast read ALWAYS_ON_TOPICAL) and stayed safe only because each read the other's export
// inside functions. A leaf module removes the cycle instead of documenting it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadGroups, filesOnly } from "../../gen/gen-test-groups.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const LOGDIR = path.join(ROOT, "artifacts/logs");

/** Always-on riders on the vm-a1 / vm-a2 / slow arms (ci.yml; on vm-b1 until
 *  2026-10-15 — pick-unit-slices SLICE_SCRIPTS says which arm runs which).
 *  Not guarded by `planned()` — but ~55 of their files also sit in tooling-fast (guards),
 *  so a PR billed them twice (docs/notes/CI-CAPACITY-2026-09-29.md). On a
 *  matched PR plan those tooling-fast files are dropped via run-group.mjs
 *  `--skip-tf`; onlyHere files and every deploy/Pages/nightly run stay. */
export const ALWAYS_ON_TOPICAL = Object.freeze([
  "test:net-unit",
  "test:service-worker",
  "test:lifecycle-unit",
  "test:state-unit",
  "test:agent-contract",
  "test:audio-unit",
  "test:garage-unit",
  "test:steering-unit",
  "test:desktop-unit",
  "test:mcp",
]);

/**
 * The file list, read from tests/groups.json's `toolingFast` at import time
 * (2026-10-26). It used to be a 1,512-line block generated INTO tooling-fast.mjs,
 * which made that file a merge-conflict hot spot (5 conflicts / 228 two-sided
 * merges in one week; docs/notes/TOOLING-CONSOLIDATION-2026-10-26.md): every
 * PR that added a unit test edited both groups.json and that file. The `//`
 * note entries (why a file earns its place) stay beside their file in
 * groups.json and are dropped here.
 * @type {readonly string[]}
 */
export const TOOLING_FAST_FILES = Object.freeze(filesOnly(loadGroups().toolingFast));

/* LONGEST FIRST (2026-09-25). The pool used to start files in LIST order, and
 * the list is ordered by when a file was added, so the ~30-60 s files (game-vm,
 * parts-distinct-mesh, car-mesh-anchors, session-entry-vm …) started wherever
 * they happened to sit — one of them starting last leaves the other workers
 * idle while it runs alone. Scheduling longest-processing-time first is the
 * textbook fix for that tail (Graham's LPT bound: within 4/3 of optimal).
 *
 * The durations come from the last full run on THIS box when there is one
 * (artifacts/logs/tooling-fast-timings.json, written at the end of every full
 * run) and otherwise from the committed tests/data/tooling-fast-timings.json,
 * which is what a fresh CI runner reads. A file with no recorded duration is
 * scheduled FIRST: an unmeasured file is the one that may be slow, and a few
 * fast files started early cost nothing. `--order=list` restores list order;
 * `--record` rewrites the committed table from this run. */
export const TIMINGS_FILE = path.join(ROOT, "tests/data/tooling-fast-timings.json");
export const LOCAL_TIMINGS_FILE = path.join(LOGDIR, "tooling-fast-timings.json");

/** { <repo-relative file>: ms } — local measurements override committed ones. */
export function loadTimings(files = [TIMINGS_FILE, LOCAL_TIMINGS_FILE]) {
  const out = {};
  for (const f of files) {
    try { Object.assign(out, JSON.parse(fs.readFileSync(f, "utf8")).ms || {}); } catch (_) { /* absent or unreadable: no hint */ }
  }
  return out;
}

/** One slow sample under parallel `--jobs` (contention) may not replace the table (#15415). */
export const TIMING_OUTLIER_FACTOR = 3;

/** Clamp a wall sample that blows past a trusted baseline (previous local or committed). */
export function capTimingSample(measuredMs, baselineMs, factor = TIMING_OUTLIER_FACTOR) {
  if (!(typeof measuredMs === "number" && measuredMs >= 0)) return measuredMs;
  if (!(typeof baselineMs === "number" && baselineMs > 0)) return measuredMs;
  return measuredMs <= baselineMs * factor ? measuredMs : baselineMs;
}

/** Merge passing-file durations into a timing table; outliers stay at the baseline. */
export function mergeMeasuredTimings(prevMs, measured, committedMs = {}) {
  const out = { ...prevMs };
  for (const [file, raw] of Object.entries(measured)) {
    const rounded = Math.round(Number(raw) / 10) * 10;
    const baseline = typeof prevMs[file] === "number" ? prevMs[file]
      : (typeof committedMs[file] === "number" ? committedMs[file] : null);
    out[file] = baseline == null ? rounded : capTimingSample(rounded, baseline);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** CI tooling-fast shards: ci.yml guards-a..d run --shard=1/4 .. 4/4 (BUILD-HUNT B2, 2026-10-24). */
export const CI_SHARDS = 4;

/** Which CI tooling-fast shards (1/4 .. 4/4, ci.yml guards-a/b/c/d) touch any of `files`. */
export function shardsCoveringFiles(files, allFiles = TOOLING_FAST_FILES, shardCount = CI_SHARDS) {
  const want = new Set(files);
  const out = [];
  for (let i = 1; i <= shardCount; i++) {
    const spec = `${i}/${shardCount}`;
    if (ciShardFiles(allFiles, spec).some((f) => want.has(f))) out.push(spec);
  }
  return out;
}

/** The always-on topical groups' files that are NOT in the floor: `--changed`
 *  may select them (edit loop), the full run never does (CI runs their groups). */
export function topicalPool(groups = loadGroups().groups, floor = TOOLING_FAST_FILES) {
  const tf = new Set(floor);
  const out = new Set();
  for (const g of ALWAYS_ON_TOPICAL) for (const f of groups[g]?.files || []) if (!tf.has(f)) out.add(f);
  return [...out].sort();
}

export const RATCHET_FRAGMENT = /^tests\/data\/ratchets\.d\/[^/]+\.json$/;
/** tests/data paths that are NOT an infra change for a planner: a per-branch ratchet fragment (read only by the
 *  ratchet tests, which `--changed` selects through the fragment's pins) and the generated impact map (checked by
 *  `gen:check`). ONE predicate for guardsScope (tooling-fast-select.mjs) and node-plan.mjs's TRACKED filter: node-plan ran every VM
 *  script for a fragment on 80 of 237 merged PRs while guards already narrowed on it (lens 11 N4, 2026-12-03). */
export const isPlanNeutralData = (f) => {
  const norm = String(f).replace(/\\/g, "/");
  return RATCHET_FRAGMENT.test(norm) || norm === "tests/data/impact-map.json";
};
/** Split a file list across CI jobs (`--shard=1/2`).
 *
 *  Without `timings` the split is a stride (idx % n): cheap, but blind to cost. On 2026-10-20 the stride gave shard
 *  1/2 about 1407 s of recorded work and shard 2/2 about 770 s (1.8x), with the two slowest files (flyby-shots 217 s,
 *  real-replay-vm 186 s) in the same half; "Structural guards (tooling A)" ran 11.9 min against its 12 min cap and was
 *  cancelled twice that night (Pages #3864, #3230's run), while tooling B finished in 8.4 min.
 *
 *  With `timings` ({ file: ms }, the COMMITTED table) the files are packed longest first onto the least-loaded shard
 *  (Graham's LPT, the rule the runner and select-specs already use), unmeasured files costed at the table's median,
 *  ties broken by list order, so every shard computes the same plan from the same inputs. Pass the committed table
 *  only (`ciShardFiles`): a local measurement would make this box's split differ from CI's. Equal costs give the old
 *  stride. Each shard keeps list order. */
export function applyFileShard(files, spec, timings) {
  if (!spec) return files;
  const m = /^(\d+)\/(\d+)$/.exec(String(spec));
  if (!m) throw new Error(`bad --shard=${spec} (want i/n)`);
  const i = Number(m[1]), n = Number(m[2]);
  if (n < 1 || i < 1 || i > n) throw new Error(`bad --shard=${spec}`);
  const known = Object.values(timings || {}).filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!known.length) return files.filter((_, idx) => idx % n === i - 1);
  const fallback = known[known.length >> 1];
  const cost = (f) => { const v = timings[path.isAbsolute(f) ? path.relative(ROOT, f) : f]; return typeof v === "number" ? v : fallback; };
  const order = files.map((f, idx) => ({ idx, ms: cost(f) })).sort((a, b) => (b.ms - a.ms) || (a.idx - b.idx));
  const load = new Array(n).fill(0), owner = new Array(files.length);
  for (const x of order) {
    let k = 0;
    for (let j = 1; j < n; j++) if (load[j] < load[k]) k = j;
    load[k] += x.ms; owner[x.idx] = k;
  }
  return files.filter((_, idx) => owner[idx] === i - 1);
}

/** The CI split: applyFileShard with the committed timings table and nothing else. */
export function ciShardFiles(files, spec) {
  return applyFileShard(files, spec, loadTimings([TIMINGS_FILE]));
}
