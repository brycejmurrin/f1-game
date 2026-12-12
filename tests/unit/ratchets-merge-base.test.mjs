// mergeBase mid-merge: the base the merge commit will have, so a sync of a branch
// whose OWN change lowered a tree count is not refused by the slack rule (ownMin).
// Every repo here is a throwaway under artifacts/tmp (mkTmpDir).
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mergeBase } from "../../tools/check/ratchets.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

test("mergeBase: during a merge it is the base the merge commit will have, not the branch's old base", async (t) => {
  const dir = mkTmpDir("apex-mergebase-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => cp.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (file, msg) => { fs.writeFileSync(path.join(dir, file), msg); git("add", file); git("commit", "-q", "--no-verify", "-m", msg); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "pr");
  const base = commit("a.txt", "base");
  git("checkout", "-q", "-b", "tip");
  const tip = commit("b.txt", "tip moved on");
  git("checkout", "-q", "pr");
  commit("c.txt", "the PR's own change");
  const prev = process.env.APEX_RATCHETS_BASE;
  process.env.APEX_RATCHETS_BASE = "tip";
  t.after(() => { if (prev === undefined) delete process.env.APEX_RATCHETS_BASE; else process.env.APEX_RATCHETS_BASE = prev; });
  assert.equal(mergeBase(dir), base, "no merge in progress: the branch's merge-base");
  git("merge", "-q", "--no-commit", "--no-ff", "tip");
  assert.equal(mergeBase(dir), tip, "mid-sync: HEAD is still the old head, the base is the merged tip");
});

// #11095: the local ratchet base is the NEWEST merge-base across origin/<deploy> and the local <deploy>, from ONE
// resolver shared by ratchetMode() and mergeBase(). A stale deploy ref (either one) no longer charges the tip's own
// pin growth to the branch; a ref behind a tip HEAD already merged keeps today's verdict but says "fetch" once.
// The module resolves its ROOT from its own location, so each fixture carries a copy of it and a runner (the
// snapFixture shape in ratchets.test.mjs).
const DEPLOY = "claude/f1-game-project-26h3ng";
const PIN = "assert." + "match(x, /y/);\n"; // split so this file is no pin itself
const UNIT = ["tests", "unit"].join("/");
const RUNNER = `import { ratchetMode, pinVerdict, mergeBase } from "./tools/check/ratchets.mjs";
const v = await pinVerdict("assertPins");
const m = ratchetMode();
console.log(JSON.stringify({ base: m.base, why: m.why, mb: mergeBase(), again: ratchetMode().base, ok: v.ok, growth: v.growth }));`;

function fixture(t) {
  const dir = mkTmpDir("apex-staleref-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const commit = (msg) => commitAll(dir, msg);
  const git = initRepo(dir, { branch: "main" });
  for (const f of ["ratchets.mjs", "merge-hygiene.mjs"]) put(`tools/check/${f}`, fs.readFileSync(path.join(ROOT, "tools/check", f), "utf8"));
  put("tools/lib/cli-args.mjs", fs.readFileSync(path.join(ROOT, "tools/lib/cli-args.mjs"), "utf8"));
  put("run.mjs", RUNNER);
  put("tests/data/ratchets.json", JSON.stringify({ files: {}, tree: { assertPins: { ceiling: 2, slack: 20, absorb: 5 } } }, null, 1));
  put(`${UNIT}/base-pins.test.mjs`, PIN + PIN);
  const t0 = commit("base");
  // The deploy line moves on twice (three pins in all); the branch forks at t0 and adds its own pins.
  git("checkout", "-q", "-b", "upstream");
  put(`${UNIT}/tip-a.test.mjs`, PIN.repeat(3));
  const t1 = commit("tip one");
  put(`${UNIT}/tip-b.test.mjs`, "// tip grows a file with no pin\n");
  const t2 = commit("tip two");
  git("checkout", "-q", "main");
  const run = () => {
    const r = cp.spawnSync("node", ["run.mjs"], { cwd: dir, encoding: "utf8",
      env: { ...cleanEnv(), APEX_RATCHET_BASE_REF: "", APEX_RATCHET_ABSOLUTE: "", APEX_RATCHETS_BASE: "", GITHUB_EVENT_NAME: "", GITHUB_ACTIONS: "", CI: "" } });
    assert.equal(r.status, 0, r.stderr);
    return { ...JSON.parse(r.stdout), stderr: r.stderr };
  };
  const own = (n) => { put(`${UNIT}/own.test.mjs`, PIN.repeat(n) || "// no pins\n"); return commit("the branch's own change"); };
  const ref = (name, sha) => git("update-ref", name, sha);
  return { git, put, commit, run, own, ref, t0, t1, t2, dir };
}

const MERGED_HINT = `origin/${DEPLOY} is behind a deploy tip HEAD already merged; run \`git fetch origin ${DEPLOY}\``;
const warnings = (s) => s.split("\n").filter((l) => l.startsWith("ratchets: "));

test("#11095 (a): stale origin/<deploy>, fresh local <deploy>, HEAD merged the fresh tip: the base is the fresh tip", (t) => {
  const { git, run, own, ref, t0, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t0);  // two commits behind
  ref(`refs/heads/${DEPLOY}`, t2);
  own(0);
  git("merge", "-q", "--no-ff", "--no-edit", t2);
  const out = run();
  assert.equal(out.base, t2, JSON.stringify(out));
  assert.deepEqual([out.ok, out.growth], [true, 0], JSON.stringify(out));
  assert.equal(out.mb, out.base, "(d) mergeBase and ratchetMode agree");
  const hint = `origin/${DEPLOY} is behind HEAD's merge-base with ${DEPLOY}; run \`git fetch origin ${DEPLOY}\``;
  assert.equal(out.why, `merge-base with ${DEPLOY}; ${hint}`);
  assert.deepEqual(warnings(out.stderr), [`ratchets: ${hint}`], "(f) one warning per process");
});

test("#11095 (b): fresh origin/<deploy>, stale local <deploy>: the base is the fresh tip", (t) => {
  const { git, run, own, ref, t0, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t2);
  ref(`refs/heads/${DEPLOY}`, t0);
  own(0);
  git("merge", "-q", "--no-ff", "--no-edit", t2);
  const out = run();
  assert.equal(out.base, t2, JSON.stringify(out));
  assert.deepEqual([out.ok, out.growth], [true, 0], JSON.stringify(out));
  assert.equal(out.mb, out.base, "(d) mergeBase and ratchetMode agree");
  const hint = `${DEPLOY} is behind HEAD's merge-base with origin/${DEPLOY}; run \`git fetch origin ${DEPLOY}:${DEPLOY}\``;
  assert.equal(out.why, `merge-base with origin/${DEPLOY}; ${hint}`);
  assert.deepEqual(warnings(out.stderr), [`ratchets: ${hint}`]);
});

test("#11095 (c): only a stale origin/<deploy> and HEAD holds a newer tip: verdict unchanged, why says behind + fetch", (t) => {
  const { git, run, own, ref, t0, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t0);
  git("branch", "-q", "-D", "upstream"); // the newer tip reached HEAD only through the merge
  own(2);
  git("merge", "-q", "--no-ff", "--no-edit", t2);
  const out = run();
  assert.equal(out.base, t0, "no local ref knows the newer tip: the base stays the stale ref");
  assert.deepEqual([out.ok, out.growth], [false, 5], "the tip's three pins still read as growth (no false green)");
  assert.equal(out.why, `merge-base with origin/${DEPLOY}; ${MERGED_HINT}`);
  assert.equal(out.mb, out.base);
  assert.deepEqual(warnings(out.stderr), [`ratchets: ${MERGED_HINT}`]);
});

test("#11095 (c'): only a stale origin/<deploy>, the tip grew no pin: the branch's own 2 pins still fail", (t) => {
  const { git, put, commit, run, own, ref, t0 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t0);
  git("checkout", "-q", "-b", "nopins", t0);
  put(`${UNIT}/tip-c.test.mjs`, "// no pin\n");
  commit("a tip that adds no pin");
  put(`${UNIT}/tip-d.test.mjs`, "// still no pin\n");
  const t3 = commit("and moves again");
  git("checkout", "-q", "main");
  own(2);
  git("merge", "-q", "--no-ff", "--no-edit", t3);
  const out = run();
  assert.deepEqual([out.base, out.ok, out.growth], [t0, false, 2], JSON.stringify(out));
  assert.equal(out.why, `merge-base with origin/${DEPLOY}; ${MERGED_HINT}`);
});

test("#11095 (d, f): up to date (both refs at the merged tip): no warning, the same base from both resolvers", (t) => {
  const { git, run, own, ref, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t2);
  ref(`refs/heads/${DEPLOY}`, t2);
  own(0);
  git("merge", "-q", "--no-ff", "--no-edit", t2);
  const out = run();
  assert.deepEqual([out.base, out.mb, out.ok, out.growth], [t2, t2, true, 0], JSON.stringify(out));
  assert.equal(out.why, `merge-base with origin/${DEPLOY}`);
  assert.deepEqual(warnings(out.stderr), [], out.stderr);
});

test("#11095 (d): mid-merge (a sync's pre-commit view) both resolvers give the merge commit's base", (t) => {
  const { git, run, own, ref, t0, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t0);
  ref(`refs/heads/${DEPLOY}`, t2);
  own(0);
  git("merge", "-q", "--no-commit", "--no-ff", t2);
  const out = run();
  assert.deepEqual([out.base, out.mb, out.again], [t2, t2, t2], JSON.stringify(out));
  assert.deepEqual([out.ok, out.growth], [true, 0], JSON.stringify(out));
});

test("#11095 (e): APEX_RATCHETS_BASE still wins in mergeBase", (t) => {
  const { git, ref, own, dir, t1, t2 } = fixture(t);
  ref(`refs/remotes/origin/${DEPLOY}`, t2);
  own(0);
  git("merge", "-q", "--no-ff", "--no-edit", t2);
  git("branch", "-q", "pinned", t1);
  const r = cp.execFileSync("node", ["--input-type=module", "-e",
    `import { mergeBase } from "./tools/check/ratchets.mjs"; console.log(mergeBase());`],
  { cwd: dir, encoding: "utf8", env: { ...cleanEnv(), APEX_RATCHETS_BASE: "pinned", GITHUB_ACTIONS: "", CI: "" } }).trim();
  assert.equal(r, t1, "merge-base with the override ref (t1), not with origin/<deploy> (t2)");
});
