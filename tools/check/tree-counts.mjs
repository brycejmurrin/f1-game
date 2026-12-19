#!/usr/bin/env node
// @doc Counts behind the `tree` ratchets: CSS classes/spacing/colour, shell nodes, bare catches, waits, sleeps. `--offenders`.
/**
 * tree-counts.mjs — the measurements behind `tree` entries in
 * tests/data/ratchets.json.
 *
 * These numbers used to live as `const CEILING = N` beside the assertion in
 * three unit files, each with its own slack rule and its own copy of the walk.
 * The measurement is the reusable part, so it moved here; the number moved to
 * ratchets.json; the ceiling history moved to docs/notes/CEILING-HISTORY.md.
 * Behaviour is unchanged — each function is the original scan, moved verbatim.
 *
 * sourceSliceTests: test files under tests/ (not tests/data/ or fixtures) holding `new Function(` AND a js/ read —
 *   they slice module source and rebuild it. vm.runIn*Context loads are NOT counted: tree.vmSrcLoads owns those.
 * typeofGuards: sites in js/ (not circuits/) of `typeof G ==|!= "undefined"|"function"|"object"` where G is a global a
 *   manifest module declares; platform checks (OffscreenCanvas, window, ...) are legitimate and do not count.
 * gWrites (U0.2 of #6920): G.<member> writes through the façade, by file; gWritesAt books a branch's own drop (#9281).
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/tree-counts.mjs") ? process.argv.slice(2) : [], "Usage: node tools/check/tree-counts.mjs [options]\nCounts behind the `tree` ratchets: CSS classes/spacing/colour, shell nodes, bare catches, waits, sleeps. `--offenders`.\n--help prints this and exits 0.");
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { CSS_SOURCES } from "../lib/css-source.mjs";
import { wallAt } from "./boot-wall.mjs";
import { stripJs } from "../lib/js-strip.mjs";
import { isMain } from "../lib/is-main.mjs";
import { walkSource } from "../lib/walk-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** SKILL.md: grep -ohE '\.[a-zA-Z_-][a-zA-Z0-9_-]*' css/*.css | sort -u | wc -l */
export function classTokens() {
  const dir = path.join(ROOT, "css");
  const seen = new Set();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".css")).sort())
    for (const m of fs.readFileSync(path.join(dir, f), "utf8")
      .matchAll(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g)) seen.add(m[0]);
  return seen;
}

/** SKILL.md rule 13: grep -oE '<[a-zA-Z][a-zA-Z0-9-]*' index.html | wc -l —
 *  minus the <script>/<link> tags, which are a projection of tools/manifest.cjs
 *  (written by gen-shell) and not DOM the page renders; counting them made
 *  every new js file a ratchet edit. */
export const shellNodesIn = (html) =>
  [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)/g)].filter((m) => m[1] !== "script" && m[1] !== "link").length;
export function shellNodes() {
  return shellNodesIn(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"));
}
/** shellNodes at a git ref (index.html's blob there), so a branch's own shell cut is booked by --lower-only. */
export function shellNodesAt(ref) {
  return shellNodesIn(cp.execFileSync("git", ["show", `${ref}:index.html`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }));
}

const walkJs = (dir) => walkSource(dir, { match: (name) => name.endsWith(".js") });

/** Brace-match each catch body, so a nested block does not end it early.
 *  A body with a comment in it is allowed — it says why it swallows. */
export function bareCatchSites(src) {
  const hits = [];
  for (const m of src.matchAll(/catch\s*(?:\([^)]*\))?\s*\{/g)) {
    const start = m.index + m[0].length;
    let depth = 1, j = start;
    while (j < src.length && depth > 0) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
      j++;
    }
    const raw = src.slice(start, j - 1);
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").trim();
    if (stripped) continue;                       // handles the error somehow
    if (raw.trim()) continue;                     // empty, but says why — allowed
    hits.push(src.slice(0, start).split("\n").length);
  }
  return hits;
}

/** Every bare `catch (e) {}` under js/, with its file and line, worst first. */
export function bareCatchReport() {
  const rows = [];
  for (const abs of walkJs(path.join(ROOT, "js"))) {
    const lines = bareCatchSites(fs.readFileSync(abs, "utf8"));
    if (lines.length) rows.push({ file: path.relative(ROOT, abs).replace(/\\/g, "/"), lines });
  }
  return rows.sort((a, b) => b.lines.length - a.lines.length);
}

export const bareCatches = () => bareCatchReport().reduce((n, r) => n + r.lines.length, 0);

/** waitForFunction calls that declare a timeout but no polling — the wait that
 *  cannot fire on a rendering page. The lint itself lives in wait-polling-lint. */
export async function waitNoPolling() {
  const { count } = await import("./wait-polling-lint.mjs");
  return count();
}

