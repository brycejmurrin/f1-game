import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectAgents } from "../scripts/agent-readiness.mjs";

test("unknown snapshots never become unavailable or verified", () => {
  const r = inspectAgents();
  assert.equal(r.routes.nativeTeam, "UNKNOWN"); assert.equal(r.routes.githubHandoff, "UNKNOWN");
  assert.equal(r.external.claude.operations.launch.exposure, "UNKNOWN");
  assert.equal(r.external.cursor.routes.launch, "UNKNOWN");
  assert.equal(r.serviceChecks, "NOT_RUN");
});
test("native and connector routes are detected independently without certifying services", () => {
  const names = ["spawn_agent", "mcp__codex_apps__github_fetch"];
  assert.equal(inspectAgents(names).routes.nativeTeam, "INCOMPLETE", "unqualified unrelated names do not match");
  names.push(...["spawn_agent", "send_message", "followup_task", "list_agents", "interrupt_agent", "wait_agent"].map(n => "collaboration." + n));
  const handoff = ["fetch_issue", "get_pr_info", "fetch_issue_comments", "add_comment_to_issue",
    "add_issue_labels", "update_pull_request"].map(op => "mcp__codex_apps__github_" + op);
  names.push(...handoff);
  const r = inspectAgents(names);
  assert.equal(r.routes.nativeTeam, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.routes.githubHandoff, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.codexCloud.exposure, "NOT_EXPOSED");
  assert.equal(r.serviceChecks, "NOT_RUN");
});
const coreNativeNames = ["spawn_agent", "send_message", "list_agents", "wait_agent"]
  .map(name => "collaboration." + name);
