#!/usr/bin/env node
/**
 * @doc The one GitHub REST client: token on curl stdin, 5xx/429 backoff, ETag/304 GETs, JSON bodies; repo constants.
 * @section runner
 * @skill steward
 *
 * Extracted from the retired ready-full-cap.mjs (#3013). Since 2026-10-26
 * (docs/notes/TOOLING-CONSOLIDATION-2026-10-26.md) it is the ONLY client:
 * ci-watch's ETag client, ready-gate's no-retry client, deploy.mjs's ghApi and
 * advisoryGet and remote-group's dispatch all call it.
 *
 *   api(pathQs, opts)      → { json } | { error }   (2xx; `cached: true` on a 304 reuse)
 *   request(pathQs, opts)  → { status, json, text, etag, cached?, error?, authExpired?, redirected? }  (any status; error only
 *                            when curl failed; `authExpired` on a 401, `redirected` when a `follow` reply came off a redirect)
 *
 * `pathQs` is relative to repos/<REPO>/ or a full https:// URL.
 * opts: method (GET), body (JSON-encoded onto curl's stdin config), token
 * (else githubToken(); `anonymous: true` lets a tokenless GET go out bare),
 * etags (a Map-like url → { etag, json } store, bounded by etagMax; If-None-Match on a hit, a 304
 * reuses the stored body — free against the primary rate limit), timeoutS, follow
 * (curl -L: a job-log 302 to blob storage; curl drops the auth header off-host),
 * retries (backoff list), sleepSync, run (spawnSync stand-in), env, gh, quotaWait (opt-in: a quotaWaiter() that
 * sleeps out a quota 403/429 up to QUOTA_WAIT_CAP_MS, then retries once; #9503); api() only: allowShrink (skip the
 * body size threshold on an issues/<n> or pulls/<n> PATCH, shrinkGuard below, #9209) and expectedBody (refuse
 * when the observed body differs from the caller's original read).
 *
 * Conditional requests: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests
 * Backoff: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#handle-rate-limit-errors-appropriately
 */
import { spawnSync } from "node:child_process";
import { githubToken, NO_TOKEN_HINT } from "./github-token.mjs";

export const REPO = "brycejmurrin/f1-game";
export const DEPLOY = "claude/f1-game-project-26h3ng";

/** Backoff before each retry of a 5xx/429 (1 s, 2 s, 4 s), then the error stands. */
export const RETRY_DELAYS_MS = [1000, 2000, 4000];
/** Entries an ETag store keeps before it drops the oldest (LRU by insertion). */
export const ETAG_CACHE_MAX = 256;
const defaultSleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const urlFor = (pathQs) => /^https?:\/\//.test(pathQs) ? pathQs : `https://api.github.com/repos/${REPO}/${pathQs}`;

