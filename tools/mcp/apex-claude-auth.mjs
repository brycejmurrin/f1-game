/** @doc Start Claude Code approval and poll it while the operator submits the code over a private local socket. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import path from "node:path";
import { runClaude } from "../ci/claude-agents.mjs";
import { ACCOUNT_SCHEMA, harnessAccounts, harnessCliEnv, selectHarnessAccount } from "./apex-harness-accounts.mjs";

const REQUEST_ID_SCHEMA = { type: "string", pattern: "^[a-f0-9]{24}$" };
const requestPattern = new RegExp(REQUEST_ID_SCHEMA.pattern);
const accountPattern = new RegExp(ACCOUNT_SCHEMA.pattern);
const codePattern = /^[A-Za-z0-9._~+/#=-]{12,1024}$/;
const duration = 10 * 60_000;
const fail = (error, message) => ({ ok: false, error, message });
const active = (request) => ["starting", "waiting", "verifying"].includes(request.status);

export const CLAUDE_AUTH_CATALOG = {
  name: "apex_claude_auth", week: 6, kind: "tree",
  description: "Tree — begin Claude Code sign-in for an operator-configured alias, or check its request status. An operator approves at Claude and submits the code privately on the MCP host. The tool accepts no credential values. Requires a persistent MCP connection.",
  inputSchema: { type: "object", properties: { operation: { type: "string", enum: ["begin", "status"] },
    account: ACCOUNT_SCHEMA, requestId: REQUEST_ID_SCHEMA, dryRun: { type: "boolean" } },
  required: ["operation", "account"], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

function socketPath(env, id) {
  const directory = env.APEX_CLAUDE_AUTH_DIR;
  if (!requestPattern.test(id) || typeof directory !== "string" || !path.isAbsolute(directory)) return null;
  try {
    const info = lstatSync(directory);
    const socket = path.join(directory, `${id}.sock`);
    if (info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o077) === 0 && Buffer.byteLength(socket) < 100) return socket;
  } catch { /* host setup is incomplete */ }
  return null;
}

function snapshot(request) {
  return { ok: true, account: request.account, requestId: request.id, status: request.status, expiresAt: new Date(request.deadline).toISOString() };
}

async function authStatus(env, cwd, signal) {
  const result = await runClaude(["auth", "status", "--json"], { env, cwd, signal, timeoutMs: 15_000 });
  if (result.error) return null;
  try {
    const data = JSON.parse(result.stdout);
    return typeof data?.loggedIn === "boolean" && (!data.loggedIn || result.exit === 0) ? data : null;
  } catch { return null; }
}

function startApproval(request, { cliEnv, profile, socket, signal }) {
  return new Promise((resolve) => {
    let child, startupTimer, expiryTimer, checking = false, bound = false;
    let startupOutput = "";
    let answerSent = false;
    const answer = (result) => {
      if (answerSent) return;
      answerSent = true;
      clearTimeout(startupTimer);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    const dispose = () => {
      server.close();
      if (bound) {
        try { unlinkSync(socket); } catch { /* the server removed its socket */ }
      }
      child?.stdin.destroy();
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
      answer(fail("approval_unavailable", "Claude Code did not start an approval request."));
    };
    const abort = () => stop("failed");
    request.cancel = abort;
    const server = createServer((conn) => {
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
    });
    server.maxConnections = 4;
    server.on("error", () => stop("failed"));
    process.once("exit", dispose);
    startupTimer = setTimeout(abort, 15_000);
    expiryTimer = setTimeout(() => stop("expired"), duration);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();
    server.listen(socket, () => {
      bound = true;
      if (!active(request)) return dispose();
      try { chmodSync(socket, 0o600); } catch { return stop("failed"); }
      child = spawn("script", ["-q", "-e", "-E", "never", "-c", 'exec "$APEX_PRIVATE_CLAUDE_BIN" auth login --claudeai', "/dev/null"], {
        cwd: profile, detached: true, env: { ...cliEnv, SHELL: "/bin/sh", BROWSER: "/bin/false", APEX_PRIVATE_CLAUDE_BIN: cliEnv.APEX_CLAUDE_BIN || "claude" },
        stdio: ["pipe", "pipe", "ignore"],
      });
      child.stdin.on("error", () => stop("failed"));
      child.once("error", () => stop("failed"));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (text) => {
        if (request.status !== "starting") return;
        startupOutput += text;
        if (startupOutput.length > 16_384) return stop("failed");
        const url = /https:\/\/claude\.ai\/oauth\/authorize\?[A-Za-z0-9._~%=&+/-]{1,2000}(?=[\s\x07\x1b])/.exec(startupOutput)?.[0];
        if (!url) return;
        startupOutput = "";
        request.status = "waiting";
        answer({ ...snapshot(request), approvalUrl: url, operatorCommand: `node tools/mcp/claude-code-profile.mjs approve ${request.id}` });
      });
      child.once("close", async (exit) => {
        if (!active(request) || checking) return;
        if (exit !== 0 || request.status !== "verifying") return stop("failed");
        checking = true;
        const verified = await authStatus(cliEnv, profile);
        stop(verified?.loggedIn && verified.authMethod === "claude.ai" ? "authenticated" : "failed");
      });
    });
  });
}

export function createClaudeApproval({ env = process.env, mock = () => false } = {}) {
  const requests = new Map();
  const handle = async (args, { signal } = {}) => {
    const { operation, account, requestId, dryRun } = args;
    if (Object.keys(args).some((key) => !["operation", "account", "requestId", "dryRun"].includes(key)) || !["begin", "status"].includes(operation)
        || typeof account !== "string" || !accountPattern.test(account) || (dryRun !== undefined && typeof dryRun !== "boolean")
        || (operation === "begin" ? requestId !== undefined : typeof requestId !== "string" || !requestPattern.test(requestId))) {
      return fail("bad_args", "Choose a Claude account and pass a request ID only when checking status.");
    }
    if (dryRun || mock()) return { ok: true, dryRun: true, account, operation };
    const selected = selectHarnessAccount(harnessAccounts(env), "claude-code", account, env);
    if (!selected.ok) return selected;
    const profile = selected.profileDir;
    if (operation === "status") {
      const request = requests.get(requestId);
      return request?.account === account && request.profile === profile ? snapshot(request) : fail("request_not_found", "No approval request for this account on this MCP process.");
    }
    const id = randomBytes(12).toString("hex");
    const socket = socketPath(env, id);
    if (!socket) return fail("approval_disabled", "Configure APEX_CLAUDE_AUTH_DIR as a private host directory to enable approval.");
    const cliEnv = harnessCliEnv(env, "claude-code", profile);
    const signedIn = await authStatus(cliEnv, profile, signal);
    if (!signedIn) return fail("auth_unavailable", "Could not verify the selected CLI profile.");
    if (signedIn.loggedIn) return signedIn.authMethod === "claude.ai" ? { ok: true, account, status: "authenticated" }
      : fail("profile_in_use", "The selected profile already uses another sign-in method.");
    const now = Date.now();
    for (const request of requests.values()) if (!active(request) && request.deadline + duration < now) requests.delete(request.id);
    if ([...requests.values()].some((request) => request.profile === profile && active(request))) {
      return fail("approval_pending", "This profile already has a pending request.");
    }
    if (requests.size >= 64 || [...requests.values()].filter(active).length >= 8) return fail("approval_limit", "Too many recent approval requests.");
    const request = { account, id, profile, status: "starting", deadline: now + duration };
    requests.set(id, request);
    return startApproval(request, { cliEnv, profile, socket, signal });
  };
  return { handle, close: () => { for (const request of requests.values()) request.cancel?.(); } };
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
