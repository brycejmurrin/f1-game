/** @doc Check named harness credentials and start isolated Claude, Grok or Cursor CLI approvals. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import path from "node:path";
import { runClaude } from "../ci/claude-agents.mjs";
import { ACCOUNT_SCHEMA, harnessAccounts, harnessAuthDirectory, harnessCliEnv, selectHarnessAccount } from "./apex-harness-accounts.mjs";
import { grokBuildMajor } from "./apex-harness-grok.mjs";
import { boundedBody } from "./apex-harness-sessions.mjs";

const REQUEST_ID_SCHEMA = { type: "string", pattern: "^[a-f0-9]{24}$" };
const requestPattern = new RegExp(REQUEST_ID_SCHEMA.pattern);
const accountPattern = new RegExp(ACCOUNT_SCHEMA.pattern);
const codePattern = /^[A-Za-z0-9._~+/#=-]{12,1024}$/;
const duration = 10 * 60_000;
const fail = (error, message) => ({ ok: false, error, message });
const active = (request) => ["starting", "waiting", "verifying"].includes(request.status);
const authProviders = ["claude-code", "grok-cloud", "cursor-cli", "cursor-cloud"];

export const CLAUDE_AUTH_CATALOG = {
  name: "apex_claude_auth", week: 6, kind: "tree",
  description: "Tree — begin Claude Code sign-in for an operator-configured alias, or check its request status. An operator approves at Claude and submits the code privately on the MCP host. The tool accepts no credential values. Requires a persistent MCP connection.",
  inputSchema: { type: "object", properties: { operation: { type: "string", enum: ["begin", "status"] },
    account: ACCOUNT_SCHEMA, requestId: REQUEST_ID_SCHEMA, dryRun: { type: "boolean" } },
  required: ["operation", "account"], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

export const HARNESS_AUTH_CATALOG = {
  ...CLAUDE_AUTH_CATALOG,
  name: "apex_harness_auth",
  description: "Tree — check or begin auth by provider and account. Claude uses private code submission; Grok and Cursor CLI use browser approval. Cursor Cloud API credentials are host bindings. Use status with the request ID to poll an approval.",
  inputSchema: { ...CLAUDE_AUTH_CATALOG.inputSchema, properties: {
    ...CLAUDE_AUTH_CATALOG.inputSchema.properties, provider: { type: "string", enum: authProviders },
  }, required: ["operation", "provider", "account"] },
};

function socketPath(env, id) {
  const directory = harnessAuthDirectory(env);
  if (!requestPattern.test(id) || !directory) return null;
  const socket = path.join(directory, `${id}.sock`);
  return Buffer.byteLength(socket) < 100 ? socket : null;
}

function snapshot(request) {
  return { ok: true, provider: request.provider, account: request.account, method: request.method, requestId: request.id,
    status: request.status, expiresAt: new Date(request.deadline).toISOString() };
}

function cliAuth(provider, env) {
  if (provider === "grok-cloud") return { bin: env.APEX_GROK_BIN || "grok", verify: ["whoami", "--format", "json"],
    login: ["login", "--device-auth"], method: "device-link" };
  if (provider === "cursor-cli") return { bin: env.APEX_CURSOR_BIN || "agent", verify: ["status"], login: ["login"], method: "browser-link" };
  return { bin: env.APEX_CLAUDE_BIN || "claude", verify: ["auth", "status", "--json"], method: "operator-code" };
}

async function authStatus(provider, env, cwd, signal) {
  const cli = cliAuth(provider, env);
  const runOptions = { env, cwd, signal, executable: cli.bin, timeoutMs: 15_000 };
  if (provider === "grok-cloud") {
    const version = await runClaude(["--version"], runOptions);
    if (version.error === "cli_unavailable") return "cli_unavailable";
    if (version.error || version.exit !== 0) return "auth_unavailable";
    const major = grokBuildMajor(version.stdout);
    if (major === 1) return "unsupported";
    if (major === null || major < 2) return "auth_unavailable";
  }
  const result = await runClaude(cli.verify, runOptions);
  if (result.error) return result.error === "cli_unavailable" ? "cli_unavailable" : "auth_unavailable";
  if (provider === "cursor-cli") {
    const output = `${result.stdout}\n${result.stderr}`;
    if (result.exit === 0 && /(?:^|\n)\s*(?:[✔✓]\s*)?(?:Logged in as\b|Authenticated\b)/i.test(output)) return "authenticated";
    return /\b(?:not logged in|not authenticated|login required)\b/i.test(output) ? "login_required" : "auth_unavailable";
  }
  try {
    const data = JSON.parse(result.stdout);
    if (provider === "grok-cloud") {
      if (data?.isAuthenticated === false) return "login_required";
      return data?.isAuthenticated === true && result.exit === 0 ? "authenticated" : "auth_unavailable";
    }
    if (data?.loggedIn === false) return "login_required";
    if (data?.loggedIn && result.exit === 0) return data.authMethod === "claude.ai" ? "authenticated" : "profile_in_use";
  } catch { /* the CLI did not identify the account */ }
  return "auth_unavailable";
}