function requestOnce(pathQs, { run = spawnSync, env = process.env, gh, token, anonymous = false,
  method = "GET", body, etags, etagMax = ETAG_CACHE_MAX, timeoutS = 30, follow = false, deferRateLimit = false, quotaWait = null } = {}) {
  if (token === undefined) token = githubToken(gh !== undefined ? { env, gh } : { env });
  if (!token && !anonymous) return { error: NO_TOKEN_HINT };
  const url = urlFor(pathQs);
  const conditional = method === "GET" && etags;
  const prior = conditional ? etags.get(url) : undefined;
  // -w: the status code, the response ETag and Retry-After on the last line (`%header{}`, curl >= 7.84).
  const quota = deferRateLimit || !!quotaWait;
  const report = "\n%{http_code} %header{etag} %header{retry-after}" + (quota ? " %header{x-ratelimit-remaining} %header{x-ratelimit-reset}" : "") +
    (follow ? " %{num_redirects}" : "");
  const args = ["-sS", ...(follow ? ["-L"] : []), "--max-time", String(timeoutS), ...(token ? ["-K", "-"] : []),
    ...(method !== "GET" ? ["-X", method] : []), "-w", report,
    "-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28",
    // Revalidate stored HTTP responses when polling mutable CI/PR state (RFC 9111 §5.2.1.4).
    "-H", "Cache-Control: no-cache",
    ...(prior ? ["-H", `If-None-Match: ${prior.etag}`] : []),
    url];
  // `-K -` reads a curl config from stdin: the auth header and the JSON body
  // both ride there (curl's quoted-value escapes are JSON's \" and \\), so
  // neither the token nor the payload ever reaches argv.
  let input = token ? `header = "Authorization: Bearer ${token}"\n` : undefined;
  if (body !== undefined && token) {
    input += `header = "Content-Type: application/json"\ndata-binary = ${JSON.stringify(JSON.stringify(body))}\n`;
  }
  // maxBuffer: one page of 100 open PRs passed spawnSync's 1 MB default on
  // 2026-10-14 (ENOBUFS, empty stderr → "curl failed").
  const r = run("curl", args, { encoding: "utf8", maxBuffer: 64 << 20, ...(input !== undefined ? { input } : {}) });
  if (r.status !== 0) return { error: (r.stderr || r.error?.code || "curl failed").trim() };
  const out = (r.stdout || "").split("\n");
  // Split on single spaces: an absent header prints as an empty field ("429  3": no ETag, Retry-After 3).
  const fields = (out.pop() || "").replace(/\r/g, "").replace(/^\s+/, "").split(" ");
  const [codeText = "", etag = "", retryAfter = ""] = fields;
  const [remaining = "", reset = ""] = quota ? fields.slice(3, 5) : [];
  const redirects = follow ? Number(fields[quota ? 5 : 3]) || 0 : 0;
  const status = Number(codeText);
  if (status === 304 && prior) return { status: 200, json: prior.json, text: "", etag: prior.etag, cached: true };
  const text = out.join("\n");
  let json = null, bad = false;
  if (text.trim()) { try { json = JSON.parse(text); } catch { bad = true; } }
  if (conditional && status === 200 && !bad && etag) {
    etags.delete(url);
    etags.set(url, { etag, json });
    if (etags.size > etagMax) etags.delete(etags.keys().next().value);
  }
  const rateLimited = deferRateLimit && (status === 429 ||
    (status === 403 && (remaining === "0" || !!retryAfter || /rate limit/i.test(json?.message || ""))));
  return { status, json, text, etag, ...(status === 401 ? { authExpired: true } : {}), ...(redirects > 0 ? { redirected: true } : {}),
    ...(rateLimited ? { rateLimited: true } : {}), ...(retryAfter ? { retryAfter: Number(retryAfter) } : {}),
    ...(quota && remaining ? { remaining: Number(remaining) } : {}), ...(quota && reset ? { reset: Number(reset) } : {}), ...(bad ? { badJson: true } : {}) };
}

/** QUOTA WAIT (#9503 rec 2, 2026-12-08: 18:36-19:29Z no train opened, every build failed on a quota 403 after a full
 *  screen). The longest single wait for a quota reset; a longer one is not waited (the caller's idle exit stands). */
export const QUOTA_WAIT_CAP_MS = 5 * 60_000;
/** A secondary limit with no Retry-After: GitHub says "wait at least one minute before retrying" (best-practices page). */
export const SECONDARY_WAIT_MS = 60_000;

/** The shared, opt-in wait state for one process (merge-train --build): at most `capMs` per wait and `budgetMs` in
 *  all, so a job under a 15-min timeout never sleeps past it. `now`/`sleep` are the clock (fake in tests). */
export function quotaWaiter({ capMs = QUOTA_WAIT_CAP_MS, budgetMs = capMs, now = Date.now, sleep = defaultSleepSync, log = null } = {}) {
  return { capMs, budgetMs, spentMs: 0, now, sleep, log, waits: [] };
}

/** Milliseconds until a quota-limited reply may be retried, or null when it is no quota limit (a permission 403).
 *  Retry-After wins; a spent primary quota (x-ratelimit-remaining 0) waits for x-ratelimit-reset (+1 s); any other
 *  rate-limit 403/429 is a secondary limit: SECONDARY_WAIT_MS. Pure. */
export function quotaDelayMs(r, nowMs) {
  if (!r || !(r.status === 403 || r.status === 429)) return null;
  const named = /rate limit/i.test(String(r.json?.message || ""));
  const spent = r.remaining === 0;
  if (r.status === 403 && !(named || spent || r.retryAfter > 0)) return null;
  if (r.retryAfter > 0) return r.retryAfter * 1000;
  if (spent && r.reset > 0) return Math.max(0, r.reset * 1000 - nowMs) + 1000;
  return SECONDARY_WAIT_MS;
}

/** Longest Retry-After a CLI waits out in-process; a longer one is returned as the error. */
export const MAX_RETRY_AFTER_S = 10;

