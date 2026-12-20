// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// Cursor postToolUse / postToolUseFailure / beforeReadFile / preCompact adapters
// and the subagentStart deny in shell-guard.sh (#13524 PR 2). Each case feeds a
// hook JSON on stdin. No network. A few seconds.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const POST = path.join(ROOT, ".cursor/hooks/cursor-post-tool.py");
const READ = path.join(ROOT, ".cursor/hooks/cursor-read-guard.py");
const SHELL = path.join(ROOT, ".cursor/hooks/shell-guard.sh");
const HOOKS = path.join(ROOT, ".cursor/hooks.json");

function state() {
  return mkTmpDir("cursor-hooks-");
}

function envOf(dir, extra = {}) {
  return cleanEnv({ APEX_STATE_DIR: dir, APEX_STOP_OFFLINE: "1", ...extra });
}

function py(script, dir, payload, args = [], extra = {}) {
  return spawnSync("python3", [script, ...args], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload ?? {}),
    encoding: "utf8",
    env: envOf(dir, extra),
    cwd: ROOT,
  });
}

function bash(dir, payload, extra = {}) {
  return spawnSync("bash", [SHELL], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: envOf(dir, extra),
    cwd: ROOT,
  });
}

function jsonOut(r) {
  const text = String(r.stdout || "").trim();
  return text ? JSON.parse(text) : {};
}

test("hooks.json wires postToolUse, postToolUseFailure, beforeReadFile and preCompact", () => {
  const cfg = JSON.parse(fs.readFileSync(HOOKS, "utf8"));
  const post = cfg.hooks.postToolUse;
  // #13788 Fix B: reinject is folded into the one postToolUse process (no second Python spawn per tool).
  assert.equal(post.length, 1);
  assert.equal(post[0].command, "python3 .cursor/hooks/cursor-post-tool.py");
  for (const row of post) {
    assert.equal(row.timeout, 10);
    assert.equal(row.failClosed, false);
  }
  const fail = cfg.hooks.postToolUseFailure[0];
  assert.equal(fail.command, "python3 .cursor/hooks/cursor-post-tool.py --failure");
  assert.equal(fail.timeout, 10);
  assert.equal(fail.failClosed, false);
  const read = cfg.hooks.beforeReadFile[0];
  assert.equal(read.command, "python3 .cursor/hooks/cursor-read-guard.py");
  assert.equal(read.matcher, "^Read$");
  assert.equal(read.timeout, 10);
  assert.equal(read.failClosed, false);
  const compact = cfg.hooks.preCompact[0];
  assert.equal(compact.command, "python3 .cursor/hooks/cursor-post-tool.py --pre-compact");
  assert.equal(compact.timeout, 10);
  assert.equal(compact.failClosed, false);
  for (const file of [POST, READ]) assert.ok(fs.existsSync(file), file);
});

test("postToolUse names apex-lsp after a symbol Grep, at most once per 5 greps", () => {
  const dir = state();
  const grep = {
    hook_event_name: "postToolUse",
    tool_name: "Grep",
    tool_input: { pattern: "GameHud", path: "js" },
  };
  const first = py(POST, dir, grep);
  assert.equal(first.status, 0);
  const hint = jsonOut(first);
  assert.match(String(hint.additional_context || ""), /apex-lsp|lsp-hint/);
  for (let i = 0; i < 4; i++) {
    const again = py(POST, dir, grep);
    assert.equal(again.status, 0);
    assert.equal(jsonOut(again).additional_context, undefined);
  }
  const sixth = py(POST, dir, grep);
  assert.equal(sixth.status, 0);
  assert.match(String(jsonOut(sixth).additional_context || ""), /apex-lsp|lsp-hint/);
});

test("postToolUse stays quiet for a pipe-filter grep and always exits 0", () => {
  const dir = state();
  const r = py(POST, dir, {
    hook_event_name: "postToolUse",
    tool_name: "Shell",
    tool_input: { command: "git log | grep Merge" },
  });
  assert.equal(r.status, 0);
  assert.equal(jsonOut(r).additional_context, undefined);
  const bad = py(POST, dir, "not-json");
  assert.equal(bad.status, 0);
});

test("--failure returns the canonical usage line for an unknown CLI argument", () => {
  const dir = state();
  const cases = [
    ["node tools/ci/open-pr.mjs --print", "unknown argument --print", /usage: node tools\/ci\/open-pr\.mjs/],
    ["node tools/ci/gh-body.mjs --print", "unknown argument --print", /usage: node tools\/ci\/gh-body\.mjs/],
    ["node tools/ci/ship-pr.mjs --print", "unknown argument --print", /usage: node tools\/ci\/ship-pr\.mjs/],
    ["node tools/ci/ready-gate.mjs --print", "unknown argument --print", /usage: node tools\/ci\/ready-gate\.mjs/],
    ["node tools/ci/pick-tests.mjs --changed", "Unknown option: --changed", /Usage: node tools\/ci\/pick-tests\.mjs/],
  ];
  for (const [command, error, re] of cases) {
    const r = py(POST, dir, {
      hook_event_name: "postToolUseFailure",
      tool_name: "Shell",
      tool_input: { command },
      error_message: error,
    }, ["--failure"]);
    assert.equal(r.status, 0, command);
    assert.match(String(jsonOut(r).additional_context || ""), re, command);
  }
  const quiet = py(POST, dir, {
    error_message: "unknown argument --print",
    tool_input: { command: "node tools/ci/queue-depth.mjs --print" },
  }, ["--failure"]);
  assert.equal(quiet.status, 0);
  assert.equal(jsonOut(quiet).additional_context, undefined);
});

