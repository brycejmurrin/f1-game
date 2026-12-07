/** @doc Manage sessions of the dedicated F1 Claude Managed Agent. */
import {
  boundedBody, claudeAgentId, claudeManagedHeaders, claudeSessionId, githubRepository, readOrigin, remoteReader,
} from "./apex-harness-sessions.mjs";

const source = "claude-managed-api";
const base = "https://api.anthropic.com";
const repository = "brycejmurrin/f1-game";
const deployBranch = "claude/f1-game-project-26h3ng";
const environmentIdPattern = /^env_[a-z0-9]{1,150}$/i;
const eventIdPattern = /^sevt_[a-z0-9]{1,150}$/i;
const argsByOperation = {
  start: ["prompt", "ref"],
  followup: ["sessionId", "prompt"],
  steer: ["sessionId", "prompt"],
  cancel: ["sessionId"],
  archive: ["sessionId"],
};

export const CLAUDE_MANAGED_CONTROL = {
  name: "apex_claude_managed_control", kind: "tree",
  description: "Tree — start, follow up, steer, interrupt or archive a session in the dedicated F1 Claude Managed Agent. Cancel queues a turn interrupt. Preview with dryRun and verify status before retrying an uncertain write.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: Object.keys(argsByOperation) },
      sessionId: { type: "string", maxLength: 160 },
      prompt: { type: "string", minLength: 1, maxLength: 4096 },
      ref: { type: "string", maxLength: 200 },
      dryRun: { type: "boolean" },
    },
    required: ["operation"], additionalProperties: false,
  },
};

const fail = (error, message, details = {}) => ({ ok: false, source, error, message, ...details });
const message = (text) => ({ type: "user.message", content: [{ type: "text", text }] });

