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
import {
  toolingFails, guardFails, probeTargets, unitProbeCar, unitProbeOutcome, runUnitProbes, cleanUnitProbe, screenUnitVerdict, screenUnitProbes,
  readScreen, trainResult, pastTrains, renderManifest, junitPending, JUNIT_WAIT_MS, GUARD_PROBES, UNIT_PROBE_NEXT, PROBE_NEXT, BISECT_NEXT, TRAIN_LABEL,
  readTrainState,
} from "../../tools/ci/merge-train.mjs";
import { REPO } from "../../tools/ci/github-api.mjs";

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
const TOOL = ["tools", "old-tool.mjs"].join("/");
const TOOL_TEST = ["tests", "unit", "old-tool.test.mjs"].join("/");
const ASSERT = "  expect(await liveTracks(page)).toBe(0);";

/** Base: a spec with two assertions, a production file, waits 19, the real tolerance-diff. Cars, each alone green:
 *  #1 drops an assertion (test-only; red alone since #13426 fails a test-only drop), #2 changes js/ (production),
 *  #3 holds only the row that excepts #1's drop (red alone since #15589: the line is still live), #4 and #5 lower waits
 *  by 2, #6 deletes a tool with its test, #7 deletes that test alone, #8 is #1's drop with its row, as a PR carries them. */
function repo({ baseLoose = false } = {}) {
  const dir = scratch("fold-unit-reds-");
  const g = initRepo(dir, { branch: "main" });
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  for (const f of ["tools/check/tolerance-diff.mjs", "tools/lib/cli-args.mjs", "tools/lib/is-main.mjs"]) write(f, fs.readFileSync(path.join(ROOT, f), "utf8"));
  write("tools/check/ratchets.mjs", RATCHETS_STUB);
  write("tests/data/tolerance-exceptions.json", `${JSON.stringify({ exceptions: [] })}\n`);
  write(SPEC, `test("a", async () => {\n${ASSERT}\n  expect(1).toBe(1);\n});\n`);
  write(XJS, "var X = 1;\n");
  write(TOOL, "export const answer = () => 42;\n");
  write(TOOL_TEST, `import { answer } from "../../${TOOL}";\ntest("old tool", () => {\n  assert.equal(answer(), 42);\n});\n`);
  write("waits.txt", "19\n");
  if (baseLoose) write("loose-b.txt", "\n");
  write(".gitignore", "artifacts/\n");
  g("add", "."); g("commit", "-qm", "base");
  const base = g("rev-parse", "HEAD");
  const branch = (name, files) => { g("switch", "-qc", name, base); for (const [f, s] of Object.entries(files)) write(f, s); g("add", "."); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  const DROP = { [SPEC]: `test("a", async () => {\n  expect(1).toBe(1);\n});\n` };
  const ROW = { "tests/data/tolerance-exceptions.json": `${JSON.stringify({ exceptions: [{ file: SPEC, line: ASSERT.trim(), removed: true, reason: "replaced by a VM test" }] })}\n` };
  const heads = {
    1: branch("drop", DROP),
    2: branch("prod", { [XJS]: "var X = 2;\n" }),
    3: branch("except", ROW),
    4: branch("w17", { "waits.txt": "17\n", "w4.txt": "4\n" }),
    5: branch("w15", { "waits.txt": "15\n", "w5.txt": "5\n" }),
    8: branch("drop-with-row", { ...DROP, ...ROW }),
  };
  const without = (name, ...files) => { g("switch", "-qc", name, base); g("rm", "-q", ...files); g("commit", "-qm", name); return g("rev-parse", "HEAD"); };
  heads[6] = without("tool-and-test", TOOL, TOOL_TEST);
  heads[7] = without("test-alone", TOOL_TEST);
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
    // the drop with its exception row in the same car is excused, in either order
    assert.deepEqual(screen(r, [8, 2]).f.cars.map((c) => c.pr), [8, 2]);
    assert.deepEqual(screen(r, [2, 8]).f.cars.map((c) => c.pr), [2, 8]);
    // a row ahead of its drop would excuse a live line (#15589): it is left out as stale, and so is the bare drop
    const s3 = screen(r, [3, 1, 2]);
    assert.deepEqual(s3.f.cars.map((c) => c.pr), [2]);
    const stale = `red on the fold: tolerance-diff: STALE exception ${SPEC} `;
    assert.equal(s3.f.dropped[0].why.slice(0, stale.length), stale);
  } finally { r.rm(); }
});

