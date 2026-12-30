/* knowledge-retention.test.mjs — docs/notes keeps only what something reads.
 *
 * The rule (docs/plans/2026-11-03-agent-surface-reset.md §4.9, Bryce's grant
 * D-001): a note earns its place by being cited. tools/docs/knowledge-gc.mjs
 * is the one scanner; this file holds its verdict as a guard, on the REAL
 * clock on purpose — a note nobody cites is stale 21 days after its date with
 * no code change, and the cure is to cite it, archive it (`knowledge-gc.mjs
 * --apply`, or the NIGHTLY .github/workflows/knowledge-gc.yml PR, which archives
 * at GC_DAYS = 18, before the window closes) or, for the grandfathered backlog,
 * to leave it in tests/data/notes-uncited-allow.json, which only shrinks. Same
 * for the 40 KB cap and tests/data/notes-size-allow.json.
 *
 * NO DATE BOMBS (2026-11-25): the two clock-only checks (stale, overdue) FAIL
 * only on a diff that touches docs/notes/ (or whose diff is unreadable) and
 * WARN everywhere else — the deploy tip (APEX_NOTES_AGE_ADVISORY=1, set by
 * ci.yml's tooling shards off pull requests) and any PR that leaves the notes
 * tree alone. ageGate() in knowledge-gc.mjs is the rule; it is pinned below.
 * NO OVERNIGHT FLIP (2026-12-04): the Re-measure-by expiry is judged against the
 * deploy base's committer day (remeasureAsOf), not the wall clock, and warns
 * REMEASURE_WARN_DAYS ahead.
 *
 * Run: node --test tests/unit/knowledge-retention.test.mjs
 */
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parse as parseYAML } from "yaml";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { changedWithUntracked, resolveDeployBase } from "../../tools/lib/changed-files.mjs";
import { DECISION_ID, LAST_NUMBERED } from "../../tools/ci/lib/conflict-hunks.mjs";
import {
  ROOT, DAYS, GC_DAYS, AGE_ADVISORY_ENV, ageGate, mergeAwareBase, SIZE_CAP, SIZE_ALLOW, UNCITED_ALLOW, INDEX, REFUSED_PREFIX, KIND_REQUIRED_FROM,
  scan, header, parseGcArgs, REMEASURE_WARN_DAYS, commitDay, remeasureAsOf, renderIndexBlock, indexHasGeneratedBlock, demoteArchiveLinks, liveDocNoArchive, tracked,
  citerCorpus, mdCiteTokens, noteCited,
} from "../../tools/docs/knowledge-gc.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const files = tracked();
const name = (n) => `${n.file} (${n.date}, ${n.age} d)`;
const DEPLOY_BRANCH = "claude/f1-game-project-26h3ng";
const base = (() => { try { return mergeAwareBase(resolveDeployBase(DEPLOY_BRANCH)); } catch { return null; } })();
const changed = (() => { try { return base ? changedWithUntracked(base.sha) : null; } catch { return null; } })();
const asOf = remeasureAsOf({ baseSha: base?.sha });
const r = scan({ files, remeasureAsOf: asOf.asOf });
const gate = ageGate({ advisory: process.env.APEX_NOTES_AGE_ADVISORY === "1", changed });
/** A clock-only list: fail when ageGate says strict, else one ::warning:: line per entry. */
const clockOnly = (rows, msg) => {
  if (gate.strict || !rows.length) { assert.deepEqual(rows, [], `${msg} (strict: ${gate.reason})`); return; }
  for (const row of rows) console.warn(`::warning::${row} — ${msg} (advisory: ${gate.reason})`);
};

test("md cite tokens match corpus.includes for every note on the live tree", () => {
  const corpus = citerCorpus(files);
  const mdTokens = mdCiteTokens(corpus);
  for (const n of r.notes) {
    const fromTokens = n.dir ? corpus.includes(n.base) : mdTokens.has(n.base);
    assert.equal(noteCited(n, corpus, mdTokens), fromTokens, n.file);
    assert.equal(noteCited(n, corpus, mdTokens), n.cited, n.file);
    if (!n.dir) assert.equal(n.cited, corpus.includes(n.base), n.file);
  }
});

