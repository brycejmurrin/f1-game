// @ts-check
// The merge-train screen's per-fold cost: one lint cache for every fold of a screen, and a stable fold order.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cachedResult, cacheRoot } from "../../tools/lib/lint-cache.mjs";
import * as mt from "../../tools/ci/merge-train.mjs";
import { carCandidates, foldCars, readMemo, screenFold, screenLintCache, screenOrder } from "../../tools/ci/merge-train.mjs";
import { DEPLOY, REPO } from "../../tools/ci/github-api.mjs";

const sha = (c) => c.repeat(40);
const scratch = (prefix) => { const d = path.join(ROOT, "artifacts", "tmp"); fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, prefix)); };
function repo() {
  const dir = scratch("fold-cost-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  write("a.txt", "a\n"); write("b.txt", "b\n"); g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, f, s) => { g("switch", "-qc", name, base); write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const h1 = branch("one", "c.txt", "one\n"), h2 = branch("two", "d.txt", "two\n"), h3 = branch("three", "e.txt", "three\n");
  g("switch", "-q", "main");
  return { dir, g, base, h1, h2, h3, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const pin = { GIT_AUTHOR_DATE: "2026-12-08T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-08T00:00:00Z" };
/** A fold check shaped like the tree linters: one cachedResult per .txt file of the fold (lint-cache's real key). */
const linting = (env, computed, version = "v1") => ({ cwd }) => {
  for (const f of fs.readdirSync(cwd).filter((x) => x.endsWith(".txt")).sort()) {
    const src = fs.readFileSync(path.join(cwd, f), "utf8");
    cachedResult({ namespace: "fold-cost-test", version, file: f, src, root: cacheRoot(env) }, () => (computed.push(f), { n: src.length }));
  }
  return { ok: true };
};
// git clean -x in the worktree: what screenFold does between folds, which emptied a cache kept inside it.
const prepare = ({ cwd }) => { fs.mkdirSync(path.join(cwd, "artifacts", ".lintcache"), { recursive: true }); return { ok: true }; };

test("FOLD LINT CACHE: every fold of a screen shares one cache outside the worktree; a fold re-lints only what its car changed", () => {
  const r = repo();
  try {
    const env = {}, computed = [], roots = [];
    const check = linting(env, computed);
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: (o) => (roots.push(env.APEX_LINT_CACHE), check(o)), prepare, out: [], env });
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const f = foldCars({ base: r.base, cars, cwd: r.dir, env: pin, accept: sf.accept });
    assert.deepEqual(f.cars.map((c) => c.pr), [1, 2]);
    const dir = screenLintCache(r.dir);
    assert.deepEqual(roots, [dir, dir], "one cache for every fold");
    assert.ok(!path.relative(path.join(r.dir, "artifacts", "merge-train", "screen-wt"), dir).match(/^[^.]/), "outside the fold worktree");
    assert.deepEqual(computed, ["a.txt", "b.txt", "c.txt", "d.txt"], "fold 2 is a hit for a, b and c (same text) and a miss for d (its car's file)");
    sf.cleanup();
    assert.equal(env.APEX_LINT_CACHE, undefined, "cleanup puts the environment back");
    assert.equal(fs.existsSync(dir), false, "and removes the screen's cache");
  } finally { r.rm(); }
});

test("FOLD LINT CACHE is exact: a changed file text or a changed linter (its version) misses; the same text and linter hits", () => {
  const root = scratch("fold-cost-cache-");
  try {
    const n = { c: 0 };
    const run = (o) => cachedResult({ namespace: "x", version: "v1", file: "a.js", src: "1", root, ...o }, () => (n.c++, { v: o.src ?? "1" }));
    run({});
    run({});
    assert.equal(n.c, 1, "the same file text under the same linter is a hit");
    run({ src: "2" });
    assert.equal(n.c, 2, "another tree's text misses");
    run({ version: "v2" });
    assert.equal(n.c, 3, "another linter source (linterVersion) misses");
    run({ file: "b.js" });
    assert.equal(n.c, 4, "the same text under another name misses");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("FOLD LINT CACHE: a fold whose car changes the linter misses everywhere; a caller's APEX_LINT_CACHE (0 = off) is kept", () => {
  const r = repo();
  try {
    const env = {}, computed = [];
    let fold = 0;
    // fold 2's car edits the linter (its version changes): every file is linted again
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: (o) => linting(env, computed, ++fold === 2 ? "v2" : "v1")(o), prepare, out: [], env });
    foldCars({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }], cwd: r.dir, env: pin, accept: sf.accept });
    sf.cleanup();
    assert.deepEqual(computed, ["a.txt", "b.txt", "c.txt", "a.txt", "b.txt", "c.txt", "d.txt"]);
    for (const set of ["0", path.join(r.dir, "mine")]) {
      const own = { APEX_LINT_CACHE: set }, seen = [];
      const s2 = screenFold({ tip: r.base, cwd: r.dir, check: () => (seen.push(own.APEX_LINT_CACHE), { ok: true }), prepare, out: [], env: own });
      foldCars({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }], cwd: r.dir, env: pin, accept: s2.accept });
      s2.cleanup();
      assert.deepEqual(seen, [set]);
      assert.equal(own.APEX_LINT_CACHE, set);
    }
    const off = { APEX_LINT_CACHE: "0" }, n = { c: 0 };
    cachedResult({ namespace: "x", version: "v", file: "a", src: "a", root: cacheRoot(off) }, () => n.c++);
    cachedResult({ namespace: "x", version: "v", file: "a", src: "a", root: cacheRoot(off) }, () => n.c++);
    assert.equal(n.c, 2, "APEX_LINT_CACHE=0 still computes every time");
  } finally { r.rm(); }
});

