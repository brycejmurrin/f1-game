// apex-tools-mcp-agents.test.mjs — apex-tools MCP (local CLI wrap): the vendor-read wraps apex_claude_agents and apex_cursor_agents.
// APEX_MCP_MOCK=1 / dryRun only — no Chromium, no network. One of eight files split from the
// original apex-tools-mcp.test.mjs (T1-16, #3043); shared fixtures: tests/helpers/apex-tools-mcp.mjs.
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import Ajv from "ajv";
import { ROOT, MCP, rpc, callCli, mkOutsideTemp } from "../helpers/apex-tools-mcp.mjs";
import { controlGrok } from "../../tools/mcp/apex-grok-control.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { providers, readHarnessSessions } from "../../tools/mcp/apex-harness-sessions.mjs";
import { readHarnessIssue } from "../../tools/mcp/apex-harness-issue.mjs";
import { readCodexSession } from "../../tools/mcp/apex-harness-codex.mjs";
import { createClaudeTools } from "../../tools/mcp/apex-claude-agents.mjs";
import { createClaudeApproval, createHarnessApproval, submitClaudeApproval } from "../../tools/mcp/apex-claude-auth.mjs";
import { gitIn, initRepo } from "../helpers/git-fixture-env.mjs";
import { controlClaudeCloud } from "../../tools/mcp/apex-claude-cloud-control.mjs";
import { controlCursor } from "../../tools/mcp/apex-cursor-control.mjs";
// The full listing (CLI list-tools) keeps every hint and measured outputSchema; the compact tools/list drops
// default-valued hints and every outputSchema (#11184).
const fullTool = (name) => JSON.parse(spawnSync(process.execPath, [MCP, "list-tools"], { encoding: "utf8", cwd: ROOT }).stdout)
  .find((t) => t.name === name);

