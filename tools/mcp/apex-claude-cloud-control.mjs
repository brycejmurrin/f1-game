/** @doc Launch and message scoped Claude Code cloud sessions through the native CLI. */
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readOrigin } from "./apex-harness-sessions.mjs";
import { pageClaudeReferences, runClaude } from "../ci/claude-agents.mjs";

const git = promisify(execFile);
const source = "claude-code-cloud-cli";
const repository = "brycejmurrin/f1-game";
const sessionPattern = /^(?:session_|cse_)[A-Za-z0-9_-]{1,128}$/;
const fields = { list: ["limit", "cursor"], verify: ["sessionId"], start: ["prompt"], followup: ["sessionId", "prompt"], steer: ["sessionId", "prompt"] };
const commonArgs = ["--setting-sources", "", "--strict-mcp-config"];
const launchCommand = 'exec "$APEX_CLAUDE_PTY_BIN" --setting-sources "" --strict-mcp-config --cloud="$APEX_CLAUDE_PTY_PROMPT"';

export const CLAUDE_CLOUD_CONTROL = {
  name: "apex_claude_cloud_control", kind: "tree",
  description: "Tree — launch and message F1 Claude Cloud sessions. List pages the dedicated profile registry; verify checks a reference's registration. Steer queues.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: "object", properties: {
      operation: { type: "string", enum: Object.keys(fields) },
      sessionId: { type: "string" }, prompt: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 25 }, cursor: { type: "string" }, dryRun: { type: "boolean" },
    },
    required: ["operation"], additionalProperties: false,
  },
};

const fail = (error, message, extra = {}) => ({ ok: false, source, error, message, ...extra });
const acceptedSession = (value) => typeof value === "string" && sessionPattern.test(value);
const sessionUrl = (id) => `https://claude.ai/code/${id}`;
const parseSessionReference = (value) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const prefix = "https://claude.ai/code/";
  const id = trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  return acceptedSession(id) ? id : null;
};

function validate({ operation, dryRun, ...args }) {
  if (!Object.hasOwn(fields, operation) || Object.keys(args).some((key) => !fields[operation].includes(key)) ||
      (dryRun !== undefined && typeof dryRun !== "boolean")) return "Choose list, verify, start, followup, or steer and pass only its arguments.";
  if (fields[operation].includes("sessionId") && !parseSessionReference(args.sessionId)) return "Pass a Claude Code cloud session ID or canonical session URL.";
  if (fields[operation].includes("prompt") && (typeof args.prompt !== "string" ||
      !args.prompt.trim() || args.prompt.length > 4096 || args.prompt.includes("\0"))) return "Pass a non-empty prompt up to 4096 characters.";
  if (operation === "start" && parseSessionReference(args.prompt)) {
    return "Pass a task description for start and use followup for a session ID or link.";
  }
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 25)) return "Pass a limit from 1 to 25.";
  if (args.cursor !== undefined && (typeof args.cursor !== "string" || !/^[1-9]\d{0,7}\.[a-f0-9]{64}$/.test(args.cursor))) return "Pass a cursor returned by list.";
  return null;
}

function privateDirectory(dir) {
  if (!dir || !path.isAbsolute(dir)) return false;
  const info = fs.lstatSync(dir, { throwIfNoEntry: false });
  return info?.isDirectory() && (info.mode & 0o077) === 0 && info.uid === process.getuid();
}

// The operator controls the private profile and any adopted IDs. A caller can
// never use a checkout file or a tool argument to authorize an existing session.
function sessionReferences(profile, allowed) {
  const registry = path.join(profile, "apex-f1-cloud-sessions");
  const registered = fs.lstatSync(registry, { throwIfNoEntry: false }) !== undefined;
  if (registered && !privateDirectory(registry)) throw new Error("The Claude session registry is not private.");
  const adopted = (allowed || "").split(/[,\s]+/).filter(Boolean);
  if (!adopted.every(acceptedSession)) throw new Error("An operator-configured session ID is invalid.");
  const launched = registered ? fs.readdirSync(registry, { withFileTypes: true })
    .filter((entry) => entry.isFile() && acceptedSession(entry.name)).map((entry) => entry.name).sort() : [];
  const references = new Map(adopted.map((id) => [id, "operator_adopted"]));
  for (const id of launched) if (!references.has(id)) references.set(id, "tool_launch");
  return { registry, references };
}

function signedInContext(env, profile) {
  const cliEnv = { ...env, CLAUDE_CONFIG_DIR: profile, ENABLE_CLAUDEAI_MCP_SERVERS: "false" };
  for (const key of Object.keys(cliEnv)) {
    if (/^(?:ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_)/.test(key) || key === "CCR_FORCE_BUNDLE") delete cliEnv[key];
  }
  return cliEnv;
}

async function publishedCheckout(cwd, signal) {
  const options = { cwd, signal, maxBuffer: 8192, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } };
  const command = async (...argv) => (await git("git", argv, options)).stdout.trim();
  if (await readOrigin(cwd, signal) !== repository || await command("status", "--porcelain")) return null;
  const branch = await command("symbolic-ref", "--quiet", "--short", "HEAD");
  const revision = await command("rev-parse", "HEAD");
  const ref = `refs/heads/${branch}`;
  const tracking = await command("rev-parse", "--symbolic-full-name", "@{upstream}");
  if (tracking !== `refs/remotes/origin/${branch}` || await command("rev-parse", "@{upstream}") !== revision) return null;
  return await command("ls-remote", "--exit-code", "origin", ref) === `${revision}\t${ref}` ? { branch, revision } : null;
}

