/* tool-hook-fixes.test.mjs — orchestration review 2026-10-29 fix 4: sync-pr/deploy merge staging, leftover sync branch,
   test-bg --grep, the stop-guard and protect-files hook papercuts, the generated sw.js required-lazy list. */
import "../helpers/git-fixture-env.mjs";
import { gitIn } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { commitMerge } from "../../tools/ci/deploy.mjs";
import { returnTo, leftoverAction, headMoved } from "../../tools/ci/sync-pr.mjs";
import { parseTestBgArgv, shQuote } from "../../tools/ci/test-bg.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";



const ok = (out = "") => ({ code: 0, out, err: "" });

test("commitMerge stages EVERY regenerated file before the merge commit", () => {
  const calls = [];
  commitMerge({ g: (a) => (calls.push(a.join(" ")), ok()) });
  assert.deepEqual(calls, ["add -A", "commit --no-edit -q"]);
});

test("a failed merge commit keeps the merge in progress and prints the recovery", () => {
  const calls = [];
  const g = (a) => { calls.push(a.join(" ")); return a[0] === "commit" ? { code: 1, out: "", err: "guards: cache miss" } : ok(); };
  let e;
  try { commitMerge({ g }); } catch (x) { e = x; }
  assert.ok(e && e.keepMerge, "flagged so sync-pr does not abort");
  assert.ok(["merge commit failed (guards: cache miss)", "MERGE_HEAD kept", "git add -A && git commit --no-edit"].every((t) => e.message.includes(t)), e.message);
  assert.ok(!calls.some((c) => c.startsWith("merge --abort")), "nothing aborted");
  const git = (a) => (calls.push("RT " + a.join(" ")), ok());
  const r = returnTo("main", "sync-pr-x", git, { keepMerge: true });
  assert.ok(r.line.includes("LEFT IN PROGRESS"));
  assert.ok(!calls.some((c) => c.startsWith("RT ")), "returnTo touches neither MERGE_HEAD nor the checkout");
});

test("leftoverAction: delete a dead sync branch, reuse one whose merge holds the tip, refuse one with unmerged own commits", () => {
  const g = (own, tipIn) => (a) => a[0] === "rev-list" ? ok(String(own)) : a[0] === "merge-base" ? { code: tipIn ? 0 : 1, out: "", err: "" } : { code: 1, out: "", err: "" };
  const acts = [[0, false], [2, true], [2, false]].map(([n, t]) => leftoverAction("sync-pr-x", "x", g(n, t)).action);
  assert.deepEqual(acts, ["delete", "resume", "refuse"]);
});

test("headMoved warns only on a real difference", () => {
  assert.deepEqual([headMoved("a", "a"), headMoved("a", "b"), headMoved("", "b")], [false, true, false]);
});

test("test-bg accepts --grep (both spellings) and quotes it for sh -c", () => {
  const greps = [["--spec", "tests/specs/circuit-foundation.spec.js", "--grep", "pit stop"], ["--grep=a|b", "--spec", "tests/specs/smoke.spec.js"], ["--spec", "tests/specs/smoke.spec.js"]].map((a) => parseTestBgArgv(a).grep);
  assert.deepEqual([...greps, shQuote("it's $x")], ["pit stop", "a|b", null, `'it'\\''s $x'`]);
});

test("sw.js's required-lazy list is GENERATED from LAZY_CAREER_UI (no hand-edited regex line)", () => {
    const r = spawnSync(process.execPath, ["tools/gen/gen-shell.mjs", "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

const protect = (command, cwd) => spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), encoding: "utf8", cwd });

// protect-files reads Write/Edit only since 2026-11-03 (plan §4.7): the Bash-write classification test went with the shell parser.

test("protect-files: MAIN may edit shared-contract files under a subdirectory; linked worktrees remain protected", () => {
  // git prints --git-dir absolute but --git-common-dir relative ("../../.git")
  // from tools/gen/; the text compare read that as a linked worktree (2026-10-30).
  // ROOT itself may be linked: create both identities without touching the
  // real main checkout or depending on another session's worktree layout.
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const fixture = fs.mkdtempSync(path.join(ROOT, "artifacts", "shared-contract-hook-"));
  const main = path.join(fixture, "main"), linked = path.join(fixture, "linked");
  fs.mkdirSync(main);
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=Hook fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: main, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim();
  };
  const files = ["tools/gen/gen-shell.mjs", "tools/manifest.cjs"];
  try {
    git("init", "-q");
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(main, file)), { recursive: true });
      fs.writeFileSync(path.join(main, file), "fixture original\n");
    }
    git("add", "tools");
    git("commit", "-qm", "fixture");
    git("worktree", "add", "--quiet", "--detach", linked, "HEAD");
    const observed = [];
    for (const [checkout, root] of [["main", main], ["linked", linked]]) {
      for (const file of files) {
        const target = path.join(root, file);
        const r = spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")], {
          input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: target, old_string: "fixture original", new_string: "changed" } }),
          encoding: "utf8", cwd: root });
        observed.push({ checkout, file, status: r.status,
          sharedContract: /shared-contract file.*owned by the main/.test(r.stderr),
          unchanged: fs.readFileSync(target, "utf8") === "fixture original\n" });
      }
    }
    assert.deepEqual(observed, ["main", "linked"].flatMap((checkout) => files.map((file) => ({
      checkout, file, status: checkout === "main" ? 0 : 2,
      sharedContract: checkout === "linked", unchanged: true,
    }))), "only MAIN permits the proposed Edit; every fixture file stays unchanged");
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