/** Any status back (curl failures only as `error`), with 5xx/429 retried.
 *  GitHub: with `retry-after` present, "you should not retry your request until
 *  after that many seconds has elapsed" (best-practices page, read 2026-10-26), so
 *  a 429 honours it: up to MAX_RETRY_AFTER_S it is slept, past that the 429
 *  stands (a CLI that blocks a minute looks hung); no header → the backoff list. */
export function request(pathQs, opts = {}) {
  const r = requestRetrying(pathQs, opts);
  const w = opts.quotaWait;
  if (!w || r.error) return r;
  // Opt-in (`quotaWait: quotaWaiter()`): a quota-limited reply whose reset is within the cap and the budget is slept
  // out, then the call is made once more (5xx backoff included, no second quota wait). Past the cap it returns as is.
  const d = quotaDelayMs(r, w.now());
  if (d === null || d > w.capMs || w.spentMs + d > w.budgetMs) return r;
  w.spentMs += d;
  w.waits.push({ pathQs, ms: d, status: r.status });
  w.log?.(`quota wait: ${String(opts.method || "GET").toUpperCase()} ${String(pathQs).replace(/\?.*$/, "")} got HTTP ${r.status} (rate limit); waiting ${Math.ceil(d / 1000)} s for the reset, then one retry`);
  w.sleep(d);
  return requestRetrying(pathQs, opts);
}

/** Methods whose 5xx may already have written (a POST can duplicate a comment or issue, #10647): a 5xx is returned,
 *  never re-sent. A 429 is refused before any write, so it stays retryable for every method. */
const NO_5XX_RETRY = new Set(["POST", "PATCH", "DELETE"]);

function requestRetrying(pathQs, opts) {
  const { retries = RETRY_DELAYS_MS, sleepSync: nap = defaultSleepSync } = opts;
  const writes = NO_5XX_RETRY.has(String(opts.method || "GET").toUpperCase());
  for (let attempt = 0; ; attempt++) {
    const r = requestOnce(pathQs, opts);
    if (r.rateLimited) return r;
    const retryable = r.status === 429 || (!writes && r.status >= 500 && r.status < 600);
    if (!retryable || attempt >= retries.length) return r;
    if (r.retryAfter > MAX_RETRY_AFTER_S) return r;
    nap(r.retryAfter > 0 ? r.retryAfter * 1000 : retries[attempt]);   // GitHub's problem, not ours: back off and ask again
  }
}

/** The smallest share of the current body a write may leave without an explicit opt-out (#9173 F1). */
export const SHRINK_MIN = 0.5;

/** The refusal for a write that leaves under `min` of the current body, else null. Pure. `optOut` names the
 *  caller's escape hatch. It lives here, not in lib/: a new module in github-api's imports would join merge-gate's
 *  import closure (PROTECTED_CONFIG_PATH). gh-body.mjs (#9194) can import this one instead of its own copy. */
export function shrinkRefusal(cur, next, min = SHRINK_MIN, optOut = "--allow-shrink") {
  const a = String(cur ?? "").length, b = String(next ?? "").length;
  if (!a || b >= a * min) return null;
  return `refused: the new body is ${b} chars, under ${Math.round(min * 100)}% of the current ${a} (#9173 F1: a groom wiped 7 bodies this way); pass ${optOut} if the cut is meant`;
}

/** An issue or PR itself (not its comments, reviews or labels): the paths whose `body` the shrink guard covers. */
const BODY_URL = new RegExp(`^https://api\\.github\\.com/repos/${REPO.replace(/[./]/g, "\\$&")}/(issues|pulls)/\\d+/?(\\?.*)?$`);

/** GitHub uses an explicit null for an empty body. A missing or malformed field is unreadable. */
export function githubBody(json) {
  if (json?.body === null) return "";
  if (typeof json?.body === "string") return json.body;
  return undefined;
}

/** api()'s shrink guard (#9209, #9173 F1): a PATCH of an issue/PR `body` that leaves under SHRINK_MIN of the
 *  current body is refused unless `allowShrink: true`. It reads the current body first (one GET, no ETag store);
 *  an unreadable current body refuses too, since the cut cannot be measured. `{ error, shrinkRefused }` or null. */
