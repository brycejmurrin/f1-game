// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
/* tolerance-diff.test.mjs — tools/check/tolerance-diff.mjs (#1685, #13426): a PR that loosens a test tolerance or
 * drops an assertion fails, with or without production changes, unless tests/data/tolerance-exceptions.json names it.
 * Fixture diffs, pure node, < 0.3 s. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { check, loosenings, parseDiff, loadExceptions, dataKeyBound, normLine, declaredNames, deadSubjects } from "../../tools/check/tolerance-diff.mjs";
import { ROOT } from "../helpers/root.mjs";



// One production hunk every fixture diff carries (the check only runs when production code changed).
const PROD_HUNK = ["diff --git a/js/game.js b/js/game.js", "--- a/js/game.js", "+++ b/js/game.js", "@@ -5 +5 @@", "-let a = 1;", "+let a = 2;"];
const diff = (testFile, removed, added, { prod = true } = {}) => [
  `diff --git a/${testFile} b/${testFile}`, `--- a/${testFile}`, `+++ b/${testFile}`, "@@ -10 +10 @@",
  `-${removed}`, `+${added}`,
  ...(prod ? PROD_HUNK : []),
].join("\n");

test("a widened toBeCloseTo next to a production change fails", () => {
  const r = check(diff("tests/specs/physics-fixes.spec.js", "expect(x).toBeCloseTo(1.5, 3);", "expect(x).toBeCloseTo(1.5, 1);"));
  assert.equal(r.fail, true);
  assert.deepEqual(r.findings.map((f) => [f.rule, f.from, f.to]), [["toBeCloseTo digits", 3, 1]]);
  assert.deepEqual(r.production, ["js/game.js"]);
});

test("tightening, an unrelated edit and a loop bound are not findings", () => {
  assert.equal(check(diff("tests/unit/ratchets.test.mjs", "expect(x).toBeCloseTo(1.5, 1);", "expect(x).toBeCloseTo(1.5, 3);")).findings.length, 0);
  assert.equal(check(diff("tests/unit/ratchets.test.mjs", "assert.ok(err < 0.5);", "assert.ok(err < 0.25);")).findings.length, 0);
  assert.equal(check(diff("tests/unit/ratchets.test.mjs", "for (let i = 0; i < 5; i++) run(i);", "for (let i = 0; i < 9; i++) run(i);")).findings.length, 0);
  // masked text differs: a different assertion, not a loosened one
  assert.equal(check(diff("tests/unit/ratchets.test.mjs", "assert.ok(a < 1);", "assert.ok(b < 9);")).findings.length, 0);
});

test("each bound direction: upper raised, lower dropped, a named tolerance grown", () => {
  const rule = (a, b) => loosenings(a, b).map((f) => f.rule);
  assert.deepEqual(rule("assert.ok(Math.abs(a - b) < 0.5);", "assert.ok(Math.abs(a - b) < 2);"), ["upper bound"]);
  assert.deepEqual(rule("expect(n).toBeLessThanOrEqual(10);", "expect(n).toBeLessThanOrEqual(12);"), ["upper bound"]);
  assert.deepEqual(rule("expect(n).toBeGreaterThan(5);", "expect(n).toBeGreaterThan(1);"), ["lower bound"]);
  assert.deepEqual(rule("assert.ok(v >= 30);", "assert.ok(v >= 20);"), ["lower bound"]);
  assert.deepEqual(rule("const TOL = 0.01; assert.ok(x);", "const TOL = 0.5; assert.ok(x);"), ["named tolerance"]);
  assert.deepEqual(rule("assert.ok(v <= 3);", "assert.ok(v <= 1);"), [], "a tighter upper bound");
  // an arrow body is not a >= bound
  assert.deepEqual(rule("expect(f(x => 5)).toBe(1);", "expect(f(x => 2)).toBe(1);"), []);
});

// #13426: a test-only car passed its own CI, then turned the merge train red once folded beside a js/ car.
test("a test-only diff fails like a folded one; production is still reported", () => {
  const d = diff("tests/unit/ratchets.test.mjs", "expect(x).toBeCloseTo(1, 4);", "expect(x).toBeCloseTo(1, 2);", { prod: false });
  assert.deepEqual([check(d).fail, check(d).findings.length, check(d).production.length], [true, 1, 0]);
  const tight = diff("tests/unit/ratchets.test.mjs", "expect(x).toBeCloseTo(1, 2);", "expect(x).toBeCloseTo(1, 4);", { prod: false });
  assert.equal(check(tight).fail, false, "a test-only tightening stays green");
});

// Replays of two named train-red cars' own test-only hunks, verbatim (#13426): each passed its PR CI, then failed
// the folded train beside a js/ car. #13365 swapped four source regexes for one mini-dom drive (net -3); #13346
// moved three `liveTracks` reads into a two-assertion helper (net -1).
const carDiff = (file, hunks) => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`,
  ...hunks.flatMap(([at, rem, add]) => [`@@ ${at} @@`, ...rem.map((l) => `-${l}`), ...add.map((l) => `+${l}`)])].join("\n");
// `A` keeps the removed source-pin lines out of this file's own pin count (they are fixture text, not asserts).
const A = "assert";
const SCAN_RM = ["    expect(await liveTracks(page)).toBe(0);"], SCAN_ADD = ["    await expectCameraStopped(page);"];
const CARS = [
  ["#13365 (UI regex guards -> mini-dom drives)", carDiff("tests/unit/steer-presets.test.mjs", [["-491,4 +491,7", [
    String.raw`  ${A}.match(SRC, /\["custom", "CUSTOM", true\]/);`,
    String.raw`  ${A}.match(SRC, /return "custom"/);`,
    String.raw`  ${A}.match(SRC, /n === "custom" \|\| LINE_LEVELS\[n\] == null/);`,
    String.raw`  ${A}.doesNotMatch(SRC, /rl === 0 \? "off" : rl >= 5 \? "full" : "corner"/);`,
  ], [
    "  const { $, move, apply } = bootTuning({}, { steerSchema: 5, raceLine: 0 });",
    "  apply();",
    "  for (const notch of [-1, -3, -5]) {",
    '    move("pm-line", notch);',
    "    apply();",
    '    assert.equal($("pm-linemode").painted, "custom", `PUSH notch ${notch} paints CUSTOM on the LINE STEERING row`);',
    "  }",
  ]]]), 3],
  ["#13346 (camera tracks really stopped)", carDiff("tests/specs/multiplayer-scan-cancel.spec.js", [
    ["-56,0 +66,9", [], ["async function expectCameraStopped(page) {", "  const t = await page.evaluate(() => scanTracks());",
      '  expect(t.total, "getUserMedia handed out camera tracks").toBeGreaterThan(0);', '  expect(t.live, "every camera track stopped").toBe(0);', "}"]],
    ["-81 +99", SCAN_RM, SCAN_ADD], ["-92 +110", SCAN_RM, SCAN_ADD], ["-103 +121", SCAN_RM, SCAN_ADD],
  ]), 1],
];
for (const [name, d, n] of CARS) {
  test(`train-red car replay fails on its own CI: ${name}`, () => {
    const r = check(d, { readSource: () => "" });
    assert.deepEqual(r.production, [], "the car changed tests only");
    assert.equal(r.findings.filter((f) => f.removed).length, n, JSON.stringify(r.findings));
    assert.equal(r.fail, true, "the car's own CI must apply the rule the fold applies");
    const rows = r.findings.map((f) => ({ file: f.file, line: f.line, removed: true, reason: "replaced by a drive" }));
    assert.equal(check(d, { exceptions: rows, readSource: () => "" }).fail, false, "a removed:true row per assertion clears it");
  });
}

test("an excepted row passes; a stale (rotten) or reasonless row FAILS; an idle row is only listed", () => {
  const d = diff("tests/specs/physics-fixes.spec.js", "expect(x).toBeCloseTo(1.5, 3);", "expect(x).toBeCloseTo(1.5, 1);");
  const ok = check(d, { exceptions: [{ file: "tests/specs/physics-fixes.spec.js", line: "expect(x).toBeCloseTo(1.5, 1);", to: 1, reason: "sensor quantised to 0.1 by #1234" }] });
  assert.equal(ok.fail, false);
  assert.equal(ok.excepted.length, 1);
  assert.equal(ok.staleExceptions.length, 0);
  const noReason = check(d, { exceptions: [{ file: "tests/specs/physics-fixes.spec.js", line: "expect(x).toBeCloseTo(1.5, 1);", to: 1 }] });
  assert.equal(noReason.fail, true, "a row without a reason excuses nothing");
  assert.equal(noReason.staleExceptions.length, 1);
  const stale = check(d, { exceptions: [{ file: "tests/specs/steering.spec.js", line: "x", to: 1, reason: "r" }], readSource: () => null });
  assert.equal(stale.fail, true);
  assert.equal(stale.staleExceptions.length, 1);
  // a clean diff: a rotten row (file gone / text gone) still fails on its own; an idle row that is true of the tree passes
  const clean = diff("tests/unit/ratchets.test.mjs", "a", "b");
  const rotten = check(clean, { exceptions: [{ file: "tests/unit/ratchets.test.mjs", line: "ok(x < 9);", to: 9, reason: "r" }], readSource: () => "ok(x < 3);" });
  assert.equal(rotten.fail, true, "a row whose text left the file is stale and fails");
  assert.equal(rotten.staleExceptions.length, 1);
  assert.equal(check(clean, { exceptions: [{ file: ["tests/unit", "gone.test.mjs"].join("/"), line: "x", to: 1, reason: "r" }], readSource: () => null }).fail, true);
  const idle = check(clean, { exceptions: [{ file: "tests/unit/ratchets.test.mjs", line: "ok(x < 9);", to: 9, reason: "r" }], readSource: () => "  ok(x < 9); // a note\n" });
  assert.equal(idle.fail, false);
  assert.deepEqual([idle.staleExceptions.length, idle.idleExceptions.length], [0, 1]);
});

// #15589: a merged `removed` row stayed armed for any later identical line in its file.
test("a removed row expires: stale while its line is in the file and the diff does not use it; one of two identical lines may go", () => {
  const F = "tests/unit/gfx-backend-canary.test.mjs", LINE = 'assert.equal(ls.get("apex26.gfxBackend"), "three");';
  const row = { file: F, line: LINE, removed: true, reason: "deleted with its subject by #1" };
  const run = (text, src) => check(text, { exceptions: [row], readSource: () => src });
  const armed = run("", `test("another", () => {\n  ${LINE} // a note\n});\n`);
  assert.deepEqual([armed.fail, armed.staleExceptions], [true, [row]], "the row would excuse deleting the live line");
  const idle = run("", 'test("another", () => {});\n');
  assert.deepEqual([idle.fail, idle.idleExceptions], [false, [row]], "the line is gone: idle, not stale");
  const one = [`diff --git a/${F} b/${F}`, `--- a/${F}`, `+++ b/${F}`, "@@ -9 +8,0 @@", `-  ${LINE}`].join("\n");
  const twin = run(one, `  ${LINE}\n`);
  assert.deepEqual([twin.fail, twin.excepted.length, twin.staleExceptions.length], [false, 1, 0], "the diff uses the row; the other copy stays");
  assert.equal(check(one, { exceptions: [], readSource: () => `  ${LINE}\n` }).fail, true, "control: without the row the removal is a finding");
  // `kept` is the number of identical lines the PR leaves; without it the row above is stale once merged
  const idleRow = (kept, n) => check("", { exceptions: [{ ...row, kept }], readSource: () => `  ${LINE}\n`.repeat(n) }).staleExceptions.length;
  assert.deepEqual([idleRow(undefined, 0), idleRow(undefined, 1), idleRow(0, 1)], [0, 1, 1], "default 0");
  assert.deepEqual([idleRow(1, 0), idleRow(1, 1), idleRow(1, 2)], [0, 0, 1], "kept 1: one copy is the PR's own, a second is a new one");
  for (const kept of [-1, 1.5, "1", null, NaN]) {
    assert.equal(idleRow(kept, 0), 1, `kept ${kept} is refused`);
    const used = check(one, { exceptions: [{ ...row, kept }], readSource: () => `  ${LINE}\n` });
    assert.deepEqual([used.fail, used.excepted.length], [true, 0], `kept ${kept} excuses nothing`);
  }
});

// #16084 R5: a used row was never checked against the copies its `kept` promises.
test("a removed row with kept: N excuses only while N copies stay: deleting the last copy fails", () => {
  const F = "tests/unit/gen-agent-index-order.test.mjs", LINE = 'assert.equal(m.ab.text, fresh, "A lands first");';
  const one = [`diff --git a/${F} b/${F}`, `--- a/${F}`, `+++ b/${F}`, "@@ -9 +8,0 @@", `-  ${LINE}`].join("\n");
  const run = (kept, left) => {
    const r = check(one, { exceptions: [{ file: F, line: LINE, removed: true, kept, reason: "r" }], readSource: () => `  ${LINE} // a note\n`.repeat(left) });
    return [r.fail, r.findings.length, r.excepted.length];
  };
  assert.deepEqual(run(1, 0), [true, 1, 0], "kept 1, zero left: the assertion is gone and the row does not cover it");
  assert.deepEqual(run(2, 1), [true, 1, 0], "kept 2, one left");
  assert.deepEqual([run(1, 1), run(0, 0), run(undefined, 0)], [[false, 0, 1], [false, 0, 1], [false, 0, 1]], "the promised copies are there");
});
test("each live row with kept > 0 fails the deletion of every copy of its line", () => {
  const rows = loadExceptions().filter((e) => e.removed === true && e.kept > 0);
  for (const e of rows) {
    const src = fs.readFileSync(path.join(ROOT, e.file), "utf8").split("\n");
    const hit = src.filter((l) => normLine(l) === normLine(e.line));
    const d = [`diff --git a/${e.file} b/${e.file}`, `--- a/${e.file}`, `+++ b/${e.file}`, "@@ -9 +8,0 @@", ...hit.map((l) => `-${l}`)].join("\n");
    const r = check(d, { exceptions: [e], readSource: () => src.filter((l) => !hit.includes(l)).join("\n") });
    assert.deepEqual([r.fail, r.findings.length], [true, hit.length], `${e.file}: ${e.line}`);
  }
});

// #10271 member 1: a row is the WHOLE line plus the excused value, never a substring of a later widening.
test("a row excuses only its whole line and value: a later digit-append widening is a new finding, the old row stale", () => {
  const F = "tests/unit/ai-teammate-gap-pool-vm.test.mjs";
  const row = { file: F, line: "assert.ok(mean <= 1.5, `gap ${mean} % over 1.5`);", to: 1.5, reason: "Bryce decision A" };
  const widen = diff(F, "assert.ok(mean <= 1.5, `gap ${mean} % over 1.5`);", "assert.ok(mean <= 1.59, `gap ${mean} % over 1.5`);");
  const r = check(widen, { exceptions: [row], readSource: () => "assert.ok(mean <= 1.59, `gap ${mean} % over 1.5`);\n" });
  assert.equal(r.fail, true, "1.5 -> 1.59 is not excused by the 1.5 row");
  assert.deepEqual(r.findings.map((f) => [f.rule, f.from, f.to]), [["upper bound", 1.5, 1.59]]);
  assert.deepEqual(r.staleExceptions, [row], "the file holds only the widened line: the old row is rotten");
  // the shipped rows' own repros (#10271): each widening of an excused line stays a finding
  for (const [rem, add, to] of [["assert.ok(ref.wet < ref.dry * 1.03 && x,", "assert.ok(ref.wet < ref.dry * 1.039 && x,", 1.03],
    ["assert.ok(blocking < 239000, `b`);", "assert.ok(blocking < 2390000, `b`);", 239000]]) {
    assert.equal(check(diff(F, rem, add), { exceptions: [{ file: F, line: rem, to, reason: "r" }], readSource: () => add }).fail, true, add);
  }
  // the row still excuses its own edit; `to` must match, and a trailing note or `;` does not matter
  const ok = check(diff(F, "assert.ok(mean <= 1.4);", "assert.ok(mean <= 1.5); // decision A"),
    { exceptions: [{ file: F, line: "assert.ok(mean <= 1.5)", to: 1.5, reason: "r" }], readSource: () => "  assert.ok(mean <= 1.5); // decision A\n" });
  assert.deepEqual([ok.fail, ok.excepted.length, ok.staleExceptions.length], [false, 1, 0]);
  assert.equal(normLine("  assert.ok(a < 1); // note 2"), "assert.ok(a < 1)");
  const noTo = check("", { exceptions: [{ file: F, line: "assert.ok(mean <= 1.5)", reason: "r" }], readSource: () => "assert.ok(mean <= 1.5);" });
  assert.equal(noTo.staleExceptions.length, 1, "a row without `to` names no excused value: stale");
});

// #10271 member 2: shapes the same-mask number pairing never saw. Each loosening is red; its tightening control green.
const TF = ["tests/unit", "x.test.mjs"].join("/"); // a fixture name, not a real file
const multi = (file, rem, add, extra = []) => [`diff --git a/${file} b/${file}`, ...extra, `--- a/${file}`, `+++ b/${file}`, "@@ -1 +1 @@",
  ...rem.map((l) => `-${l}`), ...add.map((l) => `+${l}`), ...PROD_HUNK].join("\n");
const SHAPES = [
  ["(a) toBeLessThan -> toBeLessThanOrEqual, bound raised", TF, ["expect(x).toBeLessThan(5);"], ["expect(x).toBeLessThanOrEqual(50);"],
    ["expect(x).toBeLessThanOrEqual(50);"], ["expect(x).toBeLessThan(5);"]],
  ["(a) < -> <=, bound raised", TF, ["assert.ok(x < 5);"], ["assert.ok(x <= 50);"], ["assert.ok(x <= 50);"], ["assert.ok(x < 5);"]],
  ["(a) > -> >= alone", TF, ["assert.ok(v > 3, \"v\");"], ["assert.ok(v >= 3, \"v\");"], ["assert.ok(v >= 3, \"v\");"], ["assert.ok(v > 3, \"v\");"]],
  ["(b) an assertion deleted outright", TF, ["  run();", "  assert.ok(err < 0.01);"], ["  run();"], ["  run();"], ["  run();", "  assert.ok(err < 0.01);"]],
  ["(c) a tests/data budget raised", "tests/data/load-budget.json", ['  "maxMs": 16,'], ['  "maxMs": 60,'], ['  "maxMs": 60,'], ['  "maxMs": 16,']],
  ["(c) a tests/data floor lowered", ["tests/data", "x-budget.json"].join("/"), ['  "minFps": 50'], ['  "minFps": 30'], ['  "minFps": 30'], ['  "minFps": 50']],
];
for (const [name, file, rem, add, tRem, tAdd] of SHAPES) {
  test(`#10271 shape is red: ${name}; its tightening control is green`, () => {
    const loose = check(multi(file, rem, add), { readSource: () => add.join("\n") });
    assert.equal(loose.fail, true, JSON.stringify(loose.findings));
    assert.ok(loose.findings.length >= 1);
    const tight = check(multi(file, tRem, tAdd), { readSource: () => tAdd.join("\n") });
    assert.deepEqual(tight.findings, [], "tightening must stay green");
    assert.equal(tight.fail, false);
  });
}

test("#10271 removal is a NET drop: a moved assertion, a rewrite, a test file whose checks moved and a comment are not findings", () => {
  const none = (d) => check(d, { readSource: () => "" }).findings;
  const twoHunks = [`diff --git a/${TF} b/${TF}`, `--- a/${TF}`, `+++ b/${TF}`, "@@ -3 +2,0 @@", "-  assert.ok(err < 0.01);",
    "@@ -20,0 +20 @@", "+  assert.ok(err < 0.01);", ...PROD_HUNK].join("\n");
  assert.deepEqual(none(twoHunks), [], "moved to another hunk");
  assert.deepEqual(none(multi(TF, ["assert.equal(a, 1);", "assert.equal(b, 2);"], ["assert.deepEqual([a, b], [1, 2]);", "assert.ok(c);"])), [], "rewritten, none fewer");
  assert.deepEqual(none(multi(TF, ["  // assert.ok(old);", " * expect(x).toBe(1)"], [])), [], "a comment is not an assertion");
  const NEWF = ["tests/unit", "y.test.mjs"].join("/");
  const merged = [multi(TF, ["assert.ok(x);"], [], ["deleted file mode 100644"]), `diff --git a/${NEWF} b/${NEWF}`, "new file mode 100644",
    `--- /dev/null`, `+++ b/${NEWF}`, "@@ -0,0 +1 @@", "+assert.ok(x);"].join("\n");
  assert.deepEqual(none(merged), [], "a deleted test file whose assertion was re-added in another test file moved");
  const drop = check(multi(TF, ["assert.equal(a, 1);", "assert.equal(b, 2);"], ["assert.deepEqual(a, 1);"]), { readSource: () => "" });
  assert.deepEqual(drop.findings.map((f) => [f.rule, f.line]), [["assertion removed", "assert.equal(b, 2);"]], "two became one");
  const okRow = check(multi(TF, ["  assert.ok(gone());"], []), { exceptions: [{ file: TF, line: "assert.ok(gone());", removed: true, reason: "feature deleted" }], readSource: () => "" });
  assert.deepEqual([okRow.fail, okRow.excepted.length], [false, 1], "a removed:true row excuses the deletion");
});

test("#10271 data keys: budget words by whole word; golden, recorded and ratchet files are skipped", () => {
  assert.deepEqual(["maxMs", "longTaskMaxMs", "minKph", "floor", "tol", "budget_bytes", "vmax", "limiter", ["tests/unit", "a.test.mjs"].join("/"), "minMax"].map(dataKeyBound),
    ["up", "up", "down", "down", "abs", "up", null, null, null, null]);
  for (const f of ["tests/data/brake-target-golden.json", "tests/data/ratchets.json", "tests/data/tooling-fast-timings.json", "tests/data/corner-speed-refs.json"]) {
    assert.deepEqual(check(multi(f, ['  "maxMs": 16,'], ['  "maxMs": 60,'])).findings, [], f);
  }
  assert.deepEqual(check(multi("tests/data/load-budget.json", ['  "note": 16,'], ['  "note": 60,'])).findings, [], "not a budget key");
});

test("the shipped exception rows are not stale against the tree", () => {
  const r = check("", { exceptions: loadExceptions() });
  assert.deepEqual(r.staleExceptions, [], "delete rotten rows from tests/data/tolerance-exceptions.json");
});

// Every loosening shape the guard knows, seeded: removed lines -> added lines. Each must go red next to a
// production edit, and the same edit run backwards (a tightening) must stay green.
const BOUND_SRC = "const MAX_DRIFT = 2;\nassert.ok(drift <= MAX_DRIFT);\nconst MIN_GRIP = 0.8;\nexpect(grip).toBeGreaterThan(MIN_GRIP);\nconst LAPS = 3;\nfor (let i = 0; i < LAPS; i++) run(i);\n";
const SEEDS = [
  ["toBeCloseTo digits", ["expect(x).toBeCloseTo(1.5, 3);"], ["expect(x).toBeCloseTo(1.5, 1);"]],
  ["< raised", ["assert.ok(err < 0.5);"], ["assert.ok(err < 2);"]],
  ["<= raised", ["assert.ok(v <= 3);"], ["assert.ok(v <= 5);"]],
  ["toBeLessThan raised", ["expect(n).toBeLessThan(10);"], ["expect(n).toBeLessThan(12);"]],
  ["toBeLessThanOrEqual raised", ["expect(n).toBeLessThanOrEqual(10);"], ["expect(n).toBeLessThanOrEqual(12);"]],
  ["toBeGreaterThan lowered", ["expect(n).toBeGreaterThan(5);"], ["expect(n).toBeGreaterThan(1);"]],
  ["toBeGreaterThanOrEqual lowered", ["expect(n).toBeGreaterThanOrEqual(5);"], ["expect(n).toBeGreaterThanOrEqual(1);"]],
  [">= lowered", ["assert.ok(v >= 30);"], ["assert.ok(v >= 20);"]],
  ["named tolerance grown", ["const TOL = 0.01;"], ["const TOL = 0.5;"]],
  ["message edited on the same line", ['assert.ok(err < 0.01, "drift too big");'], ['assert.ok(err < 0.05, "drift within budget");']],
  ["comment inserted above", ["assert.ok(err < 0.01);"], ["// the new solver is noisier", "assert.ok(err < 0.05);"]],
  ["uppercase exponent", ["assert.ok(err < 1E-6);"], ["assert.ok(err < 1E-3);"]],
  ["leading-dot number", ["assert.ok(err < .01);"], ["assert.ok(err < .05);"]],
  ["literal-first upper bound", ["assert.ok(0.01 > err);"], ["assert.ok(0.05 > err);"]],
  ["multiplied tolerance", ["assert.ok(err < TOL * 2);"], ["assert.ok(err < TOL * 4);"]],
  ["unnamed ceiling constant", ["const MAX_DRIFT = 2;"], ["const MAX_DRIFT = 5;"]],
  ["unnamed floor constant", ["const MIN_GRIP = 0.8;"], ["const MIN_GRIP = 0.5;"]],
  ["scaled lower bound", ["expect(v).toBeGreaterThan(ref * 0.9);"], ["expect(v).toBeGreaterThan(ref * 0.7);"]],
];
const seeded = (rem, add) => [
  "diff --git a/tests/unit/x.test.mjs b/tests/unit/x.test.mjs", "--- a/tests/unit/x.test.mjs", "+++ b/tests/unit/x.test.mjs", "@@ -1 +1 @@",
  ...rem.map((l) => `-${l}`), ...add.map((l) => `+${l}`),
  ...PROD_HUNK,
].join("\n");
for (const [name, rem, add] of SEEDS) {
  test(`seeded loosening is red: ${name}; its tightening is green`, () => {
    const loose = check(seeded(rem, add), { readSource: () => BOUND_SRC });
    assert.equal(loose.fail, true, JSON.stringify(loose.findings));
    assert.equal(loose.findings.length, 1, JSON.stringify(loose.findings));
    const tight = check(seeded(add.filter((l) => !l.startsWith("//")), rem), { readSource: () => BOUND_SRC });
    assert.deepEqual(tight.findings, [], "tightening must stay green");
  });
}

test("a constant used only as a loop bound, an edited message alone, and a moved comment are not findings", () => {
  const none = (rem, add) => check(seeded(rem, add), { readSource: () => BOUND_SRC }).findings;
  assert.deepEqual(none(["const LAPS = 3;"], ["const LAPS = 9;"]), []);
  assert.deepEqual(none(['assert.ok(err < 0.01, "a");'], ['assert.ok(err < 0.01, "b 0.5");']), []);
  assert.deepEqual(none(["// old note", "assert.ok(err < 0.05);"], ["assert.ok(err < 0.01); // new note 9"]), []);
});

test("parseDiff keeps files and hunks apart; the shipped exceptions file parses", () => {
  const files = parseDiff(diff("tests/unit/ratchets.test.mjs", "a", "b"));
  assert.deepEqual(files.map((f) => f.file), ["tests/unit/ratchets.test.mjs", "js/game.js"]);
  assert.ok(Array.isArray(loadExceptions()));
});

test("the CLI: --diff-file exits 1 on a finding, 0 once excepted via --advisory, and is wired into ci.yml", () => {
  const f = path.join(ROOT, "scratch", "tolerance-diff-fixture.diff");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, diff("tests/specs/physics-fixes.spec.js", "expect(x).toBeCloseTo(1.5, 3);", "expect(x).toBeCloseTo(1.5, 1);"));
  const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, "tools/check/tolerance-diff.mjs"), ...a], { encoding: "utf8", cwd: ROOT, timeout: 15000 });
  try {
    const bad = run("--diff-file", f);
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /LOOSENED tests\/specs\/physics-fixes\.spec\.js: toBeCloseTo digits 3 -> 1/);
    assert.equal(run("--diff-file", f, "--advisory").status, 0);
    assert.equal(run("--help").status, 0);
    assert.equal(run("--bogus").status, 1, "unknown flag");
  } finally { fs.rmSync(f, { force: true }); }
  assert.match(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8"), /tools\/check\/tolerance-diff\.mjs --base/);
});

// Retro #13401 A4: an assertion removed together with its subject (a deleted file, or a symbol the same diff deletes) is
// a deletion, not a widening; one removed while its subject lives stays "assertion removed" (rule 9).
{
  /** One `git diff -U0` file section; `hunks` is a list of { removed, added } line arrays. */
  const section = (file, hunks, { deleted = false } = {}) => [
    `diff --git a/${file} b/${file}`, ...(deleted ? ["deleted file mode 100644"] : []),
    `--- a/${file}`, `+++ ${deleted ? "/dev/null" : `b/${file}`}`,
    ...hunks.flatMap((h) => ["@@ -1 +1 @@", ...(h.removed || []).map((l) => `-${l}`), ...(h.added || []).map((l) => `+${l}`)]),
  ].join("\n");
  const diff = (...sections) => sections.join("\n");
  /** readSource from a { file: text } map; a file not named reads as "". */
  const tree = (files) => (f) => (f in files ? files[f] : "");

  const PROD = "js/core/lazy-bundles.js";
  const TF = "tests/unit/lazy-bundles-prefetch.test.mjs";
  // The #13246 shape: awaitPackSettled deleted from a kept production file, its two tests deleted with it.
  const DEAD_FN = { removed: ["async function awaitPackSettled(opts) {", "  return settled(getState());", "}"] };
  const DEAD_TESTS = { removed: [
    'test("awaitPackSettled: yields until the pack uploads", async () => {',
    "  const done = w.lb.awaitPackSettled({ getState: () => pack });",
    "  assert.equal(await done, true);",
    '  assert.ok(yields >= 2, "waited across yields");',
    "});",
  ] };
  const LIVE_TEST = { removed: [
    'test("raceAssets keeps audio off the title wall", () => {',
    "  assert.equal(w.lb.raceAssets().length, 3);",
    "});",
  ] };
  const AFTER = { [PROD]: "function raceAssets() { return []; }\n", [TF]: "test(\"other\", () => {});\n" };

  test("assertions removed with a deleted symbol are deletions, not findings (#13246 shape)", () => {
    const r = check(diff(section(PROD, [DEAD_FN]), section(TF, [DEAD_TESTS])), { readSource: tree(AFTER) });
    assert.deepEqual(r.findings, []);
    assert.equal(r.fail, false);
    assert.deepEqual(r.deletedWithSubject.map((d) => d.line), ["assert.equal(await done, true);", 'assert.ok(yields >= 2, "waited across yields");']);
  });

  test("rule 9 holds: an assertion removed while its subject lives stays red", () => {
    // the production edit deletes something else; raceAssets is still in the file
    const r = check(diff(section(PROD, [DEAD_FN]), section(TF, [LIVE_TEST])), { readSource: tree(AFTER) });
    assert.equal(r.fail, true);
    assert.deepEqual(r.findings.map((f) => [f.rule, f.line]), [["assertion removed", "assert.equal(w.lb.raceAssets().length, 3);"]]);
    assert.deepEqual(r.deletedWithSubject, []);
  });

  test("one hunk removing a dead-subject test and a live-subject test: only the live one is a finding", () => {
    const both = { removed: [...DEAD_TESTS.removed, ...LIVE_TEST.removed] };
    const r = check(diff(section(PROD, [DEAD_FN]), section(TF, [both])), { readSource: tree(AFTER) });
    assert.deepEqual(r.findings.map((f) => f.line), ["assert.equal(w.lb.raceAssets().length, 3);"]);
    assert.equal(r.deletedWithSubject.length, 2);
  });

  test("a symbol is not dead when the file still holds it or an added line re-declares it (a move)", () => {
    const still = check(diff(section(PROD, [DEAD_FN]), section(TF, [DEAD_TESTS])),
      { readSource: tree({ ...AFTER, [PROD]: "const awaitPackSettled = () => true;\n" }) });
    assert.equal(still.findings.length, 2, "the subject is still in the file");
    const moved = check(diff(section(PROD, [DEAD_FN]), section(["js", "core", "assets2.js"].join("/"), [{ added: ["async function awaitPackSettled(opts) {"] }]),
      section(TF, [DEAD_TESTS])), { readSource: tree(AFTER) });
    assert.equal(moved.findings.length, 2, "moved to another file, so its tests still guard it");
  });

  // #16084 R6: any removed declaration counted, a function's locals included.
  test("a local removed from a kept function is no dead subject: the assertion removed with it is a finding", () => {
    const GAP_TEST = { removed: ["  assert.ok(gap < 0.5);"] };
    const HEAD_FN = "const Bundles = (function () {\n  function raceAssets() {\n    return [];\n  }\n  return { raceAssets };\n})();\n";
    /** `at` is git's `+N,0`: the line before the deletion. */
    const run = (removed, at, prod) => check(diff(section(PROD, [{ removed }]).replace("@@ -1 +1 @@", `@@ -${at + 1} +${at},0 @@`), section(TF, [GAP_TEST])),
      { readSource: tree({ ...AFTER, [PROD]: prod }) });
    for (const [why, r] of [
      ["in a file-level function", run(["  const gap = 1;"], 1, "function raceAssets() {\n  return [];\n}\n")],
      ["in a function of an IIFE module", run(["    const gap = 1;"], 2, HEAD_FN)],
      ["in an arrow callback", run(["  const gap = 1;"], 1, 'bus.on("lap", (e) => {\n  go();\n});\n')],
      ["in a function removed whole", run(["function other() {", "  const gap = 1;", "}"], 0, HEAD_FN)],
      ["a local value a result object carries", run(["    const gap = 1;", "    return { gap };"], 2, HEAD_FN)],
    ]) assert.deepEqual([r.fail, r.findings.map((f) => f.line), r.deletedWithSubject], [true, ["assert.ok(gap < 0.5);"], []], why);
    for (const [why, r] of [
      ["at column 0", run(["const gap = 1;"], 0, HEAD_FN)],
      ["directly in an IIFE module's body", run(["  const gap = 1;"], 1, HEAD_FN)],
    ]) assert.deepEqual([r.fail, r.deletedWithSubject.length], [false, 1], why);
  });

  test("a removed exported function stays a dead subject, nested in create(G) included", () => {
    const FN = ["    async function awaitPackSettled(opts) {", "      return settled(getState());", "    }"];
    const HEAD = (api) => `const LazyBundles = (function () {\n  function create(G) {\n    const n = 1;\n${api}\n  }\n  return { create };\n})();\n`;
    const run = (hunks, api) => {
      const at = [3, 4], sec = section(PROD, hunks).split("@@ -1 +1 @@");
      const text = sec[0] + sec.slice(1).map((s, k) => `@@ -9 +${at[k]}${hunks[k].added ? "" : ",0"} @@${s}`).join("");
      return check(diff(text, section(TF, [DEAD_TESTS])), { readSource: tree({ ...AFTER, [PROD]: HEAD(api) }) });
    };
    const oneLine = "    return { raceAssets };", many = "    return {\n      raceAssets,\n    };";
    const pass = [
      run([{ removed: FN }, { removed: ["    return { raceAssets, awaitPackSettled };"], added: [oneLine] }], oneLine),
      run([{ removed: FN }, { removed: ["      awaitPackSettled,"] }], many),
      run([{ removed: [...FN, "    G.awaitPackSettled = awaitPackSettled;"] }], oneLine),
      run([{ removed: ["    const awaitPackSettled = async (opts) => {", "    };"] }, { removed: ["      awaitPackSettled,"] }], many),
    ];
    for (const r of pass) assert.deepEqual([r.findings, r.deletedWithSubject.length], [[], 2]);
    assert.equal(run([{ removed: FN }], oneLine).findings.length, 2, "control: nested and never handed out is private");
  });

  test("a deleted file is a dead subject; a test helper or import removed with it dies too", () => {
    const OLD = ["js", "core", "old-bus.js"].join("/");
    const helper = { removed: ["function loadBus() {", `  const src = fs.readFileSync(path.join(ROOT, "${OLD}"), "utf8");`, "  return ctx.Bus;", "}"] };
    const uses = { removed: ['test("Bus is frozen", () => {', "  const bus = loadBus();", "  assert.equal(Object.isFrozen(bus), true);", "});"] };
    const r = check(diff(section(OLD, [{ removed: ["const Bus = Object.freeze({});"] }], { deleted: true }), section(TF, [helper, uses])),
      { readSource: tree({ ...AFTER, [OLD]: null }) });
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.deletedWithSubject.map((d) => d.line), ["assert.equal(Object.isFrozen(bus), true);"]);
    const TOOL = ["tools", "check", "old-tool.mjs"].join("/");
    const imp = { removed: [`import { oldCheck } from "../../${TOOL}";`] };
    const call = { removed: ['test("oldCheck", () => {', "  assert.ok(oldCheck(1));", "});"] };
    const r2 = check(diff(section(TOOL, [{ removed: ["export function oldCheck() {}"] }], { deleted: true }), section(PROD, [{ removed: ["let a = 1;"], added: ["let a = 2;"] }]),
      section(TF, [imp, call])), { readSource: tree({ ...AFTER, [TOOL]: null }) });
    assert.deepEqual(r2.findings, [], "imported from a deleted tool");
    assert.equal(r2.deletedWithSubject.length, 1);
  });

  test("declaredNames: declarations, destructuring and imports; short names ignored", () => {
    assert.deepEqual(declaredNames("async function awaitPackSettled(opts) {"), ["awaitPackSettled"]);
    assert.deepEqual(declaredNames("var ApexEvents;"), ["ApexEvents"]);
    assert.deepEqual(declaredNames("const { alpha, beta: gamma } = mod;").sort(), ["alpha", "gamma"]);
    assert.deepEqual(declaredNames('import { check as runCheck, parse } from "./x.mjs";').sort(), ["parse", "runCheck"]);
    assert.deepEqual(declaredNames("const ev = x;"), []);
    assert.deepEqual(declaredNames('assert.equal(f("function foo"), 1);'), [], "a string is not a declaration");
  });

  test("deadSubjects: the seed is non-test files only; test-local names die only through a dead reference", () => {
    const files = parseDiff(diff(section(TF, [{ removed: ["function helperOnly() { return 1; }"] }])));
    const d = deadSubjects(files, tree({}));
    assert.equal(d.names.size, 0, "deleting a test helper alone kills no subject");
  });
}