test("the scan sees the notes tree and both allow-lists", () => {
  assert.ok(r.notes.length > 100, `only ${r.notes.length} notes scanned`);
  // Literal paths: tooling-fast's pin index reads string literals, so an allow-list edit selects this file, not the whole suite.
  assert.equal(SIZE_ALLOW, "tests/data/notes-size-allow.json");
  assert.equal(UNCITED_ALLOW, "tests/data/notes-uncited-allow.json");
  for (const f of [SIZE_ALLOW, UNCITED_ALLOW]) assert.ok(Array.isArray(JSON.parse(read(f))), `${f} must be a JSON array of docs/notes paths`);
  assert.equal(r.days, DAYS);
});

test(`no stale note: every docs/notes file is cited by a live file, younger than ${DAYS} days, or in ${UNCITED_ALLOW}`, () => {
  clockOnly(r.stale.map(name),
    `uncited past the window — cite it from the doc, skill, tool or test that uses it, or archive it: node tools/docs/knowledge-gc.mjs --apply`);
});

test("hunt, survey, design-pass and audit notes are refused at any age unless cited", () => {
  assert.deepEqual(r.refused.map(name), [],
    `${REFUSED_PREFIX} names are narratives: their ranked table belongs in an issue or the PR body (archive with knowledge-gc.mjs --apply)`);
});

test(`a note is at most ${SIZE_CAP / 1024} KB unless ${SIZE_ALLOW} names it`, () => {
  assert.deepEqual(r.oversize.map((n) => `${n.file} (${(n.bytes / 1024).toFixed(0)} KB)`), [],
    "split the ledger by year or move the raw data under artifacts/; the allow-list is for the grandfathered set only");
});

test("a Re-measure-by date in the past fails: re-measure, or archive the note", () => {
  clockOnly(r.overdue.map((n) => `${n.file} (Re-measure-by: ${n.remeasure})`),
    `the measured fact is older than its own expiry, judged against ${asOf.source} — re-measure and move the date, or archive`);
});

test(`a Re-measure-by date within ${REMEASURE_WARN_DAYS} days warns (never fails)`, () => {
  const overdue = new Set(r.overdue.map((n) => n.file));
  assert.deepEqual(r.remeasureSoon.filter((n) => overdue.has(n.file)).map((n) => n.file), [], "a note is overdue or warned, never both");
  for (const n of r.remeasureSoon)
    console.warn(`::warning::${n.file} (Re-measure-by: ${n.remeasure}) — expires within ${REMEASURE_WARN_DAYS} days of ${asOf.asOf}; re-measure and move the date, or archive`);
});

test("remeasureAsOf()/commitDay(): the deploy base's UTC committer day, else the wall clock (fixed dates)", () => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args]); return "1764806399\n"; }; // 2025-12-03T23:59:59Z
  assert.equal(commitDay("abc123", { run }), "2025-12-03", "UTC, not the committer's own zone");
  assert.deepEqual(calls[0], ["git", "show", "-s", "--format=%ct", "abc123"]);
  assert.equal(commitDay("abc123", { run: () => { throw new Error("bad object"); } }), null);
  assert.equal(commitDay("abc123", { run: () => "\n" }), null);
  assert.equal(commitDay(null), null);
  const head = commitDay("HEAD");
  assert.equal(new Date(`${head}T00:00:00Z`).toISOString().slice(0, 10), head, "reads a real commit's day");
  assert.deepEqual(remeasureAsOf({ baseSha: "deadbeefcafe", today: "2026-12-04", day: () => "2026-12-03" }),
    { asOf: "2026-12-03", source: "deploy base deadbeef committed 2026-12-03" }, "the base wins over a later wall clock");
  assert.equal(remeasureAsOf({ baseSha: null, today: "2026-12-04", day: () => "2026-12-03" }).asOf, "2026-12-04", "no base: the wall clock");
  assert.equal(remeasureAsOf({ baseSha: "x", today: "2026-12-04", day: () => null }).asOf, "2026-12-04", "unreadable base: the wall clock");
});

