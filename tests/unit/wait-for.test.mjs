// wait-for.mjs + deploy-status.mjs (issue #2386): the waiters that replace hand-rolled pgrep/sleep loops.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, check, waitFor, capForeground, floorVerdictLines, heldReport, UsageError, FOREGROUND_CAP_SEC, DEFAULT_TIMEOUT_MIN, resolveCondPaths, mergedOnDeploy } from "../../tools/ci/wait-for.mjs";
import { readStatus, waitStatus, stamp } from "../../tools/lib/deploy-status.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = () => mkTmpDir("wf-");
const fakeClock = () => { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; } }; };

test("resolveCondPaths anchors relative file/log paths to a root; absolute stay", () => {
  const root = "/repo";
  const out = resolveCondPaths([
    { kind: "file", path: "artifacts/logs/x.log" },
    { kind: "log", path: "a.log", re: /x/ },
    { kind: "file", path: "/abs/y.log" },
    { kind: "pid", pid: 1 },
  ], root);
  assert.equal(out[0].path, path.resolve(root, "artifacts/logs/x.log"));
  assert.equal(out[1].path, path.resolve(root, "a.log"));
  assert.equal(out[2].path, "/abs/y.log");
  assert.equal(out[3].pid, 1);
});

test("mergedOnDeploy defaults cwd to the repo root, not process.cwd()", () => {
  // From /tmp, process.cwd()-based git returned status 128 and the waiter
  // falsely reported "not yet on deploy" for a tip sha (cwd bug).
  const seen = [];
  const run = (_cmd, _args, opts) => {
    seen.push(opts.cwd);
    return { status: 0, stdout: "", stderr: "" };
  };
  const prev = process.cwd();
  try {
    process.chdir("/tmp");
    assert.equal(mergedOnDeploy("abcdef0", { run }), true);
  } finally {
    process.chdir(prev);
  }
  assert.equal(seen.length, 2, "fetch + merge-base --is-ancestor");
  assert.ok(seen.every((c) => path.resolve(c) === REPO_ROOT), `cwd=${seen.join(",")}`);
  assert.ok(seen.every((c) => path.resolve(c) !== path.resolve("/tmp")));
});

test("parseArgs: conditions, both flag spellings, defaults", () => {
  const a = parseArgs(["--load-below", "2.8", "--file-nonempty=x.log", "--pid-gone", "42", "--timeout=5"]);
  assert.deepEqual(a.conds, [{ kind: "load", max: 2.8 }, { kind: "file", path: "x.log" }, { kind: "pid", pid: 42 }]);
  assert.equal(a.timeoutMin, 5);
  assert.equal(parseArgs(["--pid-gone", "1"]).timeoutMin, DEFAULT_TIMEOUT_MIN);
});

