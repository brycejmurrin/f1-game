import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
/* sync-pr-robust.test.mjs — #2663: stale sync branch cleanup, moved-remote refusal, tooling-fast --stop parse, and a real --stop. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { runProbe } from "../../tools/ci/preflip-probe.mjs";
import { DEPLOY_BRANCH } from "../../tools/ci/pick-tests.mjs";
import { staleSyncBranch, remoteMoved, publishSync, loadWaitMinutes, waitForLoad, loadThreshold, syncRefusal, verdictReport, KNOWN_FLAGS, preCureTipPaths, PRE_CURE_SUBJECT, keepBranchFragment, leaveConflict, conflictHandback, runStage, stageEnv, verifyStages, pushGuardsStage } from "../../tools/ci/sync-pr.mjs";
import { capForeground, FOREGROUND_CAP_SEC, parseArgs } from "../../tools/ci/wait-for.mjs";
import { parseToolingFastArgv } from "../../tools/ci/tooling-fast.mjs";
import { gitRun, gitMust } from "../../tools/lib/git-run.mjs";
import { register, stop } from "../../tools/lib/run-pid.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

// Records every argv so a test can assert WHAT git was asked, not just what the stub answered.
const calls = [];
const exact = (map) => (args) => { calls.push(args); const hit = Object.entries(map).find(([k]) => k === args.join(" ")); return hit ? hit[1] : { code: 1, out: "", err: "" }; };
const git = (map) => (args) => { const k = args.join(" "); const hit = Object.keys(map).find((m) => k.includes(m)); return hit ? map[hit] : { code: 1, out: "", err: "" }; };

test("load wait: default and explicit durations obey the foreground contract without clamping", () => {
  assert.equal(loadWaitMinutes(), 9);
  assert.equal(capForeground(loadWaitMinutes(), false).error, undefined);
  for (const value of ["0", "0.25", "9", String(FOREGROUND_CAP_SEC / 60)])
    assert.equal(loadWaitMinutes(value), Number(value));
  for (const value of ["10", "Infinity", "NaN", "oops", "-1", ""])
    assert.throws(() => loadWaitMinutes(value), /--wait-load/);
});

test("load wait: busy box invokes a valid foreground waiter and reports the actual duration", () => {
  const messages = [];
  let called = 0;
  const result = waitForLoad(loadWaitMinutes(), { load: () => 4.56, cores: 4, report: (m) => messages.push(m), run: (cmd, args, opts) => {
    called++;
    assert.equal(cmd, process.execPath);
    assert.deepEqual(args, ["tools/ci/wait-for.mjs", "--load-below", "2.8", "--timeout", "9"]);
    const parsed = parseArgs(args.slice(1));
    assert.equal(parsed.background, false);
    assert.equal(capForeground(parsed.timeoutMin, parsed.background).error, undefined);
    assert.equal(opts.stdio, "inherit");
    return { status: 0 };
  } });
  assert.deepEqual(result, { ok: true });
  assert.equal(called, 1);
  assert.deepEqual(messages, ["loadavg 4.56 >= 2.8 (4 cores) — waiting up to 9 min for it to drop"]);
});

test("load wait: idle and explicit zero avoid waiting; threshold still starts the waiter", () => {
  const unexpected = () => assert.fail("no waiter should run");
  assert.equal(waitForLoad(9, { load: () => 2.79, cores: 4, run: unexpected }).ok, true);
  assert.equal(waitForLoad(0, { load: () => 4.56, cores: 4, run: unexpected }).ok, true);
  let called = 0;
  assert.equal(waitForLoad(0.25, { load: () => 2.8, cores: 4, report: () => {}, run: (_cmd, args) => {
    called++;
    assert.equal(args.at(-1), "0.25");
    return { status: 0 };
  } }).ok, true);
  assert.equal(called, 1);
});

test("load wait scales with cores (#12858 row 3): an 8-core box at load 4.0 syncs; a 4-core box at 4.0 still holds", () => {
  assert.equal(loadThreshold(1), 2.8);
  assert.equal(loadThreshold(4), 2.8);
  assert.equal(loadThreshold(6), 4.2);
  assert.equal(loadThreshold(8), 5.6);
  const unexpected = () => assert.fail("an 8-core box at load 4.0 is under its line: no waiter");
  assert.deepEqual(waitForLoad(9, { load: () => 4.0, cores: 8, run: unexpected }), { ok: true });
  const seen = [];
  const held = waitForLoad(9, { load: () => 4.0, cores: 4, report: (m) => seen.push(m), run: (_cmd, args) => {
    assert.deepEqual(args, ["tools/ci/wait-for.mjs", "--load-below", "2.8", "--timeout", "9"]);
    return { status: 124 };
  } });
  assert.deepEqual(held, { ok: false, error: "load did not drop below 2.8 within 9 min" });
  assert.deepEqual(seen, ["loadavg 4.00 >= 2.8 (4 cores) — waiting up to 9 min for it to drop"]);
  // The waiter's --load-below is the same line the check used, not a fixed 2.8.
  waitForLoad(9, { load: () => 6.0, cores: 8, report: () => {}, run: (_cmd, args) => {
    assert.deepEqual(args.slice(1, 3), ["--load-below", "5.6"]);
    return { status: 0 };
  } });
});

test("load wait: timeout, refusal, spawn error and signal all stop the sync", () => {
  const cases = [
    [{ status: 124 }, "load did not drop below 2.8 within 9 min"],
    [{ status: 2 }, "load waiter failed (exit 2); nothing synced"],
    [{ status: 1 }, "load waiter failed (exit 1); nothing synced"],
    [{ status: null, error: new Error("spawn failed") }, "load waiter failed (spawn failed); nothing synced"],
    [{ status: null, signal: "SIGTERM" }, "load waiter failed (SIGTERM); nothing synced"],
  ];
  for (const [outcome, error] of cases) {
    const result = waitForLoad(9, { load: () => 4.56, cores: 4, report: () => {}, run: () => outcome });
    assert.deepEqual(result, { ok: false, error });
  }
});

test("staleSyncBranch: a leftover with no commits of its own is stale; one with commits is kept and says why", () => {
  assert.deepEqual(staleSyncBranch("sync-pr-x", "x", git({ "rev-list --count": { code: 0, out: "0", err: "" } })), { stale: true, why: "no commits of its own" });
  const kept = staleSyncBranch("sync-pr-x", "x", git({ "rev-list --count": { code: 0, out: "3", err: "" } }));
  assert.equal(kept.stale, false); assert.match(kept.why, /3 commit\(s\).*--resume/);
  assert.equal(staleSyncBranch("sync-pr-x", "x", git({})).stale, false, "an unreadable comparison deletes nothing");
});

test("sync publication requires the original live head and a fast-forward at push time (#6076)", (t) => {
  const cwd = mkTmpDir("sync-publish-");
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const run = (args) => gitRun(args, { cwd });
  const git = (...args) => gitMust(run(args), args.join(" "));
  const bare = path.join(cwd, "origin.git");
  const target = "refs/heads/topic";
  const server = (...args) => git("--git-dir", bare, ...args);
  git("init", "--bare", bare);
  git("init", "-b", "sync-pr-topic");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("commit", "--allow-empty", "-m", "base");
  const base = git("rev-parse", "HEAD");
  git("remote", "add", "origin", bare);
  git("push", "origin", `HEAD:${target}`);
  git("commit", "--allow-empty", "-m", "verified result");
  const verified = git("rev-parse", "HEAD");
  const publish = (expected, runGit = run) => publishSync("sync-pr-topic", "topic", expected, runGit);

  publish(base);
  assert.equal(server("rev-parse", target), verified);
  assert.throws(() => publish(base), /moved during this sync/);
  git("branch", "older", base);
  assert.throws(() => publishSync("older", "topic", verified, run), /does not contain/);
  assert.equal(server("rev-parse", target), verified);

  server("update-ref", "-d", target);
  assert.throws(() => publish(base), /fetch refs\/heads\/topic failed/);
  assert.equal(run(["--git-dir", bare, "show-ref", "--verify", "--quiet", target]).code, 1);

  server("update-ref", target, base);
  assert.throws(() => publish(base, (args) => {
    if (args[0] === "push") server("update-ref", "-d", target);
    return run(args);
  }), /push to origin\/topic failed/);
  assert.equal(run(["--git-dir", bare, "show-ref", "--verify", "--quiet", target]).code, 1);
});

test("remoteMoved: true when origin/<branch> is not contained in the merge result", () => {
  assert.equal(remoteMoved("sync-pr-x", "x", git({ "merge-base --is-ancestor": { code: 0, out: "", err: "" } })), false);
  assert.equal(remoteMoved("sync-pr-x", "x", git({ "merge-base --is-ancestor": { code: 1, out: "", err: "" } })), true);
});

test("sync-pr asks git for exactly these refs (a wrong ref or direction fails here, not in a real merge)", () => {
  calls.length = 0;
  const stale = staleSyncBranch("sync-pr-x", "x", exact({ "rev-list --count sync-pr-x ^origin/x ^origin/claude/f1-game-project-26h3ng": { code: 0, out: "0", err: "" } }));
  assert.equal(stale.stale, true, "the argv matched the expected command exactly");
  assert.deepEqual(calls, [["rev-list", "--count", "sync-pr-x", "^origin/x", "^origin/claude/f1-game-project-26h3ng"]]);
  calls.length = 0;
  assert.equal(remoteMoved("sync-pr-x", "x", exact({ "merge-base --is-ancestor origin/x sync-pr-x": { code: 0, out: "", err: "" } })), false);
  assert.deepEqual(calls, [["merge-base", "--is-ancestor", "origin/x", "sync-pr-x"]], "origin/<pr> must be the ANCESTOR argument, the sync branch the descendant");
});

test("tooling-fast accepts --stop (and still rejects unknown flags)", () => {
  assert.equal(parseToolingFastArgv(["--stop"]).stop, true);
  assert.equal(parseToolingFastArgv([]).stop, false);
  assert.throws(() => parseToolingFastArgv(["--stopp"]), /unknown flag/);
});

test("stop kills a real registered process tree and nothing else", async () => {
  const dir = mkTmpDir("stop-real-");
  const pidFile = path.join(dir, "grandchild.pid");
  // the registered process spawns a grandchild of its own, as tooling-fast's workers do
  const child = spawn(process.execPath, ["-e",
    `const {spawn}=require("node:child_process");const g=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});const fs=require("node:fs"),file=${JSON.stringify(pidFile)};fs.writeFileSync(file+".tmp",String(g.pid));fs.renameSync(file+".tmp",file);setInterval(()=>{},1000) // tooling-fast.mjs`], { stdio: "ignore" });
  const bystander = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
  let grandchild;
  try {
    // cmd basename must appear in the child's cmdline, as a real tooling-fast's would
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
    grandchild = +fs.readFileSync(pidFile, "utf8");
    assert.ok(Number.isSafeInteger(grandchild) && grandchild > 1, "the grandchild was spawned");
    assert.equal(register("rt", { dir, pid: child.pid, cmd: "tooling-fast.mjs" }).ok, true);
    const r = await stop("rt", { dir, graceMs: 2000 });
    assert.equal(r.state, "stopped");
    if (child.exitCode === null && child.signalCode === null) await new Promise((res) => child.once("exit", res));   // stop() already waited: it may be gone
    assert.equal(child.signalCode, "SIGTERM");
    assert.equal(bystander.exitCode, null, "an unregistered process survives");
    await new Promise((r) => setTimeout(r, 200));
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    assert.equal(alive(grandchild), false, "the registered process's descendant died with it (no orphan)");
  } finally {
    if (Number.isSafeInteger(grandchild) && grandchild > 1) {
      try { process.kill(grandchild, "SIGKILL"); } catch { /* already gone */ }
    }
    child.kill("SIGKILL");
    bystander.kill("SIGKILL");
  }
});


