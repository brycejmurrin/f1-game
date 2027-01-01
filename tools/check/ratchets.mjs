// ratchets.mjs — ONE ratchet mechanism for the numbers that only ever grow.
// @doc Size ratchets: ratchets.json + ratchets.d/ deltas. `--check`, `--update`, `--fold`, `--json`, `--base`, `--failing`.
// Full description: Size ratchets from `tests/data/ratchets.json` plus the per-branch delta fragments in `tests/data/ratchets.d/`: `--check` (default), `--update` snaps ceilings down, `--fold` sums the fragments in, `--json`, `--base <ref>` names raises.
//
//   node tools/check/ratchets.mjs            # check: every metric <= its ceiling, no ceiling far above its value
//   node tools/check/ratchets.mjs --update [--lower-only] [--preview] [--absolute]   # snap ceilings to the current values: ratchets.json on the deploy branch, a ratchets.d delta on a topic branch (after an extraction,
//                                      #   or on a merged tree — the deploy-merge rule); --lower-only never raises; --preview prints WOULD rows, writes nothing
//   node tools/check/ratchets.mjs --fold     # sum tests/data/ratchets.d/*.json into ratchets.json, delete them
//   node tools/check/ratchets.mjs --auto-raise[=N]   # the commit hook's form (bare = a flat 20; =N keeps N): on a topic branch it writes
//                                      #   tests/data/ratchets.d/<branch>.json (a delta), never ratchets.json
//   node tools/check/ratchets.mjs --update --fragment --reason="<why>"   # a deliberate tree-metric raise as this branch's delta
//   node tools/check/ratchets.mjs --json     # {ok, rows:[{file, metric, value, ceiling, over, slack}]}
//   node tools/check/ratchets.mjs --failing [--only <re>] | --explain   # triage: only OVER/LOOSE rows, each with its cure; --explain: old -> new, owning fragment, ONE command
//   node tools/check/ratchets.mjs --base <ref> [--max-raise=40] [--advisory]   # --advisory: a raise past the absorb
//                                      #   annotates instead of failing — for PUSH runs, where no PR body can carry the reason
//                                      # every ceiling that moved since <ref> (git show); raises are
//                                      #   warnings. A raise past the commit hook's absorb fails ONLY when
//                                      #   the SOURCE file's metric also grew past absorb since <ref> —
//                                      #   a ceiling catch-up after other PRs landed growth (file delta ≤
//                                      #   absorb) is a warning, not a red. ci.yml's guards job runs this
//                                      #   against the PR base / deploy tip.
//
// Replaced the module-size unit test on 2026-09-03 (Phase 1-lite of
// docs/research/TREE-RESTRUCTURE-2026-09.md). The idiom is unchanged — a number
// you must look at gets thought about — but the number now lives in data, one
// tool measures every metric the same way, and the history moved to
// docs/notes/CEILING-HISTORY.md instead of 1,280 comment lines beside the numbers.
//
// Metrics (per file, only those named in ratchets.json):
//   lines      split-newline count — the old module-size metric, kept so the
//              history stays comparable
//   codeLines  non-comment, non-blank lines (a comment explaining a fixed bug
//              is the one growth the ratchet tolerates; this metric ignores it)
//   gMembers   members of the `G` façade literal (tools/check/check-gctx.mjs scanGameCtx)
//   topLets    column-0 `let` declarations — the closure state a carve must move
//
// Two scopes: `files` (a metric of ONE file) and `tree` (a metric of a whole
// subtree — CSS classes across css/, bare catches across js/). A tree metric
// takes no file; it is named directly in the `tree` map, and
// `node tools/check/tree-counts.mjs --offenders` prints the breakdown behind it.
//
// ONE slack rule, with a declared exception: a ceiling more than
// max(min(SLACK_MIN, SLACK_SMALL_PCT of itself), SLACK_PCT of itself, 1) above
// its value has stopped ratcheting; lower it (`--update`). A small count gets a
// proportional slack (#10386 m3: a flat 60 was half of topLets' 114); from a
// ceiling of 300 up the rule is today's max(60, 4%). An entry may set its own
// `slack` when its guard is TIGHTER than max(SLACK_MIN, SLACK_PCT) — `{ "ceiling":
// 3, "slack": 0 }` is exact equality, which is what css-token-adoption's counts
// have always asserted ("lower it to lock the win in"). A `slack` above that
// bound is refused, because folding five mechanisms into one must not quietly
// widen any of them; the --base diff still names a slack added or widened.
import fs from "node:fs";
import cp from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA = path.join(ROOT, "tests/data/ratchets.json");
export const SLACK_MIN = 60;
export const SLACK_PCT = 0.04;
export const SLACK_SMALL_PCT = 0.2;
// Never 0: a slack of 0 means an EXACT ceiling (never auto-raised, its own cure text), which only an entry declares.
export const SLACK_FLOOR = 1;

/** The default slack a ceiling without its own `slack` is held to (#10386 m3). */
export function defaultSlack(ceiling) {
  return Math.max(Math.min(SLACK_MIN, Math.round(ceiling * SLACK_SMALL_PCT)), Math.round(ceiling * SLACK_PCT), SLACK_FLOOR);
}
/** The default rule as LOOSE prints it. */
export function defaultSlackRule(ceiling) {
  return `max(min(${SLACK_MIN}, ${SLACK_SMALL_PCT * 100}%), ${SLACK_PCT * 100}%, ${SLACK_FLOOR}) = ${defaultSlack(ceiling)}`;
}

const COMMENT = /^\s*(\/\/|\*|\/\*)/;

export const METRICS = {
  lines: (rel, text) => text.split("\n").length,
  codeLines: (rel, text) => text.split("\n").filter((l) => l.trim() && !COMMENT.test(l)).length,
  topLets: (rel, text) => text.split("\n").filter((l) => /^let /.test(l)).length,
  // How many manifest files pick-tests routes with NOTHING but the two blanket
  // rules. A count, not a path list: the Phase 2b window moves 91 files, and a
  // frozen list keyed on paths needs a hand edit per move while saying nothing
  // the number does not. It may shrink (a file gains a rule) and must not grow
  // (a moved file that fell off its old rule is the regression a tree move
  // causes); tests/unit/pick-tests.test.mjs prints the live list on a failure.
  blanketOnlyRoutes: async (rel) => {
    if (rel !== "tools/ci/pick-tests.mjs") throw new Error(`blanketOnlyRoutes is a tools/ci/pick-tests.mjs metric (asked for ${rel})`);
    const { blanketOnly } = await import("../ci/pick-tests.mjs");
    return blanketOnly().length;
  },
  gMembers: async (rel) => {
    if (rel !== "js/game.js") throw new Error(`gMembers is a js/game.js metric (asked for ${rel})`);
    const { scanGameCtx } = await import("./check-gctx.mjs");
    return scanGameCtx().members.size;
  },
};

/** Metrics of a whole subtree rather than one file. Each returns a count. */
export const TREE_METRICS = {
  cssClasses: async () => (await import("./tree-counts.mjs")).classTokens().size,
  shellNodes: async () => (await import("./tree-counts.mjs")).shellNodes(),
  bareCatches: async () => (await import("./tree-counts.mjs")).bareCatches(),
  waitNoPolling: async () => (await import("./tree-counts.mjs")).waitNoPolling(),
  waitForTimeout: async () => (await import("./tree-counts.mjs")).waitForTimeout(),
  subFloorFontSize: async () => (await import("./tree-counts.mjs")).subFloorFontSize(),
  rawSpacing: async () => (await import("./tree-counts.mjs")).rawSpacing(),
  rawColor: async () => (await import("./tree-counts.mjs")).rawColor(),
  rawColorDistinct: async () => (await import("./tree-counts.mjs")).rawColorDistinct(),
  dynamicIdReads: async () => (await import("./shell-ids.mjs")).dynamicIdReads(),
  // Coverage-shaped ratchets (2026-09-22). Each names a way a test suite can
  // look larger than it is: a module no test names, a test that only WAITS
  // (its condition is the assertion, and a timeout reads as a hang), and a
  // browser spec that could run in the VM adapter but still spends
  // SwiftShader minutes. All three are shrink-only.
  zeroRefModules: async () => (await import("./tree-counts.mjs")).zeroRefModules(),
  // U0 counters (#6920, #6944): shrink-only, slack 0. Dynamic imports so gateClosure does not grow.
  sourceSliceTests: async () => (await import("./tree-counts.mjs")).sourceSliceTests(),
  typeofGuards: async () => (await import("./tree-counts.mjs")).typeofGuards(),
  gWrites: async () => (await import("./tree-counts.mjs")).gWrites(),
  // Subject, not shape (#13547, Retro H5): pure js/css scans and pins on js/ text; shrink-only, slack 0.
  pureScanFiles: async () => (await import("./tree-counts.mjs")).pureScanFiles(),
  jsSourcePins: async () => (await import("./tree-counts.mjs")).jsSourcePins(),
  // The boot wall (tools/check/boot-wall.mjs; tests/unit/boot-load-budget.test.mjs asserts it): every visit parses
  // these before the title. They left that test's hand-written MAX_EAGER_* constants (2026-11-19,
  // docs/notes/BUDGET-RATCHETS-2026-11-19.md): each PR re-measured them on its own old tip, so two fixers'
  // numbers went stale against each other. Here a lowering is the branch's own fragment delta and a raise is
  // Bryce's `ratchet-raise` (merge-gate raise row).
  // eagerCodeBytes (2026-11-20, Bryce's B+D, docs/notes/RATCHET-REVIEW-2026-11-20.md) replaced eagerBytes: the
  // wall with comments and spare whitespace stripped (tools/lib/js-strip.mjs), because Pages ships minified code and
  // a comment trim saved a player nothing. Its entry carries `absorb`: a branch's own growth up to that many bytes is
  // the commit hook's fragment, no label; past it the raise is Bryce's `ratchet-raise` as before.
  eagerScripts: async () => (await sessionWall()).scripts,
  eagerCodeBytes: async () => (await sessionWall()).codeBytes,
  eagerBytes: async () => (await sessionWall()).bytes,   // retired (RETIRED_TREE)
  implicitAsserts: async () => (await import("./tree-counts.mjs")).implicitAssertsNow(),
  twinDebt: async () => (await (await import("../ci/twinned-specs.mjs")).twinDebt()).length,
  assertPins: async () => pinCount("assertPins"),
  assertPinsAll: async () => pinCount("assertPinsAll"),
  rawGameReads: async () => pinCount("rawGameReads"),
  vmSrcLoads: async () => pinCount("vmSrcLoads"),
};

/* PIN COUNTERS, DIFF-RELATIVE ON A PR (2026-10-26, system audit §6/§9). Three
 * shrink-only counts used to live as inline CEILING constants in their tests
 * (assert-match-ratchet 7314, source-pin-hygiene 308, vm-filename-lint 599) with
 * no fragment mechanism, and PR CI judges the MERGE REF: two PRs that each added
 * one site both went red, and so did every other open PR, once either merged —
 * 74 of 80 red PR runs and 5 of 6 shipped-red trains in three days. Their
 * ceilings now live in ratchets.json `tree` (raises are ratchets.d fragments),
 * and outside APEX_RATCHET_ABSOLUTE=1 (set by ci.yml on push and schedule) a row
 * fails only when the change makes it WORSE than its base: over(head) >
 * over(base), where the base count is head minus the delta of the files the
 * change touched (only those blobs are read at the base, so a blob:none clone
 * fetches a handful, not a thousand). An inherited overage warns and stays green.
 * assertPins and assertPinsAll carry `absorb: 5` (D-037, eagerCodeBytes' mechanism): the commit hook writes a
 * branch's own growth of up to 5 since its merge base (pinDelta) as its fragment; past 5 it is `ratchet-raise`.
 * Every added pin is booked, headroom or not (BOOK-OWN, #6819, at pinVerdict). */
