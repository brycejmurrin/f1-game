// shared-tool-libs.test.mjs — the tools/lib helpers #7935 PR A made the single definition of copied code.
// @doc is-main, walk-source, stats, maskNonCode, splitFrontmatter and git-run trim modes: behaviour pinned once, callers import them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { isMain } from "../../tools/lib/is-main.mjs";
import { walkSource } from "../../tools/lib/walk-source.mjs";
import { median, quantile, mean } from "../../tools/lib/stats.mjs";
import { maskNonCode } from "../../tools/lib/js-strip.mjs";
import { splitFrontmatter } from "../../tools/lib/frontmatter.mjs";
import { escapeHtml } from "../../tools/lib/screenshot-gallery.cjs";
import { gitRun, gitOut, gitTry } from "../../tools/lib/git-run.mjs";

test("isMain: true for the launched file (symlinks followed), false for others and for a missing argv[1]", () => {
  const dir = mkTmpDir("is-main-");
  try {
    const f = path.join(dir, "a.mjs"), link = path.join(dir, "b.mjs");
    fs.writeFileSync(f, "");
    fs.symlinkSync(f, link);
    const url = pathToFileURL(f).href;
    assert.equal(isMain(url, f), true);
    assert.equal(isMain(url, link), true);
    assert.equal(isMain(url, path.join(dir, "other.mjs")), false);
    assert.equal(isMain(url, undefined), false);
    assert.equal(isMain(url, ""), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("walkSource: depth-first files, match and skip prune", () => {
  const dir = mkTmpDir("walk-");
  try {
    for (const rel of ["a.js", "b.txt", "sub/c.js", "skip/d.js"]) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), "");
    }
    const rel = (xs) => xs.map((x) => path.relative(dir, x).split(path.sep).join("/")).sort();
    assert.deepEqual(rel(walkSource(dir)), ["a.js", "b.txt", "skip/d.js", "sub/c.js"]);
    assert.deepEqual(rel(walkSource(dir, { match: (n) => n.endsWith(".js"), skip: (n) => n === "skip" })), ["a.js", "sub/c.js"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("stats: empty is null, median does not reorder, quantile is nearest-rank over finite values", () => {
  assert.equal(median([]), null);
  assert.equal(quantile([], 0.5), null);
  assert.equal(mean([]), null);
  const xs = [3, 1, 2];
  assert.equal(median(xs), 2);
  assert.deepEqual(xs, [3, 1, 2]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(quantile([5, NaN, 1, 3, 2, 4], 0.5), 3);
  assert.equal(quantile([1, 2, 3, 4], 0.95), 4);
  assert.equal(mean([1, 2, 6]), 3);
});

test("maskNonCode keeps every offset and newline while blanking comments and string bodies", () => {
  const src = 'const a = "speed > 15"; // speed > 9\n/* x\ny */ b.speed > 3;\n';
  const out = maskNonCode(src);
  assert.equal(out.length, src.length);
  assert.deepEqual([...out].map((c) => c === "\n"), [...src].map((c) => c === "\n"));
  assert.ok(!out.includes("15") && !out.includes("9"));
  assert.ok(out.includes("b.speed > 3"));
});

test("splitFrontmatter: LF and CRLF blocks, none, and an unclosed fence", () => {
  assert.deepEqual(splitFrontmatter("---\na: 1\n---\nbody\n"), { matched: true, fm: "a: 1", body: "body\n" });
  assert.deepEqual(splitFrontmatter("---\r\na: 1\r\n---\r\nbody"), { matched: true, fm: "a: 1", body: "body" });
  assert.deepEqual(splitFrontmatter("no block"), { matched: false, fm: "", body: "no block" });
  assert.equal(splitFrontmatter("---\na: 1\n").matched, false);
});

test("escapeHtml: one definition escapes & < > \" ' and maps null to empty", () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  assert.equal(escapeHtml(null), "");
});

test("git-run trim modes: default trims, \"end\" keeps leading space, false keeps git's bytes (#7935 m3 tail)", () => {
  const run = () => ({ status: 0, stdout: "  a\n b \n\n", stderr: " e \n" });
  assert.deepEqual(gitRun(["x"], { run }), { code: 0, out: "a\n b", err: "e" });
  assert.equal(gitRun(["x"], { run, trim: "end" }).out, "  a\n b");
  assert.deepEqual(gitRun(["x"], { run, trim: false }), { code: 0, out: "  a\n b \n\n", err: " e \n" });
  // A real git: `show <rev>:<file>` with trim:false equals the file's bytes (the tooling-fast-select before/after pairs).
  const dir = mkTmpDir("git-run-trim-");
  try {
    const g = (...a) => gitOut(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir });
    g("init", "-q");
    fs.writeFileSync(path.join(dir, "f.txt"), "\n  body\n\n");
    g("add", "f.txt"); g("commit", "-q", "-m", "c");
    assert.equal(gitOut(["show", "HEAD:f.txt"], { cwd: dir, trim: false }), "\n  body\n\n");
    assert.equal(gitOut(["show", "HEAD:f.txt"], { cwd: dir }), "body");
    assert.equal(gitTry(["rev-parse", "--verify", "-q", "nope"], { cwd: dir }), "");
    assert.throws(() => gitOut(["rev-parse", "--verify", "-q", "nope"], { cwd: dir }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