test("tolerance-diff on the fold reads tools/ (#15746: #15614, #15629 left out): a tool deleted with its test boards, the test deleted alone does not", () => {
  const r = repo();
  try {
    assert.deepEqual(screen(r, [6]).f.cars.map((c) => c.pr), [6], "the test went with its subject");
    const alone = screen(r, [7]).f;
    assert.deepEqual(alone.cars, []);
    assert.match(alone.dropped[0].why, /^red on the fold: tolerance-diff: REMOVED tests\/unit\/old-tool\.test\.mjs: test file deleted/);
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

// ---- UNIT PROBES (#13839, 2026-12-19) ---------------------------------------------------------------------------------
// A red train with failing unit tests or guards and no failed spec used to halve blindly (about 26 of the 55 trains
// closed Dec 16-19). The screen job now probes each car alone on the train's base with the red's own failing files, and
// the build holds a lone culprit. Fixtures follow the real logs: #13450 / #13453 (Structural guards (tooling A),
// tooling-fast FAIL knowledge-retention), #13398 and #13362 (tooling B, tolerance-diff REMOVED), and node 22's TAP for
// the Pure-node unit suites.

const DEPLOY = "claude/f1-game-project-26h3ng";
const sha = (c) => c.repeat(40);
/** A fixture path built so the source-path lint does not read it as a reference. */
const UT = (n) => ["tests", "unit", `${n}.test.mjs`].join("/");
const STAMP = "2026-12-18T01:48:38.2634162Z ";
const LOG = (lines) => lines.map((l) => `${STAMP}${l}`).join("\n");
const RUNNER = "/home/runner/work/f1-game/f1-game/";
const AT = "2026-12-19T03:30:00.000Z";

// ---- 1. the failing files, both formats -------------------------------------------------------------------------------

test("toolingFails: the #13450 tooling-fast block names its file (prefixed, stamped)", () => {
  const f = toolingFails(LOG([
    `[tooling-fast] PASS  160/351 ${UT("a")} duration=1s`,
    `[tooling-fast] FAIL  161/351 ${UT("knowledge-retention")} duration=13.0s exit=1 loadavg=7.64 5.01 2.22`,
    "[tooling-fast]   | failed 1 subtest(s):",
    "[tooling-fast]   | not ok 5 - a Re-measure-by date in the past fails: re-measure, or archive the note",
    "[tooling-fast]   |   error: |-",
    "[tooling-fast]   |     the measured fact is older than its own expiry",
    "[tooling-fast] FAIL 1 of 351",
  ]));
  assert.deepEqual([...f.keys()], [UT("knowledge-retention")]);
  assert.deepEqual(f.get(UT("knowledge-retention")).names, ["a Re-measure-by date in the past fails: re-measure, or archive the note"]);
});

// node 22's own TAP (a bare `node --test` / run-group): a failing test, a suite whose nested subtest failed (indented:
// not a top-level failure), a TODO, a pass, and a file that threw at load (its path is the test's name).
const TAP = LOG([
  "TAP version 13",
  "# Subtest: a fails",
  "not ok 2 - a fails",
  "  ---",
  "  duration_ms: 0.402577",
  "  type: 'test'",
  `  location: '${RUNNER}${UT("hud-status-stack")}:3:1'`,
  "  failureType: 'testCodeFailure'",
  "  error: '1 == 2'",
  "  code: 'ERR_ASSERTION'",
  "  stack: |-",
  `    TestContext.<anonymous> (file://${RUNNER}${UT("hud-status-stack")}:3:32)`,
  "  ...",
  "# Subtest: suite",
  "    # Subtest: inner fails",
  "    not ok 1 - inner fails",
  "      ---",
  `      location: '${RUNNER}${UT("steer-presets")}:4:38'`,
  "      error: |-",
  "        The expression evaluated to a falsy value:",
  "      ...",
  "    1..1",
  "not ok 3 - suite",
  "  ---",
  `  location: '${RUNNER}${UT("steer-presets")}:4:1'`,
  "  failureType: 'subtestsFailed'",
  "  error: |-",
  "    1 subtest failed",
  "    in the suite",
  "  code: 'ERR_TEST_FAILURE'",
  "  ...",
  "not ok 4 - later # TODO",
  "  ---",
  `  location: '${RUNNER}${UT("todo-only")}:9:1'`,
  "  ...",
  "ok 5 - b passes",
  "# Error [ERR_MODULE_NOT_FOUND]: Cannot find module",
  `# Subtest: ${UT("load-throws")}`,
  `not ok 6 - ${UT("load-throws")}`,
  "  ---",
  `  location: '${RUNNER}${UT("load-throws")}:1:1'`,
  "  error: 'test failed'",
  "  ...",
  "not ok 7 - outside the tree",
  "  ---",
  `  location: '${RUNNER}${["tests", "unit", "..", "..", "etc", "x.test.mjs"].join("/")}:1:1'`,
  "  ...",
  "1..7",
  "# fail 4",
]);

test("toolingFails: node --test TAP names each top-level failure's file from its location; nested, TODO and `..` are not", () => {
  const f = toolingFails(TAP);
  assert.deepEqual([...f.keys()].sort(), [UT("hud-status-stack"), UT("load-throws"), UT("steer-presets")]);
  assert.deepEqual(f.get(UT("hud-status-stack")), { names: ["a fails"], lines: ["1 == 2"] });
  assert.deepEqual(f.get(UT("steer-presets")), { names: ["suite"], lines: ["1 subtest failed", "in the suite"] }, "the suite, not its indented subtest");
  assert.deepEqual(f.get(UT("load-throws")).names, [UT("load-throws")], "a load failure names its own file");
  assert.equal(toolingFails(LOG(["ok 1 - fine", "# fail 0"])).size, 0);
});

test("guardFails: tolerance-diff's REMOVED / LOOSENED lines (#13398, #13362) name the guard and its files", () => {
  const g = guardFails(LOG([
    `REMOVED ${UT("hud-status-stack")}: assertion removed   expect(HUD_JS, /--hud-cluster-y/,`,
    `REMOVED ${UT("hud-status-stack")}: assertion removed   expect(HUD_JS, /colBot/,`,
    `REMOVED ${UT("steer-presets")}: assertion removed   expect(SRC, /return "custom"/);`,
    "tolerance-diff: 3 loosened, 0 excepted, 0 stale, 0 idle exception row(s), 2 production file(s) changed",
  ]));
  assert.deepEqual([...g.keys()], ["tolerance-diff"]);
  assert.deepEqual(g.get("tolerance-diff").files, [UT("hud-status-stack"), UT("steer-presets")]);
  const spec = ["tests", "specs", "multiplayer-scan-cancel.spec.js"].join("/");
  assert.deepEqual(guardFails(LOG([`REMOVED ${spec}: assertion removed   expect(await liveTracks(page)).toBe(0);`])).get("tolerance-diff").files, [spec], "#13362: a spec's assertion is the guard's too");
  assert.equal(guardFails(LOG([`excepted ${UT("x")}: toBeLessThan 3 -> 4 (ok)`])).size, 0);
  assert.deepEqual(GUARD_PROBES["tolerance-diff"].argv(sha("a")), ["tools/check/tolerance-diff.mjs", "--base", sha("a")]);
  // The probe's targets: unit files from both formats, guards by name.
  assert.deepEqual(probeTargets([TAP, LOG([`REMOVED ${UT("steer-presets")}: assertion removed   x`])]),
    { units: [UT("hud-status-stack"), UT("load-throws"), UT("steer-presets")], guards: ["tolerance-diff"] });
});

// ---- 2. the probes ------------------------------------------------------------------------------------------------------

const CARS = [{ pr: 13440, head: sha("b"), ref: "claude/a" }, { pr: 13450, head: sha("c"), ref: "claude/b" }, { pr: 13453, head: sha("d"), ref: "claude/c" }];
const M = { base: sha("a"), cars: CARS };
const TRAIN = { number: 13460, head: { sha: sha("e"), ref: "train/t-13460" } };
const FOLD = { 13440: sha("1"), 13450: sha("2"), 13453: sha("3") };
const fold = (car) => ({ head: FOLD[car.pr] });
const quiet = { git: () => ({ status: 0 }), now: Date.parse(AT), log: () => {} };
/** A probe that is red on `red` (fold shas), recording every call. */
const prober = (red, calls = []) => (o) => (calls.push(o), red.includes(o.sha) ? { state: "code-red", jobs: ["a Re-measure-by date in the past fails"] } : { state: "green", jobs: [] });

test("3-car red whose unit file fails only with car 2: the probe names #13450 alone, the others ride", () => {
  const calls = [];
  const row = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober([FOLD[13450]], calls), fold, ...quiet });
  assert.deepEqual(row.cars.map((c) => [c.pr, c.state]), [[13440, "clear"], [13450, "culprit"], [13453, "clear"]]);
  assert.deepEqual(calls.map((c) => [c.sha, c.fresh]), [[sha("a"), false], [FOLD[13440], false], [FOLD[13450], false], [FOLD[13450], true], [FOLD[13453], false]],
    "the base first (control), each car once, the red one retried fresh");
  assert.deepEqual([row.train, row.head, row.base, row.at, row.units, row.guards], [13460, sha("e"), sha("a"), AT, [UT("knowledge-retention")], []]);
  const o = unitProbeOutcome(row);
  assert.deepEqual([o.state, o.culprits.map((c) => [c.pr, c.head])], ["culprit", [[13450, sha("c")]]]);
});

test("an interaction red (every car green alone) falls back to halving; so does every car red, and no verdict", () => {
  const all = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober([]), fold, ...quiet });
  const o = unitProbeOutcome(all);
  assert.deepEqual(o, { state: "fallback", why: "every car is green alone (an interaction red: two cars that fail only together, or a flake): the bisect halves" });
  const every = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober(Object.values(FOLD)), fold, ...quiet });
  assert.equal(unitProbeOutcome(every).state, "fallback", "every car red alone: not one car's red");
  const noFold = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober([]), fold: () => ({ error: "conflicts in a.js" }), ...quiet });
  assert.deepEqual(noFold.cars.map((c) => c.state), ["unknown", "unknown", "unknown"]);
  assert.equal(unitProbeOutcome(noFold).state, "fallback");
});

