/** @doc Single source for "which sweeps does this diff need?": the fleet trigger (from TRACK_VM) and the targeted-suite table.
 * Full description: Single source for "which sweeps does this diff need?" — the fleet trigger (derived from the track VM's own module list) and the per-suite targeted table.
 *
 * ONE pattern, two consumers, written once in a syntax both speak:
 *   - .github/workflows/ci.yml reads GEOMETRY_ERE through `node -e` and hands
 *     it to `grep -zqE` (its sweeps filter), and asks `--targeted` which cheap
 *     suites a non-fleet diff still needs,
 *   - tools/ci/deploy.mjs imports GEOMETRY_PATHS and targetedSuites() for the
 *     same two decisions locally.
 *
 * TWO TIERS (2026-09-22). `test:sweeps` is fourteen suites, ten of which
 * rebuild EVERY circuit (52 today) from tools/lib/track-build-vm.cjs or the
 * audit CLIs under tools/track/ — about ten fleet rebuilds, 700 s locally and
 * the last 8-9 minutes of every Pages gate that runs them. Before this file
 * had tiers, the trigger also named js/game.js, js/car/ and debris-world,
 * "because four sweep suites load them" — but no FLEET suite executes any of
 * those: the fleet build's inputs are exactly tools/manifest.cjs's TRACK_VM
 * list plus the circuit and scenery files it reads from disk. Since nearly
 * every session edits game.js, the fleet rebuilt on diffs that could not have
 * moved a vertex (Pages run 2526: 67 files since live, one geometry match, a
 * 28-line start-race latch in game.js, 14 minutes of gate).
 *
 *   FLEET    — GEOMETRY_ERE. A match runs `npm run test:sweeps`, everything.
 *              DERIVED from TRACK_VM: the directories the build reads whole
 *              (js/track/, js/circuits/, tools/track|lib/) plus every TRACK_VM
 *              module outside them (js/core/log.js, js/core/mat4.js,
 *              js/data/teams.js, the js/garage/scene*.js the pit complex
 *              builds with). The old hand list MISSED those last four: an
 *              edit to js/garage/scene.js re-shapes every pit garage and ran
 *              no sweep at all. A list read from the manifest cannot drift
 *              from what the VM loads; deploy-tool.test.mjs pins that every
 *              TRACK_VM entry matches this pattern.
 *   TARGETED — the suites in test:sweeps whose inputs are NOT the fleet build:
 *              each names the source it actually reads, and only that suite
 *              runs (no fleet rebuild: the whole tier is under a minute). A
 *              suite that reads a js/ path no tier names fails
 *              deploy-tool.test.mjs, so a suite cannot quietly start reading
 *              a file the trigger does not watch. Inputs a suite loads through
 *              tests/helpers/ get DERIVED targeted rules (derivedTargeted), so
 *              an editor-only edit runs the suites editor-vm boots it into.
 *
 * The alternation is deliberately NARROWER than pick-tests.mjs's sweeps rules:
 * this answers "can the FLEET REBUILD change?", not "which groups does this
 * touch?". Widening it costs every deploy 10 minutes.
 *
 * FAIL SAFE, NEVER FAIL OPEN, in both consumers: a diff they cannot resolve
 * runs the fleet; a sweep suite's OWN file changing runs the fleet (a moved
 * baseline changes what the sweep measures); a manifest that names nothing
 * throws rather than matching nothing.
 *
 * Syntax note: every construct here is valid in BOTH POSIX ERE and JS RegExp
 * (no `(?:`, no `\d`, no lookaround). That is what lets one string serve both.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { groupFiles } from "../gen/gen-test-groups.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));

/** The directories the fleet build reads whole: the track engine, the circuit
 *  defs and their scenery callbacks (LAZY_SCENERY lives under js/circuits/),
 *  and the harnesses that do the building. The `tools/(track|lib)/` form is
 *  what namedPaths() below knows how to expand. */
const FLEET_DIRS = ["js/track/", "js/circuits/", "tools/track/", "tools/lib/"];
const FLEET_DIR_ALTS = ["js/track/", "js/circuits/", "tools/(track|lib)/"];

const ere = (p) => p.replace(/\./g, "\\.");

/** Every TRACK_VM module that is not already under a fleet directory — the
 *  four the hand-written list used to miss. Throws on a manifest that names
 *  nothing: a trigger derived from an empty list would match nothing, silently. */
