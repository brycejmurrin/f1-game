// mcp-stdio-host.mjs — JSON-RPC envelope shared by the three JS MCP stdio servers.
// @doc Validate-and-respond JSON-RPC envelope shared by the three JS MCP stdio servers.
//
// Each server keeps its own serverInfo, instructions, tool table, callTool or
// dispatch, protocol-version negotiation, resources and cancellation. This
// module owns envelope validity, id validity, params-is-object, the
// {jsonrpc,id,result} and error shapes, and the unknown-method answer.
// Message strings stay the caller's: the three servers pin different text.
//
// order:
//   fold         apex-lsp. A bad id and bad params are one envelope error
//                (id null, -32600) checked before a missing id is a notification.
//   notify-first js-debugger. A missing id returns nothing before the id and
//                params checks, so a notification with bad params is silent.
//   params-first apex-tools. Id, then params (a notification with bad params
//                is an error), then a missing id is a notification. An empty
//                method is an envelope error when rejectEmptyMethod is set.

export function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function isJsonObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function idOk(id) {
  return id === null || typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

// "undefined": a missing key and a key holding undefined are both "no params" (lsp, js-debugger).
// "hasOwn": a present key whose value is not an object is invalid, including undefined (apex-tools).
function paramsInvalid(msg, presence) {
  const present = presence === "hasOwn" ? Object.hasOwn(msg, "params") : msg.params !== undefined;
  return present && !isJsonObject(msg.params);
}

function request(msg) {
  return { kind: "request", id: msg.id, method: msg.method, params: msg.params, msg };
}

function notification(msg) {
  return { kind: "notification", method: msg.method, params: msg.params, msg };
}

function classify(msg, policy) {
  const envelopeBad = !isJsonObject(msg)
    || msg.jsonrpc !== "2.0"
    || typeof msg.method !== "string"
    || (policy.rejectEmptyMethod && !msg.method);
  if (envelopeBad) return { kind: "response", response: rpcError(null, -32600, policy.invalidRequest) };
  const hasId = Object.hasOwn(msg, "id");
  if (policy.order === "fold") {
    if ((hasId && !idOk(msg.id)) || paramsInvalid(msg, "undefined")) {
      return { kind: "response", response: rpcError(null, -32600, policy.invalidRequest) };
    }
    return hasId ? request(msg) : notification(msg);
  }
  if (policy.order === "notify-first") {
    if (!hasId) return notification(msg);
    if (!idOk(msg.id)) return { kind: "response", response: rpcError(null, -32600, policy.invalidId) };
    if (paramsInvalid(msg, "undefined")) return { kind: "response", response: rpcError(msg.id, -32602, policy.invalidParams) };
    return request(msg);
  }
  if (policy.order !== "params-first") throw new Error(`unknown envelope order: ${policy.order}`);
  if (hasId && !idOk(msg.id)) return { kind: "response", response: rpcError(null, -32600, policy.invalidId) };
  if (paramsInvalid(msg, "hasOwn")) return { kind: "response", response: rpcError(hasId ? msg.id : null, -32602, policy.invalidParams) };
  return hasId ? request(msg) : notification(msg);
}

/** Validate `msg` and answer it. `respond` returns a response, null (send nothing), or undefined (unknown method). */
export async function handleStdioRpc(msg, policy) {
  const opened = classify(msg, policy);
  if (opened.kind === "response") return opened.response;
  if (opened.kind === "notification") {
    if (policy.onNotification) await policy.onNotification(opened);
    return null;
  }
  const answered = await policy.respond({
    id: opened.id,
    method: opened.method,
    params: opened.params,
    msg: opened.msg,
    result: (value) => rpcResult(opened.id, value),
    error: (code, message) => rpcError(opened.id, code, message),
  });
  if (answered !== undefined) return answered;
  const text = typeof policy.methodNotFound === "function" ? policy.methodNotFound(opened.method) : policy.methodNotFound;
  return rpcError(opened.id, -32601, text);
}