test("scan() remeasureAsOf: overdue only once the as-of day passes the date; soon inside the warning window (fixed dates)", () => {
  const note = r.notes.find((n) => n.remeasure && !n.dir);
  assert.ok(note, "a note with a Re-measure-by line to test with");
  const at = (offsetDays) => new Date(Date.parse(note.remeasure) + offsetDays * 864e5).toISOString().slice(0, 10);
  const run = (asOfDay, today = "2099-01-01") => {
    const s = scan({ today, files: [note.file], corpus: note.base, sizeAllow: [], uncitedAllow: [], remeasureAsOf: asOfDay });
    return { overdue: s.overdue.map((n) => n.file), soon: s.remeasureSoon.map((n) => n.file), asOf: s.remeasureAsOf };
  };
  assert.deepEqual(run(at(0)), { overdue: [], soon: [note.file], asOf: at(0) }, "on the date: not overdue, warned; a later wall clock is ignored");
  assert.deepEqual(run(at(-REMEASURE_WARN_DAYS)), { overdue: [], soon: [note.file], asOf: at(-REMEASURE_WARN_DAYS) }, `the window opens ${REMEASURE_WARN_DAYS} days ahead`);
  assert.deepEqual(run(at(-REMEASURE_WARN_DAYS - 1)).soon, [], "before the window: silent");
  assert.deepEqual(run(at(1)), { overdue: [note.file], soon: [], asOf: at(1) }, "the day after: overdue (nothing widened)");
  const s = scan({ today: at(1), files: [note.file], corpus: note.base, sizeAllow: [], uncitedAllow: [] });
  assert.deepEqual(s.overdue.map((n) => n.file), [note.file], "remeasureAsOf defaults to today");
});

test(`a note dated from ${KIND_REQUIRED_FROM} carries a Kind: line (measurement|incident|design|how-to|decision)`, () => {
  assert.deepEqual(r.missingKind.map((n) => n.file), [],
    "add a header line `Kind: <kind> · Re-measure-by: YYYY-MM-DD` under the title");
});

test("the allow-lists only shrink: an entry that is cited, pinned, under the cap or gone must be removed", () => {
  assert.deepEqual(r.allowStale.uncited, [], `${UNCITED_ALLOW}: these entries are cited now (or no longer exist) — drop them`);
  assert.deepEqual(r.allowStale.size, [], `${SIZE_ALLOW}: these entries are under ${SIZE_CAP / 1024} KB now (or no longer exist) — drop them`);
  const dup = (xs) => xs.filter((x, i) => xs.indexOf(x) !== i);
  assert.deepEqual(dup(JSON.parse(read(UNCITED_ALLOW))), []);
  assert.deepEqual(dup(JSON.parse(read(SIZE_ALLOW))), []);
});

test(`${INDEX} is hand prose: the notes table is built (knowledge-gc.mjs --index → artifacts/), never committed`, () => {
  // A committed table sorted newest-first with a live count made every note-adding PR conflict with every
  // other, and a merge that skipped the regen left the tip red (issue #5347). Each row now reads the note's
  // own header lines, so nothing shared changes when a note lands.
  assert.equal(indexHasGeneratedBlock(read(INDEX)), false, `${INDEX} carries a <!-- gen:notes --> block again`);
  assert.equal(files.includes("artifacts/NOTES-TABLE.md"), false, "the built notes table is tracked");
});

test("every live note renders one table row from its own header lines", () => {
  const table = renderIndexBlock(r.notes);
  for (const n of r.notes) assert.ok(table.includes(`](../docs/notes/${n.base})`), `${n.file} has no row`);
  for (const n of r.notes) if (n.summary) assert.ok(n.summary.length >= 12, `${n.file}: a Summary: line says what the note records`);
});

// ---------------------------------------------------------------------------
// docs/DECISIONS.md — the D-NNN ledger

