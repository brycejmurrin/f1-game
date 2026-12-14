// changed-files.test.mjs — selection sees BOTH ends of a rename (ledger M36, 2026-10-09).
//
// `git diff --name-only` lists a moved file's destination only, so a source
// file moved out of js/circuits/ or js/track/ never fired the old directory's
// rules. tools/lib/changed-files.mjs reads --name-status and returns the
// rename/copy source too; pick-tests, select-specs, node-plan and pick-unit-slices use it.
//
// Run: node --test tests/unit/changed-files.test.mjs   (npm run test:tooling-fast)
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseNameStatusZ, changedPaths, changedWithUntracked, resolveDeployBase, untrackedPaths } from "../../tools/lib/changed-files.mjs";
import { changedVsDeploy, changedHeader } from "../../tools/ci/tooling-fast.mjs";
import { pick } from "../../tools/ci/pick-unit-slices.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";

test("parseNameStatusZ reads plain statuses and both ends of R and C records", () => {
  const z = (...f) => f.join("\0") + "\0";
  assert.deepEqual(parseNameStatusZ(z("M", "a.js", "A", "b.js", "D", "c.js", "T", "d.js")), ["a.js", "b.js", "c.js", "d.js"]);
  assert.deepEqual(parseNameStatusZ(z("R100", "js/circuits/cota.js", "docs/PHYSICS.md", "M", "e.js")), ["js/circuits/cota.js", "docs/PHYSICS.md", "e.js"]);
  assert.deepEqual(parseNameStatusZ(z("C075", "old.js", "copy.js")), ["old.js", "copy.js"]);
  assert.deepEqual(parseNameStatusZ(z("M", "a b\tc.js")), ["a b\tc.js"], "-z keeps odd names whole");
  assert.deepEqual(parseNameStatusZ(z("M", "a.js", "M", "a.js")), ["a.js"], "unique");
  assert.deepEqual(parseNameStatusZ(""), []);
});

test("a real rename lists its source, and the circuit rules fire on it", () => {
  const dir = mkTmpDir("apex-rename-");
  const g = gitIn(dir);
  try {
    initRepo(dir);
    fs.mkdirSync(path.join(dir, "js/circuits"), { recursive: true }); fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "js/circuits/cota.js"), "// a circuit with enough body to be detected as a rename\n".repeat(20));
    commitAll(dir, "base");
    g("mv", "js/circuits/cota.js", "docs/PHYSICS.md");
    g("commit", "-qam", "moved out of js/circuits");
    const withRenames = g("diff", "--name-only", "HEAD~1").split("\n");
    assert.deepEqual(withRenames, ["docs/PHYSICS.md"], "premise: --name-only loses the source");
    const paths = changedPaths(["HEAD~1"], { cwd: dir });
    assert.deepEqual(paths.sort(), ["docs/PHYSICS.md", "js/circuits/cota.js"]);
    // …which is what lets the directory's rules fire (the circuit slices) for a file that left it
    const slices = new Set(pick(paths).slices.keys());
    assert.ok(slices.has("vm-a1") && slices.has("page-a") && slices.has("page-b"), [...slices].join(","));
    assert.ok(!new Set(pick(["docs/PHYSICS.md"]).slices.keys()).has("vm-a1"), "the destination alone routed docs-only");
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});


