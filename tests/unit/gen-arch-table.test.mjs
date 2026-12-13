/* gen-arch-table.test.mjs — the module index of docs/ARCHITECTURE.md cannot drift.
 *
 * Same idiom as generated-docs.test.mjs: tools/gen/gen-arch-table.mjs derives the
 * `<!-- @gen-arch:modules -->` block from tools/manifest.cjs + each file's
 * header comment, and `--check` exits 1 when the committed doc is not
 * byte-identical to a fresh regeneration. This test runs that mode and adds
 * the sanity assertions a silently-empty or silently-wrong generator would
 * still pass: every non-data manifest file has a row, the roster label on
 * each row is the manifest's own roster (not a guess), the header-sentence
 * extractor handles the three comment shapes js/ actually uses, and the
 * hand-written contract prose around the block survives untouched.
 *
 * (docs/research/TREE-RESTRUCTURE-2026-09.md §Phase 2 — the generator this
 * pins is what lets the later move window rewrite path strings only, never
 * hand-edit a module table.)
 *
 * Run: node --test tests/unit/gen-arch-table.test.mjs   (npm run test:tooling-fast)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { collect, headerSentence, fileGlobal, rosterOf, renderBlock, OPEN, CLOSE } from "../../tools/gen/gen-arch-table.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const MANIFEST = require("../../tools/manifest.cjs");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("docs/ARCHITECTURE.md matches a fresh `gen-arch-table.mjs --check`", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/gen/gen-arch-table.mjs"), "--check"],
    { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0,
    `docs/ARCHITECTURE.md's module index is stale or the generator failed (exit ${r.status}).\n${r.stdout}${r.stderr}\n` +
    "Regenerate with: node tools/gen/gen-arch-table.mjs");
});

/* TWO MODULE-ADDING PRs (ship tip after #697 + #740, 2026-10-02). Each side
 * regenerated `_265 rows over 30 directories_`; git kept that identical line while
 * the rows from both sides landed — committed count 265, actual 266. The
 * summary must not carry a total that both sides bump from the same base. */
test("module-index summary has no total row count (merge-safe across concurrent module PRs)", () => {
  const block = renderBlock();
  assert.doesNotMatch(block, /^_\d+ rows over /m,
    "a leading \"N rows\" digit merges identically when two PRs each add one module");
  assert.match(block, /^_Module index over \d+ directories,/m);
});

test("every non-data manifest file gets exactly one row", () => {
  const groups = collect();
  const rows = groups.flatMap((g) => g.rows);
  // 138 non-collapsed rows today: every FULL/DEFERRED/LAZY_* file minus the 40
  // circuit defs and 40 scenery closures, which collapse to one row per
  // directory. A generator that silently dropped a roster would undershoot.
  // 120, not 130: the 13 WGX/TLX modules left the shipped tree in the
  // 2026-09-03 spike-out. This is an anti-vacuity floor — it catches a
  // generator that emitted nothing — so it tracks the roster, and the
  // exact per-file coverage is the one-row-per-file test above.
  const dataFiles = new Set([...MANIFEST.CIRCUITS.map(MANIFEST.circuitPath), ...MANIFEST.LAZY_SCENERY]);
  const rostered = [
    ...MANIFEST.FULL, ...Object.values(MANIFEST.DEFERRED).flat(), ...MANIFEST.LAZY_AGENT,
    ...MANIFEST.LAZY_RACE, ...(MANIFEST.LAZY_RACE_SESSION || []), ...(MANIFEST.LAZY_TRACK_BUILD || []), ...MANIFEST.LAZY_DATA, ...MANIFEST.LAZY_NET, ...(MANIFEST.LAZY_EDITOR || []),
    ...(MANIFEST.LAZY_XR || []), ...(MANIFEST.LAZY_CAM_EDITOR || []),
    ...(MANIFEST.LAZY_CAREER_UI || []), ...(MANIFEST.LAZY_CAREER || []), ...(MANIFEST.LAZY_UI_PRESETS || []), ...(MANIFEST.LAZY_SAVES_DATA || []), ...(MANIFEST.LAZY_RESULTS_SHEET || []), ...(MANIFEST.LAZY_GFX_HI || []), ...(MANIFEST.LAZY_PACK_DECODE || []), ...(MANIFEST.LAZY_DECAL_CACHE || []),
  ].filter((f) => !dataFiles.has(f));
  // Key by dir/file: a bare basename would let experience.js in garage/ hide a
  // missing row for experience.js in career/.
  const named = new Set(groups.flatMap((g) => g.rows.map((r) => `${g.dir}/${r.file}`)));
  const missing = rostered.filter((f) => !named.has(f));
  // The floor is the roster itself (plus the two collapsed data rows), not a stale constant.
  assert.ok(rows.length >= rostered.length + 2, `${rows.length} rows for ${rostered.length} rostered files`);
  assert.deepEqual(missing, [], "a rostered file has no row in the generated module index");
  // Both collapsed directories appear exactly once, with the roster's own count.
  const circuitsRow = rows.find((r) => r.file.startsWith("<id>.js"));
  assert.ok(circuitsRow, "js/circuits/ collapsed row is missing");
  assert.equal(circuitsRow.file, `<id>.js × ${MANIFEST.CIRCUITS.length}`);
  const sceneryRow = rows.find((r) => r.file.startsWith("<id>.js") && r !== circuitsRow);
  assert.ok(sceneryRow, "js/circuits/scenery/ collapsed row is missing");
  assert.equal(sceneryRow.file, `<id>.js × ${MANIFEST.LAZY_SCENERY.length}`);
});

