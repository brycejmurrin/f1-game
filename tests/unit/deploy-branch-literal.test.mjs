// #9290 m1 (#7151 Part A, #6456 row 3): the deploy branch name has ONE home in tools/, tools/lib/repo.mjs.
// Twenty lines in sixteen tools each carried their own copy (DEPLOY_BRANCH, DEPLOY, SHIP, BRANCH, DOC_BRANCH); a
// tool now imports DEPLOY_BRANCH and re-exports it under its old name where a caller reads that name.
// KEEP_LITERAL is the closed list of files that keep the literal on purpose, each with its reason; a new copy
// anywhere else in tools/ fails here. tests/ keep theirs: a test's literal is an independent pin of the value,
// which importing the constant from the code under test would make tautological.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEPLOY_BRANCH } from "../../tools/lib/repo.mjs";
import { isProtectedConfigPath } from "../../tools/ci/merge-gate.mjs";
import { ROOT } from "../helpers/root.mjs";

const LITERAL = "claude/f1-game-project-26h3ng";

/** file → why it keeps the literal. */
// JS files that keep it without being PROTECTED, each named here with its reason.
const NOT_PROTECTED = new Set(["tools/lib/repo.mjs", "tools/ci/pick-tests.mjs"]);
const KEEP_LITERAL = {
  "tools/lib/repo.mjs": "the one home",
  "tools/ci/github-api.mjs": "PROTECTED (isProtectedConfigPath): Bryce's config-ok tap; the gate closure stays self-contained",
  "tools/check/ratchets.mjs": "PROTECTED (in the gate's import closure via GATE_MODULE_OUTSIDE_CI)",
  "tools/ci/pick-tests.mjs": "SELECTION PLANNER: a module it imports must sit in select-specs.mjs TRACKED (#7089); pinned against pages.yml by pick-tests.test.mjs",
  "tools/ci/base-verdict.sh": "shell: cannot import an ES module",
  "tools/env/cloud-agent-install.sh": "shell: cannot import an ES module",
  "tools/env/codex-setup.sh": "shell: runs before node_modules exist",
};

function trackedTools() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "tools"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
}

test("the deploy branch literal lives only in tools/lib/repo.mjs and the KEEP_LITERAL files", () => {
  assert.equal(DEPLOY_BRANCH, LITERAL);
  const found = trackedTools().filter((f) => {
    const p = path.join(ROOT, f);
    return fs.existsSync(p) && fs.readFileSync(p, "utf8").includes(LITERAL);
  });
  const extra = found.filter((f) => !Object.hasOwn(KEEP_LITERAL, f));
  assert.deepEqual(extra, [], `import DEPLOY_BRANCH from tools/lib/repo.mjs instead of a new literal in: ${extra.join(", ")}`);
  const stale = Object.keys(KEEP_LITERAL).filter((f) => !found.includes(f));
  assert.deepEqual(stale, [], `KEEP_LITERAL names files that no longer carry the literal (shrink the list): ${stale.join(", ")}`);
});

test("each JS KEEP_LITERAL file outside NOT_PROTECTED is PROTECTED", () => {
  for (const f of Object.keys(KEEP_LITERAL)) {
    if (NOT_PROTECTED.has(f) || !/\.(c|m)?js$/.test(f)) continue;
    assert.ok(isProtectedConfigPath(f), `${f} is not PROTECTED: import DEPLOY_BRANCH from tools/lib/repo.mjs`);
  }
});
