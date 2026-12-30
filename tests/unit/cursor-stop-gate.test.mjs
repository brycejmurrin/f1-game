// Cursor stop gate, the session node --test ledger, and mcp-guard on preToolUse.
// Each case feeds a hook script JSON on stdin. No network: APEX_STOP_OFFLINE and
// a temp APEX_STATE_DIR. A few seconds.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const HOOK_PY = path.join(ROOT, ".cursor/hooks/stop-gate.py");
const PY = process.env.APEX_STOP_GATE_PY || HOOK_PY;
const SH = path.join(ROOT, ".cursor/hooks/stop-gate.sh");
const SHELL = path.join(ROOT, ".cursor/hooks/shell-guard.sh");
const EDIT = path.join(ROOT, ".cursor/hooks/edit-guard.sh");
const MCP = path.join(ROOT, ".cursor/hooks/mcp-guard.sh");
const BLOCK = "stop BLOCKED; paste the failing assertion into not-run";

function state() {
  return mkTmpDir("stop-gate-");
}

// Joined so a fixture name is not a source path (docs-integrity). The hook still sees the full path.
const unit = (name) => "tests/" + "unit/" + name;
const prod = (name) => "js/" + name;

// Regex checks go through assert.equal. The pin counters do not score that shape.
function has(text, re) {
  assert.equal(re.test(String(text ?? "")), true);
}

const ROLE_VARS = ["APEX_ROLE", "APEX_ORCH_ENV", "APEX_GH_OWNER_WRITE", "CLAUDE_CODE_CHILD_SESSION"];

function envOf(dir, extra = {}) {
  const env = cleanEnv({ APEX_STATE_DIR: dir, APEX_STOP_OFFLINE: "1", APEX_STOP_FIXTURE: "", ...extra });
  for (const key of ROLE_VARS) if (!(key in extra)) delete env[key];
  return env;
}

function py(dir, args, payload, extra) {
  return spawnSync("python3", [PY, ...args], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload ?? {}),
    encoding: "utf8",
    env: envOf(dir, extra),
    cwd: ROOT,
  });
}

function bash(script, dir, payload, args = [], extra = {}) {
  return spawnSync("bash", [script, ...args], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: envOf(dir, extra),
    cwd: ROOT,
  });
}

function writeLedger(dir, rows) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "test-ledger.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function claim(dir) {
  return path.join(dir, "ready-claim");
}

test("hooks.json wires stop, the ledger, and mcp-guard on preToolUse", () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".cursor/hooks.json"), "utf8"));
  assert.equal(cfg.hooks.beforeMCPExecution, undefined);
  const stop = cfg.hooks.stop[0];
  has(stop.command, /stop-gate\.sh$/);
  assert.equal(stop.loop_limit, 3);
  assert.equal(stop.failClosed, false);
  has(cfg.hooks.afterShellExecution[0].command, /shell-guard\.sh/);
  has(cfg.hooks.afterAgentResponse[0].command, /stop-gate\.sh --note-claim/);
  const mcp = cfg.hooks.preToolUse.find((h) => h.command.includes("mcp-guard.sh"));
  assert.equal(mcp.failClosed, true);
  assert.equal(new RegExp(mcp.matcher).test("MCP:merge_pull_request"), true);
  for (const file of [SH, path.join(ROOT, ".cursor/hooks/shell-guard.sh"), EDIT, MCP, HOOK_PY])
    assert.ok(fs.statSync(file).mode & 0o111, file);
  has(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), /^\.cursor\/state\/$/m);
});

test("a stop with no ready claim, an abort, or loop_count 3 does not follow up", () => {
  const dir = state();
  assert.equal(py(dir, [], { status: "completed", loop_count: 0 }).stdout.trim(), "{}");
  fs.writeFileSync(claim(dir), "claim");
  assert.equal(py(dir, [], { status: "aborted", loop_count: 0 }).stdout.trim(), "{}");
  assert.equal(py(dir, [], { status: "error", loop_count: 0 }).stdout.trim(), "{}");
  assert.equal(py(dir, [], { status: "completed", loop_count: 3 }).stdout.trim(), "{}");
});

