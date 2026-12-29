#!/usr/bin/env node
// node-plan.mjs — which of ci.yml's "Pure-node unit suites" scripts does THIS diff need?
// @doc Per-PR plan for ci.yml's node-suites job: slow VM scripts run only when pick-tests routes the diff to their group.
// Full description: the slow VM scripts run only when pick-tests routes the diff to a group they replay, `APEX_CIRCUITS`
// narrows a circuit-only diff; anything unroutable runs everything.
// @section runner
//
// THE FAST TIER'S FLOOR WAS A TREE-ONLY JOB (2026-09-30). A PR run finished in
// ~6 min unqueued and its critical path was one file, elevation-tracks-vm
// (40 circuit builds then, 52 since TK1-16 on 2026-11-11; the `vm-a` slice), run identically on a HUD label change
// and on a track-engine change (docs/notes/CI-CAPACITY-2026-09-29.md). The
// browser half of the gate has been change-aware since select-specs; the node
// half never was, because the node-suites job has no `needs:` and no base.
//
// This gives it one, on PULL REQUESTS ONLY: the PR's base is the whole change,
// so a script that replays a browser group's assertions runs when pick-tests
// routes the diff to that group, and is skipped — BY NAME, in the log — when
// it does not. The deploy-branch push (the fast tier that poked the train, until 2026-10-16) and
// the Pages call still run every script: a merge is gated whole before it
// ships, and the `fast_tier_run` reuse contract ("tree-only") is untouched.
//
// FAIL SAFE, NEVER FAIL OPEN. Everything runs when: there is no base, a
// TRACKED path changed (select-specs' infra list: package.json, the manifest,
// the selectors, tests/data except a ratchet fragment and the generated
// impact map), a unit file or a VM harness changed (a slice
// cannot know which script hosts it), or the diff matched no rule at all.
//
//   node tools/ci/node-plan.mjs --since <ref>          # the plan, one line per script
//   node tools/ci/node-plan.mjs --since <ref> --sh     # shell: NODE_PLAN_*, planned(), APEX_CIRCUITS
//   node tools/ci/node-plan.mjs --all --sh             # run everything (push, Pages call, dispatch)
//   node tools/ci/node-plan.mjs --since <ref> --json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pick, stripSpecOwner, jsDiffs, commentOnlyGroups, COMMENT_ONLY_REASON } from "./pick-tests.mjs";
import { TRACKED, circuitsOf, circuitsTouched, dropBootFallback, specsOf } from "./select-specs.mjs";
import { ADAPTED, ADAPTED_PAGE_GROUPS, ADAPTED_RUNNER, adaptedPageGroupFor } from "./twinned-specs.mjs";
import { changedPaths } from "../lib/changed-files.mjs";
import { changedToolTests, droppedTwins, twinHosts } from "./pick-unit-slices.mjs";
import { loadGroups } from "../gen/gen-test-groups.mjs";
// The floor's data lives in lib/node-floor.mjs (#7935 m6); importing tooling-fast.mjs here made an import cycle.
import { ALWAYS_ON_TOPICAL, TOOLING_FAST_FILES, isPlanNeutralData } from "./lib/node-floor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The scripts worth skipping (minutes each), and the pick-tests groups whose
 *  routing means the script's assertions are in play. Every other script in
 *  the step costs seconds and always runs.
 *
 *  game-vm-a is elevation-tracks-vm, the VM twin of elevation-tracks.spec.js
 *  (group `circuits`); game-vm-b holds physics-characterization-vm and the
 *  twins of the physics, collision, aero and hook specs; node-slow rasterises
 *  the car (livery, crest, cockpit) and builds the foundation circuits;
 *  vm-page runs the ADAPTED browser specs as themselves, so its groups are
 *  derived from where those specs live (twinned-specs.mjs). */
const VM_B_GROUPS = ["game-vm", "physics-core", "collisions", "aero", "hooks", "circuits", "modes"];
export const SCOPED = {
  "test:game-vm-a": ["circuits", "game-vm"],
  // Three time-balanced partitions of test:game-vm-b (tests/groups.json), one
  // runner each (ci.yml vm-b1 / vm-b2 / vm-b3); the same trigger, since a routed
  // change cannot know which part its twin sits in.
  "test:game-vm-b1": VM_B_GROUPS,
  "test:game-vm-b2": VM_B_GROUPS,
  "test:game-vm-b3": VM_B_GROUPS,
  "test:node-slow": ["node-slow", "car", "circuits", "gfx", "input"],
  "test:vm-page-a": null, // derived: adaptedGroups()
  "test:vm-page-b": null, // derived: adaptedGroups()
};