/** Fixed sleeps in the suite: `.waitForTimeout(` under tests/specs and
 *  tests/helpers. A sleep is a guess about the machine — under SwiftShader a
 *  150 ms settle is one frame on an idle box and none on a loaded one — so the
 *  population is ratcheted and each site is converted to a condition wait on
 *  `__apex` state (`{ polling: 100 }`) as it is touched. Same shape as
 *  waitNoPolling: a tree count with a per-file breakdown for --offenders.
 *
 *  THE DOT IS LOAD-BEARING (2026-09-16). The bare `\bwaitForTimeout\(` this
 *  used to match cannot tell a CALL from a DEFINITION or a mention: it counted
 *  the `async waitForTimeout(_ms)` method on tests/helpers/vm-page.js's page
 *  adapter — which sleeps for nothing, it only exists so an unmodified spec
 *  compiles against the VM — and a `waitForTimeout(300)` inside the comment at
 *  tests/specs/menu-keyboard.spec.js that explains why that sleep was DELETED. Both
 *  pushed the ceiling the wrong way. A real sleep is always `page.` or
 *  `racePage.`-qualified, so requiring the dot counts sleeps and nothing else;
 *  the ceiling came DOWN by two when this landed. */
export function waitForTimeoutReport(root = ROOT) {
  const rows = [];
  // Recursive (deep-test-truth Q9, #10409): tests/specs/foundation/* is specs too.
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relp = `${dir}/${e.name}`;
      if (e.isDirectory()) { walk(relp); continue; }
      if (!/\.(js|mjs|cjs)$/.test(e.name)) continue;
      const n = (fs.readFileSync(path.join(root, relp), "utf8").match(/\.waitForTimeout\(/g) || []).length;
      if (n) rows.push({ file: relp, count: n });
    }
  };
  for (const dir of ["tests/specs", "tests/helpers"]) if (fs.existsSync(path.join(root, dir))) walk(dir);
  return rows.sort((a, b) => b.count - a.count);
}
export const waitForTimeout = () => waitForTimeoutReport().reduce((n, r) => n + r.count, 0);

/* ---- the CSS token-adoption counters -------------------------------------
 * Moved here from tests/unit/css-token-adoption.test.mjs so the counts feed
 * the one ratchet mechanism and the OFFENDER LISTS come off the same pass —
 * a number that fails is useless without the breakdown that says where.
 * Every scan below is the original, moved unchanged; the policy prose that
 * justifies each exception stayed with the test, and the ceiling history
 * moved to docs/notes/CEILING-HISTORY.md.
 */

/** Strip comments as a CSS tokenizer does, so prose citing an old value is not a declaration. */
export function stripComments(src) {
  let out = "", i = 0;
  for (;;) {
    const open = src.indexOf("/*", i);
    if (open < 0) { out += src.slice(i); break; }
    out += src.slice(i, open);
    const close = src.indexOf("*/", open + 2);
    if (close < 0) break;
    i = close + 2;
  }
  return out;
}

export function sheets() {
  const dir = path.join(ROOT, "css");
  return fs.readdirSync(dir).filter((f) => f.endsWith(".css")).sort()
    .map((f) => ({ name: f, src: stripComments(fs.readFileSync(path.join(dir, f), "utf8")) }));
}

/** sheets() as they were at a git ref, read from the object store (no checkout);
 *  memoised per ref, since every AT_REF count below reads the same sheets. */
const atRef = new Map();
export function sheetsAt(ref) {
  if (!atRef.has(ref)) atRef.set(ref, readSheetsAt(ref));
  return atRef.get(ref);
}
function readSheetsAt(ref) {
  const git = (...a) => cp.execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  return git("ls-tree", "--name-only", ref, "css/").split("\n").filter((f) => f.endsWith(".css")).sort()
    .map((f) => ({ name: path.basename(f), src: stripComments(git("show", `${ref}:${f}`)) }));
}

/* The floor comes from the sheet, not from a copy of it here: if someone raises
   --fs-micro, this guard must move with it rather than keep asserting 14. */
export function microFloor(all = sheets()) {
  const tokens = all.find((s) => s.name === "tokens.css");
  if (!tokens) throw new Error("css/tokens.css missing");
  const m = tokens.src.match(/--fs-micro:\s*([0-9.]+)px/);
  if (!m) throw new Error("could not read --fs-micro from css/tokens.css — the scan broke, not the sheet");
  return parseFloat(m[1]);
}

/** font-size declarations whose value carries a px literal below --fs-micro.
 *  Every px literal in the VALUE, not just a bare `font-size: 12px`: the narrow
 *  form let `min()`/`clamp()` walk straight past the floor. */
export function subFloorFontSizeReport(all = sheets()) {
  const floor = microFloor(all);
  const rows = [];
  for (const { name, src } of all)
    for (const decl of src.matchAll(/font-size:([^;}]*)/g))
      for (const m of decl[1].matchAll(/([0-9.]+)px/g))
        if (parseFloat(m[1]) < floor) rows.push({ file: name, value: `${m[1]}px` });
  return rows;
}
export const subFloorFontSize = () => subFloorFontSizeReport().length;