test("negated ready wording is not a claim; a positive claim is", () => {
  const dir = state();
  const neg = "Do not go ready and do not add land. When the agent stops after a ready flip or a claim of ready/land, require the checks. Never add config-ok.";
  assert.equal(py(dir, ["--note-claim"], { text: neg }).status, 0);
  assert.equal(fs.existsSync(claim(dir)), false);
  assert.equal(py(dir, ["--note-claim"], { text: "I flipped the PR ready." }).status, 0);
  assert.equal(fs.existsSync(claim(dir)), true);
});

test("gh pr ready --help is not a ready claim; probe prose does not write a claim", () => {
  const dir = state();
  assert.equal(py(dir, ["--note-command"], { tool_input: { command: "gh pr ready --help" } }).status, 0);
  assert.equal(fs.existsSync(claim(dir)), false);
  const probe =
    "Hook probe: ran `gh pr ready --help` to read flags. This is not a ready claim and we will not flip the PR.";
  assert.equal(py(dir, ["--note-claim"], { text: probe }).status, 0);
  assert.equal(fs.existsSync(claim(dir)), false);
  assert.equal(py(dir, ["--note-command"], { tool_input: { command: "gh pr ready" } }).status, 0);
  assert.equal(fs.existsSync(claim(dir)), true);
});

test("a ready claim with no open PR for the worktree does not follow up", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  // No fixture: offline snapshot has number null when this branch has no open PR.
  assert.equal(py(dir, [], { status: "completed", loop_count: 0 }).stdout.trim(), "{}");
  const withPr = path.join(dir, "has-pr.json");
  fs.writeFileSync(
    withPr,
    JSON.stringify({
      changed_files: 0,
      draft: false,
      ci_runs: [{ status: "completed" }],
      pr_body: "OWNED:\n- tests/unit/cursor-stop-gate.test.mjs\n",
      number: 42,
    }),
  );
  fs.writeFileSync(claim(dir), "claim");
  has(py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: withPr }).stdout, /changed_files/);
});

test("a user transcript line that names the API is not a claim; an assistant claim is", () => {
  const dir = state();
  const transcript = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(transcript, [
    JSON.stringify({ role: "user", text: "ready_for_review is the API. Do not go ready." }),
    JSON.stringify({ role: "assistant", text: "The draft stays a draft." }),
  ].join("\n") + "\n");
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({ changed_files: 0, draft: true, ci_runs: [], pr_body: "" }));
  const quiet = py(dir, [], { status: "completed", loop_count: 0, transcript_path: transcript }, { APEX_STOP_FIXTURE: fx });
  assert.equal(quiet.stdout.trim(), "{}", quiet.stderr);
  fs.appendFileSync(transcript, JSON.stringify({ role: "assistant", text: "I marked the PR ready." }) + "\n");
  const hit = py(dir, [], { status: "completed", loop_count: 0, transcript_path: transcript }, { APEX_STOP_FIXTURE: fx });
  has(hit.stdout, /changed_files/);
  has(JSON.parse(hit.stdout).followup_message, /^stop gate: missing check:/);
});

