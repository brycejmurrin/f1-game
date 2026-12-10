// @doc Bounded CDP transport and loopback target discovery for js-debugger-mcp.
import { EventEmitter } from "node:events";

export function localUrl(raw, websocket = false) {
  const u = new URL(raw);
  const hosts = ["127.0.0.1", "localhost", "[::1]"];
  if (!hosts.includes(u.hostname) || ![websocket ? "ws:" : "http:"].includes(u.protocol) ||
      u.username || u.password || u.hash || u.search) throw Error("Use an HTTP/WS loopback URL without credentials, query or fragment");
  return u;
}

// T7: /json/list also lists service_worker and worker targets; each has its own page-style
// WebSocket, so the same Debugger/Runtime session attaches to them directly. #2957: a Node
// inspector (`node --inspect[-brk]=PORT`, incl. a `node --test` child) lists `type:"node"`.
const ALL_TARGET_TYPES = ["page", "service_worker", "worker", "node"];
const TARGET_TYPES = { default: ["page", "node"], page: ["page"], service_worker: ["service_worker"], worker: ["worker"], node: ["node"], all: ALL_TARGET_TYPES };
// The default lists pages AND node targets: Chrome never lists node rows and Node never lists
// pages, so a bare `debugger_targets` on a Node port no longer returns [] (#2957).
export function presentTargets(rows, kind) {
  if (!Object.hasOwn(TARGET_TYPES, kind)) throw Error("targetType must be page, service_worker, worker, node or all");
  return rows.filter(t => TARGET_TYPES[kind].includes(t.type)).slice(0, 100);
}

export async function targets(endpoint, kind = "default") {
  return presentTargets(await discoverTargets(endpoint), kind);
}

export async function discoverTargets(endpoint) {
  const u = localUrl(endpoint);
  if (u.pathname !== "/") throw Error("Browser endpoint must be an origin, e.g. http://127.0.0.1:9222");
  let response;
  try { response = await fetch(new URL("/json/list", u), { redirect: "error", signal: AbortSignal.timeout(5000) }); }
  catch (e) { throw Error(`Cannot reach a debug endpoint at ${u.origin} (${e.cause?.code || e.name}); start Chrome with --remote-debugging-port, or Node with --inspect-brk=PORT, and check the endpoint`); }
  if (!response.ok) throw Error(`Target discovery HTTP ${response.status}`);
  const raw = await response.text();
  if (raw.length > 1024 * 1024) throw Error("Target discovery response too large");
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw Error("Malformed target discovery response");
  return rows.filter(t => t && ALL_TARGET_TYPES.includes(t.type) && typeof t.id === "string" && typeof t.url === "string")
    .map(t => ({ id: t.id, type: t.type, title: String(t.title || "").slice(0, 200), url: t.url,
      webSocketDebuggerUrl: t.webSocketDebuggerUrl }));
}

export class CdpResponseError extends Error {}
export class CdpRequestNotSent extends Error {}

export class Cdp extends EventEmitter {
  constructor(socket, timeout = 5000) {
    super();
    this.socket = socket;
    this.timeout = timeout;
    this.pending = new Map();
    this.id = 0;
    this.closed = false;
    socket.addEventListener("message", event => {
      try {
        if (typeof event.data !== "string" || event.data.length > 8 * 1024 * 1024) throw Error("CDP message exceeds 8 MiB or is not text");
        const msg = JSON.parse(event.data);
        if (Object.hasOwn(msg, "id")) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          clearTimeout(p.timer); this.pending.delete(msg.id);
          // T9: a response that arrives after its deadline still reaches the late handler.
          const error = msg.error ? new CdpResponseError(msg.error.message) : null;
          if (p.late) p.late(error, msg.result || {});
          else if (error) p.reject(error); else p.resolve(msg.result || {});
        } else if (msg.method) this.emit(msg.method, msg.params || {});
      } catch (e) { this.fail(e); socket.close(); }
    });
    socket.addEventListener("close", () => this.fail(Error("CDP connection closed")));
    socket.addEventListener("error", () => this.fail(Error("CDP connection error")));
  }
  static async open(url) {
    localUrl(url, true);
    const socket = new WebSocket(url);
    const client = new Cdp(socket);
    await new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        socket.removeEventListener("open", opened);
        client.removeListener("disconnect", failed);
        if (error) { client.close(); reject(error); } else resolve();
      };
      const opened = () => finish();
      const failed = error => finish(error);
      const timer = setTimeout(() => finish(Error("CDP connection timed out")), 5000);
      socket.addEventListener("open", opened, { once: true });
      client.once("disconnect", failed);
    });
    return client;
  }
  send(method, params = {}, timeout = this.timeout, late = null) {
    if (this.closed || this.socket.readyState !== 1) return Promise.reject(new CdpRequestNotSent("CDP is disconnected"));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (late) { const p = this.pending.get(id); p.late = late; p.timer = null; }
        else this.pending.delete(id);
        reject(Error(`${method} response timed out; execution may still be active`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(new CdpRequestNotSent(e.message, { cause: e })); }
    });
  }
  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); if (!p.late) p.reject(error); }
    this.pending.clear(); this.emit("disconnect", error);
  }
  close() { this.fail(Error("CDP detached")); this.socket.close(); }
}