export function fleetFiles() {
  const vm = Array.isArray(MANIFEST.TRACK_VM) ? MANIFEST.TRACK_VM : [];
  const mods = vm.filter((e) => typeof e === "string" && !e.startsWith("@"));
  if (!mods.length) throw new Error("geometry-paths: tools/manifest.cjs TRACK_VM names no modules — refusing to derive a fleet trigger from nothing");
  return mods.filter((m) => !FLEET_DIRS.some((d) => m.startsWith(d)));
}

/** The manifest is a fleet input too: it IS the load list (TRACK_VM, the
 *  circuits dir, LAZY_SCENERY), so adding or reordering a module there changes
 *  every build without touching a file the list names. */
const FLEET_EXTRA = ["tools/manifest.cjs"];

export const GEOMETRY_ERE =
  "^(" + [...FLEET_DIR_ALTS, ...[...FLEET_EXTRA, ...fleetFiles()].map((f) => ere(f) + "$")].join("|") + ")";

export const GEOMETRY_PATHS = new RegExp(GEOMETRY_ERE);

/** THE PARTS CENSUS IS NOT A FLEET SWEEP, and it had no trigger at all.
 *  `sweeps-parts` (tests/unit/parts-visual-distinctness.test.mjs) builds the
 *  CAR, never a circuit, and ran unconditionally on every push, PR and train —
 *  71-106 s of runner for a docs edit. It reads exactly one thing:
 *  tools/car/parts-sweep.mjs, which names the modules it loads into its VM on
 *  one line.
 *
 *  DERIVED from that line, never retyped. The hand-written half of the sweeps
 *  filter had already drifted once (scenery-grounding was missing from it), and
 *  a list that must be edited in two places to stay true will drift again.
 *  Throws rather than returning a short list: a trigger derived from a partial
 *  parse is a filter that fails OPEN, which is the one thing these filters may
 *  never do. ci.yml's step catches the throw and runs the census. */
export function partsFiles() {
  const src = fs.readFileSync(path.join(ROOT, "tools/car/parts-sweep.mjs"), "utf8");
  // The `for (const f of [...])` list the sweep runs through vm.runInContext.
  const block = src.match(/for \(const f of \[([\s\S]*?)\]\)/);
  const mods = block ? [...block[1].matchAll(/"([^"]+\.js)"/g)].map((m) => m[1]) : [];
  if (mods.length < 4) throw new Error(
    `geometry-paths: parsed ${mods.length} module(s) out of tools/car/parts-sweep.mjs's load list — ` +
    "refusing to derive a parts trigger from a partial parse");
  return mods;
}

/** The census's own inputs: the modules it loads, the tool that loads them,
 *  and the suite itself. js/car/ whole rather than the three files under it
 *  that the list names today — a new part module is exactly the change this
 *  census exists to measure, and it would otherwise be added without one. */
export const PARTS_ERE = () => {
  const mods = partsFiles();
  const dirs = [...new Set(mods.map((m) => m.slice(0, m.lastIndexOf("/") + 1)))];
  const files = ["tools/car/parts-sweep.mjs", "tests/unit/parts-visual-distinctness.test.mjs"];
  return "^(" + [...dirs.map(ere), ...files.map((f) => ere(f) + "$")].join("|") + ")";
};

/** The suites of test:sweeps that do NOT measure the fleet build, keyed by
 *  the sources they read (verified by reading each suite: the `path.join`
 *  and import lines, not the comments). A rule's `ere` is ERE-and-JS like
 *  GEOMETRY_ERE. Order is irrelevant; a diff runs the union of every rule
 *  it matches, deduplicated, in test:sweeps order.
 *
 *  Not here, on purpose: js/game.js. No sweep suite reads it — grid-boxes
 *  measures the boxes the TRACK build paints and only mentions gridUp() in a
 *  comment — so a game.js edit needs no sweep, and that is the diff class
 *  that was paying for ten fleet rebuilds. */
function workerExtraPattern() {
  const mods = MANIFEST.TRACK_WORKER_EXTRA;
  if (!Array.isArray(mods) || !mods.length || mods.some((m) => typeof m !== "string" || !/^js\/[\w/-]+\.js$/.test(m))) {
    throw new Error("geometry-paths: TRACK_WORKER_EXTRA must name source modules — refusing an incomplete worker trigger");
  }
  return "^(" + mods.map((f) => ere(f) + "$").join("|") + ")";
}