// stop-guard.sh was deleted 2026-11-03 with the local browser runs it watched (plan §4.2 / §4.7).

// Behavioural rows for the advisory hooks (W14): the real scripts on a throwaway repo under artifacts/.
function hookRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", prefix));
  spawnSync("git", ["init", "-q", dir]);
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  return { dir, put, rm: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("post-edit.sh: a js/ file that does not parse is named; a new test file with no header comment is told it needs one", () => {
  const r = hookRepo("post-edit-");
  // fixture paths in a throwaway repo, spelled in parts so they never read as references into this tree
  const BAD = ["js", "bad.js"].join("/"), GOOD = ["js", "good.js"].join("/"), NEW = ["tests/unit", "new-thing.test.mjs"].join("/"), BARE = ["tests/unit", "bare-thing.test.mjs"].join("/");
  try {
    r.put(BAD, "function (\n");
    r.put(NEW, "// new-thing — covers x.\n");
    r.put(BARE, "import test from \"node:test\";\n");
    const hook = (rel) => {
      const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/post-edit.sh")], { encoding: "utf8",
        input: JSON.stringify({ tool_name: "Edit", hook_event_name: "PostToolUse", tool_input: { file_path: path.join(r.dir, rel) } }) });
      assert.equal(out.status, 0, out.stderr);
      return out.stdout.trim() ? JSON.parse(out.stdout).hookSpecificOutput.additionalContext : "";
    };
    assert.equal(hook(BAD).split("\n")[0], `[post-edit] ${BAD} does not parse:`);
    // A header comment is all the built coverage page needs (#5389 retired the committed docs/ copy).
    assert.equal(hook(NEW), "", "a new test with a header comment needs nothing more from this hook");
    assert.equal(hook(BARE), "[post-edit] bare-thing.test.mjs is not fully registered — test:guards fails the commit until it is:\n"
      + "  - give it a one-sentence header comment (what it covers): its row in the built coverage page (`node tools/docs/gen-coverage-table.mjs` → artifacts/TESTING-COVERAGE.md) is read from it");
    r.put(GOOD, "var x = 1;\n");
    assert.equal(hook(GOOD), "", "a clean edit says nothing");
  } finally { r.rm(); }
});

test("post-edit.sh: assertPins delta vs HEAD (+N named, 0 silent)", () => {
  const r = hookRepo("post-edit-pins-");
  const UNIT = ["tests/unit", "pin-delta.test.mjs"].join("/");
  const hook = (rel) => {
    const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/post-edit.sh")], { encoding: "utf8",
      input: JSON.stringify({ tool_name: "Edit", hook_event_name: "PostToolUse", tool_input: { file_path: path.join(r.dir, rel) } }) });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim() ? JSON.parse(out.stdout).hookSpecificOutput.additionalContext : "";
  };
  const git = (...args) => {
    const x = spawnSync("git", args, { cwd: r.dir, encoding: "utf8" });
    assert.equal(x.status, 0, x.stdout + x.stderr);
    return x;
  };
  try {
  r.put(UNIT, "// pin-delta — fixture for post-edit assertPins advice.\nimport test from \"node:test\";\n");
  git("-c", "user.email=t@t", "-c", "user.name=t", "add", UNIT);
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
  const pinStmt = (ch) => `${["assert", "match"].join(".")}(${JSON.stringify(ch)}, /${ch}/);`;
  r.put(UNIT, `// pin-delta — fixture for post-edit assertPins advice.\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("x", () => { ${pinStmt("a")} ${pinStmt("b")} ${pinStmt("c")} });\n`);
  const ctx = hook(UNIT);
  assert.equal(
    ctx.split("\n")[0],
    "[post-edit] assertPins: +3 in this file vs HEAD; prefer behaviour asserts, or book it with node tools/check/ratchets.mjs --update --fragment and push the CEILING-HISTORY.md entry",
  );
  r.put(UNIT, "// pin-delta — fixture for post-edit assertPins advice.\nimport test from \"node:test\";\n// behaviour-only edit, no new pins\n");
  assert.equal(hook(UNIT), "", "zero or negative delta prints nothing");
  } finally { r.rm(); }
});

