// apex-tools-mcp-http-cancel.test.mjs — serve-http cancels the right tool call (#11532 m1).
// A JSON-RPC id is unique only within one client: two HTTP clients that both send `id: 1` keep separate
// calls, and one client's notifications/cancelled stops only its own. A client that drops its request
// aborts that call's signal. In-process, mock mode, a fake tool call that waits on its signal; no spawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.APEX_MCP_MOCK = "1";
process.env.APEX_MCP_HTTP_PORT = "0";
process.env.PROBE_CHROME_PORT = "";
const { cmdServeHttp } = await import("../../tools/mcp/apex-tools-mcp.mjs");

/** A tool-call stand-in: each call parks until released or aborted, and records its signal. */
function fakeCalls() {
  const calls = [];
  const waiters = [];
  const call = (name, args, { signal }) => new Promise((resolve) => {
    const entry = { name, args, signal, release: () => resolve({ content: [{ type: "text", text: JSON.stringify({ ok: true, who: args.who }) }] }) };
    signal.addEventListener("abort", () => resolve({ content: [{ type: "text", text: "{}" }] }), { once: true });
    calls.push(entry);
    for (const w of waiters.splice(0)) w();
  });
  const until = async (pred) => { while (!pred()) await new Promise((r) => waiters.push(r)); };
  return { calls, call, until };
}

function post(port, body, headers = {}) {
  const req = http.request({
    host: "127.0.0.1", port, path: "/mcp", method: "POST",
    headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", ...headers },
  });
  const done = new Promise((resolve, reject) => {
    req.on("response", (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { data += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("error", reject);
  });
  req.end(JSON.stringify(body));
  return { req, done };
}

const callMsg = (who) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "apex_status", arguments: { who } } });
const cancelMsg = { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1, reason: "test" } };

async function serve(call) {
  const srv = cmdServeHttp({ call });
  if (!srv.listening) await new Promise((resolve) => srv.once("listening", resolve));
  return { srv, port: srv.address().port };
}

test("initialize assigns an Mcp-Session-Id", async () => {
  const { srv, port } = await serve(fakeCalls().call);
  try {
    const init = { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
    const a = await post(port, init).done;
    const b = await post(port, init).done;
    assert.equal(a.status, 200);
    assert.equal(typeof a.headers["mcp-session-id"], "string");
    assert.equal(a.headers["mcp-session-id"].length, 36, "a UUID");
    assert.notEqual(a.headers["mcp-session-id"], b.headers["mcp-session-id"], "each client gets its own session");
  } finally { srv.close(); }
});

test("two clients' `id: 1` calls: one client's cancel leaves the other's call running", async () => {
  const fake = fakeCalls();
  const { srv, port } = await serve(fake.call);
  try {
    const a = post(port, callMsg("a"), { "mcp-session-id": "client-a" });
    const b = post(port, callMsg("b"), { "mcp-session-id": "client-b" });
    await fake.until(() => fake.calls.length === 2);
    const callA = fake.calls.find((c) => c.args.who === "a");
    const callB = fake.calls.find((c) => c.args.who === "b");

    const cancelled = await post(port, cancelMsg, { "mcp-session-id": "client-a" }).done;
    assert.equal(cancelled.status, 204);
    assert.equal(callA.signal.aborted, true, "client a's cancel stops client a's call");
    assert.equal(callB.signal.aborted, false, "client b's call with the same id keeps running");

    callB.release();
    const answerB = await b.done;
    assert.equal(answerB.status, 200);
    const rpc = JSON.parse(answerB.body);
    assert.equal(rpc.id, 1);
    assert.equal(JSON.parse(rpc.result.content[0].text).who, "b");
    assert.equal((await a.done).status, 204, "a cancelled call sends no response");
  } finally { srv.close(); }
});

test("a cancel with no session id touches no running call", async () => {
  const fake = fakeCalls();
  const { srv, port } = await serve(fake.call);
  try {
    const a = post(port, callMsg("a"), { "mcp-session-id": "client-a" });
    await fake.until(() => fake.calls.length === 1);
    assert.equal((await post(port, cancelMsg).done).status, 204);
    assert.equal(fake.calls[0].signal.aborted, false);
    fake.calls[0].release();
    assert.equal((await a.done).status, 200);
  } finally { srv.close(); }
});

test("a dropped HTTP request aborts its call's signal", async () => {
  const fake = fakeCalls();
  const { srv, port } = await serve(fake.call);
  try {
    const a = post(port, callMsg("a"));
    const outcome = a.done.then(() => "answered", (error) => error.code);
    await fake.until(() => fake.calls.length === 1);
    const { signal } = fake.calls[0];
    assert.equal(signal.aborted, false);
    const aborted = new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    a.req.destroy();
    await aborted;
    assert.equal(signal.aborted, true);
    assert.equal(await outcome, "ECONNRESET", "the client saw its own drop, not an answer");
  } finally { srv.close(); }
});
