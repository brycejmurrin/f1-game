// validation-cli-pick-tests.test.mjs — bounded negative contracts: an invalid or uncovered
// request cannot report green. tools/ci/pick-tests.mjs: a selection receipt keeps uncovered config and skill-only routing, and a typo or missing-value flag is refused before any diff is read.
// Regrouped per tool out of validation-cli.test.mjs (#3043 T5-30), assertions unchanged.
// Run: node --test tests/unit/validation-cli-pick-tests.test.mjs
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { commitAll, initRepo } from "../helpers/git-fixture-env.mjs";
import { DEPLOY_BRANCH, selectionReceipt, validateSelectionArgs } from "../../tools/ci/pick-tests.mjs";
import { cli, fixture, ROOT } from "../helpers/validation-cli.mjs";

test("selection receipts retain uncovered config in a mixed change and route skill-only changes", () => {
  const scripts = { "test:tooling-fast": "node test" };
  const mixed = selectionReceipt(["docs/DEBUG-HOOKS.md", "playwright.config.js"], scripts);
  assert.equal(mixed.reason, "partial");
  assert.deepEqual(mixed.unclaimed, ["playwright.config.js"]);
  assert.deepEqual(mixed.receipts.map((r) => r.claimed), [true, false]);
  const skill = selectionReceipt([".claude/skills/agent-view/SKILL.md", "AGENTS.md"], scripts);
  assert.equal(skill.reason, "matched");
  assert.ok(skill.receipts.every((r) => r.groups.includes("tooling-fast")));
  assert.equal(selectionReceipt(["docs/DEBUG-HOOKS.md"], {}).reason, "unmatched", "a missing script is not coverage");
});

test("selector and verifier reject typo and missing-value flags before diff selection", () => {
  for (const args of [["--snice", "HEAD"], ["--since"], ["--since", "--json"]]) {
    assert.throws(() => validateSelectionArgs(args), /Unknown|requires/);
    for (const tool of ["pick-tests", "verify-change"]) {
      const result = cli(`tools/ci/${tool}.mjs`, args);
      assert.equal(result.status, 2, result.stderr);   // a usage error exits 2 (audit4 cli-help)
      assert.match(result.stderr, /Unknown|requires/);
    }
  }
  const plan = cli("tools/ci/verify-change.mjs", ["--plan", "docs/DEBUG-HOOKS.md", "playwright.config.js"]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(JSON.parse(plan.stdout).selection, "partial");
  assert.deepEqual(JSON.parse(plan.stdout).unclaimed, ["playwright.config.js"]);
});

// #13442 m1: --changed is the default's explicit spelling (tooling-fast's flag), not an unknown option.
// The no-paths case runs in a one-file git fixture, never the real checkout, so a large train diff or a
// loaded runner cannot push it past node-run's 10 s timeout (#13646): it tests flag parity, not load.
test("pick-tests --changed exits 0 with the same groups as no flag; an unknown flag still exits 2", (t) => {
  assert.doesNotThrow(() => validateSelectionArgs(["--changed"]));
  const dir = fixture(t);
  initRepo(dir);
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "base\n");
  commitAll(dir, "base");
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "edited\n");
  const fixtureEnv = { GIT_DIR: path.join(dir, ".git"), GIT_WORK_TREE: dir };
  for (const [paths, env] of [[["AGENTS.md", "tools/ci/pick-tests.mjs"], {}], [[], fixtureEnv]]) {
    const plain = cli("tools/ci/pick-tests.mjs", ["--json", ...paths], env);
    const changed = cli("tools/ci/pick-tests.mjs", ["--changed", "--json", ...paths], env);
    assert.ifError(plain.error);
    assert.ifError(changed.error);
    assert.equal(changed.status, plain.status, changed.stderr);
    assert.ok(plain.stdout, `pick-tests produced no JSON: ${plain.stderr}`);
    if (paths.length) assert.equal(changed.status, 0, changed.stderr);
    assert.deepEqual(JSON.parse(changed.stdout || "null"), JSON.parse(plain.stdout || "null"), `paths: ${paths.join(" ") || "(none)"}`);
  }
  const typo = cli("tools/ci/pick-tests.mjs", ["--chnaged"]);
  assert.equal(typo.status, 2, typo.stderr);
  assert.match(typo.stderr, /Unknown option: --chnaged/);
});