export async function controlClaudeCloud(args, { root, signal, mock, env = process.env, run = runClaude } = {}) {
  const invalid = validate(args);
  if (invalid) return fail("bad_args", invalid);
  const { operation, prompt, limit = 25, cursor } = args;
  const sessionId = parseSessionReference(args.sessionId);
  const timeout = AbortSignal.timeout(45_000);
  const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const target = { operation, repository, ...(sessionId ? { sessionId } : {}) };
  const profile = env.APEX_CLAUDE_CLOUD_PROFILE_DIR;
  const uncertain = (id = sessionId) => fail("outcome_unknown", "Check the Claude session before retrying this request.", {
    ...target, submission: "unknown",
    ...(id && { sessionId: id, url: sessionUrl(id), next: { operation: "verify", sessionId: id } }),
  });
  const notStarted = (error) => fail(error || "cli_not_started", "The Claude command did not start.", { ...target, submission: "not_started" });
  let submitted = false;
  try {
    if (await readOrigin(root, bounded) !== repository) return fail("scope_required", "Use the F1 GitHub checkout.");
    if (mock || args.dryRun) return { ok: true, source, ...target, dryRun: true };
    if (!privateDirectory(profile)) return fail("profile_required", "Configure a private APEX_CLAUDE_CLOUD_PROFILE_DIR for a dedicated Claude account.");
    const { registry, references } = sessionReferences(profile, env.APEX_CLAUDE_CLOUD_ALLOWED_SESSIONS);
    if (operation === "list") {
      const items = Array.from(references, ([id, referenceSource]) => ({ id, url: sessionUrl(id), referenceSource }));
      const page = pageClaudeReferences(items, { scope: ["control", profile], cursor, limit });
      return { source, ...target, scope: "registered_references", live: false, ...page,
        ...(page.ok && { page: { rows: page.items.length } }) };
    }
    if (operation === "verify") return { ok: true, source, ...target, scope: "registered_references", live: false,
      ...(references.has(sessionId) ? { registration: "registered", referenceSource: references.get(sessionId) }
        : { registration: "unverified", next: "Check the dedicated profile's Claude Cloud picker. An operator must register an existing session before sending a follow-up." }) };
    if (sessionId && !references.has(sessionId)) return fail("session_out_of_scope", "Use a session launched by this tool or registered by the operator.", target);
    const cliEnv = signedInContext(env, profile);
    const auth = await run(["auth", "status", "--json"], { cwd: root, env: cliEnv, signal: bounded });
    if (auth.error) return fail(auth.error, "Claude CLI auth status could not be read.", target);
    // A signed-out profile exits non-zero, often with plain text: check the exit before parsing.
    let identity = null;
    if (auth.exit === 0) try { identity = JSON.parse(auth.stdout); } catch { identity = null; }
    if (identity?.loggedIn !== true || identity.authMethod !== "claude.ai") {
      return fail("profile_auth_required", "Sign in to the configured profile with claude auth login --claudeai.", target);
    }
    if (operation === "start") {
      const cwd = env.APEX_CLAUDE_CLOUD_CHECKOUT || root;
      const checkout = await publishedCheckout(cwd, bounded).catch(() => null);
      if (!checkout) return fail("checkout_not_ready", "Launch from a clean F1 checkout tracking its current branch on GitHub.", target);
      try { fs.mkdirSync(registry, { mode: 0o700 }); } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      if (!privateDirectory(registry)) return fail("profile_required", "The launch registry must stay private.", target);
      bounded.throwIfAborted();
      submitted = true;
      const result = await run(["-q", "-e", "-E", "never", "-c", launchCommand, "/dev/null"], {
        cwd, signal: bounded, executable: "script",
        env: { ...cliEnv, SHELL: "/bin/sh", APEX_CLAUDE_PTY_BIN: env.APEX_CLAUDE_BIN || "claude", APEX_CLAUDE_PTY_PROMPT: prompt },
      });
      if (result.error === "cli_unavailable") return fail("terminal_unavailable", "Install util-linux script on the MCP host.", { ...target, submission: "not_started" });
      if (result.started === false) return notStarted(result.error);
      const id = /(?:^|\r?\n)View: https:\/\/claude\.ai\/code\/((?:session_|cse_)[A-Za-z0-9_-]{1,128})(?:[?\s]|$)/.exec(result.stdout)?.[1];
      if (result.error || result.exit !== 0 || !id || /branch .* is not on GitHub/i.test(result.stdout)) {
        return uncertain(id);
      }
      try { fs.writeFileSync(path.join(registry, id), "", { mode: 0o600, flag: "wx" }); }
      catch { return uncertain(id); }
      return { ok: true, source, ...target, ...checkout, sessionId: id, url: sessionUrl(id), submission: "confirmed" };
    }
    bounded.throwIfAborted();
    submitted = true;
    const result = await run([...commonArgs, "--print", "--output-format", "json", "--cloud", sessionId], {
      cwd: root, signal: bounded, env: cliEnv, input: prompt,
    });
    if (result.started === false) return notStarted(result.error);
    if (result.error || result.exit !== 0) return uncertain();
    const receipt = JSON.parse(result.stdout);
    if (receipt.ok !== true || receipt.session_id !== sessionId) return uncertain();
    return { ok: true, source, ...target, url: sessionUrl(sessionId), delivery: "queued", submission: "confirmed" };
  } catch {
    if (submitted) return uncertain();
    if (signal?.aborted) return fail("cancelled", "Claude control was cancelled before submission.", target);
    if (timeout.aborted) return fail("timeout", "Claude control timed out before submission.", target);
    return fail("cloud_control_error", "Claude control could not verify the configured profile or session registry.", target);
  }
}
