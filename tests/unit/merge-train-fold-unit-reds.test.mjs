// @ts-check
// FOLD-ONLY UNIT REDS (#13426 R10 E4): trains #13392 and #13398 closed red on tolerance-diff and #13431 on ratchets.test's
// slack rule, each car green alone. The screen now runs both on the fold (tools/ci/merge-train.mjs foldGuards, looseRun):
// a red names the folded car, the tip's own red names none, and a check with no verdict fails the screen.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { foldCars, foldGuards, gitIn, looseLines, looseRun, measureFold, screenFold } from "../../tools/ci/merge-train.mjs";
import { ratchetsOnMerge } from "../../tools/ci/merge-gate.mjs";

const scratch = (prefix) => { const d = path.join(ROOT, "artifacts", "tmp"); fs.mkdirSync(d, { recursive: true }); return fs.mkdtempSync(path.join(d, prefix)); };
const pin = { GIT_AUTHOR_DATE: "2026-12-18T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-18T00:00:00Z" };

// A ratchets.mjs stand-in with the real one's check-mode shape: one tree metric (waitForTimeout, ceiling 21, slack 4)
// read from waits.txt, a second LOOSE row while loose-b.txt exists, LOOSE advisory under a non-pull_request event.
const RATCHETS_STUB = `import fs from "node:fs";
if (process.argv.includes("--base")) process.exit(0);
const n = Number(fs.readFileSync("waits.txt", "utf8"));
const rows = [];
if (n > 21) { console.log("OVER   (tree) waitForTimeout: " + n + " > ceiling 21 (+" + (n - 21) + ")"); process.exit(1); }
if (21 - n > 4) rows.push("(tree) waitForTimeout: " + n + " but ceiling 21 (slack " + (21 - n) + " > 4)");
if (fs.existsSync("loose-b.txt")) rows.push("(tree) other: 1 but ceiling 9 (slack 8 > 1)");
const ev = process.env.GITHUB_EVENT_NAME || "";
const adv = ev !== "" && ev !== "pull_request";
for (const r of rows) console.log("LOOSE  " + r + " — lower it: node tools/check/ratchets.mjs --update --lower-only" + (adv ? " (advisory on " + ev + ")" : ""));
process.exit(rows.length && !adv ? 1 : 0);
`;
// Fixture paths are joined so docs-integrity reads them as strings, not file pointers.
const SPEC = ["tests/specs", "a.spec.js"].join("/");
const XJS = ["js", "x.js"].join("/");
const ASSERT = "  expect(await liveTracks(page)).toBe(0);";

/** Base: a spec with two assertions, a production file, waits 19, the real tolerance-diff. Cars, each alone green:
 *  #1 drops an assertion (test-only; red alone since #13426 fails a test-only drop), #2 changes js/ (production),
 *  #3 excepts #1's drop, #4 and #5 lower waits by 2. */
