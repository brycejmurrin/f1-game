// The two GitHub doors enforce ONE label and comment table (.claude/hooks/github_rules.py): bash-guard.py judges a
// `gh api` REST write from a shell, github-mcp-guard.sh a GitHub MCP tool (the Cursor and Codex door). Roles review
// #8360 row 9, Bryce 2026-12-03 "Match bash-guard": every case below runs through BOTH guards and must agree.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const R = "repos/brycejmurrin/f1-game/issues/1";

// A fake gh: the PR's files for the D-042 lookup, the live labels for the MCP one-label read.
function fakeGh() {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "fake-gh-parity-"));
  fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\ncase \"$*\" in *pulls*files*) printf \"$FAKE_FILES\";; *) printf \"$FAKE_LABELS\";; esac\n");
  fs.chmodSync(path.join(dir, "gh"), 0o755);
  return dir;
}
const envOf = (dir, role, live, files) => ({ ...cleanEnv(), PATH: `${dir}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: ROOT, APEX_ROLE: role,
  APEX_ORCH_ENV: "", CLAUDE_CODE_CHILD_SESSION: "", FAKE_LABELS: live.join("\\n"), FAKE_FILES: files.join("\\n") });

function bash(dir, command, { role = "", files = ["js/core/log.js"] } = {}) {
  const r = spawnSync("python3", [path.join(ROOT, ".claude/hooks/bash-guard.py")], { cwd: ROOT, encoding: "utf8",
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: ROOT }), env: envOf(dir, role, [], files) });
  return r.status === 0 ? "allow" : r.status === 2 ? "deny" : `exit${r.status}`;
}
function mcp(dir, tool, input, { role = "", live = [], files = ["js/core/log.js"], agent } = {}) {
  const r = spawnSync("bash", [path.join(ROOT, ".claude/hooks/github-mcp-guard.sh")], { cwd: ROOT, encoding: "utf8",
    input: JSON.stringify({ tool_name: tool, tool_input: input, ...(agent ? { agent_id: agent } : {}) }), env: envOf(dir, role, live, files) });
  if (r.status !== 0) return `exit${r.status}`;
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "allow";
}

// [why, role, gh api command, MCP tool, MCP input, live labels, PR files, want]
const LIVE = ["lane:claude"];
const upd = (labels) => ({ method: "update", issue_number: 1, labels });
const CASES = [
  ["a worker adds config-ok (routine diff)", "", `gh api -X POST ${R}/labels -f 'labels[]=config-ok'`, "issue_write", upd([...LIVE, "config-ok"]), LIVE, null, "deny"],
  ["a worker adds Config-OK (any case)", "", `gh api -X POST ${R}/labels -f 'labels[]=Config-OK'`, "issue_write", upd([...LIVE, "Config-OK"]), LIVE, null, "deny"],
  ["the orchestrator adds config-ok (routine diff, D-042)", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=config-ok'`, "issue_write", upd([...LIVE, "config-ok"]), LIVE, null, "allow"],
  ["the orchestrator adds config-ok (PROTECTED diff)", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=config-ok'`, "issue_write", upd([...LIVE, "config-ok"]), LIVE, [".claude/hooks/lsp-hint.py"], "deny"],
  ["the orchestrator adds config-ok (files unreadable)", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=config-ok'`, "issue_write", upd([...LIVE, "config-ok"]), LIVE, [], "deny"],
  ["the orchestrator removes config-ok", "orchestrator", `gh api -X DELETE ${R}/labels/config-ok`, "issue_write", upd(LIVE), [...LIVE, "config-ok"], null, "deny"],
  ["a worker adds hold", "", `gh api -X POST ${R}/labels -f 'labels[]=hold'`, "issue_write", upd([...LIVE, "hold"]), LIVE, null, "deny"],
  ["the orchestrator adds hold", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=hold'`, "issue_write", upd([...LIVE, "hold"]), LIVE, null, "deny"],
  ["a worker removes hold", "", `gh api -X DELETE ${R}/labels/hold`, "issue_write", upd(LIVE), [...LIVE, "hold"], null, "deny"],
  ["the orchestrator removes hold", "orchestrator", `gh api -X DELETE ${R}/labels/hold`, "issue_write", upd(LIVE), [...LIVE, "hold"], null, "deny"],
  ["a worker adds priority", "", `gh api -X POST ${R}/labels -f 'labels[]=priority'`, "issue_write", upd([...LIVE, "priority"]), LIVE, null, "deny"],
  ["a worker adds ratchet-raise", "", `gh api -X POST ${R}/labels -f 'labels[]=ratchet-raise'`, "issue_write", upd([...LIVE, "ratchet-raise"]), LIVE, null, "deny"],
  ["the orchestrator adds priority", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=priority'`, "issue_write", upd([...LIVE, "priority"]), LIVE, null, "allow"],
  ["a worker removes priority", "", `gh api -X DELETE ${R}/labels/priority`, "issue_write", upd(LIVE), [...LIVE, "priority"], null, "allow"],
  // #10800: Bryce's brakes. No session lifts one; only the orchestrator adds the pause; a fixer still claims deploy:red.
  ["a worker adds dispatch:merge-pause", "", `gh api -X POST ${R}/labels -f 'labels[]=dispatch:merge-pause'`, "issue_write", upd([...LIVE, "dispatch:merge-pause"]), LIVE, null, "deny"],
  ["the orchestrator adds dispatch:merge-pause", "orchestrator", `gh api -X POST ${R}/labels -f 'labels[]=dispatch:merge-pause'`, "issue_write", upd([...LIVE, "dispatch:merge-pause"]), LIVE, null, "allow"],
  ["a worker removes dispatch:merge-pause", "", `gh api -X DELETE ${R}/labels/dispatch:merge-pause`, "issue_write", upd(LIVE), [...LIVE, "dispatch:merge-pause"], null, "deny"],
  ["the orchestrator removes dispatch:merge-pause", "orchestrator", `gh api -X DELETE ${R}/labels/dispatch%3Amerge-pause`, "issue_write", upd(LIVE), [...LIVE, "dispatch:merge-pause"], null, "deny"],
  ["a worker removes deploy:red", "", `gh api -X DELETE ${R}/labels/deploy:red`, "issue_write", upd(LIVE), [...LIVE, "deploy:red"], null, "deny"],
  ["the orchestrator removes Deploy:Red (any case)", "orchestrator", `gh api -X DELETE ${R}/labels/Deploy:Red`, "issue_write", upd(LIVE), [...LIVE, "deploy:red"], null, "deny"],
  ["a fixer worker claims deploy:red on its PR (D-039)", "", `gh api -X POST ${R}/labels -f 'labels[]=deploy:red'`, "issue_write", upd([...LIVE, "deploy:red"]), LIVE, null, "allow"],
  ["a worker creates an issue with dispatch:merge-pause", "", "gh api repos/brycejmurrin/f1-game/issues -f title=x -f 'labels[]=dispatch:merge-pause'", "issue_write", { method: "create", title: "x", labels: ["dispatch:merge-pause"] }, [], null, "deny"],
  ["a worker adds land (worker grant)", "", `gh api -X POST ${R}/labels -f 'labels[]=land'`, "issue_write", upd([...LIVE, "land"]), LIVE, null, "allow"],
  ["an issue created with hold", "orchestrator", "gh api repos/brycejmurrin/f1-game/issues -f title=x -f 'labels[]=hold'", "issue_write", { method: "create", title: "x", labels: ["hold"] }, [], null, "deny"],
  ["a worker creates an issue with priority", "", "gh api repos/brycejmurrin/f1-game/issues -f title=x -f 'labels[]=priority'", "issue_write", { method: "create", title: "x", labels: ["priority"] }, [], null, "deny"],
  ["the orchestrator creates an issue with priority", "orchestrator", "gh api repos/brycejmurrin/f1-game/issues -f title=x -f 'labels[]=priority'", "issue_write", { method: "create", title: "x", labels: ["priority"] }, [], null, "allow"],
  ["an issue created with ready", "", "gh api repos/brycejmurrin/f1-game/issues -f title=x -f 'labels[]=ready'", "issue_write", { method: "create", title: "x", labels: ["ready"] }, [], null, "allow"],
  ["a decision: comment", "", `gh api ${R}/comments -f body='decision: A'`, "add_issue_comment", { issue_number: 1, body: "decision: A" }, [], null, "deny"],
  ["a ' Decision :' comment", "orchestrator", `gh api ${R}/comments -f body=' Decision : A'`, "add_issue_comment", { issue_number: 1, body: " Decision : A" }, [], null, "deny"],
  ["a relayed decision comment", "", `gh api ${R}/comments -f body='Relayed decision (from Bryce, 9 PM): A'`, "add_issue_comment", { issue_number: 1, body: "Relayed decision (from Bryce, 9 PM): A" }, [], null, "allow"],
  ["a decision: issue body", "", `gh api -X PATCH ${R} -f body='decision: x'`, "issue_write", { method: "update", issue_number: 1, body: "decision: x" }, [], null, "deny"],
  ["a decision: PR body", "", "gh api -X PATCH repos/brycejmurrin/f1-game/pulls/1 -f body='decision: x'", "update_pull_request", { pullNumber: 1, body: "decision: x" }, [], null, "deny"],
  ["a decision: PR review comment", "", "gh api repos/brycejmurrin/f1-game/pulls/1/comments -f body='decision: x'", "add_reply_to_pull_request_comment", { pullNumber: 1, commentId: 2, body: "decision: x" }, [], null, "deny"],
];

test("bash-guard and github-mcp-guard agree on every label and comment rule (one table: github_rules.py)", () => {
  const dir = fakeGh();
  try {
    const got = CASES.map(([why, role, cmd, tool, input, live, files]) => {
      const f = files ?? ["js/core/log.js"];
      return [why, bash(dir, cmd, { role, files: f }), mcp(dir, `mcp__github__${tool}`, input, { role, live, files: f })];
    });
    assert.deepEqual(got, CASES.map(([why, , , , , , , want]) => [why, want, want]));
    // a subagent is never the orchestrator on the MCP door either
    assert.equal(mcp(dir, "mcp__github__issue_write", upd([...LIVE, "priority"]), { role: "orchestrator", live: LIVE, agent: "a1" }), "deny");
    // the Cursor (bare name, string input) and Codex (hosted connector) spellings reach the same table
    assert.equal(mcp(dir, "add_issue_comment", JSON.stringify({ issue_number: 1, body: "decision: x" })), "deny");
    const codex = spawnSync("bash", [path.join(ROOT, ".codex/hooks/mcp-guard.sh")], { cwd: ROOT, encoding: "utf8", env: envOf(dir, "", [], []),
      input: JSON.stringify({ tool_name: "mcp__codex_apps__github_add_issue_comment", tool_input: { issueNumber: 1, body: "decision: x" } }) });
    assert.equal(JSON.parse(codex.stdout).hookSpecificOutput.permissionDecision, "deny", codex.stdout + codex.stderr);
    // #12852 m1: the hosted connectors' Git Data ops skip pre-push; every door denies them and names git push
    for (const op of ["create_blob", "create_tree", "create_commit", "update_ref"]) {
      const r = spawnSync("bash", [path.join(ROOT, ".claude/hooks/github-mcp-guard.sh")], { cwd: ROOT, encoding: "utf8", env: envOf(dir, "orchestrator", [], []),
        input: JSON.stringify({ tool_name: `mcp__github__${op}`, tool_input: {} }) });
      const out = JSON.parse(r.stdout).hookSpecificOutput;
      assert.equal(out.permissionDecision, "deny", op);
      assert.match(out.permissionDecisionReason, /git push/, op);
      const cx = spawnSync("bash", [path.join(ROOT, ".codex/hooks/mcp-guard.sh")], { cwd: ROOT, encoding: "utf8", env: envOf(dir, "", [], []),
        input: JSON.stringify({ tool_name: `mcp__codex_apps__github_${op}`, tool_input: {} }) });
      const cout = JSON.parse(cx.stdout).hookSpecificOutput;
      assert.equal(cout.permissionDecision, "deny", `codex ${op}: ${cx.stdout}${cx.stderr}`);
      assert.match(cout.permissionDecisionReason, /git push/, `codex ${op}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("both guards import the one table; neither keeps its own copy of the label sets or the decision pattern", () => {
  const rules = fs.readFileSync(path.join(ROOT, ".claude/hooks/github_rules.py"), "utf8");
  assert.match(rules, /^OWNER_ONLY_LABELS = \{"config-ok", "hold"\}$/m);
  assert.match(rules, /^ORCH_ADD_LABELS = \{"priority", "ratchet-raise"\}$/m);
  for (const f of [".claude/hooks/bash-guard.py", ".claude/hooks/github-mcp-guard.sh"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.match(src, /from github_rules import/, `${f} imports github_rules`);
    assert.doesNotMatch(src, /OWNER_ONLY_LABELS\s*=|ORCH_ADD_LABELS\s*=|BRAKE_LABELS\s*=|ORCH_ONLY_LABELS\s*=|decision\\s\*:/, `${f} keeps no private copy of a rule`);
  }
});

test("#10708 H4-5: the Claude settings.json matcher for github-mcp-guard.sh is GUARDED minus BODY_ONLY", () => {
  const guard = fs.readFileSync(path.join(ROOT, ".claude/hooks/github-mcp-guard.sh"), "utf8");
  const names = (re) => { const m = re.exec(guard); assert.ok(m, `github-mcp-guard.sh lost ${re}`); return m[1].split("|"); };
  const guarded = names(/^GUARDED = re\.compile\(r"__\(([^)]+)\)\$"\)/m);
  const bodyOnly = new Set(names(/^BODY_ONLY = "([^"]+)"/m));
  const connectorOnly = names(/^CONNECTOR_ONLY = "([^"]+)"/m);
  assert.ok(connectorOnly.every((x) => guarded.includes(x)), "CONNECTOR_ONLY is a subset of GUARDED");
  for (const x of connectorOnly) bodyOnly.add(x);
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const hooks = settings.hooks.PreToolUse.filter((h) => h.hooks.some((x) => /github-mcp-guard\.sh/.test(x.command)));
  assert.equal(hooks.length, 1, "one settings.json matcher reaches github-mcp-guard.sh");
  const m = /^\^mcp__github__\(([^)]+)\)\$$/.exec(hooks[0].matcher);
  assert.ok(m, `matcher shape: ${hooks[0].matcher}`);
  assert.deepEqual(m[1].split("|").sort(), guarded.filter((x) => !bodyOnly.has(x)).sort(), "settings.json matcher drifted from GUARDED minus BODY_ONLY");
  assert.ok([...bodyOnly].every((x) => guarded.includes(x)), "BODY_ONLY is a subset of GUARDED");
});
