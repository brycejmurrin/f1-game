#!/usr/bin/env node
/**
 * @doc Which Pure-node CI matrix slices a diff needs (fail-safe → all).
 * @section runner
 *
 * pick-unit-slices.mjs — path → {guards, vm-a1, vm-a2, vm-b1, vm-b2, page-a, page-b, slow,
 * driving-model} for the ci.yml node matrix (six slices since 2026-09-30) +
 * driving-model. Complements tools/ci/node-plan.mjs: this tool picks WHICH
 * runners to spin; node-plan skips scripts inside a spun runner.
 *
 * FAIL SAFE, NEVER FAIL OPEN: a path no rule claims selects EVERY slice.
 * A test-file edit selects the slice that owns that file (from groups.json).
 * Error / unknown / ambiguity → all slices.
 *
 *   node tools/ci/pick-unit-slices.mjs                 # vs deploy merge-base
 *   node tools/ci/pick-unit-slices.mjs --since HEAD~3
 *   node tools/ci/pick-unit-slices.mjs js/circuits/scenery/monaco.js
 *   node tools/ci/pick-unit-slices.mjs --json
 *   node tools/ci/pick-unit-slices.mjs --all --github-output
 *   node tools/ci/pick-unit-slices.mjs --since <base> --needed-only --github-output   # a pull request: needed rows only
 *   node tools/ci/pick-unit-slices.mjs --costs
 *   node tools/ci/pick-unit-slices.mjs --draft-circuits --since <base> --github-output   # a draft's per-circuit checks
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DRAFT_CIRCUIT_SUITES, GEOMETRY_PATHS } from "./geometry-paths.mjs";
import { DEPLOY_BRANCH } from "./pick-tests.mjs";
import { circuitsOf, circuitsTouched, select } from "./select-specs.mjs";
import { ADAPTED, ADAPTED_RUNNER, TWINNED, adaptedPageGroupFor, isAdapted } from "./twinned-specs.mjs";
import { guardsScope, testsPinning } from "./tooling-fast-select.mjs";
import { ALWAYS_ON_TOPICAL, TOOLING_FAST_FILES } from "./lib/node-floor.mjs";
import { changedPaths, changedWithUntracked, resolveDeployBase, noDeployBaseMessage } from "../lib/changed-files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Ordered slice ids — match ci.yml matrix.slice + driving-model job. */
export const SLICES = [
  "guards",
  "vm-a1", "vm-a2",
  "vm-b1", "vm-b2", "vm-b3",
  "page-a", "page-b", "slow",
  "driving-model",
];

/** Node matrix ids only (ci.yml strategy.matrix via unit-plan). */
export const NODE_SLICES = ["vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3", "page-a", "page-b", "slow"];

/**
 * Measured / expected p50 job durations (seconds). Used only for --costs /
 * savings estimates — never for selection. Re-measured 2026-12-19 (#13678)
 * from job start→end times (setup included) of the 40 newest green ci.yml
 * runs (12-24 samples per node row; a row that ran under 40 s was an
 * unneeded or reused row and is left out). guards is the slowest p50 of the
 * four Structural guards shards (tooling A). The vm-b rows are the projection
 * for the #13678 re-cut of tests/groups.json game-vm-b1/b2/b3: measured
 * 546 / 347 / 339 s before it, with ~150 s of vm-b1's per-file TAP medians
 * (pit-wall-trace-vm to b3; race-flow-fixes-vm, real-replay-broadcast,
 * episode-transients to b2) moved. Moving work means repartitioning the
 * game-vm-b / node-slow groups in tests/groups.json, not this table. Keep this
 * table current when a full deploy train changes runner images or test
 * composition; queue and setup time still need to be measured separately
 * before moving ownership.
 */
export const SLICE_COST_P50_SEC = {
  guards: 338,
  "vm-a1": 286,
  "vm-a2": 141,
  "vm-b1": 400,
  "vm-b2": 415,
  "vm-b3": 420,
  "page-a": 196,
  "page-b": 80,
  slow: 377,
  "driving-model": 125,
};

/** Which npm scripts / groups.json keys feed each slice. MIRRORS the case
 *  arms of ci.yml's "Pure-node unit suites" step; pick-unit-slices.test.mjs
 *  pins the two together (the ten riders sat under vm-b2 here while ci.yml
 *  ran them on vm-b1 until 2026-10-15 — a js/audio diff selected the wrong
 *  runner and nothing said so). */
export const SLICE_SCRIPTS = {
  guards: ["test:guards"],
  // Both shards run the same script with APEX_CIRCUIT_SHARD=i/2. The ten
  // former `fast`-slice riders are spread over the three light rows by their
  // measured medians (2026-10-15): the two heaviest beside the two shards,
  // the seconds-long five beside node-slow.
  "vm-a1": ["test:game-vm-a", "test:net-unit", "test:audio-unit", "test:state-unit", "test:desktop-unit"],
  "vm-a2": ["test:game-vm-a", "test:garage-unit"],
  "vm-b1": ["test:game-vm-b1"],
  "vm-b2": ["test:game-vm-b2"],
  "vm-b3": ["test:game-vm-b3"],
  "page-a": ["test:vm-page-a"],
  "page-b": ["test:vm-page-b"],
  slow: ["test:node-slow", "test:steering-unit", "test:mcp", "test:service-worker", "test:lifecycle-unit", "test:agent-contract"],
  "driving-model": [], // browser job: tests/specs/physics-characterization.spec.js
};