test("the operational native team does not require optional follow-up or interrupt controls", () => {
  const r = inspectAgents(coreNativeNames);
  assert.equal(r.schemaVersion, 2);
  assert.equal(r.routes.nativeTeam, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.deepEqual(r.nativeRequirements.team, ["spawn", "message", "status", "wait"]);
  assert.deepEqual(r.nativeRequirements.optional, ["followup", "interrupt"]);
  for (const control of ["followup", "interrupt"]) assert.equal(r.native[control].exposure, "NOT_EXPOSED");
  assert.equal(r.routes.nativeFollowupControl, "INCOMPLETE");
  assert.equal(r.routes.nativeInterruptControl, "INCOMPLETE");
  assert.equal(r.serviceChecks, "NOT_RUN");
});
test("each core native control is necessary and optional controls cannot fill a missing route", () => {
  for (const missing of coreNativeNames) {
    const r = inspectAgents(coreNativeNames.filter(name => name !== missing).concat(
      "collaboration.followup_task", "collaboration.interrupt_agent"));
    assert.equal(r.routes.nativeTeam, "INCOMPLETE", missing);
    assert.equal(r.routes.nativeFollowupControl, "AVAILABLE_NEEDS_LIVE_TEST");
    assert.equal(r.routes.nativeInterruptControl, "AVAILABLE_NEEDS_LIVE_TEST");
  }
});
test("unqualified aliases, lookalike providers and wrong provider operations stay negative", () => {
  const r = inspectAgents(["spawn_agent", "send_message", "list_agents", "wait_agent",
    "functions.spawn_agent", "functions.list_agents", "functions.wait_agent",
    "mcp__other__create_session", "mcp__claude_lookalike__create_session",
    "mcp__claude_code_remote__create_agent", "mcp__cursor_cloud__create_session",
    "mcp__codex_apps__claude_code_remote_create_session_notes",
    "mcp__codex_apps__cursorish_create_agent", "mcp__codex_apps__create_agent",
    "mcp__codex_apps__f1_cloud_mcp_apex_tools__apex_cursor_agents"]);
  assert.equal(r.routes.nativeTeam, "INCOMPLETE");
  for (const provider of ["claude", "cursor", "codexCloud"]) {
    assert.equal(r.external[provider].exposure, "NOT_EXPOSED");
    assert.equal(r.external[provider].routes.launch, "INCOMPLETE");
  }
});
test("a legacy Claude list operation is discovery only, never an external launch route", () => {
  const r = inspectAgents(["mcp__claude_code_remote__list_sessions"]);
  assert.equal(r.external.claude.exposure, "EXPOSED_UNVERIFIED", "legacy aggregate exposure remains available");
  assert.equal(r.external.claude.operations.status.exposure, "EXPOSED_UNVERIFIED");
  assert.equal(r.external.claude.routes.status, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.claude.operations.launch.exposure, "NOT_EXPOSED");
  assert.equal(r.external.claude.routes.launch, "INCOMPLETE");
  assert.equal(r.external.claude.routes.message, "INCOMPLETE");
});
test("provider-qualified hosted operations remain independent unverified candidates", () => {
  const r = inspectAgents({ tools: [
    { name: "mcp__codex_apps__claude_code_remote_create_session" },
    { name: "mcp__codex_apps__claude_code_remote_list_sessions" },
    { name: "mcp__codex_apps__claude_code_remote_list_events" },
    { name: "mcp__codex_apps__cursor_cloud_send_message" },
    { name: "mcp__codex_apps__cursor_cloud_list_cloud_agents" },
  ] });
  assert.equal(r.external.claude.routes.launch, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.claude.routes.history, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.claude.routes.message, "INCOMPLETE");
  assert.equal(r.external.cursor.routes.message, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.cursor.routes.status, "AVAILABLE_NEEDS_LIVE_TEST");
  assert.equal(r.external.cursor.routes.launch, "INCOMPLETE", "list and message cannot supply launch");
  assert.equal(r.external.codexCloud.exposure, "NOT_EXPOSED");
  assert.equal(r.routes.nativeTeam, "INCOMPLETE");
  assert.equal(r.serviceChecks, "NOT_RUN");
});
test("legacy and hosted Cursor launch names match only that provider's operation", () => {
  for (const name of ["mcp__cursor__create_agent", "mcp__cursor_cloud__create_agent",
    "mcp__codex_apps__cursor_cloud_create_agent"]) {
    const r = inspectAgents([name]);
    assert.equal(r.external.cursor.routes.launch, "AVAILABLE_NEEDS_LIVE_TEST", name);
    assert.deepEqual(r.external.cursor.operations.launch.tools, [name]);
    assert.equal(r.external.cursor.routes.status, "INCOMPLETE");
    assert.equal(r.external.claude.routes.launch, "INCOMPLETE");
    assert.equal(r.serviceChecks, "NOT_RUN");
  }
});
test("a single hosted list or message never advertises launch, including Codex Cloud", () => {
  for (const [provider, name] of [
    ["claude", "mcp__codex_apps__claude_code_remote_list_sessions"],
    ["claude", "mcp__codex_apps__claude_code_remote_send_message"],
    ["cursor", "mcp__cursor_cloud__list_agents"],
    ["cursor", "mcp__codex_apps__cursor_cloud_send_message"],
    ["codexCloud", "mcp__codex_cloud__list_sessions"],
  ]) {
    const r = inspectAgents([name]);
    assert.equal(r.external[provider].exposure, "EXPOSED_UNVERIFIED", name);
    assert.equal(r.external[provider].routes.launch, "INCOMPLETE", name);
    assert.equal(r.serviceChecks, "NOT_RUN");
  }
});
test("branch primitives are outside issue and PR coordination, and read adapters cannot launch", () => {
  const result = inspectAgents([
    "mcp__codex_apps__github_fetch", "mcp__codex_apps__github_create_commit", "mcp__codex_apps__github_update_ref",
    "mcp__codex_apps__f1_cloud_mcp_apex_tools__apex_cursor_agents", "mcp__codex_apps__f1_cloud_mcp_apex_tools__apex_claude_agents",
  ]);
  assert.equal(result.routes.githubHandoff, "INCOMPLETE");
  assert.equal(result.external.readAdapters.cursor.exposure, "EXPOSED_UNVERIFIED");
  assert.equal(result.external.readAdapters.claude.exposure, "EXPOSED_UNVERIFIED");
  assert.equal(result.external.cursor.routes.launch, "INCOMPLETE");
  assert.equal(result.external.claude.routes.launch, "INCOMPLETE");
});
test("--out outside artifacts/ or scratch/ throws and creates nothing", () => {
  const entry = fileURLToPath(new URL("../scripts/agent-readiness.mjs", import.meta.url));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agent-readiness-out-"));
  try {
    const outside = path.join(cwd, "outside");
    fs.mkdirSync(outside); fs.mkdirSync(path.join(cwd, "artifacts"));
    fs.symlinkSync(outside, path.join(cwd, "artifacts", "escape"));
    const run = (out) => spawnSync(process.execPath, [entry, "--out", out], { cwd, encoding: "utf8" });
    for (const out of [path.join(outside, "a.json"), "a.json", "artifacts/escape/a.json", "artifacts/escape/sub/a.json"]) {
      const r = run(out);
      assert.equal(r.status, 1, out); assert.match(r.stderr, /--out/, out); assert.equal(r.stdout, "", out);
    }
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.ok(!fs.existsSync(path.join(cwd, "a.json")));
    const ok = run("scratch/agents/a.json");
    assert.equal(ok.status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, "scratch/agents/a.json"), "utf8")).snapshot, "UNKNOWN");
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});