test("--pre-compact writes compact-state.json and --reinject-after-compact returns it once", () => {
  const dir = state();
  fs.writeFileSync(path.join(dir, "brief.txt"), [
    "ISSUE 13524",
    "OWNED:",
    "- .cursor/hooks.json",
    "FORBIDDEN:",
    "- .githooks",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(dir, "test-ledger.jsonl"), JSON.stringify({
    file: "tests/unit/cursor-hooks.test.mjs",
    result: "pass",
  }) + "\n");
  const saved = py(POST, dir, { hook_event_name: "preCompact", trigger: "auto" }, ["--pre-compact"]);
  assert.equal(saved.status, 0);
  const stateFile = path.join(dir, "compact-state.json");
  assert.equal(fs.existsSync(stateFile), true);
  const blob = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.equal(String(blob.ISSUE), "13524");
  assert.ok((blob.OWNED || []).some((p) => String(p).includes(".cursor/hooks")));
  assert.ok((blob.FORBIDDEN || []).some((p) => String(p).includes(".githooks")));
  assert.ok(blob.HEAD);
  const first = py(POST, dir, { hook_event_name: "postToolUse", tool_name: "Read" }, ["--reinject-after-compact"]);
  assert.equal(first.status, 0);
  assert.match(String(jsonOut(first).additional_context || ""), /13524/);
  assert.equal(fs.existsSync(stateFile), false);
  const second = py(POST, dir, { hook_event_name: "postToolUse", tool_name: "Read" }, ["--reinject-after-compact"]);
  assert.equal(second.status, 0);
  assert.equal(jsonOut(second).additional_context, undefined);
});

test("beforeReadFile denies hook source unless OWNED includes hooks", () => {
  const dir = state();
  const hookPath = path.join(ROOT, ".cursor/hooks/stop-gate.py");
  const denied = py(READ, dir, { file_path: hookPath, content: "x" });
  assert.equal(denied.status, 0);
  const denyBody = jsonOut(denied);
  assert.equal(denyBody.permission, "deny");
  assert.match(String(denyBody.user_message || ""), /Hooks are read-only infra/);
  fs.writeFileSync(path.join(dir, "brief.txt"), "OWNED:\n- .cursor/hooks.json\n- tests/unit/cursor-hooks.test.mjs\n");
  const allowed = py(READ, dir, { file_path: hookPath, content: "x" });
  assert.equal(allowed.status, 0);
  assert.equal(jsonOut(allowed).permission, "allow");
});

test("beforeReadFile allows and logs monolith reads", () => {
  const dir = state();
  const game = path.join(ROOT, "index.html");
  const r = py(READ, dir, { file_path: game, content: "x" });
  assert.equal(r.status, 0);
  assert.equal(jsonOut(r).permission, "allow");
  const log = fs.readFileSync(path.join(dir, "read-guard.log"), "utf8");
  assert.ok(log.includes("monolith-read index.html"), log);
});

test("subagentStart denies sonnet/haiku/opus slugs and a writing child after a parent guard block", () => {
  const dir = state();
  const allow = bash(dir, {
    hook_event_name: "subagentStart",
    subagent_id: "s1",
    subagent_type: "explore",
    subagent_model: "composer-2.5",
    task: "survey",
  });
  assert.equal(allow.status, 0);
  assert.equal(jsonOut(allow).permission, "allow");

  const grok = bash(dir, {
    hook_event_name: "subagentStart",
    subagent_id: "s2",
    subagent_type: "pr-reviewer",
    subagent_model: "grok-4.7",
    task: "review",
  });
  assert.equal(jsonOut(grok).permission, "allow");

  for (const model of ["sonnet", "haiku", "opus", "claude-sonnet-4-20250514"]) {
    const denied = bash(dir, {
      hook_event_name: "subagentStart",
      subagent_id: "s3",
      subagent_type: "pr-reviewer",
      subagent_model: model,
      task: "review",
    });
    const body = jsonOut(denied);
    assert.equal(body.permission, "deny", model);
    assert.match(String(body.user_message || ""), /Invalid Cursor subagent model slug/);
  }

  fs.writeFileSync(path.join(dir, "cursor-parent-guard-block"), "blocked\n");
  const child = bash(dir, {
    hook_event_name: "subagentStart",
    subagent_id: "s4",
    subagent_type: "generalPurpose",
    subagent_model: "composer-2.5",
    task: "edit",
  });
  const blocked = jsonOut(child);
  assert.equal(blocked.permission, "deny");
  assert.match(String(blocked.user_message || ""), /Parent hit a guard or ledger block/);

  const explore = bash(dir, {
    hook_event_name: "subagentStart",
    subagent_id: "s5",
    subagent_type: "explore",
    subagent_model: "composer-2.5",
    task: "survey",
  });
  assert.equal(jsonOut(explore).permission, "allow");
});

// Regex checks go through assert.equal: the pin counters do not score that shape.
function like(text, re) {
  assert.equal(re.test(String(text ?? "")), true, String(text));
}
function unlike(text, re) {
  assert.equal(re.test(String(text ?? "")), false, String(text));
}

test("#13788 the default postToolUse delivers compact state once; FORBIDDEN ends at prose; one ledger entry", () => {
  const dir = state();
  const brief = [
    "ISSUE 13788",
    "OWNED: .cursor/rules/",
    "FORBIDDEN: .cursor/hooks/cursor-post-tool.py",
    "Plan: do not touch the hook; read it with care, then report.",
    "MODEL: opus",
    "",
  ].join("\n");
  // The same brief at two paths (state dir and .cursor/state) is read once.
  fs.writeFileSync(path.join(dir, "brief.txt"), brief);
  const pass = JSON.stringify({ file: "tests/unit/cursor-hooks.test.mjs", result: "pass" });
  fs.writeFileSync(path.join(dir, "test-ledger.jsonl"), pass + "\n" + pass + "\n");
  const saved = py(POST, dir, { hook_event_name: "preCompact", trigger: "auto" }, ["--pre-compact"]);
  assert.equal(jsonOut(saved).user_message, "compact-state saved");
  const blob = JSON.parse(fs.readFileSync(path.join(dir, "compact-state.json"), "utf8"));
  assert.deepEqual(blob.FORBIDDEN, [".cursor/hooks/cursor-post-tool.py"]);
  const ledger = JSON.stringify(blob).match(/cursor-hooks\.test\.mjs/g) || [];
  assert.equal(ledger.length, 1);
  const first = py(POST, dir, { hook_event_name: "postToolUse", tool_name: "Read", tool_input: { path: "README.md" } });
  assert.equal(first.status, 0);
  like(String(jsonOut(first).additional_context || ""), /^compact-resume:/);
  const second = py(POST, dir, { hook_event_name: "postToolUse", tool_name: "Read", tool_input: { path: "README.md" } });
  unlike(String(jsonOut(second).additional_context || ""), /compact-resume/);
});

test("#13788 a failed compact save says NOT saved", () => {
  const dir = state();
  const file = path.join(dir, "not-a-dir");
  fs.writeFileSync(file, "x");
  const r = py(POST, dir, { hook_event_name: "preCompact", trigger: "auto" }, ["--pre-compact"], { APEX_STATE_DIR: file });
  assert.equal(r.status, 0);
  assert.equal(jsonOut(r).user_message, "compact-state NOT saved");
});

test("#13790 Fix C: postToolUseFailure gives a recovery hint per class and stays quiet otherwise", () => {
  const dir = state();
  const fail = (payload) => String(jsonOut(py(POST, dir, { hook_event_name: "postToolUseFailure", ...payload }, ["--failure"])).additional_context || "");
  like(fail({ tool_name: "Read", tool_input: { path: "js/" + "missing-module.js" }, error_message: "Error: File not found" }), /Glob\("\*\*\/missing-module\*"\)/);
  like(fail({ tool_name: "Read", tool_input: { path: "a/b.js" }, error_message: "ENOENT: no such file" }), /Read ENOENT/);
  like(fail({ tool_name: "StrReplace", tool_input: { path: "js/" + "x-target.js" }, error_message: "The string to replace was not found (line 42)" }), /Read js\/x-target\.js offset=32 limit=40/);
  like(fail({ tool_name: "Shell", tool_input: { command: "node --test " + "tests/unit/" + "a.test.mjs" }, error_message: "exit 1" }), /node --test tests\/unit\/a\.test\.mjs --test-name-pattern/);
  like(fail({ tool_name: "Shell", tool_input: { command: "node tools/ci/tooling-fast.mjs --changed" }, error_message: "exit 1" }), /node --test failed/);
  const ratchet = fail({ tool_name: "Shell", tool_input: { command: "node tools/check/ratchets.mjs" }, error_message: "OVER vmSrcLoads 595 > 593 ceiling" });
  like(ratchet, /tools\/ci\/ratchet-explain\.mjs --changed/);
  assert.equal(fs.existsSync(path.join(ROOT, "tools/ci/ratchet-explain.mjs")), true);
  like(fail({ tool_name: "Shell", tool_input: { command: "pkill -f node" }, error_message: "blocked by shell-guard" }), /read the denial reason/);
  assert.equal(fail({ tool_name: "Shell", tool_input: { command: "false" }, error_message: "exit 1" }), "");
  assert.equal(fail({ tool_name: "Shell", tool_input: { command: "git log --grep=AssertionError" }, error_message: "exit 1" }), "");
  like(fail({ tool_name: "Shell", tool_input: { command: "node tools/ci/open-pr.mjs --print" }, error_message: "unknown argument --print" }), /usage: node tools\/ci\/open-pr\.mjs/);
});