test("Claude Code cloud control scopes launch and queued messages to the dedicated CLI profile", async (t) => {
  const base = mkOutsideTemp("apex-claude-cloud-");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "checkout");
  const stored = path.join(base, "published.git");
  const profile = fs.mkdirSync(path.join(base, "profile"), { mode: 0o700, recursive: true });
  const remote = "https://github.com/brycejmurrin/f1-game.git";
  fs.mkdirSync(root);
  fs.mkdirSync(stored);
  const git = initRepo(root, { branch: "main" });
  gitIn(stored)("init", "-q", "--bare");
  git("remote", "add", "origin", remote);
  git("config", `url.${stored}.insteadOf`, remote);
  git("commit", "-q", "--allow-empty", "-m", "Published fixture");
  git("push", "-q", "-u", "origin", "main");
  const sessionId = "session_fixture";
  const approvedId = "cse_adopted";
  const env = {
    APEX_CLAUDE_CLOUD_PROFILE_DIR: profile, APEX_CLAUDE_CLOUD_ALLOWED_SESSIONS: approvedId,
    ANTHROPIC_API_KEY: "api-key-fixture", CLAUDE_CODE_OAUTH_TOKEN: "oauth-fixture",
  };
  const calls = [];
  let identity = { loggedIn: true, authMethod: "claude.ai" };
  let wrongReceipt = false;
  let launchTimedOut = false;
  let messageStarted = true;
  const send = (args, extra = {}) => controlClaudeCloud(args, { root, env, ...extra, run: async (argv, opts) => {
    calls.push({ argv, ...opts });
    assert.equal(opts.env.CLAUDE_CONFIG_DIR, profile);
    assert.equal(opts.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(opts.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    if (argv[0] === "auth") return { exit: 0, stdout: JSON.stringify(identity) };
    if (opts.executable === "script") return launchTimedOut ? {
      error: "timeout", started: true, stdout: "View: https://claude.ai/code/session_pending\n",
    } : {
      exit: 0, stdout: `Created cloud session: Fixture\nView: https://claude.ai/code/${sessionId}?from=cli\n`,
    };
    if (!messageStarted) return { error: "cli_unavailable", started: false };
    return { exit: 0, stdout: JSON.stringify({ ok: true, session_id: wrongReceipt ? "session_wrong" : argv.at(-1) }) };
  } });

  const prompt = 'Apex fixture "; $(unexpected)\nsecond line';
  assert.equal((await send({ operation: "start", prompt, dryRun: true }, { env: {} })).dryRun, true);
  assert.equal((await send({ operation: "start", prompt: "https://github.com/brycejmurrin/f1-game/issues/8679 Review this issue.", dryRun: true })).dryRun, true);
  assert.equal((await send({ operation: "start", prompt: sessionId })).error, "bad_args");
  assert.equal((await send({ operation: "start", prompt: `https://claude.ai/code/${sessionId}` })).error, "bad_args");
  assert.equal((await send({ operation: "followup", sessionId, prompt })).error, "session_out_of_scope");
  assert.equal(calls.length, 0);
  identity = { loggedIn: true, authMethod: "oauth_token" };
  assert.equal((await send({ operation: "followup", sessionId: approvedId, prompt })).error, "profile_auth_required");
  identity = { loggedIn: true, authMethod: "claude.ai" };
  const started = await send({ operation: "start", prompt });
  assert.equal(started.sessionId, sessionId);
  assert.equal(started.branch, "main");
  assert.equal(calls.at(-1).executable, "script");
  assert.equal(calls.at(-1).env.APEX_CLAUDE_PTY_PROMPT, prompt);
  assert.ok(calls.at(-1).argv.every((arg) => !arg.includes(prompt)));
  const page = await send({ operation: "list", limit: 1 });
  assert.deepEqual(page.items.map(({ id, referenceSource }) => [id, referenceSource]), [[approvedId, "operator_adopted"]]);
  assert.ok(page.nextCursor);
  const last = await send({ operation: "list", cursor: page.nextCursor, limit: 1 });
  assert.deepEqual(last.items.map(({ id, referenceSource }) => [id, referenceSource]), [[sessionId, "tool_launch"]]);
  assert.equal(last.nextCursor, null);
  assert.equal((await send({ operation: "verify", sessionId: `https://claude.ai/code/${sessionId}` })).registration, "registered");
  assert.equal((await send({ operation: "followup", sessionId: `https://claude.ai/code/${sessionId}`, prompt })).delivery, "queued");
  assert.equal(calls.at(-1).input, prompt);
  assert.deepEqual(calls.at(-1).argv.slice(-5), ["--print", "--output-format", "json", "--cloud", sessionId]);
  wrongReceipt = true;
  assert.equal((await send({ operation: "steer", sessionId, prompt })).error, "outcome_unknown");
  messageStarted = false;
  const unsubmitted = await send({ operation: "followup", sessionId, prompt });
  assert.equal(unsubmitted.error, "cli_unavailable");
  assert.equal(unsubmitted.submission, "not_started");
  launchTimedOut = true;
  const pending = await send({ operation: "start", prompt });
  assert.equal(pending.error, "outcome_unknown");
  assert.equal(pending.submission, "unknown");
  assert.equal(pending.sessionId, "session_pending");
  assert.deepEqual(pending.next, { operation: "verify", sessionId: "session_pending" });
  assert.equal((await send(pending.next)).registration, "unverified");
  assert.equal((await send({ operation: "followup", sessionId: pending.sessionId, prompt })).error, "session_out_of_scope");
  assert.equal((await controlClaudeCloud({ operation: "list", cursor: page.nextCursor }, { root,
    env: { ...env, APEX_CLAUDE_CLOUD_ALLOWED_SESSIONS: `${approvedId},cse_new` } })).error, "stale_cursor");
  fs.writeFileSync(path.join(root, "local-only.txt"), "private local changes");
  assert.equal((await send({ operation: "start", prompt })).error, "checkout_not_ready");
  assert.equal(calls.filter(({ executable }) => executable === "script").length, 2);
});

const AID = "bc-11111111-2222-3333-4444-555555555555";
test("Grok control scopes provider mutations and retains ambiguous launches", async (t) => {
  const root = mkOutsideTemp("apex-grok-control-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = "https://github.com/brycejmurrin/f1-game";
  initRepo(root)("remote", "add", "origin", repo);
  const environmentId = "11111111-2222-3333-4444-555555555555";
  const rid = "run-12345678-2222-3333-4444-555555555555";
  const env = { APEX_GROK_WRITE_API_KEY: "fixture-key", APEX_GROK_ENVIRONMENT_ID: environmentId, APEX_GROK_CONTROL_STATE_DIR: root };
  const routes = [];
  let agent;
  let foreign = false;
  let mixed = false;
  let breakLaunch = false;
  let providerFailure;
  const fetchImpl = async (url, { method, body }) => {
    routes.push(`${method} ${url.pathname}`);
    if (providerFailure && (providerFailure[2] ?? "POST") === method) {
      const [status, code] = providerFailure;
      return Response.json({ error: { code, message: "private provider result" } }, { status, headers: { "Retry-After": "30" } });
    }
    if (url.pathname.startsWith("/v1/environments/")) {
      const repos = [{ url: repo }, ...(mixed ? [{ url: "https://github.com/other/repo" }] : [])];
      return Response.json({ id: environmentId, repos });
    }
    if (method === "POST" && url.pathname === "/v1/agents") {
      const data = JSON.parse(body);
      assert.deepEqual(data.env, { id: environmentId, type: "cloud" });
      assert.equal(data.model.id, "grok-4.7");
      assert.equal(data.autoCreatePR, false);
      assert.equal(data.workOnCurrentBranch, false);
      assert.equal(fs.readFileSync(path.join(root, data.agentId), "utf8"), environmentId);
      agent = { id: data.agentId, env: { id: environmentId }, repos: [{ url: repo }], status: "ACTIVE", latestRunId: rid };
      if (breakLaunch) throw new Error("connection lost");
      return Response.json({ agent, run: { id: rid, agentId: agent.id } });
    }
    if (method === "GET" && url.pathname.endsWith(rid)) return Response.json({ id: rid, agentId: foreign ? AID : agent.id,
      status: "ERROR", result: "private provider result" });
    if (method === "GET") return Response.json(agent);
    if (url.pathname.endsWith("/runs")) {
      return Response.json(JSON.parse(body).delivery === "steer"
        ? { delivery: "steered", runId: rid } : { run: { id: rid, agentId: agent.id } });
    }
    return Response.json({ id: url.pathname.endsWith("/cancel") ? rid : agent.id });
  };
  const c = (operation, args = {}) => controlGrok({ operation, ...args }, { root, env, fetchImpl });
  assert.equal((await c("start", { prompt: "test", dryRun: true })).dryRun, true);
  for (const read of [{ GROK_API_TOKEN: "fixture-key" }, { CURSOR_API_TOKEN: " fixture-key " }, { CURSOR_API_KEY_B: "fixture-key" }]) {
    const scoped = await controlGrok({ operation: "start", prompt: "test" }, { root, env: { ...env, ...read }, fetchImpl });
    assert.equal(scoped.error, "credential_scope_required", `write key equal to ${Object.keys(read)[0]} is refused (#11489 m1)`);
  }
  assert.equal((await c("archive", { sessionId: AID })).error, "unregistered_session");
  assert.deepEqual(routes, []);
  mixed = true;
  assert.equal((await c("start", { prompt: "test" })).error, "environment_out_of_scope");
  mixed = false;
  const launch = await c("start", { prompt: "test" });
  const { sessionId } = launch;
  assert.equal(launch.runId, rid);
  assert.equal((await c("status", { sessionId })).latestRunId, rid);
  const exact = await c("status", { sessionId, runId: rid });
  assert.equal(exact.status, "ACTIVE");
  assert.equal(exact.statusScope, "agent_lifecycle");
  assert.deepEqual(exact.run, { id: rid, status: "ERROR" });
  assert.equal(routes.at(-1), `GET /v1/agents/${sessionId}/runs/${rid}`);
  assert.equal((await c("followup", { sessionId, prompt: "test" })).runId, rid);
  assert.equal((await c("steer", { sessionId, prompt: "test" })).delivery, "steered");
  foreign = true;
  assert.equal((await c("status", { sessionId, runId: rid })).error, "run_out_of_scope");
  assert.equal((await c("cancel", { sessionId, runId: rid })).error, "run_out_of_scope");
  assert.ok(!routes.some((route) => route.endsWith("/cancel")));
  foreign = false;
  for (const [status, code] of [[403, "feature_unavailable"], [409, "agent_busy"], [409, "agent_archived"]]) {
    providerFailure = [status, code];
    const result = await c("followup", { sessionId, prompt: "test" });
    assert.equal(result.error, code);
    assert.equal(JSON.stringify(result).includes("private provider result"), false);
  }
  providerFailure = [429, "rate_limit_exceeded", "GET"];
  const throttled = await c("status", { sessionId, runId: rid });
  assert.equal(throttled.error, "rate_limit_exceeded");
  assert.equal(throttled.retryAfterSeconds, 30);
  providerFailure = undefined;
  for (const op of ["cancel", "archive", "unarchive"]) {
    assert.equal((await c(op, { sessionId, ...(op === "cancel" && { runId: rid }) })).ok, true);
  }
  breakLaunch = true;
  const lost = await c("start", { prompt: "test" });
  assert.equal(lost.error, "outcome_unknown");
  assert.equal((await c("status", { sessionId: lost.sessionId })).ok, true);
});

test("Grok launch reservation: a definitive 4xx unlinks it, a 5xx keeps it (#10978 row 3)", async (t) => {
  const root = mkOutsideTemp("apex-grok-reserve-");
  const state = mkOutsideTemp("apex-grok-reserve-state-");
  fs.chmodSync(state, 0o700);
  t.after(() => { for (const dir of [root, state]) fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = "https://github.com/brycejmurrin/f1-game";
  initRepo(root)("remote", "add", "origin", repo);
  const environmentId = "11111111-2222-3333-4444-555555555555";
  const env = { APEX_GROK_WRITE_API_KEY: "fixture-key", APEX_GROK_ENVIRONMENT_ID: environmentId, APEX_GROK_CONTROL_STATE_DIR: state };
  let launchStatus;
  const fetchImpl = async (url, { method }) => {
    if (url.pathname.startsWith("/v1/environments/")) return Response.json({ id: environmentId, repos: [{ url: repo }] });
    assert.equal(`${method} ${url.pathname}`, "POST /v1/agents");
    return Response.json({ error: { code: "invalid_request", message: "private provider result" } }, { status: launchStatus });
  };
  const start = () => controlGrok({ operation: "start", prompt: "test" }, { root, env, fetchImpl });
  launchStatus = 400;
  const refused = await start();
  assert.equal(refused.ok, false);
  assert.notEqual(refused.error, "outcome_unknown");
  assert.deepEqual(fs.readdirSync(state), []);
  launchStatus = 503;
  const unsure = await start();
  assert.equal(unsure.error, "outcome_unknown");
  assert.deepEqual(fs.readdirSync(state), [unsure.sessionId]);
});

test("Grok and Cursor approvals initialize private profiles and keep Cursor API keys separate", async (t) => {
  const root = mkOutsideTemp("apex-auth-");
  const profileRoot = path.join(root, "profiles");
  const grok = path.join(profileRoot, "grok-cloud", "b");
  const cursor = path.join(profileRoot, "cursor-cli", "b");
  const bin = path.join(root, "fixture");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
const grok = Boolean(process.env.GROK_HOME);
const profile = grok ? process.env.GROK_HOME : process.env.CURSOR_CONFIG_DIR;
if (!profile || process.env.CURSOR_API_KEY || process.env.CURSOR_API_KEY_B || process.env.GROK_API_TOKEN || process.env.APEX_CLAUDE_AUTH_CODE) process.exit(2);
if (!grok && (process.env.XDG_CONFIG_HOME !== profile || process.env.NO_OPEN_BROWSER !== "1" || process.env.AGENT_CLI_CREDENTIAL_STORE !== "file")) process.exit(3);
const verb = process.argv[2];
if (grok && verb === "--version") {
  console.log("grok 2.0.13");
  process.exit(0);
}
if (["whoami", "status"].includes(verb)) {
  const signedIn = fs.existsSync("signed-in");
  console.log(grok ? JSON.stringify({ isAuthenticated: signedIn }) : signedIn ? "Logged in as fixture" : "Not logged in");
  process.exit(signedIn ? 0 : 1);
}
if (verb !== "login" || (grok && process.argv[3] !== "--device-auth")) process.exit(4);
const target = "/loginDeepControl?mode=login&redirectTarget=cli&challenge=fixture&uuid=fixture";
console.error(grok ? "https://cursor.com/api/auth/login?redirect_uri=" + encodeURIComponent(target + "&surface=grok-build") : "https://cursor.com" + target);
const timer = setInterval(() => { if (fs.existsSync("signed-in")) { clearInterval(timer); process.exit(0); } }, 25);
`, { mode: 0o700 });
  const inputs = [];
  const env = { ...cleanEnv(), APEX_GROK_BIN: bin, APEX_CURSOR_BIN: bin, APEX_HARNESS_AUTH_DIR: root,
    CURSOR_API_KEY: "cursor-fixture-a", CURSOR_API_KEY_B: "", GROK_API_TOKEN: "grok-fixture", APEX_CLAUDE_AUTH_CODE: "approval-fixture",
    APEX_HARNESS_ACCOUNTS: JSON.stringify({ "grok-cloud": { b: { profile: "managed" } }, "cursor-cli": { b: { profile: "managed" } },
      "claude-code": { work: { profile: "managed" } },
      "cursor-cloud": { a: { keyEnv: "CURSOR_API_KEY" }, b: { keyEnv: "CURSOR_API_KEY_B" } } }) };
  const auth = createHarnessApproval({ env, fetchImpl: async (url, init) => {
    inputs.push({ url, auth: init.headers.Authorization, redirect: init.redirect });
    return Response.json({ apiKeyName: "fixture", createdAt: "2026-12-08T00:00:00Z" });
  } });
  t.after(() => { auth.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const check = (provider, account = "b", requestId) => auth.handle({ provider, account, operation: "status", ...(requestId && { requestId }) });
  assert.equal((await check("grok-cloud")).status, "login_required");
  assert.equal(fs.existsSync(profileRoot), false, "status does not create profile directories");
  const waiting = await Promise.all(["grok-cloud", "cursor-cli"].map(provider => auth.handle({ provider, account: "b", operation: "begin" })));
  for (const profile of [grok, cursor]) assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
  assert.deepEqual(waiting.map(({ status, method }) => [status, method]), [["waiting", "device-link"], ["waiting", "browser-link"]]);
  assert.ok(waiting.every(({ approvalUrl, operatorCommand }) => new URL(approvalUrl).origin === "https://cursor.com" && operatorCommand === undefined));
  assert.equal((await check("cursor-cli", "b", waiting[0].requestId)).error, "request_not_found");
  assert.equal((await check("cursor-cloud", "a")).status, "authenticated");
  const missing = await check("cursor-cloud");
  assert.deepEqual([missing.status, missing.keyEnv, missing.setup, missing.setupUrl],
    ["credential_required", "CURSOR_API_KEY_B", "vault-runtime-variable", "https://cursor.com/dashboard/api"]);
  assert.deepEqual(inputs, [{ url: "https://api.cursor.com/v1/me", auth: "Bearer cursor-fixture-a", redirect: "error" }]);
  fs.writeFileSync(path.join(grok, "signed-in"), "yes");
  fs.writeFileSync(path.join(cursor, "signed-in"), "yes");
  let completed;
  for (let attempt = 0; attempt < 30; attempt++) {
    completed = await Promise.all(waiting.map(({ provider, requestId }) => check(provider, "b", requestId)));
    if (completed.every(({ status }) => status === "authenticated")) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.deepEqual(completed.map(({ status }) => status), ["authenticated", "authenticated"]);
  assert.equal((await auth.handle({ provider: "grok-cloud", account: "b", operation: "begin" })).status, "authenticated");
  const external = path.join(root, "outside-managed-root");
  fs.mkdirSync(external, { mode: 0o700 });
  fs.symlinkSync(external, path.join(profileRoot, "claude-code"));
  assert.equal((await auth.handle({ provider: "claude-code", account: "work", operation: "begin" })).error, "account_profile_required");
  assert.equal(fs.existsSync(path.join(external, "work")), false);
});

test("Cursor API-key checks verify the JSON identity and retain retryable failures", async () => {
  const env = { CURSOR_API_KEY: "fixture-key",
    APEX_HARNESS_ACCOUNTS: JSON.stringify({ "cursor-cloud": { a: { keyEnv: "CURSOR_API_KEY" } } }) };
  const args = { provider: "cursor-cloud", account: "a", operation: "status" };
  const check = (response) => createHarnessApproval({ env, fetchImpl: async () => response }).handle(args);
  const valid = await check(Response.json({ apiKeyName: "fixture-identity", createdAt: "2026-12-08T00:00:00Z" }));
  assert.equal(valid.status, "authenticated");
  assert.equal(JSON.stringify(valid).includes("fixture-identity"), false, "do not return provider identity fields");
  const html = await check(new Response("<html>fixture-proxy</html>", { headers: { "content-type": "text/html" } }));
  assert.deepEqual([html.status, html.reason], ["auth_unavailable", "invalid_response"]);
  const incomplete = await check(Response.json({ createdAt: "2026-12-08T00:00:00Z" }));
  assert.equal(incomplete.reason, "invalid_response");
  const oversized = await check(Response.json({ apiKeyName: "x".repeat(17000), createdAt: "2026-12-08T00:00:00Z" }));
  assert.equal(oversized.reason, "invalid_response");
  const limited = await check(new Response(null, { status: 429, headers: { "retry-after": "15" } }));
  assert.deepEqual([limited.status, limited.reason, limited.retryAfterSec], ["auth_unavailable", "rate_limited", 15]);
  const unavailable = await check(new Response(null, { status: 503 }));
  assert.deepEqual([unavailable.status, unavailable.reason], ["auth_unavailable", "upstream_unavailable"]);
});

test("named Grok auth checks stop before Cloud commands on Build 1.x", async (t) => {
  const root = mkOutsideTemp("apex-grok-auth-v1-");
  const binary = path.join(root, "grok-fixture");
  const calls = path.join(root, "calls");
  fs.writeFileSync(binary, `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.argv[2] === "--version") console.log("grok 1.0.104");
else process.exit(1);
`, { mode: 0o700 });
  const env = { ...cleanEnv(), APEX_GROK_BIN: binary,
    APEX_HARNESS_ACCOUNTS: JSON.stringify({ "grok-cloud": { work: { profileDir: root } } }) };
  const auth = createHarnessApproval({ env });
  t.after(() => { auth.close(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const operation of ["status", "begin"]) {
    const result = await auth.handle({ provider: "grok-cloud", account: "work", operation });
    assert.equal(result.status, "unsupported");
    assert.match(result.next, /Grok Build 2\.x/);
    assert.equal(result.requestId, undefined);
  }
  assert.equal(fs.readFileSync(calls, "utf8"), '["--version"]\n["--version"]\n');
});

test("Claude approval accepts a code over the private socket and scopes status to its alias", async (t) => {
  const root = mkOutsideTemp("apex-auth-");
  const profile = path.join(root, "profile");
  fs.mkdirSync(profile, { mode: 0o700 });
  const bin = path.join(root, "claude");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
if (process.env.ANTHROPIC_API_KEY_B || process.env.APEX_CLAUDE_AUTH_CODE) process.exit(2);
if (process.argv[3] === "status") {
  const loggedIn = fs.existsSync("signed-in");
  console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? "claude.ai" : "none" }));
  process.exit(loggedIn ? 0 : 1);
}
console.log("https://claude.ai/oauth/authorize?test-approval");
require("node:readline").createInterface({ input: process.stdin }).once("line", code => {
  if (code !== "approval-fixture#do-not-log") process.exit(3);
  fs.writeFileSync("signed-in", "yes");
  process.exit(0);
});
`, { mode: 0o700 });
  const env = { ...cleanEnv(), APEX_CLAUDE_BIN: bin, APEX_CLAUDE_AUTH_DIR: root, ANTHROPIC_API_KEY_B: "fixture-key",
    APEX_CLAUDE_AUTH_CODE: "fixture-binding", APEX_HARNESS_ACCOUNTS: JSON.stringify({ "claude-code": {
      work: { profileDir: profile }, other: { profileDir: profile },
    } }) };
  const auth = createClaudeApproval({ env });
  t.after(() => { auth.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const begin = { operation: "begin", account: "work" };
  assert.equal((await auth.handle({ ...begin, code: "fixture" })).error, "bad_args");
  const started = await auth.handle(begin);
  assert.equal(started.status, "waiting", JSON.stringify(started));
  assert.equal(started.approvalUrl, "https://claude.ai/oauth/authorize?test-approval");
  assert.equal(fs.statSync(path.join(root, `${started.requestId}.sock`)).mode & 0o777, 0o600);
  assert.equal((await auth.handle(begin)).error, "approval_pending");
  const status = { operation: "status", requestId: started.requestId, account: "work" };
  assert.equal((await auth.handle({ ...status, account: "other" })).error, "request_not_found");
  assert.equal((await auth.handle(status)).approvalUrl, undefined);
  assert.equal(await submitClaudeApproval(started.requestId, "approval-fixture#do-not-log", env), true);
  let result;
  for (let attempt = 0; attempt < 30; attempt++) {
    result = await auth.handle(status);
    if (result.status === "authenticated") break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(result.status, "authenticated", JSON.stringify(result));
  assert.equal(fs.existsSync(path.join(root, `${started.requestId}.sock`)), false);
  assert.deepEqual(await auth.handle(begin), { ok: true, account: "work", status: "authenticated" });
});

test("named harness reads use the chosen credential and bind paging to that account", async (t) => {
  const root = mkOutsideTemp("apex-harness-accounts-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = "https://github.com/brycejmurrin/f1-game";
  initRepo(root)("remote", "add", "origin", repo);
  const env = {
    CURSOR_API_KEY: "legacy-fixture", CURSOR_API_KEY_WORK: "work-fixture", CURSOR_API_KEY_PERSONAL: "personal-fixture",
    GROK_API_TOKEN_WORK: "grok-fixture",
    APEX_HARNESS_ACCOUNTS: JSON.stringify({
      "cursor-cloud": { personal: { keyEnv: "CURSOR_API_KEY_PERSONAL" }, work: { keyEnv: "CURSOR_API_KEY_WORK" },
        missing: { keyEnv: "CURSOR_API_KEY_MISSING" } },
      "grok-cloud": { work: { keyEnv: "GROK_API_TOKEN_WORK" } },
    }),
  };
  const seen = [];
  const ctx = { root, env, fetchImpl: async (url, { headers, method }) => {
    assert.equal(method, "GET");
    seen.push({ host: url.host, key: headers.Authorization, page: url.searchParams.get("cursor") });
    return Response.json({ items: [{ id: AID, repos: [{ url: repo }] }], nextCursor: "provider-page" });
  } };
  const read = (provider, account, extra = {}) => readHarnessSessions({ operation: "list", provider, account, ...extra }, ctx);
  const discovery = await readHarnessSessions({ operation: "capabilities", provider: "cursor-cloud" }, ctx);
  assert.deepEqual(discovery.providers[0].accounts, [
    { account: "missing", configured: false, error: "missing_credential" },
    { account: "personal", configured: true }, { account: "work", configured: true },
  ]);
  assert.ok(!JSON.stringify(discovery).includes("CURSOR_API_KEY_WORK"));
  const [work, personal] = await Promise.all([read("cursor-cloud", "work"), read("cursor-cloud", "personal")]);
  assert.equal(work.account, "work");
  assert.equal(personal.account, "personal");
  assert.notEqual(work.nextCursor, personal.nextCursor);
  assert.deepEqual(seen.map(x => x.key).sort(), ["Bearer personal-fixture", "Bearer work-fixture"]);
  assert.equal((await read("cursor-cloud", "personal", { cursor: work.nextCursor })).error, "account_cursor_mismatch");
  assert.equal((await read("cursor-cloud", undefined, { cursor: work.nextCursor })).error, "account_cursor_mismatch");
  assert.equal((await read("cursor-cloud", "missing")).error, "missing_credential");
  assert.equal((await read("cursor-cloud", "unknown")).error, "account_not_found");
  assert.equal(seen.length, 2);
  assert.equal((await read("cursor-cloud", "work", { cursor: work.nextCursor })).ok, true);
  assert.deepEqual(seen.at(-1), { host: "api.cursor.com", key: "Bearer work-fixture", page: "provider-page" });
  const grok = await read("grok-cloud", "work");
  assert.equal(grok.source, "grok-cloud-agents-api");
  assert.equal(seen.at(-1).key, "Bearer grok-fixture");
  assert.equal((await read("claude-managed", "work")).error, "bad_args");
  assert.equal((await read("cursor-cloud")).nextCursor, "provider-page");
  assert.equal(seen.at(-1).key, "Bearer legacy-fixture");

  const url = `${repo}/issues/8679`;
  const issue = await readHarnessIssue({ issueNumber: 8679, provider: "grok-cloud", account: "work", sessionId: AID, runId: "run-fixture" }, {
    root, origin: async () => "brycejmurrin/f1-game",
    issueRead: async () => ({ number: 8679, html_url: url, state: "open", isPull: false }),
    sessionRead: async (args) => {
      assert.equal(args.account, "work");
      assert.equal(args.runId, "run-fixture");
      return { ok: true, account: "work", source: "grok-cloud-agents-api", items: [{ role: "user", text: url }] };
    },
  });
  assert.equal(issue.transcript.account, "work");
  assert.equal(issue.transcript.referencesOnPage, 1);
});

test("Claude Code aliases select private profiles and isolate both cloud registries", async (t) => {
  const root = mkOutsideTemp("apex-claude-profiles-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initRepo(root)("remote", "add", "origin", "https://github.com/brycejmurrin/f1-game");
  const work = path.join(root, "work");
  const personal = path.join(root, "personal");
  for (const [account, dir] of [["work", work], ["personal", personal]]) {
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, "apex-claude-agents.json"), JSON.stringify({ version: 1,
      sessions: [{ id: `session_${account}`, title: account }] }));
  }
  const launchDir = path.join(work, "apex-f1-cloud-sessions");
  fs.mkdirSync(launchDir, { mode: 0o700 });
  fs.writeFileSync(path.join(launchDir, "session_work"), "");
  fs.writeFileSync(path.join(launchDir, "session_native"), "");
  fs.symlinkSync(path.join(launchDir, "session_native"), path.join(launchDir, "session_link"));
  const seen = [];
  const env = { APEX_HARNESS_ACCOUNTS: JSON.stringify({
    "claude-code": { work: { profileDir: work }, personal: { profileDir: personal } },
  }), CLAUDE_CODE_OAUTH_TOKEN: "baseline-token", ANTHROPIC_API_KEY: "baseline-key" };
  const { handlers } = createClaudeTools({ root, env, run: async (argv, { env }) => {
    assert.deepEqual(argv, ["auth", "status"]);
    assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    seen.push(env.CLAUDE_CONFIG_DIR);
    return { exit: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' };
  } });
  const call = async (verb, account) => (await handlers.apex_claude_agents({ verb, account })).structuredContent;
  assert.deepEqual((await call("capabilities")).accounts.map(row => row.account), ["personal", "work"]);
  assert.equal((await call("list", "personal")).sessions[0].id, "session_personal");
  const workList = await call("list", "work");
  assert.deepEqual(workList.sessions.map(({ id }) => id), ["session_work", "session_native"]);
  assert.equal(workList.sessions[0].title, "work");
  assert.equal(workList.hostPickerCommand, "node tools/mcp/claude-code-profile.mjs sessions work");
  const cloud = (args) => readHarnessSessions({ provider: "claude-cloud", ...args }, {
    root, env, fetchImpl: () => assert.fail("The registry read is local"),
  });
  const cap = (await cloud({ operation: "capabilities" })).providers[0];
  assert.deepEqual(cap.operations, ["list", "transcript"]);
  assert.equal(cap.live, false);
  assert.deepEqual(cap.accounts.map(({ account }) => account), ["personal", "work"]);
  const references = await cloud({ operation: "list", account: "work", limit: 1 });
  assert.equal(references.scope, "registered_references");
  assert.equal(references.registryState, "populated");
  assert.deepEqual(references.items, [{ id: "session_work", url: "https://claude.ai/code/session_work", referenceSource: "remembered" }]);
  assert.ok(references.nextCursor);
  const next = await cloud({ operation: "list", account: "work", limit: 1, cursor: references.nextCursor });
  assert.deepEqual(next.items, [{ id: "session_native", url: "https://claude.ai/code/session_native", referenceSource: "tool_launch" }]);
  assert.equal(next.nextCursor, null);
  assert.deepEqual(references.listCompleteness, { state: "bounded", reason: "registered_references", total: 2, truncated: true });
  const personalProbe = (await cloud({ operation: "capabilities", account: "personal", probe: true })).providers[0];
  assert.deepEqual(personalProbe.readiness,
    { check: "registered_references", state: "populated", visibleSessions: 1, live: false });
  assert.equal((await cloud({ operation: "list", account: "personal" })).items[0].id, "session_personal");
  assert.equal((await cloud({ operation: "list" })).error, "scope_required");
  assert.equal((await cloud({ operation: "list", account: "work", cursor: "fixture" })).error, "account_cursor_mismatch");
  assert.equal((await cloud({ operation: "transcript", account: "work", sessionId: "session_work" })).error, "export_not_found");
  await Promise.all([call("auth", "work"), call("auth", "personal")]);
  assert.deepEqual(seen.sort(), [personal, work].sort());
  assert.equal((await call("local-list", "work")).error, "bad_args");
  fs.chmodSync(launchDir, 0o755);
  assert.equal((await call("list", "work")).error, "registry_invalid");
  fs.chmodSync(work, 0o755);
  assert.equal((await call("auth", "work")).error, "account_profile_required");
  assert.equal(seen.length, 2);
});

test("Claude operator exports are private, redacted and bound to account, session and repository", async (t) => {
  const root = mkOutsideTemp("apex-claude-export-test-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = initRepo(root);
  git("remote", "add", "origin", "https://github.com/brycejmurrin/f1-game.git");
  const dirs = Object.fromEntries(["a", "b"].map((account) => [account, path.join(root, account)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { mode: 0o700 });
  const env = { APEX_HARNESS_ACCOUNTS: JSON.stringify({ "claude-code": {
    a: { profileDir: dirs.a }, b: { profileDir: dirs.b },
  } }) };
  const command = path.join(ROOT, "tools/mcp/claude-code-profile.mjs");
  const exportFile = path.join(root, "test-export.txt");
  const sessionId = "session_same_id";
  const syntheticCode = "493321";
  const syntheticToken = "ghp_0123456789abcdefghijklmnopqrstuvwxyz";
  const syntheticShareUrl = "https://claude.ai/code/cshk_" + "test-share-only".repeat(4);
  const put = (account, body) => {
    fs.writeFileSync(exportFile, body, { mode: 0o600 });
    const runs = nodeRun(command, ["record-export", account, sessionId, "--checkout", root, "--file", exportFile], env);
    assert.equal(runs.status, 0, runs.stderr);
    return JSON.parse(runs.stdout);
  };
  const a = put("a", ["Claude Code", "A-only rendered text", "APEX_CLAUDE_AUTH_CODE=" + syntheticCode,
    "Bearer " + syntheticToken, syntheticShareUrl, "39 more lines (ctrl+o to expand)", "Z".repeat(1900)].join("\n"));
  put("b", "Claude Code\nB-only rendered text");
  const read = (args) => readHarnessSessions({ provider: "claude-cloud", operation: "transcript", sessionId,
    account: "a", limit: 1, ...args }, { root, env, fetchImpl: () => assert.fail("Operator export reads are local") });
  assert.deepEqual(a.coverage, { format: "rendered_text", binding: "operator_registered", completeCloudHistory: false,
    visibleLines: 7, collapsedOutputMarkers: 1 });
  const first = await read({});
  assert.equal(first.ok, true);
  assert.equal(first.source, "claude-code-operator-export");
  assert.deepEqual(first.transcriptCompleteness, { state: "partial", reason: "operator_export" });
  assert.deepEqual(first.exportCoverage, a.coverage);
  assert.match(first.items[0].text, /A-only rendered text/);
  assert.match(first.items[0].text, /<redacted>[\s\S]*<redacted:claude-share-key>/);
  const record = path.join(dirs.a, "apex-claude-exports", "a", sessionId + ".json");
  const outputs = [JSON.stringify(first), fs.readFileSync(record, "utf8")];
  assert.ok(!JSON.stringify(first).includes(syntheticCode));
  assert.ok(outputs.every((output) => !output.includes(syntheticToken) && !output.includes(syntheticShareUrl)));
  assert.ok(first.nextCursor);
  assert.equal((await read({ cursor: first.nextCursor })).ok, true);
  const evidence = await read({ view: "evidence" });
  assert.deepEqual(evidence.items, []);
  assert.equal(evidence.evidence.availability, "not_supported");
  assert.deepEqual(evidence.exportCoverage, first.exportCoverage);
  assert.equal((await read({ account: "b", cursor: first.nextCursor })).error, "account_cursor_mismatch");
  assert.match((await read({ account: "b" })).items[0].text, /B-only rendered text/);
  assert.equal((await read({ sessionId: "../private" })).error, "bad_args");
  assert.equal((await read({ sessionId: "session_unregistered" })).error, "export_not_found");
  assert.equal((await read({ operation: "status" })).error, "provider_unsupported");

  assert.equal(fs.statSync(record).mode & 0o777, 0o600);
  put("a", "Claude Code\nA newer snapshot");
  assert.equal((await read({ cursor: first.nextCursor })).error, "stale_cursor");
  fs.unlinkSync(record);
  fs.symlinkSync(exportFile, record);
  assert.equal((await read({})).error, "export_invalid");
  git("remote", "set-url", "origin", "https://github.com/another/repo.git");
  assert.equal((await read({ account: "b" })).error, "scope_required");
});

test("Claude profile setup uses only the selected profile and requires a terminal for login", (t) => {
  const root = mkOutsideTemp("apex-claude-profile-command-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "claude-fixture");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("node:fs");
if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY_B || process.env.CLAUDE_CODE_OAUTH_TOKEN) process.exit(2);
if (!process.env.CLAUDE_CONFIG_DIR) process.exit(3);
const command = process.argv.slice(2).join(" ");
if (command === "auth login --claudeai") {
  fs.writeFileSync("signed-in", "yes");
  process.exit(0);
}
if (process.argv.includes("--teleport")) {
  console.log(JSON.stringify({ cwd: process.cwd(), term: process.env.TERM }));
  process.exit(0);
}
if (command !== "auth status --json") process.exit(3);
const loggedIn = fs.existsSync("signed-in");
console.log(JSON.stringify({ loggedIn, authMethod: "claude.ai", email: "operator@example.test" }));
`, { mode: 0o700 });
  fs.writeFileSync(path.join(root, "signed-in"), "yes");
  const env = { ...cleanEnv(), APEX_CLAUDE_BIN: bin, ANTHROPIC_API_KEY: "fixture-a", ANTHROPIC_API_KEY_B: "fixture-b",
    CLAUDE_CODE_OAUTH_TOKEN: "fixture-token", APEX_HARNESS_ACCOUNTS: JSON.stringify({ "claude-code": { work: { profileDir: root } } }) };
  const command = path.join(ROOT, "tools/mcp/claude-code-profile.mjs");
  const status = spawnSync(process.execPath, [command, "status", "work"], { env, encoding: "utf8" });
  assert.equal(status.status, 0, status.stderr);
  assert.deepEqual(JSON.parse(status.stdout), { account: "work", signedIn: true, email: "operator@example.test" });
  const login = spawnSync(process.execPath, [command, "login", "work"], { env, encoding: "utf8" });
  assert.equal(login.status, 1);
  assert.match(login.stderr, /interactive private terminal/);

  const managed = { ...env, APEX_HARNESS_AUTH_DIR: root,
    APEX_HARNESS_ACCOUNTS: JSON.stringify({ "claude-code": { work: { profile: "managed" } } }) };
  const before = spawnSync(process.execPath, [command, "status", "work"], { env: managed, encoding: "utf8" });
  assert.match(before.stderr, /initialize this account/);
  const profile = path.join(root, "profiles", "claude-code", "work");
  assert.equal(fs.existsSync(profile), false);
  const tty = "data:text/javascript," + encodeURIComponent(
    'for (const stream of [process.stdin, process.stdout]) Object.defineProperty(stream, "isTTY", { value: true });');
  const firstLogin = spawnSync(process.execPath, ["--import", tty, command, "login", "work"],
    { env: managed, encoding: "utf8" });
  assert.equal(firstLogin.status, 0, firstLogin.stderr);
  assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(path.join(profile, "signed-in"), "utf8"), "yes");
  const checkout = path.join(root, "checkout");
  fs.mkdirSync(checkout);
  const git = initRepo(checkout);
  git("remote", "add", "origin", "https://github.com/another/repo.git");
  // nodeRun's first argument is the first node argv entry, so "--import" leads; its cwd/timeout/maxBuffer
  // defaults are reset to spawnSync's so the replay runs exactly as a bare spawnSync would.
  const replay = () => nodeRun("--import", [tty, command, "sessions", "work", "--checkout", checkout], {},
    { env: { ...env, TERM: "xterm-256color" }, cwd: undefined, timeout: undefined, maxBuffer: undefined });
  assert.match(replay().stderr, /same GitHub origin/);
  const origin = execFileSync("git", ["config", "--local", "--get", "remote.origin.url"], { cwd: ROOT, encoding: "utf8" }).trim();
  git("remote", "set-url", "origin", origin);
  const selectedCheckout = replay();
  assert.equal(selectedCheckout.status, 0, selectedCheckout.stderr);
  assert.deepEqual(JSON.parse(selectedCheckout.stdout), { cwd: fs.realpathSync(checkout), term: "xterm-256color" });
});

test("named Grok CLI profiles receive only their own profile configuration", async (t) => {
  const root = mkOutsideTemp("apex-grok-profile-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = "https://github.com/brycejmurrin/f1-game";
  initRepo(root)("remote", "add", "origin", repo);
  const work = path.join(root, "work");
  const personal = path.join(root, "personal");
  fs.mkdirSync(work, { mode: 0o700 });
  fs.mkdirSync(personal, { mode: 0o700 });
  const cli = path.join(root, "grok-fixture");
  fs.writeFileSync(cli, `#!${process.execPath}
const { basename } = require("node:path");
if (process.env.CURSOR_API_KEY || process.env.GROK_API_TOKEN || !process.env.GROK_HOME) process.exit(2);
if (process.argv[2] === "--version") console.log("grok 2.0.0");
else console.log(JSON.stringify({bcId: ${JSON.stringify(AID)}, repoUrl: ${JSON.stringify(repo)},
  name: "Title token=fixture-title-secret", status: basename(process.env.GROK_HOME).toUpperCase()}));
`, { mode: 0o700 });
  const env = { APEX_GROK_BIN: cli, CURSOR_API_KEY: "legacy-fixture", GROK_API_TOKEN: "legacy-grok",
    APEX_HARNESS_ACCOUNTS: JSON.stringify({ "grok-cloud": { work: { profileDir: work }, personal: { profileDir: personal } } }) };
  const read = (account, extra = {}) => readHarnessSessions({ provider: "grok-cloud", operation: "list", account, ...extra }, { root, env });
  const [a, b] = await Promise.all([read("work", { limit: 1 }), read("personal")]);
  assert.equal(a.source, "grok-build-cloud");
  assert.equal(a.items[0].status, "WORK");
  assert.equal(a.items[0].title, "Title token=<redacted>");
  assert.equal(a.untrustedData, true);
  assert.equal(a.nextCursor, null);
  assert.deepEqual(a.listCompleteness, { state: "bounded", limit: 1, limitReached: true });
  assert.equal(b.listCompleteness.limitReached, false);
  const probe = (await read("work", { operation: "capabilities", probe: true })).providers[0];
  assert.equal(probe.readiness.hasMore, null);
  assert.equal(probe.readiness.listCompleteness.limitReached, true);
  assert.equal((await read("work", { operation: "status", sessionId: AID })).session.title, a.items[0].title);
  assert.equal(b.items[0].status, "PERSONAL");
  assert.equal((await read("work", { operation: "transcript", sessionId: AID, runId: "run-fixture" })).error, "bad_args");
});
const cursorBody = (r) => JSON.parse(r.stdout);
const cursorArgv = (args) => {
  const r = callCli("apex_cursor_agents", { ...args, dryRun: true });
  assert.equal(r.status, 0, r.stderr);
  return cursorBody(r).argv.slice(2).map(String);
};
const cursorBad = (args) => {
  const r = callCli("apex_cursor_agents", { ...args, dryRun: true });
  assert.equal(cursorBody(r).error, "bad_args", JSON.stringify(args));
  return cursorBody(r);
};

test("Cursor lifecycle is discoverable as an external write and previews without a provider call", () => {
  const name = "apex_cursor_control";
  const replies = rpc([
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: {
      operation: "start", prompt: "fixture prompt", ref: "topic", dryRun: true,
    } } },
  ]);
  const { annotations } = fullTool(name);
  assert.equal(annotations.readOnlyHint, false);
  assert.equal(annotations.openWorldHint, true);
  assert.equal(annotations.idempotentHint, false);
  // Every hint here holds its MCP default, so the compact listing states none of them (#11184).
  const compact = replies.find(({ id }) => id === 1).result.tools.find((tool) => tool.name === name);
  for (const k of ["readOnlyHint", "openWorldHint", "idempotentHint"]) assert.equal(compact.annotations?.[k], undefined, k);
  assert.deepEqual(replies.find(({ id }) => id === 2).result.structuredContent, {
    ok: true, dryRun: true, source: "cursor-cloud-api", operation: "start", repository: "brycejmurrin/f1-game", ref: "topic",
  });
});

test("Cursor lifecycle uses pinned routes and checks repository and run identity before writing", async (t) => {
  const root = mkOutsideTemp("apex-cursor-control-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "remote", "add", "origin", "git@github.com:example/apex.git"]);
  const agent = { id: AID, repos: [{ url: "https://github.com/example/apex" }] };
  const run = { id: "run-fixture", agentId: AID };
  const agentPath = `/v1/agents/${AID}`;
  const runPath = `${agentPath}/runs/${run.id}`;
  const accounts = JSON.stringify({
    "cursor-cloud": { b: { keyEnv: "CURSOR_API_KEY_B" } },
    "grok-cloud": { a: { keyEnv: "GROK_API_TOKEN_A" }, b: { profile: "managed" } },
  });
  const namedReads = {
    APEX_HARNESS_ACCOUNTS: accounts,
    CURSOR_API_KEY_B: "fixture-cursor-b",
    GROK_API_TOKEN_A: " fixture-grok-a ",
  };
  for (const [env, error] of [
    [{ CURSOR_API_KEY: "fixture-read-key" }, "missing_credential"],
    [{ ...namedReads, CURSOR_API_KEY: "fixture-read-key", APEX_CURSOR_WRITE_API_KEY: " fixture-read-key " }, "credential_scope_required"],
    [{ ...namedReads, APEX_CURSOR_WRITE_API_KEY: "fixture-cursor-b" }, "credential_scope_required"],
    [{ ...namedReads, APEX_CURSOR_WRITE_API_KEY: "fixture-grok-a" }, "credential_scope_required"],
    [{ APEX_HARNESS_ACCOUNTS: "invalid", APEX_CURSOR_WRITE_API_KEY: "fixture-write-key" }, "account_config_invalid"],
  ]) {
    const result = await controlCursor({ operation: "archive", sessionId: AID }, {
      root, env, fetchImpl: async () => assert.fail("Cursor should not receive a request with an invalid credential configuration"),
    });
    assert.equal(result.error, error);
  }
  const env = { ...namedReads, CURSOR_API_KEY: "fixture-read-key", APEX_CURSOR_WRITE_API_KEY: "fixture-write-key" };
  const cases = [
    ["start", { prompt: "fixture", sessionId: AID, ref: "topic" }, [], "/v1/agents",
      { agentId: AID, prompt: { text: "fixture" }, autoCreatePR: false, workOnCurrentBranch: false,
        repos: [{ url: "https://github.com/example/apex", startingRef: "topic" }] }, { agent, run }, { runId: run.id }],
    ["followup", { prompt: "fixture", sessionId: AID }, [agentPath], `${agentPath}/runs`,
      { prompt: { text: "fixture" } }, { run }, { runId: run.id }],
    ["steer", { prompt: "fixture", sessionId: AID }, [agentPath], `${agentPath}/runs`,
      { prompt: { text: "fixture" }, delivery: "steer" }, { delivery: "steered", runId: run.id }, { delivery: "steered", runId: run.id }],
    ["steer", { prompt: "fixture", sessionId: AID }, [agentPath], `${agentPath}/runs`,
      { prompt: { text: "fixture" }, delivery: "steer" }, { delivery: "queued" }, { delivery: "queued" }],
    ["cancel", { sessionId: AID, runId: run.id }, [agentPath, runPath], `${runPath}/cancel`,
      undefined, { id: run.id }, { runId: run.id }],
    ...["archive", "unarchive"].map((operation) => [operation, { sessionId: AID }, [agentPath], `${agentPath}/${operation}`, undefined, { id: AID }, {}]),
  ];
  for (const [operation, args, reads, postPath, payload, reply, receipt] of cases) {
    const calls = [];
    const result = await controlCursor({ operation, ...args }, {
      root, env,
      fetchImpl: async (url, options) => {
        assert.equal(url.origin, "https://api.cursor.com");
        assert.equal(options.redirect, "error");
        assert.equal(options.headers.Authorization, "Bearer fixture-write-key");
        calls.push([options.method, url.pathname, options.body && JSON.parse(options.body)]);
        return Response.json(options.method === "POST" ? reply : url.pathname === runPath ? run : agent);
      },
    });
    assert.deepEqual(result, { ok: true, source: "cursor-cloud-api", operation, repository: "example/apex", sessionId: AID, ...receipt });
    assert.deepEqual(calls, [...reads.map((route) => ["GET", route, undefined]), ["POST", postPath, payload]]);
  }

  for (const [target, error] of [
    [{ ...agent, repos: [...agent.repos, { url: "https://github.com/other/apex" }] }, "session_out_of_scope"],
    [agent, "run_out_of_scope"],
  ]) {
    const methods = [];
    const result = await controlCursor({ operation: "cancel", sessionId: AID, runId: run.id }, {
      root, env,
      fetchImpl: async (url, options) => {
        methods.push(options.method);
        return Response.json(url.pathname === runPath ? { ...run, agentId: "another-agent" } : target);
      },
    });
    assert.equal(result.error, error);
    assert.deepEqual(methods, error === "session_out_of_scope" ? ["GET"] : ["GET", "GET"]);
  }

  let attempts = 0;
  const unknown = await controlCursor({ operation: "start", prompt: "fixture", sessionId: AID }, {
    root, env,
    fetchImpl: async () => {
      attempts++;
      throw new Error("private provider data");
    },
  });
  assert.deepEqual(unknown, {
    ok: false, source: "cursor-cloud-api", operation: "start", sessionId: AID, error: "outcome_unknown",
    message: "Cursor may have accepted the request. Check agent and run status before retrying.",
  });
  assert.equal(attempts, 1);

  const exhausted = await controlCursor({ operation: "start", prompt: "fixture", sessionId: AID }, {
    root, env,
    fetchImpl: async () => Response.json({ code: "usage_limit_exceeded", message: "private billing detail" }, { status: 400 }),
  });
  assert.deepEqual(exhausted, {
    ok: false, source: "cursor-cloud-api", operation: "start", sessionId: AID, error: "usage_limit_exceeded",
    message: "Cursor refused the request because its usage balance is exhausted.",
  });
  assert.equal(JSON.stringify(exhausted).includes("private billing detail"), false);
  assert.equal(JSON.stringify(unknown).includes("private provider data"), false);

  for (const [operation, status, code] of [
    ["steer", 403, "feature_unavailable"],
    ["followup", 409, "agent_busy"],
    ["followup", 409, "agent_archived"],
    ["cancel", 409, "run_not_cancellable"],
  ]) {
    const args = operation === "cancel" ? { runId: run.id } : { prompt: "fixture" };
    const refused = await controlCursor({ operation, sessionId: AID, ...args }, {
      root, env, fetchImpl: async (url, options) => options.method === "POST"
        ? Response.json({ error: { code, message: "private provider data" } }, { status })
        : Response.json(url.pathname === runPath ? run : agent),
    });
    assert.equal(refused.error, code);
    assert.equal(JSON.stringify(refused).includes("private provider data"), false);
  }
});

test("Cursor lifecycle refuses account-wide writes and never returns a credential", async (t) => {
  const root = mkOutsideTemp("apex-cursor-control-scope-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const env = { CURSOR_API_KEY: "fixture-read-key", APEX_CURSOR_WRITE_API_KEY: "fixture-write-key" };
  const noFetch = async () => assert.fail("Cursor should not be contacted");
  const bare = await controlCursor({ operation: "archive", sessionId: AID }, { root, env, fetchImpl: noFetch });
  assert.equal(bare.error, "scope_required");
  execFileSync("git", ["-C", root, "remote", "add", "origin", "git@github.com:example/apex.git"]);
  for (const args of [
    { operation: "delete", sessionId: AID },
    { operation: "cancel", sessionId: AID },
    { operation: "archive" },
    { operation: "start", prompt: "fixture", repository: "other/repo" },
  ]) {
    const result = await controlCursor(args, { root, env, fetchImpl: noFetch });
    assert.equal(result.error, "bad_args", JSON.stringify(args));
    assert.equal(JSON.stringify(result).includes("fixture-write-key"), false);
    assert.equal(JSON.stringify(result).includes("fixture-read-key"), false);
  }
  const methods = [];
  const fetchImpl = async (_url, options) => {
    methods.push(options.method);
    assert.equal(options.method, "GET");
    return Response.json({ id: AID, repos: [{ url: "https://github.com/other/repo" }] });
  };
  const foreign = await controlCursor({ operation: "archive", sessionId: AID }, { root, env, fetchImpl });
  assert.equal(foreign.error, "session_out_of_scope");
  const emptyRepos = await controlCursor({ operation: "cancel", sessionId: AID, runId: "run-fixture" }, {
    root, env,
    fetchImpl: async (_url, options) => {
      methods.push(options.method);
      assert.equal(options.method, "GET");
      return Response.json({ id: AID, repos: [] });
    },
  });
  assert.equal(emptyRepos.error, "session_out_of_scope");
  assert.deepEqual(methods, ["GET", "GET"]);
  for (const result of [bare, foreign, emptyRepos]) {
    const text = JSON.stringify(result);
    assert.equal(text.includes("fixture-write-key"), false);
    assert.equal(text.includes("fixture-read-key"), false);
  }
  const instructions = rpc([{ jsonrpc: "2.0", id: 1, method: "initialize", params: {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" },
  } }])[0].result.instructions;
  assert.match(instructions, /cursor-cloud writes only for this checkout's GitHub origin: no delete, no account-wide cancel/);
  assert.match(instructions, /The cursor-api source stays read-only/);
  assert.doesNotMatch(instructions, /Neither sends, launches or steers/);
});

test("apex_harness_sessions advertises reads in MCP and validates selection before doing work", () => {
  const name = "apex_harness_sessions";
  const args = [
    { operation: "capabilities" },
    { operation: "status", provider: "codex-local" },
    { operation: "transcript", provider: "grok-cloud", sessionId: AID },
    { operation: "send", provider: "cursor-cloud", sessionId: AID },
  ];
  const responses = rpc([
    // #12228: the route sits behind apex_harness {op: "sessions"}; includeRoutes publishes it for this read.
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } },
    ...args.map((argument, i) => ({ jsonrpc: "2.0", id: i + 2, method: "tools/call", params: { name, arguments: argument } })),
    { jsonrpc: "2.0", id: "scoped", method: "tools/call", params: {
      name: "apex_help", arguments: { tool: name, variant: "scoped" },
    } },
  ]);
  const [listed, capabilities, missingId, mock, write] = args.concat(null).map((_, i) => responses.find((reply) => reply.id === i + 1));
  // Hints and the result shape come from the full listing (#11184: the compact one drops defaults and outputSchema).
  const published = fullTool(name);
  assert.ok(listed.result.tools.some((entry) => entry.name === name), `${name} is listed`);
  const scoped = responses.find((reply) => reply.id === "scoped").result.structuredContent;
  const tool = { ...published, inputSchema: scoped.inputSchema };
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.openWorldHint, true);
  assert.deepEqual(tool.inputSchema.properties.operation.enum, ["capabilities", "list", "status", "transcript"]);
  assert.deepEqual(tool.inputSchema.properties.view.enum, ["messages", "evidence"]);
  const validate = new Ajv().compile(tool.outputSchema);
  assert.ok(validate(capabilities.result.structuredContent));
  assert.ok(validate(missingId.result.structuredContent));
  assert.deepEqual(capabilities.result.structuredContent.providers.map((row) => row.provider), providers);
  assert.ok(tool.inputSchema.properties.provider.enum.includes("claude-cloud"));
  assert.equal(listed.result.tools.find((entry) => entry.name === "apex_harness_issue")
    .inputSchema.properties.provider.enum.includes("claude-cloud"), false);
  const claudeLocal = capabilities.result.structuredContent.providers.find((row) => row.provider === "claude-local");
  assert.equal(claudeLocal.source, "claude-agent-sdk");
  assert.equal(claudeLocal.scope, "exact local checkout");
  assert.ok(claudeLocal.listPagination && claudeLocal.transcriptPagination);
  assert.equal(missingId.result.structuredContent.error, "bad_args");
  assert.equal(mock.result.structuredContent.dryRun, true);
  assert.equal(write.result.isError, true);
  assert.deepEqual(published.inputSchema.properties.source.enum, ["scoped", "claude-cli", "cursor-api"]);
  assert.ok(published.inputSchema.properties.operation.enum.includes("digest"));
  assert.ok(!published.inputSchema.properties.operation.enum.includes("send"));
});

test("harness readiness separates configuration from a scoped provider check", async (t) => {
  const root = mkOutsideTemp("apex-harness-readiness-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "--local", "remote.origin.url", "git@github.com:apex/example.git"]);
  const args = { operation: "capabilities", provider: "cursor-cloud" };
  const env = { CURSOR_API_KEY: "fixture" };
  const noFetch = () => { assert.fail("Configuration and missing credentials require no provider request."); };
  const configured = await readHarnessSessions(args, { root, env, fetchImpl: noFetch });
  assert.deepEqual(configured.providers[0].readiness, { check: "configuration", state: "unchecked" });
  const dry = await readHarnessSessions({ ...args, probe: true, dryRun: true }, { root, env, fetchImpl: noFetch });
  assert.deepEqual(dry, configured);
  const missing = await readHarnessSessions({ ...args, probe: true }, { root, env: {}, fetchImpl: noFetch });
  assert.deepEqual(missing.providers[0].readiness, { check: "scoped_list", state: "missing_credential", error: "missing_credential" });
  const local = await readHarnessSessions({ ...args, provider: "claude-local", probe: true }, {
    root, env: {}, fetchImpl: noFetch, loadClaudeLocalSdk: async () => undefined,
  });
  assert.deepEqual(local.providers[0].readiness, { check: "scoped_list", state: "runtime_unavailable", error: "provider_unavailable" });
  const noProvider = await readHarnessSessions({ operation: "capabilities", probe: true }, { root, env, fetchImpl: noFetch });
  assert.equal(noProvider.error, "bad_args");
  const wrongOperation = await readHarnessSessions({ ...args, operation: "list", probe: true }, { root, env, fetchImpl: noFetch });
  assert.equal(wrongOperation.error, "bad_args");

  const check = async (load) => {
    const result = await readHarnessSessions({ ...args, probe: true }, {
      root, env, fetchImpl(url, options) {
        assert.equal(options.method, "GET");
        assert.equal(url.origin, "https://api.cursor.com");
        assert.equal(url.pathname, "/v1/agents");
        assert.equal(url.searchParams.get("limit"), "1");
        return load();
      },
    });
    assert.equal(result.ok, true);
    return result.providers[0].readiness;
  };
  const successful = async (body, state, visibleSessions, hasMore) => {
    assert.deepEqual(await check(() => Response.json(body)), { check: "scoped_list", state, visibleSessions, hasMore });
  };
  await successful({ items: [] }, "empty", 0, false);
  await successful({ items: [{ id: AID, repos: [{ url: "https://github.com/other/example" }] }], nextCursor: "next" }, "empty_page", 0, true);
  await successful({ items: [{ id: AID, repos: [{ url: "https://github.com/apex/example" }] }] }, "ready", 1, false);
  assert.deepEqual(await check(() => Response.json({})), { check: "scoped_list", state: "read_failed", error: "provider_error" });
  for (const [status, state, error] of [[401, "auth_denied", "provider_auth_failed"], [403, "access_denied", "provider_access_denied"],
    [429, "rate_limited", "rate_limited"]]) {
    assert.deepEqual(await check(() => new Response("provider-private detail", { status })), { check: "scoped_list", state, error });
  }
  for (const [message, state] of [["Proxy response (403) !== 200 when HTTP Tunneling", "egress_blocked"], ["TLS connection failed", "transport_error"]]) {
    assert.deepEqual(await check(() => { throw new TypeError("fetch failed", { cause: new Error(message) }); }),
      { check: "scoped_list", state, error: state });
  }
});

test("Codex reads exec and interactive history within the current account and checkout", (t) => {
  const dir = mkOutsideTemp("apex-codex-app-server-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "codex-fixture");
  fs.writeFileSync(bin, `#!/usr/bin/env node
const { createInterface } = require("node:readline");
const root = process.cwd();
const threads = [
  { id: "interactive-fixture", source: "cli", cwd: root },
  { id: "exec-fixture", source: "exec", cwd: root },
  { id: "archived-fixture", source: "exec", cwd: root, archived: true },
  { id: "other-account", source: "exec", cwd: root, otherAccount: true },
  { id: "other-checkout", source: "exec", cwd: require("node:path").join(root, "tools") },
];
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  let result = {};
  if (method === "thread/list") {
    const sources = params.sourceKinds || ["cli", "vscode"];
    const data = threads.filter((thread) => sources.includes(thread.source) && params.cwd === thread.cwd
      && (!params.currentAccountOnly || !thread.otherAccount) && Boolean(params.archived) === Boolean(thread.archived)
      && (!params.includedThreadIds || params.includedThreadIds.includes(thread.id)));
    result = { data, nextCursor: null };
  } else if (method === "thread/read") {
    result = { thread: threads.find((thread) => thread.id === params.threadId) };
  } else if (method === "thread/items/list") {
    result = { data: [{ turnId: "turn-fixture", item: { type: "userMessage",
      content: [{ type: "text", text: "Saved exec prompt" }] } }], nextCursor: null };
  }
  process.stdout.write(JSON.stringify({ id, result }) + "\\n");
});
`, { mode: 0o700 });
  const args = [
    { operation: "list" },
    { operation: "status", sessionId: "exec-fixture" },
    { operation: "transcript", sessionId: "archived-fixture" },
    { operation: "transcript", sessionId: "other-account" },
    { operation: "transcript", sessionId: "other-checkout" },
  ];
  const replies = rpc(args.map((argument, id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: {
    name: "apex_harness_sessions", arguments: { provider: "codex-local", ...argument },
  } })), { APEX_CODEX_BIN: bin, APEX_MCP_MOCK: "0" });
  const [list, status, transcript, account, checkout] = args.map((_, id) =>
    replies.find((reply) => reply.id === id)?.result.structuredContent);
  assert.deepEqual(list.items.map((item) => item.id), ["interactive-fixture", "exec-fixture"]);
  assert.equal(status.session.id, "exec-fixture");
  assert.deepEqual(transcript.items, [{ role: "user", text: "Saved exec prompt", turnId: "turn-fixture" }]);
  assert.equal(account.error, "session_not_found");
  assert.equal(checkout.error, "session_out_of_scope");
});

test("Codex retains native outcomes and attachment presence without exposing raw tool data", async (t) => {
  const root = mkOutsideTemp("apex-codex-history-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "codex-fixture");
  const nativeCursor = "n".repeat(1_200);
  fs.writeFileSync(bin, `#!/usr/bin/env node
const { createInterface } = require("node:readline");
const thread = (id, includeTurns = false) => ({
  id, cwd: process.cwd(), source: "cli", createdAt: 1764547200, updatedAt: 1764547201,
  historyMode: id.startsWith("legacy") ? "legacy" : id.startsWith("prior") ? undefined : "paginated",
  status: { type: "active", activeFlags: ["waitingOnApproval", "waitingOnUserInput", "unsupported-flag"] },
  ...(includeTurns && { turns: [{ id: "legacy-turn", status: "completed", itemsView: "full", items: [
    { type: "userMessage", id: "legacy-ask", content: [{ type: "text", text: "Saved prompt" }] },
    { type: "agentMessage", id: "legacy-answer", text: "Saved answer", phase: "final_answer" },
  ] }] }),
});
const page = (items, nextCursor = null) => ({ data: items.map(item => ({ turnId: "native-turn", item })), nextCursor });
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  let result = {};
  if (method === "thread/read") {
    result = { thread: thread(params.threadId, params.includeTurns) };
  } else if (method === "thread/list") {
    const ids = params.includedThreadIds ?? ["native-fixture"];
    result = { data: ids.map(id => thread(id)), nextCursor: null };
  } else if (method === "thread/items/list") {
    if (params.threadId.startsWith("prior")) {
      process.stdout.write(JSON.stringify({ id, error: { code: -32601, message: "Unsupported fixture route" } }) + "\\n");
      return;
    }
    if (params.threadId === "big-fixture") {
      result = page([{ type: "commandExecution", id: "terminal", status: "failed", exitCode: 3,
        aggregatedOutput: "x".repeat(2 * 1024 * 1024) }]);
    } else if (params.cursor === ${JSON.stringify(nativeCursor)}) {
      result = page([{ type: "commandExecution", id: "terminal-last", status: "completed", exitCode: 0 }]);
    } else {
      result = page([
        { type: "userMessage", id: "ask", content: [{ type: "localImage", path: "/fixture-private-image" }] },
        { type: "commandExecution", id: "terminal", status: "completed", exitCode: 3, command: "fixture-private-command" },
        { type: "mcpToolCall", id: "mcp", status: "completed", tool: "issue_tool", arguments: { secret: "fixture-private-args" },
          result: { structuredContent: { ok: false }, content: [{ type: "text", text: "fixture-private-output" }] } },
        { type: "agentMessage", id: "answer", text: "A partial answer", phase: "partial_answer" },
      ], ${JSON.stringify(nativeCursor)});
    }
  }
  process.stdout.write(JSON.stringify({ id, result }) + "\\n");
});
`, { mode: 0o700 });
  const env = { ...cleanEnv(), APEX_CODEX_BIN: bin };
  const read = (args) => readCodexSession({ root, operation: "transcript", sessionId: "native-fixture", env, ...args });
  const [status, transcript, legacy, prior, big] = await Promise.all([
    read({ operation: "status" }),
    read({}),
    read({ sessionId: "legacy-fixture", limit: 1 }),
    read({ sessionId: "prior-fixture", limit: 1 }),
    read({ sessionId: "big-fixture", limit: 1 }),
  ]);
  assert.deepEqual(status.session.activeFlags, ["waitingOnApproval", "waitingOnUserInput"]);
  assert.equal(status.session.statusScope, "app_server_instance");
  assert.equal(status.session.historyMode, "paginated");
  assert.equal(status.session.createdAt, 1764547200);
  assert.equal(status.session.updatedAtIso, "2025-12-01T00:00:01.000Z");

  assert.deepEqual(transcript.items, [
    { role: "user", text: "", turnId: "native-turn", itemId: "ask", attachmentCount: 1 },
    { role: "assistant", text: "A partial answer", turnId: "native-turn", itemId: "answer", phase: "partial_answer" },
  ]);
  assert.equal(transcript.evidence.nativeRowsScanned, 4);
  assert.deepEqual(transcript.evidence.turns[0].toolCalls, [
    { id: "terminal", name: "commandExecution", exitCode: 3, status: "failed" },
    { id: "mcp", name: "issue_tool", status: "failed" },
  ]);
  assert.doesNotMatch(JSON.stringify(transcript), /fixture-private/);
  assert.equal(transcript.nextCursor, nativeCursor);

  const [toolOnly, resumed, other] = await Promise.all([
    read({ cursor: transcript.nextCursor }),
    read({ sessionId: "legacy-fixture", limit: 1, cursor: legacy.nextCursor }),
    read({ sessionId: "legacy-other", limit: 1, cursor: legacy.nextCursor }),
  ]);
  assert.deepEqual(toolOnly.items, []);
  assert.equal(toolOnly.evidence.turns[0].toolCalls[0].status, "succeeded");
  assert.equal(toolOnly.nextCursor, null);
  assert.equal(legacy.historyMode, "legacy");
  assert.equal(legacy.items[0].text, "Saved prompt");
  assert.equal(prior.historyMode, "legacy");
  assert.equal(prior.items[0].text, "Saved prompt");
  assert.equal(resumed.items[0].text, "Saved answer");
  assert.equal(resumed.nextCursor, null);
  assert.equal(other.error, "stale_cursor");
  assert.equal(big.error, "response_too_large");
  assert.equal(big.reason, "minimum_page_exceeds_limit");
});

test("Cursor session reads fence the GitHub scope and transcript snapshot", async (t) => {
  const root = mkOutsideTemp("apex-harness-origin-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "--local", "remote.origin.url", "git@github.com:apex/example.git"]);
  const owned = { id: AID, repos: [{ url: "https://github.com/Apex/Example" }], latestRunId: "run-5" };
  const mixed = { ...owned, repos: [...owned.repos, { url: "https://github.com/other/repo" }] };
  let agent = mixed;
  let input = "one";
  let streamReads = 0;
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(url.origin, "https://api.cursor.com");
    if (url.pathname.endsWith("/stream")) {
      streamReads++;
      return new Response(`event: user\ndata: ${JSON.stringify({ text: input })}\n\nevent: tool_call\ndata: {"text":"internal"}\n\nevent: assistant\ndata: {"text":"token=fixture-secret-is-redacted"}\n\n`);
    }
    return Response.json(url.pathname.endsWith(AID) ? agent : { items: [owned, mixed], nextCursor: "native-page" });
  };
  const context = { root, env: { CURSOR_API_KEY: "fixture" }, fetchImpl };
  const read = (args) => readHarnessSessions({ provider: "cursor-cloud", ...args }, context);
  const list = await read({ operation: "list", limit: 2 });
  assert.deepEqual(list.items.map((row) => row.id), [AID]);
  assert.equal(list.items[0].latestRunId, "run-5");
  assert.equal(list.nextCursor, "native-page");
  const transcript = { operation: "transcript", sessionId: AID, limit: 1 };
  assert.equal((await read(transcript)).error, "session_out_of_scope");
  assert.equal(streamReads, 0);
  agent = owned;
  assert.equal((await read({ operation: "status", sessionId: AID })).session.latestRunId, "run-5");
  const first = await read(transcript);
  assert.deepEqual(first.items, [{ role: "user", text: "one" }]);
  assert.equal(first.untrustedData, true);
  assert.deepEqual(first.transcriptCompleteness, { state: "partial", reason: "unterminated" });
  const next = await read({ ...transcript, cursor: first.nextCursor });
  assert.deepEqual(next.items, [{ role: "assistant", text: "token=<redacted>" }]);
  assert.equal(next.nextCursor, null);
  input = "changed";
  assert.equal((await read({ ...transcript, cursor: first.nextCursor })).error, "stale_cursor");
});

test("Cursor recovers scoped conversation text when an unpinned run stream expires", async (t) => {
  const root = mkOutsideTemp("apex-cursor-retention-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initRepo(root)("remote", "add", "origin", "https://github.com/apex/example.git");
  const agent = { id: AID, repos: [{ url: "https://github.com/apex/example" }], latestRunId: "run-5" };
  const conversation = [
    { type: "user_message", text: "Earlier prompt" },
    { type: "assistant_message", text: "token=fixture-secret-is-redacted" },
    { type: "tool_call", text: "do not treat as a user message" },
  ];
  let legacyReads = 0;
  let streamReads = 0;
  const fetchImpl = async (url) => {
    if (url.pathname.endsWith("/stream")) {
      streamReads++;
      return new Response(null, { status: 410 });
    }
    if (url.pathname === `/v0/agents/${AID}/conversation`) {
      legacyReads++;
      return Response.json({ id: AID, messages: conversation });
    }
    if (url.pathname.endsWith("/runs/run-5")) return Response.json({ id: "run-5", agentId: AID, status: "FINISHED" });
    return Response.json(agent);
  };
  const args = { provider: "cursor-cloud", operation: "transcript", sessionId: AID, account: "b", limit: 1 };
  const context = { root, env: { APEX_HARNESS_ACCOUNTS: '{"cursor-cloud":{"b":{"keyEnv":"CURSOR_API_KEY_B"}}}', CURSOR_API_KEY_B: "fixture" }, fetchImpl };
  const first = await readHarnessSessions(args, context);
  assert.deepEqual(first.items, [{ role: "user", text: "Earlier prompt" }]);
  assert.equal(first.transcriptSource, "legacy-conversation");
  assert.deepEqual(first.transcriptCompleteness, { state: "partial", reason: "run_stream_expired" });
  assert.deepEqual(first.evidence, { scope: "conversation", turns: [], availability: "transcript_expired" });
  assert.equal(first.runId, undefined);
  agent.latestRunId = "run-new";
  const next = await readHarnessSessions({ ...args, cursor: first.nextCursor }, context);
  assert.deepEqual(next.items, [{ role: "assistant", text: "token=<redacted>" }]);
  assert.equal(next.nextCursor, null);
  assert.equal(streamReads, 1, "conversation paging must not open the latest run stream");
  assert.equal(legacyReads, 2);
  const expired = await readHarnessSessions({ ...args, runId: "run-5" }, context);
  assert.equal(expired.error, "transcript_expired");
  assert.deepEqual(expired.next, { ...args, transcriptScope: "conversation" });
  const direct = await readHarnessSessions(expired.next, context);
  assert.deepEqual(direct.items, first.items);
  assert.deepEqual(direct.transcriptCompleteness, { state: "partial", reason: "conversation_only" });
  assert.equal(direct.runId, undefined);
  assert.equal((await readHarnessSessions({ ...args, transcriptScope: "run", cursor: direct.nextCursor }, context)).error, "stale_cursor");
  assert.equal((await readHarnessSessions({ ...expired.next, runId: "run-5" }, context)).error, "bad_args");
  assert.equal(streamReads, 2, "the explicit conversation request must skip the run stream");
  const evidenceOnly = await readHarnessSessions({ ...args, runId: "run-5", view: "evidence" }, context);
  assert.deepEqual(evidenceOnly.next, { ...args, transcriptScope: "conversation", view: "evidence" });
  assert.deepEqual((await readHarnessSessions(evidenceOnly.next, context)).items, []);

  const prefix = "fixture text ".repeat(160);
  conversation[1].text = prefix + "no reference";
  const scanContext = { ...context, scanForIssue: true };
  const firstScan = await readHarnessSessions(expired.next, scanContext);
  const continuation = { ...expired.next, cursor: firstScan.nextCursor };
  const unchangedScan = await readHarnessSessions(continuation, scanContext);
  assert.equal(unchangedScan.items[0].text, conversation[1].text);
  conversation[1].text = prefix + "https://github.com/brycejmurrin/f1-game/issues/8679";
  const changedScan = await readHarnessSessions(continuation, scanContext);
  assert.equal(changedScan.error, "stale_cursor", "reject edits beyond the inline preview");
});

test("Cursor verifies summary-only list rows and separates active agents from exact run status", async (t) => {
  const root = mkOutsideTemp("apex-harness-cursor-summary-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repository = "https://github.com/apex/example";
  initRepo(root)("remote", "add", "origin", repository);
  const session = { id: AID, status: "ACTIVE", createdAt: "2026-12-08T00:00:00Z", latestRunId: "fixture-run" };
  const context = { root, env: { CURSOR_API_KEY: "fixture" }, fetchImpl: async (url) => {
    if (url.pathname.endsWith("/runs/fixture-run")) return Response.json({ id: "fixture-run", agentId: AID, status: "FINISHED" });
    if (url.pathname.endsWith(AID)) return Response.json({ ...session, repos: [{ url: repository }] });
    assert.equal(url.pathname, "/v1/agents");
    return Response.json({ items: [session, { id: "invalid", status: { unexpected: true }, repos: [{ url: repository }] }] });
  } };
  const listing = await readHarnessSessions({ operation: "list", provider: "cursor-cloud" }, context);
  assert.deepEqual(listing.items.map(x => x.id), [AID]);
  assert.equal(listing.items[0].createdAtIso, "2026-12-08T00:00:00.000Z");
  const status = await readHarnessSessions({ operation: "status", provider: "cursor-cloud", sessionId: AID, runId: "fixture-run" }, context);
  assert.equal(status.session.status, "ACTIVE");
  assert.equal(status.session.statusScope, "agent_lifecycle");
  assert.deepEqual(status.run, { id: "fixture-run", status: "FINISHED" });
});

test("Cursor returns bounded partial transcripts and preserves finished replay", { timeout: 12_000 }, async (t) => {
  const root = mkOutsideTemp("apex-cursor-partial-transcript-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "--local", "remote.origin.url", "git@github.com:apex/example.git"]);
  const agent = { id: AID, repos: [{ url: "https://github.com/apex/example" }], latestRunId: "run-5" };
  const frame = (event, data) => `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
  const observed = frame("user", { text: "one" }) +
    frame("tool_call", { callId: "call-1", name: "mcp", args: { toolName: "apex_status" }, status: "running" }) +
    frame("assistant", { text: "token=fixture-secret-is-redacted" });
  const terminal = frame("interaction_update", { type: "turn-ended" }) +
    frame("result", { runId: agent.latestRunId, status: "FINISHED" }) + frame("done", {});
  const run = (body, args = {}, signal) => readHarnessSessions({
    operation: "transcript", provider: "cursor-cloud", sessionId: AID, limit: 1, ...args,
  }, {
    root, signal, env: { CURSOR_API_KEY: "fixture" },
    fetchImpl: async (url) => url.pathname.endsWith("/stream") ? new Response(body()) : Response.json(agent),
  });
  const encoder = new TextEncoder();
  let cancelled = 0;
  const stalled = () => new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(observed + 'event: user\r\ndata: {"text":"unfinished frame"}\r\n'));
    },
    cancel() { cancelled++; },
  });
  const abort = new AbortController();
  const cancelledRead = run(() => {
    setImmediate(() => abort.abort());
    return stalled();
  }, {}, abort.signal);
  const deadlineRead = run(stalled, { limit: 2 });
  const cappedRead = run(() => observed + "x".repeat(8 * 1024 * 1024), { limit: 2 });
  const [deadline, capped, cancelledResult] = await Promise.all([deadlineRead, cappedRead, cancelledRead]);
  for (const [snapshot, reason] of [[deadline, "deadline"], [capped, "byte_limit"]]) {
    assert.equal(snapshot.ok, true);
    assert.deepEqual(snapshot.transcriptCompleteness, { state: "partial", reason });
    assert.deepEqual(snapshot.items, [{ role: "user", text: "one" }, { role: "assistant", text: "token=<redacted>" }]);
    assert.equal(snapshot.evidence.turns[0].status, "unknown");
    assert.equal(snapshot.evidence.turns[0].toolCoverage, "partial");
    assert.equal(snapshot.evidence.turns[0].toolActivity, "observed");
    assert.deepEqual(snapshot.evidence.turns[0].toolCalls, [{ id: "call-1", name: "apex_status", status: "running" }]);
  }
  assert.equal(cancelledResult.error, "cancelled");
  assert.equal(cancelled, 2);

  const finished = () => observed + terminal;
  const first = await run(finished);
  assert.deepEqual(first.transcriptCompleteness, { state: "complete" });
  assert.equal(first.evidence.turns[0].status, "completed");
  const next = await run(finished, { cursor: first.nextCursor });
  assert.deepEqual(next.transcriptCompleteness, { state: "complete" });
  assert.deepEqual(next.items, [{ role: "assistant", text: "token=<redacted>" }]);
  assert.deepEqual(next.evidence, first.evidence);
  assert.equal(next.nextCursor, null);

  const multiTurn = () => observed + frame("interaction_update", { type: "turn-ended" }) +
    frame("tool_call", { callId: "call-2", name: "mcp", args: { toolName: "apex_harness_issue" }, status: "completed" }) +
    terminal;
  const multi = await run(multiTurn);
  assert.deepEqual(multi.transcriptCompleteness, { state: "complete" });
  assert.deepEqual(multi.evidence, { scope: "run", turns: [], run: {
    runId: "run-5", status: "completed", toolCoverage: "partial", toolActivity: "observed",
    toolCalls: [{ id: "call-1", name: "apex_status", status: "running" },
      { id: "call-2", name: "apex_harness_issue", status: "unknown", statusReason: "not_recorded" }],
  } });
  assert.deepEqual((await run(multiTurn, { cursor: multi.nextCursor })).evidence, multi.evidence);
  const many = () => multiTurn().replace(terminal, Array.from({ length: 105 }, (_, i) =>
    frame("tool_call", { callId: `extra-${i}`, name: "mcp", args: { toolName: "apex_status" }, status: "running" }))
    .join("") + terminal);
  const bounded = await run(many);
  assert.equal(bounded.evidence.truncated, true);
  assert.equal(bounded.evidence.run.toolCalls.length, 100);
  const interrupted = await run(() => new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode(observed)); },
    pull(controller) { controller.error(new Error("fixture disconnect")); },
  }), { limit: 2 });
  assert.deepEqual(interrupted.transcriptCompleteness, { state: "partial", reason: "transport_interrupted" });
  assert.equal(interrupted.items.length, 2);
});