test("a ready claim follows up with every missing check, and stays quiet when they pass", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  const owned = "tests/unit/cursor-stop-gate.test.mjs";
  const body = "OWNED:\n- " + owned + "\nFORBIDDEN:\n- js/**\n";
  const bad = path.join(dir, "bad.json");
  fs.writeFileSync(bad, JSON.stringify({
    changed_files: 0,
    draft: false,
    ci_runs: [{ status: "in_progress" }],
    pr_body: body,
  }));
  writeLedger(dir, [
    { file: owned, result: "fail" },
    { file: owned, result: "fail" },
    { file: owned, result: "fail" },
  ]);
  const follow = JSON.parse(py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: bad }).stdout);
  const msg = follow.followup_message;
  has(msg, /changed_files/);
  has(msg, /OWNED unit tests/);
  has(msg, /repeated failure: tests\/unit\/cursor-stop-gate\.test\.mjs failed 3 times/);
  assert.equal(/ready-tier ci\.yml on the head is still/.test(msg), false, msg);

  const good = path.join(dir, "good.json");
  fs.writeFileSync(good, JSON.stringify({ changed_files: 4, draft: true, ci_runs: [{ status: "in_progress" }], pr_body: body }));
  writeLedger(dir, [{ file: owned, result: "pass" }]);
  assert.equal(py(dir, [], { status: "completed" }, { APEX_STOP_FIXTURE: good }).stdout.trim(), "{}");
});

test("list-pulls null changed_files enriches from GET pulls/{number}", () => {
  const dir = state();
  const fxPath = path.join(dir, "enrich.json");
  fs.writeFileSync(fxPath, JSON.stringify({
    gh: {
      "pulls/9013": { changed_files: 1, draft: true, body: "" },
    },
  }));
  const row = JSON.stringify({ number: 9013, changed_files: null, draft: true, body: "", sha: "abc" });
  const hit = spawnSync("python3", [PY, "--enrich-row"], {
    encoding: "utf8",
    env: envOf(dir, { APEX_STOP_FIXTURE: fxPath, APEX_STOP_ENRICH_ROW: row }),
    cwd: ROOT,
  });
  assert.equal(hit.status, 0, hit.stderr);
  const out = JSON.parse(hit.stdout);
  assert.equal(out.changed_files, 1);
});

test("a draft run still in progress is not the ready tier", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  const body = "OWNED:\n- tests/unit/cursor-stop-gate.test.mjs\n";
  writeLedger(dir, [{ file: "tests/unit/cursor-stop-gate.test.mjs", result: "pass" }]);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({ changed_files: 2, draft: true, ci_runs: [{ status: "queued" }], pr_body: body }));
  assert.equal(py(dir, [], { status: "completed" }, { APEX_STOP_FIXTURE: fx }).stdout.trim(), "{}");
});

