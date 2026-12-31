// bash-guard-hardening.test.mjs — the Bash guard (.claude/hooks/bash-guard.sh → bash-guard.py on the shellparse.py
// tokeniser). Every row RUNS the real hook on a sample payload. The guard judges the simple commands a shell would
// run, so each rule is tested in the spellings a shell accepts (leading space, compounds, wrappers, env prefixes,
// global flags, substitutions, `bash -c`, a heredoc a shell reads) and against text that only MENTIONS a rule
// (a commit message, an echo, a heredoc written to a file, a grep pattern), which must pass.
//
// Run: node --test tests/unit/bash-guard-hardening.test.mjs   (< 10 s)
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
const HOOK = path.join(ROOT, ".claude/hooks/bash-guard.sh");
const run = (command, extra = {}, env = {}) => spawnSync("bash", [HOOK], {
  input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, ...extra }),
  encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT, ...env },
});
const refused = (cmd, re, extra) => { const r = run(cmd, extra); assert.equal(r.status, 2, `must refuse: ${JSON.stringify(cmd)}\n${r.stderr}`); if (re) assert.match(r.stderr, re, cmd); };
const allowed = (cmd, extra) => {
  const r = run(cmd, extra);
  assert.equal(r.status, 0, `must allow: ${JSON.stringify(cmd)}\n${r.stderr}`);
  if (r.stdout.trim()) assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, undefined, `no decision for ${cmd}`);
  return r;
};
const SUB = { agent_id: "a1", agent_type: "worker" };
const MARK = "export APEX_SUBAGENT=1\n";   // the agent cards' first line of every subagent Bash command (#9348)
const HP = "core." + "hooksPath";

test("1. kills by name are refused in every shell spelling; listing processes and killing a pid you hold pass", () => {
  for (const cmd of ["pkill -f chrome", "pkill -9 -f node", "pkill --full playwright", "pkill -9f node", "sudo pkill -f chrome",
    "timeout 5 pkill -f x", "ls; pkill -f chrome", 'pkill -f "serve -l 3456"', " pkill -f x", "if true; then pkill -f x; fi",
    "{ pkill -f x; }", "command pkill -f x", "env FOO=1 pkill -f x", "env -i pkill -f x", "nice -n 5 pkill -f x", "\\pkill -f x",
    "/usr/bin/pkill -f x", "while true; do pkill -f x; done", "! pkill -f x", 'echo "$(pkill -f x)"', "pkill '-f' x",
    "bash -c 'pkill -f x'", "sh -c \"pkill -f x\"", "eval 'pkill -f x'", "bash <<'EOF'\npkill -f chrome\nEOF",
    "case a in a) pkill -f x;; esac", "pkill chrome", "pkill -x chrome", "nohup pkill node &"])
    refused(cmd, /pkill/);
  for (const cmd of ["killall chrome", "killall node", "sudo killall -9 chrome", "x=1; killall chrome"]) refused(cmd, /killall/);
  for (const cmd of ["kill -9 $(pgrep -f chrome)", "pgrep -f chrome | xargs kill -9", "pgrep chrome | xargs kill", "kill $(pidof chrome)",
    "kill -9 `pgrep chrome`", "pidof chrome | xargs -r kill",
    "pgrep -f chrome | while read p; do kill $p; done", "pids=$(pgrep -f chrome); kill $pids",   // #10263 1
    "for p in $(pidof chrome); do kill -9 \"$p\"; done", "while read p; do kill $p; done < <(pgrep chrome)",
    "pgrep -f chrome > pids.txt; xargs kill < pids.txt"])
    refused(cmd, /pgrep|pidof/);
  for (const cmd of ["git status", "ps -eo pid,comm", 'echo "pkill -f chrome"', "pgrep -u root bash", "pgrep -fa chrome", "kill 999999",
    "grep -n pkill .claude/hooks/bash-guard.sh", "git commit -m 'stop: never pkill -f'", "cat > notes.md <<'EOF'\npkill -f chrome\nkillall node\nEOF",
    "ps aux | grep Chrome", "kill %1", "node x.js & pid=$!; pgrep -fa node; kill $pid", "pgrep -fa node 2>/dev/null; kill $!"])
    allowed(cmd);
});

test("1b. a kill of a Chromium pid is refused unless that kill carries APEX_KILL_OK=1", { skip: !fs.existsSync("/proc/self/comm") && "needs Linux /proc to give a process a chrome comm" }, async () => {
  // A process whose /proc/<pid>/comm reads `chrome`: comm is the executable's name, so run a copy of sleep called chrome.
  const bin = fs.mkdtempSync(path.join(ROOT, "artifacts", "chrome-comm-"));
  fs.copyFileSync(spawnSync("bash", ["-c", "command -v sleep"], { encoding: "utf8" }).stdout.trim(), path.join(bin, "chrome"));
  fs.chmodSync(path.join(bin, "chrome"), 0o755);
  const fake = spawn(path.join(bin, "chrome"), ["30"], { stdio: "ignore", detached: true });
  const t0 = Date.now();
  while (Date.now() - t0 < 2000) { try { if (fs.readFileSync(`/proc/${fake.pid}/comm`, "utf8").trim() === "chrome") break; } catch { /* not yet */ } }
  try {
    assert.equal(fs.readFileSync(`/proc/${fake.pid}/comm`, "utf8").trim(), "chrome", "fixture: comm must read chrome");
    refused(`kill ${fake.pid}`, /is a Chromium/);
    refused(`kill -9 ${fake.pid}`, /is a Chromium/);
    refused(`ls && kill -s TERM ${fake.pid}`, /is a Chromium/);
    refused(`kill ${fake.pid} # APEX_KILL_OK=1`, /is a Chromium/);                 // a comment is not an assignment
    allowed(`APEX_KILL_OK=1 kill ${fake.pid}`);
    allowed(`ls; APEX_KILL_OK=1 kill ${fake.pid}`);                                  // the assignment is on the kill itself
  } finally { try { process.kill(-fake.pid, "SIGKILL"); } catch { /* gone */ } fs.rmSync(bin, { recursive: true, force: true }); }
});

test("2. a subagent never starts a browser run, by any entry point; browser-free modes and the main session pass", () => {
  const browser = [
    "node tools/ci/test-bg.mjs smoke", "node ./tools/ci/test-bg.mjs smoke", "node /home/user/f1-game/tools/ci/test-bg.mjs smoke",
    "npx playwright test tests/specs/autopilot.spec.js", "playwright test", "npm exec playwright test", "npm test -- tests/specs/autopilot.spec.js", "npm t",
    "npm run test", "npm run test --silent", "npm run-script test", "npm run -s test -- x", " npm test", "command npm test", "time npm test",
    "if true; then npm test; fi", "node_modules/.bin/playwright test", "./node_modules/.bin/playwright test x", "node node_modules/playwright/cli.js test",
    "npx --yes playwright test", "node tools/ci/verify-change.mjs --wait", "node tools/ci/verify-change.mjs", "node tools/ci/run-playwright.mjs --group smoke",
    "npm run test:smoke", "npm run --silent test:smoke -- --workers=1", "node tools/mcp/debug-chrome.mjs start", "python3 tools/mcp/probe-mcp.py chrome-start",
    "node tools/mcp/browser-http-up.mjs", "node tools/mcp/apex-tools-mcp.mjs call apex_shot '{\"track\":\"monza\"}'",
    "node tools/mcp/apex-tools-mcp.mjs call apex_eval '{\"expr\":\"1\"}'", "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome --headless",
    "chromium --headless about:blank", "APEX_X=1 npx playwright test", "bash -c 'npm test'",
    "node tools/check/offline-precache-check.cjs", "node ./tools/check/offline-precache-check.cjs --json",
    "node tools/check/offline-precache-check.cjs help", "node tools/check/offline-precache-check.cjs spa help",   // `help` is a circuit id there
    "npm x playwright test", "npm x -- playwright test x", "npm it", "npm cit", "npm install-test", "npm install-ci-test",   // #10263 2
  ];
  const nodeOnly = [
    "node tools/ci/test-bg.mjs --status", "node tools/ci/test-bg.mjs --tail smoke", "node tools/ci/test-bg.mjs --stop", "node tools/ci/verify-change.mjs --fast --json",
    "node tools/ci/verify-change.mjs --plan", "npm run test:guards", "npm run test:tooling-fast -- --changed",
    "node --test tests/unit/ratchets.test.mjs", "node tools/track/verify-track.cjs monza", "node tools/shot/frame-report.mjs --track monza",
    "node tools/mcp/debug-chrome.mjs status", "node tools/ci/pick-tests.mjs", "node tools/shot/agent.mjs monza info --vm", "node tools/shot/agent.mjs --help",
    "node tools/shot/shot.mjs --help", "node tools/ui/layout-audit.mjs --plan", "node tools/shot/shot-survey.mjs --list-locations --track monza",
    "node tools/mcp/apex-tools-mcp.mjs call apex_eval '{\"expr\":\"1\",\"vm\":true}'", "node tools/mcp/apex-tools-mcp.mjs call apex_status '{}'",
    "npx playwright --version", "npx playwright install chromium", "npx playwright test --list", "node tools/mcp/browser-http-up.mjs --stop",
    "cat > scratch/x.md <<'EOF'\nnpm test\nnpx playwright test\nEOF", "cat > scratch/n.md <<'EOF'\nnode tools/ci/test-bg.mjs smoke\nremote-group garage-angles career-economy\nEOF",
    "echo 'run test-bg and garage-angles'", "node tools/shot/garage-angles.mjs --help", "node tools/net/rtc-e2e.mjs --help", "grep -rn 'playwright test' tools/ci", "echo 'npm test'", "npm run gen",
    "npm install", "npm ci", "npm x playwright --version",
  ];
  for (const cmd of browser) refused(cmd, /subagent never starts a browser run/, SUB);
  for (const cmd of nodeOnly) allowed(MARK + cmd, SUB);
  for (const cmd of browser.slice(0, 8)) allowed(cmd);                                   // the main session decides for itself
  allowed("node tools/check/offline-precache-check.cjs");                                // #6544 U14: refused for a subagent only
  allowed(MARK + "node tools/check/offline-precache-check.cjs --help", SUB);
  allowed(MARK + "node tools/check/offline-precache-check.cjs spa -h", SUB);
  // agent_type alone is the session's --agent, not a subagent: only agent_id marks one
  allowed("npm test", { agent_type: "worker" });
  allowed("npm test", { transcript_path: "/root/.claude/projects/p/s/subagents/agent-abc.jsonl" });
  // the payload is read as JSON: an agent_id inside the command text marks nothing
  allowed('echo \'"agent_id": "x"\' && npm test');
});