/** F4 of #3117 (2026-11-24): two `slow` riders that move to `page-a` when the matrix schedules BOTH rows. Measured
 *  over 12 TAP logs (CI runs 45343830706, 45342162725, 45338161773, 45334736061): the `slow` step had a 425 s median
 *  and these two were 61 s and 47 s of it, while page-a's job p50 was 64 s. `slow` stays their home in SLICE_SCRIPTS
 *  (routing, the ci.yml `npm run` lines, gateNodeSuites): a diff that schedules `slow` without `page-a` (sw.js) runs
 *  them there as before, and exactly one of the two rows runs them whenever `slow` is scheduled. */
export const PAGE_A_GUESTS = ["test:mcp", "test:service-worker"];

/** true when the matrix rows (select's `slices` output: `{slice, needed}`) schedule both `page-a` and `slow`. */
export function guestsOnPageA(rows) {
  const on = (s) => Array.isArray(rows) && rows.some((r) => r && r.slice === s && r.needed !== "false");
  return on("page-a") && on("slow");
}

/** Elevation twin → both circuit shards. */
const VM_A = ["vm-a1", "vm-a2"];
/** game-vm-b partitions (the VM twins of the browser specs). */
const VM_B = ["vm-b1", "vm-b2", "vm-b3"];
/** Former page-slow packed pair. */
const PAGE_SLOW = ["page-a", "page-b", "slow"];
/** Where each rider lives now (2026-10-15); RULES name a rider by its row. */
const NET_AUDIO_STATE = "vm-a1";   // net-unit, audio-unit, state-unit, desktop-unit
const GARAGE = "vm-a2";            // garage-unit
const STEERING_MCP_SW = "slow";    // steering-unit, mcp, service-worker, lifecycle-unit, agent-contract

/** Build test-file → slice ownership from groups.json (source of truth). */
export function testFileOwners(groupsJson = null) {
  const g = groupsJson || JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"));
  const owners = new Map();
  for (const [slice, scripts] of Object.entries(SLICE_SCRIPTS)) {
    for (const script of scripts) {
      const entry = g.groups?.[script];
      const files = entry?.files || [];
      for (const f of files) {
        if (!owners.has(f)) owners.set(f, new Set());
        owners.get(f).add(slice);
      }
    }
  }
  return owners;
}

/**
 * [matcher, slices, why] — first-match does NOT stop; every matching rule
 * contributes (union), same as pick-tests.mjs. Order is documentation only.
 */