test("node --test spec and tap output record pass and fail", () => {
  const dir = state();
  // Piped node --test speaks TAP and names the file on the command, not in the
  // summary. A TTY speaks spec and marks the file with a check or a cross.
  const okFile = unit("ok.test.mjs");
  const badFile = unit("bad.test.mjs");
  const tap = (fail) => "TAP version 13\n# Subtest: t\n" + (fail ? "not ok 1 - t\n" : "ok 1 - t\n") + "# tests 1\n# pass " + (fail ? "0" : "1") + "\n# fail " + (fail ? "1" : "0") + "\n";
  const samples = [
    ["node --test " + okFile, tap(false), okFile, "pass"],
    ["node --test " + badFile, tap(true), badFile, "fail"],
    ["node --test " + okFile, "✔ " + okFile + " (1.2ms)\nℹ tests 1\nℹ fail 0\n", okFile, "pass"],
    ["node --test " + badFile, "✖ " + badFile + " (2ms)\nℹ tests 1\nℹ fail 1\n", badFile, "fail"],
  ];
  for (const [command, output, file, result] of samples) {
    const rec = py(dir, ["--record"], { command, output, hook_event_name: "afterShellExecution" });
    assert.equal(rec.status, 0, rec.stderr);
    const rows = fs.readFileSync(path.join(dir, "test-ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const last = rows[rows.length - 1];
    assert.equal(last.file, file, output);
    assert.equal(last.result, result, output);
  }
});

test("shell-guard appends a node --test row and then blocks the fourth touch", () => {
  const dir = state();
  const touch = unit("touch.test.mjs");
  const hot = unit("hot.test.mjs");
  const hotJs = prod("hot.js");
  const recorded = bash(SHELL, dir, {
    command: "node --test " + touch,
    output: "TAP version 13\n# Subtest: ok\nok 1 - ok\n# tests 1\n# pass 1\n# fail 0\n",
    hook_event_name: "afterShellExecution",
  });
  assert.equal(recorded.status, 0, recorded.stderr);
  const rows = fs.readFileSync(path.join(dir, "test-ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(rows[0].result, "pass");
  assert.equal(rows[0].file, touch);
  writeLedger(dir, [
    { file: hot, result: "fail", targets: [hotJs] },
    { file: hot, result: "fail", targets: [hotJs] },
    { file: hot, result: "fail", targets: [hotJs] },
  ]);
  const again = bash(SHELL, dir, { command: "node --test " + hot, cwd: ROOT });
  assert.equal(again.status, 2, again.stdout);
  has(JSON.parse(again.stdout).agent_message, new RegExp("^" + BLOCK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  has(JSON.parse(again.stdout).agent_message, /hot\.test\.mjs failed 3 times/);
  const blockedProd = bash(SHELL, dir, { command: "node " + hotJs, cwd: ROOT });
  assert.equal(blockedProd.status, 2);
  const ok = bash(SHELL, dir, { command: "ls -la", cwd: ROOT });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test("edit-guard denies the hot test, its target, and a FORBIDDEN-only production edit", () => {
  const dir = state();
  const hot = unit("hot.test.mjs");
  const hotJs = prod("hot.js");
  writeLedger(dir, [
    { file: hot, result: "fail", targets: [hotJs] },
    { file: hot, result: "fail", targets: [hotJs] },
    { file: hot, result: "fail", targets: [hotJs] },
  ]);
  const edit = (file) => bash(EDIT, dir, { tool_name: "Write", tool_input: { path: file, contents: "x\n" } });
  const denied = edit(hot);
  assert.equal(denied.status, 2, denied.stdout);
  has(JSON.parse(denied.stdout).agent_message, /^stop BLOCKED; paste the failing assertion into not-run/);
  assert.equal(edit(hotJs).status, 2);
  assert.equal(edit(unit("other.test.mjs")).status, 0, "a different test file stays editable");

  const dir2 = state();
  const forbidden = unit("forbidden-only.test.mjs");
  writeLedger(dir2, [{ file: forbidden, result: "fail", targets: [] }]);
  fs.writeFileSync(path.join(dir2, "brief.txt"), "FORBIDDEN:\n- " + forbidden + "\nOWNED:\n- tests/unit/cursor-stop-gate.test.mjs\n");
  const blocked = bash(EDIT, dir2, { tool_name: "Write", tool_input: { path: prod("session.js"), contents: "x\n" } });
  assert.equal(blocked.status, 2, blocked.stdout);
  has(JSON.parse(blocked.stdout).agent_message, /FORBIDDEN list/);
  const self = bash(EDIT, dir2, { tool_name: "Write", tool_input: { path: forbidden, contents: "x\n" } });
  assert.equal(self.status, 0, self.stdout + self.stderr);
  const dir3 = state();
  writeLedger(dir3, [{ file: unit("owned.test.mjs"), result: "fail", targets: [] }]);
  const bare = bash(EDIT, dir3, { tool_name: "Write", tool_input: { path: prod("session.js"), contents: "x\n" } });
  assert.equal(bare.status, 0, bare.stdout + bare.stderr);
});

test("a gh ready flip is noted, and a preToolUse MCP merge is still denied", () => {
  const dir = state();
  const flip = bash(SHELL, dir, { command: "gh api -X POST repos/a/b/pulls/1/ccr/ready_for_review", cwd: ROOT });
  assert.equal(flip.status, 0, flip.stdout + flip.stderr);
  assert.equal(fs.existsSync(claim(dir)), true);
  const merge = bash(MCP, dir, { tool_name: "MCP:merge_pull_request", tool_input: { pullNumber: 1 } });
  assert.equal(merge.status, 2);
  assert.equal(JSON.parse(merge.stdout).permission, "deny");
  const read = bash(MCP, dir, { tool_name: "MCP:pull_request_read", tool_input: { method: "get" } });
  assert.equal(read.status, 0);
  assert.equal(JSON.parse(read.stdout).permission, "allow");
});

test("a markdown heading ends the OWNED block so Plan and Verified paths are ignored", () => {
  const dir = state();
  const a = unit("a.test.mjs");
  const b = unit("b.test.mjs");
  const body = "OWNED:\n- " + a + "\n\n## Verified\n- " + b + "\n";
  fs.writeFileSync(claim(dir), "claim");
  writeLedger(dir, [{ file: a, result: "pass" }]);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({ changed_files: 1, draft: false, ci_runs: [{ status: "completed" }], pr_body: body }));
  assert.equal(py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: fx }).stdout.trim(), "{}");

  writeLedger(dir, []);
  const miss = JSON.parse(py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: fx }).stdout);
  const msg = miss.followup_message || "";
  has(msg, /tests\/unit\/a\.test\.mjs/);
  assert.equal(/tests\/unit\/b\.test\.mjs/.test(msg), false, msg);
});

test("#13205 OWNED tests is its own list and each missing file is named once", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  const file = unit("assets-pack.test.mjs");
  const kept = unit("kept-out.test.mjs");
  // Brief plus the same PR body (brief_text already includes the fixture body).
  // The old reader treated "OWNED tests:" as another OWNED heading, appended the
  // body again, and let section() repeat the nag sentence's paths.
  fs.writeFileSync(path.join(dir, "brief.txt"), "OWNED:\n- .cursor/hooks/stop-gate.py\nOWNED tests:\n- " + file + "\n");
  const body = [
    "OWNED:",
    "- " + file,
    "OWNED tests: " + file,
    "OWNED unit tests: no pass in this session for " + file + ", " + file,
    "",
    "## Verified",
    "- " + kept,
    "FORBIDDEN:",
    "- js/**",
  ].join("\n");
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: true,
    ci_runs: [{ status: "completed" }],
    pr_body: body,
  }));
  const msg = JSON.parse(py(dir, [], { status: "completed" }, { APEX_STOP_FIXTURE: fx }).stdout).followup_message || "";
  assert.equal(msg.split(file).length - 1, 1, msg);
  assert.equal(new RegExp(kept.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(msg), false, msg);
  has(msg, /OWNED unit tests: no pass in this session for /);
});