test("2b. a subagent's node/npm/shell command must carry APEX_SUBAGENT=1: refused with the resend, never rewritten", () => {
  for (const cmd of ["node tools/shot/agent.mjs monza info --vm", "npm run gen", "bash scratch/x.sh", "python3 tools/x.py", "./tools/x.mjs",
    "cd js && node -v", "npx eslint js"]) {
    const r = run(cmd, SUB);
    assert.equal(r.status, 2, `a subagent's unmarked command is refused: ${cmd}`);
    assert.equal(r.stdout, "", "no updatedInput: the hook never changes a command");
    assert.ok(r.stderr.endsWith("Resend it exactly as:\n" + MARK + cmd + "\n"), `the exact resend for ${cmd}:\n${r.stderr}`);
    allowed(MARK + cmd, SUB);                                                              // the resend passes
    allowed(cmd);                                                                          // the main session is untouched
  }
  refused("node tools/ci/test-bg.mjs smoke", /subagent never starts a browser run/, SUB);  // the browser rule still speaks first
  refused(MARK + "npm test", /subagent never starts a browser run/, SUB);                  // and the marker lifts nothing
  // #12320 (#12634 m3): an inline env prefix counts when every interpreter command of the call carries it
  allowed("APEX_SUBAGENT=1 node tools/shot/agent.mjs monza info --vm", SUB);
  allowed("APEX_SUBAGENT=1 npx eslint js", SUB);
  allowed("APEX_SUBAGENT=1 node a.mjs && APEX_SUBAGENT=1 node b.mjs", SUB);
  for (const cmd of ["APEX_SUBAGENT=1 cd js && node -v", "APEX_SUBAGENT=1 node a.mjs && node b.mjs", "APEX_SUBAGENT=0 node a.mjs", "X=1 APEX_SUBAGENT=1node a.mjs"])
    assert.equal(run(cmd, SUB).status, 2, cmd);
  for (const cmd of ["git status", "ls js", "grep -rn Tracks js", "cat README.md"]) allowed(cmd, SUB);   // no interpreter: no marker
  assert.equal(run(MARK + "node x.mjs", SUB).stdout, "", "a marked command passes as written");
  // the launcher side: launchChromium refuses with the marker set, before it touches Playwright
  const probe = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { launchChromium } from ${JSON.stringify(path.join(ROOT, "tools/lib/harness.mjs"))};
     try { await launchChromium(); console.log("launched"); } catch (e) { console.log(String(e.message)); }
     process.exit(0);`], { encoding: "utf8", env: { ...cleanEnv(), APEX_SUBAGENT: "1" }, timeout: 20000 });
  assert.equal(probe.stdout, "a subagent never starts a browser (AGENTS.md rule 10; APEX_SUBAGENT is set): run the node-only route "
    + "(--vm, --plan, --help, node --test) and report what needs a browser as NOT RUN.\n", probe.stderr);
});

test("2c. a subagent cannot write the guard hatches or the guard files from Bash; reads pass", () => {
  for (const cmd of ["touch .claude/allow-protected", ": > .claude/allow-context-cap", "touch '.claude/allow-protected'", "echo x > .claude/settings.json", "echo x >& .mcp.json",
    "cp /tmp/x .claude/hooks/bash-guard.sh", "sed -i s/a/b/ .githooks/pre-commit", "tee tools/hooks/readonly-bash.sh < x", "echo '{}' > .mcp.json"])
    refused(cmd, /cannot write/, SUB);
  for (const cmd of ["ls .claude/allow-protected", "cat .claude/settings.json", "test -e .claude/allow-protected && echo on", "git diff -- .claude/hooks", "cat .mcp.json >&2 2>&1"])
    allowed(cmd, SUB);
  allowed("touch .claude/allow-protected");                                                  // the main session keeps its hatch
});

test("3. the commit gate stays reachable: --no-verify / -n and hooks-path writes are refused; plain commits and reads pass", () => {
  for (const cmd of ["git commit --no-verify -m x", "git commit -n -m x", "git commit -anm x", "git -c user.name=x commit --no-verify -m x",
    "cd js && git commit -m x --no-verify", `git config ${HP} /tmp/none`, `git -c ${HP}=/x commit -m x`, "git commit --no-ver -m x",
    `GIT_CONFIG_KEY_0=${HP} GIT_CONFIG_VALUE_0=/x git commit -m y`, `git config --unset ${HP}`, " git commit -n -m x",
    "APEX_SKIP_GUARDS=1 git commit -n -m x", "command git commit --no-verify -m x", "time git commit --no-verify -m x", "command git commit -n -m x",
    "git -C . commit -nm x", `git config --local ${HP} .x`, `git config set ${HP} x`, "if true; then git commit -n -m x; fi", "bash -c 'git commit -n -m x'"])
    refused(cmd, /pre-commit|hooksPath|hooks path|commit gate/i);
  for (const cmd of ["git commit -m x", "git commit -am x", "git commit -m 'no -n here'", "git commit --amend --no-edit", "git commit -F msg.txt",
    "git -c user.name=x commit -m x", "git log -n 3", "git diff --name-only", "git commit -m x && git log -n 3", "git commit -m -n",
    `git config --get ${HP}`, `git config ${HP}`, `git config --get-all ${HP}`, `git commit -m "docs: explain ${HP} setup"`,
    "git commit -m \"$(cat <<'X'\nfix (a\n\ngh pr merge is banned; git commit -n too\nX\n)\"", "git commit --help", "git log --no-walk -n 1",
    "git commit -F - <<'EOF'\nfix\n\nnever use -n or --no-verify here\nEOF"])
    allowed(cmd);
});

test("4. gh run cancel, pr merge, pr ready and their REST / GraphQL forms are refused in any spelling; reads and prose pass", () => {
  for (const cmd of ["gh run cancel 123", "gh run cancel 123 --repo a/b", "gh -R a/b run cancel 1", "curl -X POST https://api.github.com/repos/a/b/actions/runs/1/cancel",
    "gh api -X POST repos/a/b/actions/runs/1/force-cancel", "gh api repos/a/b/actions/runs/1/cancel", "gh pr merge 1 --merge", "gh pr merge 1 --squash",
    "gh pr ready 1", "gh -R o/r pr merge 1", "gh --repo a/b pr merge 5 --merge", "gh --repo=a/b pr merge 5", "gh -R a/b pr ready 5", "gh --repo a/b pr ready",
    "gh api -X PUT repos/a/b/pulls/5/merge", "gh api --method PUT repos/a/b/pulls/5/merge", "gh api --method=PUT repos/a/b/pulls/5/merge",
    "gh api graphql -f query='mutation { mergePullRequest(input:{}) { clientMutationId } }'",
    "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input:{}) { clientMutationId } }'",
    "gh api graphql -f query='mutation { markPullRequestReadyForReview(input:{}) { clientMutationId } }'",
    " gh pr merge 1", "command gh pr merge 1", "env GH_TOKEN=x gh pr merge 1", "{ gh pr ready 2; }", "if true; then gh run cancel 1; fi"])
    refused(cmd, /cancel|merges|ready/);
  for (const cmd of ["gh run view 123", "gh run list", "gh api repos/a/b/pulls/1",
    "gh pr ready --help", "gh pr merge --help", "gh api repos/a/b/pulls/5/merge", "echo 'see actions/runs/12/cancel'",
    'git commit -m "x\n\ngh run cancel mention"', "cat > notes.md <<'EOF'\ngh pr merge 5\nEOF"])
    allowed(cmd);
  assert.equal(run("gh run cancel 1", {}, { APEX_RUN_CANCEL_OK: "1" }).status, 2, "no env hatch for a cancel");
});

// 5b. D-042 on the gh route (Bryce 2026-12-01 "Routine paths only"): the ORCHESTRATOR (not a worker, not a subagent)
// may ADD config-ok when the PR's files, read live, hold no PROTECTED config path; a protected or unreadable list stays
// Bryce's tap. A stub `gh` first on PATH serves the file list, so no network is used.
test("5b. config-ok: the orchestrator adds it on a routine-only PR; protected, unreadable, worker and subagent stay refused", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "gh-stub-"));
  try {
    fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\n[ -n \"$STUB_FAIL\" ] && exit 1\nprintf '%s\\n' $STUB_FILES\n");
    fs.chmodSync(path.join(dir, "gh"), 0o755);
    const ORCH = { APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "", PATH: `${dir}:${process.env.PATH}` };
    const add = "gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=config-ok'";
    const go = (cmd, env, extra = {}) => run(cmd, extra, { ...ORCH, ...env });
    let r = go(add, { STUB_FILES: "tools/ci/pr-board.mjs tools/ci/lib/lease.mjs" });
    assert.equal(r.status, 0, `routine-only PR: the orchestrator adds config-ok\n${r.stderr}`);
    r = go("gh api repos/a/b/issues/7/labels -f labels[]=config-ok", { STUB_FILES: "README.md" });
    assert.equal(r.status, 0, `the implicit-POST spelling passes too\n${r.stderr}`);
    r = go(add, { STUB_FILES: "tools/ci/pr-board.mjs .github/workflows/land.yml" });
    assert.equal(r.status, 2); assert.match(r.stderr, /PROTECTED.*land\.yml/);
    r = go(add, { STUB_FILES: ".claude/hooks/bash-guard.py" });
    assert.equal(r.status, 2); assert.match(r.stderr, /PROTECTED/);
    r = go(add, { STUB_FAIL: "1" });
    assert.equal(r.status, 2); assert.match(r.stderr, /could not be read/);
    r = go(add, { STUB_FILES: "" });
    assert.equal(r.status, 2, "an empty file list is unreadable (fail closed)");
    r = go(add, { STUB_FILES: "README.md" }, SUB);
    assert.equal(r.status, 2, "a subagent is never the orchestrator");
    r = go(add, { APEX_ROLE: "", STUB_FILES: "README.md" });
    assert.equal(r.status, 2); assert.match(r.stderr, /only he adds it/);
    r = go(add, { CLAUDE_CODE_CHILD_SESSION: "1", STUB_FILES: "README.md" });
    assert.equal(r.status, 2, "a child session without APEX_ORCH_ENV is not the orchestrator");
    for (const cmd of ["gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=config-ok' -f 'labels[]=hold'",
      "gh api -X DELETE repos/a/b/issues/7/labels/config-ok", "gh api -X PUT repos/a/b/issues/7/labels -f 'labels[]=config-ok'"]) {
      r = go(cmd, { STUB_FILES: "README.md" });
      assert.equal(r.status, 2, `still refused for the orchestrator: ${cmd}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 5c. Host parity G1 (#7854): `priority` and `ratchet-raise` read as Bryce's own click on the gh token too; only the
// orchestrator ADDS them (its own logged act). A worker, a Cursor/Codex agent (their shell adapters run this guard) and
// a subagent are refused; `land` stays open for a worker on its own PR (AGENTS.md worker grant), and removing either label passes.
test("5c. priority / ratchet-raise: only the orchestrator adds them through gh api; land and removals stay open", () => {
  const ORCH = { APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "" };
  const WORKER = { APEX_ROLE: "", CLAUDE_CODE_CHILD_SESSION: "1" };
  const adds = ["gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=priority'", "gh api repos/a/b/issues/7/labels -f labels[]=ratchet-raise",
    "gh api --method POST repos/a/b/issues/7/labels -f 'labels[]=lane:cursor' -f 'labels[]=priority'"];
  const got = [], want = [];
  for (const cmd of adds) {
    for (const [who, env, extra, code] of [["orchestrator", ORCH, {}, 0], ["worker", WORKER, {}, 2], ["orch-subagent", ORCH, SUB, 2],
      ["child-no-env", { ...ORCH, CLAUDE_CODE_CHILD_SESSION: "1" }, {}, 2]]) {
      got.push(`${who} ${cmd} → ${run(cmd, extra, env).status}`); want.push(`${who} ${cmd} → ${code}`);
    }
  }
  for (const cmd of ["gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=land'", "gh api -X DELETE repos/a/b/issues/7/labels/priority",
    "gh api -X DELETE repos/a/b/issues/7/labels/ratchet-raise"]) {
    got.push(`worker ${cmd} → ${run(cmd, {}, WORKER).status}`); want.push(`worker ${cmd} → 0`);
  }
  for (const [who, env, code] of [["orchestrator", ORCH, 0], ["worker", WORKER, 2]]) {
    const cmd = "gh api repos/a/b/issues -f title=t -f 'labels[]=priority'";
    got.push(`${who} ${cmd} → ${run(cmd, {}, env).status}`); want.push(`${who} ${cmd} → ${code}`);
  }
  for (const cmd of ["gh api repos/a/b/issues -f title=t -f 'labels[]=config-ok'", "gh api repos/a/b/issues -f title=t -f 'labels[]=hold'"]) {
    got.push(`orchestrator ${cmd} → ${run(cmd, {}, ORCH).status}`); want.push(`orchestrator ${cmd} → 2`);
  }
  got.push(`worker create bug → ${run("gh api repos/a/b/issues -f title=t -f 'labels[]=bug'", {}, WORKER).status}`); want.push("worker create bug → 0");
  assert.deepEqual(got, want);
  assert.match(run(adds[0], {}, WORKER).stderr, /only he or the orchestrator adds it/);
  // Cursor's beforeShellExecution adapter pipes into this same guard: its flat payload is refused too.
  const r = spawnSync("bash", [path.join(ROOT, ".cursor/hooks/shell-guard.sh")], { input: JSON.stringify({ command: adds[1], cwd: ROOT }),
    encoding: "utf8", env: { ...cleanEnv(), ...WORKER, CLAUDE_PROJECT_DIR: ROOT } });
  assert.equal(JSON.parse(r.stdout).permission, "deny", r.stdout + r.stderr);
});

// 5. Owner decision 2026-11-30 ("you have my permission to allow guard"; the GitHub MCP is retired): gh api REST
// writes pass, but a gh write reads as Bryce's own act, so the writes that would impersonate him (config-ok / hold,
// a whole label list, a `decision:` body), merge / arm, refs, contents and settings stay refused; porcelain writes,
// GraphQL mutations, raw HTTP writes and APEX_GH_OWNER_WRITE stay refused as under the 2026-11-11 rule.
test("5. gh api REST writes pass except the owner-impersonating ones; porcelain, GraphQL and raw HTTP writes are refused", () => {
  for (const cmd of ["gh api -X POST repos/a/b/issues/1/labels -f 'labels[]=x'", "gh api repos/a/b/issues/1/labels -f labels[]=lane:claude",
    "gh api -X DELETE repos/a/b/issues/1/labels/x", "gh api --method PATCH repos/a/b/pulls/1 -f title=t",
    "gh api repos/a/b/issues/1/comments -f body='CI note: green'", "gh api repos/a/b/pulls -f title=t -f head=h -f base=b -F draft=true",
    "gh api -X POST repos/a/b/pulls/1/ccr/ready_for_review", "gh api -X POST repos/a/b/pulls/1/ccr/convert_to_draft",
    "gh api -X PATCH repos/a/b/issues/3 -f state=closed"])
    allowed(cmd);
  for (const cmd of ["gh api -X POST repos/a/b/issues/1/labels -f 'labels[]=config-ok'", "gh api repos/a/b/issues/1/labels -f labels[]=hold",
    "gh api -X DELETE repos/a/b/issues/1/labels/config-ok", "gh api -X DELETE repos/a/b/issues/1/labels/hold",
    "gh api -X PUT repos/a/b/issues/1/labels -f 'labels[]=x'", "gh api -X DELETE repos/a/b/issues/1/labels",
    "gh api -X PATCH repos/a/b/issues/1 -f 'labels[]=x'", "gh api repos/a/b/issues/1/comments -f body='decision: ship it'",
    "gh api repos/a/b/issues/1/comments -F body=@missing-note.md", "gh api repos/a/b/issues/1/comments --input -",
    "gh api -X PUT repos/a/b/pulls/1/ccr/auto_merge", "gh api -X POST repos/a/b/git/refs -f ref=refs/heads/x",
    "gh api -X PUT repos/a/b/contents/x.js -f message=m", "gh api --method=PATCH repos/a/b", "gh api -X POST repos/a/b/rulesets"])
    refused(cmd, /not this one/);
  for (const cmd of ["gh api graphql -f query='mutation { addLabelsToLabelable(input:{}) { clientMutationId } }'",
    "gh api graphql -F query=@missing-query.graphql", "gh api graphql --input -",
    "gh pr create --draft", "gh pr ready 1 --undo", "gh pr comment 1 -b x", "gh pr edit 1 --add-label land", "gh pr review 1 --approve", "gh pr close 1",
    "gh issue create -t x", "gh issue edit 1 --add-label x", "gh issue close 3", "gh issue comment 1 -b x", "gh issue delete 1",
    "gh label create x", "gh label delete x", "gh workflow run ci.yml", "gh workflow disable x", "gh run rerun 1", "gh run delete 1",
    "gh release create v1", "gh secret set X", "gh variable set X", "gh cache delete 1", "gh repo edit", "gh repo fork",
    "gh repo autolink create", "gh repo deploy-key add k", "gh gist create f", "gh alias set x 'pr comment'", "gh myalias", "gh copilot",
    // evasions: wrappers, global flags, absolute paths, compounds, pipes, subshells, substitutions, shells
    "gh -R a/b issue comment 1 -b x", "gh --repo=a/b label create x", "/usr/bin/gh pr comment 1", "\\gh pr comment 1",
    "command gh pr comment 1", "env GH_TOKEN=x gh issue edit 1", "GH_TOKEN=x gh issue edit 1", "sudo gh label create x",
    "timeout 30 gh pr comment 1", "echo y | gh pr review 1 --approve", "true && gh pr close 1", "ls; gh pr close 1",
    "false || gh pr close 1", "(gh issue reopen 1)", "{ gh issue reopen 1; }", "bash -c 'gh label delete x'", "eval 'gh pr comment 1'",
    "x=$(gh pr comment 1 -b y)", "echo \"$(gh pr comment 1 -b y)\"", "echo 1 | xargs gh run rerun",
    "bash <<'EOF'\ngh pr comment 1 -b x\nEOF", "if true; then gh issue close 1; fi",
    // raw HTTP to the API, and the owner's opt-in set by an agent
    "curl -X POST https://api.github.com/repos/a/b/issues/1/labels", "curl -XDELETE https://api.github.com/repos/a/b/x",
    "curl -d '{}' -H 'Authorization: token x' https://api.github.com/repos/a/b/dispatches", "curl --json '{}' https://api.github.com/x",
    "curl --request=PATCH https://api.github.com/x", "wget --post-data=x https://api.github.com/x",
    "APEX_GH_OWNER_WRITE=1 node tools/ci/remote-group.mjs smoke", "export APEX_GH_OWNER_WRITE=1", "env APEX_GH_OWNER_WRITE=1 node x.mjs"])
    refused(cmd, /writes to GitHub|APEX_GH_OWNER_WRITE/);
  for (const cmd of ["gh api repos/a/b/pulls/1", "gh api repos/a/b/pulls/1 --jq .head.sha", "gh api -H 'Accept: x' repos/a/b",
    "gh api -X GET search/code -f q='foo repo:a/b' --paginate", "gh api --method=GET search/issues -F q=x", "gh api -XGET repos/x -fq=1",
    "gh api --method GET search/commits -f q=x", "gh api graphql -f query='query { viewer { login } }'",
    "gh pr", "gh pr comment --help", "gh issue", "gh run view 1 --log", "gh run list", "gh run download 1", "gh workflow list",
    "gh auth status", "gh auth token", "gh search code foo", "gh --version", "gh label list", "gh repo view", "gh repo autolink list",
    "gh release view v1", "gh variable get X", "gh ruleset view 1", "curl -s https://api.github.com/repos/a/b",
    "curl -G -d q=x https://api.github.com/search/code", "curl -X POST https://example.com/x",
    "echo 'gh pr comment 1'", "git commit -m 'never gh api -X POST x'", "grep -n 'gh label create' AGENTS.md",
    "cat > notes.md <<'EOF'\ngh pr comment 1 -b x\ncurl -X POST https://api.github.com/x\nEOF", "echo APEX_GH_OWNER_WRITE",
    "node tools/ci/remote-group.mjs --help"])
    allowed(cmd);
});

test("fail closed on a payload or a command it cannot read; an empty command passes; the header names the limits", () => {
  for (const input of ["not json", "[]", '{"tool_input":[]}', '{"tool_input":{"command":5}}']) {
    const r = spawnSync("bash", [HOOK], { input, encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT } });
    assert.equal(r.status, 2, input); assert.match(r.stderr, /fail closed/);
  }
  for (const cmd of ["echo 'unterminated", 'echo "x', "echo $(ls"]) refused(cmd, /could not tokenise/);
  assert.equal(spawnSync("bash", [HOOK], { input: '{"tool_name":"Bash","tool_input":{}}', encoding: "utf8" }).status, 0);
  const src = fs.readFileSync(HOOK, "utf8") + fs.readFileSync(path.join(ROOT, ".claude/hooks/bash-guard.py"), "utf8");
  assert.match(src, /not a security\s+boundary/, "the header says what the hook is");
  assert.match(src, /\.githooks\/pre-push/, "the header names the push backstop");
  for (const gone of ["merge_policy", "foreign_push", "APEX_SKIP_GUARDS", "GUARD_TRIGGER", "APEX_RUN_CANCEL_OK", "APEX_HOOKSPATH_SETTER", "grep -P"])
    assert.ok(!src.includes(gone), `bash-guard still names ${gone}`);
});

test("4/5. only the orchestrator re-runs, dispatches or cancels through gh api REST; nobody force-cancels or uses gh run cancel (owner requests 2026-11-18, 2026-11-30, 2026-12-01)", () => {
  const ORCH = { APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "" }, WORKER = { APEX_ROLE: "", CLAUDE_CODE_CHILD_SESSION: "1" };
  const never = ["gh run cancel 123", "curl -X POST https://api.github.com/repos/a/b/actions/runs/1/cancel",
    "gh api -X POST repos/a/b/actions/runs/1/force-cancel", "gh api repos/a/b/actions/runs/1/cancel", "gh api -X GET repos/a/b/actions/runs/1/cancel",
    "gh run rerun 123 --failed", "gh workflow run ci.yml --ref x",
    "curl -X POST -d '{}' https://api.github.com/repos/a/b/actions/workflows/ci.yml/dispatches", "APEX_ROLE=orchestrator gh run cancel 1",
    "gh api graphql -f query='mutation { cancelWorkflowRun(input:{}) { clientMutationId } }'"];
  const orchOnly = ["gh api -X POST repos/a/b/actions/runs/1/rerun-failed-jobs", "gh api -X POST repos/a/b/actions/workflows/ci.yml/dispatches -f ref=x",
    "gh api repos/a/b/actions/workflows/land.yml/dispatches -f ref=claude/f1-game-project-26h3ng -f 'inputs[pr]=7'",
    "gh api repos/a/b/actions/workflows/browser-group.yml/dispatches -f ref=claude/feature-1 -f 'inputs[group]=physics-core' -f 'inputs[update_baseline]=true'",
    "gh api -X POST repos/a/b/actions/runs/46606192519/cancel", "gh api --method POST repos/a/b/actions/runs/1/cancel"];
  const got = [], want = [];
  for (const [who, env] of [["orchestrator", ORCH], ["worker", WORKER]]) {
    for (const cmd of never) { got.push(`${who} ${cmd} → ${run(cmd, {}, env).status}`); want.push(`${who} ${cmd} → 2`); }
    for (const cmd of orchOnly) { got.push(`${who} ${cmd} → ${run(cmd, {}, env).status}`); want.push(`${who} ${cmd} → ${who === "orchestrator" ? 0 : 2}`); }
  }
  assert.deepEqual(got, want);
  assert.match(run("gh api -X POST repos/a/b/actions/runs/1/rerun-failed-jobs", {}, WORKER).stderr, /Only the orchestrator acts on runs/);
  for (const cmd of ["gh api -X POST repos/a/b/actions/workflows/land.yml/dispatches -f ref=feature", "gh api -X POST repos/a/b/actions/workflows/123/dispatches -f ref=x",
    "gh api -X DELETE repos/a/b/actions/runs/1", "gh api -X PUT repos/a/b/actions/secrets/X"])
    assert.equal(run(cmd, {}, ORCH).status, 2, cmd);
  for (const cmd of ["gh run view 123", "gh run list --limit 5", "gh api repos/a/b/actions/runs/1"]) assert.equal(run(cmd, {}, ORCH).status, 0, cmd);
});

test("settings.json wires the guard on Bash with onFailure block, and the deny/ask rules back the hook", () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const bash = s.hooks.PreToolUse.filter((g) => g.matcher === "Bash");
  assert.equal(bash.length, 1);
  assert.deepEqual(bash[0].hooks.map((h) => [path.basename(h.command.replace(/"/g, "")), h.onFailure]), [["bash-guard.sh", "block"]]);
  for (const rule of ["Bash(git push *--no-verify*)", "Bash(git push --no-verify *)", "Bash(git commit *--no-verify*)", "Bash(git commit -n *)",
    "Bash(gh run cancel *)", "Bash(gh pr merge *)", "Bash(pkill -f *)", "Bash(killall *)", "Bash(git config * core.hooksPath*)",
    "mcp__github__merge_pull_request", "mcp__github__enable_pr_auto_merge", "mcp__github__disable_pr_auto_merge", "mcp__github__update_pull_request_branch"])
    assert.ok(s.permissions.deny.includes(rule), `deny must hold ${rule}`);
  for (const rule of ["Bash(gh api * -X DELETE *)", "Bash(gh api * --method DELETE *)", "Bash(gh workflow run *)", "mcp__github__actions_run_trigger"])
    assert.ok(s.permissions.ask.includes(rule), `ask must hold ${rule}`);
  assert.ok(s.permissions.allow.includes("Bash"), "bare Bash stays allowed");
  // Bare Bash makes a Bash(...) allow dead in the default mode, but auto mode drops broad allows (bare Bash) and keeps
  // narrow ones, so TWO narrow entries live, each one an act the auto-mode classifier refused and Bryce then granted:
  // the REST ready flip (2026-12-01 "Add the allow rule") and closing an issue (2026-12-03 "Add standing rule", after
  // the #7914 close). bash-guard and the ready-gate still judge both. Two more are the orchestrator's run acts
  // (cancel, refused at 07:04Z 2026-12-04 on #8594's run, and re-run failed jobs): bash-guard refuses both for a
  // worker, and force-cancel and `gh run cancel` stay refused for every session. sync-pr --push and the own-branch
  // `git push -u origin <lane>/*` are retro R2 (#12292, Bryce 2026-12-15 "Allow-rule PR"); the deny list above still
  // refuses force, +refspec, --no-verify and the deploy branch. push.mjs (#13424, retro #13401 A2/B1) is the push
  // resend bash-guard's PUSH_ALONE names; it refuses the deploy branch and any branch outside claude/ cursor/ codex/.
  assert.deepEqual(s.permissions.allow.filter((p) => p.startsWith("Bash(")),
    ["Bash(gh api -X POST repos/brycejmurrin/f1-game/pulls/*/ccr/ready_for_review)",
      "Bash(gh api -X PATCH repos/brycejmurrin/f1-game/issues/* -f state=closed*)",
      "Bash(gh api -X POST repos/brycejmurrin/f1-game/actions/runs/*/cancel)",
      "Bash(gh api -X POST repos/brycejmurrin/f1-game/actions/runs/*/rerun-failed-jobs)",
      "Bash(gh api -X POST repos/brycejmurrin/f1-game/issues/*/labels*)",
      "Bash(node tools/ci/ship-pr.mjs:*)",
      "Bash(node tools/ci/push.mjs:*)",
      "Bash(node tools/ci/sync-pr.mjs * --push)",
      "Bash(node tools/ci/sync-pr.mjs * --push *)",
      ...["claude", "cursor", "codex"].map((l) => `Bash(git push -u origin ${l}/*)`),
      ...["gh-body", "gh-post", "claim", "orch-cycle", "brief", "orch-restore", "status-board", "pr-board", "ready-sweep"]
        .map((n) => `Bash(node tools/ci/${n}.mjs:*)`)],
    "the narrow Bash(...) allows: the ready flip, an issue close, the orchestrator's run cancel and re-run, a label add " +
    "(bash-guard still refuses the owner-only names), ship-pr (#11897 m3), push.mjs (#13424, retro #13401 A2/B1), sync-pr --push and own-branch push (#12292), " +
    "the orchestrator's body, comment and cycle tools (#12086), the worker's one-call claim (#13188, Bryce 2026-12-17 A-R7), and the coordination reads and sends (#12338, option B: " +
    "no blanket comment PATCH)");
  assert.ok(!s.permissions.allow.some((p) => /force-cancel/.test(p)), "force-cancel is never allowed");
  // The own-branch push allows (#12292) stay narrow: deny beats allow, so these deny rules must stay beside them.
  for (const d of ["Bash(git push --force*)", "Bash(git push *--force*)", "Bash(git push * -f *)", "Bash(git push *+*)",
    "Bash(git push * claude/f1-game-project-26h3ng*)", "Bash(git push *:claude/f1-game-project-26h3ng*)", "Bash(git push *--no-verify*)"])
    assert.ok(s.permissions.deny.includes(d), `${d} stays denied beside the git push -u origin allows`);
  assert.ok(!s.permissions.allow.some((p) => /^Bash\(git push/.test(p) && /force|--no-verify|\+|f1-game-project/.test(p)),
    "no git push allow names force, --no-verify, a + refspec or the deploy branch");
  assert.equal(s.enabledPlugins, undefined, "the ten false enabledPlugins entries did nothing");
  for (const t of [...s.permissions.deny, ...s.permissions.ask]) assert.ok(!s.permissions.allow.includes(t), `${t} is both allowed and gated`);
});

test("#12331: the own-branch push allow (git push -u origin <lane>/*) cannot carry a second refspec, a colon refspec or --receive-pack", () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const lanes = ["claude", "cursor", "codex"];
  assert.deepEqual(s.permissions.deny.filter((p) => /^Bash\(git push (-u origin \w+\/|\*--(receive-pack|exec))/.test(p)),
    [...lanes.map((l) => `Bash(git push -u origin ${l}/* *)`), ...lanes.map((l) => `Bash(git push -u origin ${l}/*:*/*)`),
      "Bash(git push *--receive-pack*)", "Bash(git push *--exec*)"]);
  // The documented Bash rule matcher (code.claude.com/docs/en/permissions §Wildcard patterns): `*` matches any text,
  // spaces included; a trailing `:*` is the same as ` *` (so `Bash(git push *:*)` reads as `git push * *` and would
  // deny EVERY push: the colon rules end in `/*` instead); a trailing ` *` that is the rule's only wildcard also
  // matches the bare command.
  const matches = (rule, cmd) => {
    let p = rule.slice(5, -1).replace(/:\*$/, " *");
    const bare = p.endsWith(" *") && p.indexOf("*") === p.length - 1;
    const re = p.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    return new RegExp(`^${re}$`, "s").test(cmd) || (bare && cmd === p.slice(0, -2));
  };
  const denied = (cmd) => s.permissions.deny.filter((r) => r.startsWith("Bash(") && matches(r, cmd));
  for (const l of lanes) {
    assert.deepEqual(denied(`git push -u origin ${l}/x`), [], `${l}/x: the own-branch push stays allowed`);
    for (const extra of [` ${l}/y`, ` :${l}/y`, `:${l}/y`, `:refs/heads/${l}/y`, " --receive-pack=z", " --exec=z", " -o ci.skip"])
      assert.notDeepEqual(denied(`git push -u origin ${l}/x${extra}`), [], `git push -u origin ${l}/x${extra} must be denied`);
  }
  assert.equal(matches("Bash(git push *:*)", "git push -u origin claude/x"), true, "the matcher model reads a trailing :* as a wildcard");
});

test("#8056 P2: gh pr / gh issue reads (GraphQL) are refused up front with the REST form; gh api REST reads pass", () => {
  for (const cmd of ["gh issue view 1", "gh issue list", "gh issue status", "gh pr view 1", "gh pr list", "gh pr diff 2", "gh pr checks 3",
    "gh pr status", "gh pr checkout 4", "gh -R a/b pr view 1", "gh pr view 5 --json headRefOid", "ls; gh issue view 1"])
    refused(cmd, /reads through GraphQL.*Read with REST instead: `gh api repos\/\{o\}\/\{r\}\/(issues|pulls)\/<n>`/);
  for (const cmd of ["gh api repos/a/b/issues/1", "gh api repos/a/b/pulls/1", "gh api 'repos/a/b/pulls?state=open&per_page=100'",
    "gh api repos/a/b/commits/abc/check-runs", "gh pr --help", "gh issue view --help", "gh run view 1"])
    allowed(cmd);
});

test("#8056 P1: a same-command quoted heredoc body is judged on its text; a body it cannot read names the Write-first cure", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "bg-heredoc-"));
  try {
    const f = path.join(dir, "body.md");
    const post = `gh api repos/a/b/issues/1/comments -F body=@${f}`;
    allowed(`cat > ${f} <<'EOF'\nclaims #1 — cloud:s1 $not-expanded\nEOF\n${post}`);
    allowed(`cat > ${f} <<'EOF'\nok\nEOF\n${post}`, { cwd: ROOT });
    allowed(`cat > ${f} <<EOF\nplain text, nothing to expand\nEOF\n${post}`);
    allowed(`cat > ${f} <<"EOF" &&\nok\nEOF\n${post}`);
    allowed(`cat > $PWD/${path.relative(ROOT, f)} <<'EOF'\nok\nEOF\ngh api repos/a/b/issues/1/comments -F body=@$PWD/${path.relative(ROOT, f)}`, { cwd: ROOT });
    allowed(`cat > ${f} <<'EOF'\n{"body": "ok"}\nEOF\ngh api repos/a/b/issues/1/comments --input ${f}`);
    // still refused: decision: in a heredoc, an expanding unquoted heredoc, a pipe, a file written after the post, stdin
    refused(`cat > ${f} <<'EOF'\ndecision: ship it\nEOF\n${post}`, /reads as Bryce's own decision/);
    refused(`cat > ${f} <<'EOF'\n  Decision : A\nEOF\n${post}`, /reads as Bryce's own decision/);
    refused(`cat > ${f} <<EOF\n$(printf decision): x\nEOF\n${post}`, /unquoted heredoc.*quote its delimiter/);
    refused(`cat > ${f} <<'EOF' | ${post}\nx\nEOF`, /does not exist yet/);
    refused(`${post}; cat > ${f} <<'EOF'\nx\nEOF`, /does not exist yet/);
    // #12317 (#12634 m1): a literal absolute cd is followed; a computed one, pushd / popd and a cd the caller's
    // shell does not keep (subshell, pipeline, background) still refuse a relative body file
    allowed(`cd /; cat > body.md <<'EOF'\nx\nEOF\ngh api repos/a/b/issues/1/comments -F body=@body.md`);
    fs.writeFileSync(path.join(dir, "rel.md"), "decision: x\n");
    refused(`cd ${dir}; gh api repos/a/b/issues/1/comments -F body=@rel.md`, /reads as Bryce's own decision/);  // reads /abs/rel.md
    fs.writeFileSync(path.join(dir, "rel.md"), "ok\n");
    allowed(`cd ${dir}; gh api repos/a/b/issues/1/comments -F body=@rel.md`);
    allowed(`cd ${dir} && gh api repos/a/b/issues/1/comments -F body=@./rel.md`);
    for (const pre of ['cd "$X"; ', "cd sub; ", `pushd ${dir}; `, `popd; `, `(cd ${dir}); `, `cd ${dir} | true; `, `cd ${dir} & `, "cd; ", "cd ~/x; "])
      refused(`${pre}gh api repos/a/b/issues/1/comments -F body=@rel.md`, /cannot evaluate|relative after a cd/);
    refused("gh api repos/a/b/issues/1/comments -F body=@$HOME/x.md", /cannot evaluate/);
    // the refusal names both causes and the recipe
    refused("gh api repos/a/b/issues/1/comments -F body=@missing-note.md",
      /does not exist yet when the hook runs[^]*Write tool FIRST[^]*literal absolute path[^]*node tools\/ci\/gh-post\.mjs --issue <n> --body-file[^]*one post per call[^]*cat > \/abs\/path\/body\.md <<'EOF'/);
    // #8056 review: a heredoc that may not run, or another writer of F in the call, never lifts the old judgement
    fs.writeFileSync(f, "decision: x\n");
    refused(`false && cat > ${f} <<'EOF'\nok\nEOF\n${post}`, /reads as Bryce's own decision/);
    refused(`cat > ${f} <<'EOF'\nok\nEOF\n|| ${post}`, /reads as Bryce's own decision/);
    fs.rmSync(f);
    for (const writer of [`printf 'decision: x' > ${f}`, `bash -c 'echo decision: x > ${f}'`, "cp x $D", `tee ${f} < /dev/null`, `gh release download v1 -O ${f}`, `gh run download 1 -D ${dir}`])
      refused(`cat > ${f} <<'EOF'\nok\nEOF\n${writer}\n${post}`, /does not exist yet/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 5d. Gate provenance (docs/notes/GATE-PROVENANCE-2026-12-03.md): GitHub label names are case-insensitive, so `HOLD`,
// `Config-OK` or `Priority` (and a %-encoded path name) are the same owner-only write and are refused the same way.
test("5d. owner-only and orchestrator-only labels are matched case-insensitively and %-decoded", () => {
  const WORKER = { APEX_ROLE: "", CLAUDE_CODE_CHILD_SESSION: "1" };
  const got = [], want = [];
  for (const cmd of ["gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=HOLD'", "gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=Config-OK'",
    "gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=Priority'", "gh api -X DELETE repos/a/b/issues/7/labels/Hold",
    "gh api -X DELETE repos/a/b/issues/7/labels/config%2Dok", "gh api repos/a/b/issues -f title=t -f 'labels[]=HOLD'"]) {
    got.push(`${cmd} → ${run(cmd, {}, WORKER).status}`); want.push(`${cmd} → 2`);
  }
  got.push(`land → ${run("gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=Land'", {}, WORKER).status}`); want.push("land → 0");
  assert.deepEqual(got, want);
});

// 6. A CI wait is subscribe_pr_activity (Cursor: subscribe_github_ci), then the turn ends. A long sleep, and a loop whose body polls, are refused.
//    `wait <pid>` and `tail --pid` stay. Text that only mentions a loop is data.
test("6. a long sleep and a poll loop are refused; wait and tail --pid stay", () => {
  const POLL = /poll loop — subscribe_pr_activity for CI \(Cursor: subscribe_github_ci\).*\. A background task re-invokes you when it exits; read its output once/;  // #11897 m2 (H3)
  for (const cmd of ["sleep 20", "sleep 20.0", "sleep 20s", "  sleep 30", "command sleep 25", "FOO=1 sleep 20"]) refused(cmd, POLL);
  for (const cmd of ["sleep 19", "sleep 5", "sleep 0", "sleep 19.9"]) allowed(cmd);
  for (const cmd of [
    "while true; do sleep 1; done",
    "while true; do node tools/ci/ci-watch.mjs --sha abc --once; done",
    "until false; do gh run view 1; done",
    "while true; do gh run view 1; sleep 30; done",
    "until gh api x; do sleep 5; done",
    "while gh api repos/a/b/actions/runs/1; do :; done",
    "for i in 1 2; do gh api repos/a/b/actions/runs/1; sleep 5; done",
    "for i in 1 2; do gh run watch 1; done",
    "for i in 1 2; do gh run view 1 --watch; done",
    "for i in 1 2; do node tools/ci/ci-watch.mjs --pr $i; done",
    "for i in 1 2; do node tools/ci/ci-watch.mjs --pr $i --once; sleep 5; done",
    "for i in 1 2; do node tools/ci/wait-for.mjs --once; done",
    "for i in 1 2; do while true; do gh api x; done; done",
    "while true; do node tools/ci/wait-for.mjs; done",
    "bash -c 'while true; do sleep 1; done'",
    "bash <<'EOF'\nwhile true; do sleep 1; done\nEOF",
  ]) refused(cmd, POLL);
  for (const cmd of [
    "wait 12345",
    "tail --pid=12345 -f /dev/null",
    "tail --pid 12345 -f /dev/null",
    "echo 'sleep 30'",
    "echo 'while true; do sleep 1; done'",
    "cat > notes <<'EOF'\nsleep 30\nwhile true; do gh api repos/a/b; done\nEOF",
    "node tools/ci/ci-watch.mjs --sha abc --once",
    "gh api repos/a/b/pulls/1",
    "gh run view 1",
    "if true; then sleep 5; fi",
    // #9190 F10a: a `for` over a literal word list is a finite read, not a poll.
    "for i in 1 2; do gh api repos/a/b/actions/runs/1; done",
    "for l in source:hunt source:gardener; do gh api repos/a/b/issues -f labels=$l; done",
    "for n in 9184 8584; do gh api repos/a/b/issues/$n --jq .title; done",
    "for p in 9541 9545; do gh api repos/a/b/pulls/$p; done",
    // A word list of one-shot ci-watch reads is finite too (Bryce, 2026-12-10: the reviewer lane checks several PRs).
    "for i in 1 2; do node tools/ci/ci-watch.mjs --once; done",
    "for n in 10196 10198; do node tools/ci/ci-watch.mjs --pr $n --once 2>&1 | head -3; done",
  ]) allowed(cmd);
  refused("if true; then sleep 25; fi", POLL);
  // #12319 (#12634 m2): the refusal names the local floor's own --await route and its task notification first
  const poll = String(run("sleep 60").stderr);
  assert.ok(poll.includes("--await") && poll.includes("task notification"), poll);
  assert.ok(poll.indexOf("tooling-fast.mjs --changed") < poll.indexOf("wait-for.mjs"), poll);
  // #13190: sleep-then-read gets the own-task refusal instead (bash-guard-retro.test.mjs)
  assert.equal(String(run("sleep 20").stderr).includes("node tools/ci/wait-for.mjs --log-matches artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9"), true);
});

test("6c. rule_blocking_ci_wait: top-level ci-watch long polls and foreground wait-for outside the floor one-liner are refused", () => {
  const POLL = /poll loop — subscribe_pr_activity for CI \(Cursor: subscribe_github_ci\)/;
  for (const cmd of [
    "node tools/ci/ci-watch.mjs",
    "node tools/ci/ci-watch.mjs --pr 1",
    "node tools/ci/ci-watch.mjs --sha abcdef0",
    "node tools/ci/ci-watch.mjs --pr 1 --timeout 30",
    "node tools/ci/ci-watch.mjs --timeout 90",
    "node tools/ci/ci-watch.mjs --once --timeout 90",
    "node tools/ci/ci-watch.mjs --wait --pr 1 --once",
    "node tools/ci/ci-watch.mjs --wait",
    "env FOO=1 node tools/ci/ci-watch.mjs --pr 2",
    "ls; node tools/ci/ci-watch.mjs --pr 1",
    "node tools/ci/wait-for.mjs --log-matches artifacts/logs/x.log '^= ' --timeout 10",
    "node tools/ci/wait-for.mjs --merged deadbeef --timeout 240",
    "node tools/ci/wait-for.mjs --any --log-matches a.log '^= ' --log-matches b.log '^= ' --timeout 45",
  ]) refused(cmd, POLL);
  for (const cmd of [
    "node tools/ci/ci-watch.mjs --sha abc --once",
    "node tools/ci/ci-watch.mjs --pr 1 --once",
    "FOO=1 node tools/ci/ci-watch.mjs --once",
    "gh api repos/a/b/pulls/1 && node tools/ci/ci-watch.mjs --pr 1 --once",
    "node tools/ci/ci-watch.mjs --once --timeout 30",
    "node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await",
    "node tools/ci/wait-for.mjs --background --timeout 45 --log-matches artifacts/logs/floor-x.log '^= '",
    "node tools/ci/wait-for.mjs --log-matches artifacts/logs/floor-x.log '^= (tooling-fast|bg)' --timeout 9",
    "node tools/ci/wait-for.mjs --log-matches artifacts/logs/x.log '^= ' --timeout 9",
    "node tools/ci/wait-for.mjs",
    "node tools/ci/wait-for.mjs --file-nonempty package.json --timeout 9",
    "node tools/ci/wait-for.mjs --load-below 2.8 --timeout 9",
    "node tools/ci/wait-for.mjs --pid-gone 1 --timeout 5",
    "node tools/ci/ci-watch.mjs --pr 1 --once --failures-only --tests",
    "node tools/ci/ci-watch.mjs --pr 42 --expected-head abcdef0123456789abcdef0123456789abcdef01 --timeout 30 > artifacts/logs/ci-watch-pr42-abc.log 2>&1",
    "node tools/ci/ci-watch.mjs --jobs",
    "node tools/ci/ci-watch.mjs --pr 1 --jobs",
    "node tools/ci/ci-watch.mjs --help",
    "node tools/ci/wait-for.mjs --help",
  ]) allowed(cmd);
});

test("6b. bare gh run watch and gh run view --watch are polls; one-shot gh api GETs stay", () => {
  const one = "node tools/ci/wait-for.mjs --log-matches artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9";
  for (const cmd of ["gh run watch 1", "gh run watch 12345", "gh run view 1 --watch", "gh run view 9 --watch --exit-status"]) {
    const r = run(cmd);
    assert.equal(r.status, 2, cmd + "\n" + r.stderr);
    assert.equal(String(r.stderr).includes("poll loop — subscribe_pr_activity") && String(r.stderr).includes(one), true, cmd + "\n" + r.stderr);
  }
  for (const cmd of ["gh run watch --help", "gh api repos/a/b/pulls/1", "gh api repos/a/b/actions/runs/1", "gh run view 1", "gh run view 1 --log", "gh run list"])
    allowed(cmd);
});

test("5e. a label list, a same-command variable, and a cat or $(<file) body are read; event=APPROVE is not a comment", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "bg-fields-"));
  try {
    const labels = path.join(dir, "labels.json");
    const body = path.join(dir, "body.md");
    const review = path.join(dir, "review.json");
    fs.writeFileSync(labels, '["hold"]\n');
    refused(`gh api -X POST repos/a/b/issues/1/labels --input ${labels}`, /adding hold/);
    fs.writeFileSync(labels, '["lane:cursor"]\n');
    allowed(`gh api -X POST repos/a/b/issues/1/labels --input ${labels}`);
    fs.writeFileSync(labels, '{"labels":["hold"]}\n');
    refused(`gh api -X POST repos/a/b/issues/1/labels --input ${labels}`, /adding hold/);
    refused("HOLD=hold; gh api repos/a/b/issues/1/labels -f labels[]=$HOLD", /adding hold/);
    refused("HOLD=hold gh api repos/a/b/issues/1/labels -f labels[]=$HOLD", /adding hold/);
    refused('HOLD=hold; gh api repos/a/b/issues/1/labels -f "labels[]=$HOLD"', /adding hold/);
    allowed("HOLD=lane:cursor; gh api repos/a/b/issues/1/labels -f labels[]=$HOLD");
    allowed("HOLD=hold; gh api repos/a/b/issues/1/labels -f 'labels[]=$HOLD'");
    fs.writeFileSync(body, "decision: ship it\n");
    refused(`gh api repos/a/b/issues/1/comments -f body="$(cat ${body})"`, /reads as Bryce's own decision/);
    refused(`gh api repos/a/b/issues/1/comments -f body=$(< ${body})`, /reads as Bryce's own decision/);
    refused(`gh api repos/a/b/issues/1/comments -f body=$(<${body})`, /reads as Bryce's own decision/);
    fs.writeFileSync(body, "CI note: green\n");
    allowed(`gh api repos/a/b/issues/1/comments -f body="$(cat ${body})"`);
    allowed(`gh api repos/a/b/issues/1/comments -f body=$(< ${body})`);
    refused("gh api -X POST repos/a/b/pulls/1/reviews -f event=APPROVE -f body=LGTM", /issues\/<n>\/comments -F body=@file/);
    refused("gh api -X POST repos/a/b/pulls/1/reviews -f event=approve", /event=APPROVE/);
    fs.writeFileSync(review, '{"event":"APPROVE","body":"LGTM"}\n');
    refused(`gh api -X POST repos/a/b/pulls/1/reviews --input ${review}`, /event=APPROVE/);
    allowed("gh api -X POST repos/a/b/pulls/1/reviews -f event=COMMENT -f body='looks fine'");
    allowed("gh api repos/a/b/pulls/1/comments -f body='a review note'");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("2c2. gh api: labels the guard cannot read, and every review route, are judged like the plain ones (#16049 point 1)", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "guard-rest-"));
  try {
    const gone = path.join(dir, "gone.txt"), labels = path.join(dir, "labels.txt");
    // an unreadable label list is refused on a create and on a PATCH, not read as "no labels"
    for (const cmd of [`gh api -X POST repos/a/b/issues -f title=t -F labels=@${gone}`, `gh api -X POST repos/a/b/issues -f title=t -F 'labels[]=@${gone}'`,
      `gh api -X POST repos/a/b/pulls -f title=t -f head=x -f base=y -F labels=@${gone}`,
      `gh api -X PATCH repos/a/b/issues/7 -F labels=@${gone}`, `gh api -X PATCH repos/a/b/pulls/7 -F 'labels[]=@${gone}'`])
      refused(cmd, /labels this guard cannot read/);
    fs.writeFileSync(labels, "bug");
    allowed(`gh api -X POST repos/a/b/issues -f title=t -F 'labels[]=@${labels}'`);
    allowed("gh api -X POST repos/a/b/issues -f title=t -f 'labels[]=bug'");
    allowed("gh api -X PATCH repos/a/b/issues/7 -f state=closed");
    // submitting a pending review takes `event` too
    refused("gh api -X POST repos/a/b/pulls/1/reviews/55/events -f event=APPROVE", /event=APPROVE/);
    refused("gh api -X POST repos/a/b/pulls/1/reviews/55/events -f event=approve -f body=ok", /event=APPROVE/);
    refused(`gh api -X POST repos/a/b/pulls/1/reviews/55/events -F event=@${gone}`, /event this guard cannot read/);
    allowed("gh api -X POST repos/a/b/pulls/1/reviews/55/events -f event=COMMENT -f body='looks fine'");
    // a review body reads as Bryce's decision just as a comment does: create, submit and edit
    for (const cmd of ["gh api -X POST repos/a/b/pulls/1/reviews -f event=COMMENT -f body='decision: ship it'",
      "gh api -X POST repos/a/b/pulls/1/reviews/55/events -f event=COMMENT -f body='decision: ship it'",
      "gh api -X PUT repos/a/b/pulls/1/reviews/55 -f body='decision: ship it'"])
      refused(cmd, /reads as Bryce's own decision/);
    allowed("gh api -X PUT repos/a/b/pulls/1/reviews/55 -f body='edited note'");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("2d. no hook in .claude/hooks/ returns updatedInput: hooks allow or refuse, never change an action (#9348)", () => {
  const dir = path.join(ROOT, ".claude/hooks");
  const hits = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile() && fs.readFileSync(path.join(dir, f), "utf8").includes("updatedInput"));
  assert.deepEqual(hits, [], "auto mode refuses a hook-changed action from 2027-01-15");
});

test("3b. a git push refspec to the deploy branch is refused in any spelling; your own branch and reads pass (#8021 m12, #10480)", () => {
  const D = "claude/f1-game-project-26h3ng";
  for (const cmd of [
    `git push origin HEAD:${D}`,
    `git push origin +HEAD:refs/heads/${D}`,
    `git push -u origin my-branch:${D}`,
    `git push origin ${D}`,
    `git push --force-with-lease origin HEAD:${D}`,
    `git push -o ci.skip origin HEAD:${D}`,
    `git -C /tmp/x push origin HEAD:${D}`,
    `git push --mirror origin`,
    `cd x && git push origin HEAD:${D}`,
    // #10480: every branch, the matching refspec, and a glob whose pattern covers the deploy branch
    "git push --all origin",
    "git push origin --all",
    "git push --branches origin",
    "git push origin :",
    "git push origin 'refs/heads/*:refs/heads/*'",
    "git push origin '+refs/heads/*:refs/heads/*'",
    "git push origin 'claude/*'",
    "git push origin 'HEAD:refs/heads/claude/*'",
  ]) refused(cmd, /deploy branch/);
  for (const cmd of [
    "git push -u origin claude/hooks-batch-8021",
    `git push origin HEAD:claude/other-branch`,
    `git push origin ${D}-copy`,
    "git push origin 'refs/heads/feature/*:refs/heads/feature/*'",
    "git push --tags origin",
    `git fetch origin ${D}`,
    `git log origin/${D} -1`,
    "git push --help",
  ]) allowed(cmd);
});

test("5e. the REST route rules match the normalised endpoint: a query, a fragment, a doubled or trailing slash change nothing", () => {
  const routes = [
    "gh api -X DELETE repos/a/b/issues/7/labels/hold", "gh api -X DELETE repos/a/b/issues/7/labels/config-ok",
    "gh api -X POST repos/a/b/issues/7/labels -f 'labels[]=config-ok'", "gh api -X PUT repos/a/b/issues/7/labels -f 'labels[]=x'",
    "gh api repos/a/b/issues -f title=t -f 'labels[]=hold'", "gh api -X PATCH repos/a/b/issues/7 -f 'labels[]=x'",
    "gh api repos/a/b/issues/7/comments -f body='decision: ship it'", "gh api -X PATCH repos/a/b/pulls/7 -f body='decision: go'",
  ];
  const split = (cmd) => { const m = /^(gh api (?:-X \w+ )?)(\S+)(.*)$/.exec(cmd); return [m[1], m[2], m[3]]; };
  for (const cmd of routes) {
    const [head, ep, tail] = split(cmd);
    for (const v of [ep, `${ep}?x=1`, `${ep}#x`, `${ep}/`, ep.replace("/issues", "//issues"), `/${ep}`]) refused(head + v + tail, /not this one/);
  }
  for (const cmd of ["gh api -X POST 'repos/a/b/issues/7/labels?x=1' -f 'labels[]=lane:claude'", "gh api -X DELETE 'repos/a/b/issues/7/labels/x#y'",
    "gh api 'repos/a/b/issues/7/comments?x=1' -f body='CI note: green'", "gh api 'repos/a/b/pulls/7?x=1'"])
    allowed(cmd);
  for (const ep of ["/graphql", "graphql/", "GRAPHQL", "'graphql?x=1'", "https://api.github.com/graphql"]) {
    refused(`gh api ${ep} -f query='mutation { addLabelsToLabelable(input:{}) { clientMutationId } }'`, /GraphQL mutation/);
    refused(`gh api ${ep} -f query='mutation { mergePullRequest(input:{}) { clientMutationId } }'`);
  }
});

test("3c. force and --no-verify pushes are refused past git's global options; a plain push and reads pass", () => {
  for (const cmd of ["git push --force origin x", "git push -f origin x", "git push -uf origin x", "git push --force-with-lease origin x",
    "git push --no-verify origin x", "git push origin +x", "git push origin +HEAD:x",
    "git -C . push --force", "git -C . push --no-verify", "git -c a=b push -f origin x", "git -C . push origin +HEAD:x",
    "git --git-dir=.git push --force origin x", "git --no-pager push -f origin x", "git -C . -c a=b push --forc origin x"])
    refused(cmd, /git push --(force|no-verify)/);
  for (const cmd of ["git push -u origin my-branch", "git -C . push -u origin my-branch", "git -C . status", "git -c a=b log -1",
    "git push -o ci.skip origin x", "git push -oci.skip origin x", "git push --follow-tags origin x", "git -C . push --help"])
    allowed(cmd);
});

test("2e. a subagent's write through git checkout / restore / update-index or chmod reaches the guarded-path rule", () => {
  const forms = (f) => [`git checkout HEAD~1 -- ${f}`, `git checkout ${f}`, `git restore --source=HEAD~1 ${f}`, `git restore -s HEAD~1 ${f}`,
    `git -C . restore --staged --worktree ${f}`, `git update-index --chmod=-x ${f}`, `chmod -x ${f}`, `chmod 644 ${f}`, `chmod a-x ${f}`];
  for (const f of [".githooks/pre-commit", ".claude/hooks/bash-guard.py", ".claude/settings.json"])
    for (const cmd of forms(f)) refused(cmd, /cannot write/, SUB);
  for (const cmd of ["git checkout HEAD -- .claude", "git checkout .", "git restore .", "git restore --source=HEAD~1 -- tools",
    "git checkout HEAD~1 -- ./", "git restore :/"]) refused(cmd, /cannot write/, SUB);
  for (const cmd of [...forms("js/core/log.js"), "git checkout -b claude/x", "git restore --help", "git checkout main",
    "git restore js", "git checkout HEAD -- tools/ci"]) allowed(cmd, SUB);
  allowed("chmod -x .githooks/pre-commit");                                                  // the main session's own call
});

test("#10480: the force-push refusal cites a real AGENTS.md section", () => {
  const src = fs.readFileSync(path.join(ROOT, ".claude/hooks/bash-guard.py"), "utf8");
  const heads = new Set([...fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8").matchAll(/^##+ (.+)$/gm)].map((m) => m[1].trim()));
  const cites = [...src.matchAll(/AGENTS\.md[^§"\n]{0,20}§([A-Z][\w &]*?)(?= step| \d|[:;).])/g)].map((m) => m[1].trim());
  assert.ok(cites.length > 0, "bash-guard.py cites AGENTS.md sections");
  for (const c of cites) assert.ok([...heads].some((h) => h === c || h.startsWith(c)), `AGENTS.md has no section '${c}'`);
});

test("3d. #13184 D1: reset --hard / checkout -B of the current branch is refused while it is ahead of its upstream", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "ahead-"));
  try {
    const git = (...a) => { const r = spawnSync("git", a, { cwd: path.join(dir, "w"), encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
    spawnSync("git", ["init", "-q", "--bare", path.join(dir, "o.git")]);
    spawnSync("git", ["clone", "-q", path.join(dir, "o.git"), path.join(dir, "w")]);
    git("config", "user.email", "t@t"); git("config", "user.name", "t"); git("checkout", "-q", "-b", "b");
    git("commit", "-q", "--allow-empty", "-m", "one"); git("push", "-q", "-u", "origin", "b");
    const at = { cwd: path.join(dir, "w") };
    for (const cmd of ["git reset --hard origin/b", "git checkout -B b origin/b", "git switch -C b origin/b"]) allowed(cmd, at);  // even
    git("commit", "-q", "--allow-empty", "-m", "two");                                                                         // ahead 1
    for (const cmd of ["git reset --hard origin/b", "git reset --hard HEAD~1", "git -C . reset --hard origin/b", "git checkout -B b origin/b",
      "git switch -C b origin/b", "git switch --force-create=b origin/b", "git status && git reset --hard origin/b"])
      refused(cmd, /would drop 1 commit\(s\).*format-patch/, at);
    for (const cmd of ["git reset --hard", "git reset --hard HEAD", "git reset --soft origin/b", "git checkout -B other origin/b",
      "git switch -C other", "git reset --help"]) allowed(cmd, at);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