const RAW_GAME = /game\.js(?:"|'(?!s\b))/g;
// `assert.ok(x.includes(` is the same source pin as `assert.match(x, /…/)`: counting
// both keeps "includes() instead of assert.match" from lowering the number.
const ASSERT_PIN = /assert\.match\b|assert\.ok\(\s*!?\s*[\w$.]+\.includes\(/g;
/* assertPinsAll (audit4 E1 / tests-deep F3, 2026-10-26): every SHAPE a source pin
 * takes, not just the two assertPins counts. assertPins read 8,420 while
 * doesNotMatch alone had 1,095 uncounted sites (3.3x pass 3), so a pin written
 * as `ok(/re/.test(src))` or `doesNotMatch` booked as flat. assertPins stays as it
 * is (its ceiling and history); this is a NEW metric with its own ceiling, seeded
 * at the measured value by `ratchets.mjs --seed=assertPinsAll`. Counted: the
 * assertPins shapes; doesNotMatch; ok(<re or name>.test(…)); indexOf under
 * ok/equal; equal(x.includes(…), b); (x.match(/…/g) || []).length; ok(x.startsWith
 * / endsWith(…)); and each regex literal of an array a `for (… of [ … ])` loop
 * walks (one pin per element: a loop of 28 patterns is 28 pins, not one); and the
 * indirect bool-then-assert shape (indirectPins, below). */
const RE_LIT = String.raw`\/(?![*/])(?:[^/\\\n\[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[dgimsuyv]*`;
const PIN_ALL_SHAPES = [
  ASSERT_PIN,
  /assert\.doesNotMatch\b/g,
  new RegExp(String.raw`assert\.ok\(\s*!?\s*(?:${RE_LIT}|[\w$.]+)\.test\(`, "g"),
  /assert\.(?:ok|equal|strictEqual|notEqual|notStrictEqual)\(\s*!?\s*[\w$.]+\.indexOf\(/g,
  /assert\.(?:equal|strictEqual|notEqual|notStrictEqual|deepEqual)\(\s*[\w$.]+\.includes\(/g,
  new RegExp(String.raw`\.match\(\s*(?:${RE_LIT}|[A-Z_$][\w$]*)\s*\)\s*\|\|\s*\[\]\s*\)\.length`, "g"),
  /assert\.ok\(\s*!?\s*[\w$.]+\.(?:startsWith|endsWith)\(/g,
];
const LOOP_ARRAY = /for\s*\(\s*(?:const|let|var)\s+[^;)]*?\s+of\s+\[/g;
const LOOP_NAMED = /for\s*\(\s*(?:const|let|var)\s+[^;)]*?\s+of\s+([A-Za-z_$][\w$]*)\s*\)/g;
/** Regex literals that are elements (or tuple members) of each array a
 *  `for (… of [ … ])` loop walks, inline or as a `const NAME = [ … ]` the loop
 *  names. A light scanner: strings and regex literals are skipped whole so a `]`
 *  inside them cannot close the array early. Each array is counted once. */
export function loopRegexPins(t) {
  let n = 0;
  for (const m of t.matchAll(LOOP_ARRAY)) n += arrayRegexes(t, m.index + m[0].length);
  const names = new Set([...t.matchAll(LOOP_NAMED)].map((m) => m[1]));
  for (const name of names) {
    const decl = new RegExp(String.raw`(?:const|let|var)\s+${name.replace(/\$/g, "\\$")}\s*=\s*(?:Object\.freeze\(\s*)?\[`, "g");
    for (const m of t.matchAll(decl)) n += arrayRegexes(t, m.index + m[0].length);
  }
  return n;
}
function arrayRegexes(t, start) {
  let n = 0;
  const lit = new RegExp(RE_LIT, "y");
  {
    let i = start, depth = 1, prev = "[";
    while (i < t.length && depth > 0) {
      const c = t[i];
      // An escape outside a string sits in a regex the scan walks through: `\/*` is no comment.
      if (c === "\\") { i += 2; prev = c; continue; }
      // A `/` then `/` or `*` is a comment in any position (a regex cannot open so), and its
      // apostrophes must not open a fake string that runs past the array (#9356).
      if (c === "/" && (t[i + 1] === "/" || t[i + 1] === "*")) {
        const end = t[i + 1] === "/" ? t.indexOf("\n", i) : t.indexOf("*/", i + 2);
        i = end < 0 ? t.length : end + (t[i + 1] === "/" ? 1 : 2); continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        let j = i + 1;
        while (j < t.length && t[j] !== c) j += t[j] === "\\" ? 2 : 1;
        i = j + 1; prev = c; continue;
      }
      // A regex opens after any operator or opener, not only `[`/`,`: walking `.matchAll(/["']/)`
      // char by char opened fake strings too (#9356). Only an element position counts.
      if (c === "/" && /[[,(=:!&|?{};+\-*%<>~^]/.test(prev)) {
        lit.lastIndex = i;
        const r = lit.exec(t);
        if (r) { if (prev === "[" || prev === ",") n++; i += r[0].length; prev = "/"; continue; }
      }
      if (c === "[") depth++;
      else if (c === "]") depth--;
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  return n;
}
/* INDIRECT PINS (audit 2026-11-10, item 9): `const b = src.includes("x");
 * assert.equal(b, true)` is the same source pin as `assert.ok(src.includes("x"))`,
 * written in two statements so none of the shapes above sees it — and at least
 * three tests did it on purpose to stay under the ceiling. Counted: a variable
 * assigned from `<x>.includes(`, `<re or name>.test(` or a `<x>.indexOf(…)` compared
 * against -1/0, that a LATER assert.* / assert(…) call names as a bare word (not
 * `b.x`, `b(`, `b[`). One pin per variable, however many asserts read it. A
 * static scan, not a data-flow analysis: shadowing and reassignment are ignored. */
const INDIRECT_DECL = new RegExp(String.raw`(?:\b(?:const|let|var)\s+|,\s*)([A-Za-z_$][\w$]*)\s*=\s*!?\s*(?:`
  + String.raw`(?:${RE_LIT}|[\w$.]+(?:\([^()\n]*\))?)\.(?:includes|test)\(`
  + String.raw`|[\w$.]+(?:\([^()\n]*\))?\.indexOf\([^\n;]*?\)\s*(?:>=\s*0|>\s*-1|!==?\s*-1))`, "g");
const ASSERT_CALL = /\bassert(?:\.\w+)?\s*\(/g;
export function indirectPins(t) {
  const calls = [...t.matchAll(ASSERT_CALL)].map((m) => {
    const eol = t.indexOf("\n", m.index);
    return { at: m.index, text: t.slice(m.index + m[0].length, eol < 0 ? t.length : eol) };
  });
  let n = 0;
  for (const m of t.matchAll(INDIRECT_DECL)) {
    const word = new RegExp(String.raw`(?<![\w$.])${m[1].replace(/\$/g, "\\$")}(?![\w$])(?!\s*[.(\[])`);
    if (calls.some((c) => c.at > m.index && word.test(c.text))) n++;
  }
  return n;
}
export const countPinsAll = (t) => PIN_ALL_SHAPES.reduce((a, re) => a + (t.match(re) || []).length, 0) + loopRegexPins(t) + indirectPins(t);

export const PIN_METRICS = {
  assertPins: { dirs: ["tests/unit"], exempt: ["tests/unit/assert-match-ratchet.test.mjs"],
    count: (t) => (t.match(ASSERT_PIN) || []).length },
  assertPinsAll: { dirs: ["tests/unit"], exempt: ["tests/unit/assert-match-ratchet.test.mjs"], count: countPinsAll },
  rawGameReads: { dirs: ["tests"], exempt: ["tests/helpers/game-source.mjs", "tests/unit/source-pin-hygiene.test.mjs"],
    count: (t) => (t.match(RAW_GAME) || []).length },
  vmSrcLoads: { dirs: ["tests/unit", "tests/helpers"], exempt: [], skipDir: "fixtures",
    count: async (t, rel) => {
      const { lintSource } = await import("./vm-filename-lint.mjs");
      return lintSource(t, rel).sites.filter((s) => s.kind === "missing" && s.src).length;
    } },
};
export const pinPatterns = { ASSERT_PIN, RAW_GAME };

const pinFile = (m, rel) => /\.(mjs|cjs|js)$/.test(rel) && !m.exempt.includes(rel)
  && m.dirs.some((d) => rel.startsWith(d + "/")) && !rel.split("/").includes("node_modules")
  && !(m.skipDir && rel.split("/").includes(m.skipDir));

function pinWalk(m) {
  const out = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = rel + "/" + e.name;
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== m.skipDir) walk(r); }
      else if (pinFile(m, r)) out.push(r);
    }
  };
  for (const d of m.dirs) if (fs.existsSync(path.join(ROOT, d))) walk(d);
  return out;
}

/** Under CI (GITHUB_ACTIONS=true or CI=true) the checkout is clean except for what tests write while they run, so a
 *  pin snapshot reads the INDEX (committed plus staged blobs) and never an untracked or unstaged working-tree file
 *  (#8473: #8464's phantom +5 in run 47197412761). The index, not HEAD: merge-gate judges a PR in a `merge --no-commit`
 *  worktree, where the change under judgment is staged and nothing is committed. Locally the working tree counts,
 *  staged, unstaged and untracked alike. */
export const pinIndexOnly = (env = process.env) => env.GITHUB_ACTIONS === "true" || env.CI === "true";

const pinGit = (...a) => cp.execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 });

/** The texts of `rels` at `ref` (a commit, or "" for the index's stage 0) in ONE `git cat-file --batch` call, as
 *  Map rel -> text (a path absent there is left out). */
function blobsAt(ref, rels) {
  const out = new Map();
  if (!rels.length) return out;
  const buf = cp.execFileSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: rels.map((r) => `${ref}:${r}`).join("\n") + "\n",
    stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 30 });
  let at = 0;
  for (const rel of rels) {
    const nl = buf.indexOf(10, at);
    const head = buf.toString("utf8", at, nl).split(" ");
    at = nl + 1;
    if (head.length !== 3 || !/^\d+$/.test(head[2])) continue; // "<name> missing" / "ambiguous"
    const size = Number(head[2]);
    if (head[1] === "blob") out.set(rel, buf.toString("utf8", at, at + size));
    at += size + 1;
  }
  return out;
}

/** ONE read of a pin metric's files (#8473): {name, indexOnly, counts: Map rel -> n}. pinSites, pinCount, pinDelta
 *  and pinVerdict all judge from one snapshot, so a verdict's value and its growth never come from two moments. */
export async function pinSnapshot(name, { env = process.env } = {}) {
  const m = PIN_METRICS[name];
  if (!m) throw new Error(`ratchets: unknown pin metric "${name}"`);
  const indexOnly = pinIndexOnly(env);
  if (!session) return takePinSnapshot(m, name, indexOnly);
  // One measure session counts each pin metric once (#13689): measure() and relativize()'s pinVerdict share it.
  const key = `${name}\0${indexOnly}`;
  if (!session.snaps.has(key)) session.snaps.set(key, takePinSnapshot(m, name, indexOnly));
  return session.snaps.get(key);
}
async function takePinSnapshot(m, name, indexOnly) {
  const counts = new Map();
  if (indexOnly) {
    const rels = [...new Set(pinGit("ls-files", "-z", "--cached", "--", ...m.dirs).split("\0").filter((f) => f && pinFile(m, f)))];
    for (const [rel, t] of blobsAt("", rels)) counts.set(rel, await m.count(t, rel));
  } else {
    for (const rel of pinWalk(m)) {
      let t;
      try { t = fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { continue; } // removed mid-walk
      counts.set(rel, await m.count(t, rel));
    }
  }
  return { name, indexOnly, counts };
}

/** Per-file counts of a pin metric, as [[rel, n]] (n > 0), from one snapshot (pinSnapshot). */
export async function pinSites(name, { env = process.env, snap } = {}) {
  const s = snap ?? await pinSnapshot(name, { env });
  return [...s.counts].filter(([, n]) => n > 0);
}

export async function pinCount(name, { env = process.env, snap } = {}) {
  const s = snap ?? await pinSnapshot(name, { env });
  let n = 0;
  for (const c of s.counts.values()) n += c;
  return n;
}

/** The pin growth since <ref> and the files behind it: {delta, files: [[rel, +n|-n]]}. The NOW side of every file is
 *  read from the snapshot (never re-read), so `value - delta` is the base value of the same tree. Index-only
 *  snapshots diff <ref> against the index (--cached); working-tree ones add unstaged and untracked files. */
export async function pinDeltaFiles(name, ref, { env = process.env, snap } = {}) {
  const m = PIN_METRICS[name];
  const s = snap ?? await pinSnapshot(name, { env });
  const changed = s.indexOnly
    ? pinGit("diff", "--cached", "--name-only", "-z", "--no-renames", ref, "--", ...m.dirs).split("\0")
    : [...pinGit("diff", "--name-only", "-z", "--no-renames", ref, "--", ...m.dirs).split("\0"),
      ...pinGit("ls-files", "-z", "--others", "--exclude-standard", "--", ...m.dirs).split("\0")];
  const rels = [...new Set(changed.filter((f) => f && pinFile(m, f)))].sort();
  const before = blobsAt(ref, rels);
  const files = [];
  let delta = 0;
  for (const rel of rels) {
    const now = s.counts.get(rel) ?? 0;
    const was = before.has(rel) ? await m.count(before.get(rel), rel) : 0;
    if (now !== was) { files.push([rel, now - was]); delta += now - was; }
  }
  return { delta, files };
}

/** How much the pin count grew since <ref> (pinDeltaFiles' delta). */
export async function pinDelta(name, ref, opts = {}) {
  return (await pinDeltaFiles(name, ref, opts)).delta;
}

/** "a.test.mjs +3, b.test.mjs -1" — the files behind a pin delta, for a failure message (#8473). */
export const pinDeltaText = (files = []) => files.length
  ? files.map(([f, n]) => `${f} ${n > 0 ? "+" : ""}${n}`).join(", ") : "no file differs from the base";

/** Where a pin row is judged. `absolute` (APEX_RATCHET_ABSOLUTE=1: ci.yml on push,
 *  schedule and the Pages call) compares to the ceiling alone. Otherwise the base
 *  is APEX_RATCHET_BASE_REF (merge-gate's merge worktree names the tip), else the
 *  merge ref's first parent on a pull_request run (GitHub's refs/pull/N/merge), else
 *  the merge-base with the deploy branch (a local branch; a sync merge's HEAD^1 is
 *  NOT the base there), else absolute when no base is reachable. During a merge
 *  (a sync's pre-commit hook) that base is the one the merge commit will have,
 *  `merge-base <ref> HEAD MERGE_HEAD` as in mergeBase(): against the OLD base the
 *  merged tip's own pin growth read as the branch's (#10431). */
export function ratchetMode(env = process.env) {
  if (env.APEX_RATCHET_ABSOLUTE === "1") return { mode: "absolute", why: "APEX_RATCHET_ABSOLUTE=1" };
  const git = (...a) => cp.execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const ok = (ref) => { try { return git("rev-parse", "--verify", "-q", `${ref}^{commit}`); } catch { return null; } };
  if (env.APEX_RATCHET_BASE_REF) {
    const sha = ok(env.APEX_RATCHET_BASE_REF);
    return sha ? { mode: "relative", base: sha, why: `APEX_RATCHET_BASE_REF=${env.APEX_RATCHET_BASE_REF}` }
      : { mode: "absolute", why: `APEX_RATCHET_BASE_REF ${env.APEX_RATCHET_BASE_REF} is not in this clone` };
  }
  if (env.GITHUB_EVENT_NAME === "pull_request" && ok("HEAD^2")) {
    const sha = ok("HEAD^1");
    if (sha) return { mode: "relative", base: sha, why: "the merge ref's first parent (the base tip GitHub merged onto)" };
  }
  const r = resolveDeployBase();
  if (!r.base) return { mode: "absolute", why: "no base reachable" };
  warnStale(r, env);
  const why = `merge-base with ${r.ref}${r.merging ? " (HEAD + MERGE_HEAD)" : ""}`;
  return { mode: "relative", base: r.base, why: r.stale.length ? `${why}; ${staleText(r)}` : why };
}

/** The ONE local deploy-base resolver (#11095), shared by ratchetMode() and mergeBase():
 *  `git merge-base <ref> HEAD [MERGE_HEAD]` for every candidate that exists (`origin/<deploy>`,
 *  then the local `<deploy>`), keeping the NEWEST (a candidate wins when the current pick's base
 *  is its ancestor; diverged candidates keep the first). Before, the first ref that merge-based
 *  won, so a stale `origin/<deploy>` shadowed a fresher local one and charged the tip's own growth
 *  to the branch. `stale` names each candidate behind the pick, and the pick itself when it is
 *  the merge-base and HEAD merged a commit that descends from it (HEAD holds a newer tip than
 *  every local ref: only a fetch helps; the base is unchanged). No fetch here: the guards stay
 *  offline. {base, ref, merging, stale: [{ref, merged?}]}; base null when nothing resolves. */
export function resolveDeployBase({ root = ROOT, refs = [`origin/${DEPLOY_BRANCH}`, DEPLOY_BRANCH] } = {}) {
  const git = (...a) => cp.execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const ok = (ref) => { try { return git("rev-parse", "--verify", "-q", `${ref}^{commit}`); } catch { return null; } };
  const isAnc = (a, b) => { try { git("merge-base", "--is-ancestor", a, b); return true; } catch { return false; } };
  const merging = ok("MERGE_HEAD");
  const heads = merging ? ["HEAD", merging] : ["HEAD"];
  const cands = [];
  for (const ref of refs) {
    const tip = ok(ref);
    if (!tip) continue;
    try { cands.push({ ref, tip, base: git("merge-base", ref, ...heads) }); } catch { /* unrelated history */ }
  }
  if (!cands.length) return { base: null, ref: null, merging, stale: [] };
  let pick = cands[0];
  for (const c of cands.slice(1)) if (c.base !== pick.base && isAnc(pick.base, c.base)) pick = c;
  const stale = cands.filter((c) => c.base !== pick.base && isAnc(c.base, pick.base)).map((c) => ({ ref: c.ref }));
  if (pick.base === pick.tip && !stale.some((s) => s.ref === pick.ref)) {
    let merges = [];
    try { merges = git("rev-list", "--merges", "--parents", "-n", "50", `${pick.base}..HEAD`).split("\n").filter(Boolean); } catch { /* none */ }
    const newer = merges.some((line) => line.split(" ").slice(2).some((p) => p !== pick.base && isAnc(pick.base, p)));
    if (newer) stale.push({ ref: pick.ref, merged: true });
  }
  return { base: pick.base, ref: pick.ref, merging, stale };
}

const fetchHint = (ref) => ref.startsWith("origin/") ? `git fetch origin ${ref.slice(7)}` : `git fetch origin ${ref}:${ref}`;
/** "origin/<deploy> is behind HEAD's merge-base; run `git fetch origin <deploy>`" per stale candidate. */
export const staleText = (r) => r.stale.map((s) => s.merged
  ? `${s.ref} is behind a deploy tip HEAD already merged; run \`${fetchHint(s.ref)}\``
  : `${s.ref} is behind HEAD's merge-base with ${r.ref}; run \`${fetchHint(s.ref)}\``).join("; ");
let staleWarned = false;
/** One stderr line per process for a stale candidate; never on CI, never a verdict change. */
function warnStale(r, env = process.env) {
  if (staleWarned || !r.stale.length || env.GITHUB_ACTIONS === "true" || env.CI === "true") return;
  staleWarned = true;
  process.stderr.write(`ratchets: ${staleText(r)}\n`);
}

/** One pin row judged by ratchetMode: {metric, value, ceiling, over, base?, inherited, ok, mode, why}. */
export async function pinVerdict(name, { env = process.env, data = load() } = {}) {
  const raw = data.tree?.[name];
  if (raw === undefined) throw new Error(`tests/data/ratchets.json has no tree.${name}`);
  const { ceiling, slackMax } = entry(raw, `tree ${name}`);
  const snap = await pinSnapshot(name, { env });
  const value = await pinCount(name, { snap });
  const mode = ratchetMode(env);
  const row = { metric: name, value, ceiling, slackMax, over: Math.max(0, value - ceiling), slack: ceiling - value, mode: mode.mode, why: mode.why, inherited: false, indexOnly: snap.indexOnly };
  if (mode.mode === "absolute") return { ...row, ok: row.over === 0, looseOk: row.slack <= slackMax };
  let baseCeiling = ceiling, booked;
  try {
    const at = layersAt(mode.base), b = applyFragments(at.base, at.frags).tree?.[name];
    if (b !== undefined) baseCeiling = entry(b, `tree ${name} at base`).ceiling;
    booked = bookedPins(name, at, { base: loadBase(), frags: readFragments() });
  } catch { /* base predates the entry */ }
  const { delta, files } = await pinDeltaFiles(name, mode.base, { snap });
  const judged = pinJudge({ value, ceiling, slackMax, baseCeiling, growth: delta, absorb: absorbOf(raw), booked });
  return { ...row, ...judged, deltaFiles: files, base: { ref: mode.base, ...judged.base } };
}

/** The relative verdict of one pin row, PURE: `growth` is the change's pin delta since the base, `baseCeiling` the
 *  ceiling there. Without an absorb the old rule (no overage beyond the base's); with one, BOOK-OWN (below). */
export function pinJudge({ value, ceiling, slackMax, baseCeiling, growth, absorb = 0, booked: own = undefined }) {
  const baseValue = value - growth;
  const over = Math.max(0, value - ceiling), baseOver = Math.max(0, baseValue - baseCeiling);
  const out = { base: { value: baseValue, ceiling: baseCeiling, over: baseOver },
    inherited: over > 0 && over <= baseOver, ok: over <= baseOver,
    looseOk: ceiling - value <= slackMax || baseCeiling - baseValue > slackMax };
  if (!(absorb > 0)) return out;
  // BOOK-OWN (#6819): growth is judged against what the change BOOKED (its own fragments' raises: bookedPins, or the
  // ceiling minus the base ceiling when the fragments are not read), never against headroom the base happened to have.
  const booked = Math.max(0, Number.isFinite(own) ? own : ceiling - baseCeiling), unbooked = Math.max(0, growth - booked);
  return { ...out, growth, booked, unbooked, ok: unbooked === 0, inherited: over > 0 && unbooked === 0 };
}

/* A LOWERING BOOKS NOTHING NEGATIVE (#8585 C1, 2026-12-04). Train #8476 (cars #8391 #8445 #8452 #8463; CI run
 * 47202234136, job 144596710522) went red on `(tree) assertPinsAll` with every car green alone: #8391's fragment
 * carried assertPinsAll -2 while its own pin growth was -1 (an own cut that a later commit half gave back; the hook
 * re-clamps only when it runs). The ceiling minus the base ceiling NETS every fragment, so that stale -1 cancelled a
 * pin another car had booked: on the merge ref (base fcacc7ba) +10 pins against 9 booked, `unbooked 1`. Each
 * fragment's delta is now booked on its own and a negative one counts as 0: a cut lowers the ceiling (the tip's
 * headroom, the deploy branch's to snap) but never un-books a sibling. ratchets.json's own change (an `--update` or
 * `--fold` on the deploy branch) stays signed, and so does a fragment that is gone (`--fold` moved it into the json). One fragment per branch, so a single PR's verdict is unchanged. */
/** The pins the change books for tree metric `metric` between two layer sets ({ base: ratchets.json, frags:
 *  [{name, data}] }): ratchets.json's ceiling change plus each fragment's change, a negative one counted as 0. PURE. */
export function bookedPins(metric, before, after) {
  const ceil = (j) => { const r = j?.tree?.[metric]; return r === undefined ? 0 : entry(r, `tree ${metric}`).ceiling; };
  const own = (frags) => new Map((frags || []).map((f) => [f.name, Number(f.data?.tree?.[metric]) || 0]));
  const a = own(before.frags), b = own(after.frags);
  let booked = ceil(after.base) - ceil(before.base);
  // A fragment that is gone was folded into ratchets.json (`--fold`, the deploy branch only): a transfer, signed.
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const d = (b.get(name) || 0) - (a.get(name) || 0);
    booked += (after.frags || []).some((f) => f.name === name) ? Math.max(0, d) : d;
  }
  return booked;
}

/** One OVER row as a line. A BOOK-OWN row (`unbooked`) can sit under its ceiling, so it prints its own numbers (the
 *  measured value, the growth and what was booked), never `value > ceiling` (#8585 C1: "10855 > 10883 (+1)"). PURE. */
export function overLine(r) {
  if (r.unbooked > 0 && Number.isFinite(r.growth) && Number.isFinite(r.booked)) {
    const since = r.base?.ref ? ` since the base ${String(r.base.ref).slice(0, 8)}` : "";
    return `${r.file} ${r.metric}: ${r.value} at ceiling ${r.ceiling} — +${r.growth} pin(s)${since}, ${r.booked} booked: +${r.unbooked} unbooked (BOOK-OWN)`;
  }
  return `${r.file} ${r.metric}: ${r.value} > ceiling ${r.ceiling} (+${r.over})`;
}

/* BOOK-OWN (#6819, 2026-11-26). The pin ceilings sat at the tip's exact count, so a PR that added one pin while its
 * base still had a pin of headroom booked nothing and passed; a sibling then used the same headroom, the tip reached
 * the ceiling, and the first PR's merge result was over (gate ratchets=FAIL: #6779 01:55Z; #6790 #6784 #6774 #6783
 * 03:15Z; #6808 #6790 04:30Z). Headroom shared between open PRs is a race. So for an entry with an `absorb`
 * (assertPins, assertPinsAll) a change must book every pin it adds in its own fragment: `unbooked` = its growth since
 * the base minus the ceiling raise it carries. Unbooked growth is red at once, on the PR's own run, whatever headroom
 * the base had; booked growth composes under any merge order (ceiling and count rise by the same N), so a tip move
 * alone never turns a green PR red. The commit hook books up to `absorb` (unchanged, D-037); past it is
 * `ratchet-raise` as before. Headroom already on the tip is only the deploy branch's to lower (`--lower-only`). */
/** Rows to write as this branch's fragment: an absorb pin row with unbooked growth (relativize) adds exactly that,
 *  and an absorb pin row over only by an inherited overage books nothing. Other rows pass through. PURE. */
export function bookPins(rows, judged = []) {
  const unbooked = new Map(judged.filter((j) => j.unbooked > 0).map((j) => [j.metric, j.unbooked]));
  const out = [];
  for (const r of rows) {
    if (!(r.tree && Object.hasOwn(PIN_METRICS, r.metric) && r.absorb > 0)) { out.push(r); continue; }
    if (unbooked.has(r.metric)) out.push({ ...r, value: r.ceiling + unbooked.get(r.metric) });
    else if (r.value <= r.ceiling) out.push(r);   // the own-cut and give-back paths (attributeTree's ownMin/ownFrag)
  }
  return out;
}

/** Tree metrics retired for a successor: deleting one is the planned switch, not a guard removed (compareToBase's
 *  GONE row). merge-gate's raise row still names the removal, so the switching PR carries Bryce's `ratchet-raise`. */
export const RETIRED_TREE = Object.freeze({ eagerBytes: "eagerCodeBytes" });

/** The successor a deleted tree metric was retired for, when `tree` (the current ceilings) carries it; else null. PURE. */
export function retiredFor(metric, tree) {
  const next = Object.hasOwn(RETIRED_TREE, metric) ? RETIRED_TREE[metric] : null;
  return next && Object.hasOwn(tree || {}, next) ? next : null;
}

/** An entry's `absorb` (bytes or counts a branch may add without a label), 0 when it grants none. Throws on a bad
 *  value: a NaN absorb would compare false and silently grant nothing, or everything. */
export function absorbOf(raw, label = "entry") {
  if (typeof raw !== "object" || !raw || raw.absorb === undefined) return 0;
  if (!(Number.isFinite(raw.absorb) && raw.absorb >= 0)) throw new Error(`${label}: absorb ${raw.absorb} is not a finite number >= 0`);
  return raw.absorb;
}

/** A ceiling entry is a bare number, or {ceiling, slack[, absorb]} when its guard is tighter. Exported for the merge
 *  train's fragment re-snap (merge-train.mjs resnapTree), which reads ceilings from git blobs. */
export function entry(raw, label) {
  const ceiling = typeof raw === "number" ? raw : raw?.ceiling;
  if (typeof ceiling !== "number") throw new Error(`${label}: no ceiling`);
  // NaN / Infinity compare false against everything, so such a ceiling would
  // never trip (and `value > NaN` reads as "under"): reject it by name.
  if (!Number.isFinite(ceiling)) throw new Error(`${label}: ceiling ${ceiling} is not a finite number`);
  if (typeof raw !== "number" && raw.slack !== undefined && !(Number.isFinite(raw.slack) && raw.slack >= 0)) {
    throw new Error(`${label}: slack ${raw.slack} is not a finite number >= 0`);
  }
  const dflt = defaultSlack(ceiling);
  // An explicit slack is bounded by the pre-#10386 rule, max(SLACK_MIN, SLACK_PCT): entries reviewed under it
  // (bareCatches 15 on 28, waitNoPolling 39 on 39) stay valid; none may exceed it.
  const cap = Math.max(SLACK_MIN, Math.round(ceiling * SLACK_PCT));
  // slackRule names the rule this entry is held to, for the LOOSE message: an
  // explicit `slack` is its own rule, never the default it tightens.
  const rule = defaultSlackRule(ceiling);
  if (typeof raw === "number") return { ceiling, slackMax: dflt, slackRule: rule, absorb: 0 };
  const absorb = absorbOf(raw, label);
  if (raw.slack === undefined) return { ceiling, slackMax: dflt, slackRule: rule, absorb };
  if (raw.slack > cap) throw new Error(`${label}: slack ${raw.slack} is looser than max(${SLACK_MIN}, ${SLACK_PCT * 100}%) = ${cap} — an entry may tighten the rule, never widen it`);
  return { ceiling, slackMax: raw.slack, slackRule: `the entry's own slack ${raw.slack}${raw.slack === 0 ? " (exact)" : ""}`, absorb };
}

/** One LOOSE row as a line: the slack it has and the rule it is held to. */
export function looseLine(r) {
  return `${r.file} ${r.metric}: ${r.value} but ceiling ${r.ceiling} (slack ${r.slack} > ${r.slackRule ?? r.slackMax})`;
}

/* PER-BRANCH RAISE FRAGMENTS (#2291, 2026-10-15). The commit hook's
 * --auto-raise wrote an ABSOLUTE ceiling into ratchets.json, so two open PRs
 * that both grew js/game.js (or apex.js) wrote different numbers on the same
 * line: #2231, #2242, #2254 and #2289 went DIRTY on this file alone while
 * their sources merged clean. Sorted one-entry-per-line keys
 * (merge-hygiene.mjs) cannot fix a same-line fight, and GitHub's mergeability
 * runs no custom merge driver. So an auto-raise on a topic branch writes a
 * DELTA to tests/data/ratchets.d/<branch>.json, a file only that branch
 * touches; the effective ceiling is ratchets.json plus every fragment.
 * Line counts add under a clean three-way merge, so the merged tip's ceiling
 * equals its value (tests/unit/ratchet-merge-hotspot.test.mjs). `--update` and
 * `--fold` write the sum back as absolutes and delete the fragments. */
const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";
export const FRAG_DIR = path.join(ROOT, "tests/data/ratchets.d");
const FRAG_REL = path.relative(ROOT, FRAG_DIR).split(path.sep).join("/");

/** ratchets.json alone, without the fragments. */
export function loadBase() {
  return JSON.parse(fs.readFileSync(DATA, "utf8"));
}

/** Every fragment on disk, as [{name, data}] sorted by name. */
export function readFragments(dir = FRAG_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
    .map((name) => ({ name, data: JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) }));
}

/** Baked data, not code: a size ceiling on it measures the data, not anyone's
 *  discipline, and every re-bake would trip it (#1659). applyFragments drops
 *  these rows, so neither the check nor --update ever sees them. */
export const EXCLUDED_FILES = new Set(["js/lighting/presets.js"]);

/** base + the deltas of every fragment. PURE. A delta for an entry that
 *  ratchets.json no longer carries (its file was deleted and --update dropped
 *  it) has nothing to move and is ignored. */
export function applyFragments(base, frags) {
  const out = JSON.parse(JSON.stringify(base));
  let label = "";
  const bump = (bag, metric, d) => {
    // Own keys only: `"constructor" in bag` is true on any object, and a
    // delta for a metric ratchets.json no longer carries is ignored by design.
    if (!bag || !Object.hasOwn(bag, metric)) return;
    if (typeof d !== "number" || !Number.isFinite(d)) throw new Error(`ratchets.d delta for ${label}${metric} must be a finite number, got ${JSON.stringify(d)}`);
    const raw = bag[metric];
    bag[metric] = typeof raw === "number" ? raw + d : { ...raw, ceiling: raw.ceiling + d };
  };
  for (const { data } of frags) {
    for (const [file, metrics] of Object.entries(data.files || {})) {
      label = `${file} `;
      const bag = out.files && Object.hasOwn(out.files, file) ? out.files[file] : null;
      for (const [m, d] of Object.entries(metrics)) bump(bag, m, d);
    }
    label = "tree ";
    for (const [m, d] of Object.entries(data.tree || {})) bump(out.tree, m, d);
  }
  for (const f of EXCLUDED_FILES) delete out.files?.[f];
  return out;
}

/** The effective ceilings: ratchets.json plus every fragment. */
export function load() {
  return applyFragments(loadBase(), readFragments());
}

/** The fragment name for the checked-out branch, or null where a fragment
 *  would be wrong: a detached HEAD, or the deploy branch itself (nothing
 *  merges into it except through a PR, so absolutes cannot fight there). */
export function fragmentName(branch) {
  if (!branch || branch === "HEAD" || branch === DEPLOY_BRANCH) return null;
  return branch.replace(/[^A-Za-z0-9._-]+/g, "--") + ".json";
}

/** The checked-out branch. `APEX_RATCHET_BRANCH` names it instead (#10550): sync-pr merges on a local
 *  `sync-pr-<branch>`, and the merge commit's hook must book into the PR branch's fragment, not a stray one. */
function currentBranch() {
  if (process.env.APEX_RATCHET_BRANCH) return process.env.APEX_RATCHET_BRANCH;
  try {
    return cp.execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return null; }
}

/** Files this branch changed against its merge-base with the deploy branch
 *  (committed, staged, unstaged, untracked), or null when no base is
 *  reachable. `APEX_RATCHETS_BASE` names the ref (tests). #2583: a delta that
 *  lowered files the branch never touched double-lowered the shared ceilings
 *  of every sibling PR. */
export function changedFiles() {
  const git = (...a) => cp.execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const mb = mergeBase();
  if (!mb) return null;
  try {
    const out = [git("diff", "--name-only", mb), git("ls-files", "--others", "--exclude-standard")].join("\n");
    return new Set(out.split("\n").filter(Boolean));
  } catch { return null; }
}

/** This branch's merge-base with the deploy branch (`APEX_RATCHETS_BASE` names
 *  the ref in tests), or null when none is reachable. During a merge (a sync, the
 *  pre-commit hook on its merge commit) HEAD is still the branch's OLD head, so the
 *  base is the one the merge commit will have: `git merge-base <ref> HEAD MERGE_HEAD`
 *  (git's base against a hypothetical HEAD+MERGE_HEAD merge). Against the old base a
 *  tip that grew since then ate the branch's own lowering (ownMin) and the slack rule
 *  refused the sync commit. */
export function mergeBase(root = ROOT) {
  if (process.env.APEX_RATCHETS_BASE) {
    const git = (...a) => cp.execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    let merging = null;
    try { merging = git("rev-parse", "-q", "--verify", "MERGE_HEAD"); } catch { /* no merge in progress */ }
    try { return git("merge-base", process.env.APEX_RATCHETS_BASE, "HEAD", ...(merging ? [merging] : [])); } catch { /* fall through to the deploy refs */ }
  }
  const r = resolveDeployBase({ root });
  if (r.base) warnStale(r);
  return r.base;
}

/* A BRANCH'S OWN TREE LOWERING (#4257, 2026-10-30). A topic fragment never
 * lowered a tree ceiling (#3996: a lowering snapped from a LOOSE base — one the
 * branch did not cause — left every sibling over once the first one merged). So
 * a branch that only REMOVED raw colours (rawColor 334 -> 321 at slack 0) failed
 * the one-slack rule with no sanctioned way out. The fix tells the two apart: a
 * tree metric that can be measured at a git ref (tree-counts AT_REF) is counted
 * at the merge-base, and the branch may lower its ceiling by its own reduction
 * and no further (`ownMin`, the branch's delta head - base, never above 0).
 * Deltas measured against the merge-base add under a clean merge exactly as
 * file line counts do, so siblings stay at ceiling == value. `ownFrag` is the
 * delta this branch's fragment already carries: an over row that only gives
 * back part of it (a colour re-added) re-snaps instead of blocking as a raise.
 * Rows outside AT_REF, or with no base, pass unchanged (the old rule). */
export async function attributeTree(rows, { name, base = mergeBase(), at, own, pinGrowth = pinDelta } = {}) {
  if (!name || !base) return rows;
  const file = path.join(FRAG_DIR, name);
  own ||= fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).tree || {} : {};
  const out = [];
  for (const r of rows) {
    const ownFrag = r.tree ? own[r.metric] || 0 : 0;
    // Any tree row this fragment already moves carries ownFrag, AT_REF form or not (#6032).
    const row = ownFrag ? { ...r, ownFrag } : r;
    // A pin row is measured at any slack: its slackMax (200) is a band, and a branch's own cut is its to book (#6023).
    const pin = r.tree && Object.hasOwn(PIN_METRICS, r.metric) && r.slack > 0;
    if (!(pin || (r.tree && (r.slack > r.slackMax || (r.over > 0 && ownFrag < 0))))) { out.push(row); continue; }
    // A pin counter (D-037) measures the branch's own delta from the files it changed, as ownGrowth does (#6023).
    if (Object.hasOwn(PIN_METRICS, r.metric)) {
      try { out.push({ ...row, ownMin: Math.min(0, await pinGrowth(r.metric, base)) }); }
      catch { out.push(row); /* base not readable: the old rule */ }
      continue;
    }
    at ||= (await import("./tree-counts.mjs")).AT_REF;   // only when a tree row needs it
    if (!Object.hasOwn(at, r.metric)) { out.push(row); continue; }
    try { out.push({ ...row, ownMin: Math.min(0, r.value - await at[r.metric](base)) }); }
    catch { out.push(row); /* base not readable (a shallow clone): the old rule */ }
  }
  return out;
}

/** A topic-branch delta may RAISE anything, but LOWER only a file the branch
 *  changed; tree metrics are not attributable to one file and pass. */
export function scopeToBranch(rows, touched = changedFiles()) {
  // A tree-wide row enters a fragment only when it is AT or OVER its ceiling (a
  // deliberate `--update --fragment` raise). Snapping a LOOSE tree ceiling down to
  // this branch's count wrote e.g. assertPins −54 into every topic fragment: the
  // first sibling to merge one pin then left each of them over on the merge
  // result (2026-10-27, PRs #3970/#3981/#3985). Tree lowering is the deploy
  // branch's `--update` / `--fold`, never a topic branch's (#2583 for files) —
  // except by the branch's OWN reduction, measured at its merge-base (#4257:
  // attributeTree sets ownMin < 0, and mergeFragment bounds the delta by it) —
  // or by giving back its own fragment's raise (#6032: ownFrag > 0; mergeFragment
  // stops the fragment at 0, the rest is the deploy branch's to lower).
  const treeOk = (r) => r.value >= r.ceiling || r.ownMin < 0 || r.ownFrag > 0;
  if (!touched) return rows.filter((r) => !r.tree || treeOk(r));
  return rows.filter((r) => (r.tree ? treeOk(r) : r.value >= r.ceiling || touched.has(r.file)));
}

/** Add `rows`' (value - ceiling) to fragment `frag` in place. A tree delta that
 *  nets below zero is dropped, not kept, unless the row carries the branch's own
 *  reduction (`ownMin`, attributeTree): then it is kept, never below ownMin. A
 *  lowering of the branch's own raise (`ownFrag` > 0, #6032) stops at zero.
 *  Before #3996 the commit hook wrote stale lowerings (assertPins −50) into open fragments; re-snapping one kept it
 *  negative at zero slack, so each pin the tip gained turned the PR red again
 *  (2026-10-27, #3970/#3981/#3985). Dropping it leaves the deploy's ceiling.
 *  Returns `frag`. PURE. */
export function mergeFragment(frag, rows) {
  for (const r of rows) {
    const scope = r.tree ? (frag.tree ||= {}) : ((frag.files ||= {})[r.file] ||= {});
    let d = (scope[r.metric] || 0) + (r.value - r.ceiling);
    if (r.tree && d < 0) d = r.ownMin < 0 ? Math.max(d, r.ownMin) : 0;
    if (d) scope[r.metric] = d; else delete scope[r.metric];
    if (!r.tree && !Object.keys(scope).length) delete frag.files[r.file];
  }
  return frag;
}

/** Merge `rows` into this branch's fragment; delete it when every delta nets
 *  to zero. */
async function writeFragment(name, rows) {
  const file = path.join(FRAG_DIR, name);
  const frag = mergeFragment(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}, rows);
  const { stableStringify } = await import("./merge-hygiene.mjs");
  const empty = !Object.keys(frag.files || {}).length && !Object.keys(frag.tree || {}).length;
  if (empty) { fs.rmSync(file, { force: true }); return; }
  fs.mkdirSync(FRAG_DIR, { recursive: true });
  fs.writeFileSync(file, stableStringify(frag));
}

/** Write `data` (effective ceilings) as the new absolute ratchets.json and
 *  delete every fragment it now includes. */
async function writeAbsolute(data) {
  const { normalizeRatchets, stableStringify } = await import("./merge-hygiene.mjs");
  fs.writeFileSync(DATA, stableStringify(normalizeRatchets(data)));
  const names = readFragments().map((f) => f.name);
  for (const name of names) fs.rmSync(path.join(FRAG_DIR, name), { force: true });
  unlinkFolded(names);
}

/** A CEILING-HISTORY reason may name its branch's fragment by path; once the
 *  fragment is folded that path is gone and docs-integrity fails the fold's
 *  commit (ratchets-fold run 39277641065). Keep the name, drop the repo path. */
function unlinkFolded(names) {
  const file = path.join(ROOT, "docs/notes/CEILING-HISTORY.md");
  if (!names.length || !fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  let out = text;
  for (const n of names) out = out.split(`tests/data/ratchets.d/${n}`).join(`ratchets.d/${n} (folded)`);
  if (out !== text) fs.writeFileSync(file, out);
}

/** `--fold`: sum the fragments into ratchets.json. No measuring, so every
 *  effective ceiling is unchanged; only where the number lives moves. */
export async function fold() {
  const n = readFragments().length;
  await writeAbsolute(load());
  return n;
}

/** Scheduled fold (.github/workflows/ratchets-fold.yml): fold only once at least
 *  `min` fragments have piled up, so a quiet week opens no PR. Returns the count
 *  folded, or 0 when it was not yet due (nothing is touched). */
export async function foldIfDue(min = 1) {
  if (readFragments().length < Math.max(1, min)) return 0;
  return fold();
}

// MEASURE CACHE (#13688). The commit hook's `--auto-raise` and the guards' ratchets.test.mjs measured the
// same tree twice per commit (17-42 s each), and autoRaise measures twice in one process. A metric's value is
// a function of the working tree alone (ceilings come from `data`, applied per call), so values are kept in
// artifacts/ratchets-measure/<key>.json, keyed by measureKey(): the `git write-tree` of a TEMP index after
// `git add -A` (every tracked and untracked, non-ignored file: a staged or unstaged edit, ratchets.json, a
// ratchets.d fragment and tools/check/*.mjs all change it), plus the content of the ignored .js/.mjs/.cjs/
// .css/.html files the metrics' fs walks can read (the BUILT_PATHS), plus pinIndexOnly(env). A metric not
// yet in the file is measured live and added. APEX_RATCHETS_NO_CACHE=1 or `{ cache: false }` measures live.
export const MEASURE_CACHE_DIR = path.join(ROOT, "artifacts/ratchets-measure");
const MEASURE_CACHE_V = 1;
const MEASURE_CACHE_KEEP = 8;
const valueKey = (file, metric) => `${file}\u0000${metric}`;

/** The content key of the working tree as measure() sees it, or null when git cannot give one. */
export function measureKey({ env = process.env, root = ROOT, dir = MEASURE_CACHE_DIR } = {}) {
  const run = (args, e = env) => cp.execFileSync("git", args, { cwd: root, env: e, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }).trim();
  let tmp = null;
  try {
    const real = env.GIT_INDEX_FILE ? path.resolve(root, env.GIT_INDEX_FILE) : path.resolve(root, run(["rev-parse", "--git-path", "index"]));
    fs.mkdirSync(dir, { recursive: true });
    tmp = path.join(dir, `.index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    if (fs.existsSync(real)) {
      fs.copyFileSync(real, tmp);   // the real index's stat cache: add -A re-hashes only changed files
      // ...and its mtime: git judges an entry "racy" (re-hashes it) when the file is not older than the INDEX FILE.
      // A fresh copy's mtime is now, so a same-size edit in the index's second kept its stale blob (CI run 50475847716).
      const st = fs.statSync(real);
      fs.utimesSync(tmp, st.atime, st.mtime);
    }
    const tenv = { ...env, GIT_INDEX_FILE: tmp };
    run(["add", "-A", "--", "."], tenv);
    const tree = run(["write-tree"], tenv);
    const indexTree = pinIndexOnly(env) ? run(["write-tree"], env) : "";
    const ignored = run(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", "js", "css", "tests", "index.html"])
      .split("\0").filter((f) => /\.(m?js|cjs|css|html)$/.test(f)).sort();
    const hash = createHash("sha256").update(`v${MEASURE_CACHE_V}\n${tree}\nindex=${indexTree}\nindexOnly=${pinIndexOnly(env)}\n`);
    for (const f of ignored) { try { hash.update(`${f}\0`).update(fs.readFileSync(path.join(root, f))); } catch { hash.update(`${f}\0gone`); } }
    return hash.digest("hex").slice(0, 40);
  } catch { return null; }
  finally { if (tmp) for (const f of [tmp, `${tmp}.lock`]) fs.rmSync(f, { force: true }); }
}

function readMeasureCache(key, dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, `${key}.json`), "utf8"));
    return j && j.v === MEASURE_CACHE_V && j.key === key && j.values && typeof j.values === "object" ? new Map(Object.entries(j.values)) : new Map();
  } catch { return new Map(); }
}

function writeMeasureCache(key, values, dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${key}.json`);
    const tmp = `${file}.${process.pid}.tmp`;   // write-then-rename: a parallel reader never sees half a file
    fs.writeFileSync(tmp, `${JSON.stringify({ v: MEASURE_CACHE_V, key, values: Object.fromEntries(values) })}\n`);
    fs.renameSync(tmp, file);
    const old = fs.readdirSync(dir).filter((f) => /^[0-9a-f]{40}\.json$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(MEASURE_CACHE_KEEP);
    for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true });
  } catch { /* a cache that cannot be written only costs the next run its time */ }
}


/* ---- the measure session (#13689) ----
 * One measure() reads ~9.7 k distinct files ~71 k times across its metric modules (most not in this file), counts
 * each pin metric twice (measure, then relativize's pinVerdict) and walks the boot wall twice. Inside
 * withMeasureCache() a utf8 fs.readFileSync of the same path returns the first read, each pin snapshot and the boot
 * wall are taken once, and any fs.writeFileSync drops the cache. Values are byte-identical; the session ends with
 * the call, so nothing outlives it (a later run, or a test that edits a file, reads fresh). */
let session = null;
const utf8Of = (opt) => (typeof opt === "string" ? opt : opt && typeof opt === "object" && !opt.flag ? opt.encoding : undefined);
export async function withMeasureCache(fn) {
  if (session) return fn();
  const s = session = { reads: new Map(), snaps: new Map(), wall: null };
  const { readFileSync, writeFileSync } = fs;
  fs.readFileSync = function cachedRead(p, opt) {
    const enc = utf8Of(opt);
    if (session !== s || typeof p !== "string" || (enc !== "utf8" && enc !== "utf-8")) return readFileSync.apply(fs, arguments);
    const key = path.resolve(p);
    let text = s.reads.get(key);
    if (text === undefined) { text = readFileSync.call(fs, p, opt); s.reads.set(key, text); }
    return text;
  };
  fs.writeFileSync = function invalidatingWrite() { s.reads.clear(); s.snaps.clear(); s.wall = null; return writeFileSync.apply(fs, arguments); };
  try { return await fn(); } finally { fs.readFileSync = readFileSync; fs.writeFileSync = writeFileSync; session = null; }
}
async function sessionWall() {
  const { wallNow } = await import("./boot-wall.mjs");
  if (!session) return wallNow();
  return (session.wall ??= wallNow());
}

export async function measure(data = load(), opts = {}) {
  return withMeasureCache(() => measureRows(data, opts));
}
async function measureRows(data, { cache = process.env.APEX_RATCHETS_NO_CACHE !== "1", env = process.env, cacheDir = MEASURE_CACHE_DIR } = {}) {
  const key = cache ? measureKey({ env, dir: cacheDir }) : null;
  const values = key ? readMeasureCache(key, cacheDir) : new Map();
  let added = 0;
  const cached = async (k, live) => {
    if (values.has(k)) return values.get(k);
    const v = await live();
    if (typeof v === "number" && Number.isFinite(v)) { values.set(k, v); added++; }
    return v;
  };
  const rows = [];
  for (const [file, metrics] of Object.entries(data.files)) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) { rows.push({ file, metric: "exists", value: 0, ceiling: 1, over: 1, slack: 0, missing: true }); continue; }
    let text = null;
    for (const [metric, raw] of Object.entries(metrics)) {
      const fn = Object.hasOwn(METRICS, metric) ? METRICS[metric] : null;
      if (!fn) throw new Error(`${file}: unknown metric "${metric}" (known: ${Object.keys(METRICS).join(", ")})`);
      const value = await cached(valueKey(file, metric), () => fn(file, text ??= fs.readFileSync(abs, "utf8")));
      const { ceiling, slackMax, slackRule } = entry(raw, `${file} ${metric}`);
      rows.push({ file, metric, value, ceiling, over: Math.max(0, value - ceiling), slack: ceiling - value, slackMax, slackRule });
    }
  }
  for (const [metric, raw] of Object.entries(data.tree || {})) {
    const fn = Object.hasOwn(TREE_METRICS, metric) ? TREE_METRICS[metric] : null;
    if (!fn) throw new Error(`tree: unknown metric "${metric}" (known: ${Object.keys(TREE_METRICS).join(", ")})`);
    const value = await cached(valueKey("(tree)", metric), fn);
    const { ceiling, slackMax, slackRule, absorb } = entry(raw, `tree ${metric}`);
    rows.push({ file: "(tree)", metric, value, ceiling, over: Math.max(0, value - ceiling), slack: ceiling - value, slackMax, slackRule, tree: true, ...(absorb ? { absorb } : {}) });
  }
  if (key && added) writeMeasureCache(key, values, cacheDir);
  return rows;
}

/** Is a LOOSE ceiling (value BELOW it by more than its slack) advisory here?
 *  (R3-CI-HEALTH-1 follow-up, 2026-10-10.) Two green PRs that each remove one
 *  raw colour both write rawColor 338 -> 337; git merges the identical hunks
 *  cleanly, the merged tip measures 336, and a slack-0 entry then turned the
 *  DEPLOY TIP red on an improvement (ship runs 38042136314 / 38044675617) —
 *  holding the release train for an hour, on a push no author can `--update`
 *  from. So below-ceiling is advisory on every GitHub event but
 *  `pull_request` (push, schedule, the Pages call — whose event is the
 *  caller's — and dispatch), and stays fatal on a PR, where the author can
 *  lower it, and locally, where nothing sets GITHUB_EVENT_NAME (the commit
 *  hook lowers it on the way through). OVER a ceiling is fatal everywhere. */
export function looseAdvisory(env = process.env) {
  const ev = env.GITHUB_EVENT_NAME || "";
  return ev !== "" && ev !== "pull_request";
}

/** The pin rows of `rows` judged diff-relative (pinVerdict): an overage or a loose
 *  ceiling the base already had is marked `inherited` and drops out of the verdict,
 *  so a PR is red only for growth it adds. Other rows pass through unchanged. */
export async function relativize(rows, { env = process.env, data = load() } = {}) {
  const out = [];
  for (const r of rows) {
    if (!r.tree || !Object.hasOwn(PIN_METRICS, r.metric)) { out.push(r); continue; }
    const v = await pinVerdict(r.metric, { env, data });
    const row = { ...r, mode: v.mode, base: v.base };
    if (v.unbooked > 0) Object.assign(row, { over: v.unbooked, unbooked: v.unbooked, growth: v.growth, booked: v.booked, grew: `+${v.growth} pins since the base ${v.base.ref.slice(0, 8)} but the change books ${v.booked} (BOOK-OWN, #6819): commit through the hook, which books up to the ${r.absorb} absorb, or convert the pins; files: ${pinDeltaText(v.deltaFiles)}` });
    else if (v.ok && r.over > 0) Object.assign(row, { over: 0, inherited: `over by ${r.over}, as the base ${v.base.ref.slice(0, 8)} already was (${v.base.over})` });
    else if (!v.ok && v.base) row.grew = `+${r.over - v.base.over} past the base ${v.base.ref.slice(0, 8)} (${v.base.value} at ceiling ${v.base.ceiling}); files: ${pinDeltaText(v.deltaFiles)}`;
    if (v.looseOk && r.slack > r.slackMax) Object.assign(row, { slack: r.slackMax, inherited: row.inherited || `loose (slack ${r.slack}), as the base already was` });
    out.push(row);
  }
  return out;
}

export function verdict(rows, { looseAdvisory: advisory = false } = {}) {
  const over = rows.filter((r) => r.over > 0);
  const loose = rows.filter((r) => !r.missing && r.slack > r.slackMax);
  return { ok: over.length === 0 && (advisory || loose.length === 0), over, loose, looseAdvisory: advisory, rows };
}

/** `--only <re>` / `--failing` triage (#8056 P5): the rows whose "file metric" matches `only` (all when null), and
 *  with `failing` only the OVER and LOOSE ones; each moved row carries the exact cure command. PURE. */
export const RAISE_CURE = 'node tools/check/ratchets.mjs --update --fragment --reason="<why>"';
/** A raise past the commit hook's absorb is over budget, and an over-budget raise is Bryce's call (AGENTS.md
 *  §Coordination): ask BEFORE the push, not after it (#10709 rank 8; docs/notes/orchestration-stall-2026-12-08.md
 *  row 8: a raise refused after the push cost a second floor and CI run). Every OVER line and the RAISED line say it. */
export const OVER_BUDGET_ASK = `over budget: add \`needs-decision\` + one comment before the push, then raise it deliberately: ${RAISE_CURE}`;
/** Retro #13401 K9: every OVER line names the one call that explains it (old -> new, the owning fragment, ONE cure). */
export const EXPLAIN_CURE = "node tools/check/ratchets.mjs --explain";
/** The default run's OVER (or UNBOOKED) line, `where` the tree breakdown suffix. PURE. */
export function overCliLine(r, where = "") {
  return `${r.unbooked ? "UNBOOKED" : "OVER  "} ${r.file} ${r.metric}: ${r.value}${r.unbooked ? ` vs ceiling ${r.ceiling}` : ` > ceiling ${r.ceiling}`} (+${r.over}${r.grew ? `, ${r.grew}` : ""}) — extract, or ${OVER_BUDGET_ASK}, and say why in the commit${where} — explain: ${EXPLAIN_CURE}`;
}
/** The pre-commit hook's RAISED line (`--auto-raise`): the absorbed raise, where it is booked, and the ask past it. PURE. */
export function raisedLine(x, maxRaise, booked) {
  return `RAISED ${x.file} ${x.metric}: ${x.ceiling} -> ${x.value} (+${x.value - x.ceiling}, within the ${maxRaise}-line auto-raise; it is in this commit's diff: ${booked}) — past the ${maxRaise}-line absorb it is ${OVER_BUDGET_ASK}`;
}
export function triage(v, { only = null, failing = false, branch = null } = {}) {
  const exact = exactCure(branch);
  const re = only == null ? null : new RegExp(only);
  const pick = (r) => !re || re.test(`${r.file} ${r.metric}`);
  const bad = new Set([...v.over, ...v.loose]);
  const rows = (failing ? [...bad] : v.rows).filter(pick);
  const lines = rows.map((r) => v.over.includes(r)
    ? `OVER   ${overLine(r)} — extract, or ${OVER_BUDGET_ASK}`
    : v.loose.includes(r) ? `LOOSE  ${looseLine(r)} — ${r.slackMax === 0 ? exact : "node tools/check/ratchets.mjs --update --lower-only"}`
      : `OK     ${r.file} ${r.metric}: ${r.value} / ceiling ${r.ceiling}`);
  const ok = !rows.some((r) => v.over.includes(r) || (!v.looseAdvisory && v.loose.includes(r)));
  return { ok, rows, lines: lines.length ? lines : [`ratchets: no ${failing ? "failing " : ""}row${only == null ? "" : ` matches /${only}/`}`] };
}

/** The ONE command that cures a red row (#10550): a loose ceiling lowers; unbooked pin growth inside the absorb is the
 *  hook's own booking; any other growth is a deliberate raise (or an extraction). PURE. */
export function cureCommand(r, { loose = false } = {}) {
  if (loose) return "node tools/check/ratchets.mjs --update --lower-only";
  if (r.unbooked > 0 && r.absorb > 0 && r.unbooked <= r.absorb) return "node tools/check/ratchets.mjs --auto-raise";
  return RAISE_CURE;
}

/** `--explain` (#10550): per red row, the metric, ceiling -> measured, the fragment that owns this branch's ceiling
 *  (and any other fragment that moved it), and the one command to run. `frags` is readFragments(). PURE. */
export function explain(v, { branch = null, frags = [] } = {}) {
  const name = fragmentName(branch);
  const owner = name ? `${FRAG_REL}/${name}` : "tests/data/ratchets.json";
  const red = [...v.over, ...(v.looseAdvisory ? [] : v.loose.filter((r) => !v.over.includes(r)))];
  if (!red.length) return ["ratchets --explain: nothing over budget"];
  return red.map((r) => {
    const loose = !v.over.includes(r);
    const moved = (f) => Object.hasOwn((r.tree ? f.data?.tree : f.data?.files?.[r.file]) || {}, r.metric);
    const also = frags.filter((f) => f.name !== name && moved(f)).map((f) => f.name);
    return `${loose ? "LOOSE" : "OVER "} ${r.file} ${r.metric}: ceiling ${r.ceiling} -> measured ${r.value} (${loose ? `-${r.ceiling - r.value}` : `+${r.over}${r.unbooked ? " unbooked" : ""}`})`
      + ` · owner ${owner}${also.length ? ` (also moved by ${also.join(", ")})` : ""} · run: ${cureCommand(r, { loose })}`;
  });
}

export function updateReceipt(rows, { lowerOnly = false } = {}) {
  const changes = rows.filter((r) => !r.missing && r.value !== r.ceiling);
  return { changes: changes.filter((r) => !lowerOnly || r.value < r.ceiling),
    skippedRaises: changes.filter((r) => lowerOnly && r.value > r.ceiling),
    missing: rows.filter((r) => r.missing) };
}

export async function update(data = load(), { dryRun = false, lowerOnly = false } = {}) {
  const rows = await measure(data);
  if (dryRun) return rows;
  for (const r of updateReceipt(rows, { lowerOnly }).changes) {
    const bag = r.tree ? data.tree : data.files[r.file];
    const raw = bag[r.metric];
    bag[r.metric] = typeof raw === "number" ? r.value : { ...raw, ceiling: r.value };
  }
  // Sorted keys + one entry per line (tools/check/merge-hygiene.mjs); the
  // snap is absolute, so it folds the fragments in.
  await writeAbsolute(data);
  return rows;
}

/** `--update` as the CLI runs it (#2449 P2). The deploy branch and a detached
 *  HEAD snap absolutes as before. A topic branch writes its own fragment
 *  instead: "ratchets re-snapped once" rewrote the same ratchets.json lines on
 *  every open PR (28 of 71 conflicted syncs on 2026-10-16 after ratchets.d
 *  landed), and a delta is a file only this branch touches. Lowering is the
 *  same delta with a negative sign; `--absolute` (deploy.mjs's merge cure, which reads ratchets.json) and
 *  `--fold` are the explicit absolute snaps. */
export async function updateCli({ dryRun = false, lowerOnly = false, absolute = false, branch } = {}) {
  const name = absolute ? null : fragmentName(branch === undefined ? currentBranch() : branch);
  if (!name || dryRun) return { rows: await update(load(), { dryRun, lowerOnly }), fragment: null };
  const attributed = await attributeTree(await measure(load()), { name });
  // BOOK-OWN (#6819): a plain --update books the branch's pins like the hook does; --lower-only never raises.
  const rows = lowerOnly ? attributed : bookPins(attributed, await withMeasureCache(async () => relativize(await measure(load()), { data: load() })));
  const scoped = scopeToBranch(updateReceipt(rows, { lowerOnly }).changes);
  await writeFragment(name, scoped);
  return { rows, fragment: `${FRAG_REL}/${name}`, scoped };
}

/** `--update --fragment` (#2337): snap to the measured values, but as this branch's
 *  fragment (a delta) instead of absolutes in ratchets.json, so a deliberate raise
 *  of a tree-wide metric (cssClasses, rawColor …) conflicts with no other PR. The
 *  caller owns the reason; the auto path still never raises a tree metric. */
export async function updateFragment(data = load(), { branch } = {}) {
  const name = fragmentName(branch === undefined ? currentBranch() : branch);
  if (!name) throw new Error("--fragment needs a topic branch (not the deploy branch or a detached HEAD)");
  const rows = bookPins(await attributeTree(await measure(data), { name }), await withMeasureCache(async () => relativize(await measure(data), { data })));
  await writeFragment(name, scopeToBranch(updateReceipt(rows).changes));
  return rows;
}

/** The commit hook's form (2026-09-16). One commit in five on the deploy branch
 *  hand-edited ratchets.json: `--update` writes the ceiling AT the value, so
 *  every commit that adds a line to game.js or apex.js failed `test:guards`,
 *  ran `--update` by hand, and re-ran the 16 s guards — then carried the most
 *  conflict-prone file in the repo into every merge. The rule that a raise is
 *  a deliberate edit with its reason in the commit is kept: the raise still
 *  lands in the commit's DIFF, printed here and staged by the hook, where blame
 *  and review see it. What goes is the manual round-trip, and only for small
 *  growth — anything past `maxRaise` still blocks, and a LOOSE ceiling is
 *  lowered on the way through (the direction the ratchet always allowed). */
/* `dryRun` CLASSIFIES WITHOUT WRITING, and it exists because the absence of it
 * was a live defect: tests/unit/ratchets.test.mjs called this to prove the
 * bound, which WROTE tests/data/ratchets.json on any tree that was over. The
 * suite then reported a red on the first run and a green on the second, having
 * silently raised a ceiling in between — a guard that edits the thing it
 * guards, with no commit and no human in the loop, and whose raise then rides
 * along in whatever commit happens next. Found 2026-09-16 when a four-node
 * shell addition made tooling-fast fail once and pass immediately after.
 * The commit hook still calls this WITHOUT dryRun: there the write is the
 * point, and it is staged into the diff a human reads. */
/* WHAT THE HOOK MAY ABSORB (2026-10-04): a per-file LINE count, nothing else.
 * autoRaise used to raise every row that was over by <= maxRaise — tree
 * metrics included — so a commit adding one zero-reference module raised
 * zeroRefModules 0 -> 1, or one expect-less spec raised implicitAsserts, and
 * staged it; CI's --base only warns below 40. Those counts are shrink-only
 * (several carry `slack: 0`, exact equality), and nothing else enforces them.
 * A tree metric, a non-line metric (gMembers, topLets, blanketOnlyRoutes) and
 * any entry with slack 0 now BLOCK with the reason; the fix is to shrink the
 * count, or `--update` with a reason in the commit. */
export const AUTO_RAISE_METRICS = new Set(["lines", "codeLines"]);
/** The N of `--max-raise=N` / `--auto-raise=N`: a finite N is kept, 0 included (`Number(x) || 40` turned 0 into 40,
 *  #11486 P3); anything else falls back to 40. PURE. */
export function raiseArg(flag) {
  const n = Number(String(flag).split("=")[1]);
  return Number.isFinite(n) && String(flag).split("=")[1] !== "" ? n : 40;
}

export function autoRaiseBlockReason(r, maxRaise = 40) {
  if (r.missing) return "the file is missing";
  // Giving back part of this branch's own tree lowering is not a raise (attributeTree).
  if (r.tree && r.ownFrag < 0 && r.over <= -r.ownFrag) return null;
  // The entry's absorb (eagerCodeBytes, B+D; assertPins/assertPinsAll, D-037): the branch's own growth from its merge base, not the tip's, up to it.
  // A pin row judged by relativize carries `unbooked`: the growth its fragment has not already booked (BOOK-OWN, #6819).
  const grown = Number.isFinite(r.unbooked) ? r.unbooked : r.ownGrowth;
  if (r.tree && r.absorb > 0 && Number.isFinite(grown) && grown <= r.absorb) return null;
  if (r.tree && r.absorb > 0 && Number.isFinite(grown)) return `the branch grows it by ${grown}, past its ${r.absorb} absorb — ${Object.hasOwn(PIN_METRICS, r.metric) ? "convert a source pin to a behaviour assertion" : "lazy-load it"}, or raise it as a fragment under Bryce's ratchet-raise`;
  if (r.tree) return "a tree-wide metric is shrink-only — never auto-raised";
  if (!AUTO_RAISE_METRICS.has(r.metric)) return `${r.metric} is not a line count — never auto-raised`;
  if (r.slackMax === 0) return "its entry carries slack 0 (exact) — never auto-raised";
  if (r.over > maxRaise) return `past the ${maxRaise}-line auto-raise`;
  return null;
}

/** Set `ownGrowth` (value minus the value at the merge base) on each over tree row whose entry has an absorb and
 *  whose metric tree-counts AT_REF can measure at a ref, or that is a pin counter (pinDelta). A row it cannot measure keeps no ownGrowth and blocks as
 *  before. Mutates and returns `rows`. */
export async function ownGrowth(rows, { base = mergeBase(), at, pinGrowth = pinDelta } = {}) {
  for (const r of rows) {
    if (!(r.tree && r.absorb > 0) || !base) continue;
    // A pin counter (assertPins/assertPinsAll, D-037) reads only the files the branch changed since the base, so a
    // tip that moved on after the merge base adds nothing to the branch's own growth.
    if (Object.hasOwn(PIN_METRICS, r.metric)) {
      try { r.ownGrowth = await pinGrowth(r.metric, base); } catch { /* base unreadable: no absorb */ }
      continue;
    }
    at ||= (await import("./tree-counts.mjs")).AT_REF;
    if (!Object.hasOwn(at, r.metric)) continue;
    try { r.ownGrowth = r.value - await at[r.metric](base); } catch { /* base unreadable: no absorb */ }
  }
  return rows;
}

export async function autoRaise({ maxRaise = 40, dryRun = false, data = load(), branch } = {}) {
  // On a topic branch the fragment (FRAG_DIR) takes the change; the deploy
  // branch or a detached HEAD snaps the absolutes as before.
  const name = fragmentName(branch === undefined ? currentBranch() : branch);
  const v = verdict(await attributeTree(await withMeasureCache(async () => relativize(await measure(data), { data })), { name }));
  await ownGrowth(v.over);
  const big = v.over.map((r) => ({ ...r, reason: autoRaiseBlockReason(r, maxRaise) })).filter((r) => r.reason);
  if (big.length) return { ok: false, raised: [], lowered: [], blocked: big };
  if (!v.over.length && !v.loose.length) return { ok: true, raised: [], lowered: [], blocked: [] };
  if (dryRun) {
    return { ok: true, dryRun: true, blocked: [],
             raised: v.over.map((r) => ({ file: r.file, metric: r.metric })),
             lowered: v.loose.map((r) => ({ file: r.file, metric: r.metric })) };
  }
  let rows, taken = null;
  if (name) {
    rows = bookPins(await attributeTree(await measure(data), { name }), v.over);
    taken = scopeToBranch(updateReceipt(rows).changes);
    await writeFragment(name, taken);
  } else rows = await update(data);
  const key = (r) => `${r.file} ${r.metric}`;
  const raised = rows.filter((r) => v.over.some((o) => key(o) === key(r)));
  // A topic fragment lowers only what scopeToBranch took (the branch's own drop); a LOOSE row it left is `kept`, so
  // the hook never claims a lowering it did not write (friction 2026-12-08 r2 row 1).
  const wrote = (r) => !taken || taken.some((t) => key(t) === key(r));
  const lowered = rows.filter((r) => v.loose.some((o) => key(o) === key(r)) && wrote(r));
  const kept = rows.filter((r) => v.loose.some((o) => key(o) === key(r)) && !wrote(r));
  return { ok: true, raised, lowered, kept, blocked: [] };
}

/** The ceiling of a raw entry (a bare number or {ceiling, slack}). */
const ceilingOf = (raw) => (typeof raw === "number" ? raw : raw.ceiling);
/** An entry's slack when it SETS one (a tightened rule), else null (the default,
 *  which scales with the ceiling and is not a choice anybody made). */
const explicitSlack = (raw) => (typeof raw === "object" && raw && typeof raw.slack === "number" ? raw.slack : null);

/** Every ceiling that differs between two ratchets.json documents, as rows
 *  {file, metric, base, now, delta, kind: "raise"|"lower"|"new"|"gone"}.
 *  PURE — the CI step and its test both go through here. */
export function diffRatchets(base, current) {
  const rows = [];
  const walk = (bagBase, bagNow, file) => {
    for (const [metric, raw] of Object.entries(bagNow || {})) {
      const now = ceilingOf(raw);
      if (!bagBase || !(metric in bagBase)) { rows.push({ file, metric, base: null, now, delta: null, kind: "new" }); continue; }
      const b = ceilingOf(bagBase[metric]);
      if (now !== b) rows.push({ file, metric, base: b, now, delta: now - b, kind: now > b ? "raise" : "lower" });
      // A loosened slack is a raise in disguise: `{ceiling: 3, slack: 0}` is exact equality
      // ("shrink-only"), and rewriting it as `3` hands back the default 60 lines of room (15-F10).
      const sb = explicitSlack(bagBase[metric]), sn = explicitSlack(raw);
      // (a base slack that was the default cannot be loosened; a ceiling that moves rescales it)
      if (sb !== null && (sn === null || sn > sb)) rows.push({ file, metric, base: sb, now: sn, delta: sn === null ? null : sn - sb, kind: "loosen" });
      // A wider absorb hands out room the same way (B+D): its first grant is a "new" entry, and widening it later is a loosen.
      const ab = absorbOf(bagBase[metric], `${file} ${metric}`), an = absorbOf(raw, `${file} ${metric}`);
      if (an > ab) rows.push({ file, metric, base: ab, now: an, delta: an - ab, kind: "loosen", what: "absorb" });
    }
    for (const metric of Object.keys(bagBase || {})) if (!bagNow || !(metric in bagNow))
      rows.push({ file, metric, base: ceilingOf(bagBase[metric]), now: null, delta: null, kind: "gone" });
  };
  const files = new Set([...Object.keys(base.files || {}), ...Object.keys(current.files || {})]);
  for (const f of [...files].sort()) walk(base.files?.[f], current.files?.[f], f);
  walk(base.tree, current.tree, "(tree)");
  return rows;
}

/** `git show <ref>:tests/data/ratchets.json`, parsed. Throws with the git
 *  message when the ref (or the file at that ref) is unreachable — a shallow
 *  clone is the usual cause, and the caller's exit code says so. */
export function loadAt(ref) {
  // The fragments at <ref> too: --base compares EFFECTIVE ceilings, so a
  // raise is named once, whichever file carries it.
  const { base, frags } = layersAt(ref);
  return applyFragments(base, frags);
}

/** ratchets.json and the fragments at a git ref, unapplied: { base, frags: [{name, data}] } (bookedPins reads them). */
export function layersAt(ref) {
  const show = (rel) => cp.execFileSync("git", ["show", `${ref}:${rel}`],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const base = JSON.parse(show(path.relative(ROOT, DATA).split(path.sep).join("/")));
  const names = cp.execFileSync("git", ["ls-tree", "--name-only", `${ref}`, `${FRAG_REL}/`],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\n").filter((f) => f.endsWith(".json")).sort();
  return { base, frags: names.map((f) => ({ name: path.basename(f), data: JSON.parse(show(f)) })) };
}

/** True when `docs/notes/CEILING-HISTORY.md` gains, since <ref>, an added line that
 *  names BOTH this `file` and this `metric` — the written reason that lets a raise past
 *  the 40-line absorb clear on a PR (owner decision 2026-10-10: "raises with a stated
 *  reason are fine"). historyEntry writes that line (`<file> <metric>` base → now).
 *  Without a machine check a remesaure that cures a red deploy tip (#1437) could never
 *  go green; with the old "the file changed at all" check, any unrelated edit to the
 *  history file waved every raise through (#10386 m2). Tree raises still need the
 *  gate's ratchet-raise label; this only clears the PR run's ratchets row. */
export function ceilingHistoryReasoned(ref, file, metric, { cwd = ROOT } = {}) {
  if (!file || !metric) return false;
  try {
    const out = cp.execFileSync("git", ["diff", "-U0", `${ref}`, "--", HISTORY_REL],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const fileRe = new RegExp(`(^|[\\s\`(])${esc(file)}(?=[\\s\`:,)]|$)`);
    const metricRe = new RegExp(`(^|[^\\w])${esc(metric)}(?![\\w])`);
    return out.split("\n").some((l) => l.startsWith("+") && !l.startsWith("+++")
      && fileRe.test(l.slice(1)) && metricRe.test(l.slice(1).replace(fileRe, " ")));
  } catch { return false; }
}

/** True when CEILING-HISTORY.md gains (since `ref`) a line that names the tree metric, e.g. `(tree) assertPins`:
 *  the recorded reason a tree entry's `absorb` may widen (D-037, Bryce's "Pin slack"). Narrower than
 *  ceilingHistoryReasoned: the added line must name THIS metric. */
export function historyNamesTree(ref, metric) {
  try {
    const out = cp.execFileSync("git", ["diff", "-U0", `${ref}`, "--", "docs/notes/CEILING-HISTORY.md"],
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const re = new RegExp(`\\(tree\\)\\s+${metric.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    return out.split("\n").some((l) => l.startsWith("+") && !l.startsWith("+++") && re.test(l));
  } catch { return false; }
}

/**
 * How much a sync file metric grew between `ref` and the working tree.
 * Returns null when the metric is async/tree-scoped or the file is missing at
 * either side — callers treat null as "not a catch-up" (keep the hard fail).
 * `lines` / `codeLines` / `topLets` are the sync metrics the absorb gate cares about.
 */
export function sourceGrowth(ref, file, metric) {
  if (!file || file === "(tree)") return null;
  const fn = METRICS[metric];
  if (typeof fn !== "function" || fn.constructor?.name === "AsyncFunction") return null;
  let baseText;
  try {
    baseText = cp.execFileSync("git", ["show", `${ref}:${file}`], {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024,
    });
  } catch { return null; }
  const abs = path.join(ROOT, file);
  if (!fs.existsSync(abs)) return null;
  const nowText = fs.readFileSync(abs, "utf8");
  const a = fn(file, baseText), b = fn(file, nowText);
  if (typeof a !== "number" || typeof b !== "number") return null;
  return b - a;
}

export const HISTORY_REL = "docs/notes/CEILING-HISTORY.md";

/** The docs/notes/CEILING-HISTORY.md entry a raise past the absorb needs (#5845): `--base` refuses the raise
 *  without one, so `--update --fragment` prints it and the `--base` refusal names its shape. PURE.
 *  rows: [{file, metric, base, now}]; the placeholders stay in angle brackets for the author to fill. */
export function historyEntry({ date = pacificDate(), pr = "<n>", branch = "<branch>", reason = "<why>", rows = [], fragment = null } = {}) {
  const lines = [`## ${date} — PR #${pr} (${branch}): ${reason}`, ""];
  for (const r of rows) {
    const d = r.now - r.base;
    lines.push(`\`${r.file} ${r.metric}\` ${r.base} → **${r.now}** (${d >= 0 ? "+" : ""}${d}). Deliberate raise past the absorb: <what grew and why>.`);
  }
  if (fragment) lines.push(`Fragment: \`${fragment.replace(/^tests\/data\//, "")}\`.`);
  return lines.join("\n");
}

/** Today in the project's time zone (AGENTS.md: times are Pacific), YYYY-MM-DD. */
export function pacificDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The cure an exact (slack 0) ceiling's failure names (#5845): the tip moves it with zero slack, so a worker
 *  that measured against its merge base negotiates bytes that are not its own. */
export const EXACT_CURE = "exact ceiling (slack 0): measure against the TIP (sync-pr when behind), not the merge base; "
  + "a count that fell: node tools/check/ratchets.mjs --update --lower-only --absolute";

/** The exact-ceiling cure for `branch` (friction 2026-12-08 r2 row 1). EXACT_CURE's `--absolute` writes ratchets.json,
 *  which only the deploy branch (or a detached HEAD) may; on a topic branch the cure is the branch's own fragment,
 *  which the commit hook writes on the way through, and a drop the tip made is a sync. */
export function exactCure(branch) {
  const name = fragmentName(branch);
  if (!name) return EXACT_CURE;
  return "exact ceiling (slack 0): this branch's own drop is its fragment's, never ratchets.json: "
    + `node tools/check/ratchets.mjs --update --lower-only (writes ${FRAG_REL}/${name}; the commit hook does it at commit); `
    + `a drop it did not make (the tip moved): node tools/ci/sync-pr.mjs ${branch}`;
}

/** `--base <ref>`: every ceiling that moved since <ref>. A loosened slack, or a
 *  deleted entry whose file still exists, blocks like a raise past the absorb
 *  (15-F10). Raises are warnings (GitHub `::warning::` annotations on CI, plain
 *  lines elsewhere). A raise past `maxRaise` fails only when the SOURCE file's
 *  metric also grew past `maxRaise` since <ref> — a ceiling catch-up (file
 *  delta ≤ absorb; other PRs already landed the lines) is a warning. A raise
 *  that is still past absorb soft-passes when CEILING-HISTORY.md also moved
 *  (deliberate remesaure with a written reason). `sourceGrowthFn` /
 *  `historyReasoned` are injectable for tests. Returns the exit code. */
export function compareToBase(ref, {
  maxRaise = 40, current = load(), print = console.log, advisory = false,
  sourceGrowthFn = sourceGrowth, historyReasoned = undefined, historyNamesFn = historyNamesTree, base: given = undefined,
} = {}) {
  // `base` (tests only): the ceilings to compare against instead of loadAt(ref). The merge gate's retest worktree has
  // the TIP as HEAD and the merge result only in the working tree, so a test that reads HEAD sees the tip's ceilings.
  let base = given;
  try { base ??= loadAt(ref); }
  catch (e) { print(`ratchets --base: cannot read tests/data/ratchets.json at ${ref} (${String(e.stderr || e.message).trim().split("\n")[0]}) — is the checkout deep enough (fetch-depth: 0)?`); return 2; }
  const rows = diffRatchets(base, current);
  const gh = process.env.GITHUB_ACTIONS === "true";
  // Per row (#10386 m2): the history line must name the raised file and metric. Tests inject a boolean or a (row) => bool.
  const reasonedFor = (r) => historyReasoned === undefined ? ceilingHistoryReasoned(ref, r.file, r.metric)
    : typeof historyReasoned === "function" ? !!historyReasoned(r) : !!historyReasoned;
  let pastRaises = 0, reasonedRaises = 0; // past-absorb raises, and those with their own history line (summary wording)
  let blocked = 0; // named past-absorb / loosen / gone-guard rows (summary)
  let fatal = 0;   // rows that still fail the PR run
  for (const r of rows) {
    const where = `${r.file} ${r.metric}`;
    // A tree raise inside its entry's absorb (B+D: eagerCodeBytes) is the commit hook's own fragment, no reason needed.
    const absorb = r.file === "(tree)" ? absorbOf(base.tree?.[r.metric], where) : 0;
    if (r.kind === "raise" && absorb > 0 && r.delta <= absorb) {
      print(`RAISE  ${where}: ${r.base} -> ${r.now} (+${r.delta}) — inside its ${absorb} absorb (the branch's own growth; no label)`);
      continue;
    }
    if (r.kind === "raise") {
      let over = r.delta > maxRaise;
      let growth = null;
      if (over) {
        growth = sourceGrowthFn(ref, r.file, r.metric);
        // Catch-up: ceiling tracks size that is already on the tree at both
        // sides (or grew within the absorb). Only real source growth past
        // absorb keeps the hard fail — that is what the hook was for.
        if (growth !== null && growth <= maxRaise) over = false;
      }
      // A raise past absorb with a CEILING-HISTORY reason is the remesaure
      // path: still named (and annotated), but not a red — the history file
      // carries the why. Without it (and not advisory) it stays fatal.
      const reasoned = over && reasonedFor(r);
      if (over) {
        blocked++;
        pastRaises++;
        if (reasoned) reasonedRaises++;
        if (!advisory && !reasoned) fatal++;
      }
      const msg = `RAISE  ${where}: ${r.base} -> ${r.now} (+${r.delta})` + (over
        ? ` — past the ${maxRaise}-line commit-hook absorb: this needs a reason in the PR` + (advisory ? " (advisory on a push: the PR run is the gate)" : reasoned ? ` (reason recorded in ${HISTORY_REL})`
          : ` — add an entry to ${HISTORY_REL} in the same push, shaped: ${historyEntry({ rows: [r] }).split("\n").filter(Boolean).join(" ⏎ ")}`)
        : (r.delta > maxRaise && growth !== null
          ? ` — catch-up (source ${r.metric} grew ${growth} ≤ ${maxRaise}; ceiling tracks already-landed size)`
          : ""));
      print(gh ? `::${over && !advisory && !reasoned ? "error" : "warning"} file=tests/data/ratchets.json,title=ratchet raised::${msg}` : msg);
    } else if (r.kind === "lower") print(`LOWER  ${where}: ${r.base} -> ${r.now} (${r.delta})`);
    else if (r.kind === "new") print(`NEW    ${where}: ${r.now}`);
    else if (r.kind === "loosen") {
      // ONE recorded escape (D-037): a TREE entry's absorb widened, with a CEILING-HISTORY line naming that metric in
      // the same diff. The ceiling itself is unmoved and merge-gate's raise row still needs ratchet-raise. Every other
      // loosen (slack, a per-file absorb, an absorb with no history line) stays fatal.
      const recorded = r.what === "absorb" && r.file === "(tree)" && historyNamesFn(ref, r.metric);
      blocked++;
      if (!advisory && !recorded) fatal++;
      const msg = (r.what === "absorb"
        ? `LOOSEN ${where}: absorb ${r.base} -> ${r.now} — a wider absorb hands out room; this needs a reason in the PR`
          + (recorded ? ` (reason recorded in ${HISTORY_REL}; the gate's raise row still needs ratchet-raise)` : r.file === "(tree)" ? ` — add a ${HISTORY_REL} line naming (tree) ${r.metric} in the same push` : "")
        : `LOOSEN ${where}: slack ${r.base} -> ${r.now ?? "default"} — a ratchet that tightened its own slack was widened; this needs a reason in the PR`) + (advisory ? " (advisory on a push: the PR run is the gate)" : "");
      print(gh ? `::${advisory || recorded ? "warning" : "error"} file=tests/data/ratchets.json,title=ratchet loosened::${msg}` : msg);
    } else {
      // A deleted entry for a file/metric that still exists removes a guard; one whose
      // file is gone (or a whole tree metric dropped with its tool) is a normal cleanup.
      const successor = r.file === "(tree)" ? retiredFor(r.metric, current.tree) : null;
      const guardRemoved = !successor && (r.file === "(tree)" || fs.existsSync(path.join(ROOT, r.file)));
      if (successor && !guardRemoved) print(`GONE   ${where}: was ${r.base} — retired for tree ${successor} (RETIRED_TREE)`);
      else if (guardRemoved) {
        blocked++;
        if (!advisory) fatal++;
        const msg = `GONE   ${where}: was ${r.base} — the entry was deleted but ${r.file === "(tree)" ? "it is a tree metric" : "the file still exists"}; this needs a reason in the PR` + (advisory ? " (advisory on a push: the PR run is the gate)" : "");
        print(gh ? `::${advisory ? "warning" : "error"} file=tests/data/ratchets.json,title=ratchet removed::${msg}` : msg);
      } else print(`GONE   ${where}: was ${r.base}`);
    }
  }
  const raises = rows.filter((r) => r.kind === "raise").length;
  print(`ratchets --base ${ref}: ${rows.length} ceiling(s) moved (${raises} raised, ${rows.filter((r) => r.kind === "lower").length} lowered, ${rows.filter((r) => r.kind === "new").length} new, ${rows.filter((r) => r.kind === "gone").length} gone)` + (blocked ? ` — ${blocked} past the ${maxRaise}-line absorb${advisory ? " (advisory)" : pastRaises && reasonedRaises === pastRaises ? " (history-reasoned)" : ""}` : ""));
  // ADVISORY ON A PUSH. A raise that is still a hard fail (real source growth
  // past absorb, no CEILING-HISTORY reason) has no PR body on a push run, so
  // failing there is a red that cannot be cleared by pushing again. Ten of the
  // fourteen ci.yml failures on 2026-09-22 were this one message repeated on
  // the same branch's pushes (eight of them on one branch), each a wasted run
  // and a re-push into the same wall. The push run now annotates; the
  // pull_request run still fails when the source grew past absorb and
  // CEILING-HISTORY.md did not move.
  return fatal ? 1 : 0;
}

/** `--seed=<metric>`: add a tree metric that ratchets.json does not carry yet,
 *  at its measured value (a new metric is not a raise). Writes only that key into
 *  ratchets.json itself; fragments are left alone. Refuses an existing key. */
export async function seedTreeMetric(metric, { slack, dryRun = false } = {}) {
  if (!Object.hasOwn(TREE_METRICS, metric)) throw new Error(`--seed: unknown tree metric "${metric}" (known: ${Object.keys(TREE_METRICS).join(", ")})`);
  const base = loadBase();
  if (Object.hasOwn(base.tree || {}, metric) || Object.hasOwn(load().tree || {}, metric))
    throw new Error(`--seed: tree.${metric} already has a ceiling — that is a raise or a lower, not a seed (--update)`);
  const value = await TREE_METRICS[metric]();
  (base.tree ||= {})[metric] = slack === undefined ? value : { ceiling: value, slack };
  if (!dryRun) {
    const { normalizeRatchets, stableStringify } = await import("./merge-hygiene.mjs");
    fs.writeFileSync(DATA, stableStringify(normalizeRatchets(base)));
  }
  return value;
}

async function main() {
  const argv = process.argv.slice(2);
  // --help answers from the header without measuring the tree (audit4 cli-help: it took 10 s).
  if (argv.includes("--help") || argv.includes("-h")) {
    const head = fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(4, 22);
    console.log(["usage:", ...head.map((l) => l.replace(/^\/\/ ?/, ""))].join("\n"));
    return;
  }
  const seed = argv.find((a) => a.startsWith("--seed="));
  if (seed) {
    const sl = argv.find((a) => a.startsWith("--slack="));
    try {
      const v = await seedTreeMetric(seed.slice("--seed=".length), { slack: sl ? Number(sl.split("=")[1]) : undefined });
      console.log(`ratchets --seed: tree.${seed.slice("--seed=".length)} = ${v} written to tests/data/ratchets.json (a new ceiling at today's value)`);
    } catch (e) { console.error(`ratchets: ${e.message}`); process.exitCode = 2; }
    return;
  }
  const sites = argv.find((a) => a.startsWith("--pin-sites="));
  if (sites) {
    const name = sites.slice("--pin-sites=".length);
    if (!Object.hasOwn(PIN_METRICS, name)) { console.error(`ratchets: --pin-sites: unknown pin metric "${name}" (known: ${Object.keys(PIN_METRICS).join(", ")})`); process.exitCode = 2; return; }
    const per = (await pinSites(name)).sort((a, b) => b[1] - a[1]);
    for (const [rel, n] of per) console.log(`${String(n).padStart(6)}  ${rel}`);
    console.log(`${name}: ${per.reduce((a, [, n]) => a + n, 0)} sites in ${per.length} files`);
    return;
  }
  const baseAt = argv.indexOf("--base");
  if (baseAt >= 0) {
    const ref = argv[baseAt + 1];
    if (!ref || ref.startsWith("-")) { console.error("ratchets: --base needs a ref"); process.exitCode = 2; return; }
    const mr = argv.find((a) => a.startsWith("--max-raise="));
    process.exitCode = compareToBase(ref, { maxRaise: mr ? raiseArg(mr) : 40, advisory: argv.includes("--advisory") });
    return;
  }
  if (argv.includes("--update") || argv.includes("--preview") || argv.includes("--lower-only")) {
    const dryRun = argv.includes("--preview"), lowerOnly = argv.includes("--lower-only");
    const asFragment = argv.includes("--fragment");
    const reason = (argv.find((x) => x.startsWith("--reason=")) || "").slice("--reason=".length).trim();
    if (asFragment && (dryRun || lowerOnly)) { console.error("--fragment goes with --update only"); process.exitCode = 2; return; }
    if (asFragment && !reason) { console.error('--fragment raises a ceiling deliberately: pass --reason="<why>" and repeat it in the commit message'); process.exitCode = 2; return; }
    const { rows, fragment, scoped } = asFragment ? { rows: await updateFragment(load()), fragment: null } : await updateCli({ dryRun, lowerOnly, absolute: argv.includes("--absolute") });
    if (asFragment) {
      console.log(`ratchets --update --fragment: wrote this branch's delta to tests/data/ratchets.d/ (ratchets.json untouched); reason: ${reason}`);
      const raised = rows.filter((r) => r.value > r.ceiling).map((r) => ({ file: r.file, metric: r.metric, base: r.ceiling, now: r.value }));
      const name = fragmentName(currentBranch());
      if (raised.length) console.log(`ratchets --update --fragment: \`--base\` refuses a raise past the absorb without a ${HISTORY_REL} entry; append this one (fill the <…>) and commit it with the fragment, in the same push:\n\n`
        + historyEntry({ branch: currentBranch() || "<branch>", reason, rows: raised, fragment: name ? `${FRAG_REL}/${name}` : null }) + "\n");
    }
    const receipt = updateReceipt(rows, { lowerOnly });
    if (argv.includes("--json")) console.log(JSON.stringify({ ok: receipt.missing.length === 0, dryRun, lowerOnly, ...receipt }, null, 2));
    else {
      // A topic fragment takes only scopeToBranch's rows; name the rest instead of claiming them.
      const taken = new Set((scoped || receipt.changes).map((r) => `${r.file} ${r.metric}`));
      for (const r of receipt.changes) console.log(taken.has(`${r.file} ${r.metric}`)
        ? `${dryRun ? "WOULD " : ""}${r.file} ${r.metric}: ${r.ceiling} -> ${r.value}`
        : `KEPT   ${r.file} ${r.metric}: ${r.ceiling} (${r.value} now, not this branch's own change — the deploy branch's --update lowers it)`);
      for (const r of receipt.skippedRaises) console.log(`SKIP RAISE ${r.file} ${r.metric}: ${r.ceiling} -> ${r.value}`);
      for (const r of receipt.missing) console.error(`MISSING ${r.file}`);
      if (fragment && scoped?.length) console.log(`ratchets --update: topic branch, so the change is a delta in ${fragment}, not an edit of ratchets.json (add it to your commit; \`--fold\` snaps absolutes)`);
    }
    process.exitCode = receipt.missing.length ? 1 : 0;
    return;
  }
  if (argv.includes("--fold")) {
    const minArg = argv.find((a) => a.startsWith("--min-fragments="));
    const n = minArg ? await foldIfDue(Number(minArg.split("=")[1]) || 1) : await fold();
    if (minArg && !n) { console.log(`ratchets --fold: fewer than ${minArg.split("=")[1]} fragment(s), nothing folded`); return; }
    console.log(`ratchets --fold: ${n} fragment(s) summed into tests/data/ratchets.json and deleted; every effective ceiling unchanged`);
    return;
  }
  const auto = argv.find((a) => a.startsWith("--auto-raise"));
  if (auto) {
    // No `=N`: the hook's absorb, a flat 20 (the Ratchet-Reason trailer was dropped 2026-11-03).
    // An explicit `--auto-raise=N` keeps N, including the historical 40.
    const maxRaise = auto.includes("=") ? raiseArg(auto) : 20;
    const r = await autoRaise({ maxRaise });
    for (const x of r.raised) console.log(raisedLine(x, maxRaise, fragmentName(currentBranch()) ? `tests/data/ratchets.d/${fragmentName(currentBranch())}` : "tests/data/ratchets.json"));
    const branch = currentBranch();
    // A tree lowering stops at the branch's own drop (ownMin, mergeFragment); the rest is the tip's.
    const to = (x) => (x.tree && x.ownMin < 0 ? Math.max(x.value, x.ceiling + x.ownMin) : x.value);
    for (const x of r.lowered) console.log(`LOWERED ${x.file} ${x.metric}: ${x.ceiling} -> ${to(x)}${fragmentName(branch) ? ` (this branch's own drop, in ${FRAG_REL}/${fragmentName(branch)})` : ""}`);
    for (const x of r.kept || []) console.log(`KEPT   ${x.file} ${x.metric}: ${x.ceiling} (${x.value} now, not this branch's own drop)${x.slackMax === 0 ? ` — ${exactCure(branch)}` : ""}`);
    for (const x of r.blocked) console.log(`OVER   ${x.file} ${x.metric}: ${x.value} > ceiling ${x.ceiling} (+${x.over}) — ${x.reason}: ${x.tree || x.slackMax === 0 ? "shrink it back" : "extract"}, or ${OVER_BUDGET_ASK}, and say why in the commit${x.slackMax === 0 ? ` — ${exactCure(branch)}` : ""} — explain: ${EXPLAIN_CURE}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  let v;
  try { v = verdict(await withMeasureCache(async () => relativize(await measure())), { looseAdvisory: looseAdvisory() }); }
  catch (e) { console.error(`ratchets: ${e.message}`); process.exitCode = 2; return; }
  if (argv.includes("--explain")) {
    console.log(explain(v, { branch: currentBranch(), frags: readFragments() }).join("\n"));
    process.exitCode = v.ok ? 0 : 1;
    return;
  }
  const onlyAt = argv.indexOf("--only");
  if (onlyAt >= 0 || argv.includes("--failing")) {
    const only = onlyAt >= 0 ? argv[onlyAt + 1] : null;
    if (onlyAt >= 0 && (!only || only.startsWith("--"))) { console.error("ratchets: --only needs a regex over \"file metric\""); process.exitCode = 2; return; }
    let t;
    try { t = triage(v, { only, failing: argv.includes("--failing"), branch: currentBranch() }); } catch (e) { console.error(`ratchets: --only: ${e.message}`); process.exitCode = 2; return; }
    console.log(argv.includes("--json") ? JSON.stringify({ ok: t.ok, rows: t.rows }, null, 2) : t.lines.join("\n"));
    process.exitCode = t.ok ? 0 : 1;
    return;
  }
  if (argv.includes("--json")) { console.log(JSON.stringify(v, null, 2)); process.exitCode = v.ok ? 0 : 1; return; }
  // A tree metric's number says something drifted; --offenders says WHERE, which
  // is the half a bare count cannot carry.
  const where = (r) => (!r.tree ? "" : Object.hasOwn(PIN_METRICS, r.metric)
    ? ` — breakdown: node --test ${{ assertPins: "tests/unit/assert-match-ratchet.test.mjs", assertPinsAll: "tests/unit/assert-match-ratchet.test.mjs (per file: node tools/check/ratchets.mjs --pin-sites=assertPinsAll)", rawGameReads: "tests/unit/source-pin-hygiene.test.mjs", vmSrcLoads: "tests/unit/vm-filename-lint.test.mjs" }[r.metric]}`
    : " — breakdown: node tools/check/tree-counts.mjs --offenders");
  for (const r of v.over) console.log(overCliLine(r, where(r)));
  for (const r of v.rows.filter((x) => x.inherited)) {
    const msg = `INHERITED ${r.file} ${r.metric}: ${r.value} vs ceiling ${r.ceiling} — ${r.inherited}; not this change's (APEX_RATCHET_ABSOLUTE=1 judges the tree alone)`;
    console.log(process.env.GITHUB_ACTIONS === "true" ? `::warning file=tests/data/ratchets.json,title=ratchet inherited::${msg}` : msg);
  }
  for (const r of v.loose) {
    const msg = `LOOSE  ${looseLine(r)} — ` + (r.slackMax === 0 ? exactCure(currentBranch()) : "lower it: node tools/check/ratchets.mjs --update --lower-only")
      + (v.looseAdvisory ? ` (advisory on ${process.env.GITHUB_EVENT_NAME}: an improvement; the PR run is the gate)` : "");
    console.log(v.looseAdvisory && process.env.GITHUB_ACTIONS === "true"
      ? `::warning file=tests/data/ratchets.json,title=ratchet loose::${msg}` : msg);
  }
  if (v.ok) {
    const d = load();
    console.log(`ratchets: ${v.rows.length} metrics on ${Object.keys(d.files).length} files + ${Object.keys(d.tree || {}).length} tree-wide, all at or under their ceilings`);
  }
  process.exitCode = v.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