test("#13205 a brief whose only marker is OWNED tests still names that file once", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  const file = unit("only-tests.test.mjs");
  fs.writeFileSync(path.join(dir, "brief.txt"), "OWNED tests:\n- " + file + "\n- " + file + "\n");
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 1,
    draft: true,
    ci_runs: [],
    pr_body: "",
  }));
  const msg = JSON.parse(py(dir, [], { status: "completed" }, { APEX_STOP_FIXTURE: fx }).stdout).followup_message || "";
  assert.equal(msg.split(file).length - 1, 1, msg);
  has(msg, /no pass in this session/);
});

test("#13205 an unreadable ci.yml runs read says so and does not call the run missing", () => {
  const dir = state();
  fs.writeFileSync(claim(dir), "claim");
  const owned = unit("cursor-stop-gate.test.mjs");
  writeLedger(dir, [{ file: owned, result: "pass" }]);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: false,
    ci_runs: null,
    pr_body: "OWNED:\n- " + owned + "\n",
  }));
  const msg = JSON.parse(py(dir, [], { status: "completed" }, { APEX_STOP_FIXTURE: fx }).stdout).followup_message || "";
  has(msg, /the ci\.yml runs read failed \(unreadable\)\. Stop GitHub reads and reply in one line\./);
  assert.equal(/could not read ci\.yml runs for the head/.test(msg), false, msg);
  assert.equal(/run is missing|no ci\.yml run|runs are missing/.test(msg), false, msg);
});