const pull = (n, head, created, o = {}) => ({ number: n, state: "open", draft: false, labels: [{ name: "land" }], head: { sha: head, ref: `claude/x-${n}`, repo: { full_name: REPO } }, base: { ref: DEPLOY, repo: { full_name: REPO } }, created_at: created, ...o });

test("STABLE FOLD ORDER: the last screen's green cars keep their order inside a tier; priority and starved still lead", () => {
  const rows = [pull(10, sha("a"), "2026-12-08T01:00:00Z"), pull(11, sha("b"), "2026-12-08T02:00:00Z"), pull(12, sha("c"), "2026-12-08T03:00:00Z"),
    pull(13, sha("d"), "2026-12-08T00:30:00Z", { labels: [{ name: "land" }, { name: "priority" }] }), pull(14, sha("e"), "2026-12-08T04:00:00Z")];
  assert.deepEqual(carCandidates(rows).cars.map((c) => c.pr), [13, 10, 11, 12, 14], "no order: priority, then oldest (unchanged)");
  const order = [`12@${sha("c")}`, `11@${sha("b")}`, `14@${sha("f")}`, `12@${sha("c")}`];
  assert.deepEqual(carCandidates(rows, { order }).cars.map((c) => c.pr), [13, 12, 11, 10, 14],
    "measured cars first in the measured order, then the rest oldest first; #14's head moved, so it is new");
  assert.deepEqual(carCandidates(rows, { order, starved: new Set([14]) }).cars.map((c) => c.pr), [13, 14, 12, 11, 10], "a starved car still seats right after priority");
});

test("screenOrder: every measured car in fold order, a red one in its seat (#10533); a skip or garbage gives none", () => {
  const file = { tip: sha("a"), cars: [{ pr: 5, head: sha("b"), ok: true, why: "" }, { pr: 6, head: sha("c"), ok: false, why: "over" }, { pr: 4, head: sha("d"), ok: true, why: "" }] };
  assert.deepEqual(screenOrder(JSON.stringify(file)), [`5@${sha("b")}`, `6@${sha("c")}`, `4@${sha("d")}`]);
  assert.deepEqual(screenOrder(JSON.stringify({ tip: sha("a"), skip: "void" })), []);
  assert.deepEqual(screenOrder("{"), []);
  assert.deepEqual(screenOrder(null), []);
});

test("STABLE FOLD ORDER: an older car that turns ready after a screen is measured once, after the memo's folds (#9451: 13 folds re-measured)", () => {
  const r = repo();
  try {
    let checks = 0;
    const memo = new Set();
    const screen = (rows, memoText, at) => {
      const out = [];
      const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => (checks++, { ok: true }), prepare: () => ({ ok: true }), out, memo, salt: r.base, env: { APEX_LINT_CACHE: "0" } });
      const cars = carCandidates(rows, { order: screenOrder(memoText) }).cars;
      const f = foldCars({ base: r.base, cars, cwd: r.dir, env: { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, accept: sf.accept });
      sf.cleanup();
      return { text: JSON.stringify({ tip: r.base, cars: out, memo: [...memo] }), f };
    };
    const first = screen([pull(1, r.h1, "2026-12-08T02:00:00Z"), pull(2, r.h2, "2026-12-08T03:00:00Z")], null, "2026-12-08T10:00:00Z");
    assert.equal(checks, 2);
    // #3 is OLDER than both, so oldest-first would fold it first and change every later fold's parent tree
    const rows = [pull(1, r.h1, "2026-12-08T02:00:00Z"), pull(2, r.h2, "2026-12-08T03:00:00Z"), pull(3, r.h3, "2026-12-08T01:00:00Z")];
    assert.deepEqual(carCandidates(rows).cars.map((c) => c.pr), [3, 1, 2]);
    const second = screen(rows, first.text, "2026-12-08T10:30:00Z");
    assert.equal(checks, 3, "only the new car is measured: the memo answers #1 and #2");
    assert.deepEqual(second.f.cars.map((c) => c.pr), [1, 2, 3]);
    assert.equal(readMemo(second.text).size, 3);
    // the build folds in the screen file's order, so it builds the folds the screen measured
    const build = carCandidates(rows, { order: screenOrder(second.text) }).cars.map((c) => c.pr);
    assert.deepEqual(build, [1, 2, 3]);
  } finally { r.rm(); }
});