test("tools/ is read only for dead subjects: a removed assertion-looking line in a kept tools file is no finding", () => {
  const TOOLF = ["tools", "check", "kept-tool.mjs"].join("/");
  const d = [`diff --git a/${TOOLF} b/${TOOLF}`, `--- a/${TOOLF}`, `+++ b/${TOOLF}`, "@@ -3 +3 @@",
    "-  assert.ok(x < 3);", "-  expect(y).toBeCloseTo(1, 3);", "+  expect(y).toBeCloseTo(1, 1);", ...PROD_HUNK].join("\n");
  const r = check(d, { readSource: () => "" });
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.deletedWithSubject, []);
});

// tools-check-lib-01 F1: the loosening shapes the per-line, same-mask pairing never saw. Each is red on its own; the
// innocent neighbour of each stays green.
{
  const sec = (file, hunks, extra = []) => [`diff --git a/${file} b/${file}`, ...extra, `--- a/${file}`, `+++ b/${file}`,
    ...hunks.flatMap(([at, rem, add]) => [`@@ ${at} @@`, ...rem.map((l) => `-${l}`), ...add.map((l) => `+${l}`)])].join("\n");
  const one = (rem, add, at = "-5 +5") => sec(TF, [[at, rem, add]]);
  const rules = (d, src = "") => check(d, { readSource: () => src }).findings.map((f) => [f.rule, f.from, f.to]);
  const LOOSE = [
    ["a multi-line assertion's bound line, whole statement in the hunk",
      one(["  assert.ok(", "    lapTime < 80.5,", '    "lap too slow");'], ["  assert.ok(", "    lapTime < 95,", '    "lap too slow");']), "", [["upper bound", 80.5, 95]]],
    ["a multi-line assertion's bound line alone in a -U0 hunk (the call read from HEAD)",
      one(["    lapTime < 80.5,"], ["    lapTime < 95,"], "-3 +3"), 'test("lap", () => {\n  assert.ok(\n    lapTime < 95,\n    "lap too slow");\n});\n', [["upper bound", 80.5, 95]]],
    ["an assertion swapped for assert.ok(true)", one(["  assert.equal(grip, 1.25);"], ["  assert.ok(true);"]), "", [["assertion removed", null, null]]],
    ["an assertion swapped for expect(true).toBe(true)", one(["  expect(grip).toBe(1.25);"], ["  expect(true).toBe(true);"]), "", [["assertion removed", null, null]]],
    ["test -> test.skip", one(['test("brakes bite", () => {'], ['test.skip("brakes bite", () => {']), "", [["test skipped", null, null]]],
    ["it -> it.skip", one(['  it("brakes bite", () => {'], ['  it.skip("brakes bite", () => {']), "", [["test skipped", null, null]]],
    ["describe -> describe.skip", one(['describe("brakes", () => {'], ['describe.skip("brakes", () => {']), "", [["test skipped", null, null]]],
    ["test.describe -> test.describe.fixme", one(['test.describe("brakes", () => {'], ['test.describe.fixme("brakes", () => {']), "", [["test skipped", null, null]]],
    ["a { skip: true } option", one(['test("brakes bite", () => {'], ['test("brakes bite", { skip: true }, () => {']), "", [["test skipped", null, null]]],
    ["a t.skip() added in a body", one(["  run();"], ["  run();", '  if (slow) return t.skip("flaky on CI");']), "", [["test skipped", null, null]]],
    ["|| true in an assertion", one(['  assert.ok(Math.abs(err) < 0.01, "err");'], ['  assert.ok(Math.abs(err) < 0.01 || true, "err");']), "", [["assertion short-circuited", null, null]]],
    ["a bound scaled by a literal product", one(['  assert.ok(Math.abs(err) < 0.01, "err");'], ['  assert.ok(Math.abs(err) < 0.01 * 50, "err");']), "", [["upper bound", 0.01, 0.5]]],
    ["a test timeout raised", one(['test("lap", { timeout: 5000 }, async () => {'], ['test("lap", { timeout: 50_000 }, async () => {']), "", [["timeout raised", 5000, 50000]]],
    ["a Playwright setTimeout raised", one(["  test.setTimeout(30_000);"], ["  test.setTimeout(120 * 1000);"]), "", [["timeout raised", 30000, 120000]]],
    ["a whole test file deleted", sec(TF, [["-1,3 +0,0", ['test("grip", () => {', "  assert.equal(grip, 1.25);", "});"], []]], ["deleted file mode 100644"]),
      "", [["test file deleted", null, null]]],
  ];
  for (const [name, d, src, want] of LOOSE) {
    test(`tools-check-lib-01 F1 shape is red: ${name}`, () => {
      assert.deepEqual(rules(d, src), want);
      assert.equal(check(d, { readSource: () => src }).fail, true);
    });
  }

  test("tools-check-lib-01 F1 neighbours stay green: moved skips, tighter or new timeouts, new vacuous checks, loop bounds in evaluate bodies", () => {
    const none = (d, src = "") => assert.deepEqual(rules(d, src), [], d);
    none(sec(TF, [["-5 +4,0", ['test.skip("a", () => {'], []], ["-20,0 +20", [], ['test.skip("a", () => {']]]), "a moved skip is not a new one");
    none(one(['test.skip("a", () => {'], ['test.skip("a, renamed", () => {']), "a skip already there");
    none(one(['test("brakes bite", { skip: false }, () => {'], ['test("brakes bite", { skip: false, timeout: 9000 }, () => {']), "skip: false");
    none(one(['test("lap", { timeout: 50_000 }, async () => {'], ['test("lap", { timeout: 5000 }, async () => {']), "timeout lowered");
    none(one([], ['test("new", { timeout: 60_000 }, async () => {'], "-5,0 +6"), "a new test's timeout");
    none(one([], ['test("boots", () => { boot(); assert.ok(true, "reached"); });'], "-5,0 +6"), "a new vacuous check removes nothing");
    none(one(["  const t = setTimeout(done, 100);"], ["  const t = setTimeout(done, 900);"]), "a timer is not a test timeout");
    none(one(["    for (let i = 0; i < 10; i++) step();"], ["    for (let i = 0; i < 99; i++) step();"], "-3 +3"),
      "expect(await page.evaluate(() => {\n  let n = 0;\n  for (let i = 0; i < 99; i++) step();\n  return n;\n})).toBe(0);\n");
    none(one(['  assert.ok(Math.abs(err) < 0.5, "err");'], ['  assert.ok(Math.abs(err) < 0.01 * 20, "err");']), "a tighter product");
    none(one(["  assert.ok(", "    lapTime < 95,", "  );"], ["  assert.ok(", "    lapTime < 80.5,", "  );"]), "a tighter multi-line bound");
  });

  test("a deleted-test-file row excuses only that file, and rots when the file comes back", () => {
    const d = sec(TF, [["-1,2 +0,0", ["  assert.equal(grip, 1.25);", "  assert.ok(x);"], []]], ["deleted file mode 100644"]);
    const row = { file: TF, deletedFile: true, reason: "feature retired by #1" };
    const ok = check(d, { exceptions: [row], readSource: () => null });
    assert.deepEqual([ok.fail, ok.excepted.length, ok.staleExceptions.length], [false, 1, 0]);
    assert.equal(check(d, { exceptions: [{ ...row, file: "tests/unit/docs-integrity.test.mjs" }], readSource: () => null }).fail, true);
    assert.equal(check("", { exceptions: [row], readSource: () => "test(\"back\", () => {});" }).staleExceptions.length, 1, "the file is back: the row is rotten");
    const skip = one(['test("a", () => {'], ['test.skip("a", () => {']), mrow = { file: TF, line: 'test.skip("a", () => {', marker: true, reason: "r" };
    assert.equal(check(skip, { exceptions: [mrow], readSource: () => 'test.skip("a", () => {\n' }).fail, false, "a marker row excuses its skip");
    assert.equal(check("", { exceptions: [mrow], readSource: () => 'test("a", () => {\n' }).staleExceptions.length, 1, "un-skipped: the row is rotten");
  });
}