test("post-edit.sh: a new unregistered unit test names append-to-existing advice", () => {
  // Keep the deliberately unregistered file out of the parallel coverage audit.
  const r = hookRepo("post-edit-unregistered-");
  const rel = ["tests", "unit", ".hook-ephemeral-7824.test.mjs"].join("/");
  const abs = path.join(r.dir, rel);
  try {
    r.put(rel, "// ephemeral hook fixture — coverage advice only.\nimport test from \"node:test\";\n");
    // The audit CLI resolves its root from its own path. Copy the entry point and
    // share its dependencies so it scans only the fixture with real group rules.
    const audit = "tools/ci/test-coverage-audit.mjs";
    r.put(audit, fs.readFileSync(path.join(ROOT, audit), "utf8"));
    r.put("package.json", fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    fs.mkdirSync(path.join(r.dir, "tests", "specs"));
    for (const dep of ["tools/ci/tooling-fast.mjs", "tools/gen/gen-test-groups.mjs"]) {
      fs.mkdirSync(path.dirname(path.join(r.dir, dep)), { recursive: true });
      fs.symlinkSync(path.join(ROOT, dep), path.join(r.dir, dep));
    }
    const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/post-edit.sh")], { encoding: "utf8",
      input: JSON.stringify({ tool_name: "Edit", hook_event_name: "PostToolUse", tool_input: { file_path: abs } }) });
    assert.equal(out.status, 0, out.stderr);
    const ctx = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
    assert.equal(
      ctx.split("\n").some((line) => line.includes("append these cases to an existing registered test file instead")),
      true,
    );
  } finally { r.rm(); }
});

test("session-start.sh dry mode: names the bounded install and an open hatch, and changes nothing", () => {
  const r = hookRepo("session-start-");
  try {
    r.put("package.json", "{}\n"); r.put("package-lock.json", "{}\n"); r.put(".githooks/pre-commit", "#!/bin/sh\n");
    r.put(".claude/allow-protected", "");
    const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/session-start.sh")], { encoding: "utf8", timeout: 60000,
      env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: r.dir, APEX_SESSION_START_DRY: "1", APEX_SKIP_SESSION_INSTALL: "" } });
    assert.equal(out.status, 0, out.stderr);
    // The first two fields and the last are fixed; the ones between (Chromium, lsp, branch, loadavg) depend on the box.
    const head = "apex26 session-start: npm ci: would run (dry); hooksPath: would set .githooks (was unset; dry); ";
    assert.equal(out.stdout.slice(0, head.length), head);
    assert.equal(out.stdout.trim().split("; ").at(-1), "HATCH ACTIVE: .claude/allow-protected (remove it when the assigned edit is done);");
    assert.ok(!fs.existsSync(path.join(r.dir, "node_modules")), "no install ran");
    assert.equal(spawnSync("git", ["-C", r.dir, "config", "--get", "core.hooksPath"], { encoding: "utf8" }).stdout.trim(), "", "no git config write");
    const src = fs.readFileSync(path.join(ROOT, ".claude/hooks/session-start.sh"), "utf8");
    assert.match(src, /timeout -k 5 120 npm ci/, "the install is bounded inside the 300 s hook");
    // #10708 H4-7: the browser install is bounded too, and both bounds fit the hook's own timeout together
    const calls = src.match(/bash "\$ROOT\/tools\/env\/install-browsers\.sh" >/g) || [];
    const bounded = src.match(/timeout -k \d+ \d+ bash "\$ROOT\/tools\/env\/install-browsers\.sh" >/g) || [];
    assert.equal(calls.length, 1, "one browser install call");
    assert.equal(bounded.length, calls.length, "the browser install runs under timeout");
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
    const own = settings.hooks.SessionStart.flatMap((h) => h.hooks).find((h) => /session-start\.sh/.test(h.command));
    const bounds = [...src.matchAll(/timeout -k (\d+) (\d+) (?:npm ci|bash "\$ROOT\/tools\/env\/install-browsers\.sh")/g)].map((m) => +m[1] + +m[2]);
    assert.equal(bounds.length, 2);
    assert.ok(bounds.reduce((a, b) => a + b, 0) < own.timeout, `installs ${bounds.join("+")} s fit the hook's ${own.timeout} s`);
  } finally { r.rm(); }
});