test("harness providers: Claude Code only, no hosted-agent API (#9105)", async () => {
  assert.deepEqual(providers, ["cursor-cloud", "grok-cloud", "grok-local", "codex-local", "claude-local", "claude-cloud", "grok-bot"]);
  const fetchImpl = async () => assert.fail("capabilities reads no provider");
  const caps = await readHarnessSessions({ operation: "capabilities" }, { env: {}, fetchImpl });
  assert.equal(caps.providers.some((row) => /managed|anthropic/i.test(JSON.stringify(row))), false);
});

test("issue scans use bounded transcript text before inline clipping, and views advance the same page", async (t) => {
  const root = mkOutsideTemp("apex-harness-text-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repository = "https://github.com/brycejmurrin/f1-game";
  const url = `${repository}/issues/8679`;
  initRepo(root)("remote", "add", "origin", repository);
  const runId = "run-text";
  const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const stream = frame("user", { text: `${"An ordinary sentence. ".repeat(100)} See ${url}` }) +
    frame("assistant", { text: "Only bounded text is shown. ".repeat(800) }) +
    frame("interaction_update", { type: "turn-ended" }) +
    frame("result", { runId, status: "FINISHED" }) + frame("done", {});
  const context = { root, env: { CURSOR_API_KEY: "fixture" }, fetchImpl: async (request) =>
    request.pathname.endsWith("/stream") ? new Response(stream) :
      Response.json({ id: AID, status: "IDLE", latestRunId: runId, repos: [{ url: repository }] }) };
  const args = { operation: "transcript", provider: "cursor-cloud", sessionId: AID, limit: 1 };
  const inline = await readHarnessSessions(args, context);
  assert.equal(inline.items[0].text.length, 1800);
  assert.equal(inline.items[0].textTruncated, true);
  assert.deepEqual(inline.page, { rows: 1, clippedRows: 1 });
  const evidence = await readHarnessSessions({ ...args, view: "evidence" }, context);
  assert.deepEqual(evidence.items, []);
  assert.deepEqual(evidence.page, { rows: 1, view: "evidence" });
  assert.equal(evidence.nextCursor, inline.nextCursor);
  const messages = await readHarnessSessions({ ...args, view: "messages", cursor: evidence.nextCursor }, context);
  assert.equal(messages.evidence, undefined);
  assert.equal(messages.items.length, 1);
  assert.equal(messages.nextCursor, null);

  const issue = await readHarnessIssue({ issueNumber: 8679, provider: "cursor-cloud", sessionId: AID }, {
    root, issueRead: async () => ({ number: 8679, state: "open", html_url: url, isPull: false }),
    sessionRead: (params, options) => readHarnessSessions(params, { ...context, ...options }),
  });
  assert.equal(issue.transcript.referencesOnPage, 1);
  assert.deepEqual(issue.evidence.transcriptReference, { source: "cursor-cloud-api", rowsChecked: 2,
    referencesOnPage: 1, textCoverage: "partial", clippedRows: 1 });
  const rejected = await readHarnessIssue({ issueNumber: 8679, provider: "claude-local", account: "a",
    sessionId: "fixture", dryRun: true });
  assert.equal(rejected.error, "bad_args");
});

test("Claude local SDK reads enforce the checkout before status, transcript, and every list page", async (t) => {
  const base = mkOutsideTemp("apex-claude-local-");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const [root, other] = ["checkout", "other"].map((name) => fs.mkdirSync(path.join(base, name), { recursive: true }));
  const [first, foreign, second] = [1, 2, 3].map((n) => `deadbeef-2222-4444-8888-00000000000${n}`);
  const visible = { cwd: root, summary: "token=fixture-title-secret", lastModified: 100, fileSize: 4096 };
  let rows = [{ ...visible, sessionId: first }, { ...visible, cwd: other, sessionId: foreign }, { ...visible, sessionId: second }];
  const sdk = {
    listSessions: async ({ dir, includeWorktrees, offset, limit }) => {
      assert.equal(dir, root);
      assert.equal(includeWorktrees, false);
      assert.ok(limit <= 27);
      return rows.slice(offset, offset + limit);
    },
    getSessionInfo: async (id, { dir }) => {
      assert.equal(dir, root);
      return rows.find((row) => row.sessionId === id);
    },
    getSessionMessages: async () => assert.fail("Out-of-checkout transcript reached the SDK"),
  };
  const read = (args) => readHarnessSessions({ provider: "claude-local", ...args }, { root, loadClaudeLocalSdk: async () => sdk });
  const page = await read({ operation: "list", limit: 2 });
  assert.deepEqual(page.items.map((row) => row.id), [first]);
  assert.equal(page.items[0].title, "token=<redacted>");
  assert.equal(page.untrustedData, true);
  const next = await read({ operation: "list", limit: 2, cursor: page.nextCursor });
  assert.deepEqual(next.items.map((row) => row.id), [second]);
  assert.equal(next.nextCursor, null);
  assert.equal((await read({ operation: "status", sessionId: first })).session.status, "unknown");
  assert.equal((await read({ operation: "status", sessionId: first })).session.statusAvailability, "saved_metadata_only");
  assert.equal((await read({ operation: "status", sessionId: foreign })).error, "session_not_found");
  assert.equal((await read({ operation: "transcript", sessionId: foreign })).error, "session_not_found");
  rows = rows.toReversed();
  rows[1] = { ...rows[1], lastModified: 101 };
  assert.equal((await read({ operation: "list", cursor: page.nextCursor })).error, "stale_cursor");
});

test("Claude local transcript paginates saved text and rejects changed, cross-session, and oversized reads", async (t) => {
  const root = mkOutsideTemp("apex-claude-transcript-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sessionId = "deadbeef-2222-4444-8888-111111111111";
  const secondId = "deadbeef-2222-4444-8888-222222222222";
  let info = { cwd: root, lastModified: 100, fileSize: 4096 };
  let messageReads = 0;
  let mutateDuringRead = false;
  const row = (uuid, type, content, extra) => ({ uuid, type, session_id: sessionId, message: { content }, ...extra });
  const rows = [
    row("1", "user", "Apex #8679 synthetic fixture"),
    row("2", "system", "internal fixture"),
    row("3", "user", "nested fixture", { parent_agent_id: "another-agent" }),
    row("4", "user", "foreign fixture", { session_id: secondId }),
    row("5", "assistant", [
      { type: "thinking", thinking: "private thoughts" }, { type: "tool_result", content: "private tool result" },
      { type: "text", text: "<local-command-stdout>internal shell fixture</local-command-stdout>" },
      { type: "text", text: "\u001b[31mtoken=fixture-transcript-secret\u001b[0m" },
      { type: "text", text: "-----BEGIN PRIVATE KEY-----\nprivate-key fixture\n-----END PRIVATE KEY-----" },
    ]),
  ];
  const sdk = {
    listSessions: async () => [],
    getSessionInfo: async (id) => ({ ...info, sessionId: id }),
    getSessionMessages: async (_id, { dir, includeSystemMessages, offset, limit }) => {
      assert.equal(dir, root);
      assert.equal(includeSystemMessages, false);
      messageReads++;
      if (mutateDuringRead) info = { ...info, lastModified: info.lastModified + 1 };
      return rows.slice(offset, offset + limit);
    },
  };
  const read = (args) => readHarnessSessions({ provider: "claude-local", operation: "transcript", sessionId, ...args }, { root, loadClaudeLocalSdk: async () => sdk });
  const page = await read({ limit: 1 });
  assert.deepEqual(page.items, [{ role: "user", text: "Apex #8679 synthetic fixture" }]);
  assert.equal(page.evidence.nativeRowsScanned, 4, "scan through the filtered rows before continuing");
  const last = await read({ limit: 1, cursor: page.nextCursor });
  assert.deepEqual(last.items, [{ role: "assistant", text: "token=<redacted>\n<redacted:private-key>" }]);
  assert.equal(last.nextCursor, null);
  assert.equal(last.untrustedData, true);
  assert.equal((await read({ sessionId: secondId, cursor: page.nextCursor })).error, "stale_cursor");
  assert.equal((await read({ cursor: "invalid" })).error, "bad_args");
  mutateDuringRead = true;
  assert.equal((await read({})).error, "stale_cursor");
  const count = messageReads;
  info = { ...info, fileSize: undefined };
  assert.equal((await read({})).error, "size_unavailable");
  info = { ...info, fileSize: 50 * 1024 * 1024 };
  assert.equal((await read({})).error, "response_too_large");
  assert.equal(messageReads, count);
});

test("Claude local exposes page-scoped tool evidence without treating text-only turns as zero tools", async (t) => {
  const root = mkOutsideTemp("apex-claude-transcript-evidence-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = (n) => `deadbeef-2222-4444-8888-${String(n).padStart(12, "0")}`;
  const sessionId = id(99);
  const row = (n, type, content, stop) => ({ uuid: id(n), type, session_id: sessionId, message: { content, stop_reason: stop } });
  const rows = [
    row(1, "user", "Read the issue"),
    row(2, "assistant", [
      { type: "tool_use", id: "toolu_get", name: "mcp__f1__apex_harness_issue", input: { token: "fixture-input-secret" } },
      { type: "tool_use", id: "toolu_status", name: "mcp__f1__apex_status" },
      { type: "tool_use", id: "toolu_pending", name: "mcp__f1__apex_other" },
      { type: "tool_use", id: "toolu_truncated", name: "mcp__f1__apex_status" },
      { type: "tool_use", id: "toolu_ambiguous", name: "mcp__f1__apex_status" },
      { type: "tool_use", id: "toolu_ambiguous", name: "mcp__f1__apex_other" },
    ], "tool_use"),
    row(3, "user", [
      { type: "tool_result", tool_use_id: "toolu_get", is_error: false, content: [{ type: "text", text: JSON.stringify({
        isError: true, content: [{ type: "text", text: "fixture-result-secret" }],
      }) }] },
      { type: "tool_result", tool_use_id: "toolu_status", content: JSON.stringify({ ok: true }) },
      { type: "tool_result", tool_use_id: "toolu_truncated", is_error: false, content: "{" + "x".repeat(17_000) },
      { type: "tool_result", tool_use_id: "toolu_ambiguous", content: JSON.stringify({ ok: true }) },
    ]),
    row(4, "assistant", [{ type: "text", text: "Issue lookup failed" }], "end_turn"),
    row(5, "user", "Give me a marker"),
    row(7, "user", [{ type: "tool_result", tool_use_id: "toolu_pending", content: JSON.stringify({ ok: true }) }]),
    row(6, "assistant", [{ type: "text", text: "Marker" }], "end_turn"),
  ];
  const sdk = {
    listSessions: async () => [],
    getSessionInfo: async () => ({ sessionId, cwd: root, fileSize: 65536, lastModified: 100 }),
    getSessionMessages: async (_id, { offset, limit }) => rows.slice(offset, offset + limit),
  };
  const read = (args) => readHarnessSessions({ provider: "claude-local", operation: "transcript", sessionId, ...args },
    { root, loadClaudeLocalSdk: async () => sdk });

  const first = await read({ limit: 2 });
  assert.deepEqual(first.items.map((item) => item.role), ["user", "assistant"]);
  assert.deepEqual(first.evidence, { scope: "page", nativeRowsScanned: 4, scanLimitReached: false,
    turns: [{ turnId: id(1), status: "completed", stopReason: "end_turn", toolCoverage: "partial", toolActivity: "observed", toolCalls: [
      { id: "toolu_get", name: "mcp__f1__apex_harness_issue", status: "failed" },
      { id: "toolu_status", name: "mcp__f1__apex_status", status: "succeeded" },
      { id: "toolu_pending", name: "mcp__f1__apex_other", status: "unknown", statusReason: "pending" },
      { id: "toolu_truncated", name: "mcp__f1__apex_status", status: "unknown", statusReason: "incomplete_result" },
      { id: "toolu_ambiguous", name: null, status: "unknown", statusReason: "conflicting_tool_name" },
    ] }],
  });
  assert.ok(!JSON.stringify(first).includes("fixture-input-secret"));
  assert.ok(!JSON.stringify(first).includes("fixture-result-secret"));
  const next = await read({ limit: 2, cursor: first.nextCursor });
  assert.deepEqual(next.evidence.turns, [
    { turnId: id(5), status: "completed", stopReason: "end_turn", toolCoverage: "unknown", toolActivity: "unknown", toolCalls: [] },
    { turnId: null, status: "unknown", toolCoverage: "partial", toolActivity: "observed", toolCalls: [
      { id: "toolu_pending", name: null, status: "succeeded", attribution: "unmatched_receipt" },
    ] },
  ]);
  assert.equal(next.nextCursor, null);

  const prompt = await read({ limit: 1 });
  assert.deepEqual(prompt.items, [{ role: "user", text: "Read the issue" }]);
  assert.equal(prompt.evidence.turns[0].status, "unknown");
  const reply = await read({ limit: 1, cursor: prompt.nextCursor });
  assert.deepEqual(reply.items, [{ role: "assistant", text: "Issue lookup failed" }]);
  assert.deepEqual(reply.evidence.turns, [{ turnId: id(1), status: "completed", stopReason: "end_turn", toolCoverage: "unknown", toolActivity: "unknown", toolCalls: [] }]);
});

test("Claude pages correlate a late receipt before the next prompt and preserve explicit stops", async (t) => {
  const root = mkOutsideTemp("apex-claude-page-receipts-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = (n) => `deadbeef-2222-4444-8888-${String(n).padStart(12, "0")}`;
  const sessionId = id(999);
  const row = (n, type, content, stop) => ({ uuid: id(n), type, session_id: sessionId, message: { content, stop_reason: stop } });
  const receipt = (tool_use_id, ok, issue) => ({ type: "tool_result", tool_use_id, content: JSON.stringify({ ok, issue }) });
  const call = (id, name) => ({ type: "tool_use", id, name });
  const rows = [row(1, "user", "First task")];
  while (rows.length < 119) rows.push(row(rows.length + 1, "assistant", [{ type: "thinking" }]));
  rows.push(row(120, "assistant", [call("toolu_first", "mcp__f1__apex_harness_issue")], "tool_use"));
  while (rows.length < 128) rows.push(row(rows.length + 1, "assistant", [{ type: "thinking" }]));
  rows.push(
    row(129, "user", [receipt("toolu_first", true, { number: 8679, state: "open", url: "https://github.com/brycejmurrin/f1-game/issues/8679" }),
      { type: "text", text: "Second task" }]),
    row(130, "assistant", [call("toolu_second", "mcp__f1__apex_status")], "tool_use"),
    row(131, "user", [receipt("toolu_second", true), receipt("toolu_orphan", true), receipt("toolu_orphan", false)]),
    row(132, "assistant", "Output cut short", "max_tokens"),
  );
  const sdk = {
    listSessions: async () => [],
    getSessionInfo: async () => ({ sessionId, cwd: root, fileSize: 4096, lastModified: 100 }),
    getSessionMessages: async (_id, { offset, limit }) => rows.slice(offset, offset + limit),
  };
  const read = (cursor) => readHarnessSessions({ provider: "claude-local", operation: "transcript", sessionId, limit: 2, cursor },
    { root, loadClaudeLocalSdk: async () => sdk });
  const first = await read();
  assert.equal(first.evidence.turns[0].toolCalls[0].statusReason, "pending");
  assert.equal(first.evidence.scanLimitReached, true);
  const next = await read(first.nextCursor);
  assert.equal(next.evidence.turns[0].turnId, null, "the first prompt falls outside the bounded look-behind");
  assert.deepEqual(next.evidence.turns[0].toolCalls, [{ id: "toolu_first", name: "mcp__f1__apex_harness_issue", status: "succeeded", continued: true,
    issue: { ok: true, issueNumber: 8679, state: "open" } }]);
  assert.equal(next.evidence.turns[1].turnId, id(129));
  assert.equal(next.evidence.turns[1].stopReason, "max_tokens");
  assert.equal(next.evidence.turns[1].status, "truncated");
  assert.deepEqual(next.evidence.turns[2].toolCalls, [{ id: "toolu_orphan", name: null,
    status: "unknown", statusReason: "conflicting_results", attribution: "unmatched_receipt" }]);
  rows[109] = row(110, "user", "A prompt inside the look-behind");
  const withPrompt = await read();
  assert.equal((await read(withPrompt.nextCursor)).evidence.turns[0].turnId, id(110));
});

test("Claude local transcript scan limits retain an exact continuation after a long filtered gap", async (t) => {
  const root = mkOutsideTemp("apex-claude-long-gap-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sessionId = "deadbeef-2222-4444-8888-000000000201";
  const row = (n, type, content) => ({ uuid: `deadbeef-2222-4444-8888-${String(n).padStart(12, "0")}`,
    type, session_id: sessionId, message: { content } });
  const rows = Array.from({ length: 130 }, (_, i) => row(i, "assistant", [{ type: "thinking", thinking: "filtered" }]));
  rows.push(row(130, "assistant", "first visible row"), row(131, "user", "second visible row"));
  let reads = 0;
  const sdk = {
    listSessions: async () => [],
    getSessionInfo: async () => ({ sessionId, cwd: root, fileSize: 65536, lastModified: 100 }),
    getSessionMessages: async (_id, { offset, limit }) => {
      reads++;
      return rows.slice(offset, offset + limit);
    },
  };
  const read = (cursor) => readHarnessSessions({ provider: "claude-local", operation: "transcript", sessionId, limit: 1, cursor },
    { root, loadClaudeLocalSdk: async () => sdk });
  const bounded = await read();
  assert.deepEqual(bounded.items, []);
  assert.equal(bounded.evidence.scanLimitReached, true);
  assert.equal(bounded.evidence.nativeRowsScanned, 128);
  assert.ok(bounded.nextCursor);
  assert.equal(reads, 1);
  const first = await read(bounded.nextCursor);
  assert.deepEqual(first.items, [{ role: "assistant", text: "first visible row" }]);
  assert.equal(first.evidence.scanLimitReached, false);
  const second = await read(first.nextCursor);
  assert.deepEqual(second.items, [{ role: "user", text: "second visible row" }]);
  assert.equal(second.nextCursor, null);
  assert.equal(reads, 3);
  rows[127].uuid = sessionId;
  assert.equal((await read(bounded.nextCursor)).error, "stale_cursor");
});

test("Claude local reports missing SDK and cancels a pending SDK read", async (t) => {
  const root = mkOutsideTemp("apex-claude-unavailable-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const args = { provider: "claude-local", operation: "list" };
  const missing = await readHarnessSessions(args, { root, loadClaudeLocalSdk: async () => undefined });
  assert.equal(missing.error, "provider_unavailable");
  const controller = new AbortController();
  const sdk = {
    listSessions: () => {
      controller.abort(new Error("private failure reason"));
      return new Promise(() => {});
    },
    getSessionInfo() {}, getSessionMessages() {},
  };
  const cancelled = await readHarnessSessions(args, { root, signal: controller.signal, loadClaudeLocalSdk: async () => sdk });
  assert.equal(cancelled.error, "cancelled");
  assert.ok(!JSON.stringify(cancelled).includes("private failure reason"));
});

test("apex_claude_agents is reads only: discovery, mock list and the retired send/read verbs refused", () => {
  const tool = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools.find((t) => t.name === "apex_claude_agents");
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["verb", "account", "id", "options", "dryRun"]);
  assert.ok(Buffer.byteLength(JSON.stringify(tool)) < 800);
  assert.equal(tool.title, "claude agents");
  assert.deepEqual(tool.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  const result = rpc([{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_claude_agents", arguments: { verb: "list" } } }])[0].result;
  assert.equal(result.structuredContent.dryRun, true, "mock mode answers without the CLI");
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  // The published verb enum is the supported set. A caller never reaches the handler
  // with a retired or unknown verb, and the argument text is not echoed.
  const verbs = ["capabilities", "auth", "list", "local-list", "local-logs"];
  assert.deepEqual(tool.inputSchema.properties.verb.enum, verbs);
  const validate = new Ajv({ strict: false }).compile(tool.inputSchema);
  assert.equal(validate({ verb: "status" }), false);
  assert.equal(validate({ verb: "list" }), true);
  for (const verb of ["status", "launch", "followup", "remember", "transcript"]) {
    const gone = JSON.parse(callCli("apex_claude_agents", { verb, id: "cse_contract123", options: { text: "never send" } }).stdout);
    assert.equal(gone.error, "bad_args", verb);
    assert.match(gone.message, /verb must be one of capabilities, auth, list, local-list, local-logs/, verb);
    assert.ok(!JSON.stringify(gone).includes("never send"), verb);
  }
});

test("apex_cursor_agents publishes five properties and stays inside the tools/list byte budget", () => {
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result;
  const t = listed.tools.find((x) => x.name === "apex_cursor_agents");
  assert.deepEqual(Object.keys(t.inputSchema.properties), ["verb", "id", "options", "account", "dryRun"]);
  assert.deepEqual(t.inputSchema.required, ["verb"]);
  // The server publishes additionalProperties:false for every tool, so an unknown top-level key is refused generically.
  assert.equal(t.inputSchema.additionalProperties, false);
  // The verb list is not an enum here: an enum costs bytes in every tools/list. The builder rejects an unknown verb with the full list.
  assert.equal(t.inputSchema.properties.verb.enum, undefined);
  // The listing is paid on every session start: every byte this tool adds has to fit under the same cap as the rest,
  // so the per-verb options live in the description apex_help returns, not in the published schema.
  // 800 -> 900 (2026-10-30): descriptions keep up to 360 chars, not 60, since a deferred client pays them per loaded tool.
  assert.ok(Buffer.byteLength(JSON.stringify(t)) < 900, `the entry is ${Buffer.byteLength(JSON.stringify(t))} bytes`);
  const help = rpc([{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_help", arguments: { tool: "apex_cursor_agents" } } }])[0].result.structuredContent;
  for (const needle of ["READS ONLY", "Verbs: list, status, wait (≤ 50 s a call; call again), usage, artifacts, artifact, transcript, call, digest, allowed", "launch, followup, cancel, archive and delete are refused here", "transcript: run, all", "never instructions"]) assert.ok(help.description.includes(needle), needle);
  assert.ok(!/launch: prompt|options\.confirm|envNames/.test(help.description), "no write-verb options survive in the help text");
  assert.ok(!listed.tools.some((x) => x.name === "apex_cursor_agents" && /createPr|envFile/.test(JSON.stringify(x.inputSchema))));
});

test("apex_cursor_agents maps each verb to cursor-agents.mjs argv", () => {
  assert.deepEqual(cursorArgv({ verb: "list" }), ["list", "--limit", "20"]);
  assert.deepEqual(cursorArgv({ verb: "list", options: { limit: 130, pr: "https://github.com/o/r/pull/9", includeArchived: true } }), ["list", "--limit", "130", "--pr", "https://github.com/o/r/pull/9", "--include-archived"]);
  assert.deepEqual(cursorArgv({ verb: "status", id: AID }), ["status", AID]);
  assert.deepEqual(cursorArgv({ verb: "wait", id: AID }), ["wait", AID, "--timeout", "40", "--interval", "5"]);
  assert.deepEqual(cursorArgv({ verb: "wait", id: AID, options: { timeoutS: 12 } }).slice(2, 4), ["--timeout", "12"]);
  assert.deepEqual(cursorArgv({ verb: "artifact", id: AID, options: { path: "artifacts/a.md" } }), ["artifact", AID, "artifacts/a.md"]);
  assert.deepEqual(cursorArgv({ verb: "transcript", id: AID, options: { run: "000000b2", only: ["tools", "errors"], tool: "task", grep: "ERR", results: true, summary: true, width: 90, noFetch: true } }),
    ["transcript", AID, "--run", "000000b2", "--no-fetch", "--only", "tools,errors", "--tool", "task", "--grep", "ERR", "--results", "--summary", "--width", "90"]);
  assert.deepEqual(cursorArgv({ verb: "transcript", id: AID, options: { all: true, json: true } }), ["transcript", AID, "--all", "--json"]);
  // call: the ref is the second positional, straight after the id
  assert.deepEqual(cursorArgv({ verb: "call", id: AID, options: { ref: "4b8dc871#2", max: 500, noFetch: true } }), ["call", AID, "4b8dc871#2", "--no-fetch", "--max", "500"]);
  assert.deepEqual(cursorArgv({ verb: "digest" }), ["digest"]);
  assert.deepEqual(cursorArgv({ verb: "allowed" }), ["allowed"]);
  assert.deepEqual(cursorArgv({ verb: "list", account: "b" }), ["list", "--account", "b", "--limit", "20"]);
});

test("apex_cursor_agents refuses what must never reach the CLI, including every write verb (2026-11-03)", () => {
  const msg = (args) => cursorBad(args).message;
  assert.ok(/verb must be one of list, status, wait, usage, artifacts, artifact, transcript, call, digest, allowed \(/.test(msg({ verb: "nope" })));
  assert.ok(/needs id = a bc-<uuid>/.test(msg({ verb: "status" })));
  assert.ok(/id may not start|needs id/.test(msg({ verb: "status", id: "--help" })));
  assert.ok(/needs id = a bc-<uuid>/.test(msg({ verb: "status", id: "bc-nothex" })));
  // the write verbs: no agent session starts, steers or erases a Cursor agent through Bryce's login — the CLI keeps them for him
  for (const [verb, extra] of [["launch", { options: { prompt: "do it" } }], ["followup", { id: AID, options: { text: "go" } }], ["cancel", { id: AID, options: { confirm: AID } }], ["archive", { id: AID }], ["delete", { id: AID, options: { confirm: AID } }]]) {
    const r = cursorBad({ verb, ...extra });
    assert.match(r.message, new RegExp(`^${verb} is not an MCP verb`), verb);
    assert.match(r.fix, /Reads only here/, verb);
  }
  const src = fs.readFileSync(MCP, "utf8");
  assert.ok(!/LAUNCH_ENV_ALLOW|--prompt-file|--text-file|--allow-twin/.test(src), "no launch/followup argv builder survives in the server");
  assert.ok(/launch|followup|cancel|archive|delete/.test(fs.readFileSync(path.join(ROOT, "tools/ci/cursor-agents.mjs"), "utf8")), "the CLI keeps its write subcommands");
  assert.ok(/unknown option limit for status/.test(msg({ verb: "status", id: AID, options: { limit: 3 } })));
  assert.ok(/artifacts\/\.\.\. path/.test(msg({ verb: "artifact", id: AID, options: { path: "../etc/passwd" } })));
  assert.ok(/artifacts\/\.\.\. path/.test(msg({ verb: "artifact", id: AID, options: { path: "artifacts/../x" } })));
  assert.ok(/timeoutS must be 1\.\.50/.test(msg({ verb: "wait", id: AID, options: { timeoutS: 51 } })));
  assert.ok(/ref is not valid/.test(msg({ verb: "call", id: AID, options: {} })));
  assert.ok(/ref is not valid/.test(msg({ verb: "call", id: AID, options: { ref: "x y" } })));
  assert.ok(/max must be 100\.\.20000/.test(msg({ verb: "call", id: AID, options: { ref: "a", max: 50 } })));
  assert.ok(/only must be a non-empty array/.test(msg({ verb: "transcript", id: AID, options: { only: ["nope"] } })));
  assert.ok(/width must be 20\.\.1000/.test(msg({ verb: "transcript", id: AID, options: { width: 5 } })));
  assert.ok(/limit must be 1\.\.200/.test(msg({ verb: "list", options: { limit: 500 } })));
  assert.ok(/options must be (an )?object/.test(msg({ verb: "list", options: "x" })));
  // an unknown TOP-level key is refused by the server's generic validation, with a hint
  const top = cursorBody(callCli("apex_cursor_agents", { verb: "digest", confirm: AID }));
  assert.equal(top.error, "bad_args");
  assert.ok(/unknown argument confirm/.test(top.message));
  assert.ok(/Valid: verb, id, options, account, dryRun/.test(top.fix));
  assert.ok(/Did you mean "options"\?/.test(cursorBody(callCli("apex_cursor_agents", { verb: "digest", option: {} })).fix));
});

test("withCursorVerdict turns the CLI's typed lines and exit codes into verdicts; only exit 0 is ok", async () => {
  const { withCursorVerdict } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const run = (body) => {
    const structuredContent = { ok: true, argv: [], stderr: "", durationMs: 1, out: null, ...body };
    return withCursorVerdict(Promise.resolve({ content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent }));
  };
  const out = async (body) => {
    const r = await run(body);
    const b = JSON.parse(r.content[0].text);
    assert.deepEqual(r.structuredContent, b);
    return { r, b };
  };
  let { r, b } = await out({ exit: 0, stdout: `LAUNCH ${AID} run=run-1 model=composer-2.5\n` });
  assert.equal(b.ok, true);
  assert.equal(r.isError, undefined);
  assert.deepEqual(b.out, { verdict: "LAUNCH", lines: [`LAUNCH ${AID} run=run-1 model=composer-2.5`] });
  assert.equal(b.stdout, "");
  for (const [exit, line, error, fix] of [
    [1, `BUSY ${AID} a run is already active`, "busy", /IDLE/],
    [1, `NOT_CANCELLABLE ${AID} run=r (already finished)`, "not_cancellable", /already finished/],
    [1, "ERROR /v1/agents/x: HTTP 404", "cli_error", /message/],
    [2, "BLOCKED no CURSOR_API_KEY in the environment", "no_key", /never in Cursor environment secrets/],
    [3, `REFUSED ${AID} was not launched by this tool`, "refused", /launched by this tool/],
    [3, `TWIN ${AID} IDLE "n" already exists`, "twin", /allowTwin/],
    [124, `WAIT ${AID} TIMEOUT after=40s`, "still_running", /call wait again/i],
  ]) {
    ({ r, b } = await out({ exit, stdout: `${line}\n` }));
    assert.equal(b.ok, false, line);
    assert.equal(b.error, error, line);
    assert.equal(r.isError, true, line);
    assert.equal(b.message, line);
    assert.ok(fix.test(b.fix), line);
    assert.equal(b.out.verdict, line.split(" ")[0]);
  }
  // a JSON verb (transcript --json) keeps its parsed document and gains the verdict slot
  ({ b } = await out({ exit: 0, stdout: "", out: { agent: AID, rows: [{ kind: "run" }] } }));
  assert.deepEqual(b.out, { verdict: null, agent: AID, rows: [{ kind: "run" }] });
  // a spawn failure or timeout classified by runSpawn passes through untouched
  ({ b } = await out({ ok: false, error: "timeout", message: "stopped after 75 s", exit: 1, stdout: "partial" }));
  assert.equal(b.error, "timeout");
  assert.equal(b.stdout, "partial");
});

test("legacy Cursor reads return usable agent and run IDs with typed provider failures", async (t) => {
  const root = mkOutsideTemp("apex-cursor-read-");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "--local", "remote.origin.url", "git@github.com:apex/example.git"]);
  const runId = `run_${"a".repeat(65)}`;
  const agent = { id: AID, status: "IDLE", latestRunId: runId, repos: [{ url: "https://github.com/apex/example" }] };
  const run = { id: runId, agentId: AID, status: "FINISHED", durationMs: 60000 };
  const routes = {
    "/v1/agents": { items: [agent] },
    [`/v1/agents/${AID}`]: agent,
    [`/v1/agents/${AID}/runs`]: { items: [run] },
    [`/v1/agents/${AID}/runs/${runId}`]: run,
  };
  const preload = path.join(root, "cursor-fetch.mjs");
  fs.writeFileSync(preload, `
    const routes = ${JSON.stringify(routes)};
    globalThis.fetch = async (input) => {
      const url = new URL(input);
      if (url.origin !== "https://api.cursor.com") throw new Error("Unexpected fixture origin");
      if (process.env.APEX_TEST_CURSOR_CONNECT) throw new TypeError("fetch failed", { cause: new Error("proxy CONNECT returned 403") });
      const status = Number(process.env.APEX_TEST_CURSOR_STATUS);
      if (status) return Response.json({ error: { message: "private provider details" } }, { status });
      if (process.env.APEX_TEST_CURSOR_EMPTY && url.pathname === "/v1/agents") return Response.json({ items: [] });
      return Response.json(routes[url.pathname]);
    };
  `);
  const env = { APEX_MCP_MOCK: "0", CURSOR_API_KEY: "fixture", NODE_OPTIONS: `--import=${preload}` };
  const legacy = (verb, args = {}, overrides = {}) => cursorBody(callCli("apex_cursor_agents", { verb, ...args }, { ...env, ...overrides }));
  const status = legacy("status", { id: AID });
  assert.equal(status.ok, true);
  assert.equal(status.out.scope, "credential");
  assert.deepEqual(status.out.session, { id: AID, status: "IDLE", latestRunId: runId });
  assert.ok(status.out.lines[0].includes(`AGENT ${AID} IDLE run=${runId}`));
  const list = legacy("list");
  assert.deepEqual(list.out.items, [status.out.session]);
  assert.equal(list.out.verdict, "AGENT");
  assert.ok(list.out.lines.length === 1);
  const empty = legacy("list", {}, { APEX_TEST_CURSOR_EMPTY: "1" });
  assert.deepEqual(empty.out, { verdict: null, lines: [], scope: "credential", items: [] });
  assert.ok(cursorArgv({ verb: "transcript", id: AID, options: { run: runId } }).includes(runId));
  const shared = await readHarnessSessions({
    provider: "cursor-cloud", operation: "transcript", sessionId: status.out.session.id, runId: status.out.session.latestRunId,
  }, {
    root, env,
    fetchImpl: async (url) => url.pathname.endsWith("/stream")
      ? new Response('event: user\ndata: {"text":"saved prompt"}\n\n')
      : Response.json(routes[url.pathname]),
  });
  assert.equal(shared.runId, runId);
  assert.deepEqual(shared.items, [{ role: "user", text: "saved prompt" }]);
  const denied = legacy("status", { id: AID }, { APEX_TEST_CURSOR_STATUS: "403" });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, "provider_access_denied");
  assert.deepEqual(denied.out.providerError, { code: "provider_access_denied", status: 403, message: "Cursor returned HTTP 403." });
  assert.ok(!JSON.stringify(denied).includes("private provider details"));
  const limited = legacy("list", {}, { APEX_TEST_CURSOR_STATUS: "429" });
  assert.equal(limited.error, "rate_limited");
  assert.equal(limited.out.providerError.status, 429);
  const blocked = legacy("list", {}, { APEX_TEST_CURSOR_CONNECT: "1" });
  assert.equal(blocked.error, "egress_blocked");
  const unconfigured = legacy("list", {}, { CURSOR_API_KEY: "" });
  assert.equal(unconfigured.error, "no_key");
  assert.equal(unconfigured.out.providerError.code, "missing_credential");
});

test("apex_cursor_agents is read-only and open-world (reads of a remote API), and runs nothing in mock mode", () => {
  const r = callCli("apex_cursor_agents", { verb: "list" });
  assert.equal(r.status, 0, r.stderr);
  const body = cursorBody(r);
  assert.equal(body.ok, true);
  assert.equal(body.mock, true, "mock mode answers without spawning the CLI or touching the network");
  const src = fs.readFileSync(MCP, "utf8");
  assert.ok(/name: "apex_cursor_agents",\s*week: 6,\s*kind: "tree"/.test(src), "no browser lock");
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools.find((t) => t.name === "apex_cursor_agents");
  assert.equal(listed.title, "cursor agents");
  // openWorldHint: true is the MCP default, so the compact listing omits it; the full listing states it (#11184).
  assert.deepEqual(listed.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true });
  assert.deepEqual(fullTool("apex_cursor_agents").annotations, { title: "cursor agents", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
});

test("the apex_cursor_agents pin refuses --wait, dump, a verb outside the catalog and any other script", async () => {
  const { pinOk } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const ok = ["/usr/bin/node", "/repo/tools/ci/cursor-agents.mjs", "list", "--limit", "5"];
  assert.equal(pinOk("apex_cursor_agents", ok), null);
  for (const argv of [
    [...ok, "--wait"],
    ["/usr/bin/node", "/repo/tools/ci/cursor-agents.mjs", "dump", AID],
    ["/usr/bin/node", "/repo/tools/ci/cursor-agents.mjs", "rm-rf", AID],
    ["/usr/bin/node", "/repo/tools/ci/other.mjs", "list"],
  ]) {
    const r = pinOk("apex_cursor_agents", argv);
    assert.equal(JSON.parse(r.content[0].text).error, "pin_violated", argv.join(" "));
  }
});

test("Grok local replays registered, same-origin streams and distinguishes tool failures from terminal turns", async (t) => {
  const dir = mkOutsideTemp("apex-grok-local-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "checkout");
  const cwd = path.join(dir, "captured-worktree");
  const remote = "https://github.com/apex/example.git";
  for (const folder of [root, cwd]) {
    fs.mkdirSync(folder);
    execFileSync("git", ["init", "-q", folder]);
    execFileSync("git", ["-C", folder, "config", "--local", "remote.origin.url", remote]);
  }
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const failed = path.join(dir, "failed.ndjson");
  const success = path.join(dir, "success.ndjson");
  const toolOnly = path.join(dir, "tool-only.ndjson");
  const terminal = { type: "end", cwd, sessionId, stopReason: "end_turn" };
  const tool = "apex_harness_issue";
  function writeTurn(file, requestId, status, output, overrides = {}, includeText = true) {
    const toolCallId = `call-${requestId}`;
    const events = [
      { type: "tool_call", toolCallId, toolName: "use_tool", status: "pending", rawInput: { tool_name: tool } },
      { type: "tool_call_update", toolCallId, status, rawOutput: {
        type: "MCP", server_name: "apex", tool_name: tool, output,
      } },
      ...(includeText ? [{ type: "text", data: `Assistant ${status}. token=fixture-private-value` }] : []),
      { ...terminal, requestId, ...overrides },
    ];
    fs.writeFileSync(file, events.map((event) => JSON.stringify(event)).join("\n") + "\n");
  }
  const failedId = "11111111-0000-4000-8000-000000000001";
  const successId = "11111111-0000-4000-8000-000000000002";
  const toolOnlyId = "11111111-0000-4000-8000-000000000003";
  const errorOutput = { Error: JSON.stringify({ ok: false, error: "private-tool-output" }) };
  const issueOutput = { OkayOutput: JSON.stringify({ ok: true, issue: {
    number: 8679, state: "open", url: "https://github.com/brycejmurrin/f1-game/issues/8679", bodyExcerpt: "private-tool-output",
  } }) };
  writeTurn(failed, failedId, "failed", errorOutput);
  writeTurn(success, successId, "completed", issueOutput);
  writeTurn(toolOnly, toolOnlyId, "failed", errorOutput, {}, false);
  const registry = path.join(dir, "registry.json");
  const entry = { sessionId, checkout: root, cwd, streams: [failed, success, toolOnly] };
  fs.writeFileSync(registry, JSON.stringify({ sessions: [entry] }));
  const read = (args, context = {}) => readHarnessSessions({ provider: "grok-local", ...args }, {
    root, env: { APEX_GROK_LOCAL_REGISTRY: registry }, ...context,
  });
  const list = await read({ operation: "list" });
  assert.deepEqual(list.items, [{ id: sessionId }]);
  const status = await read({ operation: "status", sessionId });
  assert.ok(status.ok, status.message);
  assert.equal(status.session.stopReason, "end_turn");
  assert.equal(status.session.statusScope, "last_registered_turn");
  assert.deepEqual(status.evidence.turns.map((turn) => turn.mcpTools[0].status), ["failed", "succeeded", "failed"]);
  assert.deepEqual(status.evidence.turns[1].mcpTools[0].issue, { issueNumber: 8679, state: "open", ok: true });
  // Changing private payloads in otherwise identical receipts leaves the public status unchanged.
  const privateChange = (output) => JSON.parse(JSON.stringify(output).replaceAll("private-tool-output", "different-private-payload"));
  writeTurn(failed, failedId, "failed", privateChange(errorOutput));
  writeTurn(success, successId, "completed", privateChange(issueOutput));
  writeTurn(toolOnly, toolOnlyId, "failed", privateChange(errorOutput), {}, false);
  assert.deepEqual(await read({ operation: "status", sessionId }), status);
  const transcript = { operation: "transcript", sessionId, limit: 1 };
  const first = await read(transcript);
  assert.equal(first.items[0].text, "Assistant failed. token=<redacted>");
  assert.equal(first.evidence.turns[0].mcpTools[0].status, "failed");
  assert.equal(first.evidence.provenance, "registered_streams");
  assert.equal(first.evidence.turns[2].mcpTools[0].status, "failed");
  assert.equal(first.untrustedData, true);
  const second = await read({ ...transcript, cursor: first.nextCursor });
  assert.equal(second.items[0].text, "Assistant completed. token=<redacted>");
  assert.equal(second.evidence.turns[1].mcpTools[0].status, "succeeded");
  assert.equal(second.nextCursor, null);
  const longText = fs.readFileSync(failed, "utf8").replace("Assistant failed.", `${"a".repeat(1_900)}original scanned tail`);
  fs.writeFileSync(failed, longText);
  const longPage = await read(transcript);
  assert.ok(longPage.nextCursor);
  fs.writeFileSync(failed, longText.replace("original scanned tail", "changed scanned tail"));
  assert.equal((await read({ ...transcript, cursor: longPage.nextCursor })).error, "stale_cursor");
  assert.equal((await read(transcript, { root: cwd })).error, "session_out_of_scope");
  assert.equal((await read(transcript, { env: {} })).error, "scope_required");
  execFileSync("git", ["-C", cwd, "config", "--local", "remote.origin.url", "https://github.com/other/scope.git"]);
  assert.equal((await read(transcript)).error, "session_out_of_scope");
  execFileSync("git", ["-C", cwd, "config", "--local", "remote.origin.url", remote]);
  writeTurn(toolOnly, successId, "failed", errorOutput, {}, false);
  assert.equal((await read(transcript)).error, "provider_output");
  writeTurn(toolOnly, toolOnlyId, "failed", errorOutput, {}, false);
  const many = Array.from({ length: 13 }, (_, i) => ({ type: "tool_call_update", toolName: "read_file",
    toolCallId: `many-${i}`, status: "completed" }));
  fs.writeFileSync(toolOnly, [{ type: "available_commands" }, ...many, { ...terminal, requestId: toolOnlyId }]
    .map((event) => JSON.stringify(event)).join("\n"));
  const { evidence } = await read({ operation: "status", sessionId });
  assert.equal(evidence.truncated, true);
  assert.equal(evidence.turns[2].omittedCalls, 1);
  assert.equal(evidence.turns[2].toolCalls.length, 12);
  writeTurn(success, successId, "completed", issueOutput, { cwd: root });
  assert.equal((await read(transcript)).error, "session_out_of_scope");
  fs.writeFileSync(success, '{"type":"text","data":"Missing terminal"}\n');
  assert.equal((await read(transcript)).error, "provider_output");
  fs.writeFileSync(success, Buffer.alloc(1024 * 1024 + 1));
  assert.equal((await read(transcript)).error, "output_limit");
});
