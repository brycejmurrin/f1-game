/** @doc Manage repository-scoped Cursor Cloud agents and runs. */
import { randomUUID } from "node:crypto";
import { validateHarnessWriteCredential } from "./apex-harness-accounts.mjs";
import { boundedBody, cursorAgentId, cursorInScope, readOrigin, remoteReader, resourceId } from "./apex-harness-sessions.mjs";

const source = "cursor-cloud-api";
const base = "https://api.cursor.com";
const fields = {
  start: ["prompt", "sessionId", "ref"],
  followup: ["sessionId", "prompt"],
  steer: ["sessionId", "prompt"],
  cancel: ["sessionId", "runId"],
  archive: ["sessionId"],
  unarchive: ["sessionId"],
};
const operations = Object.keys(fields);

export const CURSOR_CONTROL = {
  name: "apex_cursor_control", kind: "tree",
  description: "Tree — start, follow up, steer, cancel, archive or unarchive a Cursor Cloud agent in this checkout's GitHub repository. A steer can queue a follow-up. Use dryRun to preview. Check status before retrying an uncertain write.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: operations },
      sessionId: { type: "string" },
      runId: { type: "string" },
      prompt: { type: "string" },
      ref: { type: "string" },
      dryRun: { type: "boolean" },
    },
    required: ["operation"], additionalProperties: false,
  },
};

const fail = (error, message, details = {}) => ({ ok: false, source, error, message, ...details });
const validPrompt = (prompt) => typeof prompt === "string" && prompt.length <= 4096 && Boolean(prompt.trim());
const validId = (pattern, id) => typeof id === "string" && pattern.test(id);
const refusals = {
  400: {
    usage_limit_exceeded: "Cursor refused the request because its usage balance is exhausted.",
  },
  403: {
    feature_unavailable: "This operation is unavailable for the configured Cursor account.",
  },
  409: {
    agent_busy: "Cursor has an active run. Check the run before retrying.",
    agent_archived: "The Cursor agent is archived. Unarchive it before submitting a follow-up.",
    run_not_cancellable: "Cursor refused cancellation. Check the run's current status.",
  },
};

function validate({ operation, sessionId, runId, prompt, ref, ...extra }) {
  if (!Object.hasOwn(fields, operation)) return "Select a supported Cursor operation.";
  if (Object.keys(extra).some((key) => key !== "dryRun")) return "Unknown Cursor control argument.";
  const used = Object.entries({ sessionId, runId, prompt, ref }).filter(([, value]) => value !== undefined);
  if (used.some(([key]) => !fields[operation].includes(key))) return "This operation does not accept one or more supplied arguments.";
  if ((operation !== "start" || sessionId !== undefined) && !validId(cursorAgentId, sessionId)) return "Pass a bc-<uuid> sessionId.";
  if (operation === "cancel" && !validId(resourceId, runId)) return "Pass the runId to cancel.";
  if (fields[operation].includes("prompt") && !validPrompt(prompt)) return "Pass a non-empty prompt of up to 4096 characters.";
  if (ref !== undefined && (typeof ref !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(ref))) return "Pass a Git ref for the current repository.";
  return null;
}

function providerReceipt(operation, sessionId, runId, body, repository) {
  if (operation === "start") {
    if (body?.agent?.id !== sessionId || !cursorInScope(body.agent, repository)) return null;
  }
  if (operation === "start" || operation === "followup") {
    const run = body?.run;
    return run?.agentId === sessionId && validId(resourceId, run.id) ? { runId: run.id } : null;
  }
  if (operation === "steer") {
    if (body?.delivery === "queued") return { delivery: "queued" };
    if (body?.delivery === "steered" && (body.runId === undefined || validId(resourceId, body.runId))) {
      return { delivery: "steered", ...(body.runId === undefined ? {} : { runId: body.runId }) };
    }
    return null;
  }
  return body?.id === (operation === "cancel" ? runId : sessionId) ? {} : null;
}

