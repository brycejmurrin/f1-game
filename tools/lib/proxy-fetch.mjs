// @doc A `fetch` honouring HTTPS_PROXY (curl-backed when Node would bypass the agent proxy) for GitHub API callers in tools/.
// proxy-fetch.mjs — a `fetch` that honours HTTPS_PROXY (#2188, 2026-10-15).
//
// Node's built-in fetch ignores HTTPS_PROXY unless the process started with
// NODE_USE_ENV_PROXY=1 (Node >= 22.21; /root/.ccr/README.md). In a cloud
// container the GitHub token is valid only through the agent proxy, so a bare
// fetch to api.github.com got `401 Bad credentials` (flake-tally) or a silent
// rate-limited 403 (verify-change's live-CI advisory never fired). curl reads
// HTTPS_PROXY and the proxy's CA bundle itself, as the shared `api()` in
// github-api.mjs already relies on.
//
// proxyFetch(url, init) answers with the subset of Response the callers use
// (status, ok, arrayBuffer, text, json). Headers travel in a curl config on
// stdin (`-K -`), never in argv, so a token is not visible in `ps`. `-L`
// follows redirects (an artifact zip lands on blob storage); curl drops the
// Authorization header when a redirect changes host, as fetch does.
// TLS verification is never disabled.
//
// BODY (#10727 L7): stdin is taken by the config, so a request body rides IN it
// as `data-raw = "<escaped>"` (data-raw: a leading @ is data, never a file name).
// A string or UTF-8 bytes go; any other body (a stream, FormData, invalid UTF-8,
// a NUL) rejects rather than leaving curl to send an empty request. With no
// Content-Type header the body is labelled as fetch labels a string:
// text/plain;charset=UTF-8 (curl's -d default would be form-urlencoded).
import { spawn } from "node:child_process";

/** True when the process's fetch would bypass a configured proxy. */
export function fetchBypassesProxy(env = process.env) {
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  return Boolean(proxy) && env.NODE_USE_ENV_PROXY !== "1";
}

const q = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, " ")}"`;
/** A config-file string that keeps every byte: curl unescapes \\ \" \n \r \t inside quotes. */
const qBody = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;

/** A fetch body as a string, or a TypeError for anything curl's config cannot carry. Pure. */
export function bodyText(body) {
  let s;
  if (typeof body === "string") s = body;
  else if (body instanceof Uint8Array) {
    try { s = new TextDecoder("utf-8", { fatal: true }).decode(body); } catch { throw new TypeError("proxy-fetch: a byte body must be valid UTF-8"); }
  } else throw new TypeError(`proxy-fetch: unsupported body type ${Object.prototype.toString.call(body)}`);
  if (s.includes("\0")) throw new TypeError("proxy-fetch: a body with a NUL byte cannot ride the curl config");
  return s;
}

/** The curl argv + stdin config for one request; throws a TypeError on a body it cannot send. Pure. */
export function curlRequest(url, { method = "GET", headers = {}, timeoutMs = 90_000, body } = {}) {
  const lines = Object.entries(headers).map(([k, v]) => `header = ${q(`${k}: ${v}`)}`);
  if (body != null) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) lines.push(`header = "Content-Type: text/plain;charset=UTF-8"`);
    lines.push(`data-raw = ${qBody(bodyText(body))}`);
  }
  const config = lines.join("\n") + "\n";
  const args = ["-sS", "-L", "--max-time", String(Math.max(1, Math.ceil(timeoutMs / 1000))),
    "-X", method, "-K", "-", "-o", "-", "-w", "%{stderr}\n__APEX_HTTP_CODE__%{http_code}", "--", url];
  return { args, config };
}

/** Status out of curl's stderr tail; null when curl wrote none. Pure. */
export function parseCurlStatus(stderr) {
  const m = /__APEX_HTTP_CODE__(\d{3})\s*$/.exec(String(stderr || ""));
  return m ? Number(m[1]) : null;
}

const response = (status, body) => ({
  status, ok: status >= 200 && status <= 299,
  arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  text: async () => body.toString("utf8"),
  json: async () => JSON.parse(body.toString("utf8")),
});

/**
 * curl-backed fetch. `spawnImpl` is injectable for tests.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string,string>, body?: string|Uint8Array, signal?: AbortSignal, timeoutMs?: number }} [init]
 */
export function curlFetch(url, init = {}, spawnImpl = spawn) {
  return new Promise((resolve, reject) => {
    if (init.signal?.aborted) return reject(init.signal.reason || new Error("aborted"));
    const { args, config } = curlRequest(url, init);   // a body it cannot carry throws: the promise rejects
    const child = spawnImpl("curl", args, { stdio: ["pipe", "pipe", "pipe"] });
    const out = [], err = [];
    const onAbort = () => { child.kill("SIGKILL"); reject(init.signal.reason || new Error("aborted")); };
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    // curl gone before it read its config (EPIPE): the close handler rejects with curl's exit; never an unhandled error.
    child.stdin.on?.("error", () => {});
    child.on("error", (e) => {
      init.signal?.removeEventListener?.("abort", onAbort);
      reject(e);
    });
    child.on("close", (code) => {
      init.signal?.removeEventListener?.("abort", onAbort);
      const stderr = Buffer.concat(err).toString("utf8");
      const status = parseCurlStatus(stderr);
      if (code !== 0 || !status) return reject(new Error(`curl: ${stderr.replace(/__APEX_HTTP_CODE__\d*\s*$/, "").trim() || `exit ${code}`}`));
      resolve(response(status, Buffer.concat(out)));
    });
    init.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdin.end(config);
  });
}

/** The fetch to use: curl when Node's own fetch would bypass the proxy. */
export function pickFetch(env = process.env) {
  return fetchBypassesProxy(env) ? (url, init) => curlFetch(url, init) : (...a) => globalThis.fetch(...a);
}

/** Drop-in fetch for GitHub API callers in tools/. */
export const proxyFetch = (url, init) => pickFetch()(url, init);