const HAND_TARGETED = [
  { ere: "^(js/lighting/|js/render/shared/light-budget\\.js$|js/race/start-lights\\.js$)",
    suites: ["tests/unit/lamp-fixture-anchor.test.mjs"],
    why: "builds every circuit's lights from js/lighting/{frame-lights,knobs,lighting,track-lights}.js and light-budget.js, and hangs its start lamps with js/race/start-lights.js" },
  { ere: "^js/garage/pit-signs\\.js$",
    suites: ["tests/unit/pit-signs.test.mjs"],
    why: "the pit bay signs' atlas + decal (pick-tests routes this file to sweeps; the fleet trigger never did)" },
  { ere: workerExtraPattern(),
    suites: ["tests/unit/build-worker.test.mjs"],
    why: "the build worker imports TRACK_WORKER_EXTRA after TRACK_VM; its suite checks baked assets and transferable render chunks against the page build" },
  { ere: "^tools/gfx/gpu-game-check\\.mjs$",
    suites: ["tests/unit/build-worker.test.mjs"],
    why: "the worker profile test executes the GPU probe summary to verify worker CPU is counted once" },
  { ere: "^js/physics/debris-pools\\.js$",
    suites: ["tests/unit/debris-hazard-hint.test.mjs"],
    why: "the hazard projection reads debris-pools.js's source and builds the circuits it names" },
  { ere: "^(js/car/|tools/car/parts-sweep\\.mjs$)",
    suites: ["tests/unit/car-front-wing-width.test.mjs"],
    why: "builds the car through tools/car/parts-sweep.mjs (js/car/parts.js, car3d.js); no circuit" },
  { ere: "^js/render/shared/driving-line\\.js$",
    suites: ["tests/unit/driving-line.test.mjs", "tests/unit/driving-line-opts.test.mjs"],
    why: "the ribbon's layout on a synthetic stadium; builds no circuit. driving-line-opts reads the PALETTES table the LINE COLOUR row lists" },
  // 2026-10-09 (M36): the ratchet the suite reads. A baseline-only PR (raise or
  // lower one circuit's cap) matched no tier, so the suite that validates it ran
  // for the first time on a later unrelated geometry diff and reddened THAT one.
  // #6569 rank 3: the corner-frame roster moved here from the floor; its shrink-only baseline is
  // an input no fleet path names, so a baseline-only PR must still run the suite that reads it.
  { ere: "^tests/data/corner-frames-baseline\\.json$",
    suites: ["tests/unit/corner-frames-roster.test.mjs"],
    why: "the shrink-only baseline the roster half of the corner-frame guard reads (a deleted or grown row is red)" },
  { ere: "^tests/data/scenery-audit-baseline\\.json$",
    suites: ["tests/unit/scenery-ground-audit.test.mjs"],
    why: "the fleet baseline tools/track/ground-audit.cjs readBaseline() loads; a stale cap 'silently permits a regression' (the suite gates every circuit, APEX_CIRCUITS-scoped)" },
  // #2183: the stale-row policy scopes hard fails to the PR's circuits via
  // circuitsTouched(); a change to that scoping must re-prove the policy.
  { ere: "^tools/ci/select-specs\\.mjs$",
    suites: ["tests/unit/prop-clipping.test.mjs"],
    why: "the stale-baseline policy imports circuitsTouched() to decide which stale caps hard-fail on a PR" },
  { ere: "^js/ui/driving-line-opts\\.js$",
    suites: ["tests/unit/driving-line-opts.test.mjs"],
    why: "the sheet's store round-trip; builds no circuit" },
];

/** WHAT A SWEEP SUITE LOADS THROUGH ITS HELPERS (2026-11-10). The hand table
 *  above and deploy-tool.test.mjs's no-drift scan both read a suite's OWN
 *  source, so an input it loads through tests/helpers/ was invisible: editor-vm
 *  runs hash32, the six js/editor/ files and js/ui/track-maps.js into the VM
 *  that track-validate-fleet and kerb-berm-surface measure, and an edit to
 *  js/editor/validate.js alone ran neither (no fleet match, no TARGETED rule).
 *
 *  DERIVED, never retyped: from each test:sweeps suite, follow every path
 *  literal and relative import into tests/helpers/ (transitively), and collect
 *  each js/, tools/ and tests/helpers/ path the suite or a helper names (the
 *  helper files themselves included — a helper edit changes what the suite
 *  measures). Comments are stripped first, as in the no-drift scan. tools/ is
 *  collected but not followed: tools/manifest.cjs names every module in the
 *  game, and the fleet half already watches tools/(track|lib)/.
 *
 *  FAIL SAFE: a helper a suite names that cannot be read throws — ci.yml's
 *  filter turns the throw into run_all, deploy.mjs stops loudly. A derivation
 *  that guessed would be a filter that fails open. */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");