// #15406: a bound with an offset, a tolerance passed by position, and toBeCloseTo around a call. Every row is
// [name, tighter line, looser line, source at HEAD]: tight -> loose is a finding, loose -> tight is not.
{
  const F = ["tests/unit", "fixture-15406.test.mjs"].join("/"); // absent on disk: only the row's source says how a helper reads
  const NEAR = "const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;";
  const DIGITS = "const closeTo = (r, e, d, m) => assert.ok(Math.abs(e - r) < Math.pow(10, -d) / 2, m);";
  const BLOCK = (e) => `function near(actual, expected, e = ${e}) {\n  const gap = Math.abs(actual - expected);\n  assert.ok(gap <= e);\n}`;
  const ROWS = [
    ["< base + N", "assert.ok(t <= base + 0.05);", "assert.ok(t <= base + 5);"],
    ["> ref - N", "assert.ok(t > ref - 0.5);", "assert.ok(t > ref - 50);"],
    ["< ref - N", "assert.ok(Math.abs(ps.x) < hw - 0.5, `x ${ps.x}`);", "assert.ok(Math.abs(ps.x) < hw - 0.05, `x ${ps.x}`);"],
    ["> ref + N", "assert.ok(t > ref + 5);", "assert.ok(t > ref + 0.05);"],
    ["unspaced >ref-N", "assert.ok(t>ref-0.5);", "assert.ok(t>ref-50);"],
    ["an offset after a call", "assert.ok(t < Math.max(a, b) + 0.1 && u);", "assert.ok(t < Math.max(a, b) + 9 && u);"],
    ["toBeLessThan(ref + N)", "expect(t).toBeLessThan(ref + 0.05);", "expect(t).toBeLessThan(ref + 5);"],
    ["toBeGreaterThanOrEqual(ref - N)", "expect(t).toBeGreaterThanOrEqual(f(a, b) - 0.5);", "expect(t).toBeGreaterThanOrEqual(f(a, b) - 50);"],
    ["an offset before >=", "assert.ok(a + 0.01 >= b);", "assert.ok(a + 1 >= b);"],
    ["an offset before <", "assert.ok(a + 1 < b);", "assert.ok(a + 0.01 < b);"],
    ["near(a, b, tol)", "near(a, b, 1e-6);", "near(a, b, 0.5);"],
    ["near(a, b, tol), defined in the file", "assert.ok(near(f(a, 1), b, 1e-6), \"m\");", "assert.ok(near(f(a, 1), b, 2), \"m\");", NEAR],
    ["closeTo(x, y, digits)", "closeTo(x, y, 3);", "closeTo(x, y, 0);"],
    ["closeTo(x, y, digits), defined in the file", "closeTo(x, y, 3);", "closeTo(x, y, 0);", DIGITS],
    ["closeTo(x, y, tol)", "assert.closeTo(x, y, 0.01);", "assert.closeTo(x, y, 0.5);"],
    ["closeTo(x, y, integer tol), defined in the file", "closeTo(x, y, 1);", "closeTo(x, y, 5);", "const closeTo = (a, b, tol) => assert.ok(Math.abs(a - b) < tol);"],
    ["near(a, b, tol), scaled in the helper", "near(a, b, 1e-6);", "near(a, b, 2);", "const near = (a, b, e) => Math.abs(a - b) <= e * Math.max(1, b);"],
    ["near(a, b, tol), passed on by the helper", "near(a, b, 1e-6);", "near(a, b, 2);", "const near = (a, b, eps) => same(a, b, eps);"],
    ["a helper default", NEAR, NEAR.replace("1e-6", "1")],
    ["a default digit count", "const closeTo = (r, e, d = 4) => assert.ok(Math.abs(e - r) < 10 ** -d);", "const closeTo = (r, e, d = 1) => assert.ok(Math.abs(e - r) < 10 ** -d);"],
    ["a helper's own fixed bound", "const near = (a, b) => Math.abs(a - b) < 1e-6;", "const near = (a, b) => Math.abs(a - b) < 0.5;"],
    ["toBeCloseTo around a call", "expect(x).toBeCloseTo(Math.pow(1.06, 11 - 14), 6);", "expect(x).toBeCloseTo(Math.pow(1.06, 11 - 14), 0);"],
    ["toBeCloseTo around nested calls", "expect(x).toBeCloseTo(Math.min(1, f(a, (b + 1) * 2)), 4);", "expect(x).toBeCloseTo(Math.min(1, f(a, (b + 1) * 2)), 1);"],
  ];
  for (const [name, tight, loose, src = ""] of ROWS) {
    test(`#15406 loosening is red, tightening is green: ${name}`, () => {
      const run = (a, b) => check(diff(F, a, b, { prod: false }), { readSource: () => src });
      const r = run(tight, loose);
      assert.equal(r.findings.length, 1, JSON.stringify(r.findings));
      assert.equal(r.fail, true);
      assert.deepEqual(run(loose, tight).findings, []);
      // the reported value is one an exception row can name
      const row = { file: F, line: loose, to: r.findings[0].to, reason: "r" };
      assert.equal(check(diff(F, tight, loose), { exceptions: [row], readSource: () => `${src}\n${loose}` }).fail, false);
      assert.deepEqual(check("", { exceptions: [row], readSource: () => loose }).staleExceptions, [], "the row is not rotten");
    });
  }

  test("#15406 a multi-line helper's default is read from its body at HEAD", () => {
    const run = (a, b) => check(diff(F, BLOCK(a).split("\n")[0], BLOCK(b).split("\n")[0]), { readSource: () => BLOCK(b) }).findings;
    assert.equal(run("1e-6", "1").length, 1);
    assert.deepEqual(run("1", "1e-6"), []);
  });

  test("#15406 an index, a count, a loop condition, an expected value and a plain default are not findings", () => {
    const none = (a, b, src = "") => {
      for (const [x, y] of [[a, b], [b, a]]) assert.deepEqual(check(diff(F, x, y), { readSource: () => src }).findings, [], `${x} -> ${y}`);
    };
    none("assert.ok(i < list.length - 1);", "assert.ok(i < list.length - 2);");
    none("assert.ok(rows.every((r, i) => i + 1 < rows.length || r));", "assert.ok(rows.every((r, i) => i + 2 < rows.length || r));");
    none("for (let i = 0; i < n - 1; i++) assert.ok(a[i]);", "for (let i = 0; i < n - 2; i++) assert.ok(a[i]);");
    none("assert.ok(a[i] < a[i - 1]);", "assert.ok(a[i] < a[i - 2]);");
    none("near(x, 5);", "near(x, 6);");
    none("near(1, 5, tol);", "near(2, 6, tol);");
    none("near(1, 2, 3);", "near(1, 2, 4);", "const near = (x, y, z) => pts.some((p) => p.x === x && p.z === z);");
    none("expect(x).toBeCloseTo(Math.pow(1.06, 3));", "expect(x).toBeCloseTo(Math.pow(1.06, 2));");
    none("const run = (n = 100) => { for (let i = 0; i < n; i++) step(); };", "const run = (n = 200) => { for (let i = 0; i < n; i++) step(); };");
    none("db.close(a, b, 1);", "db.close(a, b, 2);");
  });
}