test("each row's roster label is the manifest's own roster, not a guess", () => {
  const roster = rosterOf();
  const groups = collect();
  for (const g of groups) {
    for (const r of g.rows) {
      if (r.file.startsWith("<id>.js")) continue;  // collapsed rows carry their own label, checked above
      const rel = `${g.dir}/${r.file}`;
      assert.equal(r.roster, roster.get(rel), `${rel}: row says roster "${r.roster}", manifest says "${roster.get(rel)}"`);
    }
  }
});

test("headerSentence handles the three header shapes js/ uses", () => {
  assert.equal(
    headerSentence('/* Apex 26 — Teams: hardcoded grid.\n   Second line. */\nconst Teams = (function () {'),
    "Teams: hardcoded grid.");
  assert.equal(
    headerSentence('"use strict";\n// MusicLib — bring your own music.\n// Second comment line.\nconst MusicLib = (function () {'),
    "MusicLib — bring your own music.");
  assert.equal(
    headerSentence('const CrestPaths = Object.freeze({\n  // no header at all\n'),
    null);
  // e.g. / a file name mid-sentence do not end it early.
  assert.equal(
    headerSentence('/* Apex 26 — reads e.g. this file, js/track/tracks.js, for context. Second sentence. */\nconst X = (function () {'),
    "reads e.g. this file, js/track/tracks.js, for context.");
});

test("headerSentence skips a @ts-check pragma, a shebang and a test file's own name (audit W27)", () => {
  assert.equal(headerSentence("// @ts-check\n/* Foo — the real header. More. */\nconst Foo = 1;"), "Foo — the real header.");
  assert.equal(headerSentence("#!/usr/bin/env node\n// @ts-check\n// does the thing.\n"), "does the thing.");
  assert.equal(headerSentence("/* x.test.mjs — pins the X contract. */\n"), "pins the X contract.");
});

test("the coverage table never attaches a continuation note to the file below it", async () => {
  const { describeFile, isContinuation } = await import("../../tools/docs/gen-coverage-table.mjs");
  assert.ok(isContinuation("...and the REAL RACE"));
  assert.ok(!isContinuation("Field-step pose snapshots"));
  const notes = new Map([["a.test.mjs", "...and the other thing."], ["b.test.mjs", "Lead note for b."]]);
  assert.equal(describeFile("a.test.mjs", "test('a title long enough', () => {});", notes), "a title long enough");
  assert.equal(describeFile("b.test.mjs", "test('b title long enough', () => {});", notes), "Lead note for b.");
  assert.equal(describeFile("b.test.mjs", "/* b — own header wins. */\n", notes), "b — own header wins.");
});

test("fileGlobal finds the real global, and treats js/game.js as the documented exception", () => {
  assert.equal(fileGlobal("js/data/teams.js", 'const Teams = (function () {\n  "use strict";\n'), "Teams");
  assert.equal(fileGlobal("js/car/crest-paths.js", 'const CrestPaths = Object.freeze({\n'), "CrestPaths");
  assert.equal(fileGlobal("js/roster.js", 'self.ApexRoster = Object.freeze({\n'), "ApexRoster");
  // game.js is a bare entry point with no product global — the 374 column-0
  // `const NAME = (function/Object.freeze…` declarations inside its own IIFE
  // (NEUTRAL_INPUT among them) must not be mistaken for its "global".
  assert.equal(fileGlobal(MANIFEST.PATHS.GAME, 'const NEUTRAL_INPUT = Object.freeze({ steer: 0 });\n'), null);
});

test("the hand-written contract prose around the block survives regeneration", () => {
  const doc = read("docs/ARCHITECTURE.md");
  const a = doc.indexOf(OPEN), b = doc.indexOf(CLOSE, a);
  assert.ok(a >= 0 && b > a, "docs/ARCHITECTURE.md is missing the @gen-arch:modules markers");
  assert.match(doc.slice(0, a), /## Module index \(generated\)/, "the marker's own intro heading must survive");
  assert.match(doc, /## js\/game\.js — main/, "the hand-written js/game.js contract section must survive");
  assert.match(doc, /## js\/render\/glx\/glx\.js .* renderers/, "the hand-written renderer contract section must survive");
  assert.doesNotMatch(doc.slice(a, b), /\bundefined\b/);
});

test("each MANIFEST.LAZY_WORKER file has a row labelled LAZY_WORKER (#11565 I6)", () => {
  const workers = MANIFEST.LAZY_WORKER || [];
  assert.ok(workers.length > 0, "the manifest names its lazy workers");
  const roster = rosterOf();
  const block = renderBlock();
  for (const f of workers) {
    assert.equal(roster.get(f), "LAZY_WORKER", f);
    const row = block.split("\n").find((l) => l.startsWith("| `" + path.basename(f) + "` |") && l.includes("| LAZY_WORKER |"));
    assert.ok(row, `${f} is missing from the generated module index`);
  }
});