test("a red probe is retried once before it frames a car: red then green is no verdict", () => {
  let n = 0;
  const flaky = ({ sha: s }) => (s === FOLD[13450] && n++ === 0 ? { state: "code-red", jobs: ["x"] } : { state: "green", jobs: [] });
  const v = unitProbeCar({ car: CARS[1], fold, probe: flaky });
  assert.deepEqual(v, { state: "unknown", why: "red, then green on its retry: a flake frames no car" });
  assert.equal(unitProbeCar({ car: CARS[1], fold, probe: () => ({ error: "tip gate: worktree add failed" }) }).state, "unknown");
  let k = 0;
  assert.equal(unitProbeCar({ car: CARS[1], fold, probe: () => (k++ ? { error: "boom" } : { state: "code-red", jobs: [] }) }).state, "unknown", "a retry that cannot run frames nobody");
  // With the flake on car 2, a 3-car red has no culprit: it halves.
  n = 0;
  const row = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: flaky, fold, ...quiet });
  assert.equal(unitProbeOutcome(row).state, "fallback");
});

test("a base red on the same tests is no car's red; nothing to probe returns null; the budget leaves the rest unknown", () => {
  const baseRed = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober([sha("a"), FOLD[13450]]), fold, ...quiet });
  assert.deepEqual(baseRed.cars.map((c) => c.state), ["unknown", "unknown", "unknown"]);
  assert.equal(unitProbeOutcome(baseRed).state, "fallback");
  assert.equal(runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [], guards: [] }, probe: prober([]), fold, ...quiet }), null, "no target");
  assert.equal(runUnitProbes({ train: TRAIN, manifest: { base: sha("a"), cars: [CARS[0]] }, targets: { units: [UT("x")], guards: [] }, probe: prober([]), fold, ...quiet }), null, "a lone car is already the culprit");
  assert.equal(runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("x")], guards: [] }, moved: [13440, 13453], probe: prober([]), fold, ...quiet }), null, "moved cars are left off");
  let t = 0;
  const slow = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("x")], guards: [] }, probe: prober([]), fold, clock: () => (t += 4 * 60_000), budgetMs: 10 * 60_000, ...quiet });
  assert.deepEqual(slow.cars.map((c) => c.state), ["clear", "clear", "unknown"]);
  assert.equal(slow.cars[2].why, "not probed: the 10 min probe budget is spent");
  assert.equal(runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("x")], guards: [] }, probe: () => { throw new Error("boom"); }, fold, ...quiet }), null, "never throws");
});