// E1 (#13426): D-001 up to LAST_NUMBERED (92) are the frozen numbered block; every later row is `D-#<issue>` (a second decision on one
// issue: `D-#<issue>b`, `c`…). An issue number cannot collide, so parallel PRs append rows that union on a sync.
test("every decision id cited anywhere exists in docs/DECISIONS.md, ids are unique, new rows are D-#<issue>, and each row's related files exist", () => {
  const ledger = read("docs/DECISIONS.md");
  // The sixth column is RELATED FILES, not "cited by": it was named "cited by" while
  // 23 of 30 rows listed files that never mention their id (audit W27, 2026-11-09).
  // Existence is what is checked; the header keeps the name honest.
  assert.match(ledger, /^\| id \| date \| words \| scope \| via \| related files \| superseded by \|$/m, "the ledger header names the sixth column `related files`");
  const ROW = /^\| (D-(?:\d{3}|#\d+[a-z]?)) \|/;
  const rows = ledger.split("\n").filter((l) => /^\| D-/.test(l));
  const malformed = rows.filter((l) => !ROW.test(l)).map((l) => l.slice(0, 24));
  assert.deepEqual(malformed, [], `an id is D-NNN (frozen, up to D-${String(LAST_NUMBERED).padStart(3, "0")}) or D-#<issue>[b-z]`);
  const ids = rows.map((l) => ROW.exec(l)[1]);
  assert.ok(ids.length >= 1, "the ledger holds no rows");
  const numbered = ids.filter((id) => /^D-\d{3}$/.test(id));
  assert.deepEqual(numbered, numbered.map((_, i) => `D-${String(i + 1).padStart(3, "0")}`), "the numbered block is D-001… in order with no gap; never renumber");
  const late = numbered.filter((id) => Number(id.slice(2)) > LAST_NUMBERED);
  assert.deepEqual(late, [], `numbered ids stop at D-${String(LAST_NUMBERED).padStart(3, "0")}: a new row takes D-#<issue> (the PR's issue, or the PR number with no issue)`);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(dup, [], "ids are unique (a second decision on one issue is D-#<issue>b)");
  const have = new Set(ids);
  const tracks = new Set(files);
  for (const l of rows) {
    const cells = l.split("|").slice(1, -1).map((c) => c.trim());
    assert.equal(cells.length, 7, `${cells[0]}: seven columns (id | date | words | scope | via | related files | superseded by)`);
    for (const tok of cells[5].split(",").map((s) => s.trim()).filter((s) => /^[\w.-]+\/[\w./-]+$/.test(s)))
      assert.ok(tracks.has(tok), `${cells[0]} cites ${tok}, which is not a tracked file`);
    for (const m of cells[6].matchAll(DECISION_ID)) assert.ok(have.has(m[0]), `${cells[0]} is superseded by ${m[0]}, which has no row`);
  }
  const missing = [];
  for (const f of files) {
    if (f === "docs/DECISIONS.md" || !/\.(?:md|mdc|mjs|cjs|js|sh|py|json|ya?ml|html|css)$/.test(f) || /^node_modules\//.test(f)) continue;
    let text; try { text = read(f); } catch { continue; }
    for (const m of text.matchAll(DECISION_ID)) if (!have.has(m[0])) missing.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual([...new Set(missing)], [], "a decision id is cited that the ledger does not hold");
});

/** One line per one-way link: a row whose text says it supersedes or amends D-X, while D-X's `superseded by` cell does
 *  not name it, or while its own cell names D-X (the arrow reversed). Pure. */
function oneWayLinks(ledger) {
  const rows = new Map(ledger.split("\n").filter((l) => /^\| D-/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim())).map((c) => [c[0], c]));
  const idsIn = (s) => (s || "").match(DECISION_ID) || [];
  const ID = "D-(?:\\d{3}|#\\d+[a-z]?)";
  const CLAIM = new RegExp(`\\b(?:supersedes|amends)\\s+(${ID}(?:(?:,\\s*(?:and\\s+)?|\\s+and\\s+)${ID})*)`, "gi");
  const bad = [];
  for (const [id, c] of rows) for (const m of c[3].matchAll(CLAIM)) for (const old of idsIn(m[1])) {
    if (!idsIn(rows.get(old)?.[6]).includes(id)) bad.push(`${id} replaces ${old}, whose \`superseded by\` does not name it`);
    if (idsIn(c[6]).includes(old)) bad.push(`${id} replaces ${old} but says it is superseded by it`);
  }
  return bad;
}

test("a decision row that supersedes or amends D-X is named in D-X's `superseded by` cell, never the reverse (#15366)", () => {
  const row = (id, scope, by) => `| ${id} | d | w | ${scope} | v | f | ${by} |`;
  assert.deepEqual(oneWayLinks([row("D-001", "a", "D-#13836 (in part: x)"), row("D-002", "b", "D-#13836"), row("D-#13836", "Supersedes D-001 and D-002's cap", "—")].join("\n")), []);
  assert.deepEqual(oneWayLinks([row("D-001", "a", "—"), row("D-#13836", "amends D-001's cap", "D-001")].join("\n")), [
    "D-#13836 replaces D-001, whose `superseded by` does not name it", "D-#13836 replaces D-001 but says it is superseded by it"]);
  assert.deepEqual(oneWayLinks(read("docs/DECISIONS.md")), [], "name the new row in the old row's `superseded by` cell, as `D-#<issue> (in part: …)` when some of it stands");
});

// ---------------------------------------------------------------------------
// The pure core, on fixtures with a pinned clock

test("header() reads Kind:, Re-measure-by:, Summary:, the H1 and the Supersedes pin from the first lines", () => {
  const h = (kind, remeasure, summary, pinned, superseded = false) => ({ kind, remeasure, summary, h1: "T", pinned, superseded });
  assert.deepEqual(header("# T\n\nKind: measurement · Re-measure-by: 2026-12-01\n"), h("measurement", "2026-12-01", null, false));
  assert.deepEqual(header("# T\n**Kind:** how-to\n\nSupersedes: [x](X.md)\n"), h("how-to", null, null, true));
  assert.deepEqual(header("# T\nno header\n"), h(null, null, null, false));
  assert.deepEqual(header("# T\n\nSummary: what it records\n\nSuperseded by: [y](Y.md)\n"), h(null, null, "what it records", true, true));
});

test("renderIndexBlock(): Summary: wins over the H1, newest first, flags uncited/superseded, escapes pipes", () => {
  const row = (base, o) => ({ base, dated: true, date: base.slice(-13, -3), cited: true, pinned: false, superseded: false, kind: "design", remeasure: null, summary: null, h1: base, ...o });
  const t = renderIndexBlock([row("A-2026-01-01.md", { h1: "Old | title" }), row("B-2026-02-01.md", { summary: "Hand summary", cited: false, pinned: true, superseded: true })]);
  const lines = t.split("\n");
  assert.equal(lines[0], "# docs/notes — 2 live notes");
  assert.deepEqual(lines.filter((l) => l.startsWith("| [")), [
    "| [B-2026-02-01.md](../docs/notes/B-2026-02-01.md) | design | — | 2026-02-01 (uncited, pinned, superseded) | Hand summary |",
    "| [A-2026-01-01.md](../docs/notes/A-2026-01-01.md) | design | — | 2026-01-01 | Old \\| title |",
  ], "newest first; Summary: over the H1; flags; pipes escaped");
});

test("scan() with a pinned clock: uncited past the window is stale, a citation or the allow-list clears it, a refused prefix ignores age", () => {
  const note = r.notes.find((n) => !REFUSED_PREFIX.test(n.base) && /\d{4}-\d{2}-\d{2}/.test(n.base));
  assert.ok(note, "a dated note to test with");
  const far = "2099-01-01";
  const alone = scan({ today: far, files: [note.file], corpus: "", sizeAllow: [], uncitedAllow: [] });
  assert.deepEqual(alone.stale.map((n) => n.file), [note.file]);
  assert.deepEqual(scan({ today: far, files: [note.file], corpus: `see ${note.base}`, sizeAllow: [], uncitedAllow: [] }).stale, []);
  assert.deepEqual(scan({ today: far, files: [note.file], corpus: "", sizeAllow: [], uncitedAllow: [note.file] }).stale, []);
  assert.deepEqual(scan({ today: note.date, files: [note.file], corpus: "", sizeAllow: [], uncitedAllow: [] }).stale, [], "inside the window is not stale");
  const hunt = r.notes.find((n) => REFUSED_PREFIX.test(n.base));
  if (hunt) {
    assert.deepEqual(scan({ today: hunt.date, files: [hunt.file], corpus: "", sizeAllow: [], uncitedAllow: [] }).refused.map((n) => n.file), [hunt.file]);
    assert.deepEqual(scan({ today: hunt.date, files: [hunt.file], corpus: hunt.base, sizeAllow: [], uncitedAllow: [] }).refused, []);
  }
  assert.deepEqual(scan({ today: far, files: [note.file], corpus: note.base, sizeAllow: [], uncitedAllow: [note.file] }).allowStale.uncited, [note.file], "a cited allow-list entry is reported for removal");
});

// The scanner resolves its root from its own path, so a copy inside a fixture repo scans that repo.
const FIXTURE_FILES = ["tools/docs/knowledge-gc.mjs", "tools/lib/is-main.mjs", "tools/lib/cli-args.mjs"];
const scannerIn = (dir) => import(pathToFileURL(path.join(dir, FIXTURE_FILES[0])).href);
// Built from parts so docs-integrity's path scan does not read them as real files.
const NOTES = ["docs", "notes"].join("/"), UNDATED = `${NOTES}/UNDATED.md`, BATCH = `${NOTES}/batch-2026-12-01`;

test("fixture repo: a batch directory is sized by its files; an undated note takes its oldest commit in a full clone, 1970 in a shallow one (#15572)", async () => {
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(ROOT, "artifacts", "kgc-fixture-"));
  const keep = [process.env.GIT_COMMITTER_DATE, process.env.GIT_AUTHOR_DATE];
  const setDate = (c, a) => {
    if (c === undefined) delete process.env.GIT_COMMITTER_DATE; else process.env.GIT_COMMITTER_DATE = c;
    if (a === undefined) delete process.env.GIT_AUTHOR_DATE; else process.env.GIT_AUTHOR_DATE = a;
  };
  try {
    const full = path.join(tmp, "full"), shallow = path.join(tmp, "shallow");
    fs.mkdirSync(full);
    const git = initRepo(full, { branch: "main" });
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(full, rel)), { recursive: true }); fs.writeFileSync(path.join(full, rel), text); };
    for (const f of FIXTURE_FILES) put(f, read(f));
    const commit = (day, msg) => { setDate(`${day}T12:00:00Z`, `${day}T12:00:00Z`); git("add", "-A"); git("commit", "-q", "-m", msg); };
    put(UNDATED, "# undated\n");
    const half = "x".repeat(SIZE_CAP / 2 + 1);
    put(`${BATCH}/a.md`, half);
    commit("2026-12-01", "add");
    put(UNDATED, "# undated\n\nlink repointed\n");
    put(`${BATCH}/data.json`, half);
    commit("2026-12-20", "touch");
    git("clone", "-q", "--depth", "1", pathToFileURL(full).href, shallow);

    const gc = await scannerIn(full);
    const at = (allow) => gc.scan({ today: "2026-12-21", corpus: "", sizeAllow: allow, uncitedAllow: [] });
    const row = at([]).notes.find((n) => n.dir);
    assert.equal(row.bytes, 2 * half.length, "every file under the directory counts, not only the .md ones");
    assert.deepEqual(at([]).oversize.map((n) => n.file), [BATCH], "no single file is over the cap; the batch is");
    assert.deepEqual(at([BATCH]).oversize, [], "the allow-list names the directory");
    assert.deepEqual(at([BATCH]).allowStale.size, [], "and the entry is still needed");

    assert.equal(gc.dateOf(UNDATED), "2026-12-01", "full clone: the oldest commit, not the last");
    const sh = await scannerIn(shallow);
    assert.equal(sh.dateOf(UNDATED), "1970-01-01", "shallow clone: the date is unknown");
    const stale = (m) => m.scan({ today: "2026-12-10", days: GC_DAYS, corpus: "", sizeAllow: [], uncitedAllow: [] }).stale.map((n) => n.file);
    assert.deepEqual(stale(gc), [], "full history: the new note keeps its grace period");
    assert.deepEqual(stale(sh), [UNDATED], "why knowledge-gc.yml checks out fetch-depth: 0");
  } finally {
    setDate(...keep);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a changelog line is not a citation (#15572)", () => {
  assert.equal(citerCorpus(["CHANGELOG.md"]), "");
  assert.notEqual(citerCorpus(["AGENTS.md"]), "", "a live doc still is");
});

test("demoteArchiveLinks() turns a live doc's link into archive into plain text and leaves other links alone", () => {
  // Fixture paths are concatenated so docs-integrity's path scan does not read them as real files.
  const D = "docs/", bare = `${D}archive/notes/N.md`;
  const out = demoteArchiveLinks(`see [the plan](../archive/plans/P.md) and [live](../TESTING.md) and \`${bare}\``, `${D}plans`);
  assert.equal(out, "see the plan (`P.md`, archived) and [live](../TESTING.md) and `N.md (archived)`");
  assert.equal(demoteArchiveLinks("[`P.md`](../archive/plans/P.md)", `${D}plans`), "`P.md` (archived)");
  assert.ok(liveDocNoArchive(`${D}plans/x.md`) && liveDocNoArchive(`${D}TESTING.md`));
  assert.ok(!liveDocNoArchive(`${D}notes/x.md`) && !liveDocNoArchive(`${D}README.md`) && !liveDocNoArchive(`${D}NOTES-INDEX.md`) && !liveDocNoArchive("AGENTS.md"));
});

// ---------------------------------------------------------------------------
// No date bombs (2026-11-25): the clock-only checks warn on the tip, fail on a diff in the notes tree

test("ageGate(): advisory on the tip, strict on a diff that touches docs/notes/ or cannot be read, advisory otherwise", () => {
  const note = r.notes.find((n) => !n.dir).file;
  const batch = r.notes.find((n) => n.dir);
  const archived = note.replace(/^docs\//, "docs/archive/");
  assert.equal(ageGate({ advisory: true, changed: [note] }).strict, false, "the tip warns even when its last merge touched a note");
  assert.equal(ageGate({ changed: [note] }).strict, true, "adding or editing a note");
  assert.equal(ageGate({ changed: [archived, note] }).strict, true, "archiving one (a rename names both ends)");
  if (batch) assert.equal(ageGate({ changed: [batch.head] }).strict, true, "a batch directory");
  assert.equal(ageGate({ changed: null }).strict, true, "no deploy base: fail as before");
  assert.equal(ageGate({ changed: [] }).strict, false, "the deploy tip itself (empty diff)");
  assert.equal(ageGate({ changed: ["js/core/log.js", "docs/PHYSICS.md", UNCITED_ALLOW] }).strict, false, "a diff outside docs/notes/");
  assert.equal(ageGate().strict, true, "no arguments: strict");
});

test("mergeAwareBase(): while the deploy tip is being merged in, only the branch's own notes make the gate strict (#15872)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-merge-base-"));
  try {
    const git = initRepo(dir, { branch: "deploy" });
    const put = (file) => { fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), `${file}\n`); };
    const commit = (file) => { put(file); git("add", "-A"); git("commit", "-q", "-m", file); };
    const verdict = () => {
      const plain = resolveDeployBase("deploy", { cwd: dir });
      const base = mergeAwareBase(plain, { cwd: dir });
      return { plain, base, gate: ageGate({ changed: changedWithUntracked(base.sha, { cwd: dir }) }) };
    };
    const note = (side) => `docs/notes/${side}-2026-12-01.md`;
    commit("seed.txt");
    git("checkout", "-q", "-b", "code");
    commit("code.txt");
    git("checkout", "-q", "-b", "noted", "deploy");
    commit(note("OURS"));
    git("checkout", "-q", "-b", "other", "deploy");
    commit(note("OTHER"));
    git("checkout", "-q", "deploy");
    commit(note("TIP"));
    const tip = git("rev-parse", "HEAD");

    git("checkout", "-q", "code");
    let v = verdict();
    assert.deepEqual(v.base, v.plain, "no merge in progress: the plain base");
    git("merge", "-q", "--no-commit", "--no-ff", "deploy");
    v = verdict();
    assert.equal(ageGate({ changed: changedWithUntracked(v.plain.sha, { cwd: dir }) }).strict, true, "the plain base blames the tip's note on the branch");
    assert.equal(v.base.sha, tip);
    assert.equal(v.gate.strict, false, v.gate.reason);
    git("merge", "--abort");

    git("checkout", "-q", "noted");
    git("merge", "-q", "--no-commit", "--no-ff", "deploy");
    v = verdict();
    assert.equal(v.gate.strict, true, "the branch adds a note of its own");
    assert.match(v.gate.reason, /OURS/);
    assert.doesNotMatch(v.gate.reason, /TIP/);
    git("merge", "--abort");

    git("checkout", "-q", "code");
    git("merge", "-q", "--no-commit", "--no-ff", "other");
    v = verdict();
    assert.deepEqual(v.base, v.plain, "merging a branch the deploy ref does not contain: the plain base");
    assert.equal(v.gate.strict, true, "that branch's note is this diff's");
    assert.equal(mergeAwareBase(null), null, "no deploy base stays unreadable");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ci.yml sets APEX_NOTES_AGE_ADVISORY on all four tooling shards, on the deploy branch off pull requests only; nothing bakes it in", () => {
  assert.equal(AGE_ADVISORY_ENV, "APEX_NOTES_AGE_ADVISORY");
  const ci = parseYAML(read(".github/workflows/ci.yml"));
  const shards = Object.values(ci.jobs).flatMap((j) => j.steps || []).filter((st) => /^Tooling-fast shard [1234]\/4$/.test(st.name || ""));
  assert.equal(shards.length, 4);
  for (const st of shards) assert.equal(st.env?.[AGE_ADVISORY_ENV], "${{ github.event_name != 'pull_request' && github.ref_name == 'claude/f1-game-project-26h3ng' && '1' || '' }}",
    `${st.name}: off pull requests, on the deploy branch only (a Pages workflow_call inherits its caller's ref; a bot/* branch's dispatch run stays strict)`);
  for (const f of ["package.json", "tools/ci/tooling-fast.mjs", ".githooks/pre-commit"]) if (files.includes(f))
    assert.equal(read(f).split(AGE_ADVISORY_ENV).length, 1, `${f} must not set it: a PR's own diff decides`);
});