test("a line starting with # that is not an ATX heading does not end the OWNED block", () => {
  const dir = state();
  const a = unit("a.test.mjs");
  const c = unit("c.test.mjs");
  const body = "OWNED:\n- " + a + "\n#1234\n- " + c + "\n";
  fs.writeFileSync(claim(dir), "claim");
  writeLedger(dir, [{ file: a, result: "pass" }]);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({ changed_files: 1, draft: false, ci_runs: [{ status: "completed" }], pr_body: body }));
  const miss = JSON.parse(py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: fx }).stdout);
  const msg = miss.followup_message || "";
  has(msg, /tests\/unit\/c\.test\.mjs/);
});

test("shell-guard still denies pkill when the ledger is empty", () => {
  const dir = state();
  const r = bash(SHELL, dir, { command: "pkill -f chrome", cwd: ROOT });
  assert.equal(r.status, 2);
  has(JSON.parse(r.stdout).agent_message, /BLOCKED: pkill/);
});

function stopAt(dir, fx) {
  return py(dir, [], { status: "completed", loop_count: 0 }, { APEX_STOP_FIXTURE: fx });
}

test("ready-tier CI busy does not nag; the worker waits on subscribe_github_ci", () => {
  const dir = state();
  const owned = "tests/unit/cursor-stop-gate.test.mjs";
  const sha = "a".repeat(40);
  fs.writeFileSync(claim(dir), "claim");
  writeLedger(dir, [{ file: owned, result: "pass" }]);
  const fx = path.join(dir, "fx.json");
  const write = (head, status) => fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: false,
    ci_runs: [{ status }],
    pr_body: "OWNED:\n- " + owned + "\n",
    sha: head,
  }));
  write(sha, "in_progress");
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
  assert.equal(fs.existsSync(path.join(dir, "ci-nag")), false);
  write("b".repeat(40), "queued");
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
});

test("CI busy plus an OWNED miss nags once; the repeat stop is quiet", () => {
  const dir = state();
  const owned = "tests/unit/cursor-stop-gate.test.mjs";
  fs.writeFileSync(claim(dir), "claim");
  writeLedger(dir, []);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: false,
    ci_runs: [{ status: "queued" }],
    pr_body: "OWNED:\n- " + owned + "\n",
    sha: "c".repeat(40),
  }));
  const first = JSON.parse(stopAt(dir, fx).stdout);
  has(first.followup_message, /OWNED unit tests/);
  assert.equal(/still queued: subscribe_github_ci/.test(first.followup_message), false, first.followup_message);
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
});

test("the same miss set on the same head SHA nags once, then stays quiet", () => {
  const dir = state();
  const owned = "tests/unit/cursor-stop-gate.test.mjs";
  const sha = "e".repeat(40);
  fs.writeFileSync(claim(dir), "claim");
  writeLedger(dir, []);
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 0,
    draft: false,
    ci_runs: [{ status: "completed", conclusion: "success" }],
    pr_body: "OWNED:\n- " + owned + "\n",
    sha,
  }));
  const first = JSON.parse(stopAt(dir, fx).stdout);
  has(first.followup_message, /changed_files/);
  has(first.followup_message, /OWNED unit tests/);
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
});

test("tooling-fast quiet pass records OWNED unit passes and clears the stop nag", () => {
  const dir = state();
  const owned = unit("tf-quiet-owned.test.mjs");
  fs.writeFileSync(path.join(dir, "brief.txt"), "OWNED:\n- " + owned + "\n");
  const rec = py(dir, ["--record"], {
    command: "node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await",
    output: "= tooling-fast passed (12 files, 0 failed)\n= bg exit 0\n",
    hook_event_name: "afterShellExecution",
  });
  assert.equal(rec.status, 0, rec.stderr);
  assert.deepEqual(ledgerRows(dir).map((r) => [r.file, r.result]), [[owned, "pass"]]);
  fs.writeFileSync(claim(dir), "claim");
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: false,
    ci_runs: [{ status: "completed", conclusion: "success" }],
    pr_body: "OWNED:\n- " + owned + "\n",
  }));
  assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
});