test("the default --timeout is foreground-safe: a bare call is not refused (W25 row 13)", () => {
  // It defaulted to 30 min (1800 s) against its own 590 s foreground cap, so
  // `wait-for.mjs --pid-gone 1` exited 2 without waiting.
  const a = parseArgs(["--pid-gone", "1"]);
  assert.ok(a.timeoutMin * 60 <= FOREGROUND_CAP_SEC, `default ${a.timeoutMin} min exceeds the cap`);
  assert.equal(capForeground(a.timeoutMin, false).error, undefined);
  const r = spawnSync(process.execPath, ["tools/ci/wait-for.mjs", "--file-nonempty", "package.json"], { encoding: "utf8", env: { ...cleanEnv(), APEX_WAIT_BACKGROUND: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "= wait held");
});

test("every example in wait-for.mjs's header parses and passes the foreground cap", () => {
  const src = fs.readFileSync("tools/ci/wait-for.mjs", "utf8");
  const ex = [...src.matchAll(/^\/\/ +node tools\/ci\/wait-for\.mjs (.+?)(?:\s+#.*)?$/gm)].map((m) => m[1]);
  assert.ok(ex.length >= 4, `found ${ex.length} examples`);
  for (const line of ex) {
    const argv = [...line.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]).map((t) => (t === "<sha>" ? "0da70c389" : t));
    const a = parseArgs(argv);
    assert.equal(capForeground(a.timeoutMin, a.background).error, undefined, `header example refused: ${line}`);
  }
});

test("parseArgs: unknown flag, no condition, bad numbers are usage errors", () => {
  assert.throws(() => parseArgs(["--nope"]), (e) => e instanceof UsageError && /unknown flag --nope/.test(e.message));
  assert.throws(() => parseArgs([]), /at least one condition/);
  assert.throws(() => parseArgs(["--load-below", "abc"]), UsageError);
  assert.throws(() => parseArgs(["--pid-gone", "--timeout", "3"]), UsageError);
  for (const pid of ["0", "-1", "1.5", "2147483648", "9007199254740993"]) {
    assert.throws(() => parseArgs(["--pid-gone", pid]), UsageError, `invalid PID ${pid}`);
  }
  assert.throws(() => parseArgs(["stray"]), UsageError);
});

test("check: names what still blocks, ANDs conditions", () => {
  const deps = { load: () => 3.5, alive: () => true, size: () => 0 };
  const r = check([{ kind: "load", max: 2.8 }, { kind: "pid", pid: 9 }, { kind: "file", path: "f" }], deps);
  assert.equal(r.ok, false);
  assert.equal(r.pending.length, 3);
  assert.equal(check([{ kind: "load", max: 4 }], deps).ok, true);
});

test("waitFor: held once the load drops; 124 on timeout with the blocker named", async () => {
  const c = fakeClock();
  let l = 5;
  const held = await waitFor([{ kind: "load", max: 2 }], { timeoutMin: 10, pollSec: 60, ...c, deps: { load: () => (l -= 1.5) } });
  assert.equal(held.code, 0);
  const c2 = fakeClock();
  const to = await waitFor([{ kind: "pid", pid: 1 }], { timeoutMin: 2, pollSec: 30, ...c2, deps: { alive: () => true } });
  assert.equal(to.code, 124);
  assert.match(to.text, /pid 1 alive/);
});

test("CLI: exit 2 on usage, 0 on a pid that is gone, 124 on a live pid", () => {
  const cli = path.resolve("tools/ci/wait-for.mjs");
  assert.equal(spawnSync("node", [cli, "--bogus"]).status, 2);
  assert.equal(spawnSync("node", [cli, "--pid-gone", "1.5"]).status, 2);
  assert.equal(spawnSync("node", [cli, "--pid-gone", "2147483646", "--timeout", "1"]).status, 0);
  assert.equal(spawnSync("node", [cli, "--pid-gone", String(process.pid), "--timeout", "0.01", "--poll", "0.01"]).status, 124);
});

test("waitFor caps polling at the deadline and Node's maximum timer delay", async () => {
  const c = fakeClock();
  const r = await waitFor([{ kind: "pid", pid: 1 }], {
    timeoutMin: 0.01, pollSec: 60, ...c, deps: { alive: () => true },
  });
  assert.equal(r.code, 124);
  assert.equal(c.now(), 600, "a 600 ms timeout must not wait for the 60 s poll");
  const long = fakeClock();
  const sleeps = [];
  const held = await waitFor([{ kind: "pid", pid: 1 }], {
    timeoutMin: 100000, pollSec: 3e6, ...long,
    sleep: async (ms) => { sleeps.push(ms); await long.sleep(ms); },
    deps: { alive: () => sleeps.length === 0 },
  });
  assert.equal(held.code, 0);
  assert.deepEqual(sleeps, [2147483647], "larger Node delays would collapse to 1 ms");
});

test("readStatus: none / running / done / died map to exit codes", () => {
  const f = path.join(tmp(), "deploy.log");
  assert.equal(readStatus(f).code, 1);
  stamp(f, "start pid=77 mode=--gate-only");
  assert.deepEqual([readStatus(f, () => true).state, readStatus(f, () => true).code], ["running", 124]);
  assert.deepEqual([readStatus(f, () => false).state, readStatus(f, () => false).code], ["died", 1]);
  stamp(f, "done exit=0");
  assert.deepEqual([readStatus(f, () => true).state, readStatus(f, () => true).code], ["done", 0]);
  stamp(f, "start pid=78 mode=default");
  stamp(f, "done exit=3");
  assert.equal(readStatus(f).code, 1, "the LAST verdict wins over an earlier pass");
});

test("waitStatus: returns when the run ends, 124 when it never does", async () => {
  const f = path.join(tmp(), "deploy.log");
  stamp(f, "start pid=5 mode=--pr");
  const c = fakeClock();
  let polls = 0;
  const s = await waitStatus(f, { timeoutMin: 10, pollMs: 1000, ...c, alive: () => (++polls < 3) });
  assert.equal(s.state, "died");
  const c2 = fakeClock();
  const to = await waitStatus(f, { timeoutMin: 1, pollMs: 20_000, ...c2, alive: () => true });
  assert.equal(to.code, 124);
  assert.match(to.text, /WAIT TIMEOUT/);
});

test("deploy.mjs --status / --wait read the marker log (exit 0 / 1)", () => {
  const f = path.join(tmp(), "deploy.log");
  stamp(f, "start pid=2147483646 mode=--gate-only");
  stamp(f, "done exit=0");
  const run = (...a) => spawnSync("node", ["tools/ci/deploy.mjs", ...a, `--log=${f}`], { encoding: "utf8" });
  assert.equal(run("--status").status, 0);
  assert.equal(run("--wait", "--timeout", "1").status, 0);
  stamp(f, "done exit=1");
  assert.equal(run("--status").status, 1);
});

test("--log-matches: holds once a log line matches; names the missing verdict; bad regex is a usage error", () => {
  const a = parseArgs(["--log-matches", "x.log", "^= run (passed|failed)"]);
  assert.equal(a.conds[0].kind, "log");
  const deps = { read: () => "starting\n= run passed (3)\n" };
  assert.equal(check(a.conds, deps).ok, true);
  const miss = check(a.conds, { read: () => "still going\n" });
  assert.equal(miss.ok, false);
  assert.match(miss.pending[0], /x\.log has no line matching/);
  assert.equal(check(a.conds, { read: () => "" }).ok, false);
  assert.throws(() => parseArgs(["--log-matches", "x.log"]), UsageError);
  assert.throws(() => parseArgs(["--log-matches", "x.log", "("]), UsageError);
});

test("capForeground: a foreground --timeout over 590 s is REFUSED (exit 2), never clamped, and names run_in_background", () => {
  assert.equal(FOREGROUND_CAP_SEC, 590);
  assert.deepEqual(capForeground(5, false), { timeoutMin: 5, note: "" });
  const c = capForeground(30, false);
  assert.ok(["run_in_background", "--background", "refused", "--timeout is in minutes; the foreground cap is 9"].every((t) => c.error.includes(t)));
  assert.deepEqual(capForeground(45, true), { timeoutMin: 45, note: "" }, "--background lifts the cap");
  assert.equal(parseArgs(["--pid-gone", "1", "--background"]).background, true);
  assert.equal(parseArgs(["--pid-gone", "1"]).background, false);
  const r = spawnSync(process.execPath, ["tools/ci/wait-for.mjs", "--file-nonempty", "package.json", "--timeout", "30"], { encoding: "utf8", env: { ...cleanEnv(), APEX_WAIT_BACKGROUND: "" } });
  assert.deepEqual([r.status, r.stderr.includes("resend as a Bash run_in_background task")], [2, true], "a satisfied condition still exits non-zero: the flag, not the wait, is wrong");
});

test("the minutes-unit refusal pins its text and the exact --background resend (#9587)", () => {
  const c = capForeground(300, false, ["--log-matches", "artifacts/logs/floor-x.log", "^= ", "--timeout", "300"]);
  assert.equal(c.error,
    "wait-for: --timeout is in minutes; the foreground cap is 9 (--timeout 300 = 18000 s > 590 s) — refused, nothing waited.\n" +
    "resend as a Bash run_in_background task:\n" +
    "  node tools/ci/wait-for.mjs --background --log-matches artifacts/logs/floor-x.log '^= ' --timeout 300");
  assert.equal(capForeground(45, false).error.split("\n").at(-1), "  node tools/ci/wait-for.mjs --background --timeout 45 <condition>...", "without argv the resend is a template");
});

const FLOOR_LOG = [
  "[tooling-fast] --changed: 3 files (diff vs origin/deploy)",
  "[tooling-fast] START 1/3 fixture/a.test.mjs",
  "[tooling-fast] PASS  1/3 fixture/a.test.mjs duration=1.2s",
  "[tooling-fast] FAIL  2/3 fixture/b.test.mjs duration=0.8s",
  "[tooling-fast]   | AssertionError: expected 1 to equal 2",
  "[tooling-fast] PASS  3/3 fixture/c.test.mjs duration=0.4s",
  "[tooling-fast] failing files: fixture/b.test.mjs",
  "= tooling-fast failed (3 files, 1 failed)",
  "= bg exit 1",
  "",
].join("\n");

test("a held floor log prints its verdict lines after `= wait held`: FAIL, failing files, the closing line (#9587)", () => {
  assert.deepEqual(floorVerdictLines(FLOOR_LOG), [
    "[tooling-fast] FAIL  2/3 fixture/b.test.mjs duration=0.8s",
    "[tooling-fast] failing files: fixture/b.test.mjs",
    "= tooling-fast failed (3 files, 1 failed)",
    "= bg exit 1",
  ]);
  assert.equal(floorVerdictLines("= run done\nsomething else\n"), null, "a non-floor log prints nothing extra");
  const conds = [{ kind: "log", path: "/l/floor.log", re: /^= /m }, { kind: "pid", pid: 1 }];
  assert.deepEqual(heldReport(conds, { read: () => FLOOR_LOG }).slice(0, 2), ["-- /l/floor.log (floor verdict)", "[tooling-fast] FAIL  2/3 fixture/b.test.mjs duration=0.8s"]);
  assert.deepEqual(heldReport(conds, { read: () => "x\n= bg exit 0\n" }), []);
  assert.deepEqual(heldReport(conds, { printTail: 2, read: () => "a\nb\nc\n" }), ["-- /l/floor.log (last 2 lines)", "b", "c"]);
  assert.equal(parseArgs(["--log-matches", "x.log", "^= ", "--print-tail", "5"]).printTail, 5);
  assert.throws(() => parseArgs(["--pid-gone", "1", "--print-tail", "5"]), UsageError);
  assert.throws(() => parseArgs(["--log-matches", "x.log", "^= ", "--print-tail", "1.5"]), UsageError);
});

test("CLI: a held wait on a fixture floor log prints `= wait held` then the verdict lines", () => {
  const dir = tmp();
  const log = path.join(dir, "floor.log");
  fs.writeFileSync(log, FLOOR_LOG);
  const r = spawnSync(process.execPath, ["tools/ci/wait-for.mjs", "--log-matches", log, "^= tooling-fast ", "--timeout", "1"], { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), [
    "= wait held",
    `-- ${log} (floor verdict)`,
    "[tooling-fast] FAIL  2/3 fixture/b.test.mjs duration=0.8s",
    "[tooling-fast] failing files: fixture/b.test.mjs",
    "= tooling-fast failed (3 files, 1 failed)",
    "= bg exit 1",
  ]);
});

test("--merged <sha>: parsed, polled no faster than 30 s, judged through the deps.merged probe (the sanctioned merge watch)", () => {
  const a = parseArgs(["--merged", "0DA70C389", "--poll", "3"]);
  assert.deepEqual(a.conds, [{ kind: "merged", sha: "0da70c389" }]);
  assert.equal(a.pollSec, 30, "a fetch per poll: never faster than 30 s");
  assert.throws(() => parseArgs(["--merged", "not-a-sha"]), UsageError);
  assert.throws(() => parseArgs(["--merged", "abc12"]), UsageError, "7-40 hex");
  let on = false;
  const deps = { merged: (sha) => { assert.equal(sha, "0da70c389"); return on; } };
  let r = check(a.conds, deps);
  assert.equal(r.ok, false);
  assert.equal(r.pending[0], "0da70c389 not yet on origin/claude/f1-game-project-26h3ng");
  on = true;
  assert.equal(check(a.conds, deps).ok, true);
});

test("waiterCommand prints the ONE background waiter line, repo-relative, regex single-quoted (#8052 R1)", async () => {
  const { waiterCommand } = await import("../../tools/ci/wait-for.mjs");
  const prev = process.env.CURSOR_AGENT, prevCodex = process.env.CODEX_THREAD_ID;
  delete process.env.CURSOR_AGENT;
  delete process.env.CODEX_THREAD_ID;
  try {
    const line = waiterCommand(path.join(REPO_ROOT, "artifacts/logs/floor-x.log"), "^= ");
    assert.equal(line, "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches artifacts/logs/floor-x.log '^= '");
    assert.equal(waiterCommand("a.log", "it's"), "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches a.log 'it'\\''s'");
    assert.equal(waiterCommand("my logs/x.log", "^= "), "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches 'my logs/x.log' '^= '");
  } finally {
    if (prev === undefined) delete process.env.CURSOR_AGENT;
    else process.env.CURSOR_AGENT = prev;
    if (prevCodex === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = prevCodex;
  }
  // The printed line parses: it is a command wait-for itself accepts.
  const p = parseArgs(["--background", "--timeout", "45", "--log-matches", "artifacts/logs/floor-x.log", "^= "]);
  assert.deepEqual([p.background, p.conds[0].kind], [true, "log"]);
});

test("waiterCommand under CURSOR_AGENT prints the 9-minute foreground form and says exit 124", async () => {
  const { waiterCommand } = await import("../../tools/ci/wait-for.mjs");
  const prev = process.env.CURSOR_AGENT;
  process.env.CURSOR_AGENT = "1";
  try {
    const line = waiterCommand(path.join(REPO_ROOT, "artifacts/logs/floor-x.log"), "^= ");
    assert.equal(line, "node tools/ci/wait-for.mjs --log-matches artifacts/logs/floor-x.log '^= ' --timeout 9 # exit 124: run once more, then report");
    assert.equal(waiterCommand("a.log", "it's"), "node tools/ci/wait-for.mjs --log-matches a.log 'it'\\''s' --timeout 9 # exit 124: run once more, then report");
    const cmd = line.split(" # ")[0];
    assert.equal(cmd, "node tools/ci/wait-for.mjs --log-matches artifacts/logs/floor-x.log '^= ' --timeout 9");
    const p = parseArgs(["--log-matches", "artifacts/logs/floor-x.log", "^= ", "--timeout", "9"]);
    assert.equal(p.background, false);
    assert.equal(p.timeoutMin, 9);
  } finally {
    if (prev === undefined) delete process.env.CURSOR_AGENT;
    else process.env.CURSOR_AGENT = prev;
  }
});

test("waiterCommand under CODEX_THREAD_ID prints the foreground form, never --background (#12798 L1)", async () => {
  const { waiterCommand } = await import("../../tools/ci/wait-for.mjs");
  const prev = process.env.CURSOR_AGENT, prevCodex = process.env.CODEX_THREAD_ID;
  delete process.env.CURSOR_AGENT;
  process.env.CODEX_THREAD_ID = "thread-1";
  try {
    const line = waiterCommand(path.join(REPO_ROOT, "artifacts/logs/floor-x.log"), "^= ");
    assert.equal(line, "node tools/ci/wait-for.mjs --log-matches artifacts/logs/floor-x.log '^= ' --timeout 9 # exit 124: run once more, then report");
    assert.doesNotMatch(line, /--background/);
    const p = parseArgs(["--log-matches", "artifacts/logs/floor-x.log", "^= ", "--timeout", "9"]);
    assert.equal(p.background, false);
  } finally {
    if (prev === undefined) delete process.env.CURSOR_AGENT;
    else process.env.CURSOR_AGENT = prev;
    if (prevCodex === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = prevCodex;
  }
});

// ── #12857 m2: --any waits on N logs with ONE waiter and names the one that matched; AND stays the default ──────
test("--any returns on the second log's match and names it; without --any the same pair keeps waiting (AND)", async () => {
  const dir = tmp();
  try {
    const a = path.join(dir, "floor-a.log"), b = path.join(dir, "floor-b.log");
    fs.writeFileSync(a, "[tooling-fast] START 1/2 x\n");
    fs.writeFileSync(b, "[tooling-fast] FAIL y.test.mjs\n= tooling-fast failed (2 files, 1 failed)\n");
    const argv = ["--log-matches", a, "^= ", "--log-matches", b, "^= "];
    assert.equal(parseArgs(argv).any, false, "AND is the default");
    const parsed = parseArgs(["--any", ...argv]);
    assert.equal(parsed.any, true);
    const allOf = check(parsed.conds);
    assert.equal(allOf.ok, false, "default check ANDs: one log has no verdict yet");
    const anyOf = check(parsed.conds, {}, { any: true });
    assert.equal(anyOf.ok, true);
    assert.deepEqual(anyOf.met.map((c) => c.path), [b]);
    const c = fakeClock();
    const andWait = await waitFor(parsed.conds, { timeoutMin: 1, pollSec: 30, ...c });
    assert.equal(andWait.code, 124);
    assert.match(andWait.text, /floor-a\.log has no line matching/);
    // The CLI end to end: held at once, names log b (not a), prints only b's floor verdict.
    const r = spawnSync(process.execPath, ["tools/ci/wait-for.mjs", "--any", ...argv, "--timeout", "1"], { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv() });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.split("\n");
    assert.equal(out[0], `= wait held (any) — met: ${b} matches ^= `);
    assert.doesNotMatch(r.stdout, /floor-a\.log/);
    assert.ok(out.includes("= tooling-fast failed (2 files, 1 failed)"), r.stdout);
    // And without --any the CLI does not return on b alone.
    const and = spawnSync(process.execPath, ["tools/ci/wait-for.mjs", ...argv, "--timeout", "0.02", "--poll", "0.2"], { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv() });
    assert.equal(and.status, 124, and.stdout + and.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
