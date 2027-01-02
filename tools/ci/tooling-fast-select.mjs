// tooling-fast-select.mjs — which floor files a diff needs: the `--changed` selection behind tooling-fast.mjs, the
// sync-merge shortcut, the narrowable-infra classifiers and CI's guards scope. Pure over (paths, git, the tree's
// files); runs nothing. tooling-fast.mjs re-exports every name here, so `import … from "./tooling-fast.mjs"` callers
// (merge-gate's retest, verify-change, run-group, select-recall, sync-pr) are unchanged.
// @doc tooling-fast --changed: selectToolingFastChanged, selectAlwaysForChanged, guardsScope, pin index.
// @section runner
//
// Carved out of tooling-fast.mjs (#7935 m6, Bryce's `decision:` c7320610047): the runner and the selection had
// become one 1,900-line file whose two halves change for different reasons.
import { gitOut, gitRun } from "../lib/git-run.mjs";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { loadGroups } from "../gen/gen-test-groups.mjs";
import { DEPLOY_BRANCH, selectionReceipt, G_CONTRACT, ROSTER_MANIFEST, coupledTests } from "./pick-tests.mjs";
import { TRACKED, circuitsOf, circuitsTouched, isDocsOnly } from "./select-specs.mjs";
import { DOCS_FAST_TEST_FILES } from "./docs-fast-tests.mjs";
import { readImpactPins, pinKeyMatches } from "../lib/impact-map.mjs";
import { TOOLING_FAST_FILES, TIMINGS_FILE, loadTimings, shardsCoveringFiles, topicalPool, RATCHET_FRAGMENT, isPlanNeutralData }
  from "./lib/node-floor.mjs";
import { sweepFiles, sweepSeconds } from "./sweep-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Paths that force a full tooling-fast run in --changed mode (fail-safe). */
const TOOLING_FAST_CHANGED_RUN_ALL = [
  /^tests\/groups\.json$/,
  /^package(-lock)?\.json$/,
  /^playwright\.config\.js$/,
  /^tools\/gen\/gen-test-groups\.mjs$/,
  /^tools\/manifest\.cjs$/,
  /^index\.html$/,
  /^sw\.js$/,
  /^version\.json$/,
  /^\.github\/workflows\//,
  /^tests\/helpers\//,
  /^tools\/lib\//,
];

// `.codex/` and `.agents/` (the Codex config and skill mirror) are pinned like `.claude/` and `.cursor/`: without them
// an edit there matched no pin and ran the whole floor although agent-config and agent-surface name those paths
// (friction retro 2026-12-08 r2, R1-1 "an agent-surface file").
const PATH_PIN_RE = /["'`]((?:js|css|tools|types|desktop|docs|tests\/|index\.html|AGENTS\.md|CLAUDE\.md|README\.md|\.claude\/|\.cursor\/|\.codex\/|\.agents\/|sw\.js|version\.json)[^"'`]+)["'`]/g;

// The docs-only set is tools/ci/docs-fast-tests.mjs, the list the pre-commit hook's docs-only branch also runs (#5461).
// environment-json left it with the audit4 E1 floor carve (2026-10-26): its always-on topical group runs it on every
// CI run, and a docs-only change cannot touch .cursor/environment.json.
const DOCS_FAST_TESTS = new Set(DOCS_FAST_TEST_FILES);

// Relative import specifiers ("../../tools/ci/x.mjs"): resolved against the importing file, indexed by exact path (#3907).
const REL_PIN_RE = /["'`](\.{1,2}\/[^"'`\s]+)["'`]/g;

let _pinIndex = null;

function indexPathKey(map, key, testFile, exact = false) {
  const norm = key.replace(/\\/g, "/");
  let cur = norm;
  while (cur) {
    if (!map.has(cur)) map.set(cur, new Set());
    map.get(cur).add(testFile);
    const slash = cur.lastIndexOf("/");
    if (slash < 0) break;
    cur = cur.slice(0, slash);
    if (exact) break;
  }
}

/** `src` with its // and block comments blanked (string and template literals kept). A helper's doc comment is not
 *  a load: abs-src.mjs names js/game.js in one and 791 tests import it. Regex literals are not parsed (fail-wide). */
function stripJsComments(src) {
  let out = "", quote = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      out += c;
      if (c === "\\") { out += src[++i] ?? ""; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && src[i + 1] === "*") { const end = src.indexOf("*/", i + 2); i = end < 0 ? src.length : end + 1; out += " "; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
  }
  return out;
}

/** Program-level globals each js/ file assigns (the IIFE idiom: `const TrackSurface = (function () {` at column 0, or
 *  `window.PhysicsConsts = …`), as Map name → [file]. A test that reaches a module through a VM context
 *  (`ctx.TrackSurface`, `Tracks._vmContext.TrackSurface`) names no path, so without this an edit to
 *  js/track/core/surface.js selected none of kerb-by-corner, terrain-falloff or terrain-normals. */
const GLOBAL_DEF_RE = /^(?:(?:const|let|var)\s+|window\.)([A-Z][\w$]*)\s*=/gm;
function moduleGlobals(root = ROOT) {
  const out = new Map();
  const walk = (rel) => {
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { walk(r); continue; }
      if (!e.name.endsWith(".js")) continue;
      let src = "";
      try { src = fs.readFileSync(path.join(root, r), "utf8"); } catch (_) { continue; }
      GLOBAL_DEF_RE.lastIndex = 0;
      for (let m; (m = GLOBAL_DEF_RE.exec(src));) {
        // PascalCase only: an ALL_CAPS or one-letter name at column 0 is a file constant (game.js's FLAG, GAME_LAPS,
        // G) that tests spell for their own reasons; matching those took a game.js selection from 229 to 548 files.
        if (!/[a-z]/.test(m[1])) continue;
        if (!out.has(m[1])) out.set(m[1], []);
        if (!out.get(m[1]).includes(r)) out.get(m[1]).push(r);
      }
    }
  };
  walk("js");
  return out;
}

/** PIN-IGNORE MARKER (#14051, ruling c7893300686). A tooling test that quotes game paths only as fixture strings
 *  (`"js/game.js"` fed to a router, a ratchet table, a diff parser) declares it with one comment line:
 *    // pin-ignore: js/ css/
 *  Its own path literals and module-global names under those prefixes then pin nothing, so a js/-only diff stops
 *  paying for select-specs, merge-gate, deploy-tool … Relative imports and helper loads still pin (they are real
 *  loads). A game guard must never carry the marker: pin-ignore-lanes in tooling-fast-runner.test.mjs holds that. */
export const PIN_IGNORE_RE = /^[ \t]*(?:\/\/|\*|#)[ \t]*pin-ignore:[ \t]*([^\n]+)$/m;
export function pinIgnorePrefixes(src) {
  const m = PIN_IGNORE_RE.exec(String(src || ""));
  return m ? m[1].trim().split(/\s+/).filter((p) => /^[\w.-]+(?:\/[\w.-]+)*(?:\/|\.\w+)$/.test(p)) : [];
}
const ignoredBy = (prefixes) => (p) => prefixes.some((x) => p === x || p.startsWith(x) || p === x.replace(/\/$/, ""));

/** One source file's pins: its path literals and its relative imports resolved against its own directory.
 *  `code`: scan with comments stripped (helpers reached through a test's imports). `globals` (moduleGlobals):
 *  each module global the code names adds its defining js/ file to `globalPaths`. */
function sourcePins(f, root, cache, code = false, globals = null, opts = {}) {
  const norm = f.replace(/\\/g, "/");
  const key = (code ? "code:" : "") + norm;
  if (cache.has(key)) return cache.get(key);
  const out = { paths: [], rels: [], globalPaths: [] };
  cache.set(key, out);
  let src = "";
  try { src = fs.readFileSync(path.join(root, norm), "utf8"); } catch (_) { return out; }
  if (globals?.size) {
    const seen = new Set();
    for (const m of stripJsComments(src).matchAll(/\b[A-Z][\w$]*\b/g)) {
      if (seen.has(m[0])) continue;
      seen.add(m[0]);
      for (const file of globals.get(m[0]) || []) out.globalPaths.push(file);
    }
  }
  if (code) src = stripJsComments(src);
  PATH_PIN_RE.lastIndex = 0;
  let m;
  while ((m = PATH_PIN_RE.exec(src))) out.paths.push(m[1]);
  REL_PIN_RE.lastIndex = 0;
  while ((m = REL_PIN_RE.exec(src))) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(norm), m[1]));
    if (!rel.startsWith("../")) out.rels.push(rel);
  }
  // A test's own marker only (a helper's code read never carries one for its importers).
  const ignore = code ? [] : (opts.pinIgnore ? opts.pinIgnore(norm, src) : pinIgnorePrefixes(src));
  if (ignore.length) {
    const drop = ignoredBy(ignore);
    out.paths = out.paths.filter((p) => !drop(p));
    out.globalPaths = out.globalPaths.filter((p) => !drop(p));
    out.ignored = ignore;
  }
  return out;
}

const TEST_HELPER_RE = /^tests\/helpers\/.+\.(m?js|cjs)$/;

/** Map repo-relative paths → tooling-fast unit files that pin them in source. A test also pins what every
 *  tests/helpers file it imports pins, transitively: m4-repoint-pins reaches js/editor/randomise.js only through
 *  tests/helpers/editor-vm.mjs, so #9546's generate() change selected 84 tests and not the one pinning its hashes
 *  (train #9558, run 48180948854). Helper paths are indexed exactly, like any relative import; a helper's own pins
 *  are read from its code, not its comments, and indexed exactly too. */
export function buildToolingFastPinIndex(files = TOOLING_FAST_FILES, root = ROOT, { globals = moduleGlobals(root), pinIgnore = null } = {}) {
  const map = new Map();
  const cache = new Map();
  for (const f of files) {
    if (f.startsWith("//")) continue;
    const own = sourcePins(f, root, cache, false, globals, { pinIgnore });
    const dropOwn = own.ignored ? ignoredBy(own.ignored) : () => false;
    for (const p of own.paths) indexPathKey(map, p, f);
    // Exact, like a helper's load: naming `TrackSurface` is a use of js/track/core/surface.js, not of js/track/.
    for (const p of own.globalPaths) indexPathKey(map, p, f, true);
    const seen = new Set();
    for (const queue = [...own.rels]; queue.length;) {
      const rel = queue.shift();
      if (seen.has(rel)) continue;
      seen.add(rel);
      indexPathKey(map, rel, f, true);
      if (!TEST_HELPER_RE.test(rel)) continue;
      const h = sourcePins(rel, root, cache, true);
      // Exact: a helper's literal is a load, not a topic, so it gives no parent-directory key (a js/core/log.js
      // load under 194 more tests must not select them for every js/core edit). A directory literal keeps its
      // own key without the trailing slash, which an edit inside it reaches through walkPins.
      // The test's pin-ignore marker covers what its helpers quote too (game-source.mjs's GAME_REL as a fixture).
      for (const p of h.paths) if (!dropOwn(p)) indexPathKey(map, p.replace(/\/+$/, ""), f, true);
      queue.push(...h.rels);
    }
  }
  return map;
}

/** A unit-test target in tests/data/impact-map.d (any row of a key: `narrow`, `build`, a symbol name …). */
const IMPACT_UNIT_PIN_RE = /^tests\/unit\/[^/]+\.test\.[cm]?js$/;
let _impactFragments = null;

/** The unit tests the authored impact-map pins name for the changed paths (deep-test-truth R1: the browser selector
 *  read these pins, the unit floor never did, so editing a pinned source skipped its pinned unit test).
 *  `fragments` (readImpactPins' shape) is injectable for tests. */
function impactUnitPins(changed, fragments) {
  const frags = fragments || (_impactFragments ||= readImpactPins());
  const hit = new Set();
  for (const pins of frags) {
    for (const [key, row] of Object.entries(pins)) {
      if (!changed.some((f) => pinKeyMatches(key, String(f).replace(/\\/g, "/")))) continue;
      for (const t of Object.values(row).flat()) if (IMPACT_UNIT_PIN_RE.test(t)) hit.add(t);
    }
  }
  return [...hit].sort();
}

/** Disk cache for the default pin index. `--await` builds the index in the parent and again in the child, and a
 *  docs-only or leaf `--changed` run otherwise pays ~1 s of source scans before any test starts. Stamp is mtime+size
 *  of the indexed tests, their helpers, and js/ (module globals). A miss rebuilds; a write failure is ignored. */
export const PIN_INDEX_CACHE_FILE = path.join(ROOT, "artifacts/cache/tooling-fast-pin-index.json");

function walkRelFiles(root, rel, pred, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walkRelFiles(root, r, pred, out);
    else if (pred(r)) out.push(r);
  }
  return out;
}

/** Content stamp for the pin-index cache. Pure over the tree's stats. */
export function pinIndexStamp(files, root = ROOT) {
  const extra = [
    ...walkRelFiles(root, "tests/helpers", (f) => /\.(?:m?js|cjs)$/.test(f)),
    ...walkRelFiles(root, "js", (f) => f.endsWith(".js")),
  ];
  const all = [...new Set([...files, ...extra])].sort();
  const h = createHash("sha256");
  h.update("pin-index-v1\n");
  for (const f of all) {
    try {
      const st = fs.statSync(path.join(root, f));
      h.update(`${f}\0${st.mtimeMs}\0${st.size}\n`);
    } catch {
      h.update(`${f}\0missing\n`);
    }
  }
  return h.digest("hex");
}