function repo({ baseLoose = false } = {}) {
  const dir = scratch("fold-unit-reds-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  for (const f of ["tools/check/tolerance-diff.mjs", "tools/lib/cli-args.mjs", "tools/lib/is-main.mjs"]) write(f, fs.readFileSync(path.join(ROOT, f), "utf8"));
  write("tools/check/ratchets.mjs", RATCHETS_STUB);
  write("tests/data/tolerance-exceptions.json", `${JSON.stringify({ exceptions: [] })}\n`);
  write(SPEC, `test("a", async () => {\n${ASSERT}\n  expect(1).toBe(1);\n});\n`);
  write(XJS, "var X = 1;\n");
  write("waits.txt", "19\n");
  if (baseLoose) write("loose-b.txt", "\n");
  write(".gitignore", "artifacts/\n");
  g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, files) => { g("switch", "-qc", name, base); for (const [f, s] of Object.entries(files)) write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const heads = {
    1: branch("drop", { [SPEC]: `test("a", async () => {\n  expect(1).toBe(1);\n});\n` }),
    2: branch("prod", { [XJS]: "var X = 2;\n" }),
    3: branch("except", { "tests/data/tolerance-exceptions.json": `${JSON.stringify({ exceptions: [{ file: SPEC, line: ASSERT.trim(), removed: true, reason: "replaced by a VM test" }] })}\n` }),
    4: branch("w17", { "waits.txt": "17\n", "w4.txt": "4\n" }),
    5: branch("w15", { "waits.txt": "15\n", "w5.txt": "5\n" }),
  };
  g("switch", "-q", "main");
  return { dir, g, base, heads, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
// #5 lowers waits on top of #4 (the fold's value is the cumulative one): give it #4's parent so the two merge clean.
function rebaseW15(r) {
  r.g("switch", "-qc", "w15b", r.heads[4]);
  fs.writeFileSync(path.join(r.dir, "waits.txt"), "15\n"); fs.writeFileSync(path.join(r.dir, "w5.txt"), "5\n");
  r.g("add", "."); r.g("commit", "-qm", "w15b");
  r.heads[5] = r.g("rev-parse", "HEAD");
  r.g("switch", "-q", "main");
}
/** The real child processes for git, tolerance-diff and the ratchets stand-in; every `node --test` guard green. */
const runs = [];
const fixtureRun = (exe, argv, o) => { runs.push(argv.join(" ")); return argv[0] === "--test" ? { status: 0, stdout: "" } : spawnSync(exe, argv, o); };
/** The screen's check on the fixture: merge-gate's real ratchetsOnMerge under looseRun, then foldGuards. */
const check = (reds) => ({ cwd, changed }) => {
  const loose = [];
  const g = ratchetsOnMerge({ cwd, run: looseRun(loose, fixtureRun) });
  if (!g.ok) return g;
  return foldGuards({ cwd, changed, run: fixtureRun, env: { PATH: process.env.PATH || "" }, loose,
    tip: { reds, reset: (c) => { spawnSync("git", ["read-tree", "-u", "--reset", "HEAD"], { cwd: c }); } } });
};
function screen(r, prs, { k = 1 } = {}) {
  const out = [], reds = new Map();
  const sf = screenFold({ tip: r.base, cwd: r.dir, check: check(reds), out, env: {}, k });
  const cars = prs.map((pr) => ({ pr, head: r.heads[pr], ref: `c${pr}` }));
  try {
    const f = foldCars({ base: r.base, cars, cwd: r.dir, env: pin, accept: sf.accept });
    return { f, out };
  } finally { sf.cleanup(); }
}
const withEvent = (ev, fn) => {
  const was = process.env.GITHUB_EVENT_NAME;
  process.env.GITHUB_EVENT_NAME = ev;
  try { return fn(); } finally { if (was === undefined) delete process.env.GITHUB_EVENT_NAME; else process.env.GITHUB_EVENT_NAME = was; }
};

test("tolerance-diff on the fold (#13392, #13398, #13426): a test-only assertion drop is red in any order, so the drop is left out with the finding as its why and the production car rides", () => {
  const r = repo();
  try {
    const { f, out } = screen(r, [1, 2]);
    assert.deepEqual(f.cars.map((c) => c.pr), [2], "#1 is left out (its drop fails alone, test-only or not), #2 boards");
    assert.equal(f.dropped.length, 1);
    assert.equal(f.dropped[0].pr, 1);
    assert.match(f.dropped[0].why, /^red on the fold: tolerance-diff: REMOVED tests\/specs\/a\.spec\.js: assertion removed {3}expect\(await liveTracks\(page\)\)\.toBe\(0\);/);
    assert.deepEqual(out.map((v) => `${v.pr}:${v.ok}`), ["1:false", "2:true"]);
    // the order does not matter: beside a production change already aboard, the drop is still the named one
    const s2 = screen(r, [2, 1]);
    assert.deepEqual(s2.f.cars.map((c) => c.pr), [2]);
    assert.equal(s2.f.dropped[0].pr, 1);
    // with the exception row aboard first, the drop is excused and all three ride
    assert.deepEqual(screen(r, [3, 1, 2]).f.cars.map((c) => c.pr), [3, 1, 2]);
  } finally { r.rm(); }
});

test("ratchets LOOSE on the fold (#13431): green under the land.yml event before, now the car that leaves the ceiling over its slack is left out", () => {
  const r = repo();
  rebaseW15(r);
  try {
    // The hole: merge-gate's ratchetsOnMerge as the screen ran it (a schedule/workflow_run event) passes a LOOSE fold.
    const wt = path.join(r.dir, "artifacts", "loose-wt");
    r.g("worktree", "add", "-q", "--detach", wt, r.base);
    r.g("-C", wt, "read-tree", "-u", "--reset", `${r.heads[5]}^{tree}`);
    const plain = (exe, argv, o) => (argv[0] === "--test" ? { status: 0 } : spawnSync(exe, argv, o));
    assert.equal(withEvent("workflow_run", () => ratchetsOnMerge({ cwd: wt, run: plain })).ok, true, "the advisory event let the LOOSE fold through");
    const stash = [];
    assert.equal(withEvent("workflow_run", () => ratchetsOnMerge({ cwd: wt, run: looseRun(stash, plain) })).ok, true, "looseRun leaves the gate's verdict to its OVER rows");
    assert.deepEqual(stash, ["(tree) waitForTimeout: 15 but ceiling 21 (slack 6 > 4)"], "and hands the LOOSE row, judged as on a pull_request, to foldGuards");
    r.g("worktree", "remove", "--force", wt);

    const { f, out } = withEvent("workflow_run", () => screen(r, [4, 5]));
    assert.deepEqual(f.cars.map((c) => c.pr), [4], "#4 alone (17: slack 4) holds");
    assert.equal(f.dropped[0].pr, 5);
    assert.match(f.dropped[0].why, /^red on the fold: ratchets\.mjs LOOSE: \(tree\) waitForTimeout: 15 but ceiling 21 \(slack 6 > 4\) — the fold leaves the ceiling over its slack/);
    assert.deepEqual(out.map((v) => `${v.pr}:${v.ok}`), ["4:true", "5:false"]);
  } finally { r.rm(); }
});

test("TIP-RED PRE-CHECK for LOOSE: a row the tip already carries refuses no car; a new row beside it still does", () => {
  const r = repo({ baseLoose: true });
  rebaseW15(r);
  try {
    const { f } = screen(r, [4, 5]);
    assert.deepEqual(f.cars.map((c) => c.pr), [4], "#4 rides beside the tip's own LOOSE row");
    assert.match(f.dropped[0].why, /ratchets\.mjs LOOSE: \(tree\) waitForTimeout: 15/);
    assert.match(f.dropped[0].why, /red on the tip too, not the car's: ratchets\.mjs LOOSE \(1 row\(s\)\)\)$/);
  } finally { r.rm(); }
});

test("a fold check with no verdict names no car: foldGuards says fatal, measureFold keeps it, the screen throws", () => {
  const r = repo();
  try {
    const broken = (exe, argv, o) => (String(argv[0]).endsWith("tolerance-diff.mjs") ? { status: 2, stdout: "", stderr: "tolerance-diff: cannot read the diff\n" } : fixtureRun(exe, argv, o));
    const v = foldGuards({ cwd: r.dir, changed: [XJS], run: broken });
    assert.deepEqual(v, { ok: false, fatal: true, evidence: "no verdict on the fold (names no car): tolerance-diff: tolerance-diff: cannot read the diff" });
    const wt = path.join(r.dir, "artifacts", "fatal-wt");
    r.g("worktree", "add", "-q", "--detach", wt, r.base);
    const m = measureFold({ wt, tree: r.g("rev-parse", `${r.heads[2]}^{tree}`), changed: [XJS], git: (a, o) => gitIn(o?.cwd || wt)(a, o), check: () => v });
    assert.deepEqual(m, { r: { ok: false, evidence: v.evidence, fatal: true } });
    r.g("worktree", "remove", "--force", wt);
    const sf = screenFold({ tip: r.base, cwd: r.dir, check: () => v, out: [], env: {} });
    try {
      assert.throws(() => foldCars({ base: r.base, cars: [{ pr: 2, head: r.heads[2], ref: "c2" }], cwd: r.dir, env: pin, accept: sf.accept }),
        /^Error: screen failed: no verdict on the fold \(names no car\): tolerance-diff/);
    } finally { sf.cleanup(); }
  } finally { r.rm(); }
});

test("looseRun: only ratchets.mjs check mode is re-judged; an OVER row stays the gate's red; other steps run as given", () => {
  const calls = [];
  const fake = (out, status) => (exe, argv, o) => { calls.push({ argv, ev: o.env?.GITHUB_EVENT_NAME }); return { status, stdout: out }; };
  const loose = "LOOSE  (tree) waitForTimeout: 15 but ceiling 21 (slack 6 > 4) — lower it: x\n";
  const st = [];
  assert.equal(looseRun(st, fake(loose, 1))("node", ["tools/check/ratchets.mjs"], { env: { GITHUB_EVENT_NAME: "schedule", K: "1" } }).status, 0);
  assert.deepEqual(st, ["(tree) waitForTimeout: 15 but ceiling 21 (slack 6 > 4)"]);
  assert.equal(calls[0].ev, undefined, "run as on a pull_request run: no event name");
  const st2 = [];
  assert.equal(looseRun(st2, fake(`OVER   js/game.js lines: 9 > ceiling 8 (+1)\n${loose}`, 1))("node", ["tools/check/ratchets.mjs"], {}).status, 1);
  assert.deepEqual(st2, [], "an OVER fold is the gate's refusal as before");
  calls.length = 0;
  assert.equal(looseRun([], fake(loose, 1))("node", ["tools/check/ratchets.mjs", "--base", "HEAD"], { env: { GITHUB_EVENT_NAME: "schedule" } }).status, 1);
  assert.equal(calls[0].ev, "schedule", "--base and the --test steps are untouched");
  assert.deepEqual(looseLines("x\nLOOSE  a — b\n::warning::LOOSE no\n"), ["a"]);
});
