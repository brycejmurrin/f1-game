// #13901 m1: test selection reads and parses each spec at most once per process. declaredTests and
// maxDeclaredTimeout ran inside perGroupPlan's sort comparator and re-read + re-parsed every spec per
// comparison (8,160 spec reads over four plans for 184 specs, measured 2026-12-19).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SPEC = /[\\/]tests[\\/]specs[\\/]/;

test("repeated select() and perGroupPlan() read each spec at most once per process", async (t) => {
  const reads = new Map();
  const real = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) {
    const k = String(p);
    // The selector's own readers (select-specs, select-budget). pick-tests' path router reads spec TEXT for
    // its own rules (no parse) and is out of this batch's scope.
    if (SPEC.test(k) && /select-(specs|budget)\.mjs/.test(new Error().stack.split("\n")[2] || "")) reads.set(k, (reads.get(k) || 0) + 1);
    return real.call(this, p, ...rest);
  };
  t.after(() => { fs.readFileSync = real; });
  // Imported AFTER the wrap: module load already bills specs, and those reads count too.
  const { perGroupPlan, select } = await import("../../tools/ci/select-specs.mjs");
  const { specMemoStats } = await import("../../tools/ci/select-budget.mjs");
  const parses0 = specMemoStats.parses;
  const plans = [], picks = [];
  for (let i = 0; i < 3; i++) {
    plans.push(JSON.stringify(perGroupPlan()));
    picks.push(JSON.stringify(select("HEAD", undefined, { files: ["js/track/tracks.js", "js/core/log.js"] })));
  }
  assert.ok(reads.size > 20, `the plan read the spec tree (${reads.size} specs)`);
  const twice = [...reads].filter(([, n]) => n > 1);
  assert.deepEqual(twice, [], "a spec was read more than once");
  // Each memo entry parses at most once: parses never exceed the distinct files the memo read.
  assert.ok(specMemoStats.parses - parses0 <= specMemoStats.reads, "a file was parsed more than once");
  const before = specMemoStats.parses;
  perGroupPlan();
  assert.equal(specMemoStats.parses, before, "a warm plan parses nothing");
  assert.ok(plans.every((p) => p === plans[0]), "perGroupPlan is identical across calls");
  assert.ok(picks.every((p) => p === picks[0]), "select is identical across calls");
});

test("the memo re-reads a file rewritten in place and keeps unreadable as null", async (t) => {
  const { declaredTests, specAst } = await import("../../tools/ci/select-budget.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parse-memo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "a.spec.js");
  fs.writeFileSync(f, 'test("one", () => {});\n');
  const a1 = specAst(f);
  assert.equal(specAst(f), a1, "the same AST object on a second call");
  fs.writeFileSync(f, 'test("one", () => {});\ntest("two", () => {});\n');
  assert.notEqual(specAst(f), a1, "a rewritten file is parsed again");
  fs.writeFileSync(f, "this is ( not js");
  assert.equal(specAst(f), null);
  fs.rmSync(f);
  assert.equal(specAst(f), null);
  assert.equal(declaredTests(["tests", "specs", "no-such.spec.js"].join("/")), null, "a missing spec stays null, not 0");
});