export function shrinkGuard(pathQs, opts = {}) {
  const { method = "GET", body, allowShrink = false, expectedBody, etags: _e, ...rest } = opts;
  if ((allowShrink && expectedBody === undefined) || String(method).toUpperCase() !== "PATCH" || typeof body?.body !== "string") return null;
  if (!BODY_URL.test(urlFor(pathQs))) return null;
  const cur = request(pathQs, rest);
  if (cur.error || !(cur.status >= 200 && cur.status < 300) || cur.badJson) {
    return { error: `shrink guard: reading the current body of ${pathQs} failed (${cur.error || `HTTP ${cur.status}`}); nothing written. Pass allowShrink: true to write unchecked`, shrinkRefused: true };
  }
  const current = githubBody(cur.json);
  if (current === undefined) return { error: `body guard: missing or malformed body for ${pathQs}; nothing written`, shrinkRefused: true };
  if (expectedBody !== undefined && current !== expectedBody) return { error: `body guard: ${pathQs} changed after the edit was prepared; nothing written`, bodyConflict: true };
  const why = allowShrink ? null : shrinkRefusal(current, body.body, SHRINK_MIN, "allowShrink: true");
  return why ? { error: `${why} (${pathQs}, nothing written)`, shrinkRefused: true } : null;
}

/** GitHub's own `message` on a non-2xx, first MESSAGE_MAX chars, or "" (train-403, 2026-12-08: a bare `HTTP 403`
 *  named neither a rate limit nor a permission). */
export const MESSAGE_MAX = 200;
export const githubMessage = (json) => String(typeof json?.message === "string" ? json.message : "").replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);

/** AUTH EXPIRED (#12854, hunt #12743 row 2): a 401 is the token dying mid-session, not a red. One thread that read it
 *  as a bare status polled the connector 2,251 times. A caller prints this ONE line and stops (steward host-watch.md). */
export const AUTH_EXPIRED_HINT = "token expired: use the connector or hand off";
/** True when a request()/api() reply (or a `{ status }`) is a 401. Pure. */
export const isAuthExpired = (r) => Boolean(r?.authExpired || r?.status === 401);

/** api()'s non-2xx shape: `error` stays the bare `HTTP <status>` (closing-refs.mjs matches it exactly); `status` and
 *  GitHub's `message` ride beside it for a caller that names the call (merge-train's --build); a 401 adds `authExpired`. */
function httpError(r) {
  const message = githubMessage(r.json);
  return { error: `HTTP ${r.status}`, status: r.status, ...(message ? { message } : {}), ...(r.rateLimited ? { rateLimited: true } : {}),
    ...(r.status === 401 ? { authExpired: true } : {}) };
}

/** True when a non-2xx reply is a rate limit: api()'s own `rateLimited`, any 429, or a 403 whose message names a
 *  (primary or secondary) rate limit. A permission 403 ("Resource not accessible …") is not. */
export const isRateLimit = (r) => Boolean(r?.rateLimited || r?.status === 429 || (r?.status === 403 && /rate limit/i.test(String(r?.message || ""))));

/**
 * The common shape: `{ json }` on 2xx (a 204 is `{ json: null }`), else `{ error }` (with `status` and GitHub's
 * `message` on an HTTP error).
 * A PATCH of an issue/PR `body` passes shrinkGuard first (`allowShrink: true` opts out).
 * @param {string} pathQs
 * @param {{ run?: typeof spawnSync, env?: NodeJS.ProcessEnv, gh?: () => string|null, retries?: number[], sleepSync?: (ms: number) => void,
 *   etags?: Map<string, {etag: string, json: any}>|null, etagMax?: number, deferRateLimit?: boolean, quotaWait?: ReturnType<typeof quotaWaiter>|null, method?: string, body?: any, token?: string|null, anonymous?: boolean, timeoutS?: number, follow?: boolean, allowShrink?: boolean, expectedBody?: string }} [opts]
 */
export function api(pathQs, opts = {}) {
  const refused = shrinkGuard(pathQs, opts);
  if (refused) return refused;
  // A prepared body edit is checked against a specific version. Leave ambiguous writes to readback.
  const r = request(pathQs, opts.expectedBody === undefined ? opts : { ...opts, retries: [] });
  if (r.error) return { error: r.error };
  if (!(r.status >= 200 && r.status < 300)) return httpError(r);
  if (r.badJson) return { error: "bad JSON" };
  return r.cached ? { json: r.json, cached: true } : { json: r.json };
}
