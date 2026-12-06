// The three JS MCP servers share mcp-stdio-host's envelope and keep their own
// method bodies. Signatures are the pre-extract handshake and malformed table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { handleStdioRpc } from "../../tools/mcp/mcp-stdio-host.mjs";
import { handleRpc as lspRpc } from "../../tools/mcp/lsp-mcp.mjs";
import { handleRpc as dbgRpc } from "../../tools/mcp/js-debugger-mcp.mjs";
import { DebugSession } from "../../tools/mcp/js-debugger-session.mjs";
import { handleRpc as apexRpc } from "../../tools/mcp/apex-tools-mcp.mjs";

const never = { prepare() { throw new Error("unexpected tsc start"); } };

const cases = [
  ["init-supported", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pin", version: "0" } } }],
  ["init-omitted", { jsonrpc: "2.0", id: 2, method: "initialize" }],
  ["init-unsupported", { jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "1999-01-01" } }],
  ["init-version-object", { jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: {} } }],
  ["tools-list", { jsonrpc: "2.0", id: 5, method: "tools/list" }],
  ["ping", { jsonrpc: "2.0", id: 6, method: "ping" }],
  ["ping-null-id", { jsonrpc: "2.0", id: null, method: "ping" }],
  ["notify-initialized", { jsonrpc: "2.0", method: "notifications/initialized" }],
  ["notify-cancelled", { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1, reason: "pin" } }],
  ["notify-bad-params", { jsonrpc: "2.0", method: "notifications/initialized", params: [] }],
  ["non-object-null", null],
  ["non-object-true", true],
  ["non-object-text", "text"],
  ["array", []],
  ["batch", [{ jsonrpc: "2.0", id: 1, method: "ping" }]],
  ["wrong-jsonrpc", { jsonrpc: "1.0", id: 1, method: "ping" }],
  ["non-string-method", { jsonrpc: "2.0", id: 1, method: 1 }],
  ["empty-method", { jsonrpc: "2.0", id: 1, method: "" }],
  ["missing-method", { jsonrpc: "2.0", id: 1 }],
  ["bad-id", { jsonrpc: "2.0", id: {}, method: "ping" }],
  ["params-array", { jsonrpc: "2.0", id: 1, method: "ping", params: [] }],
  ["params-null", { jsonrpc: "2.0", id: 1, method: "ping", params: null }],
  ["tools-call-no-name", { jsonrpc: "2.0", id: 1, method: "tools/call", params: {} }],
  ["tools-call-name-number", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: 3 } }],
  ["tools-call-args-null", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x", arguments: null } }],
  ["tools-call-args-array", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x", arguments: [] } }],
  ["unknown-method", { jsonrpc: "2.0", id: 1, method: "no/such" }],
];

const lspInvalid = 'ERR -32600 "Invalid JSON-RPC request" id=null';
const apexInvalid = 'ERR -32600 "Invalid Request: expected a JSON-RPC 2.0 object; batches are not supported" id=null';
const expected = {
  lsp: {
    "init-supported": "OK id=1 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-omitted": "OK id=2 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-unsupported": "OK id=3 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-version-object": 'ERR -32602 "protocolVersion must be a string" id=4',
    "tools-list": "OK id=5 keys=tools",
    ping: "OK id=6 keys=",
    "ping-null-id": "OK id=null keys=",
    "notify-initialized": "NO_RESPONSE",
    "notify-cancelled": "NO_RESPONSE",
    "notify-bad-params": lspInvalid,
    "non-object-null": lspInvalid,
    "non-object-true": lspInvalid,
    "non-object-text": lspInvalid,
    array: lspInvalid,
    batch: lspInvalid,
    "wrong-jsonrpc": lspInvalid,
    "non-string-method": lspInvalid,
    "empty-method": 'ERR -32601 "Method not found" id=1',
    "missing-method": lspInvalid,
    "bad-id": lspInvalid,
    "params-array": lspInvalid,
    "params-null": lspInvalid,
    "tools-call-no-name": 'ERR -32602 "tools/call needs name and object arguments" id=1',
    "tools-call-name-number": 'ERR -32602 "tools/call needs name and object arguments" id=1',
    "tools-call-args-null": 'ERR -32602 "tools/call needs name and object arguments" id=1',
    "tools-call-args-array": 'ERR -32602 "tools/call needs name and object arguments" id=1',
    "unknown-method": 'ERR -32601 "Method not found" id=1',
  },
  "js-debugger": {
    "init-supported": "OK id=1 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-omitted": "OK id=2 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-unsupported": "OK id=3 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-version-object": "OK id=4 keys=protocolVersion,capabilities,serverInfo,instructions",
    "tools-list": "OK id=5 keys=tools",
    ping: "OK id=6 keys=",
    "ping-null-id": "OK id=null keys=",
    "notify-initialized": "NO_RESPONSE",
    "notify-cancelled": "NO_RESPONSE",
    "notify-bad-params": "NO_RESPONSE",
    "non-object-null": lspInvalid,
    "non-object-true": lspInvalid,
    "non-object-text": lspInvalid,
    array: lspInvalid,
    batch: lspInvalid,
    "wrong-jsonrpc": lspInvalid,
    "non-string-method": lspInvalid,
    "empty-method": 'ERR -32601 "Method not found" id=1',
    "missing-method": lspInvalid,
    "bad-id": 'ERR -32600 "Invalid request id" id=null',
    "params-array": 'ERR -32602 "params must be an object" id=1',
    "params-null": 'ERR -32602 "params must be an object" id=1',
    "tools-call-no-name": "OK id=1 keys=content,structuredContent,isError",
    "tools-call-name-number": "OK id=1 keys=content,structuredContent,isError",
    "tools-call-args-null": 'ERR -32602 "tools/call arguments must be an object" id=1',
    "tools-call-args-array": 'ERR -32602 "tools/call arguments must be an object" id=1',
    "unknown-method": 'ERR -32601 "Method not found" id=1',
  },
  "apex-tools": {
    "init-supported": "OK id=1 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-omitted": "OK id=2 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-unsupported": "OK id=3 keys=protocolVersion,capabilities,serverInfo,instructions",
    "init-version-object": "OK id=4 keys=protocolVersion,capabilities,serverInfo,instructions",
    "tools-list": "OK id=5 keys=tools",
    ping: "OK id=6 keys=",
    "ping-null-id": "OK id=null keys=",
    "notify-initialized": "NO_RESPONSE",
    "notify-cancelled": "NO_RESPONSE",
    "notify-bad-params": 'ERR -32602 "params must be an object" id=null',
    "non-object-null": apexInvalid,
    "non-object-true": apexInvalid,
    "non-object-text": apexInvalid,
    array: apexInvalid,
    batch: apexInvalid,
    "wrong-jsonrpc": apexInvalid,
    "non-string-method": apexInvalid,
    "empty-method": apexInvalid,
    "missing-method": apexInvalid,
    "bad-id": 'ERR -32600 "Invalid Request: id must be a string, number or null" id=null',
    "params-array": 'ERR -32602 "params must be an object" id=1',
    "params-null": 'ERR -32602 "params must be an object" id=1',
    "tools-call-no-name": 'ERR -32602 "tools/call needs a string name" id=1',
    "tools-call-name-number": 'ERR -32602 "tools/call needs a string name" id=1',
    "tools-call-args-null": 'ERR -32602 "tools/call arguments must be an object" id=1',
    "tools-call-args-array": 'ERR -32602 "tools/call arguments must be an object" id=1',
    "unknown-method": 'ERR -32601 "Method not found: no/such" id=1',
  },
};

function signature(out) {
  if (out == null) return "NO_RESPONSE";
  if (out.error) return `ERR ${out.error.code} ${JSON.stringify(out.error.message)} id=${JSON.stringify(out.id)}`;
  return `OK id=${JSON.stringify(out.id)} keys=${Object.keys(out.result || {}).join(",")}`;
}

test("each JS MCP server imports the shared envelope", () => {
  for (const rel of ["tools/mcp/lsp-mcp.mjs", "tools/mcp/js-debugger-mcp.mjs", "tools/mcp/apex-tools-mcp.mjs"]) {
    const line = readFileSync(path.join(ROOT, rel), "utf8").split("\n").find((l) => l.includes("mcp-stdio-host.mjs"));
    assert.equal(line, 'import { handleStdioRpc, rpcError } from "./mcp-stdio-host.mjs";', rel);
  }
});

test("handshake and malformed-request signatures stay the pre-extract bytes", async () => {
  const session = new DebugSession();
  const call = {
    lsp: (msg) => lspRpc(never, msg),
    "js-debugger": (msg) => dbgRpc(session, msg),
    "apex-tools": (msg) => apexRpc(msg),
  };
  for (const server of Object.keys(expected)) {
    for (const [label, msg] of cases) {
      const out = await call[server](msg);
      assert.equal(signature(out), expected[server][label], `${server} ${label}`);
      if (label === "init-supported") {
        assert.equal(out.result.protocolVersion, "2025-06-18");
        assert.equal(out.result.serverInfo.name, server === "lsp" ? "apex-lsp" : server === "js-debugger" ? "js-debugger-mcp" : "apex-tools-mcp");
      }
      if (label === "init-unsupported" && out.result) assert.equal(out.result.protocolVersion, "2025-06-18");
      if (label === "tools-list") assert.equal(Array.isArray(out.result.tools) && out.result.tools.length > 0, true);
      if (label === "ping") assert.deepEqual(out, { jsonrpc: "2.0", id: 6, result: {} });
      if (server === "js-debugger" && label === "tools-call-no-name") {
        assert.equal(out.result.isError, true);
        assert.equal(out.result.structuredContent.error, "Unknown tool: undefined");
      }
    }
  }
});

test("the helper passes a null answer through and answers an unknown method itself", async () => {
  const silent = await handleStdioRpc({ jsonrpc: "2.0", id: 7, method: "tools/call" }, {
    invalidRequest: "bad",
    methodNotFound: "missing",
    order: "fold",
    respond: () => null,
  });
  assert.equal(silent, null);
  const unknown = await handleStdioRpc({ jsonrpc: "2.0", id: "a", method: "nope" }, {
    invalidRequest: "bad",
    methodNotFound: (method) => `Method not found: ${method}`,
    order: "params-first",
    respond: () => undefined,
  });
  assert.deepEqual(unknown, { jsonrpc: "2.0", id: "a", error: { code: -32601, message: "Method not found: nope" } });
});

test("a notification with bad params is an error for lsp and apex-tools, and silent for js-debugger", async () => {
  const msg = { jsonrpc: "2.0", method: "notifications/cancelled", params: [] };
  let saw = 0;
  const note = () => { saw += 1; };
  assert.deepEqual(await handleStdioRpc(msg, { invalidRequest: "Invalid JSON-RPC request", methodNotFound: "x", order: "fold", onNotification: note, respond: () => ({}) }),
    { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } });
  assert.equal(saw, 0, "a rejected notification does not run cancellation");
  assert.equal(await handleStdioRpc(msg, { invalidRequest: "x", invalidId: "x", invalidParams: "params must be an object", methodNotFound: "x", order: "notify-first", onNotification: note, respond: () => ({}) }), null);
  assert.equal(saw, 1, "js-debugger drops the notification before the params check");
  assert.deepEqual(await handleStdioRpc(msg, { invalidRequest: "x", invalidId: "x", invalidParams: "params must be an object", methodNotFound: "x", order: "params-first", onNotification: note, respond: () => ({}) }),
    { jsonrpc: "2.0", id: null, error: { code: -32602, message: "params must be an object" } });
  assert.equal(saw, 1, "apex-tools rejects the params before cancellation");
});

test("an explicit undefined params value is absent for lsp and js-debugger, and invalid for apex-tools", async () => {
  const msg = { jsonrpc: "2.0", id: 1, method: "ping", params: undefined };
  const ping = { jsonrpc: "2.0", id: 1, result: {} };
  const respond = ({ method, result }) => method === "ping" ? result({}) : undefined;
  assert.deepEqual(await handleStdioRpc(msg, { invalidRequest: "Invalid JSON-RPC request", methodNotFound: "x", order: "fold", respond }), ping);
  assert.deepEqual(await handleStdioRpc(msg, { invalidRequest: "x", invalidId: "x", invalidParams: "params must be an object", methodNotFound: "x", order: "notify-first", respond }), ping);
  assert.deepEqual(await handleStdioRpc(msg, { invalidRequest: "x", invalidId: "id", invalidParams: "params must be an object", methodNotFound: "x", order: "params-first", rejectEmptyMethod: true, respond }),
    { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "params must be an object" } });
});