function mapToCache(map) {
  return Object.fromEntries([...map.entries()].map(([k, set]) => [k, [...set].sort()]));
}

function cacheToMap(obj) {
  return new Map(Object.entries(obj).map(([k, arr]) => [k, new Set(arr)]));
}

/** Load the pin index from `cachePath` when the stamp matches; otherwise build and rewrite the cache. */
export function loadCachedPinIndex(files, { root = ROOT, cachePath = PIN_INDEX_CACHE_FILE } = {}) {
  const stamp = pinIndexStamp(files, root);
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (raw && raw.stamp === stamp && raw.map && typeof raw.map === "object") return cacheToMap(raw.map);
  } catch { /* miss */ }
  const map = buildToolingFastPinIndex(files, root);
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const temp = `${cachePath}.${process.pid}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ stamp, map: mapToCache(map) }));
    fs.renameSync(temp, cachePath);
  } catch { /* a cache; selection still works from the in-memory map */ }
  return map;
}

function pinIndex() {
  // The floor plus the always-on topical pool: --changed may select either.
  if (!_pinIndex) _pinIndex = loadCachedPinIndex([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _pinIndex;
}

/** The floor and topical tests that name exactly `file` (its own pin-index key, no parent directory). */
export const testsPinning = (file) => [...(pinIndex().get(String(file).replace(/\\/g, "/")) || [])];

/** The tooling-fast files ci.yml's four Structural guards shards ran for this diff: the whole floor when
 *  guardsScope says full, else exactly the `--changed` selection (sync-merge shortcut included). run-group.mjs
 *  `--skip-tf` subtracts THIS, not the whole floor: subtracting every tooling-fast member while guards ran a
 *  selection left game-vm, physics-characterization-vm, real-replay-vm (and more) in no PR job (audit W6).
 *  @returns {{ mode: "full" | "changed", reason: string, files: string[] }} */
export function guardsRanFiles(changed, eventName, opts = {}) {
  const scope = guardsScope(changed, eventName, opts.headRef === undefined ? {} : { headRef: opts.headRef });
  const floor = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  if (scope.mode === "full") return { ...scope, files: floor };
  const meta = opts.synced ? selectSyncMerge(opts.synced, opts) : selectToolingFastChanged(changed, opts);
  return { ...scope, files: meta.files, selection: meta.reason };
}

/**
 * #2890 — TRACKED / RUN_ALL paths that may stay narrow when their DIFF content
 * is benign (script-tag-only index.html, scripts/version-only package.json,
 * cache-version-only sw.js). select-specs TRACKED is unchanged: CI browser
 * selection still fail-safes on the path alone.
 */
export const NARROWABLE_INFRA = Object.freeze(["index.html", "package.json", "sw.js"]);

/** Unit tests seeded when a narrowable infra path is benign (#2890). */
export const NARROW_INFRA_TESTS = Object.freeze({
  "index.html": Object.freeze([
    "tests/unit/load-order.test.mjs",
    "tests/unit/shell-ids.test.mjs",
    "tests/unit/circuit-count-shell.test.mjs",
  ]),
  "package.json": Object.freeze([
    "tests/unit/change-driver-tools.test.mjs",
    "tests/unit/docs-integrity.test.mjs",
    "tests/unit/generated-docs.test.mjs",
  ]),
  "sw.js": Object.freeze([
    "tests/unit/service-worker.test.mjs",
    "tests/unit/sw-build-meta.test.mjs",
    "tests/unit/a11y-pwa-pass.test.mjs",
    "tests/unit/load-order.test.mjs",
  ]),
});

/**
 * GENERATED FILES -> their SOURCE (orchestration review 2026-10-29, Part 1 finding 2). A generated file is the
 * output of a generator, so a diff in it proves nothing the generator's `gen:check` does not: widening to the
 * whole floor on it measured 630-1261 s per run. These are dropped from the selection and replaced by
 * `genCheck` (the runner executes `npm run gen:check`, which regenerates each from its source and compares) plus
 * the tests that pin the generated file. `source` is the authored input; when it is ALSO in the diff it widens
 * (or not) on its own merits, so the mapping never hides an authored change.
 *   always: the whole file is generator output.   blocks: only its `@gen-shell` regions are (the rest is authored).
 */
export const GENERATED_FILES = Object.freeze({
  "js/roster.js": { source: "js/circuits/*.js", always: true },
  "tests/data/impact-map.json": { source: "tests/specs/*", always: true },
  "tests/data/ratchets.json": { source: "tests/data/ratchets.d/*.json", always: true },
  "docs/agent-index.json": { source: "tools/docs/gen-agent-index.mjs", always: true },
  "docs/agent-output/catalog.json": { source: "tools/gen/gen-output-surface.mjs", always: true },
  "tools/README.md": { source: "tools/**/@doc headers", always: true },
  "CHANGELOG.md": { source: "docs/changelog.d/*", always: true },
  "version.json": { source: "tools/ci/bump-cache.mjs", always: true },
  "index.html": { source: "tools/manifest.cjs", blocks: true },
  "sw.js": { source: "tools/manifest.cjs", blocks: true },
  "tools/carview.html": { source: "tools/manifest.cjs", blocks: true },
});

/**
 * GENERATOR SOURCES -> the test that runs that generator's `--check` (#6380). Some committed docs are generated from
 * a comment inside authored files, so an edit to that comment makes the doc stale while the doc itself is not in the
 * diff: GENERATED_FILES above never sees it and no test names the edited file, so the pin index selects nothing that
 * runs the check. #6368's `c3a4ef4b` changed js/camera/cam-picker.js's header line, `--changed` selected 219 files
 * without gen-arch-table.test.mjs, and CI's guards-d shard caught docs/ARCHITECTURE.md stale (run 45480555321).
 * An authored path matching `source` seeds `test` into every narrowed selection.
 */
export const GENERATOR_SOURCE_TESTS = Object.freeze([
  // docs/ARCHITECTURE.md module index: the first sentence of each js/ file's header (tools/gen/gen-arch-table.mjs).
  Object.freeze({ source: /^js\/.+\.js$/, test: "tests/unit/gen-arch-table.test.mjs" }),
  // tools/README.md: each tools/ script's `@doc` header line (tools/gen/gen-tools-readme.mjs).
  Object.freeze({ source: /^tools\/.+\.(mjs|cjs|js)$/, test: "tests/unit/generated-docs.test.mjs" }),
]);

/** The generator-check tests that `changed` (authored paths) makes due. */
export function generatorSourceTests(changed) {
  const out = new Set();
  for (const f of changed) {
    const norm = String(f).replace(/\\/g, "/");
    for (const { source, test } of GENERATOR_SOURCE_TESTS) if (source.test(norm)) out.add(test);
  }
  return out;
}

/** Tests every generated-only diff runs beside `gen:check`. */
export const GENERATED_SEED_TESTS = Object.freeze([
  "tests/unit/generated-docs.test.mjs",
  "tests/unit/docs-integrity.test.mjs",
]);

/** `text` with every `@gen-shell:NAME` ... `/@gen-shell:NAME` region (markers included) removed. */
export function stripGenShellBlocks(text) {
  const out = [];
  let open = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /(\/?)@gen-shell:([\w:-]+)/.exec(line);
    if (open) {
      if (m && m[1] === "/" && m[2] === open) open = null;
      continue;
    }
    if (m && m[1] !== "/") { open = m[2]; continue; }
    out.push(line);
  }
  return out.join("\n");
}

/** True when two texts differ only inside `@gen-shell` regions. */
export function isGenShellOnlyChange(before, after) {
  return stripGenShellBlocks(before) === stripGenShellBlocks(after);
}

function readGenPair(file, opts = {}) {
  if (opts.filePairs && opts.filePairs[file]) return opts.filePairs[file];
  // An injected diff with no before/after pair is authoritative and unprovable here: authored (fail-safe).
  if (opts.fileDiffs && Object.prototype.hasOwnProperty.call(opts.fileDiffs, file)) return null;
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = gitOut(["merge-base", "HEAD", ref], { cwd: root });
    const before = gitOut(["show", `${base}:${file}`], { cwd: root, trim: false });
    return { before, after: fs.readFileSync(path.join(root, file), "utf8") };
  } catch (_) {
    return null;
  }
}

/** The changed paths that are generator output only (see GENERATED_FILES); fail-safe: unreadable -> authored. */
export function generatedOnlyPaths(changed, opts = {}) {
  const out = [];
  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    const g = GENERATED_FILES[norm];
    if (!g) continue;
    if (g.always) { out.push(norm); continue; }
    const pair = readGenPair(norm, opts);
    if (pair && isGenShellOnlyChange(pair.before, pair.after)) out.push(norm);
  }
  return out;
}

/**
 * A deploy-tip SYNC: HEAD is a merge and every path it changed against the first parent holds the second
 * parent's content (no hand-resolved conflict, nothing authored). The branch's own commits were verified by the
 * push before it, so the merge needs `gen:check` and docs-integrity, not the floor.
 * Also null: a dirty tree, a second parent that is not on the deploy branch, a HEAD already on it (`opts.tipRef` overrides the ref, null skips).
 * @returns {string[]|null} the paths the merge brought, or null when HEAD is not a pure sync
 */
export function syncMergePaths(root = ROOT, opts = {}) {
  const git = (...a) => gitOut(a, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  try {
    const parents = git("rev-list", "--parents", "-n", "1", "HEAD").split(/\s+/).slice(1);
    if (parents.length !== 2) return null;
    const [p1, p2] = parents;
    // Uncommitted edits are authored work the merge says nothing about.
    if (git("status", "--porcelain")) return null;
    // The second parent must BE deploy history and HEAD must not be (the deploy tip is itself a merge commit).
    const reach = (a, b) => gitRun(["merge-base", "--is-ancestor", a, b], { cwd: root }).code === 0;
    const tipRef = `origin/${DEPLOY_BRANCH}`;
    if (opts.tipRef !== null && (!reach(p2, opts.tipRef || tipRef) || reach("HEAD", opts.tipRef || tipRef))) return null;
    const paths = git("diff", "--name-only", p1, "HEAD").split("\n").filter(Boolean);
    if (!paths.length) return null;
    const blob = (rev, f) => { try { return git("rev-parse", "--verify", "-q", `${rev}:${f}`); } catch (_) { return ""; } };
    for (const f of paths) if (blob("HEAD", f) !== blob(p2, f)) return null;
    return paths;
  } catch (_) {
    return null;
  }
}

/**
 * An UNCOMMITTED merge (#8584 row 1): MERGE_HEAD exists. The tree is dirty, so syncMergeScope and syncMergePaths
 * refuse it and `--changed` fell back to the branch diff against the OLD merge base, which holds every tip path: the
 * whole floor, 10-19 min per synced PR. The floor refuses instead of scoping the in-progress merge: a conflicted
 * merge has no tree worth measuring (unmerged entries, markers), and a clean one is one `git commit` away from the
 * committed-sync scope syncMergeScope already proves. One rule is right for both.
 * @returns {{ sha: string, unmerged: string[] }|null}
 */
export function mergeInProgress(root = ROOT) {
  const r = gitRun(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: root });
  const sha = r.code === 0 ? String(r.out || "").trim() : "";
  if (!sha) return null;
  const u = gitRun(["diff", "--name-only", "--diff-filter=U"], { cwd: root });
  return { sha, unmerged: String(u.out || "").split("\n").map((l) => l.trim()).filter(Boolean) };
}

/** The one-line refusal for mergeInProgress (sync-pr.md: `git add` / commit → `tooling-fast --changed`). */
export function mergeInProgressMessage(m) {
  const state = m.unmerged.length ? `; ${m.unmerged.length} unmerged path(s)): resolve them, then` : "):";
  return `[tooling-fast] merge in progress (MERGE_HEAD ${m.sha.slice(0, 7)}${state} commit the merge first (sync-pr.md:37); ` +
    "the committed sync scopes the floor to what the merge decided";
}

/** deploy.mjs's `REGEN_MESSAGE`: the commit `regenerateDerived` adds on top of a sync merge (prepush-floor.test.mjs pins them equal). */
export const SYNC_REGEN_SUBJECT = "merge: regenerate derived files on the union (npm run gen)";

/**
 * A deploy-tip sync, pure or not, with the paths the MERGE itself decided (2026-11-10, docs/archive/notes/TOOLING-HUNT-2026-11-09.md).
 * `syncMergePaths` is all-or-nothing: one regenerated digest (tools/shot/scenery-locations.json on 8 of 14 real syncs)
 * or one auto-merged file sent the sync back to the whole branch diff, which the push before it had already verified.
 * Here HEAD is the sync merge, or deploy.mjs's regen commit right on top of it, and `impure` is every path whose merged
 * content neither side verified: a path BOTH sides changed since the merge base (hand-resolved, or one side dropped)
 * and a path whose content is not the tip's (regenerated or hand-edited in the merge). A both-sides path git merged
 * with no conflict and HEAD left as git wrote it is `clean`, not impure (cleanAutoMerged).
 * Same refusals as syncMergePaths: a dirty tree, a second parent off the deploy branch, a HEAD already on it.
 * LOCAL ONLY: the CLI ignores it under GITHUB_ACTIONS, so CI's proof of the pushed head is unchanged.
 * @returns {{ paths: string[], impure: string[], clean: string[] }|null}
 */
export function syncMergeScope(root = ROOT, opts = {}) {
  const git = (...a) => gitOut(a, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  try {
    if (git("status", "--porcelain")) return null;
    let merge = "HEAD";
    let parents = git("rev-list", "--parents", "-n", "1", merge).split(/\s+/).slice(1);
    if (parents.length === 1 && git("log", "-1", "--format=%s", "HEAD") === SYNC_REGEN_SUBJECT) {
      merge = parents[0];
      parents = git("rev-list", "--parents", "-n", "1", merge).split(/\s+/).slice(1);
    }
    if (parents.length !== 2) return null;
    const [p1, p2] = parents;
    const reach = (a, b) => gitRun(["merge-base", "--is-ancestor", a, b], { cwd: root }).code === 0;
    const tipRef = `origin/${DEPLOY_BRANCH}`;
    if (opts.tipRef !== null && (!reach(p2, opts.tipRef || tipRef) || reach("HEAD", opts.tipRef || tipRef))) return null;
    const names = (...a) => git("diff", "--name-only", ...a).split("\n").filter(Boolean);
    const paths = names(p1, "HEAD");
    if (!paths.length) return null;
    const base = git("merge-base", p1, p2);
    const mine = new Set(names(base, p1));
    const both = names(base, p2).filter((f) => mine.has(f));
    const blob = (rev, f) => { try { return git("rev-parse", "--verify", "-q", `${rev}:${f}`); } catch (_) { return ""; } };
    const notTips = paths.filter((f) => blob("HEAD", f) !== blob(p2, f));
    const decided = [...new Set([...both, ...notTips])].sort();
    // GIT'S OWN CLEAN MERGE IS NOT A DECISION (research-ci row 2, #8583 A4): a both-sides path whose content at HEAD
    // is exactly what `git merge-tree` writes for p1 + p2 with no conflict was merged by git, not by the syncer, and
    // CI proves the pushed head. Before, every such path re-ran its own tests: a both-sides tools/manifest.cjs widened
    // the sync floor to 16-19 min (6 syncs, 92 min). A conflicted, hand-edited or regenerated path stays impure.
    const clean = cleanAutoMerged(git, p1, p2, decided, (f) => blob("HEAD", f));
    return { paths, impure: decided.filter((f) => !clean.has(f)), clean: [...clean].sort() };
  } catch (_) {
    return null;
  }
}

/**
 * The paths among `candidates` that git merged with no conflict and that HEAD holds unchanged: `git merge-tree
 * --write-tree` re-runs the merge of p1 and p2 without touching the tree, then each path's blob in its result is
 * compared with HEAD's. Fail-safe: a merge-tree that cannot run (old git, bad rev) returns an empty set, so every
 * path stays impure.
 * @returns {Set<string>}
 */
export function cleanAutoMerged(git, p1, p2, candidates, headBlob) {
  const out = new Set();
  if (!candidates.length) return out;
  let text;
  try { text = git("merge-tree", "--write-tree", "--name-only", "--no-messages", p1, p2); }
  catch (e) {
    // Exit 1 is "merged with conflicts": stdout still holds the tree and the conflicted names.
    if (e && e.status === 1 && e.stdout) text = String(e.stdout).trim();
    else return out;
  }
  const [tree, ...conflicted] = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!/^[0-9a-f]{40,64}$/.test(tree || "")) return out;
  const conflict = new Set(conflicted);
  for (const f of candidates) {
    if (conflict.has(f)) continue;
    let merged = "";
    try { merged = git("rev-parse", "--verify", "-q", `${tree}:${f}`); } catch (_) { merged = ""; }
    if (merged && merged === headBlob(f)) out.add(f);
  }
  return out;
}

/**
 * Selection for a sync merge: `gen:check` plus the docs tests, plus — when `opts.impure` names paths the merge itself
 * decided (syncMergeScope) — what `--changed` selects for THOSE paths alone. An impure path that forces the whole floor
 * still forces it (the returned `widened` says which).
 */
export function selectSyncMerge(paths, opts = {}) {
  const allFiles = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  const seeds = allFiles.filter((f) => GENERATED_SEED_TESTS.includes(f));
  const impure = opts.impure || [];
  if (!impure.length) return { files: seeds, reason: "sync-merge", genCheck: true, shards: shardsCoveringFiles(seeds, allFiles), changed: paths.length };
  const { impure: _drop, ...inner } = opts;
  const sel = selectToolingFastChanged(impure, inner);
  const pool = [...allFiles, ...sel.files.filter((f) => !allFiles.includes(f))];
  const want = new Set([...seeds, ...sel.files]);
  const files = pool.filter((f) => want.has(f));
  return { ...sel, files, reason: `sync-merge+${sel.reason}`, genCheck: true, shards: shardsCoveringFiles(files.filter((f) => allFiles.includes(f)), allFiles), changed: paths.length, impure: impure.length };
}

/** Content lines of a unified diff (added/removed only). `---`/`+++` are file headers only outside a hunk:
 *  a hunk runs from its `@@ -a,b +c,d @@` line for b old and d new lines, so a removed `--x: 1` or an added
 *  `++i;` inside it is content (#11484 m2). A header with no counts keeps the hunk open to the next `diff `. */
export function unifiedDiffContentLines(diffText) {
  const out = [];
  let oldLeft = 0, newLeft = 0, inHunk = false;
  for (const line of String(diffText || "").split(/\r?\n/)) {
    if (line.startsWith("diff ")) { inHunk = false; continue; }
    if (line.startsWith("@@")) {
      const m = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      oldLeft = m ? (m[1] == null ? 1 : +m[1]) : Infinity;
      newLeft = m ? (m[2] == null ? 1 : +m[2]) : Infinity;
      inHunk = oldLeft > 0 || newLeft > 0;
      continue;
    }
    if (!inHunk) continue;   // ---/+++, index, mode lines: headers
    if (line[0] === "\\") continue;
    if (!line.length) { oldLeft--; newLeft--; }   // a blank context line whose leading space was stripped
    else if (line[0] === "+") { out.push(line.slice(1)); newLeft--; }
    else if (line[0] === "-") { out.push(line.slice(1)); oldLeft--; }
    else if (line[0] === " ") { oldLeft--; newLeft--; }
    if (oldLeft <= 0 && newLeft <= 0) inHunk = false;
  }
  return out;
}

/** True when every changed line is a single-line `<script …></script>` (or blank / gen-shell scripts marker). */
export function isScriptTagOnlyIndexHtmlDiff(diffText) {
  const lines = unifiedDiffContentLines(diffText);
  if (!lines.length) return false;
  return lines.every((raw) => {
    const t = raw.trim();
    if (!t) return true;
    if (/^<!--\s*\/?@gen-shell:scripts\s*-->$/.test(t)) return true;
    if (/^<!--\s*@gen-shell:\/scripts\s*-->$/.test(t)) return true;
    if (/^<script\b[^>]*>\s*<\/script>$/i.test(t)) return true;
    if (/^<script\b[^>]*\/>$/i.test(t)) return true;
    return false;
  });
}

/** True when only top-level `scripts` and/or `version` differ between two package.json texts. */
export function isScriptsOnlyPackageJsonDiff(beforeText, afterText) {
  let before, after;
  try {
    before = JSON.parse(beforeText);
    after = JSON.parse(afterText);
  } catch (_) {
    return false;
  }
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return false;
  const keysB = Object.keys(before).sort();
  const keysA = Object.keys(after).sort();
  if (keysB.join("\0") !== keysA.join("\0")) return false;
  for (const k of keysB) {
    if (k === "scripts" || k === "version") continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) return false;
  }
  return true;
}

/** True when every changed sw.js line is a cache/version constant assignment or a comment. */
export function isVersionOnlySwJsDiff(diffText) {
  const lines = unifiedDiffContentLines(diffText);
  if (!lines.length) return false;
  return lines.every((raw) => {
    const t = raw.trim();
    if (!t) return true;
    if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("*/")) return true;
    return /^(?:const|let|var)\s+\w*(?:VERSION|CACHE|BUILD|PREFIX|STAMP)\w*\s*=/.test(t);
  });
}

/** Human reason fragment for a WIDENED line when a narrowable path is NOT benign. */
function narrowWidenReason(file) {
  if (file === "index.html") return "index.html non-script change";
  if (file === "package.json") return "package.json non-scripts change";
  if (file === "sw.js") return "sw.js non-version change";
  return `${file} infra change`;
}

/** Read a file's unified diff vs opts.diffBase (or origin/DEPLOY); opts.fileDiffs overrides. */
function readNarrowDiff(file, opts = {}) {
  if (opts.fileDiffs && Object.prototype.hasOwnProperty.call(opts.fileDiffs, file)) {
    return opts.fileDiffs[file];
  }
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = gitOut(["merge-base", "HEAD", ref], { cwd: root });
    return gitOut(["diff", "-U0", base, "--", file], { cwd: root, trim: false });
  } catch (_) {
    return null;
  }
}

/** before/after text for package.json; opts.filePairs overrides. */
function readPackagePair(opts = {}) {
  if (opts.filePairs && opts.filePairs["package.json"]) return opts.filePairs["package.json"];
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = gitOut(["merge-base", "HEAD", ref], { cwd: root });
    const before = gitOut(["show", `${base}:package.json`], { cwd: root, trim: false });
    const after = fs.readFileSync(path.join(root, "package.json"), "utf8");
    return { before, after };
  } catch (_) {
    return null;
  }
}

/** Source directories a VM-build test reads through a builder it imports, never by name, so no path pin links them
 *  (#13782: tests/unit/scenery-baked-models-pin.test.mjs builds circuits through tools/lib/track-build-vm.cjs; PR #13742
 *  changed js/track/scenery/ and its shards skipped the pin, train #13773 went red on it). A path under a key selects
 *  its tests in `--changed`, and so in the CI guards shards that run the same selection (guardsRanFiles).
 *  A circuit's own scenery file routes only where a pin fully builds that circuit (#14322): baked-models builds monza,
 *  cota and singapore, small-carves builds qatar. */
const SCENERY_PINS = Object.freeze(["tests/unit/scenery-baked-models-pin.test.mjs", "tests/unit/scenery-small-carves-pin.test.mjs"]);
const VM_BUILD_ROUTES = Object.freeze({
  "js/track/scenery/": Object.freeze([SCENERY_PINS[0]]),
  ...Object.fromEntries(["monza", "cota", "singapore", "qatar"].map((id) => [`js/circuits/scenery/${id}.js`, SCENERY_PINS])),
});

/** The VM_BUILD_ROUTES tests one changed path selects. */
function vmBuildRouteTests(file, routes = VM_BUILD_ROUTES) {
  const norm = String(file).replace(/\\/g, "/");
  const out = [];
  for (const [dir, tests] of Object.entries(routes)) if (norm.startsWith(dir)) out.push(...tests);
  return out;
}

/** tests/groups.json, the one RUN_ALL path most PRs touch: every new unit test registers there (46 of 237 merged
 *  PRs ran the whole floor for it, lens 11 N7). */
export const GROUPS_JSON = "tests/groups.json";

/** What a tests/groups.json edit changed, from its two texts. `benign` when the ONLY difference is file entries that
 *  were ADDED to a list or MOVED between lists (`toolingFast` rows and each group's `files`): every other key, every
 *  comment row and the set of groups must be identical, and no file may leave every list (a removal un-registers a
 *  test, which only the whole floor's contract tests can judge). `files`: the entries whose membership changed. Pure. */
export function groupsMembershipDelta(beforeText, afterText) {
  let before, after;
  try { before = JSON.parse(beforeText); after = JSON.parse(afterText); } catch (_) { return { benign: false, files: [] }; }
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObj(before) || !isObj(after)) return { benign: false, files: [] };
  const isFileRow = (x) => typeof x === "string" && !x.startsWith("//");
  const member = new Map();   // file -> [lists before, lists after]
  const note = (file, list, side) => {
    if (!member.has(file)) member.set(file, [new Set(), new Set()]);
    member.get(file)[side].add(list);
  };
  // The document with every file row taken out: what is left must not have changed.
  const strip = (doc, side) => {
    const out = { ...doc };
    if (Array.isArray(doc.toolingFast)) {
      out.toolingFast = doc.toolingFast.filter((x) => !isFileRow(x));
      for (const f of doc.toolingFast.filter(isFileRow)) note(f, "toolingFast", side);
    }
    if (isObj(doc.groups)) {
      out.groups = {};
      for (const [name, entry] of Object.entries(doc.groups)) {
        if (isObj(entry) && Array.isArray(entry.files) && entry.files.every((x) => typeof x === "string")) {
          out.groups[name] = { ...entry, files: [] };
          for (const f of entry.files) note(f, name, side);
        } else out.groups[name] = entry;
      }
    }
    return JSON.stringify(out);
  };
  if (strip(before, 0) !== strip(after, 1)) return { benign: false, files: [] };
  const files = [];
  for (const [file, [b, a]] of member) {
    if (!a.size) return { benign: false, files: [] };   // left every list
    if (b.size !== a.size || [...b].some((l) => !a.has(l))) files.push(file);
  }
  return { benign: true, files: files.sort() };
}

/** before/after text of a tracked file vs the deploy merge-base; opts.filePairs overrides. null when unreadable. */
function readFilePair(file, opts = {}) {
  if (opts.filePairs && opts.filePairs[file]) return opts.filePairs[file];
  const root = opts.root || ROOT;
  const ref = opts.diffBase || `origin/${DEPLOY_BRANCH}`;
  try {
    const base = gitOut(["merge-base", "HEAD", ref], { cwd: root });
    const before = gitOut(["show", `${base}:${file}`], { cwd: root, trim: false });
    return { before, after: fs.readFileSync(path.join(root, file), "utf8") };
  } catch (_) {
    return null;
  }
}

/**
 * Classify a narrowable infra path. Returns { benign, widenReason } — benign
 * false (and widenReason set) when the diff cannot be proven narrow (fail-safe).
 */
export function classifyNarrowableInfra(file, opts = {}) {
  const norm = String(file || "").replace(/\\/g, "/");
  if (norm === "index.html") {
    const diff = readNarrowDiff(norm, opts);
    if (diff == null) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isScriptTagOnlyIndexHtmlDiff(diff)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  if (norm === "package.json") {
    const pair = readPackagePair(opts);
    if (!pair) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isScriptsOnlyPackageJsonDiff(pair.before, pair.after)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  if (norm === "sw.js") {
    const diff = readNarrowDiff(norm, opts);
    if (diff == null) return { benign: false, widenReason: narrowWidenReason(norm) };
    return isVersionOnlySwJsDiff(diff)
      ? { benign: true, widenReason: null }
      : { benign: false, widenReason: narrowWidenReason(norm) };
  }
  return { benign: false, widenReason: `${norm} infra change` };
}

/** The CI-only VM group: test:game-vm (= vm-a ∪ vm-b1 ∪ vm-b2). Its suites boot the game and run for minutes, so
 *  the floor never runs them (QUICK_GATE_VM is the exception) and before #8353 row 7 `--changed` could not reach them either: about half of the red
 *  unit jobs in the review's sample were these files, one branch red five times on ai-field-spread-vm. */
export const GATE_VM_GROUP = "test:game-vm";

/** test:game-vm files that are in neither the floor nor the topical pool. */
export function gateVmPool(groups = loadGroups().groups, floor = TOOLING_FAST_FILES, topical = topicalPool(groups, floor)) {
  const have = new Set([...floor, ...topical]);
  return [...new Set(groups[GATE_VM_GROUP]?.files || [])].filter((f) => !have.has(f)).sort();
}

let _vmPinIndex = null;
function vmPinIndex() {
  if (!_vmPinIndex) _vmPinIndex = buildToolingFastPinIndex(gateVmPool());
  return _vmPinIndex;
}

/** THE QUICK ONES RUN BY DEFAULT (#16660 m1). A `--changed` floor passed and CI then failed on a suite the floor had
 *  only listed (#16387, #16411, #16484: a new car field; #16372: "netPlay is not defined"). These three cost 3.2, 16.7
 *  and 6.3 s alone, so selectToolingFastChanged puts one the diff reaches in `files`; the CI guards shards then run it
 *  and run-group `--skip-tf` drops it from its VM job. car-fields-vm (47.7 s) stays behind `--with-vm`.
 *  The value is what reaches the suite beyond the paths it names: car-field-writes scans every file of
 *  tools/check/car-field-writes.mjs scopeFiles(); quali-handoff-vm stands in for the js/net/ side of the friend-race
 *  qualifying handoff (finishStart, netPlay, the peer-lap wire) and so names none of those files. */
const QUICK_GATE_VM = Object.freeze({
  "tests/unit/car-field-writes.test.mjs": /^js\/(?:game|physics\/[^/]+|race\/[^/]+)\.js$/,
  "tests/unit/car-fields-lifetimes-vm.test.mjs": null,
  "tests/unit/quali-handoff-vm.test.mjs": /^js\/net\/(?:lobby|netplay|quali-wire)\.js$/,
});

/** The gate-only VM suites a diff reaches: a changed path one of them names EXACTLY (no directory walk: a VM file
 *  that names one js/physics/ file is not evidence for every other one) or its QUICK_GATE_VM pattern matches, or a
 *  changed VM file itself. All but the quick ones are reported as `vm` beside the selection, never folded into
 *  `files`: the merge gate's retest and the CI guards shards read `files`, and these suites have their own CI jobs.
 *  `--with-vm` runs them locally. */
export function gateVmMatches(changed, { vmFiles, index } = {}) {
  const pool = vmFiles || gateVmPool();
  if (!pool.length) return [];
  const set = new Set(pool);
  const idx = index || (vmFiles ? buildToolingFastPinIndex(pool) : vmPinIndex());
  const out = new Set();
  for (const f of changed) {
    const norm = String(f).replace(/\\/g, "/");
    if (set.has(norm)) out.add(norm);
    if (!/\.[^/]+$/.test(norm)) continue;
    for (const t of idx.get(norm) || []) if (set.has(t)) out.add(t);
    for (const [t, re] of Object.entries(QUICK_GATE_VM)) if (re?.test(norm) && set.has(t)) out.add(t);
  }
  return [...out].sort();
}

/** Every css/ edit runs the floor's whole-tree CSS scans (tests/unit/css-*): they read css/ by directory, so no
 *  file pin names the edited sheet and a CSS-only change selected 0 of them (#8353 row 7, run 46819631368). */
export const CSS_SCAN_TEST_RE = /^tests\/unit\/css-[^/]+\.test\.mjs$/;

/** WHOLE-TREE CSS SCANNERS NOT NAMED css-* (lens 18, 2026-12-03). The css-* rule above missed the two files that
 *  failed #8351 on css/overlays.css (runs 47072087864, 47076774994): scroll-strips.test.mjs lists css/ itself and
 *  class-usage.test.mjs scans it through tools/check/class-usage.mjs, so neither names a sheet. Read from the files:
 *  a test whose source lists a directory and joins the bare `css` dir, or takes the all-sheets list (CSS_SOURCES).
 *  A scanner that reaches css/ only through a tool cannot be seen in its own source and is named in
 *  CSS_TREE_SCAN_VIA_TOOL. Capped like the roster readers (committed timing over ROSTER_READER_MAX_MS stays out:
 *  select-specs 192 s and stage-minify 70 s match the pattern and say nothing about a sheet). */
export const CSS_TREE_SCAN_VIA_TOOL = Object.freeze(["tests/unit/class-usage.test.mjs"]);
const CSS_TREE_READ_RE = /join\([^()]*["'`]css["'`]\s*\)|\bCSS_SOURCES\b/;
let _cssTreeScanners = null;
export function cssTreeScanners(files = null, { timings = loadTimings([TIMINGS_FILE]), maxMs = ROSTER_READER_MAX_MS, root = ROOT,
  read = (f) => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; } } } = {}) {
  const scans = (f) => {
    if (CSS_TREE_SCAN_VIA_TOOL.includes(f)) return true;
    const src = read(f);
    return /\bCSS_SOURCES\b/.test(src) || (/readdirSync\(/.test(src) && CSS_TREE_READ_RE.test(src));
  };
  const pick = (list) => list.filter((f) => !f.startsWith("//") && !(timings[f] > maxMs) && scans(f));
  if (files) return pick(files);
  if (!_cssTreeScanners) _cssTreeScanners = pick([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _cssTreeScanners;
}

/** WHOLE-TREE JS SCANNERS (#14353). apex-events-names.test.mjs walks js/ and names no js/ file, so #14293's new
 *  event name passed its own CI (552 files) and failed train #14343. Read from the files, never a list: a test that
 *  names the bare js/ directory (`"js")`, `["js", "tools"]`, `"../../js/"`, a `dir = "js"` default) and lists
 *  directories itself or through a module it imports; or one that imports a tests/helpers/ module, or names a
 *  tools/check/ script, that does both. A path joined from segments and a fixture's mkdir are not the directory.
 *  A test whose pin-ignore marker covers js/ quotes it as a fixture and is no scanner. Capped like the roster readers:
 *  a committed timing over ROSTER_READER_MAX_MS stays out. `opts.jsScan` ({ read, timings }) overrides the reads.
 *  A scanner may also take its file list from the manifest instead of a directory (#15266: vstd-invariant, through
 *  tools/check/vstd-lint.mjs, first failed in train #15264): a test, or a tools/check/ script it names, that sweeps
 *  the whole roster (every LAZY_* key by pattern, or FULL with all of DEFERRED). One named list is no sweep, and a
 *  tests/helpers/ module that sweeps (game-source.mjs, under about 100 tests) is a source loader, not a scan. */
const LISTS_DIR_RE = /\b(?:readdirSync|opendirSync|globSync)\(|["'`]ls-files["'`]/;
const JS_DIR_RE = /(?<!mkdirSync\((?:path\.)?join\(\w+,\s*)(["'`])(?:\.\.\/\.\.\/)?js\/?\1\s*(?:\)|,\s*import\.meta)|=\s*(["'`])js\2\s*[,)]|\[(?:\s*["'`][\w.-]+["'`]\s*,)*\s*(["'`])js\3\s*(?:,\s*["'`][\w.-]+["'`]\s*)*,?\s*\](?!\s*\.join)/;
const SCAN_MODULE_RE = /^(?:tests\/helpers|tools\/check)\/[^/]+\.(?:m?js|cjs)$/;
const CHECK_TOOL_RE = /["'`](?:\.\.\/\.\.\/)?(tools\/check\/[\w.-]+\.(?:m?js|cjs))["'`]/g;
const ROSTER_SWEEP_RE = /\/\^LAZY_|["'`]DEFERRED["'`]|Object\.(?:values|entries)\([^()]*\bDEFERRED\b/;
const sweepsRoster = (src) => /\bmanifest\.cjs\b/.test(src) && /\bFULL\b|\/\^LAZY_/.test(src) && ROSTER_SWEEP_RE.test(src);
let _jsTreeScanners = null;
function jsTreeScanners(files = null, { timings = loadTimings([TIMINGS_FILE]), maxMs = ROSTER_READER_MAX_MS, root = ROOT,
  read = (f) => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; } } } = {}) {
  const facts = new Map();
  const of = (f) => {
    if (!facts.has(f)) {
      const src = read(f);
      const mods = new Set([...src.matchAll(CHECK_TOOL_RE)].map((m) => m[1]));
      for (const m of src.matchAll(REL_PIN_RE)) mods.add(path.posix.join(path.posix.dirname(f), m[1]));
      facts.set(f, { lists: LISTS_DIR_RE.test(src), names: JS_DIR_RE.test(src), roster: sweepsRoster(src), mods: [...mods].filter((x) => /\.(?:m?js|cjs)$/.test(x)) });
    }
    return facts.get(f);
  };
  const scans = (f) => {
    if (ignoredBy(pinIgnorePrefixes(read(f)))("js/")) return false;
    const t = of(f);
    return t.roster || t.mods.some((m) => m.startsWith("tools/check/") && of(m).roster)
      || (t.names && (t.lists || t.mods.some((m) => of(m).lists)))
      || t.mods.some((m) => SCAN_MODULE_RE.test(m) && of(m).lists && of(m).names);
  };
  const pick = (list) => list.filter((f) => !f.startsWith("//") && !(timings[f] > maxMs) && scans(f));
  if (files) return pick(files);
  if (!_jsTreeScanners) _jsTreeScanners = pick([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _jsTreeScanners;
}

/** Whole-tree js/ safety scanners (#14353, #15266). Any js/ edit can trip them, even when the file never named them. */
const JS_SAFETY_SCANNERS = Object.freeze([
  "tests/unit/apex-events-names.test.mjs",
  "tests/unit/docs-integrity.test.mjs",
  "tests/unit/class-usage.test.mjs",
  "tests/unit/store-registry.test.mjs",
  "tests/unit/html-sink-lint.test.mjs",
  "tests/unit/settings-defaults.test.mjs",
  "tests/unit/vstd-invariant.test.mjs",
]);
const JS_SAFETY_SET = new Set(JS_SAFETY_SCANNERS);
/** Tree-count / ratchet tests whose js/ metrics move when any js/ file changes. */
const JS_METRIC_SCANNER_RE = /(?:^|\/)(?:ratchets(?:-[^/]+)?|tree-counts(?:-[^/]+)?)\.test\.mjs$/;
/** Walk tools whose js/ listing is a side door: a CSS or tests/unit ratchet test that only imports them is no js/ scan. */
const RATCHET_WALK_TOOLS = new Set(["tools/check/ratchets.mjs", "tools/check/tree-counts.mjs"]);
const JS_PATH_LIT_RE = /["'`]((?:js\/)[^"'`]+)["'`]/g;
const JS_DIR_LIT_RE = /["'`](js\/(?:[^"'`]+\/)?)["'`]/g;
const WALKS_JS_ROOT_RE = /(?:readdirSync|opendirSync|globSync|jsFiles|walk)\s*\([^)]*["'`]js\/?["'`]|=\s*["'`]js["'`]\s*[,)]|join\([^)]*["'`]js["'`]/;
const ES_IMPORT_RE = /(?:import\s+(?:[^'"\n]+from\s+)?|export\s+[^'"\n]*from\s+|require\s*\(\s*)["']([^"']+)["']/g;
const ES_EXPORT_RE = /\bexport\s+(?:async\s+)?(?:function|class|const|let|var|\{)/;

let _manifestCache = null;
function loadManifest(root = ROOT) {
  if (_manifestCache && _manifestCache.root === root) return _manifestCache.mod;
  try {
    const req = createRequire(path.join(root, "tools/ci/tooling-fast-select.mjs"));
    const mod = req(path.join(root, "tools/manifest.cjs"));
    _manifestCache = { root, mod };
    return mod;
  } catch (_) {
    _manifestCache = { root, mod: null };
    return null;
  }
}

function rosterNeighbors(file, root = ROOT) {
  const man = loadManifest(root);
  const edges = man?.HARD_EDGES;
  if (!Array.isArray(edges)) return [];
  const out = [];
  for (const pair of edges) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    if (pair[0] === file) out.push(pair[1]);
    else if (pair[1] === file) out.push(pair[0]);
  }
  return out;
}

function rosterHas(file, root = ROOT) {
  const man = loadManifest(root);
  if (!man) return false;
  const hit = (v) => Array.isArray(v) ? v.some(hit) : (v && typeof v === "object") ? Object.values(v).some(hit) : v === file;
  return ["FULL", "DEFERRED", "LAZY_AGENT"].some((k) => hit(man[k]))
    || Object.keys(man).some((k) => /^LAZY_/.test(k) && hit(man[k]));
}

/** Read a changed js/ file. null = deleted, unreadable, or unparseable (fail wide). */
function readChangedJs(file, opts = {}) {
  if (opts.jsFileSrc) {
    const src = opts.jsFileSrc(file);
    return src == null ? null : String(src);
  }
  if (opts.filePairs && opts.filePairs[file] && opts.filePairs[file].after != null) return String(opts.filePairs[file].after);
  const root = opts.root || ROOT;
  try {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    if (src.includes("\0")) return null;
    return src;
  } catch (_) {
    return null;
  }
}

/** Classic IIFE / window globals and ES export names a js/ source defines. */
function definedGlobals(src) {
  const out = new Set();
  GLOBAL_DEF_RE.lastIndex = 0;
  for (let m; (m = GLOBAL_DEF_RE.exec(src));) if (/[a-z]/.test(m[1])) out.add(m[1]);
  for (const m of src.matchAll(/\bexport\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of src.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  return out;
}

/** What a changed js/ file exports, imports, and reads as classic-script globals, plus roster neighbours. */
function jsChangeSurface(file, src, opts = {}) {
  const root = opts.root || ROOT;
  const globals = opts.moduleGlobals || moduleGlobals(root);
  const defs = definedGlobals(src);
  const refs = new Set();
  const code = stripJsComments(src);
  for (const m of code.matchAll(/\b[A-Z][\w$]*\b/g)) if (globals.has(m[0])) refs.add(m[0]);
  const imports = new Set();
  ES_IMPORT_RE.lastIndex = 0;
  for (let m; (m = ES_IMPORT_RE.exec(code));) {
    const spec = m[1];
    if (spec.startsWith(".")) imports.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
    else if (spec.startsWith("js/")) imports.add(spec);
  }
  const deps = new Set([file, ...imports, ...rosterNeighbors(file, root)]);
  for (const g of refs) for (const p of globals.get(g) || []) deps.add(p);
  const dirs = new Set();
  for (const p of deps) {
    const slash = p.lastIndexOf("/");
    if (slash > 0) dirs.add(p.slice(0, slash + 1));
  }
  return { file, defs, refs, imports, deps, dirs, roster: rosterHas(file, root), esm: ES_EXPORT_RE.test(code) || imports.size > 0 };
}

function scanRead(f, opts = {}) {
  if (opts.jsScan?.read) return opts.jsScan.read(f) || "";
  const root = opts.root || ROOT;
  try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; }
}

/** Scanner source plus the helpers / check tools it loads, optionally skipping ratchet walk tools. */
function scannerCorpus(f, opts = {}, { skipRatchetWalk = false } = {}) {
  const seen = new Set();
  const queue = [f];
  let text = "";
  while (queue.length) {
    const cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    if (skipRatchetWalk && RATCHET_WALK_TOOLS.has(cur)) continue;
    const src = scanRead(cur, opts);
    text += `\n${src}`;
    for (const m of src.matchAll(CHECK_TOOL_RE)) queue.push(m[1]);
    REL_PIN_RE.lastIndex = 0;
    for (const m of src.matchAll(REL_PIN_RE)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(cur), m[1]));
      if (SCAN_MODULE_RE.test(rel) || rel.startsWith("tools/check/")) queue.push(rel);
    }
  }
  return text;
}

function corpusMentions(text, token) {
  if (!token) return false;
  if (token.includes("/")) return text.includes(token);
  return new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text);
}

function scannerJsScope(text) {
  const paths = new Set();
  const dirs = new Set();
  JS_PATH_LIT_RE.lastIndex = 0;
  for (let m; (m = JS_PATH_LIT_RE.exec(text));) {
    const p = m[1].replace(/\/+$/, "");
    if (p.endsWith(".js")) paths.add(p);
    else dirs.add(p.endsWith("/") ? p : `${p}/`);
  }
  JS_DIR_LIT_RE.lastIndex = 0;
  for (let m; (m = JS_DIR_LIT_RE.exec(text));) {
    const d = m[1];
    if (d.endsWith("/")) dirs.add(d);
  }
  const walks = WALKS_JS_ROOT_RE.test(text) || JS_DIR_RE.test(text) || sweepsRoster(text);
  const names = [...text.matchAll(/\b[A-Z][\w$]*\b/g)].map((m) => m[0]);
  return { paths, dirs, walks, names: new Set(names), closed: !walks && (paths.size > 0 || dirs.size > 0) };
}

function surfaceHits(scope, text, surface) {
  if (corpusMentions(text, surface.file)) return true;
  for (const g of surface.defs) if (corpusMentions(text, g)) return true;
  for (const g of surface.refs) if (corpusMentions(text, g)) return true;
  for (const p of surface.deps) if (corpusMentions(text, p)) return true;
  for (const d of surface.dirs) if (text.includes(d) || [...scope.dirs].some((x) => d.startsWith(x) || x.startsWith(d))) return true;
  for (const p of scope.paths) if (surface.deps.has(p) || p === surface.file) return true;
  return false;
}

/** True when this scanner should run for the changed js/ surfaces. Unknown scope stays (fail wide). */
function scannerAppliesToJs(scanner, surfaces, opts = {}) {
  if (JS_SAFETY_SET.has(scanner) || JS_METRIC_SCANNER_RE.test(scanner)) return true;
  const own = scannerCorpus(scanner, opts, { skipRatchetWalk: true });
  const full = scannerCorpus(scanner, opts);
  const scope = scannerJsScope(own || full);
  if (surfaces.some((s) => surfaceHits(scope, own || full, s))) return true;
  // Whole-tree walk of js/ or the roster: any changed js/ file can introduce the pattern.
  if (scope.walks) return true;
  // Detected only because a ratchet/tree-count tool walks js/: keep when the test itself is a js metric, else drop.
  const fullScope = scannerJsScope(full);
  if (fullScope.walks && !(own && scannerJsScope(own).walks) && !scope.closed) return JS_METRIC_SCANNER_RE.test(scanner);
  // Closed list of files/dirs that missed every surface: drop.
  if (scope.closed) return false;
  // Scope cannot be determined.
  return true;
}

/** The js/ scanners a diff selects: none without a js/ path; an injected `allFiles` runs them only with `jsScan`.
 *  Narrowed (#15813) to scanners that refer to the changed file, its exports/globals, or an import/dependency,
 *  plus generic safety scanners. Deleted, unreadable or unparseable js/ files keep every scanner (fail wide). */
function jsScannersFor(changed, opts) {
  const jsChanged = changed.map((f) => String(f).replace(/\\/g, "/")).filter((f) => /^js\//.test(f));
  if (!jsChanged.length) return [];
  let scanners;
  if (opts.jsScan) scanners = jsTreeScanners([...(opts.allFiles || TOOLING_FAST_FILES), ...(opts.topicalFiles || [])], opts.jsScan);
  else if (opts.allFiles) return [];
  else scanners = jsTreeScanners();
  const surfaces = [];
  for (const f of jsChanged) {
    if (!/\.js$/.test(f)) return scanners;
    const src = readChangedJs(f, opts);
    if (src == null) return scanners;
    surfaces.push(jsChangeSurface(f, src, opts));
  }
  return scanners.filter((s) => scannerAppliesToJs(s, surfaces, opts));
}

/** WHOLE-ROSTER READERS (lens 11 N2, 2026-12-03). A unit test that walks every circuit (`Tracks.LIST`, the
 *  manifest's CIRCUITS, a readdir of js/circuits) names no circuit file, so the pin index never selected it for a
 *  circuit or track-engine edit: #8283 changed two circuit defs, `--changed` picked 89 files without
 *  track-def-factory.test.mjs, and train #8321 went red on it (run 47035649494). The detector is select-specs'
 *  own (`circuitsOf(file) === null`, its WHOLE_ROSTER list), so the floor and the browser plan agree on what
 *  "reads the whole roster" means. A reader whose COMMITTED timing is over ROSTER_READER_MAX_MS stays out: the full
 *  set costs 671 s of file time (select-specs 192 s, pit-lane 189 s, track-designer-dom 113 s, stage-minify 70 s,
 *  baked-model-instancing 34 s), which would push a two-circuit re-test past merge-gate's RETEST_REFUSE_MS; the
 *  capped set adds about 60 s of file time to a circuit edit. The committed table only (never a local measurement), so
 *  CI, the merge gate and every box select the same files; an unmeasured reader is kept. Additive: a path that
 *  matched no pin still fails safe to the whole floor first. */
export const ROSTER_SOURCE_RE = /^js\/(circuits|track)\//;
export const ROSTER_READER_MAX_MS = 15_000;
let _rosterReaders = null;
export function rosterReaders(files = null, { timings = loadTimings([TIMINGS_FILE]), maxMs = ROSTER_READER_MAX_MS, wholeRoster = (f) => circuitsOf(f) === null } = {}) {
  const pick = (list) => list.filter((f) => !f.startsWith("//") && !(timings[f] > maxMs) && wholeRoster(f));
  if (files) return pick(files);
  if (!_rosterReaders) _rosterReaders = pick([...TOOLING_FAST_FILES, ...topicalPool()]);
  return _rosterReaders;
}

const TESTS_DATA_RE = /^tests\/data\//;

/** tests/helpers/ files whose source names `rel`, as repo-relative paths. */
function helpersNaming(rel, root = ROOT) {
  const dir = path.join(root, "tests/helpers");
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names.filter((n) => {
    try { return fs.readFileSync(path.join(dir, n), "utf8").includes(rel); } catch (_) { return false; }
  }).map((n) => `tests/helpers/${n}`);
}

/** Every .js/.mjs/.cjs under `dir`, repo-relative. */
function scriptsUnder(dir, root = ROOT) {
  let ents = [];
  try { ents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch (_) { return []; }
  return ents.flatMap((e) => e.isDirectory() ? (e.name === "node_modules" ? [] : scriptsUnder(`${dir}/${e.name}`, root))
    : /\.(m?js|cjs)$/.test(e.name) ? [`${dir}/${e.name}`] : []).sort();
}

/* WHO READS A tests/data FILE (#15890). The pin index only sees a path written as one string, so 54 of 177 data files
 * counted as unread, ran the whole floor and kept their PR out of every shared train. This index also reads
 *   - a path in pieces inside ONE join()/resolve() call: path.join(ROOT, "tests", "data", "x.json"). An array's
 *     ["tests/data", "x.json"].join("/") is no read: selector tests use it to name a file without pinning it;
 *   - a tests/data SUBdirectory with a file name (or a `worker-${x}.jsonl` template with a fixed prefix) quoted in the
 *     same source, or listed by that source (readdirSync on the literal or on a const built from it).
 * The tests/data root by itself never vouches for a file: an unread one must still select the full suite. */
const STRING_RE = /"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|`((?:\\.|[^`\\])*)`/g;
const JOIN_CALL_RE = /\b(?:join|resolve)\(((?:[^()]|\([^()]*\))*)\)/g;
const LIST_CALL_RE = /\b(?:readdirSync|opendirSync|globSync)\(((?:[^()]|\([^()]*\))*)\)/g;
const ASSIGN_RE = /\b(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]*)/g;
const stringsIn = (code) => [...code.matchAll(STRING_RE)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");

/** The tests/data paths `code` (in file `from`) spells, whole, relative or as the pieces of one join() call. */
function dataPathsIn(code, from) {
  const out = new Set();
  const add = (p) => { const n = path.posix.normalize(p).replace(/\/+$/, ""); if (n.startsWith("tests/data/")) out.add(n); };
  for (const s of stringsIn(code)) add(/^\.{1,2}\//.test(s) ? path.posix.join(path.posix.dirname(from), s) : s);
  for (const [, args] of code.matchAll(JOIN_CALL_RE)) {
    for (const run of args.matchAll(/(?:(["'`])[^"'`]*\1\s*,?\s*)+/g)) {
      const parts = stringsIn(run[0]);
      const at = parts.findIndex((p) => p === "tests" || p === "tests/data" || p.startsWith("tests/data/"));
      if (at >= 0) for (let n = at + 1; n <= parts.length; n++) add(parts.slice(at, n).join("/"));
    }
  }
  return out;
}

/** True when `code` lists `dir`: the listing call holds the path, or a const built (in steps) from it. */
function listsDataDir(code, dir, from) {
  const holds = (c) => dataPathsIn(c, from).has(dir);
  const names = new Set();
  const uses = (c) => holds(c) || [...names].some((n) => new RegExp(`\\b${n}\\b`).test(c));
  const assigns = [...code.matchAll(ASSIGN_RE)];
  for (let grew = true; grew;) {
    grew = false;
    for (const [, name, value] of assigns) if (!names.has(name) && uses(value)) { names.add(name); grew = true; }
  }
  return [...code.matchAll(LIST_CALL_RE)].some(([, args]) => uses(args));
}

/** Map tests/data file → the `files` that read it (see above). `dataFiles` defaults to what is on disk. */
function buildDataFileReaders(files, root = ROOT, { dataFiles = null } = {}) {
  const data = dataFiles || (function walk(dir) {
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch (_) { return []; }
    return ents.flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
  })("tests/data");
  const known = new Set(data), byDir = new Map(), out = new Map();
  for (const f of data) {
    const dir = path.posix.dirname(f);
    if (dir !== "tests/data") byDir.set(dir, [...(byDir.get(dir) || []), f]);
  }
  for (const f of files) {
    let src = "";
    try { src = fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { continue; }
    if (!/\bdata\b/.test(src)) continue;
    const code = stripJsComments(src);
    const add = (d) => { if (!out.has(d)) out.set(d, new Set()); out.get(d).add(f); };
    let quoted = null;
    for (const p of dataPathsIn(code, f)) {
      if (known.has(p)) add(p);
      if (!byDir.has(p)) continue;
      quoted ||= stringsIn(code);
      const listed = listsDataDir(code, p, f);
      for (const d of byDir.get(p)) if (listed || quoted.some((q) => namesFile(q, path.posix.basename(d)))) add(d);
    }
  }
  return out;
}

/** A quoted `lit` names the file `base`: exactly, or as a template with a fixed prefix (`worker-${x}.jsonl`). */
function namesFile(lit, base) {
  if (lit === base) return true;
  if (!/^[\w.-]+\$\{/.test(lit)) return false;
  const parts = lit.split(/\$\{[^{}]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join("[^/]+")}$`).test(base);
}

/** Readers outside the floor and the topical pool: the geometry sweeps and the gate-only VM suites. One of them runs
 *  with a data-file selection only when no floor test reads the file, and only up to this many measured seconds: the
 *  gate's estimate has no timing for a sweep, so the uncounted cost must stay small. */
const OFF_FLOOR_READER_MAX_SEC = 60;
let _dataIndexes = null;
function dataIndexes(opts, universe) {
  if (opts.dataIndexes) return opts.dataIndexes;
  if (opts.allFiles || opts.pinIndex) return {
    floor: opts.root ? buildDataFileReaders(universe, opts.root) : new Map(), off: new Map(), tools: new Map(), offPins: new Map() };
  if (!_dataIndexes) {
    const have = new Set(universe);
    const offFiles = [...new Set([...sweepFiles(path.join(ROOT, GROUPS_JSON)), ...gateVmPool()])].filter((f) => !have.has(f));
    _dataIndexes = { floor: buildDataFileReaders(universe), off: buildDataFileReaders(offFiles),
      tools: buildDataFileReaders(scriptsUnder("tools")),
      offPins: buildToolingFastPinIndex(offFiles, ROOT, { globals: new Map() }) };
  }
  return _dataIndexes;
}

/* INDIRECT tests/data READERS (orchestrator review of #8526, finding 1, 2026-12-04). The pin index keys a test only
 * by the paths it spells out, so a test that reads a data file through its directory (a readdir or glob sweep,
 * `path.join(ROOT, "tests", "data", name)`, `"tests/data/ratchets.d/${n}.json"`) never pins that file: an edit
 * the index answers with ONE pinning test dropped the sweeps (facade-surface.test.mjs reads its pin by a split
 * join). Each such test is recorded against the deepest directory it names, and a tests/data edit selects every
 * reader of an ancestor directory beside the file's own pinners. Selected, not widened: the tests/data root alone
 * has about 18 such readers, so a widen would send every pinned data edit back to the whole floor. */
const DATA_DIR_JOIN_RE = /["'`]tests["'`]\s*,\s*["'`]data["'`]((?:\s*,\s*["'`][^"'`/$*{]+["'`])*)/g;
const DATA_DIR_UP_JOIN_RE = /["'`]\.\.["'`]\s*,\s*["'`]data["'`]/;
let _dataDirReaders = null;

/** The directory a data-path literal stands for, or null when it names one plain file: a glob or template segment
 *  is cut back to its directory, and a literal that is a directory on disk stays as it is. */
function dataDirKey(lit, root) {
  const norm = path.posix.normalize(String(lit).replace(/\\/g, "/")).replace(/\/+$/, "");
  if (!/^tests\/data(\/|$)/.test(norm)) return null;
  const segs = norm.split("/");
  const wild = segs.findIndex((s) => /[*?{}$[\]]/.test(s));
  if (wild >= 0) return segs.slice(0, wild).join("/");
  try { if (fs.statSync(path.join(root, norm)).isDirectory()) return norm; } catch (_) { /* a file, or not there */ }
  return null;
}

/** test file → the tests/data directories it reads without naming a file (deepest named directory each). */
export function buildDataDirReaders(files, root = ROOT) {
  const out = new Map();
  for (const f of files) {
    if (f.startsWith("//")) continue;
    let src = "";
    try { src = fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { continue; }
    const dirs = new Set();
    let m;
    PATH_PIN_RE.lastIndex = 0;
    while ((m = PATH_PIN_RE.exec(src))) { const k = dataDirKey(m[1], root); if (k) dirs.add(k); }
    REL_PIN_RE.lastIndex = 0;
    while ((m = REL_PIN_RE.exec(src))) {
      const k = dataDirKey(path.posix.join(path.posix.dirname(f.replace(/\\/g, "/")), m[1]), root);
      if (k) dirs.add(k);
    }
    DATA_DIR_JOIN_RE.lastIndex = 0;
    while ((m = DATA_DIR_JOIN_RE.exec(src))) {
      // "tests", "data", "sub", "x.json": the plain segments after "data" are the path; a trailing file name drops.
      const rest = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
      const k = dataDirKey(["tests/data", ...rest].join("/"), root) || dataDirKey(["tests/data", ...rest.slice(0, -1)].join("/"), root) || "tests/data";
      dirs.add(k);
    }
    if (f.startsWith("tests/unit/") && DATA_DIR_UP_JOIN_RE.test(src)) dirs.add("tests/data");
    if (dirs.size) out.set(f, [...dirs]);
  }
  return out;
}

/** Tests that read `rel` (a tests/data path) through one of its ancestor directories. */
function dataDirReadersOf(rel, opts, universe) {
  const map = opts.dataDirReaders || (opts.allFiles ? new Map()
    : (_dataDirReaders || (_dataDirReaders = buildDataDirReaders(universe, opts.root || ROOT))));
  const hits = new Set();
  for (const [test, dirs] of map) if (dirs.some((d) => rel.startsWith(d + "/"))) hits.add(test);
  return hits;
}

/* SHARED HELPERS AND groups.json ROUTE INSTEAD OF WIDENING (friction retro 2026-12-08 r2, R1-1 leftovers: "WIDENED:
 * tests/helpers/fake-g.mjs forces full suite" three times in one session, 53 min; "tests/groups.json changed beyond
 * added or moved file entries (1222 files)"). A helper is read by the tests that import it, directly or through
 * another helper, and by the tests of a tool that imports it: the closure of relative imports and path literals over
 * tests/helpers and tools/, then every floor, topical or VM test that pins a member of it. Bounded: a helper whose
 * closure reaches more than HELPER_ROUTE_MAX tests, or none, still widens (fail-safe), and says which. */
export const HELPER_ROUTE_MAX = 400;
const HELPERS_RE = /^tests\/helpers\/[^/]+$/;
let _helperIndex = null;

/** Map path → tests/helpers and tools/ source files that pin it (the same pin rules as the floor's index). */
function helperImportIndex(root = ROOT) {
  if (_helperIndex) return _helperIndex;
  let files = [];
  try { files = gitOut(["ls-files", "tests/helpers", "tools"], { cwd: root }).split("\n").filter((f) => /\.(m?js|cjs)$/.test(f)); }
  catch (_) { files = []; }
  return (_helperIndex = buildToolingFastPinIndex(files, root));
}

/** The helper, every helper or tool that reaches it through imports, and the tests pinning any of them.
 *  `opts.helperIndex` / `opts.pinIndex` / `opts.vmIndex` are injectable. Pure over the indexes.
 *  @returns {{ closure: string[], tests: string[], vm: string[], widen: string|null }} */
export function helperRoute(helper, opts = {}) {
  const hIndex = opts.helperIndex || helperImportIndex(opts.root);
  const index = opts.pinIndex || pinIndex();
  const vIndex = opts.vmIndex || (opts.allFiles ? new Map() : vmPinIndex());
  const closure = new Set([helper]);
  for (const queue = [helper]; queue.length;) {
    for (const f of hIndex.get(queue.shift()) || []) if (!closure.has(f)) { closure.add(f); queue.push(f); }
  }
  const tests = new Set(), vm = new Set();
  for (const c of closure) {
    for (const t of index.get(c) || []) tests.add(t);
    for (const t of vIndex.get(c) || []) vm.add(t);
  }
  const n = tests.size + vm.size;
  const widen = !n ? `${helper}: no listed test imports it`
    : n > HELPER_ROUTE_MAX ? `${helper} reaches ${n} tests through ${closure.size} importer(s) (over ${HELPER_ROUTE_MAX})` : null;
  return { closure: [...closure].sort(), tests: [...tests].sort(), vm: [...vm].sort(), widen };
}

/** A tests/groups.json edit that is not benign (groupsMembershipDelta) but changes only list ROWS: file entries
 *  added, moved or removed, or comment rows. Every other key and the set of groups must be identical. `files`: the
 *  file entries whose membership changed (removed ones included). Anything else is not routable. Pure. */
export function groupsRowDelta(beforeText, afterText) {
  let before, after;
  try { before = JSON.parse(beforeText); after = JSON.parse(afterText); } catch (_) { return { routable: false, files: [] }; }
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObj(before) || !isObj(after)) return { routable: false, files: [] };
  const rows = new Map();
  const strip = (doc, side) => {
    const out = { ...doc };
    const take = (list, name) => {
      for (const x of list) if (typeof x === "string" && !x.startsWith("//")) {
        if (!rows.has(x)) rows.set(x, [new Set(), new Set()]);
        rows.get(x)[side].add(name);
      }
    };
    if (Array.isArray(doc.toolingFast) && doc.toolingFast.every((x) => typeof x === "string")) {
      out.toolingFast = []; take(doc.toolingFast, "toolingFast");
    }
    if (isObj(doc.groups)) {
      out.groups = {};
      for (const [name, entry] of Object.entries(doc.groups)) {
        if (isObj(entry) && Array.isArray(entry.files) && entry.files.every((x) => typeof x === "string")) {
          out.groups[name] = { ...entry, files: [] }; take(entry.files, name);
        } else out.groups[name] = entry;
      }
    }
    return JSON.stringify(out);
  };
  if (strip(before, 0) !== strip(after, 1)) return { routable: false, files: [] };
  const files = [...rows].filter(([, [b, a]]) => b.size !== a.size || [...b].some((l) => !a.has(l))).map(([f]) => f).sort();
  return { routable: true, files };
}

/** The tests that read tests/groups.json: its pinners and the pinners of its loader and generator. */
export const GROUPS_READER_KEYS = Object.freeze([GROUPS_JSON, "tools/gen/gen-test-groups.mjs", "tools/ci/lib/node-floor.mjs"]);

/** Structural tests the local guards-seed and a narrow `--changed` selection gate on the diff (not the whole test:guards roster). */
export const TOOLING_FAST_ALWAYS_TESTS = Object.freeze([
  "tests/unit/ratchets.test.mjs",
  "tests/unit/docs-integrity.test.mjs",
  "tests/unit/generated-docs.test.mjs",
  "tests/unit/output-surface.test.mjs",
  "tests/unit/merge-hygiene.test.mjs",
]);

const RATCHETS_ALWAYS_RE = /^(?:js|css)\/|^tools\/|^tests\/(?:unit\/|data\/ratchets(?:\.d\/|\.json$))|^index\.html$|^sw\.js$/;
const DOCS_ALWAYS_RE = /^(?:docs\/|tools\/gen\/)/;
const README_ALWAYS = new Set(["README.md", "AGENTS.md", "CLAUDE.md"]);
const GEN_INDEX_ALWAYS = new Set(Object.keys(GENERATED_FILES));

/** True when `norm` should keep docs-integrity / generated-docs in a narrowed always set. */
function alwaysDocsPath(norm) {
  return DOCS_ALWAYS_RE.test(norm) || README_ALWAYS.has(norm) || GEN_INDEX_ALWAYS.has(norm);
}

/** Which always-on structural tests a diff still needs; fail-safe full list on `--all` or `widened`. Pure. */
export function selectAlwaysForChanged(changed, alwaysList, opts = {}) {
  const list = alwaysList || [];
  if (opts.all || opts.widened) return [...list];
  if (!changed?.length) return [];
  const paths = changed.map((f) => String(f).replace(/\\/g, "/"));
  const any = (pred) => paths.some((p) => pred(p));
  const keep = [];
  for (const t of list) {
    if (t === "tests/unit/merge-hygiene.test.mjs") { keep.push(t); continue; }
    if (t === "tests/unit/ratchets.test.mjs") {
      if (any((p) => RATCHETS_ALWAYS_RE.test(p))) keep.push(t);
      continue;
    }
    if (t === "tests/unit/docs-integrity.test.mjs" || t === "tests/unit/generated-docs.test.mjs") {
      if (any(alwaysDocsPath)) keep.push(t);
      continue;
    }
    if (t === "tests/unit/output-surface.test.mjs") {
      if (any((p) => /^tools\//.test(p) || /^docs\/agent-output\//.test(p))) keep.push(t);
      continue;
    }
    keep.push(t);
  }
  return keep;
}

/** Drop gated always tests the diff does not need (narrow `--changed` only). Pure. */
export function filterAlwaysFiles(files, changed, opts = {}) {
  if (opts.all || opts.widened || !files?.length) return files;
  const gated = new Set(TOOLING_FAST_ALWAYS_TESTS);
  const keep = new Set(selectAlwaysForChanged(changed, TOOLING_FAST_ALWAYS_TESTS, opts));
  const norm = changed.map((f) => String(f).replace(/\\/g, "/"));
  for (const t of generatorSourceTests(norm)) keep.add(t);
  const index = opts.pinIndex || pinIndex();
  for (const p of norm) for (const t of index.get(p) || []) if (gated.has(t)) keep.add(t);
  return files.filter((f) => !gated.has(f) || keep.has(f));
}

/** test:guards roster for guards-seed: every file except path-gated always tests. Pure. */
export function guardsSeedRoster(roster, changed, meta, opts = {}) {
  if (!Array.isArray(roster) || !roster.length) return [];
  const gated = new Set(TOOLING_FAST_ALWAYS_TESTS);
  const rest = roster.filter((f) => !gated.has(f));
  const alwaysPart = selectAlwaysForChanged(changed, roster.filter((f) => gated.has(f)), {
    widened: Boolean(meta?.widened),
    ...opts,
  });
  return [...rest, ...alwaysPart];
}

/** Candidate unit tests for coupledTests: the floor, the topical pool and the gate VM pool, read lazily. */
function coupledSources(opts) {
  if (opts.coupledSources) return opts.coupledSources;
  const files = [...new Set([...(opts.allFiles || TOOLING_FAST_FILES), ...topicalPool(), ...gateVmPool()])].filter((f) => !f.startsWith("//"));
  const root = opts.root || ROOT;
  return { files, read: (f) => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; } } };
}

/** Select tooling-fast unit files for a changed-path list; fail-safe → full suite. `vm` beside `files` lists the
 *  gate-only VM suites the diff reaches (gateVmMatches; `--with-vm` runs them), except the QUICK_GATE_VM ones, which
 *  join `files`; a caller passing its own `allFiles`
 *  gets none unless it passes `vmFiles` too. */
function withAlwaysGate(sel, changed, opts) {
  if (!sel.files?.length || sel.widened) return sel;
  const gated = new Set(filterAlwaysFiles(sel.files, changed, { widened: sel.widened, all: opts.all }));
  for (const t of jsScannersFor(changed, opts)) gated.add(t);   // docs-integrity reads all of js/ too (#14353)
  const files = sel.files.filter((f) => gated.has(f));
  if (files.length === sel.files.length) return sel;
  const allFiles = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  return { ...sel, files, shards: shardsCoveringFiles(files, allFiles) };
}

export function selectToolingFastChanged(changed, opts = {}) {
  const sel0 = withAlwaysGate(selectFloorChanged(changed, opts), changed, opts);
  const sel = withCoupled(sel0, changed, opts);
  if (!changed.length || (opts.allFiles && !opts.vmFiles)) return sel;
  const vm = new Set([...gateVmMatches(changed, { vmFiles: opts.vmFiles }), ...(sel.routedVm || [])]);
  const left = [...vm].filter((f) => !sel.files.includes(f)).sort();
  const quick = left.filter((f) => f in QUICK_GATE_VM);
  return { ...sel, files: [...sel.files, ...quick], vm: left.filter((f) => !quick.includes(f)) };
}

/** Run the tests coupled to the change (pick-tests coupledTests): a VM suite among them is promoted out of the
 *  opt-in `--with-vm` list into `files`. Only when the diff holds the G contract or the manifest; `opts.coupled`
 *  (an array) overrides the scan. */
function withCoupled(sel, changed, opts) {
  const norm = changed.map((f) => String(f).replace(/\\/g, "/"));
  if (!opts.coupled && !norm.includes(G_CONTRACT) && !norm.includes(ROSTER_MANIFEST)) return sel;
  const rows = opts.coupled || coupledTests({ changed: norm,
    diffs: { [G_CONTRACT]: norm.includes(G_CONTRACT) ? (readNarrowDiff(G_CONTRACT, opts) || "") : "" },
    sources: coupledSources(opts) });
  const add = rows.map((r) => r.file).filter((f) => !sel.files.includes(f));
  if (!add.length && !rows.skipped?.length) return sel;
  return { ...sel, files: [...sel.files, ...add], coupled: rows.filter((r) => add.includes(r.file)),
    ...(rows.skipped?.length ? { coupledSkipped: rows.skipped } : {}) };
}

/** The test files (of `files`) whose source quotes `name` exactly ("AGENTS.md", 'README.md'). `texts` caches the
 *  reads across calls; an unreadable file is skipped. */
function quotedReaders(name, files, root, texts = new Map()) {
  const lit = new RegExp(`["'\`]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`);
  const text = (f) => {
    if (!texts.has(f)) { try { texts.set(f, fs.readFileSync(path.join(root, f), "utf8")); } catch { texts.set(f, ""); } }
    return texts.get(f);
  };
  return files.filter((f) => lit.test(text(f)));
}

function selectFloorChanged(changed, opts = {}) {
  const allFiles = (opts.allFiles || TOOLING_FAST_FILES).filter((f) => !f.startsWith("//"));
  const tfSet = new Set(allFiles);
  const pool = (opts.topicalFiles || (opts.allFiles ? [] : topicalPool())).filter((f) => !tfSet.has(f));
  const poolSet = new Set(pool);
  // One walk for the narrow selection and for a widened one's topical tests: the path's own key, then each parent
  // directory. A file edit has a precise dependency key and may also inherit its nearest directory pins, but never
  // the bare top-level `js`/`css`/`tools` key: those generic pins describe the whole tree and made one UI edit select
  // hundreds of unrelated structural tests. A directory edit still reaches its root and remains deliberately broad.
  const walkPins = (norm, index, add) => {
    const fileLike = /\.[^/]+$/.test(norm);
    let cur = norm;
    while (cur) {
      if (fileLike && !cur.includes("/")) break;
      const hits = index.get(cur);
      if (hits) for (const t of hits) add(t);
      const slash = cur.lastIndexOf("/");
      if (slash < 0) break;
      cur = cur.slice(0, slash);
    }
  };
  // WIDENING MUST NOT DROP COVERAGE (lens 18 N2, 2026-12-03). The "full" list is the floor, which holds none of the
  // always-on topical tests (net-unit, garage-unit, state-unit …) a narrow selection picks through its pins. So a
  // diff that also touched tests/groups.json ran 1,106 files and lost the one test its own source pinned: run
  // 47170975047 failed net-lobby-lifecycle, which `--changed` selected without groups.json and dropped with it.
  // A widened selection therefore keeps the topical tests the changed paths pin (and a changed topical test itself).
  const topicalPinned = () => {
    if (!pool.length) return [];
    const keep = new Set();
    const index = opts.pinIndex || pinIndex();
    for (const f of changed) {
      const norm = String(f).replace(/\\/g, "/");
      if (poolSet.has(norm)) keep.add(norm);
      walkPins(norm, index, (t) => { if (poolSet.has(t)) keep.add(t); });
    }
    for (const t of impactUnitPins(changed, opts.impactPins)) if (poolSet.has(t)) keep.add(t);
    return pool.filter((f) => keep.has(f));
  };
  // `changed` is the real diff size on EVERY path (it used to exist only on `empty`/`matched`, so a whole-floor
  // fallback printed `changed=0`); `because` names the first path that forced the fallback (#2663 follow-up).
  // `widened` is the human fragment for the first-line `WIDENED:` notice (#2890).
  const full = (reason, extra = {}) => {
    const because = extra.because;
    const widened = extra.widened || (because ? (
      NARROWABLE_INFRA.includes(because) ? narrowWidenReason(because) : `${because} forces full suite`
    ) : reason);
    const topical = topicalPinned();
    return {
      files: [...allFiles, ...topical],
      reason,
      shards: shardsCoveringFiles(allFiles, allFiles),
      changed: changed.length,
      widened,
      ...(topical.length ? { topical } : {}),
      ...extra,
    };
  };

  if (!changed.length) return { files: [], reason: "empty", shards: [], changed: 0 };

  // Generator output is checked by `gen:check`, not by widening: drop it, select from what is authored.
  const genOnly = opts.noGeneratedSplit ? [] : generatedOnlyPaths(changed, opts);
  if (genOnly.length) {
    const authored = changed.filter((f) => !genOnly.includes(f.replace(/\\/g, "/")));
    const gindex = opts.pinIndex || pinIndex();
    const seeds = new Set(GENERATED_SEED_TESTS);
    for (const g of genOnly) {
      for (const t of (NARROW_INFRA_TESTS[g] || [])) seeds.add(t);
      for (const t of (gindex.get(g) || [])) seeds.add(t);
    }
    const seedFiles = [...allFiles, ...pool].filter((f) => seeds.has(f));
    if (!authored.length) {
      return { files: seedFiles, reason: "generated-only", genCheck: true, generated: genOnly,
        shards: shardsCoveringFiles(seedFiles, allFiles), changed: changed.length };
    }
    const sub = selectToolingFastChanged(authored, { ...opts, noGeneratedSplit: true });
    const files = [...new Set([...allFiles, ...pool, ...sub.files])].filter((f) => seeds.has(f) || sub.files.includes(f));
    return { ...sub, files, genCheck: true, generated: genOnly, changed: changed.length,
      shards: shardsCoveringFiles(files, allFiles) };
  }

  if (isDocsOnly(changed)) {
    const docsTests = allFiles.filter((f) => DOCS_FAST_TESTS.has(f));
    // Plus every test that names a changed prose path (x-test-selection F1): the list holds the tests that read ALL
    // prose; a test pinned to AGENTS.md or docs/PHYSICS.md is found by its pin, its own key first (a top-level file
    // has no directory for walkPins), then each parent directory.
    const index = opts.pinIndex || pinIndex();
    const pinned = new Set();
    const universe = [...allFiles, ...pool], texts = new Map();
    for (const f of changed) {
      const norm = String(f).replace(/\\/g, "/");
      for (const t of index.get(norm) || []) pinned.add(t);
      walkPins(norm, index, (t) => pinned.add(t));
      // PATH_PIN_RE needs a character after AGENTS.md / README.md and knows no assets/ root, so a test reading such a
      // file is in no index key: find it by the quoted literal too.
      for (const t of quotedReaders(norm, universe, opts.root || ROOT, texts)) pinned.add(t);
    }
    const files = docsTests.length ? [...allFiles, ...pool].filter((f) => DOCS_FAST_TESTS.has(f) || pinned.has(f)) : allFiles;
    return { files, reason: "docs-only", shards: shardsCoveringFiles(files, allFiles), changed: changed.length };
  }

  const circ = circuitsTouched(changed, opts.ref || "");
  const narrowSeeds = new Set();
  const benignNarrow = new Set();
  const classifyOnce = (norm) => {
    const r = classifyNarrowableInfra(norm, opts);
    if (r.benign) {
      benignNarrow.add(norm);
      for (const t of (NARROW_INFRA_TESTS[norm] || [])) narrowSeeds.add(t);
    }
    return r;
  };

  // tests/data/ is TRACKED for the CI browser selector ("no import graph sees these"), but the unit floor has the
  // pin index: a data file widens only when NO unit file names it (fail-safe), else exactly those files run. A
  // one-line flaky-quarantine.json edit selected all 733 files and timed the pre-flip probe out at 900 s.
  const dataPinned = new Map(), offFloor = new Set(), dataNotes = [];
  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    if (!TESTS_DATA_RE.test(norm) || circ.dataResolved.includes(f)) continue;
    const idx = opts.pinIndex || pinIndex();
    const hits = new Set(idx.get(norm) || []);
    // readFragments enumerates these filenames. Include the directory, effective baseline and its loader's consumers.
    if (RATCHET_FRAGMENT.test(norm)) {
      for (const key of ["tests/data/ratchets.d", "tests/data/ratchets.json", "tools/check/ratchets.mjs"]) {
        for (const test of idx.get(key) || []) hits.add(test);
      }
      if (![...hits].some((test) => tfSet.has(test) || poolSet.has(test))) return full("tests-data-unpinned", { because: norm });
    }
    // A helper that names the file (tests/helpers/flaky-policy.mjs) is imported by relative path: its importers read it too.
    for (const h of helpersNaming(norm, opts.root)) for (const t of (idx.get(h) || [])) hits.add(t);
    const ix = dataIndexes(opts, [...allFiles, ...pool]);
    for (const t of ix.floor.get(norm) || []) hits.add(t);
    // No floor test names it, but a tools/ reader does (tolerance-diff.mjs reads tolerance-exceptions.json): its
    // pinners are the readers (retro R10 A5). Only when unpinned, so a narrow answer never grows.
    const off = new Set(ix.off.get(norm) || []);
    if (!hits.size) for (const r of ix.tools.get(norm) || []) for (const t of (idx.get(r) || [])) hits.add(t);
    if (!hits.size && !off.size) for (const r of ix.tools.get(norm) || []) for (const t of (ix.offPins.get(r) || [])) off.add(t);
    if (off.size) {
      const names = [...off].map((t) => path.posix.basename(t)).join(", ");
      const sec = [...off].reduce((sum, t) => sum + sweepSeconds(t), 0);
      if (hits.size) dataNotes.push(`${norm} is also read by ${names} (off the floor, NOT RUN here)`);
      else if (sec > OFF_FLOOR_READER_MAX_SEC) return full("tests-data-unpinned", { because: norm, widened: `${norm} is read only by ${names} (~${Math.round(sec)} s, off the floor, NOT RUN here)` });
      else for (const t of off) { hits.add(t); offFloor.add(t); }
    }
    if (!hits.size) return full("tests-data-unpinned", { because: norm });
    // After the unpinned test: a directory sweep alone never vouches for a file no test names (fail-safe stays full).
    for (const t of dataDirReadersOf(norm, opts, [...allFiles, ...pool])) hits.add(t);
    dataPinned.set(norm, hits);
  }
  const trackedRaw = changed.filter((f) => TRACKED.some((re) => re.test(f)) && !circ.dataResolved.includes(f)
    && !dataPinned.has(f.replace(/\\/g, "/")));
  const tracked = [];
  for (const f of trackedRaw) {
    const norm = f.replace(/\\/g, "/");
    if (NARROWABLE_INFRA.includes(norm)) {
      const { benign, widenReason } = classifyOnce(norm);
      if (benign) continue;
      return full("tracked", { tracked: trackedRaw, because: norm, widened: widenReason });
    }
    tracked.push(f);
  }
  if (tracked.length) return full("tracked", { tracked, because: tracked[0] });

  const runAllCand = changed.filter((f) => TOOLING_FAST_CHANGED_RUN_ALL.some((re) => re.test(f)));
  const groupSeeds = new Set();
  const routedVm = new Set();
  const routes = [...dataNotes];
  for (const f of runAllCand) {
    const norm = f.replace(/\\/g, "/");
    // A groups.json diff that only ADDS or MOVES file entries: those files run, with the tests that pin groups.json
    // (the membership contracts) through the walk below. Anything else in the diff, or an unreadable base, widens.
    if (norm === GROUPS_JSON && (!opts.allFiles || opts.filePairs?.[GROUPS_JSON])) {
      const pair = readFilePair(GROUPS_JSON, opts);
      const delta = pair ? groupsMembershipDelta(pair.before, pair.after) : { benign: false };
      if (!delta.benign) {
        // Rows only (a removal, a comment row): the tests that read groups.json judge it, with the rows that moved.
        const rowsOnly = pair ? groupsRowDelta(pair.before, pair.after) : { routable: false };
        if (!rowsOnly.routable) return full("run-all-path", { because: norm, widened: `${GROUPS_JSON} changed beyond its file and comment rows` });
        const idx = opts.pinIndex || pinIndex();
        for (const k of GROUPS_READER_KEYS) for (const t of idx.get(k) || []) groupSeeds.add(t);
        for (const t of rowsOnly.files) groupSeeds.add(t);
        routes.push(`${GROUPS_JSON} rows -> its readers`);
        continue;
      }
      for (const t of delta.files) groupSeeds.add(t);
      continue;
    }
    if (HELPERS_RE.test(norm)) {
      const r = helperRoute(norm, opts);
      if (r.widen) return full("run-all-path", { because: norm, widened: r.widen });
      for (const t of r.tests) groupSeeds.add(t);
      for (const t of r.vm) routedVm.add(t);
      routes.push(`${norm} -> ${r.tests.length + r.vm.length} importing test(s)`);
      continue;
    }
    if (NARROWABLE_INFRA.includes(norm)) {
      if (benignNarrow.has(norm)) continue;
      const { benign, widenReason } = classifyOnce(norm);
      if (benign) continue;
      return full("run-all-path", { because: norm, widened: widenReason });
    }
    return full("run-all-path", { because: norm });
  }

  let scripts = opts.scripts;
  if (!scripts) {
    try {
      scripts = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
    } catch (_) {
      return full("no-package-json");
    }
  }
  // Benign narrowable infra must not count as "unmatched" against pick-tests RULES.
  const receiptChanged = changed.filter((f) => !benignNarrow.has(f.replace(/\\/g, "/")));
  if (receiptChanged.length) {
    const receipt = selectionReceipt(receiptChanged, scripts);
    const hasFragment = [...dataPinned.keys()].some((f) => RATCHET_FRAGMENT.test(f));
    if (receipt.reason === "unmatched" || (hasFragment && receipt.unclaimed.length)) return full("unmatched", { unclaimed: receipt.unclaimed, because: (receipt.unclaimed || [])[0] });
  }

  const selected = new Set([...narrowSeeds, ...groupSeeds]);
  const index = opts.pinIndex || pinIndex();

  for (const f of changed) {
    const norm = f.replace(/\\/g, "/");
    if (benignNarrow.has(norm)) continue;
    if (dataPinned.has(norm)) { for (const t of dataPinned.get(norm)) selected.add(t); continue; }
    if (tfSet.has(norm) || poolSet.has(norm)) selected.add(norm);
    if (norm.startsWith("css/")) for (const t of [...allFiles, ...pool]) if (CSS_SCAN_TEST_RE.test(t)) selected.add(t);
    if (norm.startsWith("css/")) for (const t of opts.cssScanners || (opts.allFiles ? [] : cssTreeScanners())) selected.add(t);
    walkPins(norm, index, (t) => selected.add(t));
    for (const t of impactUnitPins([norm], opts.impactPins)) selected.add(t);
    if (/^tools\/ci\/tooling-fast\.mjs$/.test(norm)) selected.add("tests/unit/tooling-fast-runner.test.mjs");
    for (const t of vmBuildRouteTests(norm)) selected.add(t);
  }

  if (!selected.size) return full("no-pin-match");
  // After the no-pin-match test too: additions never turn a fail-safe full run into a narrow one.
  if (changed.some((f) => ROSTER_SOURCE_RE.test(f.replace(/\\/g, "/")))) {
    for (const t of opts.rosterReaders || (opts.allFiles ? [] : rosterReaders())) selected.add(t);
  }
  for (const t of jsScannersFor(changed, opts)) selected.add(t);
  // After the no-pin-match test: a generator seed must not turn an unpinned edit's fail-safe full run into a narrow one.
  for (const t of generatorSourceTests(changed.filter((f) => !benignNarrow.has(f.replace(/\\/g, "/"))))) selected.add(t);

  const files = [...allFiles, ...pool, ...offFloor].filter((f) => selected.has(f));
  if (!files.length) return full("no-listed-match");
  // Directory scans have no per-file pins. Add only after the full-suite fallbacks so a
  // copy guard alone cannot make an otherwise unlisted change look covered (#12008).
  const helperGuard = "tests/unit/test-helper-ratchets.test.mjs";
  if (tfSet.has(helperGuard) && !selected.has(helperGuard) && changed.some((f) =>
    /^tests\/(?:unit\/[^/]+\.[cm]?js|(?:helpers|specs)\/.+\.(?:[cm]?js|ts))$/.test(f.replace(/\\/g, "/")))) {
    files.push(helperGuard);
  }
  return { files, reason: narrowSeeds.size && files.every((f) => narrowSeeds.has(f)) ? "narrow-infra" : "matched",
    shards: shardsCoveringFiles(files, allFiles), changed: changed.length,
    ...(routes.length ? { routes } : {}), ...(routedVm.size ? { routedVm: [...routedVm].sort() } : {}),
    ...(narrowSeeds.size ? { narrow: [...narrowSeeds].filter((t) => tfSet.has(t)) } : {}) };
}

/* CI GUARDS SCOPE (#3951, #3117 F3). ci.yml's four Structural guards shards
 * run the WHOLE floor only when a pull request's diff reaches what the floor
 * mostly tests — tools/, tests/, .github/, package.json/-lock — and `--changed`
 * (still sharded 1/4..4/4) otherwise. Every other event (a deploy-branch push,
 * the pages.yml train via workflow_call, the nightly, a dispatch) stays full,
 * so a file a narrowed PR left out runs on the merged tip before it ships.
 * The JOBS always run and report: a path-filtered workflow leaves its required
 * checks "Pending" and blocks the merge for good
 * (https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks
 * §Handling skipped but required checks), and a job skipped by `if:` reads
 * `skipped`, which the `Structural guards` join rejects. Only the file list
 * narrows. An empty diff stays full: `--changed` exits 3 on one.
 *
 * OWN TESTS AND PINNED TOOLS NARROW TOO (lens 11 improvement 7, 2026-12-04). 207 of 237 merged PRs ran the whole
 * floor on the ready tier, 96 of them only because the diff carried its own unit test or a tool a test names. Such a
 * path adds no uncertainty to `--changed`: a listed tests/unit file is selected as itself (with every test that
 * scans tests/unit), a tools/ file by the tests that name it, a tests/data file by the tests that pin it. So a tooling
 * path keeps the whole floor only when it is one of GUARDS_HARD_FULL (shared helpers, harness, CI tooling, hooks,
 * workflows, package files, the ratchet base table, the manifest and tools/gen/), is not one of those three kinds, or makes `--changed` itself widen (tests/groups.json
 * rides the same call: added or moved file entries narrow, anything else widens). A `train/*` head
 * always runs the whole floor: the fold is the last check before the tip moves. */
export const GUARDS_FULL_PATHS = Object.freeze([/^tools\//, /^tests\//, /^\.github\//, /^package(-lock)?\.json$/]);
/** Tooling paths no pin can stand in for: they decide what every other test does or which tests run at all. The
 *  ratchet base table is here too: a direct edit moves every ceiling at once (a fold or a raise), and as a generated
 *  file `--changed` would answer it with 33 files (the replay's #8296 and #8425); a per-branch fragment still narrows. */
export const GUARDS_HARD_FULL = Object.freeze([/^tests\/helpers\//, /^tools\/lib\//, /^tools\/ci\//, /^tools\/hooks\//,
  /^\.github\//, /^package(-lock)?\.json$/, /^tests\/data\/ratchets\.json$/,
  // The module roster and its generators decide what every generated file and load-order test sees: a test that names
  // one exact generator is no stand-in for the outputs it rewrites (orchestrator review of #8526, finding 2).
  /^tools\/manifest\.cjs$/, /^tools\/gen\//]);
const LISTED_UNIT_TEST = /^tests\/unit\/[^/]+\.test\.mjs$/;
export const TRAIN_HEAD_RE = /^train\//;

/** `opts.headRef`: the PR's head branch. Pure: the CLI (`--print-scope`) passes GITHUB_HEAD_REF, which Actions sets
 *  on a pull_request run; a caller that passes none gets the path answer. `opts.listed` / `opts.pinIndex` /
 *  `opts.select` are injectable for tests.  @returns {{ mode: "full" | "changed", reason: string }} */
export function guardsScope(changed, eventName, opts = {}) {
  if (eventName !== "pull_request") return { mode: "full", reason: `event ${eventName || "local"}` };
  const headRef = String(opts.headRef ?? "");
  if (TRAIN_HEAD_RE.test(headRef)) return { mode: "full", reason: `train head ${headRef}` };
  const paths = changed.map((c) => String(c.path || c).replace(/\\/g, "/"));
  if (!paths.length) return { mode: "full", reason: "empty diff" };
  const infra = paths.filter((f) => GUARDS_FULL_PATHS.some((re) => re.test(f)) && !isPlanNeutralData(f));
  const narrow = { mode: "changed", reason: `${paths.length} path(s) covered by changed-file selection` };
  if (!infra.length) return narrow;
  const hard = infra.find((f) => GUARDS_HARD_FULL.some((re) => re.test(f)));
  if (hard) return { mode: "full", reason: `${hard} is tooling` };
  const listed = opts.listed || new Set([...TOOLING_FAST_FILES, ...topicalPool()]);
  const index = opts.pinIndex || pinIndex();
  const covered = (f) => {
    if (LISTED_UNIT_TEST.test(f)) return listed.has(f);           // --changed selects a listed unit file as itself
    if (TESTS_DATA_RE.test(f)) return true;                       // pinned or not is the selection's call, below
    if (f === GROUPS_JSON) return true;                           // added / moved entries only is the selection's call too
    if (/^tools\/.+\.[^/]+$/.test(f)) return [...(index.get(f) || [])].some((t) => listed.has(t));   // a test names this exact file
    return false;                                                 // specs, fixtures, groups.json, unlisted tests …
  };
  const hit = infra.find((f) => !covered(f));
  if (hit) return { mode: "full", reason: `${hit} is tooling` };
  // The narrow answer must really be narrow: an unpinned tests/data file, a TRACKED or run-all path or an unmatched
  // receipt makes `--changed` return the whole floor, and the scope says so instead of calling that "changed".
  const sel = (opts.select || selectFloorChanged)(paths, opts);
  if (sel.widened) return { mode: "full", reason: `${sel.because || sel.reason} widens the selection` };
  return narrow;
}