test("a guard red (#13398 tolerance-diff): the default probe runs the guard on each fold with --base the train's base", () => {
  // The default probe is runTipGate; here only its arguments are pinned through an injected probe on the same path.
  const calls = [];
  const row = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [], guards: ["tolerance-diff", "not-a-guard"] }, probe: prober([FOLD[13453]], calls), fold, ...quiet });
  assert.deepEqual(row.guards, ["tolerance-diff"], "an unknown guard name is dropped");
  assert.deepEqual(unitProbeOutcome(row).culprits.map((c) => c.pr), [13453]);
});

// ---- 3. screen.json → the build → the close mark → planTrain ---------------------------------------------------------

test("cleanUnitProbe / readScreen / screenUnitVerdict: the screen's row reaches the build only for that train, head and base", () => {
  const row = runUnitProbes({ train: TRAIN, manifest: M, targets: { units: [UT("knowledge-retention")], guards: [] }, probe: prober([FOLD[13450]]), fold, ...quiet });
  const sc = readScreen(JSON.stringify({ tip: sha("a"), cars: [], unitProbe: row }));
  assert.deepEqual(sc.unitProbe, row);
  assert.deepEqual(readScreen(JSON.stringify({ skip: "train #13460 is open", unitProbe: row })).unitProbe, row, "beside a skip too");
  assert.equal(readScreen(JSON.stringify({ tip: sha("a"), cars: [] })).unitProbe, undefined);
  for (const bad of [{ ...row, head: "x" }, { ...row, cars: [] }, { ...row, units: ["../x"], guards: [] }, { ...row, cars: [{ ...row.cars[0], state: "maybe" }] }, { ...row, cars: [row.cars[0], row.cars[0]] }, { ...row, at: "never" }]) {
    assert.equal(cleanUnitProbe(bad), null, JSON.stringify(bad).slice(0, 80));
  }
  const v = screenUnitVerdict(sc, { train: 13460, head: sha("e"), base: sha("a") });
  assert.deepEqual([v.state, v.culprits.map((c) => c.pr)], ["culprit", [13450]]);
  assert.equal(screenUnitVerdict(sc, { train: 13461, head: sha("e"), base: sha("a") }), null, "another train");
  assert.equal(screenUnitVerdict(sc, { train: 13460, head: sha("f"), base: sha("a") }), null, "a new head");
  assert.equal(screenUnitVerdict(sc, { train: 13460, head: sha("e"), base: sha("9") }), null, "another base");
  assert.equal(screenUnitVerdict(null, { train: 13460, head: sha("e"), base: sha("a") }), null, "no screen file");
});