export const RULES = [
  [/^\.github\/workflows\//, SLICES, "workflow edit: run the whole node gate"],
  [/^\.github\/actions\//, SLICES, "reusable action edit: run the whole node gate"],

  [/^js\/circuits\//, ["guards", ...VM_A], "circuit/scenery data: structural + elevation twin"],
  // The engine writes car state too (surface grip, kerb mesh), so the car-fields twin (vm-b3) is owed: train #13799
  // went red on car-fields-lifetimes-vm from a surface.js/mesh.js car whose PR never ran vm-b3.
  [/^js\/track\//, ["guards", ...VM_A, ...VM_B, STEERING_MCP_SW], "track engine: structural + elevation twin + car-fields twins + agent-contract / sw riders (slow)"],
  [/^tools\/track\/.*\.json$/, ["guards", ...VM_A], "sweep baselines: structural + elevation twin"],
  [/^tools\/track\/.*\.(mjs|cjs|js|sh)$/, ["guards", ...VM_A, ...VM_B], "track CLI / builders: both VM slices"],
  [/^tools\/track\//, ["guards", ...VM_A], "other tools/track/ paths: structural + elevation"],
  [/^tools\/lib\//, ["guards", ...VM_A, ...VM_B], "build/harness: both VM slices"],
  [/^tools\/manifest\.cjs$/, ["guards", ...VM_A, ...VM_B], "TRACK_VM load list"],

  [/^js\/game\.js$/, ["guards", ...VM_A, ...VM_B, ...PAGE_SLOW, "driving-model"], "the loop: every VM twin and rider boots it"],
  [/^js\/physics\//, ["guards", ...VM_B, "driving-model", ...VM_A, STEERING_MCP_SW], "driving model numbers; riders reading js/physics/ (vm-a, slow)"],
  [/^js\/race\//, ["guards", ...VM_B, ...VM_A, STEERING_MCP_SW], "session / pit / race-control; riders reading js/race/ (vm-a, slow)"],

  [/^js\/car\//, ["guards", ...PAGE_SLOW, ...VM_B, ...VM_A], "car mesh (car-fields twin) + garage-unit rasters (vm-a2) + state / audio riders (vm-a1)"],
  [/^js\/garage\//, ["guards", ...VM_B, ...VM_A, STEERING_MCP_SW], "garage-unit (vm-a2) + pit complex in fleet + session twins + steering / backup riders (slow)"],
  [/^js\/audio\//, ["guards", NET_AUDIO_STATE, STEERING_MCP_SW], "audio-unit (vm-a1) + lifecycle / steering riders (slow)"],
  [/^js\/input\//, ["guards", ...VM_B, STEERING_MCP_SW, NET_AUDIO_STATE], "steering-unit (slow) + phone-pad / input-ghost twins + net / state riders (vm-a1)"],
  [/^js\/net\//, ["guards", ...VM_B, NET_AUDIO_STATE, STEERING_MCP_SW], "net-unit (vm-a1) + netplay / seed-sync twins + lifecycle / phone-input riders (slow)"],
  [/^sw\.js$|^manifest\.json$/, ["guards", STEERING_MCP_SW], "service-worker (slow)"],
  [/^worker\//, ["guards", NET_AUDIO_STATE], "rendezvous Durable Object: net-unit's rendezvous-worker (vm-a1)"],

  [/^js\/render\//, ["guards", ...VM_A, STEERING_MCP_SW], "renderer: gfx is macos; riders reading js/render/ (vm-a, slow)"],
  [/^js\/lighting\//, ["guards", GARAGE, STEERING_MCP_SW], "lighting: targeted sweeps elsewhere; garage-unit (vm-a2) + xr rider (slow) read it"],
  [/^js\/ui\//, ["guards", ...VM_B, ...VM_A, STEERING_MCP_SW], "state-unit (vm-a1), steering opts (slow), agent-view / hud twins (vm-b)"],
  [/^js\/camera\//, ["guards", ...PAGE_SLOW, ...VM_B, ...VM_A], "flyby fleet in node-slow + cam-avoid twin + state / garage riders (vm-a)"],
  [/^js\/agent\//, ["guards", ...VM_B, STEERING_MCP_SW, NET_AUDIO_STATE], "agent-contract (slow) + agent-view-vm + state riders (vm-a1)"],
  [/^js\/core\//, ["guards", ...VM_A, ...VM_B, ...PAGE_SLOW], "shared floor every VM and rider boots"],
  [/^js\/data\//, ["guards", ...VM_B, ...VM_A, STEERING_MCP_SW], "hub / legends (state-unit) / settings-defaults (steering-unit)"],
  [/^js\/perf\//, ["guards", ...VM_B, ...VM_A, STEERING_MCP_SW], "quality / overlays (state-unit) + garage / fire-tv riders (vm-a2, slow)"],
  [/^js\/fx\//, ["guards", NET_AUDIO_STATE], "visual-only; a state rider reads it (vm-a1)"],
  [/^js\/career\//, ["guards", ...VM_B, NET_AUDIO_STATE, STEERING_MCP_SW], "career state (state-unit, vm-a1) + session twins + backup / key-bind riders (slow)"],
  [/^js\/xr\//, ["guards", STEERING_MCP_SW], "xr-phase0 / xr-opts in steering-unit (slow)"],

  // ROUTED 2026-12-04 (lens 11 N5): these had no row, so one of them sent the whole matrix to every slice (30 of 237
  // merged PRs, 21 of 51 trains). Each row is the union of the slices whose unit files READ the path (grep of
  // tests/unit + tests/helpers against tests/groups.json ownership; pick-unit-slices.test.mjs re-derives it).
  [/^js\/roster\.js$/, ["guards", ...VM_A, ...VM_B], "generated from tools/manifest.cjs (gen-shell): its source's route"],
  [/^js\/editor\//, ["guards", ...VM_A, ...VM_B, STEERING_MCP_SW], "track designer: floor tests, track-codec / lobby-settings (vm-a1), service-worker precache (slow); its boot half is evaluated by every VM twin"],
  [/^js\/learn-drills\//, ["guards", ...VM_B], "drill VM twins (game-vm-b) + floor drill tests"],
  [/^js\/workers\//, ["guards"], "decode worker: floor tests only"],
  [/^js\/overlay\//, ["guards", NET_AUDIO_STATE, ...VM_B], "overlay feed / publisher / render (state-unit, vm-a1) + real-replay-broadcast (vm-b)"],
  [/^js\/share\//, ["guards", NET_AUDIO_STATE], "share cards / daily challenge (state-unit, vm-a1)"],
  [/^controller\.html$/, ["guards", NET_AUDIO_STATE, STEERING_MCP_SW], "phone pad page: net / desktop riders (vm-a1), phone-pad / service-worker / steering riders (slow)"],
  [/^\.githooks\//, ["guards"], "git hooks: floor tests only (pre-commit-guards, bash-guard, merge-gate)"],
  [/^\.github\/labels\.json$/, ["guards"], "label table: floor tests only (issue-labels, merge-gate, flake-tally)"],

  [/^css\//, ["guards"], "layout lint lives in guards/tooling-fast"],
  [/^index\.html$/, ["guards"], "shell ids / load order"],
  [/^assets\//, ["guards"], "pack licence / load"],
  [/^types\//, ["guards"], "game-ctx surface"],

  [/^tools\/ci\//, ["guards"], "CI tools: structural contracts"],
  [/^tools\/check\//, ["guards"], "lint / ratchet tools"],
  [/^tools\/gen\//, ["guards"], "generators"],
  [/^tools\//, ["guards"], "other tools: structural"],
  [/^docs\/|^\.claude\/|^\.cursor\/|^\.codex\/|\.md$/, ["guards"], "prose: docs-guards / structural"],
  [/^tests\/helpers\//, ["guards", ...VM_A, ...VM_B, ...PAGE_SLOW], "helpers feed many twins"],
  [/^tests\/specs\/physics-characterization\.spec\.js$/, ["driving-model"], "the characterization job"],
  [/^tests\/specs\//, ["guards"], "browser specs: selected job covers them; guards for taxonomy"],
  [/^tests\/data\/physics-baseline\.json$/, ["guards", "driving-model"], "the baseline is a Chromium measurement: its spec must run on the head that changes it (#3037)"],
  [/^tests\/data\//, ["guards"], "ratchets / timings / baselines"],
  [/^tests\/groups\.json$/, ["guards"], "group membership is a structural contract"],
  [/^tests\/unit\//, [], "handled in pick()"],
];

/** The changed paths a run is measured over. Explicit paths win; `--since REF` diffs that ref; otherwise the diff is
 *  against the deploy merge-base INCLUDING untracked files. When no base resolves this THROWS (main() turns it into a
 *  loud fail-safe → every slice): it used to fall back to `HEAD`, which read the last commit's diff as the branch's
 *  (hunt #7147 finding 3; tools/lib/changed-files.mjs says callers must refuse). `deps` is injectable for tests. */
export function changedFiles(argv, deps = {}) {
  const base = deps.resolveBase || ((b) => resolveDeployBase(b, { cwd: ROOT }));
  const since = argv.indexOf("--since");
  const explicit = argv.filter((a, n) => !a.startsWith("--") && !(since >= 0 && n === since + 1));
  if (explicit.length) return explicit;
  if (since >= 0 && argv[since + 1]) return (deps.changedPaths || changedPaths)([argv[since + 1]]);   // rename SOURCES too (ledger M36)
  const b = base(DEPLOY_BRANCH);
  if (!b) throw new Error(noDeployBaseMessage(DEPLOY_BRANCH, "pick-unit-slices"));
  return (deps.changedWithUntracked || changedWithUntracked)(b.sha);
}

const UNIT_TEST_FILE = /\.test\.(mjs|cjs|js)$/;

/** Every file under tests/unit/ (repo-relative), skipping fixture trees' contents only by extension. */
function unitSources(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(mjs|cjs|js)$/.test(e.name)) out.push(rel);
    }
  };
  walk("tests/unit");
  return out;
}

/** The unit TESTS that (transitively) load a non-test file under tests/unit/ (a helper such as fake-audio-vm.cjs),
 *  found by its basename in their source. Empty when nothing loads it. Hunt #7147 finding 2: a helper fell into
 *  `unit-new → [guards]`, so the node slices that consume it never ran. */
export function helperConsumers(helper, root = ROOT) {
  const files = unitSources(root);
  const text = new Map(files.map((f) => [f, fs.readFileSync(path.join(root, f), "utf8")]));
  const seen = new Set([helper]);
  const queue = [helper];
  const tests = new Set();
  while (queue.length) {
    const cur = queue.pop();
    const name = path.posix.basename(cur);
    for (const f of files) {
      if (seen.has(f) || !text.get(f).includes(name)) continue;
      seen.add(f);
      if (UNIT_TEST_FILE.test(f)) tests.add(f);
      else queue.push(f);
    }
  }
  return [...tests];
}

/** Unit files that live only in tooling-fast / sweeps — not a CI node slice. */
function classifyUnitFile(f, owners, groupsJson = null) {
  if (owners.has(f)) return { kind: "slice", slices: [...owners.get(f)] };
  const g = groupsJson || JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"));
  const sweepsFiles = new Set(g.groups?.["test:sweeps"]?.files || []);
  const sweepsParts = new Set(g.groups?.["test:sweeps-parts"]?.files || []);
  if (sweepsFiles.has(f) || sweepsParts.has(f)) {
    return { kind: "sweeps", slices: ["guards"] };
  }
  const tf = new Set(g.toolingFast?.filter((x) => typeof x === "string" && !x.startsWith("//")) || []);
  if (tf.has(f)) return { kind: "tooling-fast", slices: ["guards"] };
  return { kind: "unit-new", slices: ["guards"] };
}

/** The SOURCE an ADAPTED spec asserts (ledger L9, 2026-10-09). select-specs
 *  drops an ADAPTED spec's browser copy as VM-covered, and vm-page is the only
 *  place it runs, so an edit to what it reads must spin `page` too or the spec
 *  runs nowhere on the PR (the Pages train then goes red). Circuit data: any
 *  circuit an ADAPTED spec builds (circuitsOf the runner); circuit SCENERY:
 *  only the circuits whose *-foundation spec is ADAPTED (a scenery edit cannot
 *  move a lap-distance or wall-scrub read). Unknown .js under js/circuits ->
 *  page (fail safe). Returns the reason, or "" when no rule applies. */
const PAGE_SOURCES = [
  /^js\/race\/pit-lane\.js$/, /^js\/race\/race-control\.js$/,
  // 15-F1 (2026-10-10): the other files the ADAPTED specs assert. The VM boots the
  // whole manifest, so these are the ones a spec reads by name: logging.spec ->
  // core/log.js; track-project-hints.test -> spline.js; pit-lane.spec -> pit.js / line.js /
  // space.js; physics-fixes + autopilot -> js/physics/**; agent-drive-bench -> js/agent/**.
  /^js\/core\/log\.js$/, /^js\/track\/core\/(space|spline|pit|line)\.js$/,
  /^js\/physics\//, /^js\/agent\//,
];
function adaptedSourceWhy(f) {
  if (PAGE_SOURCES.some((re) => re.test(f))) return `source of an ADAPTED spec (vm-page runs it): ${f}`;
  if (!/^js\/circuits\/.+\.js$/.test(f)) return "";
  const m = /^js\/circuits\/(scenery\/)?([^/]+)\.js$/.exec(f);
  if (!m) return `unclassified circuits path, fail safe: ${f}`;
  const id = m[2];
  if (m[1]) {
    const foundation = Object.keys(ADAPTED).map((s) => /^tests\/specs\/(.+)-foundation\.spec\.js$/.exec(s)?.[1]?.replace(/-/g, "_"));
    return foundation.includes(id) ? `scenery of ${id}, whose foundation spec is ADAPTED (vm-page runs it)` : "";
  }
  const built = circuitsOf(ADAPTED_RUNNER);
  return built === null || built.has(id) ? `circuit ${id} is built by an ADAPTED spec (vm-page runs it)` : "";
}

/** THE CHARACTERIZATION'S INPUTS (2026-11-10). Both copies of the physics
 *  characterization — the VM twin (tests/unit/physics-characterization-vm.test.mjs,
 *  on whichever slice groups.json gives it) and the browser spec (the
 *  driving-model job) — race a circuit, so the circuit's def and scenery, the
 *  track engine that builds it and the car parts that set its numbers move the
 *  baseline. Before, a js/circuits/monza.js or js/track/tracks.js diff ran
 *  neither copy and js/car/parts.js skipped driving-model. The raced circuits
 *  are read from the two files (circuitsOf, helpers followed), not hardcoded;
 *  an unreadable file or a whole-roster walk counts every circuit (fail safe). */
export const CHARACTERIZATION = {
  vm: "tests/unit/physics-characterization-vm.test.mjs",
  spec: "tests/specs/physics-characterization.spec.js",
};
const CHARACTERIZATION_ENGINE = [/^js\/track\/tracks\.js$/, /^js\/track\/core\//, /^js\/car\/parts\.js$/];
export function characterizationCircuits(copy = undefined) {
  // copy "vm" | "spec": the circuits that one copy races (#13156: the VM twin races monaco and zandvoort too, the
  // browser spec only monza); no copy: their union. null = unknown → every circuit.
  const ids = new Set();
  for (const f of copy ? [CHARACTERIZATION[copy]] : Object.values(CHARACTERIZATION)) {
    const sub = circuitsOf(f);
    if (sub === null || sub.size === 0) return null;   // unknown → every circuit
    for (const id of sub) ids.add(id);
  }
  return ids;
}
function characterizationWhy(f, raced, copy) {
  if (CHARACTERIZATION_ENGINE.some((re) => re.test(f))) return `physics characterization input: ${f}`;
  const m = /^js\/circuits\/(?:scenery\/)?([^/]+)\.js$/.exec(f);
  if (!m) return "";
  return raced === null || raced.has(m[1]) ? `circuit ${m[1]} is raced by the physics characterization (${copy})` : "";
}

/** THE BROWSER PLAN'S HALF OF THE SUBSTITUTION (#5241 G3). select-specs drops a twinned spec from the browser legs
 *  because "its VM twin runs on the node gate"; nothing checked that the node gate was going to. RULES above route by
 *  PATH, the browser plan routes by GROUP, and the two disagree: a js/ui diff routes the boot group, whose
 *  logging.spec.js is ADAPTED (page-a), while the js/ui rule spins no page slice. Measured on the 20 merged PRs before
 *  e808230 (tests/data/gate-sample-2026-11-09.json): 11 had a dropped twin whose host slice was not picked, so the
 *  spec ran in neither place. The specs select() reports as coveredByVmTwin for this diff: */
export function droppedTwins(files, ref = undefined) {
  if (!files.length) return [];
  const rows = select(ref, undefined, { files }).coveredByVmTwin || [];
  // A CIRCUIT-SCOPED diff (every path is one circuit's data/scenery) owes only the twins that BUILD a touched circuit:
  // the rest cannot see the diff, and neither could the spec they replay. node-plan applies the same rule per script
  // (`no file builds <id>`), so without it this tool spun a runner whose script node-plan then skipped (js/circuits/dijon.js
  // dropped logging + autopilot, which build monaco/monza/suzuka). An unreadable twin (circuitsOf null) is owed.
  const circ = circuitsTouched(files, ref);
  if (!circ.scoped || !circ.ids.length) return rows.map((r) => r.file);
  return rows.filter((r) => {
    const ids = circuitsOf(r.twin || r.file);
    return ids === null || circ.ids.some((c) => ids.has(c));
  }).map((r) => r.file);
}

/** Where each dropped spec's twin runs: the node SLICES that own it and the SCOPED scripts node-plan must not skip.
 *  A hand twin is owned through tests/groups.json (testFileOwners); an ADAPTED spec by its vm-page partition.
 *  `slices: null` = the twin is in no slice this tool knows: the caller fails safe to every slice. */
export function twinHosts(specs, owners = testFileOwners(), groupsJson = null) {
  const g = groupsJson || JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"));
  const tf = new Set((g.toolingFast || []).filter((x) => typeof x === "string" && !x.startsWith("//")));
  return specs.map((spec) => {
    if (isAdapted(spec)) {
      const part = adaptedPageGroupFor(spec);
      const parts = part ? [part] : ["a", "b"];
      return { spec, twin: spec, adapted: true, slices: parts.map((p) => `page-${p}`), scripts: parts.map((p) => `test:vm-page-${p}`) };
    }
    const twin = TWINNED[spec];
    const own = twin ? [...(owners.get(twin) || [])] : [];
    const scripts = Object.values(SLICE_SCRIPTS).flat().filter((sc, i, a) => a.indexOf(sc) === i && (g.groups?.[sc]?.files || []).includes(twin));
    if (own.length) return { spec, twin, adapted: false, slices: own, scripts };
    return { spec, twin: twin || null, adapted: false, slices: twin && tf.has(twin) ? ["guards"] : null, scripts };
  });
}

/** The tests naming a changed path exactly that a FULL guards run drops (gap-ci-scripts F1): full scope runs the
 *  floor only, so a topical test naming an edited generator, CI tool or fixture ran on no PR job. [] when guards
 *  stays `changed` (its `--changed` selection runs them itself). */
export function guardsFullDropped(files) {
  if (!files.length || guardsScope(files, "pull_request").mode !== "full") return [];
  const floor = new Set(TOOLING_FAST_FILES);
  return [...new Set(files.flatMap(testsPinning))].filter((f) => !floor.has(f)).sort();
}

const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'](\.[^"']+)["']/g;
let toolImportIndex = null;
/** tools/ path → the tests/unit/ tests that import it directly (static, dynamic or require, by a literal path). */
function toolImporters() {
  if (toolImportIndex) return toolImportIndex;
  toolImportIndex = new Map();
  for (const f of unitSources(ROOT)) {
    if (!UNIT_TEST_FILE.test(f)) continue;
    for (const m of fs.readFileSync(path.join(ROOT, f), "utf8").matchAll(IMPORT_SPEC)) {
      const dep = path.posix.join(path.posix.dirname(f), m[1]);
      if (!dep.startsWith("tools/")) continue;
      if (!toolImportIndex.has(dep)) toolImportIndex.set(dep, new Set());
      toolImportIndex.get(dep).add(f);
    }
  }
  return toolImportIndex;
}

/** THE TESTS A CHANGED TOOL OWES (#15407): each unit test that imports a changed tools/ file and runs only in a script
 *  node-plan may skip (game-vm-*, vm-page-*, node-slow). RULES send most of tools/ to guards alone, so these first ran
 *  in the nightly. Both halves read this list: pick() spins the slices, node-plan runs the scripts. Floor and always-on
 *  topical files are left out: guards runs them, or guardsFullDropped spins their slice. */
export function changedToolTests(files, groupsJson = null) {
  const tools = files.filter((f) => /^tools\//.test(f));
  if (!tools.length) return [];
  const g = groupsJson || JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8"));
  const floor = new Set(TOOLING_FAST_FILES);
  const skippable = [...new Set(Object.values(SLICE_SCRIPTS).flat())]
    .filter((sc) => sc !== "test:guards" && !ALWAYS_ON_TOPICAL.includes(sc));
  const rows = [];
  for (const tool of tools) for (const test of toolImporters().get(tool) || []) {
    if (floor.has(test)) continue;
    const scripts = skippable.filter((sc) => (g.groups?.[sc]?.files || []).includes(test));
    if (!scripts.length) continue;
    rows.push({ tool, test, scripts, slices: SLICES.filter((s) => SLICE_SCRIPTS[s].some((sc) => scripts.includes(sc))) });
  }
  return rows;
}

/** The slices that host each script node-plan runs (SLICE_SCRIPTS inverted). node-plan only SKIPS scripts inside a
 *  spun runner, so a script it runs whose runner this tool did not spin ran nowhere on the PR. Measured 2026-12-19 on
 *  the deploy tip: 278 of 765 js/ files (every js/render/ file: node-slow and the game-vm-b partitions; most of
 *  js/circuits/ and js/track/: node-slow and vm-page). Unknown script → every node slice (fail safe). */
export function planHosts(run) {
  const out = new Map();
  for (const script of run || []) {
    const hosts = Object.keys(SLICE_SCRIPTS).filter((s) => SLICE_SCRIPTS[s].includes(script));
    out.set(script, hosts.length ? hosts : NODE_SLICES);
  }
  return out;
}

/** THE PER-CIRCUIT CHECKS A DRAFT RUNS (#15439): `{ suites, circuits }` for ci.yml's circuit-checks job, from
 *  DRAFT_CIRCUIT_SUITES. The fleet sweeps stay off drafts, so a circuit over its triangle limit used to go red only on
 *  the ready run or in the train. Unlike the sweeps' circuit lane, a MIXED diff still names its circuits: this is an early
 *  check of what changed, never the proof of the whole.
 *   - changed circuits (circuitsTouched: defs, scenery, per-circuit baseline rows) → every scoped suite over those ids,
 *     and each fixed suite that builds one of them (circuitsOf; an unreadable suite counts as building it);
 *   - a track-engine source (a js/ geometry path that is no circuit's) moves every circuit → the fixed suites, whole;
 *   - neither → nothing. A circuit the diff deleted is dropped: no build is left to measure. */
export function draftCircuitPlan(files, ref = undefined, deps = {}) {
  const roster = deps.roster || createRequire(import.meta.url)("../manifest.cjs").CIRCUITS;
  const touched = (deps.circuitsTouched || circuitsTouched)(files, ref).ids;
  const circuits = touched.filter((id) => roster.includes(id));
  const engine = files.some((f) => f.startsWith("js/") && !f.startsWith("js/circuits/") && GEOMETRY_PATHS.test(f));
  const builds = (suite) => {
    const ids = (deps.circuitsOf || circuitsOf)(suite);
    return ids === null || ids.size === 0 || circuits.some((id) => ids.has(id));
  };
  return {
    circuits,
    suites: [
      ...(circuits.length ? DRAFT_CIRCUIT_SUITES.scoped : []),
      ...DRAFT_CIRCUIT_SUITES.fixed.filter((s) => engine || (circuits.length > 0 && builds(s))),
    ],
  };
}

function pickAll(why = "--all") {
  const slices = new Map();
  for (const s of SLICES) slices.set(s, new Set([why]));
  return { slices, unmatched: [], reason: "all" };
}

export function pick(files, opts = {}) {
  const owners = opts.owners || testFileOwners();
  const groupsJson = opts.groupsJson || null;
  const slices = new Map();
  const add = (slice, why) => {
    if (!slices.has(slice)) slices.set(slice, new Set());
    slices.get(slice).add(why);
  };
  const addPages = (why) => { add("page-a", why); add("page-b", why); };
  const unmatched = [];
  const racedMemo = {};
  const raced = (copy) => (copy in racedMemo ? racedMemo[copy] : (racedMemo[copy] = characterizationCircuits(copy)));

  for (const f of files) {
    let hit = false;

    if (/^tests\/unit\//.test(f)) {
      if (!UNIT_TEST_FILE.test(f) && /\.(mjs|cjs|js)$/.test(f)) {
        // A helper: the union of its consumers' slices; no consumer found → every slice (fail safe).
        const users = (opts.helperConsumers || helperConsumers)(f);
        hit = true;
        if (!users.length) for (const s of SLICES) add(s, `helper with no consumer found, fail safe: ${f}`);
        for (const u of users) for (const s of classifyUnitFile(u, owners, groupsJson).slices) add(s, `consumer ${u} of helper ${f}`);
        continue;
      }
      const c = classifyUnitFile(f, owners, groupsJson);
      hit = true;
      for (const s of c.slices) add(s, `${c.kind}: ${f}`);
      continue;
    }

    for (const [re, gs, why] of RULES) {
      if (gs.length === 0) continue;
      if (!re.test(f)) continue;
      hit = true;
      for (const g of gs) add(g, why || f);
    }
    // An ADAPTED spec runs as itself on the vm-page slice, and select-specs
    // counts it as VM-covered, so its edit must schedule `page` or it runs
    // nowhere on the pull request (2026-10-05; node-plan forces the script).
    if (Object.hasOwn(ADAPTED, f)) { hit = true; addPages(`ADAPTED spec, vm-page runs it as itself: ${f}`); }

    const sourceWhy = adaptedSourceWhy(f);
    if (sourceWhy) { hit = true; addPages(sourceWhy); }

    // Each copy follows the circuits IT races: a monaco edit owes the VM twin, not the browser driving-model job.
    const specWhy = characterizationWhy(f, raced("spec"), "browser spec");
    if (specWhy) { hit = true; add("driving-model", specWhy); }
    const charWhy = characterizationWhy(f, raced("vm"), "VM twin");
    if (charWhy) {
      hit = true;
      const vmOwners = owners.get(CHARACTERIZATION.vm);
      // Not in any slice's group (moved, renamed): select every node slice, never none.
      for (const s of vmOwners && vmOwners.size ? vmOwners : NODE_SLICES) add(s, charWhy);
    }

    if (GEOMETRY_PATHS.test(f)) {
      hit = true;
      add("guards", "geometry-paths fleet input");
      for (const s of VM_A) add(s, "geometry-paths fleet input");
    }

    if (!hit) unmatched.push(f);
  }

  // Guards in FULL scope run the floor only: the slice owning each dropped pinned test runs it instead. A test no slice
  // owns has no other home, so it stays guards' (none today; pick-unit-slices.test.mjs counts the holes).
  for (const t of opts.guardsDropped ?? guardsFullDropped(files)) {
    for (const s of owners.get(t) || []) add(s, `runs ${t}, which pins a changed path; guards runs only the floor on this diff`);
  }

  for (const t of changedToolTests(files, groupsJson)) for (const s of t.slices) add(s, `runs ${t.test}, which imports ${t.tool}`);

  // A twin the browser plan dropped must have its host slice on the matrix (twinHosts above). `opts.dropped` is the
  // injectable list (tests); a select() that throws propagates to main()'s fail-safe: every slice.
  const dropped = opts.dropped ?? droppedTwins(files, opts.ref);
  for (const h of twinHosts(dropped, owners, groupsJson)) {
    const why = `hosts the VM twin of ${h.spec}, which the browser plan dropped`;
    for (const s of h.slices || SLICES) add(s, h.slices ? why : `${why} (twin ${h.twin || "unknown"} is in no known slice: fail safe)`);
  }

  // THE INVARIANT (N4, 2026-12-19): every script node-plan runs has its runner on the matrix. `opts.planRun` is
  // node-plan's `run` for the same diff; main() computes it (a dynamic import: node-plan imports this module, and the
  // static graph stays acyclic, tooling-fast-runner.test.mjs). The draft tier still drops page-a/page-b/slow by design
  // (lib/draft-node-slices.mjs); the ready run and the train carry them.
  for (const [script, hosts] of planHosts(opts.planRun)) {
    for (const s of hosts) add(s, `node-plan runs ${script}`);
  }

  if (unmatched.length) {
    for (const s of SLICES) add(s, `unmatched: ${unmatched.join(", ")}`);
  }

  if (!files.length) return { slices, unmatched, reason: "empty" };
  if (unmatched.length && slices.size === SLICES.length)
    return { slices, unmatched, reason: "fail-safe" };
  return { slices, unmatched, reason: "matched" };
}

export function costs(selected) {
  let sec = 0;
  const rows = [];
  for (const s of SLICES) {
    const on = selected.has(s);
    const c = SLICE_COST_P50_SEC[s] || 0;
    if (on) sec += c;
    rows.push({ slice: s, selected: on, p50_sec: c });
  }
  const all = SLICES.reduce((a, s) => a + (SLICE_COST_P50_SEC[s] || 0), 0);
  return {
    selected_sec: sec,
    all_sec: all,
    saved_sec: all - sec,
    saved_min: Math.round(((all - sec) / 60) * 10) / 10,
    rows,
  };
}

/** Matrix rows + flags for ci.yml GITHUB_OUTPUT.
 *
 * On a deploy push and the train the matrix lists every NODE_SLICE (needed
 * true|false): the Pages reuse check wanted expanded node rows, and
 * until 2026-10-15 branch protection also required the six fixed names
 * `Pure-node unit suites (<slice>)` — a subset left them unreported and the
 * PR BLOCKED with a green `CI` (#454 35e66e231: vm-b1/b2/page/slow ran,
 * vm-a1/a2 never appeared). Unneeded rows carry `needed:"false"` so the job
 * exits 0 without work.
 *
 * EXCEPT ON A PULL REQUEST (`--needed-only`, 2026-10-15): `CI` is the deploy
 * branch's one required check, so the six names owe a PR nothing, and each unneeded row was still a job start
 * waiting ~11 min for a runner on a jammed day (docs/notes/CI-CLOG-SURVEY-
 * 2026-10-15.md). The PR plan lists only the needed rows; when there are
 * none, `slices` is `[]` and ci.yml's node-suites job skips on any_node=false.
 */
export function ciOutputs(result, { neededOnly = false } = {}) {
  const selected = [...result.slices.keys()];
  const nodeNeeded = NODE_SLICES.filter((s) => result.slices.has(s));
  return {
    reason: result.reason,
    any_node: nodeNeeded.length > 0 ? "true" : "false",
    driving: result.slices.has("driving-model") ? "true" : "false",
    slices: NODE_SLICES.filter((slice) => !neededOnly || result.slices.has(slice)).map((slice) => ({
      slice,
      needed: result.slices.has(slice) ? "true" : "false",
    })),
    selected,
    skipped: SLICES.filter((s) => !result.slices.has(s)),
  };
}

const USAGE = `usage: node tools/ci/pick-unit-slices.mjs [paths…] [--since REF] [--json] [--all] [--github-output] [--needed-only] [--costs] [--draft-circuits]
  Which Pure-node CI matrix slices a diff needs; fail-safe: an unclaimed path selects every slice.
  --draft-circuits: the per-circuit suites and circuit ids a draft runs (ci.yml circuit-checks); an error exits 1.
  no paths: the diff against the deploy merge-base.   --help: this text, nothing is computed.`;

async function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); return; }
  if (argv.includes("--draft-circuits")) {
    // No fail-safe here: a plan that cannot be computed throws, and the job goes red instead of skipping the checks.
    const since = argv.indexOf("--since");
    const p = draftCircuitPlan(changedFiles(argv), since >= 0 ? argv[since + 1] : undefined);
    const lines = [`circuit_suites=${p.suites.join(",")}`, `circuit_ids=${p.circuits.join(",")}`];
    if (argv.includes("--github-output") && process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
    console.log(lines.join("\n"));
    return;
  }
  let result;
  let files = ["--all"];
  try {
    if (argv.includes("--all")) {
      result = pickAll();
    } else {
      files = changedFiles(argv);
      const si = argv.indexOf("--since");
      const ref = si >= 0 ? argv[si + 1] : undefined;
      const { plan } = await import("./node-plan.mjs");
      // Only a MATCHED plan is a claim about this diff: an `all` plan is node-plan's own fail-safe (a TRACKED tool, an
      // unowned unit file), which this tool already answers path by path, so it adds nothing here (a pick-unit-slices.mjs
      // edit would otherwise spin all eight node rows).
      const p = plan(files, ref || "");
      result = pick(files, { ref, planRun: p.all ? [] : p.run });
    }
  } catch (e) {
    console.error(`pick-unit-slices: fail-safe all (${e.message})`);
    result = pickAll(`error: ${e.message}`);
    result.reason = "fail-safe";
  }

  const out = ciOutputs(result, { neededOnly: argv.includes("--needed-only") });
  const c = costs(result.slices);

  if (argv.includes("--github-output")) {
    const gh = process.env.GITHUB_OUTPUT;
    const lines = [
      `any_node=${out.any_node}`,
      `driving=${out.driving}`,
      `reason=${out.reason}`,
      `slices=${JSON.stringify(out.slices)}`,
    ];
    if (gh) fs.appendFileSync(gh, lines.join("\n") + "\n");
    else console.log(lines.join("\n"));
    return;
  }

  if (argv.includes("--json")) {
    console.log(JSON.stringify({
      reason: result.reason,
      files,
      unmatched: result.unmatched,
      slices: out.selected.map((s) => ({
        slice: s,
        because: [...(result.slices.get(s) || [])].join("; "),
      })),
      skipped: out.skipped,
      any_node: out.any_node,
      driving: out.driving,
      matrix: out.slices,
      costs: c,
    }, null, 2));
    return;
  }

  // `--costs` is a documented planning mode. Keep it machine-readable enough
  // for shell reports while making the per-slice estimate visible without
  // requiring callers to know about the normal human summary format.
  if (argv.includes("--costs")) {
    for (const row of c.rows) {
      console.log(`${row.slice}\t${row.selected ? "selected" : "skipped"}\tp50=${row.p50_sec}s`);
    }
    console.log(`selected=${c.selected_sec}s all=${c.all_sec}s saved=${c.saved_sec}s (~${c.saved_min} min)`);
    return;
  }

  if (result.reason === "empty") {
    console.log("nothing changed — no node slices selected");
    return;
  }
  console.log(`reason: ${result.reason}`);
  console.log(`\nrun:  ${out.selected.join(", ") || "(none)"}`);
  console.log(`skip: ${out.skipped.join(", ") || "(none)"}`);
  console.log(`any_node=${out.any_node} driving=${out.driving}`);
  console.log(`\nestimated runner-min (p50): selected ${(c.selected_sec / 60).toFixed(1)} / all ${(c.all_sec / 60).toFixed(1)}  (save ~${c.saved_min} min)`);
  if (result.unmatched.length) {
    console.log(`\nfail-safe unmatched: ${result.unmatched.join(", ")}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Not a top-level await: node-plan imports this module, so awaiting here would deadlock its dynamic import.
  main().catch((e) => { console.error(e?.stack || e); process.exitCode = 1; });
}