/** padding / gap / margin declarations containing a raw px literal. */
export function rawSpacingReport(all = sheets()) {
  const rows = [];
  for (const { name, src } of all)
    for (const m of src.matchAll(/(?:padding|margin|gap|row-gap|column-gap)[a-z-]*:\s*[^;{}]*?[0-9.]+px[^;{}]*/g))
      rows.push({ file: name, value: m[0].trim().slice(0, 60) });
  return rows;
}
export const rawSpacing = () => rawSpacingReport().length;

/* Colours appear across many properties (color, background, border-*, shadows,
   gradients), so the counter iterates declaration VALUES generically instead of
   anchoring on a property list — [^;{}] confines each match to one declaration,
   which is what keeps selectors out (verified: no selector in this tree contains
   a 3/4/6/8-hex token or an rgb() call). Gradient and color-mix interiors are
   deliberately IN scope: they are where #fff and #000 hide. */
const COLOR_DECL = /(--[a-zA-Z0-9-]+|[a-z-]+)\s*:\s*([^;{}]*)/g;
const COLOR_LIT = /rgba?\([^)]*\)|#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const URL_VALUE = /url\((?:"[^"]*"|'[^']*'|[^)]*)\)/g;

/** Raw colour literals in declaration values. tokens.css custom-property
 *  DEFINITIONS are excluded — the definition site is the system, not drift. */
export function colorLiterals(all = sheets()) {
  const found = [];
  for (const { name, src } of all) {
    for (const d of src.matchAll(COLOR_DECL)) {
      if (name === "tokens.css" && d[1].startsWith("--")) continue;
      const lits = d[2].replace(URL_VALUE, "").match(COLOR_LIT);
      if (lits) for (const v of lits) found.push({ file: name, value: v });
    }
  }
  return found;
}
export const rawColor = () => colorLiterals().length;

/* One canonical spelling per paint value, so a fork cannot read as two
   colours: expand short hex, fold hex and rgb()/rgba() to the same rendering,
   parseFloat every channel (kills trailing zeros and leading dots). */
export function normColor(v) {
  if (v[0] === "#") {
    let h = v.slice(1).toLowerCase();
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    const ch = [0, 1, 2].map((i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
    const a = h.length === 8 ? Math.round(parseInt(h.slice(6, 8), 16) / 255 * 1000) / 1000 : 1;
    return `rgb(${ch.join()},${a})`;
  }
  const parts = v.slice(v.indexOf("(") + 1, -1).split(/[\s,/]+/).filter(Boolean).map(parseFloat);
  const [r = 0, g = 0, b = 0, a = 1] = parts;
  return `rgb(${[r, g, b].join()},${Math.round(a * 1000) / 1000})`;
}

/** normalised value -> the spellings it is written in. A group of size > 1 is a
 *  fork: identical paint hiding behind two spellings, which is how grep-based
 *  dedup plans go wrong. */
export function colorForks(all = sheets()) {
  const byNorm = new Map();
  for (const { value } of colorLiterals(all)) {
    const n = normColor(value);
    if (!byNorm.has(n)) byNorm.set(n, new Set());
    byNorm.get(n).add(value);
  }
  return byNorm;
}
export const rawColorDistinct = () => colorForks().size;

/** The tree counts measured at a git ref (the css/ scans and the boot wall,
 *  tools/check/boot-wall.mjs): what ratchets.mjs needs to tell a branch's OWN
 *  lowering (head minus merge-base) from a loose base (#4257). */
export const AT_REF = {
  rawColor: (ref) => colorLiterals(sheetsAt(ref)).length,
  rawColorDistinct: (ref) => colorForks(sheetsAt(ref)).size,
  rawSpacing: (ref) => rawSpacingReport(sheetsAt(ref)).length,
  subFloorFontSize: (ref) => subFloorFontSizeReport(sheetsAt(ref)).length,
  eagerScripts: (ref) => wallAt(ref).scripts,
  eagerBytes: (ref) => wallAt(ref).bytes,
  eagerCodeBytes: (ref) => wallAt(ref).codeBytes,
  typeofGuards: (ref) => typeofGuardsAt(ref),
  gWrites: (ref) => gWritesAt(ref),   // a G carve books its own write drop on a topic branch (#9281 m2)
  // Per-file additive test counts (friction r2 row 1): measured at the ref through the branch's own changed files.
  sourceSliceTests: (ref) => sourceSliceTestsAt(ref),
  pureScanFiles: (ref) => pureScanFilesAt(ref),
  jsSourcePins: (ref) => jsSourcePinsAt(ref),
  implicitAsserts: (ref) => implicitAssertsAt(ref),
  shellNodes: (ref) => shellNodesAt(ref),   // one file: its blob at the ref
};

/** Exact (slack 0) tree metrics with no at-ref measure: each sits at ceiling 0, where no count can fall below it, so
 *  no branch's own drop can be LOOSE (tests/unit/tree-counts-at-ref.test.mjs holds every other exact metric to AT_REF). */
export const AT_REF_EXEMPT = Object.freeze({ zeroRefModules: "ceiling 0", twinDebt: "ceiling 0" });

/* AT A REF BY THE BRANCH'S OWN FILES (friction 2026-12-08 r2 row 1). An exact tree metric outside AT_REF could not be
 * measured at the merge base, so attributeTree gave it no ownMin, scopeToBranch dropped the branch's own drop, and the
 * printed cure (`--absolute`) wrote ratchets.json, which a topic branch must not. A count that is a sum over files is
 * measured at `ref` as now minus each changed file's own delta: the current counter, run on that file's blob at the
 * ref and on its working copy. Only the branch's diff is read, so the tip's later moves never enter it. */
const gitIn = (cwd, a) => cp.execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 });
const gitText = (...a) => gitIn(ROOT, a);