// AUDIT W6 (2026-11-10): `--changed` on a clone without origin/<deploy> fell
// back to HEAD~1 (the last commit's selection, reported green), and a new file
// was invisible to `git diff <base>` until `git add`.
test("deploy base: origin, else the local branch, else null; untracked files count as changed", () => {
  const dir = mkTmpDir("apex-deploy-base-");
  const g = gitIn(dir);
  try {
    initRepo(dir, { branch: "work" });
    fs.writeFileSync(path.join(dir, "a.js"), "1\n"); commitAll(dir, "base");
    const baseSha = g("rev-parse", "HEAD");
    fs.writeFileSync(path.join(dir, "b.js"), "2\n"); commitAll(dir, "two");
    fs.writeFileSync(path.join(dir, "new.js"), "untracked\n");
    fs.writeFileSync(path.join(dir, ".gitignore"), "ignored.js\n"); fs.writeFileSync(path.join(dir, "ignored.js"), "x\n");

    assert.equal(resolveDeployBase("deploy", { cwd: dir }), null, "no origin/deploy, no deploy: no base (never HEAD~1)");
    assert.throws(() => changedVsDeploy(dir, { branch: "deploy" }), (e) => e.code === "NO_DEPLOY_BASE" && /no deploy base/.test(e.message));

    g("branch", "deploy", baseSha);
    assert.deepEqual(resolveDeployBase("deploy", { cwd: dir }), { ref: "deploy", sha: baseSha }, "the local branch is the fallback");
    g("update-ref", "refs/remotes/origin/deploy", baseSha);
    assert.equal(resolveDeployBase("deploy", { cwd: dir }).ref, "origin/deploy", "origin wins when it resolves");

    assert.deepEqual(untrackedPaths({ cwd: dir }).sort(), [".gitignore", "new.js"], "ignored files stay out");
    assert.deepEqual(changedPaths([baseSha], { cwd: dir }), ["b.js"], "premise: git diff alone misses the new file");
    assert.deepEqual(changedWithUntracked(baseSha, { cwd: dir }).sort(), [".gitignore", "b.js", "new.js"]);
    const d = changedVsDeploy(dir, { branch: "deploy" });
    assert.equal(d.base.sha, baseSha);
    assert.deepEqual(d.paths.sort(), [".gitignore", "b.js", "new.js"], "branch commits + untracked, not just HEAD~1");
    assert.match(changedHeader({ reason: "matched", changed: 3, shards: [], base: d.base }, 1), new RegExp(`base=origin/deploy@${baseSha.slice(0, 12)} age=\\d+[mhd]$`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #11895 m3: a stale origin/<deploy> (HEAD already merged a newer tip) made `--changed` diff against an old base and
// balloon to the whole suite ("1167 files"). The plan line now prints the base's age, and a WARNING with both shas.
test("stale deploy base: warns with the stale sha, the newer merged tip and the fetch; a fresh base does not", async () => {
  const { baseStaleness, staleBaseLine, ageText } = await import("../../tools/ci/tooling-fast.mjs");
  const dir = mkTmpDir("apex-stale-base-");
  const g = gitIn(dir);
  try {
    initRepo(dir, { branch: "work" });
    fs.writeFileSync(path.join(dir, "a.js"), "1\n"); const a = commitAll(dir, "deploy A");
    g("branch", "deploy", a);
    fs.writeFileSync(path.join(dir, "t.js"), "1\n"); commitAll(dir, "topic 1");
    g("checkout", "-q", "deploy");
    for (let i = 0; i < 3; i++) { fs.writeFileSync(path.join(dir, `landed${i}.js`), `${i}\n`); commitAll(dir, `landed ${i}`); }
    const b = g("rev-parse", "HEAD");
    g("checkout", "-q", "work");
    g("merge", "-q", "--no-edit", "deploy");
    fs.writeFileSync(path.join(dir, "t.js"), "2\n"); commitAll(dir, "topic 2");
    g("update-ref", "refs/remotes/origin/deploy", a); // this clone never re-fetched after the sync

    const d = changedVsDeploy(dir, { branch: "deploy" });
    assert.equal(d.base.ref, "origin/deploy");
    assert.equal(d.base.sha, a, "premise: the stale ref is the base");
    assert.deepEqual(d.paths.filter((f) => f.startsWith("landed")).sort(), ["landed0.js", "landed1.js", "landed2.js"], "premise: the diff carries the tip's landed commits");
    assert.equal(d.base.newer, b, "the newer tip HEAD merged");
    assert.ok(Number.isFinite(d.base.ageSec) && d.base.ageSec >= 0);
    const age = ageText(d.base.ageSec);
    assert.equal(staleBaseLine(d.base), `[tooling-fast] WARNING: stale deploy base origin/deploy@${a.slice(0, 12)} (${age} old): ` +
      `HEAD already merged a newer tip ${b.slice(0, 12)}, so this diff carries every commit landed since. Fetch it, then re-run: git fetch origin deploy`);
    assert.equal(changedHeader({ reason: "matched", changed: 5, shards: [], base: d.base }, 1),
      `[tooling-fast] --changed reason=matched changed=5 files=1 shards=none base=origin/deploy@${a.slice(0, 12)} age=${age}`);

    g("update-ref", "refs/remotes/origin/deploy", b); // fetched
    const fresh = changedVsDeploy(dir, { branch: "deploy" });
    assert.equal(fresh.base.sha, b);
    assert.equal(fresh.base.newer, null);
    assert.equal(staleBaseLine(fresh.base), null);
    assert.deepEqual(fresh.paths.sort(), ["t.js"]);
    assert.deepEqual(baseStaleness({ ref: "origin/nope", sha: "0".repeat(40) }, { cwd: dir }), {}, "git cannot tell: no claim");
    assert.deepEqual([ageText(59), ageText(120), ageText(7200), ageText(3 * 86400)], ["0m", "2m", "2h", "3d"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
