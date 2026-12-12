/** @doc Manage registered Grok cloud agents and runs in the Apex Cloud Agents environment. */
import { randomUUID } from "node:crypto";
import { lstat, readFile, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { validateHarnessWriteCredential } from "./apex-harness-accounts.mjs";
import { boundedBody, githubRepository, readOrigin } from "./apex-harness-sessions.mjs";

const source = "grok-cloud-agents-api";
const base = "https://api.cursor.com";
const apexRepository = "brycejmurrin/f1-game";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const agentId = /^bc-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const runIdPattern = /^run-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields = {
  start: ["prompt"], status: ["sessionId", "runId"], followup: ["sessionId", "prompt"],
  steer: ["sessionId", "prompt"], cancel: ["sessionId", "runId"],
  archive: ["sessionId"], unarchive: ["sessionId"],
};

export const GROK_CONTROL = {
  name: "apex_grok_control", kind: "tree",
  description: "Tree — manage a registered Grok cloud agent. Pass runId with status to inspect that run. Use dryRun to preview.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: "object", additionalProperties: false, required: ["operation"],
    properties: {
      operation: { type: "string", enum: Object.keys(fields) },
      sessionId: { type: "string" }, runId: { type: "string", description: "Required for cancel and optional for exact run status." },
      prompt: { type: "string", maxLength: 4096 }, dryRun: { type: "boolean" },
    },
  },
};

function validate({ operation, dryRun, ...args }) {
  if (!Object.hasOwn(fields, operation)) return "Select a supported Grok operation.";
  if (dryRun !== undefined && typeof dryRun !== "boolean") return "Use a boolean dryRun.";
  if (Object.keys(args).some((key) => !fields[operation].includes(key))) return "This operation does not accept one or more supplied arguments.";
  for (const key of fields[operation]) {
    const value = args[key];
    if (key === "sessionId" && !(typeof value === "string" && agentId.test(value))) return "Pass a bc-<uuid> sessionId.";
    if (key === "runId" && !(operation === "status" && value === undefined) &&
        !(typeof value === "string" && runIdPattern.test(value))) return "Pass a run-<uuid> runId.";
    if (key === "prompt" && !(typeof value === "string" && value.trim() && value.length <= 4096)) return "Pass a prompt of 1–4096 characters.";
  }
  return null;
}

const failure = (error, message, details) => ({ ok: false, source, error, message, ...details });
const singleRepo = (record) => Array.isArray(record?.repos) && record.repos.length === 1 && githubRepository(record.repos[0]?.url) === apexRepository;
const inScope = (agent, sessionId, environmentId) => agent?.id === sessionId && singleRepo(agent) && agent.env?.id === environmentId;
const inRun = (run, sessionId, id) => run?.id === id && run.agentId === sessionId;
const runStates = new Set(["CREATING", "RUNNING", "WAITING_FOR_BACKGROUND_WORK", "FINISHED", "ERROR", "CANCELLED", "EXPIRED"]);
const providerErrors = {
  400: { usage_limit_exceeded: "The Grok Cloud Agents account has exhausted its prepaid balance." },
  403: { feature_unavailable: "The configured account does not have access to this Cloud Agents feature.",
    plan_required: "The configured account needs an eligible Grok plan." },
  409: { agent_busy: "An active run is still using this agent. Check its run status before retrying.",
    agent_archived: "Unarchive the agent before sending work.",
    run_not_cancellable: "Check the run status. The provider refused cancellation for its current state." },
  429: { rate_limit_exceeded: "The provider rate limit was exceeded. Wait before retrying." },
};

async function rejectedRequest(response, details) {
  const { status } = response;
  const retry = status === 429 && response.headers.get("Retry-After");
  if (typeof retry === "string" && /^\d{1,6}$/.test(retry)) details = { ...details, retryAfterSeconds: Number(retry) };
  const known = providerErrors[status];
  if (known) {
    const code = (await boundedBody(response, 8192).then(JSON.parse).catch(() => null))?.error?.code;
    if (typeof code === "string" && Object.hasOwn(known, code)) return failure(code, known[code], details);
  }
  if (!response.bodyUsed) await response.body?.cancel();
  const code = { 401: "provider_auth_failed", 403: "provider_auth_failed", 404: "session_not_found", 409: "provider_conflict", 429: "rate_limited" }[status] || "provider_error";
  return failure(code, `The Cloud Agents API returned HTTP ${status}.`, details);
}