test("the close mark's unitProbe round-trips through trainResult and pastTrains; a merged train drops it", () => {
  const unitProbe = { base: sha("a"), at: AT, culprits: [{ pr: 13450, head: sha("c") }] };
  const body = `${renderManifest(M)}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", why: "CI failure on the train head", unitProbe })} -->`;
  assert.deepEqual(trainResult(body).unitProbe, unitProbe);
  const pr = { number: 13460, head: { ref: "train/t-13460", repo: { full_name: REPO } }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], base: { ref: DEPLOY }, closed_at: AT, merged_at: null, body };
  assert.deepEqual(pastTrains([pr])[0].unitProbe, unitProbe);
  assert.equal(pastTrains([{ ...pr, merged_at: AT }])[0].unitProbe, undefined);
  const junk = `${renderManifest(M)}\n<!-- merge-train-result ${JSON.stringify({ outcome: "red", unitProbe: { base: "x", at: AT, culprits: [] } })} -->`;
  assert.equal(trainResult(junk).unitProbe, undefined);
  assert.notEqual(UNIT_PROBE_NEXT, PROBE_NEXT);
  assert.notEqual(UNIT_PROBE_NEXT, BISECT_NEXT);
});

test("screenUnitProbes probes only a red whose every failed job names a unit file or guard and no failed spec", () => {
  const unitJob = { id: 101, name: "Structural guards (tooling A)", conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] };
  const guardJob = { id: 102, name: "Structural guards (tooling B)", conclusion: "failure", steps: [{ name: "Test tolerances are not loosened (draft pair)", conclusion: "failure" }] };
  const lintJob = { id: 103, name: "Workflow and shader lints", conclusion: "failure", steps: [{ name: "Lint", conclusion: "failure" }] };
  const logs = { 101: LOG([`[tooling-fast] FAIL  161/351 ${UT("knowledge-retention")} duration=13.0s exit=1`, "[tooling-fast]   | not ok 5 - a"]),
    102: LOG([`REMOVED ${UT("steer-presets")}: assertion removed   x`]), 103: LOG(["Error: lint failed"]) };
  const state = (o = {}) => ({ m: M, d: { close: true, outcome: "red", why: "w", early: true }, ciRun: { id: 7, status: "in_progress" }, ...o });
  const go = (jobs, o = {}) => {
    let probed = null;
    const r = screenUnitProbes({ train: TRAIN, state: state(o.state), request: (p) => (p.startsWith("actions/runs/7/jobs") ? { json: { jobs } } : { error: `unexpected ${p}` }), jobLog: (id) => logs[id] || "",
      runFailed: () => o.specs || [], ...quiet, probe: (x) => { probed ??= []; probed.push(x); return { state: "green", jobs: [] }; }, fold });
    return { r, probed };
  };
  const both = go([unitJob, guardJob, { id: 9, name: "ok", conclusion: "success" }]);
  assert.deepEqual([both.r.units, both.r.guards, both.r.cars.length], [[UT("knowledge-retention")], ["tolerance-diff"], 3]);
  assert.equal(go([unitJob, lintJob]).r, null, "a job no unit file or guard explains: halving as before");
  assert.equal(go([unitJob], { specs: ["tests/specs/smoke.spec.js"] }).r, null, "a failed spec: the SUSPECT PROBES' red");
  assert.equal(go([unitJob], { state: { d: { outcome: "stale" } } }).r, null, "not red");
  assert.equal(go([]).r, null, "no failed job");
  assert.equal(go([unitJob], { state: { m: null } }).probed, null, "no manifest: nothing runs");
});