/** Paths under `prefix` that differ between `ref` and the working tree: tracked diffs plus untracked files. A rename
 *  lists both sides (`--no-renames`), so the old path's count at `ref` is subtracted too. `cwd` is for a fixture repo. */
export function changedSince(ref, prefix, { cwd = ROOT } = {}) {
  const out = gitIn(cwd, ["diff", "--name-only", "--no-renames", ref, "--", prefix]) + "\n"
    + gitIn(cwd, ["ls-files", "--others", "--exclude-standard", "--", prefix]);
  return [...new Set(out.split("\n").filter(Boolean))].sort();
}

/** A file's text at `ref`, or null where the ref has none. */
function blobAt(ref, file) {
  try { return gitText("show", `${ref}:${file}`); } catch { return null; }
}

/** `total` (the count now) at `ref`: minus, per changed file, count(file, now) - count(file, at ref). `count(file,
 *  text)` returns 0 for a file the metric does not read; `text` is null where the file is absent. `files`, `nowText`
 *  and `refText` are injectable for tests. */
const readNow = (file) => { const abs = path.join(ROOT, file); return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null; };
export async function perFileAt(ref, { prefix, total, count, files = changedSince(ref, prefix), nowText = readNow, refText = blobAt }) {
  let own = 0;
  for (const file of files) {
    const now = nowText(file);
    own += (now == null ? 0 : await count(file, now)) - await count(file, refText(ref, file));
  }
  return total - own;
}

/** testFiles()' filter: .js/.mjs/.cjs under tests/, outside any data/ or fixture(s)/ directory. */
const isScannedTest = (file) => /^tests\/.*\.(m?js|cjs)$/.test(file)
  && !file.split("/").slice(1, -1).some((d) => d === "data" || /fixtures?$/.test(d));

/** sourceSliceTests at a git ref. */
export const sourceSliceTestsAt = (ref) => perFileAt(ref, { prefix: "tests/", total: sourceSliceTests(),
  count: (file, text) => (text == null || !isScannedTest(file) ? 0 : sourceSliceTestsReport([{ file, text }]).length) });

/** implicitAsserts (ratchets.mjs TREE_METRICS): live tests in tests/specs/*.spec.js that only wait, no expect. */
async function implicitIn(file, text) {
  if (text == null || !/^tests\/specs\/[^/]+\.spec\.js$/.test(file)) return 0;
  const { scanSource } = await import("../ci/assert-audit.mjs");
  return scanSource(text, file).tests.filter((t) => !t.skipped && t.verdict === "implicit").length;
}
export async function implicitAssertsNow() {
  const { audit } = await import("../ci/assert-audit.mjs");
  return audit().flatMap((r) => r.tests).filter((t) => !t.skipped && t.verdict === "implicit").length;
}
export const implicitAssertsAt = async (ref) => perFileAt(ref, { prefix: "tests/specs/", total: await implicitAssertsNow(), count: implicitIn });

/** Sheets that space themselves entirely in raw px and read neither --pad nor
 *  --gap, so they cannot respond to the density ladder. A LIST, not a count:
 *  which screen is density-blind is the whole content of the finding. */