/** The always-on topical riders (ci.yml vm-a1 / vm-a2 / slow arms): defined beside the floor they overlap,
 *  lib/node-floor.mjs, and re-exported here for the callers that read them as node-plan's. */
export { ALWAYS_ON_TOPICAL };

/** The planned VM slices that thin the same way (ci.yml vm-b1 / vm-b2 / vm-b3, inside
 *  `planned`). Some game-vm-b files sit in tooling-fast too — real-replay-vm
 *  alone is ~121 s on a runner — and Structural guards shares node-suites'
 *  `if:` (test audit T5, 2026-10-05). Same contract: only a PR plan sets
 *  NODE_PLAN_SKIP_TF. But guards runs the WHOLE floor only when guardsScope
 *  says full; on a js/-only PR it runs a `--changed` selection, so run-group
 *  `--skip-tf` subtracts what guards ran (tooling-fast guardsRanFiles), not
 *  every tooling-fast member — the old subtraction left game-vm,
 *  physics-characterization-vm and real-replay-vm in no PR job (audit W6). */
export const THINNED_VM = Object.freeze(["test:game-vm-b1", "test:game-vm-b2", "test:game-vm-b3"]);

/** Files ALWAYS_ON_TOPICAL would re-run that a FULL tooling-fast run covers (informational: run-group
 *  `--skip-tf` subtracts what the guards shards actually ran, guardsRanFiles in tooling-fast.mjs). */
export function topicalTfOverlap(groups = groupsJson()) {
  const tf = new Set(TOOLING_FAST_FILES);
  const out = [];
  for (const script of ALWAYS_ON_TOPICAL) {
    for (const f of groups[script]?.files || []) if (tf.has(f)) out.push(f);
  }
  return [...new Set(out)].sort();
}

/** Paths a slice cannot be scoped around: the file may be the very suite a
 *  slice runs, or the harness every VM script boots through. */
export const RUN_ALL_PATHS = [
  /^tests\/helpers\//, /^tools\/lib\//, /^\.github\/workflows\/ci\.yml$/,
  /^tools\/ci\/node-plan\.mjs$/,
  /^tools\/ci\/run-group\.mjs$/,
  /^tools\/ci\/tooling-fast\.mjs$/,
  // The docs-only classifier and its test list (#7089): a bug there ships with floor-level evidence otherwise.
  /^tools\/ci\/change-kind\.mjs$/,
  /^tools\/ci\/docs-fast-tests\.mjs$/,
];

/** The browser groups the ADAPTED specs belong to, read from package.json's
 *  generated scripts so a regroup moves the trigger with the spec. */
function adaptedGroupsByRunner(scripts = pkgScripts()) {
  const browser = Object.keys(scripts).filter((s) => s.startsWith("test:") && scripts[s].includes("run-playwright"));
  const out = {};
  for (const [group, members] of Object.entries(ADAPTED_PAGE_GROUPS)) {
    const needs = new Set();
    for (const s of browser) {
      const covered = specsOf([s], scripts);
      if (members.some((spec) => covered.includes(spec))) needs.add(s.slice("test:".length));
    }
    out[group] = [...needs].sort();
  }
  return out;
}

/** Browser groups containing the adapted specs; retained as the public planner
 * helper used by coverage tests and callers that need the aggregate. */
export function adaptedGroups(scripts = pkgScripts()) {
  const split = adaptedGroupsByRunner(scripts);
  const out = new Set(Object.values(split).flat());
  if (!out.size && !Object.keys(scripts).some((s) => s === "test:vm-page-a" || s === "test:vm-page-b")) {
    const browser = Object.keys(scripts).filter((s) => s.startsWith("test:") && scripts[s].includes("run-playwright"));
    for (const spec of Object.keys(ADAPTED)) for (const s of browser)
      if (specsOf([s], scripts).includes(spec)) out.add(s.slice("test:".length));
  }
  return [...out].sort();
}

const pkgScripts = () => JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;

/* WHICH CIRCUITS DOES A SCRIPT BUILD? circuitsOf() lives in select-specs.mjs
 * since 2026-10-05 (it also routes a circuit edit to the specs that race it)
 * and is re-exported here for the plan and its test. */