// ---- 4. fail-fast waits for its junit ---------------------------------------------------------------------------------

test("junitPending: a failed spec leg waits for its junit artifact (up to JUNIT_WAIT_MS); other jobs close at once", () => {
  const done = Date.parse("2026-12-19T03:00:00Z");
  const leg = { name: "Selected specs (change-aware gate) (menus-1)", started_at: "2026-12-19T02:50:00Z", completed_at: "2026-12-19T03:00:00Z",
    steps: [{ name: "Run specs", conclusion: "failure" }, { name: "Spec timings (junit — a green run's durations are the point)", conclusion: "success" }] };
  const art = (name, created_at) => ({ name, created_at, expired: false });
  const wait = (what) => `${leg.name}: its junit artifact is ${what} yet (30 s after it failed; the close waits up to 5 min)`;
  assert.equal(junitPending({ job: leg, artifacts: [], now: done + 30_000 }), wait("not listed"));
  assert.equal(junitPending({ job: leg, artifacts: null, now: done + 30_000 }), wait("unread"));
  assert.equal(junitPending({ job: leg, artifacts: [art("spec-timings-junit-selected-menus-1-0", "2026-12-19T02:59:58Z")], now: done + 30_000 }), null, "listed: close");
  assert.equal(junitPending({ job: leg, artifacts: [art("spec-timings-junit-selected-menus-1-0", "2026-12-19T01:00:00Z")], now: done + 30_000 }), wait("not listed"), "an older run attempt's artifact is not this job's");
  assert.equal(junitPending({ job: leg, artifacts: [], now: done + JUNIT_WAIT_MS + 1 }), null, "past the cap: close anyway");
  const skipped = { ...leg, steps: [leg.steps[0], { ...leg.steps[1], conclusion: "skipped" }] };
  assert.equal(junitPending({ job: skipped, artifacts: [], now: done + 30_000 }), null, "no upload ran: nothing is coming");
  assert.equal(junitPending({ job: { ...leg, steps: [{ name: "Run tests", conclusion: "failure" }] }, artifacts: [], now: done + 30_000 }), null, "a unit job uploads no junit");
});