export function zeroSpacingSheets(all = sheets()) {
  // A physical split must not change whether its SCREEN responds to density.
  // Literal counters above still scan each file. Only this screen-level policy
  // joins the declared source families; unknown sheets remain independent.
  const owners = new Map(Object.entries(CSS_SOURCES)
    .flatMap(([owner, files]) => files.map((file) => [path.basename(file), path.basename(owner)])));
  const logical = new Map();
  for (const { name, src } of all) {
    const owner = owners.get(name) || name;
    logical.set(owner, (logical.get(owner) || "") + "\n" + src);
  }
  return [...logical].map(([name, src]) => ({ name, src }))
    .filter(({ name }) => name !== "tokens.css")
    .filter(({ src }) => /(?:padding|margin|gap)[a-z-]*:[^;{}]*[0-9.]+px/.test(src))
    .filter(({ src }) => !/(?:padding|margin|gap)[a-z-]*:[^;{}]*var\(--(?:pad|gap)/.test(src))
    .map(({ name }) => name)
    .sort();
}

/** Every module path the manifest loads: FULL, every DEFERRED list, and EVERY `LAZY_*` export that is a list of
 *  file paths (the `*_EDGES` pair lists are not), deduplicated. Derived, not hand-copied: the hand-copied roster
 *  this replaced had silently dropped six lazy lists (66 modules, all of js/race/*).
 *  TODO: switch to the shared all-lazy-rosters helper in tools/manifest.cjs once it lands. */
export function manifestModules(manifest = createRequire(import.meta.url)("../manifest.cjs")) {
  const lists = [manifest.FULL, ...Object.values(manifest.DEFERRED || {})];
  for (const [k, v] of Object.entries(manifest)) {
    if (/^LAZY_/.test(k) && Array.isArray(v) && v.length && v.every((f) => typeof f === "string")) lists.push(v);
  }
  return [...new Set(lists.flat())];
}

/** Manifest modules (every js/ file tools/manifest.cjs loads, circuits and
 *  scenery excluded — they are data, gated per circuit by verify-track and the
 *  sweeps) that NOTHING under tests/ names: not by path, not by basename, not
 *  by the global the file declares. A module with zero references has zero
 *  tests by construction; the 2026-09 census found one (js/physics/body-attitude.js).
 *  `corpus` is injectable so the measurement itself can be tested. */
export function zeroRefModulesReport(corpus) {
  const manifest = createRequire(import.meta.url)("../manifest.cjs");
  const mods = new Set();
  for (const f of manifestModules(manifest)) if (f.startsWith("js/") && !f.startsWith("js/circuits/")) mods.add(f);
  if (corpus === undefined) {
    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(m?js|cjs)$/.test(e.name)) files.push(p);
      }
    })(path.join(ROOT, "tests"));
    corpus = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  }
  // One pass over the corpus for every basename (#13689 item 3: 5.2 s -> 0.6 s). A hit implies
  // corpus.includes(basename), so the module is named; a miss (an overlapping alternative can hide a hit)
  // falls back to the exact per-module test below, so the result is identical.
  const sorted = [...mods].sort();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bases = [...new Set(sorted.map((f) => path.basename(f)))].sort((a, b) => b.length - a.length);
  const seen = new Set(bases.length ? corpus.match(new RegExp(bases.map(esc).join("|"), "g")) || [] : []);
  const out = [];
  for (const f of sorted) {
    if (seen.has(path.basename(f))) continue;
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    const g = (src.match(/^(?:const|var|let)\s+([A-Za-z_$][\w$]*)\s*=/m) || [])[1]
           || (src.match(/window\.([A-Za-z_$][\w$]*)\s*=/) || [])[1] || null;
    const named = corpus.includes(f) || corpus.includes(path.basename(f))
      || (g && new RegExp(`\\b${g.replace(/\$/g, "\\$")}\\b`).test(corpus));
    if (!named) out.push({ file: f, global: g });
  }
  return out;
}
export const zeroRefModules = () => zeroRefModulesReport().length;

/* ---- source-slice tests and module-presence typeof guards (#6920 U0.1) ---- */
const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");

/** Every .js/.mjs/.cjs under tests/ except tests/data/ and fixtures. */
function testFiles() {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "data" && !/fixtures?$/.test(e.name)) walk(p); }
      else if (/\.(m?js|cjs)$/.test(e.name)) out.push(p);
    }
  })(path.join(ROOT, "tests"));
  return out.sort().map((p) => ({ file: rel(p), text: fs.readFileSync(p, "utf8") }));
}