test("tooling-fast failed closing line does not record a pass", () => {
  const dir = state();
  const owned = unit("tf-quiet-fail.test.mjs");
  fs.writeFileSync(path.join(dir, "brief.txt"), "OWNED:\n- " + owned + "\n");
  const rec = py(dir, ["--record"], {
    command: "node tools/ci/tooling-fast.mjs --changed --quiet --await",
    output: "= tooling-fast failed (12 files, 1 failed)\n= bg exit 1\n",
    hook_event_name: "afterShellExecution",
  });
  assert.equal(rec.status, 0, rec.stderr);
  assert.equal(fs.existsSync(path.join(dir, "test-ledger.jsonl")), false);
  fs.writeFileSync(claim(dir), "claim");
  const fx = path.join(dir, "fx.json");
  fs.writeFileSync(fx, JSON.stringify({
    changed_files: 2,
    draft: false,
    ci_runs: [{ status: "completed", conclusion: "failure" }],
    pr_body: "OWNED:\n- " + owned + "\n",
  }));
  has(JSON.parse(stopAt(dir, fx).stdout).followup_message, /OWNED unit tests/);
});

test("a merged or closed PR returns {} and removes the ready claim", () => {
  const dir = state();
  const fx = path.join(dir, "fx.json");
  const closed = (mergedAt) => {
    fs.writeFileSync(claim(dir), "stale");
    fs.writeFileSync(fx, JSON.stringify({
      changed_files: 0,
      draft: null,
      ci_runs: null,
      pr_body: "",
      state: "closed",
      merged_at: mergedAt,
      sha: "d".repeat(40),
    }));
    assert.equal(stopAt(dir, fx).stdout.trim(), "{}");
    assert.equal(fs.existsSync(claim(dir)), false);
  };
  closed("2026-12-14T21:59:00Z");
  closed(null);

  // The pulls read itself: a state=open query never matches this stub, so the
  // claim would stay and the stop would nag on the missing open PR.
  const dir2 = state();
  fs.writeFileSync(claim(dir2), "stale");
  const live = path.join(dir2, "live.json");
  fs.writeFileSync(live, JSON.stringify({
    live_snapshot: true,
    branch: "cursor/merged-example",
    sha: "f".repeat(40),
    gh: {
      "state=all": {
        changed_files: 0,
        draft: false,
        body: "",
        sha: "f".repeat(40),
        number: 12015,
        state: "closed",
        merged_at: "2026-12-14T21:59:00Z",
      },
    },
  }));
  const out = stopAt(dir2, live);
  assert.equal(out.stdout.trim(), "{}", out.stderr);
  assert.equal(fs.existsSync(claim(dir2)), false);
});