export { circuitsOf };

/** Does any file of `script` build one of `circuits`? Unknown script or an
 *  unreadable file reads as yes. */
export function scriptBuilds(script, circuits, groups = groupsJson()) {
  const files = groups[script]?.files?.filter((f) => f !== ADAPTED_RUNNER);
  if (!files?.length) return true;
  for (const f of files) {
    const ids = circuitsOf(f);
    if (ids === null || circuits.some((c) => ids.has(c))) return true;
  }
  return false;
}
const groupsJson = () => loadGroups().groups;

/**
 * Unit files are generated into either tooling-fast or a topical group. The
 * old blanket RUN_ALL_PATHS rule treated every tests/unit edit as a harness
 * change, so a one-file audio or game-vm fix started every node script. Return
 * the owning test:* groups for known files and leave unknown files fail-safe.
 */
export function unitFileOwnership(changed, groups = groupsJson()) {
  const tooling = new Set(
    TOOLING_FAST_FILES.filter((f) => typeof f === "string" && !f.startsWith("//")),
  );
  const owned = new Map();
  const unknown = [];
  for (const file of changed.filter((f) => /^tests\/unit\//.test(f))) {
    const groupsForFile = Object.entries(groups)
      .filter(([, entry]) => (entry.files || []).includes(file))
      .map(([name]) => name.replace(/^test:/, ""));
    if (groupsForFile.length) owned.set(file, groupsForFile);
    else if (!tooling.has(file)) unknown.push(file);
  }
  return { owned, unknown };
}

/** The plan for a changed-file list. `ref` is the diff base (for the
 *  per-circuit data files); empty keeps those files TRACKED. */
export function plan(changed, ref = "", scripts = pkgScripts(), opts = {}) {
  const scoped = { ...SCOPED };
  const adaptedNeeds = adaptedGroupsByRunner(scripts);
  for (const [group, needs] of Object.entries(adaptedNeeds)) {
    const runner = `test:vm-page-${group}`;
    if (runner in scoped) scoped[runner] = needs;
  }
  // skipTf / skipTfFiles: PR plans drop tooling-fast overlap from the always-on
  // topical riders (see ALWAYS_ON_TOPICAL). A fail-safe `all` plan on a pull
  // request thins the same way: run-group `--skip-tf` subtracts only what the
  // guards shards ran for this event and diff (guardsRanFiles: the whole floor
  // when guardsScope is full), so nothing is dropped that ran nowhere — before,
  // a TRACKED-path PR re-ran 12 tooling-fast files in test:game-vm-b1. Deploy /
  // Pages / nightly (any other event) and --all / no diff keep every file.
  const prThin = opts.event === "pull_request" && changed.length > 0;
  const all = (reason) => ({ reason, all: true, groups: [], circuits: [],
    run: Object.keys(scoped), skip: [], skipTf: prThin, skipTfFiles: prThin ? topicalTfOverlap() : [] });
  if (!changed.length) return all("no diff — no base to plan against");
  const circ = circuitsTouched(changed, ref);
  // A ratchet fragment or the generated impact map is TRACKED for the browser selector (tests/data/), but no script
  // planned here reads either (node-plan.test.mjs checks the files), and guardsScope already narrows on them: the
  // shared predicate keeps the two planners from disagreeing (lens 11 N4: 80 of 237 PRs ran everything for a fragment).
  const tracked = changed.filter((f) => TRACKED.some((re) => re.test(f)) && !circ.dataResolved.includes(f)
    && !isPlanNeutralData(f));
  if (tracked.length) return all(`infra path changed (${tracked.slice(0, 3).join(", ")})`);
  const hosts = changed.filter((f) => RUN_ALL_PATHS.some((re) => re.test(f)));
  if (hosts.length) return all(`a suite or harness changed (${hosts.slice(0, 3).join(", ")})`);
  // The same base changedSince() already listed (`git diff <ref>`). No ref (a file list, a test) builds
  // nothing unless the caller hands fixture diffs; a path with no diff stays on the code path.
  const diffs = opts.diffs ?? (ref ? jsDiffs(changed, [ref]) : {});
  const prose = new Set(changed.filter((f) => commentOnlyGroups(pick([f], { diffs }))));
  const g = pick(changed, { diffs });
  const substantive = changed.filter((f) => !prose.has(f));
  const unit = unitFileOwnership(substantive);
  if (unit.unknown.length) return all(`unowned unit file (${unit.unknown.slice(0, 3).join(", ")})`);
  // pick-tests intentionally routes tests/unit to audit. Replace that weak
  // bucket with generated topical ownership so scoped node scripts can see a
  // known unit file without treating the entire unit tree as a harness.
  for (const [file, groupsForFile] of unit.owned) {
    for (const group of groupsForFile) g.set(group, new Set([`unit ownership: ${file}`]));
  }
  // Every file was comment-only: the docs tier is tooling-fast alone. VM twins stay off — the browser
  // plan selects nothing for a diff with no statement change, so nothing was "dropped" onto this gate.
  if (prose.size === changed.length) {
    const skip = Object.keys(scoped);
    return { reason: COMMENT_ONLY_REASON, all: false, groups: ["tooling-fast"], circuits: [],
      run: [], skip, why: Object.fromEntries(skip.map((s) => [s, COMMENT_ONLY_REASON])), forced: {},
      vmPageOnly: [], skipTf: true, skipTfFiles: topicalTfOverlap() };
  }
  // The boot group reaches here only through pick-tests' two blanket rules
  // ("any source edit", "script tags + DOM shell"), the same way it reaches
  // the selected gate — and logging.spec.js, an ADAPTED spec, lives in it, so
  // without this every js/ edit ran vm-page. select-specs no longer drops it
  // (round-3 8-F2: Smoke is not a required check), so "does the page still
  // boot" is answered by boot-guard / dev-tools in the required Selected specs
  // gate. This VM plan still drops it, so a plain js/ edit does not run
  // vm-page for logging's twin alone.
  // An edited browser spec changes no VM file, so its owner group (pick-tests
  // SPEC_OWNER_REASON) is human advice here — EXCEPT an ADAPTED spec, which
  // vm-page runs as itself and select-specs therefore never runs in a browser:
  // before 2026-10-05 an edit to one ran nowhere on a pull request.
  stripSpecOwner(g);
  const editedAdapted = changed.filter((f) => Object.hasOwn(ADAPTED, f));
  dropBootFallback(g);
  const groups = [...g.keys()].sort();
  if (!groups.length) return all("no pick-tests rule matched this diff");
  const run = [], skip = [], why = {};
  const circuits = circ.scoped ? circ.ids : [];
  for (const [script, needs] of Object.entries(scoped)) {
    if (editedAdapted.length && (script === "test:vm-page" || script === "test:vm-page-a" || script === "test:vm-page-b")) {
      const target = new Set(editedAdapted.map(adaptedPageGroupFor).filter(Boolean).map((g) => `test:vm-page-${g}`));
      if (target.has(script) || (script === "test:vm-page" && target.size === 0)) run.push(script);
      else { skip.push(script); why[script] = "edited ADAPTED spec is in another vm-page partition"; }
      continue;
    }
    if (!needs.some((n) => g.has(n))) { skip.push(script); why[script] = "no routed group"; continue; }
    // A circuit-only diff: a script whose files never build the touched
    // circuit cannot see the change (circuitsOf reads the files).
    if (circuits.length && !scriptBuilds(script, circuits)) { skip.push(script); why[script] = `no file builds ${circuits.join(",")}`; continue; }
    run.push(script);
  }
  // A changed tool's importing tests (#15407): pick-tests routes most tools to tooling-fast alone, so the script hosting
  // such a test is run here; pick() spins its runner from the same list. The whole script runs, so it is not `forced`.
  const toolTests = {};
  for (const t of changedToolTests(substantive)) for (const script of t.scripts) {
    const i = skip.indexOf(script);
    if (i >= 0) { skip.splice(i, 1); delete why[script]; run.push(script); toolTests[script] = []; }
    if (toolTests[script] && !toolTests[script].includes(t.test)) toolTests[script].push(t.test);
  }
  // THE BROWSER PLAN DROPPED A SPEC AS "ITS VM TWIN RUNS ON THE NODE GATE": this is that gate, so the script hosting
  // the twin runs (#5241 G3; pick-unit-slices twinHosts spins its runner). The group rules above disagree with the
  // browser plan on purpose (dropBootFallback: a plain js/ edit should not pay the whole vm-page partition for
  // logging's twin), so a vm-page script that runs ONLY for dropped twins runs only those specs (APEX_VM_PAGE_ONLY,
  // read by tests/unit/adapted-specs.test.mjs). A circuit-scoped skip stands: a twin that builds none of the touched
  // circuits cannot see the diff, and neither could the spec it replays.
  const forced = {};
  for (const h of twinHosts(opts.dropped ?? droppedTwins(substantive, ref || undefined))) {
    for (const script of h.scripts) {
      if (!(script in scoped)) continue;   // an always-on rider or a tooling-fast file: it runs whatever the plan says
      const i = skip.indexOf(script);
      if (i >= 0 && /^no file builds /.test(why[script] || "")) continue;
      if (i >= 0) { skip.splice(i, 1); delete why[script]; run.push(script); forced[script] = []; }
      if (forced[script]) forced[script].push(h.spec);
    }
  }
  // The filter names every adapted spec that must run: a forced partition's dropped specs, a routed one's whole roster.
  const vmPageOnly = [];
  for (const [part, members] of Object.entries(ADAPTED_PAGE_GROUPS)) {
    const script = `test:vm-page-${part}`;
    if (!run.includes(script)) continue;
    const edited = editedAdapted.filter((f) => adaptedPageGroupFor(f) === part);
    vmPageOnly.push(...(forced[script] ? [...new Set([...forced[script].filter((f) => members.includes(f)), ...edited])] : members));
  }
  const filtered = Object.keys(forced).some((sc) => sc.startsWith("test:vm-page-"));
  const skipTfFiles = topicalTfOverlap();
  return { reason: "matched", all: false, groups, circuits, run, skip, why, forced, toolTests,
    vmPageOnly: filtered ? vmPageOnly.sort() : [],
    skipTf: true, skipTfFiles };
}

export function changedSince(ref) {
  return changedPaths([ref]);   // rename SOURCES too (ledger M36)
}

/** The shell form the node-suites step sources: a `planned <script>` predicate,
 *  the reason, and APEX_CIRCUITS when the diff is circuit-scoped. */
export function toShell(p) {
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  return [
    `NODE_PLAN_REASON=${q(p.reason)}`,
    `NODE_PLAN_RUN=${q(" " + p.run.join(" ") + " ")}`,
    `NODE_PLAN_SKIP=${q(p.skip.join(" "))}`,
    // PR plans (matched or fail-safe `all`) set this so ci.yml's always-on riders
    // call run-group --skip-tf; --all and non-PR events leave it unset.
    p.skipTf ? "export NODE_PLAN_SKIP_TF=1" : "unset NODE_PLAN_SKIP_TF",
    `planned() { case "$NODE_PLAN_RUN" in *" $1 "*) return 0 ;; esac; echo "SKIPPED $1 ($NODE_PLAN_REASON; groups: ${p.groups.join(", ") || "none"})"; return 1; }`,
    p.circuits.length ? `export APEX_CIRCUITS=${q(p.circuits.join(","))}` : "unset APEX_CIRCUITS",
    p.vmPageOnly?.length ? `export APEX_VM_PAGE_ONLY=${q(p.vmPageOnly.join(" "))}` : "unset APEX_VM_PAGE_ONLY",
    "",
  ].join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const si = argv.indexOf("--since");
  let p;
  if (argv.includes("--all")) p = plan([]);
  else if (si >= 0 && argv[si + 1]) p = plan(changedSince(argv[si + 1]), argv[si + 1], undefined, { event: process.env.GITHUB_EVENT_NAME });
  else { console.error("usage: node tools/ci/node-plan.mjs (--since <ref> | --all) [--sh|--json]"); process.exit(2); }
  if (argv.includes("--json")) console.log(JSON.stringify(p, null, 2));
  else if (argv.includes("--sh")) process.stdout.write(toShell(p));
  else {
    console.log(`plan: ${p.reason}${p.all ? " -> every script runs" : ""}; groups: ${p.groups.join(", ") || "none"}`);
    for (const s of p.run) console.log(`RUN  ${s}${p.circuits.length && s === "test:game-vm-a" ? ` (APEX_CIRCUITS=${p.circuits.join(",")})` : ""}`
      + (p.forced?.[s] ? ` (only for the VM twin(s) the browser plan dropped: ${p.forced[s].join(", ")})` : "")
      + (p.toolTests?.[s] ? ` (for the test(s) importing a changed tool: ${p.toolTests[s].join(", ")})` : ""));
    for (const s of p.skip) console.log(`SKIP ${s}${p.why?.[s] ? ` (${p.why[s]})` : ""}`);
  }
}