export async function controlCursor(args, { root, signal, mock, env = process.env, fetchImpl = fetch } = {}) {
  const invalid = validate(args);
  if (invalid) return fail("bad_args", invalid);
  const { operation, prompt, ref, runId } = args;
  const requestSignal = AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
  let sessionId = args.sessionId;
  let submitted = false;
  const uncertain = () => fail("outcome_unknown", "Cursor may have accepted the request. Check agent and run status before retrying.", {
    operation, sessionId, ...(runId ? { runId } : {}),
  });
  try {
    const repository = await readOrigin(root, requestSignal);
    if (!repository) return fail("scope_required", "A GitHub origin is required for Cursor control.");
    const target = { source, operation, repository, ...(sessionId ? { sessionId } : {}), ...(runId ? { runId } : {}) };
    if (mock || args.dryRun) return { ok: true, dryRun: true, ...target, ...(ref ? { ref } : {}) };
    const writeKey = env.APEX_CURSOR_WRITE_API_KEY?.trim();
    if (!writeKey) return fail("missing_credential", "Bind a dedicated, repository-scoped APEX_CURSOR_WRITE_API_KEY on the MCP host.");
    const credential = validateHarnessWriteCredential(env, writeKey);
    if (!credential.ok) return fail(credential.error, credential.message);
    const headers = { Authorization: `Bearer ${writeKey}` };
    const read = remoteReader(base, headers, fetchImpl, requestSignal);
    let route = "/v1/agents";
    let body;
    if (operation === "start") {
      sessionId ??= `bc-${randomUUID()}`;
      body = {
        agentId: sessionId, prompt: { text: prompt }, autoCreatePR: false, workOnCurrentBranch: false,
        repos: [{ url: `https://github.com/${repository}`, ...(ref ? { startingRef: ref } : {}) }],
      };
    } else {
      route += `/${sessionId}`;
      const agent = await read(route);
      if (agent?.id !== sessionId || !cursorInScope(agent, repository)) return fail("session_out_of_scope", "The Cursor session is outside this checkout's GitHub origin.");
      if (operation === "followup" || operation === "steer") {
        route += "/runs";
        body = { prompt: { text: prompt }, ...(operation === "steer" ? { delivery: "steer" } : {}) };
      } else if (operation === "cancel") {
        const runRoute = `${route}/runs/${runId}`;
        const run = await read(runRoute);
        if (run?.id !== runId || run.agentId !== sessionId) return fail("run_out_of_scope", "The Cursor run is outside this session.");
        route = `${runRoute}/cancel`;
      } else {
        route += `/${operation}`;
      }
    }
    requestSignal.throwIfAborted();
    submitted = true;
    const response = await fetchImpl(new URL(route, base), {
      method: "POST", redirect: "error", signal: requestSignal,
      headers: { ...headers, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const known = refusals[response.status];
      if (known) {
        const error = await boundedBody(response, 8192).then(JSON.parse).catch(() => null);
        const code = error?.error?.code ?? error?.code;
        if (typeof code === "string" && Object.hasOwn(known, code)) return fail(code, known[code], { operation, sessionId });
      }
      if (!response.bodyUsed) await response.body?.cancel();
      if (response.status >= 500 || response.status === 408) return uncertain();
      const code = { 401: "provider_auth_failed", 403: "provider_auth_failed", 404: "session_not_found", 409: "provider_conflict", 429: "rate_limited" }[response.status] || "provider_error";
      return fail(code, `Cursor returned HTTP ${response.status}.`, { operation, sessionId });
    }
    const receipt = providerReceipt(operation, sessionId, runId, JSON.parse(await boundedBody(response, 2 * 1024 * 1024)), repository);
    if (!receipt) return uncertain();
    return { ok: true, ...target, sessionId, ...receipt };
  } catch (err) {
    if (submitted) return uncertain();
    if (requestSignal.aborted) return fail(signal?.aborted ? "cancelled" : "provider_timeout", "The request stopped before submitting a Cursor write.");
    return fail(err?.code || "provider_error", "Cursor could not verify the target. No write was attempted.");
  }
}