test("MEMO RETEST (#9451 P3): a memo hit calls no retest; a first car whose key a lead fold may have made is re-measured", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const memo = new Set(), calls = [];
    let checks = 0;
    const retest = (o) => (calls.push(`${o.kept}${o.lead ? "L" : ""}`), { ok: true, ms: 1 });
    const run = (list = cars) => {
      const out = [];
      const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => (checks++, { ok: true }), prepare: () => ({ ok: true }), out, memo, salt: r.base, retest, env: { APEX_LINT_CACHE: "0" } });
      foldCars({ base: r.base, cars: list, cwd: r.dir, env: pin, accept: sf.accept });
      sf.cleanup();
      return out;
    };
    const first = run();
    assert.deepEqual({ checks, calls }, { checks: 2, calls: ["0", "1"] }, "a miss measures both the retest and the ratchets");
    calls.length = 0;
    assert.deepEqual(run(), first, "the same verdicts");
    assert.deepEqual({ checks, calls }, { checks: 2, calls: ["0"] }, "the second car's hit calls no retest; the first car (kept 0, not the lead) is re-measured");
    // a hit on a lead fold skips it too (retestBudget passes a lead car unmeasured)
    calls.length = 0;
    const out = [];
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => assert.fail("a hit runs no check"), out, memo, salt: r.base, retest, env: { APEX_LINT_CACHE: "0" } });
    assert.deepEqual(sf.accept({ car: cars[0], tree: r.g("merge-tree", "--write-tree", r.base, r.h1), kept: 0, parent: r.base, lead: true }), { ok: true, why: "" });
    sf.cleanup();
    assert.deepEqual(calls, [], "a lead hit calls no retest");
    // a red retest on a non-hit is still recorded red and kept out of the memo
    const size = memo.size;
    const sr = screenFold({ tip: r.base, cwd: r.dir, check: () => ({ ok: true }), prepare: () => ({ ok: true }), out: [], memo, salt: r.base, retest: () => ({ ok: false, why: "over the line" }), env: { APEX_LINT_CACHE: "0" } });
    foldCars({ base: r.base, cars: [{ pr: 3, head: r.h3, ref: "three" }], cwd: r.dir, env: pin, accept: sr.accept });
    sr.cleanup();
    assert.equal(memo.size, size);
  } finally { r.rm(); }
});

// RED MEMO (#16031 M2): #15815 was red at one head in 17 screens of 2026-12-30, measured again each time.
test("RED MEMO: a red fold is named again with no check and no gen; another base, head or screener measures again", () => {
  const r = repo();
  try {
    const cars = [{ pr: 1, head: r.h1, ref: "one" }, { pr: 2, head: r.h2, ref: "two" }];
    const memo = new Set(), reds = new Map();
    let checks = 0, built = 0;
    const run = ({ tip = r.base, list = cars, salt = sha("5") } = {}) => {
      const out = [];
      const sf = screenFold({ tip, cwd: r.dir, out, memo, reds, salt, env: { APEX_LINT_CACHE: "0" }, prepare: () => (built++, { ok: true }),
        check: ({ cwd }) => (checks++, fs.existsSync(path.join(cwd, "c.txt")) ? { ok: false, evidence: "over a ratchet: c.txt" } : { ok: true }) });
      const f = foldCars({ base: tip, cars: list, cwd: r.dir, env: pin, accept: sf.accept });
      sf.cleanup();
      return { out, aboard: f.cars.map((c) => c.pr) };
    };
    const first = run();
    assert.deepEqual(first.out.map((v) => [v.pr, v.ok, v.why]), [[1, false, "over a ratchet: c.txt"], [2, true, ""]]);
    assert.deepEqual({ checks, built, greens: memo.size, reds: reds.size }, { checks: 2, built: 2, greens: 1, reds: 1 });
    assert.deepEqual(run(), first, "the same verdicts, the same reason, and only the green car aboard");
    assert.deepEqual({ checks, built }, { checks: 2, built: 2 }, "no check and no gen for either car");
    run({ salt: sha("6") });
    assert.equal(checks, 4, "another screener measures again");
    // the PR pushed a fix: another head, another fold tree
    r.g("switch", "-q", "one"); fs.writeFileSync(path.join(r.dir, "c.txt"), "fixed\n"); r.g("commit", "-qam", "fix");
    const fixed = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    run({ list: [{ pr: 1, head: fixed, ref: "one" }] });
    assert.equal(checks, 5, "a new head measures again");
    r.g("switch", "-qc", "moved", r.base); fs.writeFileSync(path.join(r.dir, "z.txt"), "z\n"); r.g("add", "."); r.g("commit", "-qm", "moved");
    const moved = r.g("rev-parse", "HEAD"); r.g("switch", "-q", "main");
    run({ tip: moved, list: [cars[0]] });
    assert.equal(checks, 6, "a base with other content measures again");
  } finally { r.rm(); }
});

