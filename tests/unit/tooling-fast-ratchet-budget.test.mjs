// tooling-fast-ratchet-budget.test.mjs — #15300: the local --changed floor judges size growth by the commit hook's own
// budget (ratchets.mjs --auto-raise, dry), names what the hook would raise, writes nothing, and runs the quick guards
// first. A real git fixture carries a copy of ratchets.mjs, so the budget, the measuring and the verdict are the real ones.
//
// Run: node --test tests/unit/tooling-fast-ratchet-budget.test.mjs
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { DEPLOY_BRANCH } from "../../tools/ci/pick-tests.mjs";
import { HOOK_GROWTH_TESTS, hookAbsorb, lastReport, localFloorOptions, runToolingFast } from "../../tools/ci/tooling-fast.mjs";

// ci.yml points these at its own base (or APEX_RATCHET_ABSOLUTE on a push or train run); the fixture has its own.
for (const k of Object.keys(process.env)) if (k.startsWith("APEX_RATCHET")) delete process.env[k];

const PIN = "assert." + "match(x, /y/);\n"; // split so this file is no pin itself
const UNIT = ["tests", "unit"].join("/"), CODE = ["js", "a.js"].join("/");   // fixture paths, built so they are no repo-path reference
const CEILING = "at or under";

/** A topic branch off a deploy branch with two pins (ceiling 2, absorb 5) and a 10-line file (ceiling 10). */
function fixture(t, { extra = "" } = {}) {
  const dir = mkTmpDir("apex-hook-growth-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = gitIn(dir);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  initRepo(dir);
  for (const f of ["tools/check/ratchets.mjs", "tools/check/merge-hygiene.mjs", "tools/lib/cli-args.mjs"]) put(f, fs.readFileSync(path.join(ROOT, f), "utf8"));
  put(".gitignore", "artifacts/\n");
  put("tests/data/ratchets.json", JSON.stringify({ files: { [CODE]: { lines: 10 } }, tree: { assertPins: { ceiling: 2, slack: 20, absorb: 5 } } }));
  put(CODE, "a\n".repeat(9));
  put(`${UNIT}/pins.mjs`, PIN + PIN);
  put("gate.test.mjs", `import { test } from "node:test"; import assert from "node:assert/strict";
import { load, measure, relativize, verdict } from "./tools/check/ratchets.mjs";
test("${CEILING}", async () => assert.deepEqual(verdict(await relativize(await measure(load()))).over.map((r) => r.metric), []));
${extra}`);
  commitAll(dir, "base");
  git("branch", "-f", DEPLOY_BRANCH);
  git("checkout", "-q", "-b", "claude/topic-1");
  const file = path.join(dir, "gate.test.mjs"), rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const run = async (over = {}) => {
    const before = git("status", "--porcelain");
    const logPath = path.join(dir, "artifacts/suite.log");
    const r = await runToolingFast([file], { jobs: 1, logPath, localTimingsPath: null, quiet: true,
      hookGrowth: { root: dir, tests: { [rel]: { [CEILING]: "*" } } }, ...over });
    assert.equal(git("status", "--porcelain"), before, "the floor wrote no tracked or untracked file");
    const log = fs.readFileSync(logPath, "utf8");
    return { ok: r.ok, raises: log.split("\n").filter((l) => l.startsWith("[tooling-fast] hook-growth: ")), log };
  };
  // Staged too: under CI the pin counters read the index, locally the working tree (ratchets.mjs pinIndexOnly).
  const edit = (rel, text) => { put(rel, text); git("add", "--", rel); };
  return { edit, run };
}

test("growth inside the hook's budget passes the local floor and is named; without the option (CI) it stays red", async (t) => {
  const { edit, run } = fixture(t);
  edit(`${UNIT}/pins.mjs`, PIN.repeat(7));
  const r = await run();
  assert.equal(r.ok, true, r.log);
  assert.equal(r.raises.length, 1, r.log);
  assert.equal(r.raises[0].includes("assertPins"), true, r.raises[0]);
  assert.deepEqual(lastReport(r.log + "\n= tooling-fast passed (1 files, 0 failed)").lines.filter((l) => r.raises.includes(l)), r.raises, "--await prints it");
  assert.equal((await run({ hookGrowth: undefined })).ok, false);
});

test("growth over the budget is red: 6 pins past a 5-pin absorb, or a file past the hook's line absorb", async (t) => {
  const pins = fixture(t);
  pins.edit(`${UNIT}/pins.mjs`, PIN.repeat(8));
  assert.equal((await pins.run()).ok, false);
  const lines = fixture(t);
  lines.edit(CODE, "a\n".repeat(9 + hookAbsorb() + 2));
  assert.equal((await lines.run()).ok, false);
});

test("a second, unrelated failure in the same file is never forgiven", async (t) => {
  const { edit, run } = fixture(t, { extra: 'test("other", () => { throw new Error("real"); });' });
  edit(`${UNIT}/pins.mjs`, PIN.repeat(3));
  const r = await run();
  assert.deepEqual([r.ok, r.raises], [false, []]);
});

test("each forgivable test still exists under its name, or the floor would go red on growth again", () => {
  const gone = Object.entries(HOOK_GROWTH_TESTS).flatMap(([file, tests]) => {
    const lines = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
    return Object.keys(tests).filter((n) => !lines.some((l) => l.startsWith(`test(${JSON.stringify(n)},`))).map((n) => `${file}: ${n}`);
  });
  assert.deepEqual(gone, []);
  assert.equal(Number.isInteger(hookAbsorb()), true, "ratchets.mjs changed its bare --auto-raise form");
});

test("an unwidened local floor runs a selected preflight file before the rest; CI and --shard get no local option", async () => {
  const dir = mkTmpDir("apex-preflight-first-");
  try {
    const quick = "tests/unit/test-helper-ratchets.test.mjs", other = path.join(dir, "other.test.mjs");
    fs.writeFileSync(other, 'import test from "node:test"; test("passes", () => {});');
    const opts = localFloorOptions({ widened: null, files: [other, quick] }, { local: true });
    const r = await runToolingFast([other, quick], { ...opts, guardsSeed: false, order: "list", jobs: 2, quiet: true,
      logPath: path.join(dir, "suite.log"), localTimingsPath: null });
    assert.deepEqual(r.results.map((x) => path.basename(x.file)), [quick, other].map((f) => path.basename(f)));
    const ci = localFloorOptions({ widened: "x" }, { local: false, topUp: ["a"], guardRoster: ["a"] });
    assert.deepEqual(Object.values(ci).filter(Boolean), []);
    assert.equal(localFloorOptions({ widened: null }, { local: true, mutation: true }).hookGrowth, undefined, "a mutation audit is no floor");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