class GrokReadError extends Error {
  constructor({ error, message, retryAfterSeconds }) {
    super(message);
    this.code = error;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function privateDirectory(directory) {
  if (typeof directory !== "string" || !isAbsolute(directory)) return false;
  const info = await lstat(directory).catch(() => null);
  return Boolean(info?.isDirectory() && (info.mode & 0o077) === 0 && info.uid === process.getuid());
}

function receipt(operation, body, sessionId, runId, environmentId) {
  if (operation === "start" && !inScope(body?.agent, sessionId, environmentId)) return null;
  if (operation === "start" || operation === "followup") {
    return body?.run?.agentId === sessionId && runIdPattern.test(body.run.id) ? { runId: body.run.id } : null;
  }
  if (operation === "steer") {
    if (body?.delivery === "queued") return { delivery: "queued" };
    if (body?.delivery === "steered" && runIdPattern.test(body.runId)) return { delivery: "steered", runId: body.runId };
    return null;
  }
  return body?.id === (operation === "cancel" ? runId : sessionId) ? {} : null;
}

export async function controlGrok(args, { root, signal, mock, env = process.env, fetchImpl = fetch } = {}) {
  const invalid = validate(args);
  if (invalid) return failure("bad_args", invalid);
  const { operation, runId, prompt } = args;
  let { sessionId } = args;
  const requestSignal = AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
  const target = () => ({ source, operation, repository: apexRepository, ...(sessionId && { sessionId }), ...(runId && { runId }) });
  const uncertain = () => failure("outcome_unknown", "The provider may have accepted the request. Check session and run status before retrying.", target());
  let submitted = false;
  try {
    if (await readOrigin(root, requestSignal) !== apexRepository) return failure("scope_required", "Grok control requires the Apex GitHub origin.");
    if (mock || args.dryRun) return { ok: true, ...target(), dryRun: true };
    const key = env.APEX_GROK_WRITE_API_KEY?.trim();
    if (!key) return failure("credential_scope_required", "Bind a dedicated APEX_GROK_WRITE_API_KEY for the Apex environment.");
    const credential = validateHarnessWriteCredential(env, key);
    if (!credential.ok) return failure(credential.error, credential.message);
    const environmentId = env.APEX_GROK_ENVIRONMENT_ID;
    if (!uuid.test(environmentId)) return failure("environment_required", "Configure APEX_GROK_ENVIRONMENT_ID for the Apex Cloud Agents environment.");
    const directory = env.APEX_GROK_CONTROL_STATE_DIR;
    if (!await privateDirectory(directory)) return failure("state_directory_required", "Configure a private APEX_GROK_CONTROL_STATE_DIR owned by the MCP account.");
    const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
    const request = (route, method, body) => fetchImpl(new URL(route, base), {
      method, signal: requestSignal, redirect: "error",
      headers: { ...headers, ...(body && { "Content-Type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const read = async (route) => {
      const response = await request(route, "GET");
      if (!response.ok) throw new GrokReadError(await rejectedRequest(response));
      return JSON.parse(await boundedBody(response, 2 * 1024 * 1024));
    };
    let route = "/v1/agents";
    let body;
    let register;
    if (operation === "start") {
      const environment = await read(`/v1/environments/${environmentId}`);
      if (environment?.id !== environmentId || !singleRepo(environment)) return failure("environment_out_of_scope", "The Grok environment must contain only the Apex repository.");
      sessionId = `bc-${randomUUID()}`;
      register = join(directory, sessionId);
      body = { agentId: sessionId, prompt: { text: prompt }, model: { id: "grok-4.7" },
        env: { type: "cloud", id: environmentId }, autoCreatePR: false, workOnCurrentBranch: false };
    } else {
      const adopted = (env.APEX_GROK_ALLOWED_SESSIONS || "").split(/[\s,]+/).includes(sessionId);
      const registered = await readFile(join(directory, sessionId), "utf8").catch(() => null);
      if (!adopted && registered !== environmentId) return failure("unregistered_session", "Use a session Apex launched or an operator registered.", target());
      route += `/${sessionId}`;
      const agent = await read(route);
      if (!inScope(agent, sessionId, environmentId)) return failure("session_out_of_scope", "The Grok session must belong to the configured Apex environment.", target());
      if (operation === "status") {
        const lifecycle = { ok: true, ...target(), status: safeStatus(agent.status), statusScope: "agent_lifecycle",
          ...(runIdPattern.test(agent.latestRunId) && { latestRunId: agent.latestRunId }) };
        if (runId === undefined) return lifecycle;
        const record = await read(`${route}/runs/${runId}`);
        if (!inRun(record, sessionId, runId)) return failure("run_out_of_scope", "The Grok run must belong to this session.", target());
        const run = runStates.has(record.status)
          ? { id: runId, status: record.status }
          : { id: runId, status: "UNKNOWN", statusReason: "unrecognized_run_status" };
        return { ...lifecycle, run };
      }
      if (operation === "followup" || operation === "steer") {
        route += "/runs";
        body = { prompt: { text: prompt }, ...(operation === "steer" && { delivery: "steer" }) };
      } else if (operation === "cancel") {
        route += `/runs/${runId}`;
        const run = await read(route);
        if (!inRun(run, sessionId, runId)) return failure("run_out_of_scope", "The Grok run must belong to this session.", target());
        route += "/cancel";
      } else {
        route += `/${operation}`;
      }
    }
    // Reserve the client ID before launch so a timed-out launch stays discoverable.
    if (register) await writeFile(register, environmentId, { flag: "wx", mode: 0o600 });
    requestSignal.throwIfAborted();
    submitted = true;
    const response = await request(route, "POST", body);
    if (!response.ok) {
      if (response.status === 408 || response.status >= 500) {
        await response.body?.cancel().catch(() => {});
        return uncertain();
      }
      // A definitive 4xx means no agent was launched: drop the reservation so the
      // refused id cannot pass the local registration check (#10978 row 3).
      if (register) await unlink(register).catch(() => {});
      return await rejectedRequest(response, target());
    }
    const accepted = receipt(operation, JSON.parse(await boundedBody(response, 2 * 1024 * 1024)), sessionId, runId, environmentId);
    return accepted ? { ok: true, ...target(), ...accepted } : uncertain();
  } catch (error) {
    if (submitted) return uncertain();
    if (requestSignal.aborted) return failure("aborted", "The Grok request stopped before a provider write.", target());
    if (error instanceof GrokReadError) return failure(error.code, error.message, { ...target(),
      ...(error.retryAfterSeconds !== undefined && { retryAfterSeconds: error.retryAfterSeconds }) });
    return failure("provider_error", "Grok could not verify its target or prepare the request.", target());
  }
}

function safeStatus(status) {
  return typeof status === "string" && /^[A-Z][A-Z_]{0,39}$/.test(status) ? status : "UNKNOWN";
}