test("RED MEMO: a gen red is kept too; a red whose run hung, and an error that measured nothing, are not", () => {
  const r = repo();
  try {
    const kept = ({ check = () => ({ ok: true }), prepare: prep = () => ({ ok: true }), ...o }) => {
      const reds = new Map(), out = [];
      const sf = screenFold({ tip: r.base, cwd: r.dir, out, memo: new Set(), reds, salt: sha("5"), env: { APEX_LINT_CACHE: "0" }, check, prepare: prep, ...o });
      foldCars({ base: r.base, cars: [{ pr: 1, head: r.h1, ref: "one" }], cwd: r.dir, env: pin, accept: sf.accept });
      sf.cleanup();
      assert.equal(out[0]?.ok, false, "red either way: the memo changes no verdict");
      return [...reds.values()].map((v) => v.why);
    };
    assert.deepEqual(kept({ prepare: () => ({ ok: false, evidence: "gen:check fails on the fold: STALE" }) }), ["gen:check fails on the fold: STALE"]);
    assert.deepEqual(kept({ prepare: () => ({ ok: false, evidence: "gen timed out", transient: true }) }), []);
    assert.deepEqual(kept({ check: () => ({ ok: false, evidence: "ETIMEDOUT", transient: true }) }), []);
    assert.deepEqual(kept({ k: 2, fan: (jobs) => jobs.map(() => ({ error: "lane died" })) }), []);
  } finally { r.rm(); }
});

test("RED MEMO: screenChecks marks a red reached with a hung or killed step as transient, and an ordinary red not", () => {
  const cwd = scratch("red-memo-");
  try {
    const verdict = (res) => mt.screenChecks({ ratchetsOnMerge: ({ run }) => { const x = run("node", ["x.mjs"], {}); return { ok: x.status === 0, evidence: "x" }; }, untrustedEnv: () => ({}) },
      { prepare: () => ({ ok: true }), run: () => res }).check({ cwd, changed: [] });
    assert.deepEqual(verdict({ status: 1, stdout: "", stderr: "" }), { ok: false, evidence: "x" });
    assert.equal(verdict({ status: null, error: new Error("spawnSync ETIMEDOUT"), stdout: "", stderr: "" }).transient, true);
    assert.equal(verdict({ status: 1, stdout: "Error: spawnSync node ETIMEDOUT", stderr: "" }).transient, true, "an inner timeout under a normal exit");
    assert.equal(verdict({ status: null, signal: "SIGKILL", stdout: "", stderr: "" }).transient, true);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("RED MEMO: readRedMemo keeps well-formed reds under an hour old, the newest RED_MEMO_MAX; garbage is empty", () => {
  const now = Date.parse("2026-12-31T10:00:00Z"), key = (c) => [sha("5"), sha("a"), sha("b"), sha(c)].join(":");
  const text = (reds) => JSON.stringify({ tip: sha("a"), cars: [], reds });
  const ok = { key: key("1"), why: "over", at: now - 59 * 60_000 };
  assert.deepEqual([...mt.readRedMemo(text([ok]), now)], [[ok.key, { why: "over", at: ok.at }]]);
  assert.equal(mt.readRedMemo(text([{ ...ok, at: now - 60 * 60_000 }]), now).size, 0, "an hour old: measured again");
  assert.equal(mt.readRedMemo(text([{ ...ok, at: now + 1 }]), now).size, 0, "from the future");
  assert.equal(mt.readRedMemo(text([{ ...ok, key: "x" }, { ...ok, why: "" }, { ...ok, at: "1" }, null, 7]), now).size, 0);
  assert.equal(mt.readRedMemo(text(Array.from({ length: mt.RED_MEMO_MAX + 5 }, (_, i) => ({ ...ok, key: [sha("5"), sha("a"), sha("b"), String(i).padStart(40, "0")].join(":") }))), now).size, mt.RED_MEMO_MAX);
  for (const t of ["{", null, "null", text("x"), "{}"]) assert.equal(mt.readRedMemo(t, now).size, 0);
});