test("readTrainState: a fail-fast spec leg is held while its junit is not listed, then closes once it is", async () => {
  const now = Date.parse("2026-12-19T03:00:30Z");
  const train = { number: 13460, head: { sha: sha("e"), ref: "train/t-13460" }, labels: [{ name: "land" }, { name: TRAIN_LABEL }], created_at: "2026-12-19T02:00:00Z", body: renderManifest(M) };
  const leg = { id: 55, name: "Selected specs (change-aware gate) (menus-1)", conclusion: "failure", started_at: "2026-12-19T02:50:00Z", completed_at: "2026-12-19T03:00:00Z",
    steps: [{ name: "Run specs", conclusion: "failure" }, { name: "Spec timings (junit — a green run's durations are the point)", conclusion: "success" }] };
  const reads = (artifacts) => {
    const seen = [];
    const request = (p) => {
      seen.push(p.replace(/\?.*$/, ""));
      if (p.startsWith("pulls/")) { const c = CARS.find((x) => p === `pulls/${x.pr}`); return { json: { number: c.pr, state: "open", head: { sha: c.head }, base: { ref: DEPLOY, repo: { full_name: REPO } }, labels: [{ name: "land" }] } }; }
      if (p.includes("check-runs")) return { json: { check_runs: [] } };
      if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [{ id: 7, status: "in_progress", head_sha: sha("e"), created_at: "2026-12-19T02:40:00Z" }] } };
      if (p.startsWith("actions/runs/7/jobs")) return { json: { jobs: [leg] } };
      if (p.startsWith("actions/runs/7/artifacts")) return { json: { artifacts } };
      if (p.includes("/statuses") || p.includes("/status")) return { json: { state: "pending", statuses: [] } };
      return { json: {} };
    };
    return { request, seen };
  };
  const said = [];
  const held = reads([]);
  const a = await readTrainState(train, { request: held.request, now, jobLog: () => "Error: expect(received).toBe(expected)", log: (s) => said.push(s) });
  assert.deepEqual(a.d, { close: false }, "held: the run is still in progress and nothing else closes it");
  assert.equal(held.seen.filter((p) => p === "actions/runs/7/artifacts").length, 1);
  assert.deepEqual(said.filter((s) => s.startsWith("  fail-fast held")), [`  fail-fast held: ${leg.name}: its junit artifact is not listed yet (30 s after it failed; the close waits up to 5 min)`]);
  const ready = reads([{ name: "spec-timings-junit-selected-menus-1-0", created_at: "2026-12-19T02:59:59Z", expired: false }]);
  const b = await readTrainState(train, { request: ready.request, now, jobLog: () => "Error: expect(received).toBe(expected)" });
  assert.deepEqual([b.d.close, b.d.outcome, b.d.early], [true, "red", true]);
});