test("runProbe keeps shared config and caller identity while assigning the merge identity", () => {
  fs.mkdirSync("artifacts", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("artifacts/preflip-identity-"));
  const root = path.join(dir, "repo");
  const remote = path.join(dir, "remote.git");
  fs.mkdirSync(root);
  const env = { ...cleanEnv() };
  for (const key of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) delete env[key];
  const exec = (cmd, args, opts = {}) => cmd === "node"
    ? { status: 0, stdout: "", stderr: "" }
    : spawnSync(cmd, args, { encoding: "utf8", ...opts, env: { ...env, ...opts.env } });
  const git = (...args) => {
    const r = exec("git", args, { cwd: root });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  try {
    git("init", "--bare", remote);
    git("init", "-b", DEPLOY_BRANCH);
    git("config", "user.name", "Fixture Caller");
    git("config", "user.email", "caller@example.test");
    fs.writeFileSync(path.join(root, "base.txt"), "base\n");
    git("add", ".");
    git("commit", "-m", "base");
    git("remote", "add", "origin", remote);
    git("push", "-u", "origin", DEPLOY_BRANCH);
    git("switch", "-c", "feature");
    fs.writeFileSync(path.join(root, "feature.txt"), "feature\n");
    git("add", ".");
    git("commit", "-m", "feature");
    const head = git("rev-parse", "HEAD");
    git("switch", DEPLOY_BRANCH);
    fs.writeFileSync(path.join(root, "tip.txt"), "tip\n");
    git("add", ".");
    git("commit", "-m", "tip");
    git("push", "origin", DEPLOY_BRANCH);
    const tip = git("rev-parse", "HEAD");
    git("switch", "feature");
    const config = path.join(root, ".git", "config");
    const before = fs.readFileSync(config);
    const worktrees = git("worktree", "list", "--porcelain");
    let merge;
    const r = runProbe({ root, head, skipUnits: true, exec: (cmd, args, opts) => {
      if (cmd === "git" && args[0] === "worktree" && args[1] === "remove") {
        merge = exec("git", ["show", "-s", "--format=%P%n%an%n%ae%n%cn%n%ce", "HEAD"], { cwd: args.at(-1) });
      }
      return exec(cmd, args, opts);
    } });
    assert.equal(r.state, "passed");
    assert.equal(r.steps.length, 3);
    assert.equal(merge.status, 0, merge.stderr);
    assert.deepEqual(merge.stdout.trim().split("\n"), [head + " " + tip, "preflip-probe", "preflip@localhost", "preflip-probe", "preflip@localhost"]);
    assert.deepEqual(fs.readFileSync(config), before);
    assert.equal(git("config", "user.name"), "Fixture Caller");
    assert.equal(git("config", "user.email"), "caller@example.test");
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(git("worktree", "list", "--porcelain"), worktrees);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("syncRefusal (#5425): tip-red refuses even with --force-clean-behind; only --onto-red-tip (the fixer) passes", () => {
  const tipRed = { ok: true, verdict: "tip-red", why: "pages.yml run 9 … failed on code" };
  assert.equal(syncRefusal(tipRed)?.code, 5);
  assert.equal(syncRefusal(tipRed, { forceCleanBehind: true })?.code, 5, "clean-behind override does not cover a red tip");
  assert.equal(syncRefusal(tipRed, { ontoRedTip: true }), null);
  assert.equal(syncRefusal({ ok: true, verdict: "no" })?.code, 4);
  assert.equal(syncRefusal({ ok: true, verdict: "no" }, { forceCleanBehind: true }), null);
  for (const verdict of ["conflict", "union-conflict", "stale-red", "retest-refused"]) assert.equal(syncRefusal({ ok: true, verdict }), null, verdict);
  assert.equal(syncRefusal({ ok: false, error: "fetch failed" }), null, "undecided: continue as before");
  assert.equal(KNOWN_FLAGS.filter((f) => f === "--onto-red-tip").length, 1);
});

test("preCureTipPaths takes the tip's deletion of a path it just made BUILT, so the merge no longer conflicts (#8583, js/roster.js)", () => {
  const root = mkTmpDir("sync-pr-precure-");
  try {
    const g = (...a) => gitMust(gitRun(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: root }), a.join(" "));
    const read = (a) => gitRun(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: root });
    const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
    const lists = (built) => `export const GENERATED_PATHS = Object.freeze([]);\nexport const BUILT_PATHS = Object.freeze([\n${built.map((b) => `  "${b}",`).join("\n")}\n]);\n`;
    const roster = ["js", "roster.js"].join("/"), lib = ["tools", "lib", "generated-paths.mjs"].join("/");
    g("init", "-q", "-b", "tip");
    put(roster, "v1\n"); put(lib, lists([])); put("a.txt", "a\n"); g("add", "-A"); g("commit", "-qm", "base");
    g("checkout", "-qb", "work");
    put(roster, "v1 + mine\n"); put("mine.txt", "m\n"); g("add", "-A"); g("commit", "-qm", "branch regenerates its committed copy");
    g("checkout", "-q", "tip");
    g("rm", "-q", roster); put(lib, lists([roster])); g("add", "-A"); g("commit", "-qm", "roster is built, not committed");
    g("checkout", "-q", "work");
    const local = { BUILT_PATHS: [], GENERATED_PATHS: [] };   // the branch's own copy predates the move
    const r = preCureTipPaths("tip", read, local);
    assert.deepEqual(r.remove, [roster]);
    assert.deepEqual(r.takeTip, []);
    assert.equal(g("log", "-1", "--format=%s").trim(), PRE_CURE_SUBJECT);
    assert.equal(fs.existsSync(path.join(root, roster)), false, "the tip's deletion, on disk too (ensure-built rebuilds it)");
    g("merge", "-q", "--no-edit", "tip");   // throws on a conflict
    assert.equal(fs.readFileSync(path.join(root, "mine.txt"), "utf8"), "m\n", "the branch's own work survives");
    assert.equal(preCureTipPaths("tip", read, local), null, "caught up: nothing to take");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("preCureTipPaths leaves a conflict it does not own to the merge's cures and refusals", () => {
  const map = { "merge-tree": { code: 1, out: "abc123\njs/car/parts.js", err: "" }, "show": { code: 0, out: 'export const BUILT_PATHS = Object.freeze(["js/roster.js"]);', err: "" } };
  assert.equal(preCureTipPaths("tip", git(map), {}), null, "an authored conflict is not a tip cure");
  assert.equal(preCureTipPaths("tip", git({ "merge-tree": { code: 0, out: "abc123", err: "" } }), {}), null, "a clean merge takes nothing");
});

test("a conflict hand-back leaves the branch's ratchets.d fragment as the branch had it (#10550)", () => {
  const dir = mkTmpDir("sync-frag-");
  const g = initRepo(dir, { branch: "main" });
  const frag = "tests/data/ratchets.d";
  fs.mkdirSync(path.join(dir, frag), { recursive: true });
  fs.writeFileSync(path.join(dir, "a.txt"), "base\n");
  commitAll(dir, "base");
  g("checkout", "-q", "-b", "claude/mine-7");
  const own = `${frag}/claude--mine-7.json`, theirs = `${frag}/claude--tip-1.json`, stray = `${frag}/sync-pr-claude-mine-7.json`;
  fs.writeFileSync(path.join(dir, own), '{"tree":{"bareCatches":2}}\n');
  fs.writeFileSync(path.join(dir, "a.txt"), "mine\n");
  const head = commitAll(dir, "branch");
  g("checkout", "-q", "main");
  fs.mkdirSync(path.join(dir, frag), { recursive: true });
  fs.writeFileSync(path.join(dir, theirs), '{"tree":{"bareCatches":1}}\n');
  fs.writeFileSync(path.join(dir, "a.txt"), "tip\n");
  commitAll(dir, "tip");
  g("checkout", "-q", "-b", "sync-pr-claude-mine-7", head);
  assert.throws(() => g("merge", "--no-edit", "main"), "a.txt conflicts: the merge is left in progress");
  // The failed merge commit's hook rewrote the branch fragment and booked into a stray one named after the sync branch.
  fs.writeFileSync(path.join(dir, own), '{"tree":{"bareCatches":9}}\n');
  fs.writeFileSync(path.join(dir, stray), '{"tree":{"bareCatches":7}}\n');
  g("add", own, stray);
  const readGit = (args) => gitRun(args, { cwd: dir });
  const done = keepBranchFragment("claude/mine-7", "sync-pr-claude-mine-7", head, { readGit, root: dir });
  assert.deepEqual(done, [own, stray]);
  assert.equal(fs.readFileSync(path.join(dir, own), "utf8"), '{"tree":{"bareCatches":2}}\n', "the branch's bytes, in the tree");
  assert.equal(g("diff", "--cached", "--name-only", head, "--", own), "", "…and in the index");
  assert.equal(fs.existsSync(path.join(dir, stray)), false, "the stray sync-branch fragment is gone");
  assert.equal(g("ls-files", "--", stray), "", "…from the index too");
  assert.equal(fs.readFileSync(path.join(dir, theirs), "utf8"), '{"tree":{"bareCatches":1}}\n', "the tip's fragment is untouched");
  assert.equal(gitRun(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: dir }).code, 0, "the merge stays in progress for the author");
  // A branch that had no fragment gets none.
  assert.deepEqual(keepBranchFragment("claude/other-8", "sync-pr-claude-other-8", head, { readGit, root: dir }), [`${frag}/claude--other-8.json`]);
  assert.equal(fs.existsSync(path.join(dir, frag, "claude--other-8.json")), false);
});

test("--leave-conflict hands back the conflicted merge in place: PR branch checked out, MERGE_HEAD kept, files and commit command printed (#10557)", () => {
  const root = mkTmpDir("sync-pr-leave-");
  try {
    const read = (a) => gitRun(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: root });
    const g = (...a) => gitMust(read(a), a.join(" "));
    const put = (f, t) => fs.writeFileSync(path.join(root, f), t);
    g("init", "-q", "-b", "tip");
    put("help.md", "line\n"); put("other.txt", "o\n"); g("add", "-A"); g("commit", "-qm", "base");
    g("checkout", "-qb", "topic");
    put("help.md", "mine\n"); put("mine.txt", "m\n"); g("add", "-A"); g("commit", "-qm", "the PR's prose");
    const prHead = g("rev-parse", "HEAD");
    g("checkout", "-q", "tip");
    put("help.md", "theirs\n"); g("add", "-A"); g("commit", "-qm", "the tip's prose");
    g("checkout", "-qb", "sync-pr-topic", prHead);        // the aborted sync attempt, as sync-pr leaves it
    const h = leaveConflict("topic", "sync-pr-topic", read, "tip");
    assert.equal(h.merged, false);
    assert.deepEqual(h.conflicted, ["help.md"]);
    assert.equal(g("branch", "--show-current"), "topic", "the PR branch itself is checked out");
    assert.equal(read(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code, 0, "the merge is still in progress");
    assert.equal(g("rev-parse", "MERGE_HEAD"), g("rev-parse", "tip"));
    assert.equal(read(["show-ref", "--verify", "--quiet", "refs/heads/sync-pr-topic"]).code, 1, "the temp branch is gone");
    assert.equal(g("ls-files", "-u", "--", "help.md").split("\n").length, 3, "base, ours and theirs all staged for the hand resolution");
    assert.ok(h.lines.some((l) => l.trim() === "help.md"), "names the unmerged file");
    assert.ok(h.lines.some((l) => l.includes("git add -A && git commit --no-edit")), "prints the commit command");
    assert.ok(h.lines.some((l) => l.includes("git push -u origin topic")), "and the push");
    // The printed command finishes it: a real merge commit with both parents on the PR branch.
    put("help.md", "mine + theirs\n"); g("add", "-A"); g("commit", "-q", "--no-edit");
    assert.equal(g("rev-list", "--parents", "-n1", "HEAD").split(" ").length, 3);
    assert.deepEqual(conflictHandback("x", []).slice(0, 1), ["merge LEFT IN PROGRESS on x (MERGE_HEAD kept, the deploy tip merged in); unmerged files (0):"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("sync-pr prints needs-sync's note after the verdict line, so a skipped tip-red check is never silent (#10655)", () => {
  const note = "deploy tip state unreadable (HTTP 502): tip-red cannot be detected";
  assert.deepEqual(verdictReport({ ok: true, verdict: "conflict", why: "x", note }), ["= sync needed: conflict (x)", `needs-sync note: ${note}`]);
  assert.deepEqual(verdictReport({ ok: true, verdict: "no", why: "clean" }), ["= sync needed: no (clean)"], "no note, no extra line");
  assert.deepEqual(verdictReport({ ok: false, error: "boom" }), ["needs-sync could not decide (boom); continuing"]);
});

test("#11895 m1: verify and guards stages never inherit APEX_RATCHET_BRANCH; the rest of the env passes", () => {
  const env = { APEX_RATCHET_BRANCH: "claude/pr-branch", PATH: "/bin", HOME: "/h" };
  assert.deepEqual(stageEnv(env), { PATH: "/bin", HOME: "/h" });
  assert.equal(env.APEX_RATCHET_BRANCH, "claude/pr-branch", "the parent env (the merge hook's) is untouched");
  const seen = [];
  const run = (cmd, args, opts) => { seen.push(opts.env); return { status: 0 }; };
  const stages = [...verifyStages({ verify: "full", changed: null, circuits: [], suites: [] }), pushGuardsStage()];
  assert.ok(stages.length >= 2);
  for (const st of stages) assert.equal(runStage(st, "/x", { run, env }), 0);
  assert.equal(seen.length, stages.length);
  for (const e of seen) { assert.equal("APEX_RATCHET_BRANCH" in e, false); assert.equal(e.PATH, "/bin"); }
});