test("revision-only selectors reject filenames and preserve real refs, ranges and path modes", (t) => {
  const dir = fixture(t);
  const git = initRepo(dir);
  const probe = path.join(dir, "AGENTS.md");
  fs.writeFileSync(probe, "base\n");
  commitAll(dir, "base");
  fs.writeFileSync(probe, "head\n");
  commitAll(dir, "head");
  const env = { GIT_DIR: path.join(dir, ".git"), GIT_WORK_TREE: dir,
    APEX_SPEC_TIMINGS: path.join(ROOT, "tests/data/spec-timings.json") };
  for (const [tool, options, ref, expected] of [
    ["pick-tests", [], "HEAD", 0],
    ["select-specs", [], "HEAD~1..HEAD", 1],
    ["verify-change", ["--plan"], "HEAD~1", 1],
  ]) {
    const run = ref => cli(`tools/ci/${tool}.mjs`, [...options, "--since", ref, "--json"], env);
    const bad = run("AGENTS.md");
    assert.ifError(bad.error);
    assert.notEqual(bad.status, 0, `${tool}: ${bad.stdout}`);
    assert.match(bad.stderr, /bad revision.*AGENTS\.md/);
    const good = run(ref);
    assert.ifError(good.error);
    assert.equal(good.status, 0, `${tool} ${ref}: ${good.stderr}`);
    const result = JSON.parse(good.stdout);
    assert.equal(result.files?.length ?? result.changed, expected, `${tool} ${ref}`);
  }
  const explicit = cli("tools/ci/pick-tests.mjs", ["AGENTS.md", "--json"], env);
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.deepEqual(JSON.parse(explicit.stdout).files, ["AGENTS.md"]);
  fs.writeFileSync(probe, "staged\n");
  git("add", "AGENTS.md");
  const staged = cli("tools/ci/verify-change.mjs", ["--staged", "--plan"], env);
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(JSON.parse(staged.stdout).files, ["AGENTS.md"]);
});

test("verify-change and pick-tests pick the same groups for a comment-only edit (#14656)", (t) => {
  const dir = fixture(t);
  const git = initRepo(dir);
  const file = "js/render/glx/glx.js", probe = path.join(dir, file);
  fs.mkdirSync(path.dirname(probe), { recursive: true });
  fs.writeFileSync(probe, "// before\nconst a = 1;\n");
  commitAll(dir, "base");
  git("branch", "-f", DEPLOY_BRANCH);
  const env = { GIT_DIR: path.join(dir, ".git"), GIT_WORK_TREE: dir };
  const read = (tool, args) => {
    const r = cli(`tools/ci/${tool}.mjs`, args, env);
    assert.equal(r.status, 0, `${tool} ${args.join(" ")}: ${r.stderr}`);
    return JSON.parse(r.stdout);
  };
  const same = (args, commentOnly) => {
    const picked = read("pick-tests", [...args, "--json"]);
    const plan = read("verify-change", [...args, "--plan", "--json"]);
    const label = args.join(" ") || "default";
    assert.deepEqual(plan.files, [file], label);
    assert.deepEqual(plan.receipts, picked.receipts, label);
    // tooling-fast is verify-change's inline phase, never a batch.
    assert.deepEqual(plan.batches.flat().sort(), picked.groups.map((x) => x.group).filter((x) => x !== "tooling-fast").sort(), label);
    assert.equal(plan.batches.length === 0, commentOnly, `${label}: ${JSON.stringify(plan.batches)}`);
  };
  fs.writeFileSync(probe, "// after\nconst a = 1;\n");
  git("add", file);
  for (const args of [[], ["--staged"], ["--since", "HEAD"]]) same(args, true);
  fs.writeFileSync(probe, "// after\nconst a = 2;\n");
  git("add", file);
  for (const args of [[], ["--staged"], ["--since", "HEAD"]]) same(args, false);
});
