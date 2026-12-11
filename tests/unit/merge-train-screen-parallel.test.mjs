// @ts-check
// PARALLEL SCREEN (#10860): the screen measures up to K folds at once; the accept set, the `out` rows, the memo and the
// budget stop are the serial screen's (K = 1), and the production fan really runs its jobs at the same time.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { fanFolds, foldCars, gitIn as gitOf, foldFan, measureFold, readFoldResult, SCREEN_K_MAX, screenFold, screenK, screenLintCache, withScreens } from "../../tools/ci/merge-train.mjs";

const scratch = (prefix) => { const d = path.join(ROOT, "artifacts", "tmp"); fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, prefix)); };
const pin = { GIT_AUTHOR_DATE: "2026-12-11T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-11T00:00:00Z" };
const SALT = "5".repeat(40);

/** A base, a stacked train head on it (car 0), and seven cars: #3 is red on the fold, #5 conflicts with #1, #6 is over
 *  the retest line once a car is aboard, #7 is red only when #4 is aboard (a cumulative red). */
function repo() {
  const dir = scratch("screen-par-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  write("a.txt", "a\n"); g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, files) => { g("switch", "-qc", name, base); for (const [f, s] of Object.entries(files)) write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const heads = {
    0: branch("zero", { "z.txt": "train N\n" }),
    1: branch("one", { "c1.txt": "1\n", "shared.txt": "one\n" }),
    2: branch("two", { "c2.txt": "2\n" }),
    3: branch("three", { "red.txt": "over\n" }),
    4: branch("four", { "c4.txt": "4\n" }),
    5: branch("five", { "shared.txt": "five\n" }),
    6: branch("six", { "broad.txt": "every test\n" }),
    7: branch("seven", { "c7.txt": "7\n" }),
    8: branch("eight", { "c8.txt": "8\n" }),
  };
  g("switch", "-q", "main");
  return { dir, g, base, heads, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const has = (cwd, f) => fs.existsSync(path.join(cwd, f));
/** The fold check: red on red.txt, and red on c7.txt beside c4.txt (a fold red only cumulatively). */
const check = (seen) => ({ cwd, changed }) => {
  seen.push(fs.readdirSync(cwd).filter((f) => f.endsWith(".txt")).sort().join(","));
  if (has(cwd, "red.txt")) return { ok: false, evidence: "over a ratchet on the fold: red.txt" };
  if (has(cwd, "c7.txt") && has(cwd, "c4.txt")) return { ok: false, evidence: `red on the fold: c7 beside c4 (${(changed || []).join(",")})` };
  return { ok: true, evidence: "hold" };
};
/** An in-process fan: the production fan's contract (jobs → results, in order), measured one after another here. */
const localFan = (chk, batches, root) => (jobs) => {
  batches.push(jobs.map((j) => ({ wt: j.wt, head: gitOf(j.wt)(["rev-parse", "HEAD"]).stdout.trim(), cache: j.lintCache })));
  return jobs.map((j) => measureFold({ ...j, git: gitOf(root), check: chk }));
};

/** One screen of cars 1..8 stacked on train N's head (car 0 folded onto the base), with K lanes. */
function screen(r, { k, budgetMs = Infinity, memo = new Set() }) {
  const g = gitOf(r.dir);
  const tip = foldCars({ base: r.base, cars: [{ pr: 100, head: r.heads[0], ref: "zero" }], cwd: r.dir, env: pin }).head;
  const out = [], seen = [], batches = [], verdicts = [];
  let t = 0;
  const retest = ({ tree, kept }) => (kept && g(["cat-file", "-e", `${tree}:broad.txt`]).status === 0 ? { ok: false, why: "retest bound over the line" } : { ok: true });
  const sf = screenFold({ tip, cwd: r.dir, check: check(seen), out, memo, salt: SALT, retest, now: () => t++, budgetMs, env: {}, onVerdict: (v) => verdicts.push(`${v.pr}:${v.ok}`),
    ...(k > 1 ? { k, fan: localFan(check(seen), batches, r.dir) } : {}) });
  const cars = [1, 2, 3, 4, 5, 6, 7, 8].map((pr) => ({ pr, head: r.heads[pr], ref: `c${pr}` }));
  const f = foldCars({ base: tip, cars, cwd: r.dir, env: pin, accept: sf.accept });
  const wts = fs.existsSync(path.join(r.dir, "artifacts", "merge-train")) ? fs.readdirSync(path.join(r.dir, "artifacts", "merge-train")) : [];
  sf.cleanup();
  const left = fs.existsSync(path.join(r.dir, "artifacts", "merge-train")) ? fs.readdirSync(path.join(r.dir, "artifacts", "merge-train")) : [];
  return { tip, f, out, memo: [...memo].sort(), seen, batches, verdicts, wts, left };
}
const same = (a, b) => {
  assert.equal(b.tip, a.tip, "the same stacked base");
  assert.equal(b.f.head, a.f.head, "the same fold head (the same cars, trees and parents)");
  assert.deepEqual(b.f.cars.map((c) => c.pr), a.f.cars.map((c) => c.pr), "the same accept set");
  assert.deepEqual(b.f.dropped, a.f.dropped, "the same refusals, in order");
  assert.deepEqual(b.out, a.out, "the same out rows (trees, `with`, why), in order");
  assert.deepEqual(b.memo, a.memo, "the same memo writes");
  assert.deepEqual(b.verdicts, a.verdicts, "the same verdict stream");
};

test("PARALLEL SCREEN: K lanes give the serial screen's accept set, out rows and memo (red car, conflict, retest, cumulative red, stacked base)", () => {
  const r = repo();
  try {
    const one = screen(r, { k: 1 }), three = screen(r, { k: 3 });
    assert.deepEqual(one.f.cars.map((c) => c.pr), [1, 2, 4, 8], "the fixture exercises every refusal");
    assert.deepEqual(one.f.dropped.map((d) => d.pr), [3, 5, 6, 7]);
    assert.equal(one.f.dropped.find((d) => d.pr === 5).why, "conflicts in shared.txt (sync-pr.mjs)");
    assert.equal(one.f.dropped.find((d) => d.pr === 6).why, "retest bound over the line");
    assert.equal(one.f.dropped.find((d) => d.pr === 7).why, "red on the fold: c7 beside c4 (c7.txt)", "#7 is red only on the cumulative fold, and hears its own paths");
    assert.deepEqual(one.out.find((v) => v.pr === 7).with, [1, 2, 4]);
    same(one, three);
    assert.equal(one.memo.length, 4, "a green fold each for #1 #2 #4 #8");
    // the lanes really run together, each on its own worktree whose HEAD is the stacked tip, each with its own lint cache
    assert.ok(three.batches.some((b) => b.length === 3), `a batch of 3 folds: ${JSON.stringify(three.batches.map((b) => b.length))}`);
    assert.ok(three.batches.length < one.seen.length, `fewer rounds (${three.batches.length}) than serial folds (${one.seen.length})`);
    for (const b of three.batches) {
      assert.equal(new Set(b.map((j) => j.wt)).size, b.length, "one worktree per lane");
      assert.ok(b.every((j) => j.head === three.tip), "every lane's HEAD is the screen's tip");
      assert.equal(new Set(b.map((j) => j.cache)).size, b.length, "one lint cache per lane");
      assert.ok(b.every((j) => j.cache.startsWith(screenLintCache(r.dir))), "each outside the worktrees");
    }
    assert.deepEqual(three.wts.sort(), ["screen-wt", "screen-wt-1", "screen-wt-2"]);
    assert.deepEqual(three.left, [], "cleanup removes every lane's worktree and cache");
  } finally { r.rm(); }
});

test("PARALLEL SCREEN: a budget stop lands on the same car for any K, and a memo hit skips the same work", () => {
  const r = repo();
  try {
    // now() is read once per fold that needs measuring: 0 at the start, so budget 2 measures two folds (#1, #2)
    const one = screen(r, { k: 1, budgetMs: 2 }), three = screen(r, { k: 3, budgetMs: 2 });
    same(one, three);
    assert.deepEqual(one.f.cars.map((c) => c.pr), [1, 2]);
    assert.ok(one.f.dropped.filter((d) => d.why === "not screened (screen time budget spent)").length >= 4);
    // a second screen with the first full screen's memo: the green folds answer from it, for any K
    const memo1 = new Set(screen(r, { k: 1 }).memo), memo3 = new Set(memo1);
    const a = screen(r, { k: 1, memo: memo1 }), b = screen(r, { k: 3, memo: memo3 });
    same(a, b);
    assert.deepEqual(a.out.filter((v) => v.ok).map((v) => v.pr), [1, 2, 4, 8]);
    assert.ok(b.batches.flat().length <= 2 + SCREEN_K_MAX * 2, `memo hits are not re-measured: ${b.batches.flat().length} lane runs`);
  } finally { r.rm(); }
});

test("screenK: one lane per core but one, 2..SCREEN_K_MAX (serial on ≤ 2 cores); APEX_SCREEN_K overrides (1 = serial)", () => {
  assert.equal(screenK({ env: {}, cores: 4 }), 3, "ubuntu-latest, public repository: 4 vCPU");
  assert.equal(screenK({ env: {}, cores: 3 }), 2);
  assert.equal(screenK({ env: {}, cores: 2 }), 1, "#10890: two cores or fewer screen serially");
  assert.equal(screenK({ env: {}, cores: 1 }), 1);
  assert.equal(screenK({ env: {}, cores: 64 }), SCREEN_K_MAX);
  assert.equal(screenK({ env: { APEX_SCREEN_K: "1" }, cores: 4 }), 1);
  assert.equal(screenK({ env: { APEX_SCREEN_K: "9" }, cores: 4 }), SCREEN_K_MAX);
  assert.equal(screenK({ env: { APEX_SCREEN_K: "x" }, cores: 4 }), 3);
});

// A stand-in for `--fold-check`: reads { job, reds }, waits, answers with the job's tree and one more tip red.
const STUB = `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const{job,reds}=JSON.parse(s);setTimeout(()=>{
  if(job.tree==="boom")process.exit(3);
  console.log("noise");console.log("= fold-result "+JSON.stringify({r:{ok:true,evidence:job.tree+" knew "+reds.length},reds:[["tip:"+job.tree,true]]}));},400);});`;

test("fanFolds runs every job at once and keeps the order; a child that dies is that job's error", async () => {
  const t0 = Date.now();
  const { results, reds } = await fanFolds({ jobs: [{ tree: "t1" }, { tree: "boom" }, { tree: "t3" }], reds: [["tip:old", false]], argv: ["-e", STUB] });
  const ms = Date.now() - t0;
  assert.ok(ms < 1100, `three 400 ms folds at once took ${ms} ms (serial: ≥1200)`);
  assert.deepEqual(results[0], { r: { ok: true, evidence: "t1 knew 1" } });
  assert.deepEqual(results[1], { error: "fold check exit 3" });
  assert.deepEqual(results[2], { r: { ok: true, evidence: "t3 knew 1" } });
  assert.deepEqual(reds.sort(), [["tip:old", false], ["tip:t1", true], ["tip:t3", true]]);
});

test("foldFan: one --fold-fan child answers every job in order; a fan that fails answers each job with its error", () => {
  let call = null;
  const fan = foldFan({ run: (cmd, argv, o) => (call = { argv, input: JSON.parse(o.input) }, { status: 0, stdout: `x\n= fold-result ${JSON.stringify({ results: [{ r: { ok: true } }, { prep: { ok: false, evidence: "gen" } }], reds: [["h:g", true]] })}\n` }) });
  assert.deepEqual(fan([{ wt: "a", tree: "1" }, { wt: "b", tree: "2" }]), [{ r: { ok: true } }, { prep: { ok: false, evidence: "gen" } }]);
  assert.equal(call.argv[1], "--fold-fan");
  fan([{ wt: "a", tree: "3" }]);
  assert.deepEqual(call.input.reds, [["h:g", true]], "the tip reds one fan learned travel to the next");
  const bad = foldFan({ run: () => ({ status: 1, stdout: "", stderr: "boom\n" }) });
  assert.deepEqual(bad([{ tree: "1" }, { tree: "2" }]), [{ error: "fold fan failed: boom" }, { error: "fold fan failed: boom" }]);
  assert.equal(readFoldResult("= fold-result {bad"), null);
});

test("PARALLEL SCREEN: a fan error is the asking car's red only, and is never kept for a later fold", () => {
  const r = repo();
  try {
    const tip = r.base, out = [];
    let calls = 0;
    const fan = (jobs) => (calls++, calls === 1 ? jobs.map(() => ({ error: "fold fan failed: oom" })) : jobs.map((j) => measureFold({ ...j, git: gitOf(r.dir), check: () => ({ ok: true }) })));
    const sf = screenFold({ tip, cwd: r.dir, check: () => assert.fail("the fan measures"), out, k: 3, fan, env: {} });
    const f = foldCars({ base: tip, cars: [1, 2, 4].map((pr) => ({ pr, head: r.heads[pr], ref: `c${pr}` })), cwd: r.dir, env: pin, accept: sf.accept });
    sf.cleanup();
    assert.deepEqual(f.cars.map((c) => c.pr), [2, 4]);
    assert.deepEqual(f.dropped, [{ pr: 1, why: "screen: fold fan failed: oom" }]);
    assert.equal(calls, 2, "#2 and #4 were re-measured, not answered from the failed fan");
  } finally { r.rm(); }
});

const lanesOf = (dir) => (fs.existsSync(path.join(dir, "artifacts", "merge-train")) ? fs.readdirSync(path.join(dir, "artifacts", "merge-train")) : []);
const worktrees = (dir) => gitOf(dir)(["worktree", "list", "--porcelain"]).stdout.split("\n").filter((l) => l.startsWith("worktree ")).length;

test("SCREEN CLEANUP (#10890): a check that throws mid-screen leaks no lane's worktree or lint cache", async () => {
  const r = repo();
  try {
    const fan = (jobs) => jobs.map((j) => measureFold({ ...j, git: gitOf(r.dir), check: () => ({ ok: true }) }));
    const made = [];
    await assert.rejects(withScreens(async (fold) => {
      const sf = fold({ tip: r.base, cwd: r.dir, check: () => assert.fail("the fan measures"), k: 3, fan, env: {} });
      foldCars({ base: r.base, cars: [1, 2, 4].map((pr) => ({ pr, head: r.heads[pr], ref: `c${pr}` })), cwd: r.dir, env: pin, accept: (o) => { if (made.push(lanesOf(r.dir).length) === 2) throw new Error("the second fold throws mid-screen"); return sf.accept(o); } });
    }), { message: "the second fold throws mid-screen" });
    assert.equal(made.at(-1), 3, `three lanes were set up before the throw: ${JSON.stringify(made)}`);
    assert.deepEqual(lanesOf(r.dir), [], "every lane's worktree and cache is gone");
    assert.equal(worktrees(r.dir), 1, "git knows only the main worktree");
    // a body that cleans up itself and returns: each cleanup runs once, the value comes back
    let cleaned = 0;
    const v = await withScreens(async (fold) => { fold({}).cleanup(); return 7; }, () => ({ accept: () => ({ ok: true }), cleanup: () => cleaned++ }));
    assert.deepEqual([v, cleaned], [7, 1]);
  } finally { r.rm(); }
});

test("fanFolds (#10890): a child that exits before reading its stdin is that job's error, not an EPIPE crash", async () => {
  const big = "x".repeat(4 << 20); // past any pipe buffer, so the write is still going when the child is gone
  const { results } = await fanFolds({ jobs: [{ tree: big }, { tree: big }], argv: ["-e", "process.exit(4)"] });
  assert.deepEqual(results, [{ error: "fold check exit 4" }, { error: "fold check exit 4" }]);
});

test("PARALLEL SCREEN (#10890): the real --fold-fan → --fold-check chain measures each fold in its own lane, in order", () => {
  const r = repo();
  const KEYS = ["NODE_TEST_CONTEXT", "APEX_FOLD_CHECKS"];
  const was = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  try {
    // the fold checks (FOLD CHECKS SEAM): red on red.txt; each answer names its lane's worktree, its lint cache, and a child process
    const mod = path.join(r.dir, "checks.mjs");
    fs.writeFileSync(mod, `import fs from "node:fs"; import path from "node:path";
export const prepare = () => ({ ok: true });
export const check = ({ cwd }) => ({ ok: !fs.existsSync(path.join(cwd, "red.txt")), evidence: [path.basename(cwd), path.basename(process.env.APEX_LINT_CACHE || ""), process.pid === ${process.pid} ? "in-test" : "child", fs.readdirSync(cwd).filter((f) => f.endsWith(".txt")).sort().join("+")].join(" ") });\n`);
    Object.assign(process.env, { NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || "child-v8", APEX_FOLD_CHECKS: mod });
    const out = [];
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => assert.fail("the chain measures"), out, k: 3, fan: foldFan({ cwd: r.dir }), env: {} });
    const f = foldCars({ base: r.base, cars: [1, 3, 2].map((pr) => ({ pr, head: r.heads[pr], ref: `c${pr}` })), cwd: r.dir, env: pin, accept: sf.accept });
    sf.cleanup();
    assert.deepEqual(f.cars.map((c) => c.pr), [1, 2]);
    assert.equal(f.dropped.length, 1);
    assert.equal(f.dropped[0].why, "screen-wt-1 screen-lintcache-1 child a.txt+c1.txt+red.txt+shared.txt", "#3 red on the fold #1+#3, measured in lane 1 with lane 1's cache");
    const rows = out.map((v) => `${v.pr}:${v.ok}`);
    assert.deepEqual(rows, ["1:true", "3:false", "2:true"]);
    assert.deepEqual(lanesOf(r.dir), [], "cleanup after the chain");
  } finally {
    for (const k of KEYS) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
    r.rm();
  }
});