function approvalUrl(provider, output) {
  for (const match of output.matchAll(/https:\/\/[^\s\x07\x1b<>"']{1,2500}(?=[\s\x07\x1b])/g)) {
    try {
      const url = new URL(match[0]);
      if (url.username || url.password || url.hash || !url.search) continue;
      if (provider === "claude-code") {
        if (url.origin === "https://claude.ai" && url.pathname === "/oauth/authorize") return match[0];
        continue;
      }
      if (url.origin !== "https://cursor.com") continue;
      const target = url.pathname === "/api/auth/login" ? url.searchParams.get("redirect_uri") : null;
      const redirect = target?.startsWith("/loginDeepControl?") ? new URL(target, url.origin) : url;
      const surface = redirect.searchParams.get("surface");
      if (redirect.pathname !== "/loginDeepControl" || redirect.searchParams.get("mode") !== "login"
          || redirect.searchParams.get("redirectTarget") !== "cli" || !redirect.searchParams.get("challenge") || !redirect.searchParams.get("uuid")) continue;
      if (provider === "cursor-cli" ? surface !== "grok-build" : surface === "grok-build") return match[0];
    } catch { /* ignore unrecognized output */ }
  }
  return null;
}

function startApproval(request, { cliEnv, profile, socket, signal }) {
  return new Promise((resolve) => {
    let child, startupTimer, expiryTimer, checking = false, bound = false;
    const cli = cliAuth(request.provider, cliEnv);
    const startupOutput = { stdout: "", stderr: "" };
    let answerSent = false;
    const answer = (result) => {
      if (answerSent) return;
      answerSent = true;
      clearTimeout(startupTimer);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    const dispose = () => {
      server?.close();
      if (bound) {
        try { unlinkSync(socket); } catch { /* the server removed its socket */ }
      }
      child?.stdin?.destroy();
      if (child?.pid && child.exitCode === null) {
        try { process.kill(-child.pid, "SIGTERM"); } catch { /* process already exited */ }
      }
    };
    const stop = (status) => {
      if (!active(request)) return;
      request.status = status;
      clearTimeout(expiryTimer);
      process.removeListener("exit", dispose);
      dispose();
      delete request.cancel;
      answer(fail("approval_unavailable", "The provider CLI did not start an approval request."));
    };
    const abort = () => stop("failed");
    request.cancel = abort;
    const server = socket ? createServer((conn) => {
      conn.setEncoding("utf8");
      conn.setTimeout(5000, () => conn.destroy());
      conn.on("error", () => {});
      let input = "";
      conn.on("data", (data) => {
        input += data;
        if (input.length > 1025) return conn.end("invalid\n");
        if (!input.endsWith("\n")) return;
        const code = input.slice(0, -1);
        input = "";
        if (request.status !== "waiting" || !codePattern.test(code)) return conn.end("invalid\n");
        request.status = "verifying";
        child.stdin.write(`${code}\n`, (error) => { if (error) stop("failed"); });
        conn.end("accepted\n");
      });
    }) : null;
    if (server) {
      server.maxConnections = 4;
      server.on("error", () => stop("failed"));
    }
    process.once("exit", dispose);
    startupTimer = setTimeout(abort, 15_000);
    expiryTimer = setTimeout(() => stop("expired"), duration);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();
    const launch = () => {
      if (!active(request)) return dispose();
      const options = { cwd: profile, detached: true, env: cliEnv, stdio: ["ignore", "pipe", "pipe"] };
      child = socket
        ? spawn("script", ["-q", "-e", "-E", "never", "-c", 'exec "$APEX_PRIVATE_CLAUDE_BIN" auth login --claudeai', "/dev/null"], {
          ...options, env: { ...cliEnv, SHELL: "/bin/sh", BROWSER: "/bin/false", APEX_PRIVATE_CLAUDE_BIN: cli.bin }, stdio: ["pipe", "pipe", "pipe"],
        })
        : spawn(cli.bin, cli.login, options);
      child.stdin?.on("error", () => stop("failed"));
      child.once("error", () => stop("failed"));
      for (const stream of ["stdout", "stderr"]) {
        child[stream].setEncoding("utf8");
        child[stream].on("data", (text) => {
          if (request.status !== "starting") return;
          startupOutput[stream] += text;
          if (startupOutput[stream].length > 16_384) return stop("failed");
          const url = approvalUrl(request.provider, startupOutput[stream]);
          if (!url) return;
          startupOutput.stdout = startupOutput.stderr = "";
          request.status = "waiting";
          answer({ ...snapshot(request), approvalUrl: url,
            ...(socket && { operatorCommand: `node tools/mcp/claude-code-profile.mjs approve ${request.id}` }) });
        });
      }
      child.once("close", async (exit) => {
        if (!active(request) || checking) return;
        if (exit !== 0 || (socket ? request.status !== "verifying" : request.status !== "waiting")) return stop("failed");
        checking = true;
        request.status = "verifying";
        const verified = await authStatus(request.provider, cliEnv, profile);
        stop(verified === "authenticated" ? "authenticated" : "failed");
      });
    };
    if (!server) return launch();
    server.listen(socket, () => {
      bound = true;
      try { chmodSync(socket, 0o600); } catch { return stop("failed"); }
      launch();
    });
  });
}

async function checkKey(key, fetchImpl, signal) {
  const timeout = AbortSignal.timeout(10_000);
  const unavailable = (reason, retryAfterSec) => ({ status: "auth_unavailable", reason,
    ...(Number.isSafeInteger(retryAfterSec) && retryAfterSec >= 0 && retryAfterSec <= 86_400 && { retryAfterSec }) });
  try {
    const response = await fetchImpl("https://api.cursor.com/v1/me", {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = response.headers.get("retry-after")?.trim();
      const seconds = !retryAfter ? undefined : /^\d+$/.test(retryAfter) ? Number(retryAfter)
        : Math.max(0, Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000));
      await response.body?.cancel();
      return unavailable(response.status === 429 ? "rate_limited" : "upstream_unavailable", seconds);
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        return { status: "credential_rejected", reason: response.status === 401 ? "unauthorized" : "forbidden" };
      }
      return unavailable("provider_http_error");
    }
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      return unavailable("invalid_response");
    }
    const data = JSON.parse(await boundedBody(response, 16 * 1024));
    if (typeof data?.apiKeyName !== "string" || typeof data.createdAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T/.test(data.createdAt) || !Number.isFinite(Date.parse(data.createdAt))) {
      return unavailable("invalid_response");
    }
    return { status: "authenticated" };
  } catch (error) {
    if (signal?.aborted) return unavailable("cancelled");
    if (timeout.aborted) return unavailable("timeout");
    if (error instanceof SyntaxError || ["provider_error", "response_too_large"].includes(error.code)) {
      return unavailable("invalid_response");
    }
    return unavailable("transport_error");
  }
}

function keySetup(provider, keyEnv) {
  return { keyEnv, setup: "vault-runtime-variable",
    ...(provider === "cursor-cloud" && { setupUrl: "https://cursor.com/dashboard/api" }) };
}

export function createHarnessApproval({ env = process.env, mock = () => false, fetchImpl = fetch } = {}) {
  const requests = new Map();
  const handle = async (args, { signal } = {}) => {
    const { operation, provider, account, requestId, dryRun } = args;
    if (Object.keys(args).some((key) => !["operation", "provider", "account", "requestId", "dryRun"].includes(key)) || !["begin", "status"].includes(operation)
        || !authProviders.includes(provider)
        || typeof account !== "string" || !accountPattern.test(account) || (dryRun !== undefined && typeof dryRun !== "boolean")
        || (requestId !== undefined && (operation !== "status" || typeof requestId !== "string" || !requestPattern.test(requestId)))) {
      return fail("bad_args", "Choose a provider and account, and pass a request ID only when checking status.");
    }
    if (dryRun || mock()) return { ok: true, dryRun: true, provider, account, operation };
    const config = harnessAccounts(env);
    const selected = selectHarnessAccount(config, provider, account, env, { initializeProfile: operation === "begin" });
    if (!selected.ok && selected.error === "missing_credential" && !requestId) {
      return { ok: true, provider, account, method: "api-key", status: "credential_required", ...keySetup(provider, config.registry[provider][account].keyEnv) };
    }
    if (!selected.ok && selected.error === "account_profile_uninitialized" && !requestId) {
      return { ok: true, provider, account, method: cliAuth(provider, env).method, status: "login_required" };
    }
    if (!selected.ok) return selected;
    const profile = selected.profileDir;
    if (requestId) {
      const request = requests.get(requestId);
      return request?.provider === provider && request.account === account && request.profile === profile ? snapshot(request)
        : fail("request_not_found", "No approval request for this provider and account on this MCP process.");
    }
    if (selected.key) {
      const result = await checkKey(selected.key, fetchImpl, signal);
      return { ok: true, provider, account, method: "api-key", ...result,
        ...(result.status === "credential_rejected" && keySetup(provider, config.registry[provider][account].keyEnv)) };
    }
    const cliEnv = harnessCliEnv(env, provider, profile);
    const { method } = cliAuth(provider, cliEnv);
    const status = await authStatus(provider, cliEnv, profile, signal);
    if (status === "unsupported") return { ok: true, provider, account, method, status,
      next: "Use Grok Build 2.x on the MCP host for Cloud sign-in." };
    if (operation === "status" || status !== "login_required") return { ok: true, provider, account, method, status };
    const id = randomBytes(12).toString("hex");
    const socket = socketPath(env, id);
    if (!socket) return fail("approval_disabled", "Configure APEX_HARNESS_AUTH_DIR as a private host directory to enable approval.");
    const now = Date.now();
    for (const request of requests.values()) if (!active(request) && request.deadline + duration < now) requests.delete(request.id);
    if ([...requests.values()].some((request) => request.profile === profile && active(request))) {
      return fail("approval_pending", "This profile already has a pending request.");
    }
    if (requests.size >= 64 || [...requests.values()].filter(active).length >= 8) return fail("approval_limit", "Too many recent approval requests.");
    const request = { provider, account, id, profile, method, status: "starting", deadline: now + duration };
    requests.set(id, request);
    return startApproval(request, { cliEnv, profile, socket: method === "operator-code" ? socket : null, signal });
  };
  return { handle, close: () => { for (const request of requests.values()) request.cancel?.(); } };
}

export function createClaudeApproval(options, shared = createHarnessApproval(options)) {
  return { close: shared.close, handle: async (args, context) => {
    if (Object.hasOwn(args, "provider") || (args.operation === "status" && args.requestId === undefined)) {
      return fail("bad_args", "Choose a Claude account and include its request ID when checking approval status.");
    }
    const { provider, method, ...body } = await shared.handle({ ...args, provider: "claude-code" }, context);
    if (body.status === "profile_in_use") return fail("profile_in_use", "The selected profile already uses another sign-in method.");
    if (["cli_unavailable", "auth_unavailable"].includes(body.status)) return fail("auth_unavailable", "Could not verify the selected CLI profile.");
    return body;
  } };
}

export async function submitClaudeApproval(id, code, env = process.env) {
  if (typeof id !== "string" || typeof code !== "string" || !codePattern.test(code)) return false;
  const socket = socketPath(env, id);
  if (!socket) return false;
  return new Promise((resolve) => {
    const conn = createConnection(socket);
    conn.setEncoding("utf8");
    let output = "";
    conn.setTimeout(5000, () => conn.destroy());
    conn.on("error", () => resolve(false));
    conn.on("data", (data) => {
      output += data;
      if (output.length > 32) conn.destroy();
    });
    conn.on("close", () => resolve(output === "accepted\n"));
    conn.on("connect", () => conn.write(`${code}\n`));
  });
}