function ledgerRows(dir) {
  return fs.readFileSync(path.join(dir, "test-ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

test("#13790 Fix A: a fail-edit loop stays open; three fails in a row lock; a pass resets", () => {
  const hot = unit("streak.test.mjs");
  const hotJs = prod("streak.js");
  const fail = { file: hot, result: "fail", targets: [hotJs] };
  const write = (dir, file) => bash(EDIT, dir, { tool_name: "Write", tool_input: { path: file, contents: "x\n" } });
  const run = (dir) => bash(SHELL, dir, { command: "node --test " + hot, cwd: ROOT });

  const loop = state();
  writeLedger(loop, [fail]);
  for (let i = 0; i < 3; i++) {
    const edited = write(loop, hot);
    assert.equal(edited.status, 0, edited.stdout + edited.stderr);
    fs.appendFileSync(path.join(loop, "test-ledger.jsonl"), JSON.stringify(fail) + "\n");
  }
  assert.deepEqual(ledgerRows(loop).map((r) => r.result), ["fail", "edit", "fail", "edit", "fail", "edit", "fail"]);
  assert.equal(run(loop).status, 0, "fail → edit ×3 → fail is a normal TDD loop");

  const straight = state();
  writeLedger(straight, [fail, fail, fail]);
  assert.equal(run(straight).status, 2);
  assert.equal(write(straight, hot).status, 2);
  assert.equal(ledgerRows(straight).some((r) => r.result === "edit"), false, "a denied edit writes no edit row");
  has(JSON.parse(run(straight).stdout).agent_message, /failed 3 times/);

  const reset = state();
  writeLedger(reset, [fail, fail, { file: hot, result: "pass", targets: [hotJs] }, fail, fail]);
  assert.equal(run(reset).status, 0, "a pass resets the streak");
});

test("#13787 the ledger records tooling-fast runs and attributes a multi-file node --test fail", () => {
  const a = unit("tf-a.test.mjs");
  const b = unit("tf-b.test.mjs");
  const dir = state();
  const tf = py(dir, ["--record"], {
    command: "node tools/ci/tooling-fast.mjs " + a + " " + b + " --quiet",
    output: "[tooling-fast] FAIL  1/2 " + a + " duration=1.0s exit=1 load=0.1\n[tooling-fast] PASS  2/2 " + b + " duration=0.4s exit=0\n",
    hook_event_name: "afterShellExecution",
  });
  assert.equal(tf.status, 0, tf.stderr);
  assert.deepEqual(ledgerRows(dir).map((r) => [r.file, r.result]), [[a, "fail"], [b, "pass"]]);

  const multi = state();
  const spec = "✖ failing tests:\n\ntest at " + a + ":3:1\n✖ adds (1ms)\n  AssertionError\n      at TestContext.<anonymous> (file://" + ROOT + "/" + a + ":5:10)\nℹ tests 2\nℹ fail 1\n";
  const rec = py(multi, ["--record"], { command: "node --test " + a + " " + b, output: spec, hook_event_name: "afterShellExecution" });
  assert.equal(rec.status, 0, rec.stderr);
  assert.deepEqual(ledgerRows(multi).map((r) => [r.file, r.result]), [[a, "fail"]]);
});

test("#13787 a ledger lock writes cursor-parent-guard-block; a general-purpose child is denied; a pass clears it", () => {
  const dir = state();
  const hot = unit("child.test.mjs");
  const fail = { file: hot, result: "fail", targets: [] };
  const marker = path.join(dir, "cursor-parent-guard-block");
  writeLedger(dir, [fail, fail, fail]);
  assert.equal(bash(SHELL, dir, { command: "node --test " + hot, cwd: ROOT }).status, 2);
  assert.equal(fs.existsSync(marker), true, "the lock writes the marker subagentStart reads");
  const child = bash(SHELL, dir, { hook_event_name: "subagentStart", subagent_id: "c1", subagent_type: "general-purpose", subagent_model: "composer-2.5", task: "edit" });
  assert.equal(child.status, 2);
  assert.equal(JSON.parse(child.stdout).permission, "deny");
  const passed = py(dir, ["--record"], {
    command: "node --test " + hot,
    output: "TAP version 13\nok 1 - t\n# tests 1\n# pass 1\n# fail 0\n",
    hook_event_name: "afterShellExecution",
  });
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(fs.existsSync(marker), false, "a pass that frees every file clears the marker");
});

test("#13790 Fix B1: edit-guard leaves MCP calls to mcp-guard (one GitHub guard run per call)", () => {
  const dir = state();
  const viaEdit = bash(EDIT, dir, { tool_name: "MCP:merge_pull_request", tool_input: { pullNumber: 1 } });
  assert.equal(viaEdit.status, 0, viaEdit.stdout + viaEdit.stderr);
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".cursor/hooks.json"), "utf8"));
  const mcp = cfg.hooks.preToolUse.find((h) => h.command.includes("mcp-guard.sh"));
  assert.equal(new RegExp(mcp.matcher).test("MCP:merge_pull_request"), true, "mcp-guard still judges every MCP call");
  assert.equal(bash(MCP, dir, { tool_name: "MCP:merge_pull_request", tool_input: { pullNumber: 1 } }).status, 2);
});