test("session-start.sh tracks origin/<branch> when the clone left no upstream, and is a quiet no-op when the remote lacks it (#9190 F11)", () => {
  const r = hookRepo("session-upstream-");
  const remote = fs.mkdtempSync(path.join(ROOT, "artifacts", "session-remote-"));
  const git = gitIn(r.dir);
  try {
    gitIn(remote)("init", "-q", "--bare");
    // a fresh node_modules stamp so the non-dry run skips npm ci
    r.put("package.json", "{}\n"); r.put("package-lock.json", "{}\n"); r.put("node_modules/.package-lock.json", "{}\n");
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(r.dir, "node_modules/.package-lock.json"), later, later);
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x");
    git("checkout", "-q", "-b", "feat");
    git("remote", "add", "origin", remote);
    const run = () => spawnSync("bash", [path.join(ROOT, ".claude/hooks/session-start.sh")], { encoding: "utf8", timeout: 60000,
      env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: r.dir, HOME: r.dir, APEX_SKIP_BROWSER_INSTALL: "1", APEX_SKIP_SESSION_INSTALL: "" } });
    const upstream = (o) => o.stdout.trim().split("; ").find((f) => f.startsWith("upstream:"));
    let out = run();
    assert.equal(out.status, 0, out.stderr);
    assert.equal(upstream(out), undefined, "no remote branch: nothing said, nothing set");
    assert.throws(() => git("rev-parse", "-q", "--verify", "@{u}"));
    // push without -u, so the branch exists remotely but is not tracked (the shallow-clone state)
    git("push", "-q", "origin", "feat");
    out = run();
    assert.equal(out.status, 0, out.stderr);
    assert.equal(upstream(out), "upstream: origin/feat");
    assert.equal(git("rev-parse", "--abbrev-ref", "@{u}"), "origin/feat");
    out = run();
    assert.equal(upstream(out), undefined, "an existing upstream is left alone");
  } finally { r.rm(); fs.rmSync(remote, { recursive: true, force: true }); }
});

test("session-start.sh prints apex-lsp up only when tsc answers and the server entry exists, else down with why (#7070 P1b)", () => {
  const r = hookRepo("session-lsp-");
  try {
    r.put("package.json", "{}\n"); r.put("package-lock.json", "{}\n");
    const line = () => {
      const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/session-start.sh")], { encoding: "utf8", timeout: 60000,
        env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: r.dir, HOME: r.dir, APEX_SESSION_START_DRY: "1", APEX_SKIP_SESSION_INSTALL: "" } });
      assert.equal(out.status, 0, out.stderr);
      return (out.stdout.match(/lsp: ([^;]*);/) || [])[1];
    };
    assert.equal(line(), "apex-lsp down (no node_modules/.bin/tsc — npm install)", "no tsc");
    r.put("node_modules/.bin/tsc", "#!/bin/sh\necho 'Version 7.0.2'\n");
    fs.chmodSync(path.join(r.dir, "node_modules/.bin/tsc"), 0o755);
    assert.equal(line(), "apex-lsp down (no tools/mcp/lsp-mcp.mjs, tsc 7.0.2)", "tsc but no server entry");
    r.put("tools/mcp/lsp-mcp.mjs", "// entry\n");
    assert.equal(line(), "apex-lsp up (tsc 7.0.2)", "both present");
  } finally { r.rm(); }
});

test("session-start.sh prints orchestrator: yes|no with github-mcp-guard's predicate, no when unknown (#6458 item 2)", () => {
  const r = hookRepo("session-orch-");
  try {
    r.put("package.json", "{}\n"); r.put("package-lock.json", "{}\n");
    const line = (env) => {
      const out = spawnSync("bash", [path.join(ROOT, ".claude/hooks/session-start.sh")], { encoding: "utf8", timeout: 60000,
        env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: r.dir, HOME: r.dir, APEX_SESSION_START_DRY: "1", APEX_SKIP_SESSION_INSTALL: "",
          APEX_ROLE: "", APEX_ORCH_ENV: "", CLAUDE_CODE_CHILD_SESSION: "", ...env } });
      assert.equal(out.status, 0, out.stderr);
      return (out.stdout.match(/orchestrator: (yes|no);/) || [])[1];
    };
    assert.equal(line({}), "no");
    assert.equal(line({ APEX_ROLE: "orchestrator" }), "yes");
    assert.equal(line({ APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "1" }), "no", "a child needs APEX_ORCH_ENV");
    assert.equal(line({ APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_abc123XYZ" }), "yes");
    assert.equal(line({ APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_x" }), "no", "the id's shape is checked");
    r.put(".claude/settings.json", JSON.stringify({ env: { APEX_ROLE: "orchestrator" } }));
    assert.equal(line({ APEX_ROLE: "orchestrator" }), "no", "a key planted in a settings env is never trusted");
    r.put(".claude/settings.json", "{not json");
    assert.equal(line({ APEX_ROLE: "orchestrator" }), "no", "an unreadable settings file fails closed");
  } finally { r.rm(); }
});