/** Repo-relative js/, tools/ and tests/helpers/ paths one source file names. */
export function fileReads(rel, src) {
  const body = stripComments(src);
  const lits = new Set();
  for (const m of body.matchAll(/["'`]((?:\.\.?\/)*(?:js|tools|tests\/helpers)\/[\w./-]+\.(?:js|mjs|cjs))["'`]/g)) lits.add(m[1]);
  for (const m of body.matchAll(/(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*["'`](\.\.?\/[\w./-]+\.(?:js|mjs|cjs))["'`]/g)) lits.add(m[1]);
  // path.join(ROOT, "js", "editor", "validate.js") — the split-segment spelling.
  for (const m of body.matchAll(/["'](js|tools)["']((?:\s*,\s*["'][\w.-]+["'])+)/g)) {
    lits.add(m[1] + "/" + [...m[2].matchAll(/["']([\w.-]+)["']/g)].map((x) => x[1]).join("/"));
  }
  const out = new Set();
  for (const l of lits) {
    const p = l.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(rel), l)) : l;
    if (/^(js|tools|tests\/helpers)\//.test(p) && /\.(js|mjs|cjs)$/.test(p)) out.add(p);
  }
  return [...out];
}

/** Everything `suite` loads, itself and its helpers transitively: { reads, helpers }. */
export function suiteReads(suite, root = ROOT) {
  const reads = new Set(), helpers = new Set(), queue = [suite], seen = new Set([suite]);
  while (queue.length) {
    const f = queue.shift();
    let src;
    try { src = fs.readFileSync(path.join(root, f), "utf8"); }
    catch (e) {
      throw new Error(`geometry-paths: ${f} (loaded by sweep suite ${suite}) cannot be read (${e.code || e.message}) — ` +
        "refusing to derive a trigger that cannot see what the suite loads");
    }
    for (const d of fileReads(f, src)) {
      reads.add(d);
      if (d.startsWith("tests/helpers/") && !seen.has(d)) { seen.add(d); helpers.add(d); queue.push(d); }
    }
  }
  reads.delete(suite);
  return { reads: [...reads].sort(), helpers: [...helpers].sort() };
}

/** One TARGETED rule per sweep suite for the inputs it reads that neither the
 *  fleet pattern nor a hand rule naming THAT suite already covers. */
export function derivedTargeted(suites = sweepOrder(), root = ROOT, hand = HAND_TARGETED) {
  if (!suites.length) throw new Error("geometry-paths: no test:sweeps suites to derive helper inputs from — " +
    "refusing a derived tier that would route nothing");
  const rules = [];
  for (const suite of suites) {
    const { reads, helpers } = suiteReads(suite, root);
    const extra = reads.filter((d) => !GEOMETRY_PATHS.test(d)
      && !hand.some((r) => r.suites.includes(suite) && new RegExp(r.ere).test(d)));
    if (!extra.length) continue;
    rules.push({ ere: "^(" + extra.map((f) => ere(f) + "$").join("|") + ")", suites: [suite], derived: true,
      why: `derived: what ${suite} loads${helpers.length ? " through " + helpers.join(", ") : ""} (suiteReads)` });
  }
  return rules;
}

export const TARGETED = [...HAND_TARGETED, ...derivedTargeted()];

/** THE DRAFT'S SHARE OF test:sweeps (#15439): the per-circuit limits and pins that turned a green draft red after
 *  `land` on 2026-12-29/30. pick-unit-slices.mjs draftCircuitPlan() picks from it; the ready run and the train keep the
 *  full set. `scoped` suites honour APEX_CIRCUITS and measure exactly the changed circuits; `fixed` suites build their
 *  own few circuits (seconds each) and run when the diff touches one of those, or the track engine under them. */
export const DRAFT_CIRCUIT_SUITES = {
  scoped: ["tests/unit/props-tri-ratchet.test.mjs", "tests/unit/lod-census.test.mjs"],
  fixed: ["tests/unit/baked-model-road-guard.test.mjs", "tests/unit/facade-surface.test.mjs",
    "tests/unit/props-hi-detail.test.mjs", "tests/unit/track-detail.test.mjs"],
};

/** The targeted suites a set of changed paths needs, in test:sweeps order,
 *  deduplicated. Empty when none of the rules match. The caller decides the
 *  fleet question first (GEOMETRY_PATHS, or a suite's own file changing):
 *  when the fleet runs, everything runs and this list is moot. */
export function targetedSuites(files, order = sweepOrder()) {
  const hit = new Set();
  for (const r of TARGETED) {
    const re = new RegExp(r.ere);
    if (files.some((f) => re.test(f))) for (const s of r.suites) hit.add(s);
  }
  const rank = new Map(order.map((s, i) => [s, i]));
  return [...hit].sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9) || a.localeCompare(b));
}

/** test:sweeps' file list from tests/groups.json — the one copy ci.yml and
 *  deploy.mjs both read (package.json's line is a wrapper since #5427). Empty
 *  (never a throw) here: ordering is cosmetic. */
export function sweepOrder() {
  try { return groupFiles("test:sweeps"); } catch (_) { return []; }
}

/** The alternatives this pattern names, split by shape, for the existence test
 *  in deploy-tool.test.mjs. `files` are `$`-anchored literals (one exact
 *  path); `dirs` are prefixes ending in `/`. Anything else is a pattern the
 *  test cannot check, and it fails rather than passing it over. */
export function namedPaths(pattern = GEOMETRY_ERE) {
  const body = pattern.replace(/^\^\(/, "").replace(/\)$/, "");
  const files = [], dirs = [], other = [];
  for (const alt of splitTop(body)) {
    const lit = alt.replace(/\\\./g, ".");
    if (lit.endsWith("$")) files.push(lit.slice(0, -1));
    else if (lit.endsWith("/") && !/[()|]/.test(lit)) dirs.push(lit);
    else if (/^[a-z]+\/\([a-z|]+\)\/$/.test(lit)) {                 // tools/(track|lib)/
      const [, head, inner] = lit.match(/^([a-z]+)\/\(([a-z|]+)\)\/$/);
      for (const part of inner.split("|")) dirs.push(`${head}/${part}/`);
    } else other.push(alt);
  }
  return { files, dirs, other };
}

/** Split an alternation on its TOP-LEVEL `|` only, so `tools/(track|lib)/`
 *  stays one alternative instead of becoming two broken halves. */
function splitTop(s) {
  const out = [];
  let depth = 0, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { cur += c + (s[++i] || ""); continue; }
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "|" && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

// CLI, guarded on being the ENTRY module: an importer with its own flags
// (deploy.mjs --json writes a machine verdict to stdout) must not have this
// printed into its output.
//   node tools/ci/geometry-paths.mjs --ere               # the fleet pattern, for ci.yml's grep
//   node tools/ci/geometry-paths.mjs --parts-ere         # the parts-census pattern, same shape
//   node tools/ci/geometry-paths.mjs --targeted <file>   # changed paths, one per line (or --null) -> the
//                                                        #   targeted suites, space-separated
//                                                        #   (empty output: none needed)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  if (!a.length || a[0] === "--help" || a[0] === "-h") {
    console.log("usage: node tools/ci/geometry-paths.mjs --ere | --parts-ere | --targeted <changed-files-list> [--null]\n"
      + "  --ere          the fleet-build path pattern, for ci.yml's grep\n"
      + "  --parts-ere    the parts-census pattern, same shape\n"
      + "  --targeted F   changed paths (one per line, or NUL-delimited with --null) -> targeted suites, space-separated");
  } else if (a[0] === "--ere") process.stdout.write(GEOMETRY_ERE);
  else if (a[0] === "--parts-ere") process.stdout.write(PARTS_ERE());
  else if (a[0] === "--targeted") {
    if (!a[1]) { console.error("usage: geometry-paths.mjs --targeted <changed-files-list>"); process.exit(2); }
    const input = fs.readFileSync(a[1], "utf8");
    const files = (a[2] === "--null" ? input.split("\0") : input.split("\n").map((l) => l.trim())).filter(Boolean);
    process.stdout.write(targetedSuites(files).join(" "));
  } else { console.error(`geometry-paths: unknown argument ${a[0]} (try --help)`); process.exit(2); }
}