function validate({ operation, sessionId, prompt, ref, dryRun, ...extra }) {
  if (!Object.hasOwn(argsByOperation, operation)) return "Select a supported Claude Managed Agents operation.";
  const allowed = argsByOperation[operation];
  if (Object.keys(extra).length || (dryRun !== undefined && typeof dryRun !== "boolean") ||
      Object.entries({ sessionId, prompt, ref }).some(([key, value]) => value !== undefined && !allowed.includes(key))) {
    return "This operation received an unsupported argument.";
  }
  if (allowed.includes("sessionId") && (typeof sessionId !== "string" || !claudeSessionId.test(sessionId))) {
    return "Use a Managed Agents session ID returned by list.";
  }
  if (allowed.includes("prompt") && (typeof prompt !== "string" || !prompt.trim() || prompt.length > 4096)) {
    return "Pass a non-empty prompt of up to 4096 characters.";
  }
  if (ref !== undefined && (typeof ref !== "string" || !/^[a-z0-9][a-z0-9._/-]{0,199}$/i.test(ref) ||
      ref.includes("..") || ref.includes("//") || ref.endsWith("/") ||
      ref.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock")) || ref.endsWith("."))) {
    return "Pass a Git branch name for the F1 repository.";
  }
  return null;
}

function withinScope(session, agent, environment, sessionId) {
  if (typeof session?.id !== "string" || !claudeSessionId.test(session.id) ||
      (sessionId && sessionId !== session.id) || session.agent?.id !== agent || session.environment_id !== environment ||
      !Array.isArray(session.resources)) return false;
  const repositories = session.resources.filter((resource) => resource?.type === "github_repository");
  return repositories.length === 1 && githubRepository(repositories[0].url) === repository;
}

export async function controlClaudeManaged(args, { root, signal, mock, env = process.env, fetchImpl = fetch } = {}) {
  const invalid = validate(args);
  if (invalid) return fail("bad_args", invalid);
  const { operation, prompt, sessionId, ref = deployBranch } = args;
  const deadline = AbortSignal.timeout(15_000);
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const target = { operation, repository, ...(sessionId ? { sessionId } : { ref }) };
  const uncertain = () => fail("outcome_unknown", "Claude may have accepted the request. Check session status or the session list before retrying.", target);
  let submitted = false;
  try {
    if (await readOrigin(root, bounded) !== repository) return fail("scope_required", "Use the F1 GitHub checkout.");
    if (mock || args.dryRun) return { ok: true, source, ...target, dryRun: true };
    const key = env.APEX_CLAUDE_WRITE_API_KEY?.trim();
    if (!key) return fail("missing_credential", "Bind APEX_CLAUDE_WRITE_API_KEY to a dedicated Claude workspace key.");
    if (key === env.ANTHROPIC_API_KEY?.trim()) return fail("credential_scope_required", "Use a distinct key for Claude Managed Agents writes.");
    const agent = env.APEX_CLAUDE_AGENT_ID;
    const environment = env.APEX_CLAUDE_ENVIRONMENT_ID;
    if (!claudeAgentId.test(agent || "") || !environmentIdPattern.test(environment || "")) {
      return fail("scope_required", "Configure the dedicated F1 agent and environment IDs.");
    }
    const headers = claudeManagedHeaders(key);
    const read = remoteReader(base, headers, fetchImpl, bounded);
    let route = "/v1/sessions";
    let body;
    if (operation === "start") {
      body = {
        agent, environment_id: environment, initial_events: [message(prompt)],
        resources: [{ type: "github_repository", url: `https://github.com/${repository}`, checkout: { type: "branch", name: ref } }],
      };
    } else {
      route += `/${sessionId}`;
      const current = await read(route);
      if (!withinScope(current, agent, environment, sessionId)) {
        return fail("session_out_of_scope", "The session is outside the configured F1 agent, environment, or repository.", target);
      }
      if (current.archived_at) {
        return operation === "archive" ? { ok: true, source, ...target, archived: true } :
          fail("session_archived", "The session is archived and cannot receive events.", target);
      }
      if (operation === "archive") {
        if (current.status === "running") return fail("session_running", "Interrupt the turn and wait for idle before archiving.", target);
        route += "/archive";
      } else {
        route += "/events";
        const events = operation === "followup" ? [] : [{ type: "user.interrupt" }];
        if (prompt !== undefined) events.push(message(prompt));
        body = { events };
      }
    }
    bounded.throwIfAborted();
    submitted = true;
    const response = await fetchImpl(new URL(route, base), {
      method: "POST", redirect: "error", signal: bounded,
      headers: { ...headers, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 500 || response.status === 408) return uncertain();
      const code = { 401: "provider_auth_failed", 403: "provider_auth_failed", 404: "session_not_found", 409: "provider_conflict", 429: "rate_limited" }[response.status] ?? "provider_error";
      return fail(code, `Claude returned HTTP ${response.status}.`, target);
    }
    const receipt = JSON.parse(await boundedBody(response, 2 * 1024 * 1024));
    if (operation === "start" || operation === "archive") {
      if (!withinScope(receipt, agent, environment, sessionId) || (operation === "archive" && !receipt.archived_at)) return uncertain();
      return { ok: true, source, ...target, sessionId: receipt.id, ...(operation === "archive" ? { archived: true } : {}) };
    }
    if (!Array.isArray(receipt.data) || receipt.data.length !== body.events.length ||
        !receipt.data.every((event, index) => event?.type === body.events[index].type &&
          typeof event.id === "string" && eventIdPattern.test(event.id))) return uncertain();
    return { ok: true, source, ...target, delivery: "accepted", eventIds: receipt.data.map(({ id }) => id) };
  } catch (error) {
    if (submitted) return uncertain();
    if (signal?.aborted) return fail("cancelled", "Claude control was cancelled before submission.", target);
    if (deadline.aborted) return fail("timeout", "Claude control timed out before submission.", target);
    const known = ["provider_auth_failed", "session_not_found", "rate_limited", "response_too_large"];
    return fail(known.includes(error.code) ? error.code : "provider_error", "Claude control could not verify the session before submission.", target);
  }
}