test(`knowledge-gc.yml runs nightly at GC_DAYS (${GC_DAYS}), before the ${DAYS}-day window, and opens its PR with \`land\``, () => {
  assert.ok(GC_DAYS > 0 && GC_DAYS <= DAYS - 2, "at least two nights of slack before a note can go stale");
  const wf = parseYAML(read(".github/workflows/knowledge-gc.yml"));
  const cron = wf.on.schedule.map((x) => x.cron);
  assert.equal(cron.length, 1);
  assert.deepEqual(cron[0].split(" ").slice(2), ["*", "*", "*"], "nightly: every day of every month and week");
  assert.equal(wf.on.workflow_dispatch.inputs.days.default, String(GC_DAYS), "the dispatch default is GC_DAYS");
  const steps = wf.jobs.gc.steps;
  const gc = steps.find((st) => st.id === "gc");
  assert.equal(gc.env.DAYS, `\${{ inputs.days || '${GC_DAYS}' }}`, "the schedule's days is GC_DAYS");
  const lines = (run) => String(run).split("\n").map((l) => l.trim());
  assert.equal(lines(gc.run).find((l) => l.startsWith("node tools/docs/knowledge-gc.mjs")), 'node tools/docs/knowledge-gc.mjs --apply "--days=$DAYS" | tee gc.log');
  assert.deepEqual(lines(gc.run).filter((l) => l.startsWith("git") && l.includes(" push ")).map((l) => l.split(" ").pop()), ['"$GC_BRANCH"'], "the one push is the gc branch, never the deploy branch");
  // #9370: the gh-only skip check runs first; the checkout and npm ci wait on it.
  assert.equal(steps[0].id, "open", "the open-gc-PR check is step one: it needs only gh");
  for (const uses of ["actions/checkout@", "./.github/actions/setup-apex"])
    assert.equal(steps.find((st) => String(st.uses || "").startsWith(uses)).if, "steps.open.outputs.n == '0'", `${uses} runs only when no gc PR is open`);
  assert.equal(gc.if, "steps.open.outputs.n == '0'");
  assert.equal(steps.find((st) => String(st.uses || "").startsWith("actions/checkout@")).with["fetch-depth"], 0, "full history: a shallow clone dates an undated note 1970 and archives it at once");
  const open = steps.find((st) => String(st.uses || "").startsWith("./.github/actions/open-bot-pr"));
  assert.equal(open.with.labels, "land", "the bot PR carries `land`");
  const action = parseYAML(read(".github/actions/open-bot-pr/action.yml"));
  assert.equal(action.inputs.labels.default, "");
  assert.equal(lines(action.runs.steps[0].run).find((l) => l.startsWith('GH_TOKEN="$tok" gh pr edit')),
    'GH_TOKEN="$tok" gh pr edit "$pr_url" --repo "$GITHUB_REPOSITORY" --add-label "$LABELS" \\', "open-bot-pr applies the labels input");
});

test("--days takes N or =N and refuses a non-integer instead of reading NaN (#11538 m3a)", () => {
  assert.equal(parseGcArgs([]).days, DAYS);
  assert.equal(parseGcArgs(["--days", "5"]).days, 5);
  assert.equal(parseGcArgs(["--apply", "--days=5"]).days, 5);
  for (const bad of [["--days", "abc"], ["--days=abc"], ["--days=1.5"], ["--days"]]) {
    assert.throws(() => parseGcArgs(bad), /--days/, bad.join(" "));
  }
  assert.throws(() => parseGcArgs(["--dayz=5"]), /unknown flag/);
  const r = spawnSync(process.execPath, ["tools/docs/knowledge-gc.mjs", "--days", "abc"], { cwd: ROOT, encoding: "utf8", timeout: 30000 });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /--days/);
});
