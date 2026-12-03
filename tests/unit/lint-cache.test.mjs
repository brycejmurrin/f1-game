// tools/lib/lint-cache.mjs — one content-sha-keyed result cache for the tree linters (#7917 m2, #8021).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cachedResult, cacheRoot, linterVersion } from "../../tools/lib/lint-cache.mjs";
import * as vmLint from "../../tools/check/vm-filename-lint.mjs";
import * as waitLint from "../../tools/check/wait-polling-lint.mjs";
import * as assertAudit from "../../tools/ci/assert-audit.mjs";

test("a hit returns the stored result without computing; the key is namespace, version, file and source", () => {
  const root = mkTmpDir("lint-cache-");
  let calls = 0;
  const get = (over = {}) => cachedResult({ namespace: "t", version: "v1", file: "a.mjs", src: "x", root, ...over }, () => ({ n: ++calls }));
  assert.deepEqual([get(), get()], [{ n: 1 }, { n: 1 }]);
  assert.deepEqual([get({ src: "y" }), get({ version: "v2" }), get({ file: "b.mjs" }), get({ namespace: "u" })], [{ n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }]);
  assert.equal(fs.readdirSync(path.join(root, "t")).filter((f) => f.endsWith(".tmp")).length, 0, "atomic: no temp file left");
});

test("off, unwritable or corrupt: computed every time, never an error", () => {
  assert.equal(cacheRoot({ APEX_LINT_CACHE: "0" }), null);
  assert.equal(cacheRoot({ APEX_LINT_CACHE: "/x/y" }), "/x/y");
  let calls = 0;
  const off = () => cachedResult({ namespace: "t", version: "v", file: "f", src: "s", root: null }, () => ++calls);
  assert.deepEqual([off(), off()], [1, 2]);
  const root = mkTmpDir("lint-cache-bad-");
  const blocker = path.join(root, "t");
  fs.writeFileSync(blocker, "a file where the namespace dir should be");
  assert.equal(cachedResult({ namespace: "t", version: "v", file: "f", src: "s", root }, () => "fresh"), "fresh");
  const ok = mkTmpDir("lint-cache-corrupt-");
  cachedResult({ namespace: "t", version: "v", file: "f", src: "s", root: ok }, () => 1);
  const [entry] = fs.readdirSync(path.join(ok, "t"));
  fs.writeFileSync(path.join(ok, "t", entry), "{not json");
  assert.equal(cachedResult({ namespace: "t", version: "v", file: "f", src: "s", root: ok }, () => 2), 2);
});

test("a linter's version follows its own source", () => {
  const dir = mkTmpDir("lint-cache-ver-");
  const f = path.join(dir, "linter.mjs");
  fs.writeFileSync(f, "export const a = 1;\n");
  const v1 = linterVersion(new URL(`file://${f}`).href);
  fs.writeFileSync(f, "export const a = 2;\n");
  assert.notEqual(linterVersion(new URL(`file://${f}`).href), v1);
});

test("each cached linter gives exactly its uncached result, as plain JSON", () => {
  const src = [
    'import test from "node:test";',
    'import vm from "node:vm";',
    'test("t", async () => { vm.runInContext(code, ctx); await page.waitForFunction(() => 1, null, { timeout: 5 }); });',
  ].join("\n");
  for (const [name, cached, raw] of [["vm-filename-lint", vmLint.lintSource, vmLint.lintSourceUncached],
    ["wait-polling-lint", waitLint.lintSource, waitLint.lintSourceUncached], ["assert-audit", assertAudit.scanSource, assertAudit.scanSourceUncached]]) {
    const want = raw(src, "tests/unit/lint-cache.test.mjs");
    assert.deepEqual(JSON.parse(JSON.stringify(want)), want, `${name}: plain JSON`);
    assert.deepEqual(cached(src, "tests/unit/lint-cache.test.mjs"), want, `${name}: first call`);
    assert.deepEqual(cached(src, "tests/unit/lint-cache.test.mjs"), want, `${name}: second call`);
  }
});
