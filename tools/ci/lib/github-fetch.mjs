// @doc Async GitHub REST client for fetch-based tools: githubHeaders and retryingFetch (retries 429/5xx).
// The async twin of tools/ci/github-api.mjs (#7935 m3, #6552 row 7): one header set and one retry loop for the
// tools that talk to the GitHub REST API with `fetch` instead of github-api's synchronous curl. github-api.mjs is
// PROTECTED (merge-gate closure), so this module only reads its constants and never the other way round.
//
// Each caller keeps its own return shape (flake-tally answers `{ code, json } | { error }`, process-dashboard throws)
// and passes its own retry rule; what is shared is the loop, the headers and the default delay table.
import { REPO, RETRY_DELAYS_MS } from "../github-api.mjs";
import { proxyFetch } from "../../lib/proxy-fetch.mjs";   // #2188: Node fetch ignores HTTPS_PROXY

export { REPO, RETRY_DELAYS_MS };
export const API_ROOT = `https://api.github.com/repos/${REPO}`;
export const API_VERSION = "2022-11-28";

/** The REST headers every async client sends. `userAgent` is optional (fetch sends its own when absent). */
export function githubHeaders(token, { userAgent } = {}) {
  const h = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": API_VERSION, Authorization: `Bearer ${token}` };
  if (userAgent) h["User-Agent"] = userAgent;
  return h;
}

export const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
/** GitHub's own hiccups: rate limit and any 5xx. */
export const retryableStatus = (code) => code === 429 || code >= 500;

/**
 * fetch with a bounded retry. Attempt i (0-based) that fails retryably waits `delaysMs[i]` and tries again, so there
 * are `delaysMs.length + 1` attempts. A thrown fetch error is retried when `retryError(err)` says so, else rethrown;
 * a response whose status `retryStatus` accepts is retried, else returned. The last attempt's response is returned
 * whatever its status, and its error is thrown: the caller decides what a non-2xx means.
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{ fetch?: Function, delay?: (ms: number) => Promise<void>, delaysMs?: number[], timeoutMs?: number,
 *   retryStatus?: (code: number) => boolean, retryError?: (err: unknown) => boolean }} [opts]
 */
export async function retryingFetch(url, init = {}, opts = {}) {
  const {
    fetch = proxyFetch, delay = sleep, delaysMs = RETRY_DELAYS_MS, timeoutMs = 0,
    retryStatus = retryableStatus, retryError = () => true,
  } = opts;
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= delaysMs.length;
    let res;
    try {
      res = await fetch(url, timeoutMs ? { ...init, signal: AbortSignal.timeout(timeoutMs) } : init);
    } catch (err) {
      if (last || !retryError(err)) throw err;
      await delay(delaysMs[attempt]);
      continue;
    }
    if (last || !retryStatus(res.status)) return res;
    try { await res.body?.cancel?.(); } catch { /* the body is dropped either way */ }
    await delay(delaysMs[attempt]);
  }
}