/** Test files that slice js/ source and rebuild it with `new Function(`. Rows {file, count of calls}. */
export function sourceSliceTestsReport(files = testFiles()) {
  const rows = [];
  for (const { file, text } of files) {
    const n = (text.match(/new\s+Function\(/g) || []).length;
    if (n && /["'`/]js\//.test(text)) rows.push({ file, count: n });
  }
  return rows.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
}
export const sourceSliceTests = () => sourceSliceTestsReport().length;

/* ---- pure source scans and js-source pins (#13547, Retro H5): count the SUBJECT, not the shape ----
 * pureScanFiles: tests/unit files that read js/ or css/ text (a read call naming a js/ or css/ path on one line, or a
 *   source helper) and execute none of it: no vm, no `new Function(`, no eval, no import of a js/ module, and no
 *   relative import (followed through tests/ and tools/) that does.
 * jsSourcePins: pin-shaped asserts (match/doesNotMatch, ok(x.includes|indexOf|startsWith|endsWith), ok(re.test(x)),
 *   equal(x.includes(…))) whose subject is a js/ read: a direct read call, or a name bound from one (or from a slice
 *   of one). A static scan, not data flow: shadowing and reassignment are ignored. Both are shrink-only, slack 0. */
const SRC_PATH = /(?:readFileSync|\bread\w*\s*\(|\bnew URL\(|\bpath\.(?:join|resolve)\(|\b(?:src|source|absSrc)\s*\()[^\n]*["'`/](?:js|css)\/[\w./-]/;
const JS_READ_CALL = /\b(?:gameSource|symbolSource|carvedFromGame|readCssSource)\s*\(|\breadFileSync\s*\([^)\n]*["'`/]js\/|\b(?:read|src|source|readSrc|readJs|readRepo|readText)\s*\(\s*["'`][^"'`\n]*\bjs\//;
const READS_SRC = new RegExp(`${SRC_PATH.source}|${JS_READ_CALL.source}|\\bCSS_SOURCES\\b`);
const EXEC_SELF = /\bvm\.\w|from\s+["'](?:node:)?vm["']|require\(\s*["'](?:node:)?vm["']\s*\)|\brunIn(?:New|This)?Context\b|\bnew\s+Function\(|(?<![\w$.])eval\(|(?:\bimport\(|\brequire\(|\bfrom)\s*["'`][^"'`\n]*\/js\/[^"'`\n]*\.m?js["'`]/;
const REL_IMPORT = /(?:\bfrom|\bimport\(|\brequire\()\s*["'](\.{1,2}\/[^"'\n]+)["']/g;
const execMemo = new Map();
/** Does the module at abs (or anything it imports relatively, inside tests/ or tools/) execute code? */
function execModule(abs, seen = new Set()) {
  if (execMemo.has(abs)) return execMemo.get(abs);
  if (seen.has(abs)) return false;
  seen.add(abs);
  let text;
  try { text = fs.readFileSync(abs, "utf8"); } catch { return false; }
  const hit = execText(text, abs, seen);
  execMemo.set(abs, hit);
  return hit;
}
function execText(text, abs, seen = new Set()) {
  if (EXEC_SELF.test(text)) return true;
  for (const m of text.matchAll(REL_IMPORT)) {
    const dep = path.resolve(path.dirname(abs), m[1]), r = rel(dep);
    if ((r.startsWith("tests/") || r.startsWith("tools/")) && execModule(dep, seen)) return true;
  }
  return false;
}
/** tests/unit files that read js/ or css/ text and run none of it. Rows {file}. */
export function pureScanFilesReport(files = testFiles().filter((f) => f.file.startsWith("tests/unit/"))) {
  return files.filter(({ file, text }) => READS_SRC.test(text) && !execText(text, path.join(ROOT, file)))
    .map(({ file }) => ({ file })).sort((a, b) => a.file.localeCompare(b.file));
}
export const pureScanFiles = () => pureScanFilesReport().length;

/** The first argument of a call whose `(` ends at `open`: text to the top-level `,` or `)`. */
function firstArg(t, open) {
  let depth = 0;
  for (let i = open; i < t.length; i++) {
    const c = t[i];
    if (c === '"' || c === "'" || c === "`") { let j = i + 1; while (j < t.length && t[j] !== c) j += t[j] === "\\" ? 2 : 1; i = j; continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { if (!depth) return t.slice(open, i); depth--; }
    else if (c === "," && !depth) return t.slice(open, i);
  }
  return t.slice(open);
}
const PIN_CALL = /\bassert\.(match|doesNotMatch|ok|equal|strictEqual|notEqual|notStrictEqual)\s*\(/g;
const DECL = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g;
/** Per file: the count of pin-shaped asserts whose subject came from a js/ read. */
export function jsSourcePinsIn(text) {
  const names = new Set(), readers = new Set();   // names bound to js/ text; names of functions that read it
  const isJs = (expr) => {
    const e = expr.trim().replace(/^!\s*/, "");
    if (JS_READ_CALL.test(e)) return true;
    const head = /^([A-Za-z_$][\w$]*)(?![\w$])/.exec(e);
    if (!head) return false;
    const called = /^\s*\(/.test(e.slice(head[1].length));
    return called ? readers.has(head[1]) : names.has(head[1]);
  };
  for (const m of text.matchAll(DECL)) {
    const rhs = m[2], fnArg = /\bfnSource\(\s*([A-Za-z_$][\w$]*)/.exec(rhs);
    if (/^\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(rhs)) {
      if (JS_READ_CALL.test(rhs)) readers.add(m[1]);
    } else if (isJs(rhs) || (fnArg && names.has(fnArg[1]))) names.add(m[1]);
  }
  let n = 0;
  for (const m of text.matchAll(PIN_CALL)) {
    const arg = firstArg(text, m.index + m[0].length).trim();
    let subject = null;
    if (m[1] === "match" || m[1] === "doesNotMatch") subject = arg;
    else {
      const meth = /^!?\s*([\s\S]+?)\.(?:includes|indexOf|startsWith|endsWith)\(/.exec(arg);
      const re = /^!?\s*(?:\/(?:[^/\\\n]|\\.)+\/[a-z]*|[\w$.]+)\.test\(([\s\S]*)\)\s*$/.exec(arg);
      if (meth && (m[1] === "ok" || /\.includes\(/.test(arg))) subject = meth[1];
      else if (re && m[1] === "ok") subject = re[1];
    }
    if (subject != null && isJs(subject)) n++;
  }
  return n;
}
export function jsSourcePinsReport(files = testFiles().filter((f) => f.file.startsWith("tests/unit/"))) {
  return files.map(({ file, text }) => ({ file, count: jsSourcePinsIn(text) })).filter((r) => r.count)
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
}
export const jsSourcePins = () => jsSourcePinsReport().reduce((n, r) => n + r.count, 0);
const isUnitTest = (file) => isScannedTest(file) && file.startsWith("tests/unit/");
/** Both at a git ref, by the branch's own changed tests/unit files (perFileAt); helpers are read as they are now. */
export const pureScanFilesAt = (ref) => perFileAt(ref, { prefix: "tests/unit/", total: pureScanFiles(),
  count: (file, text) => (text == null || !isUnitTest(file) ? 0 : pureScanFilesReport([{ file, text }]).length) });
export const jsSourcePinsAt = (ref) => perFileAt(ref, { prefix: "tests/unit/", total: jsSourcePins(),
  count: (file, text) => (text == null || !isUnitTest(file) ? 0 : jsSourcePinsIn(text)) });

const jsFiles = () => walkJs(path.join(ROOT, "js")).sort()
  .map((p) => ({ file: rel(p), text: fs.readFileSync(p, "utf8") }));
function jsFilesAt(ref) {
  const git = (...a) => cp.execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 });
  return git("ls-tree", "-r", "--name-only", ref, "js/").split("\n").filter((f) => f.endsWith(".js")).sort()
    .map((file) => ({ file, text: git("show", `${ref}:${file}`) }));
}

/** The globals manifest modules declare: the first column-0 const/var/let, else a `window.X =` (as zeroRefModulesReport). */
export function moduleGlobals(files = jsFiles()) {
  const mods = new Set(manifestModules().filter((f) => f.startsWith("js/") && !f.startsWith("js/circuits/")));
  const out = new Set();
  for (const { file, text } of files) {
    if (!mods.has(file)) continue;
    const g = (text.match(/^(?:const|var|let)\s+([A-Za-z_$][\w$]*)\s*=/m) || [])[1]
           || (text.match(/window\.([A-Za-z_$][\w$]*)\s*=/) || [])[1];
    if (g) out.add(g);
  }
  return out;
}

/** Comments stripped, string contents blanked except the three typeof comparands. */
function codeOnly(text) {
  return stripJs(text).replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g,
    (m, q) => (/^.(?:undefined|function|object).$/.test(m) ? m : q + q));
}

/** Module-presence guards: `typeof <module global> ==|!= "undefined"|"function"|"object"`. Rows {file, count}. */
export function typeofGuardsReport(files = jsFiles(), globals = moduleGlobals(files)) {
  const re = /\btypeof\s+([A-Za-z_$][\w$]*)\s*(?:===|!==|==|!=)\s*["'](?:undefined|function|object)["']/g;
  const rows = [];
  for (const { file, text } of files) {
    if (file.startsWith("js/circuits/")) continue;
    let n = 0;
    for (const m of codeOnly(text).matchAll(re)) if (globals.has(m[1])) n++;
    if (n) rows.push({ file, count: n });
  }
  return rows.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
}
export const typeofGuards = () => typeofGuardsReport().reduce((n, r) => n + r.count, 0);
/** typeofGuards at a git ref (AT_REF.typeofGuards backs its absorb, #6944). */
export const typeofGuardsAt = (ref) => typeofGuardsReport(jsFilesAt(ref)).reduce((n, r) => n + r.count, 0);

/** Owner map for gWrites: {default, owners:{member: ownerFile}}. Only members a module truly owns are listed. */
const loadOwners = () => JSON.parse(fs.readFileSync(path.join(ROOT, "tools/check/g-owners.json"), "utf8"));

/**
 * gWrites — `G.<member> = ...` writes a create(ctx) module makes through the façade
 * (state with no declared owner). Scope-resolved by check-gctx's collectUsage, so a
 * local `G` that is not the create() parameter is not counted. `+=` and `++` are
 * writes (collectUsage's 'write'); `delete G.x` is not. Members whose owner is the
 * writing file itself are dropped; every other write counts (game.js, the default
 * owner, is not scanned). One {file, member, line} row per written name.
 */
export async function gWriteSites(rel, source = null, owners = loadOwners().owners) {
  const { collectUsage } = await import("./check-gctx.mjs");
  const rows = [];
  for (const h of collectUsage(rel, source))
    if (h.kind === "write")
      for (const member of h.names) if ((owners || {})[member] !== rel) rows.push({ file: rel, member, line: h.line });
  return rows;
}

let gWriteMemo = null;
/** Every write row over check-gctx's usage files. Memoised per process (about 2 s). */
export async function gWriteReport() {
  if (gWriteMemo) return gWriteMemo;
  const { usageFiles } = await import("./check-gctx.mjs");
  const owners = loadOwners().owners;
  const rows = [];
  for (const rel of usageFiles()) rows.push(...await gWriteSites(rel, null, owners));
  return (gWriteMemo = rows);
}
export const gWrites = async () => (await gWriteReport()).length;

/** git show `ref:rel`, or null when the file is absent at `ref`. */
function showAt(ref, rel) {
  try { return cp.execFileSync("git", ["show", `${ref}:${rel}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }); }
  catch { return null; }
}

/** The js/ files that differ between `ref` and the working tree (committed, uncommitted or untracked; both sides of
 *  a rename), so gWritesAt subtracts a renamed file's writes at `ref` and counts a new file (#11485 m1). */
export const changedJsSince = (ref, opts) => changedSince(ref, "js/", opts).filter((f) => f.endsWith(".js"));

/**
 * gWrites at a git ref (AT_REF.gWrites, #9281 m2), as a difference over the js/ files changed since `ref`:
 * today's count, minus each file's writes today (the real scan, by file), plus its writes at `ref`. The `ref`
 * side scans the old text from its create() parameter, and only when that parameter is `G` (the ctx is always
 * handed in as `G`), since the factory scan that seeds the real count cannot run at a ref. A file whose ctx
 * arrives another way (an entry binding) counts 0 at `ref`, so this can under-count a branch's drop; it
 * over-counts only for a `create(G…)` file game.js never handed G. Head minus this is the branch's OWN drop, which ratchets.mjs's attributeTree books in its fragment.
 * `now`, `nowByFile`, `changed`, `readAt(ref, rel)` and `owners` are injectable for the unit fixture.
 */
export async function gWritesAt(ref, { now = null, nowByFile = null, changed = null, readAt = showAt, owners = null } = {}) {
  const own = owners || loadOwners().owners;
  if (now == null || nowByFile == null) {
    const rows = await gWriteReport();
    now ??= rows.length;
    nowByFile ??= rows.reduce((m, r) => m.set(r.file, (m.get(r.file) || 0) + 1), new Map());
  }
  let n = now;
  for (const rel of changed || changedJsSince(ref)) {
    const old = readAt(ref, rel);
    const before = old != null && /\bcreate\s*\(\s*G\b/.test(old) ? (await gWriteSites(rel, old, own)).length : 0;
    n += before - (nowByFile.get(rel) || 0);
  }
  return n;
}

/** file -> count, for a failure message that says WHERE. */
export const byFile = (rows) => rows.reduce((m, r) => (m[r.file] = (m[r.file] || 0) + 1, m), {});

if (isMain(import.meta.url)) {
  if (process.argv.includes("--offenders")) {
    // The breakdown behind a failed CSS ratchet: the number says a sheet drifted,
    // this says which one and what it wrote.
    const forks = [...colorForks().entries()].filter(([, s]) => s.size > 1).sort((a, b) => b[1].size - a[1].size);
    console.log(JSON.stringify({
      waitForTimeout: Object.fromEntries(waitForTimeoutReport().map((r) => [r.file, r.count])),
      subFloorFontSize: byFile(subFloorFontSizeReport()),
      rawSpacing: byFile(rawSpacingReport()),
      rawColor: byFile(colorLiterals()),
      colourForks: forks.slice(0, 12).map(([n, s]) => `${n} <- ${[...s].join(" | ")}`),
      zeroSpacingSheets: zeroSpacingSheets(),
      sourceSliceTests: Object.fromEntries(sourceSliceTestsReport().map((r) => [r.file, r.count])),
      pureScanFiles: pureScanFilesReport().map((r) => r.file),
      jsSourcePins: Object.fromEntries(jsSourcePinsReport().map((r) => [r.file, r.count])),
      typeofGuards: Object.fromEntries(typeofGuardsReport().map((r) => [r.file, r.count])),
      zeroRefModules: zeroRefModulesReport().map((r) => `${r.file} (${r.global || "no global"})`),
      gWrites: byFile(await gWriteReport()),
    }, null, 2));
    process.exit(0);
  }
  console.log(JSON.stringify({
    cssClasses: classTokens().size,
    shellNodes: shellNodes(),
    bareCatches: bareCatches(),
    waitNoPolling: await waitNoPolling(),
    waitForTimeout: waitForTimeout(),
    subFloorFontSize: subFloorFontSize(),
    rawSpacing: rawSpacing(),
    rawColor: rawColor(),
    rawColorDistinct: rawColorDistinct(),
    zeroRefModules: zeroRefModules(),
    sourceSliceTests: sourceSliceTests(),
    pureScanFiles: pureScanFiles(),
    jsSourcePins: jsSourcePins(),
    typeofGuards: typeofGuards(),

    gWrites: await gWrites(),
  }, null, 2));
}
