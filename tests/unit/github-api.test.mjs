// github-api — the shared GitHub REST helper (extracted from the retired ready-full-cap, #3013).
import test from "node:test";
import assert from "node:assert/strict";
import { api, RETRY_DELAYS_MS, shrinkGuard, shrinkRefusal, SHRINK_MIN } from "../../tools/ci/github-api.mjs";

test("api() reads past spawnSync's 1 MB default (ENOBUFS on 100 open PRs, 2026-10-14)", () => {
  let opts;
  const run = (_c, _a, o) => { opts = o; return { status: 0, stdout: "{}\n200", stderr: "" }; };
  api("pulls", { run, env: { GH_TOKEN: "t" } });
  assert.ok(opts.maxBuffer >= 16 << 20, `maxBuffer ${opts.maxBuffer} — a page of PR JSON exceeds 1 MB`);
  const failed = api("pulls", { run: () => ({ status: null, stdout: "", stderr: "", error: { code: "ENOBUFS" } }), env: { GH_TOKEN: "t" } });
  assert.match(failed.error, /ENOBUFS/, "a spawn error is named, not reported as a bare curl failure");
});

test("api() retries a transient 502 then returns JSON (W18f — shared curl door had no backoff)", () => {
  let n = 0;
  const slept = [];
  const run = () => {
    n += 1;
    if (n === 1) return { status: 0, stdout: "Server Error\n502", stderr: "" };
    return { status: 0, stdout: "{\"ok\":true}\n200", stderr: "" };
  };
  const r = api("actions/runs/1/jobs", { run, env: { GH_TOKEN: "t" }, sleepSync: (ms) => slept.push(ms) });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(n, 2);
  assert.deepEqual(slept, [RETRY_DELAYS_MS[0]]);
});

test("api() does not retry a permanent 404", () => {
  let n = 0;
  const slept = [];
  const run = () => { n += 1; return { status: 0, stdout: "missing\n404", stderr: "" }; };
  const r = api("nope", { run, env: { GH_TOKEN: "t" }, sleepSync: (ms) => slept.push(ms) });
  assert.equal(r.error, "HTTP 404");
  assert.equal(n, 1);
  assert.deepEqual(slept, []);
});

// 2026-10-26: one client for every tool (docs/notes/TOOLING-CONSOLIDATION-2026-10-26.md).
import { request, urlFor, ETAG_CACHE_MAX } from "../../tools/ci/github-api.mjs";

test("api() with an ETag store sends If-None-Match and reuses the body on a 304; without one it never does", () => {
  const etags = new Map(), seen = [];
  const reply = (stdout) => (_c, args) => { seen.push(args); return { status: 0, stdout }; };
  const env = { GH_TOKEN: "t" };
  assert.deepEqual(api("pulls/1", { env, etags, run: reply('{"n":1}\n200 W/"e1"') }), { json: { n: 1 } });
  assert.deepEqual(api("pulls/1", { env, etags, run: reply('\n304 W/"e1"') }), { json: { n: 1 }, cached: true });
  assert.ok(seen[1].includes('If-None-Match: W/"e1"'));
  api("pulls/1", { env, run: reply('{"n":1}\n200 W/"e1"') });
  assert.ok(!seen[2].some((a) => /^If-None-Match/.test(a)), "no store, no conditional GET");
  const small = new Map();
  for (const n of [1, 2, 3]) api(`x/${n}`, { env, etags: small, etagMax: 2, run: reply(`{}\n200 "e${n}"`) });
  assert.deepEqual([...small.keys()].map((u) => u.split("/").pop()), ["2", "3"], "the store is bounded, oldest out");
  assert.ok(ETAG_CACHE_MAX >= 100);
});

test("request(): a JSON body and the token ride curl's stdin config, never argv; a 4xx keeps its status", () => {
  let seen;
  const run = (_c, args, opts) => { seen = { args, opts }; return { status: 0, stdout: '{"message":"Validation Failed"}\n422' }; };
  const r = request("pulls/5", { method: "PATCH", body: { body: "line \"one\"\nline two" }, token: "SECRET", run });
  assert.equal(r.status, 422);
  assert.equal(r.json.message, "Validation Failed");
  assert.ok(seen.args.includes("-X") && seen.args.includes("PATCH"));
  assert.ok(!seen.args.some((a) => a.includes("SECRET") || a.includes("line two")), "token and payload off argv");
  const sent = JSON.parse(JSON.parse(/^data-binary = (".*")$/m.exec(seen.opts.input)[1]));
  assert.deepEqual(sent, { body: "line \"one\"\nline two" });
  assert.equal(api("pulls/5", { method: "PATCH", body: {}, token: "SECRET", run }).error, "HTTP 422");
});

test("request(): full URLs pass through, anonymous GETs carry no -K, follow adds -L", () => {
  assert.equal(urlFor("https://example.test/x"), "https://example.test/x");
  assert.equal(urlFor("pulls"), "https://api.github.com/repos/brycejmurrin/f1-game/pulls");
  let seen;
  const run = (_c, args, opts) => { seen = { args, opts }; return { status: 0, stdout: "plain log\n200" }; };
  const anon = request("actions/runs", { token: null, anonymous: true, run });
  assert.ok(!seen.args.includes("-K") && seen.opts.input === undefined);
  assert.equal(anon.badJson, true, "a text body is reported, not thrown");
  assert.equal(request("actions/runs", { token: null, run, env: {}, gh: () => null }).error.includes("GH_TOKEN"), true);
  request("actions/jobs/1/logs", { token: "t", follow: true, run });
  assert.ok(seen.args.includes("-L"));
});

test("request(): a 429 is retried like a 5xx", () => {
  const replies = ["{}\n429", '{"ok":1}\n200'];
  const slept = [];
  const r = api("x", { env: { GH_TOKEN: "t" }, sleepSync: (ms) => slept.push(ms), run: () => ({ status: 0, stdout: replies.shift() }) });
  assert.deepEqual(r, { json: { ok: 1 } });
  assert.equal(slept.length, 1);
});

test("trusted gate requests defer only verified HTTP quota without transport retries", () => {
  const call = (stdout, deferRateLimit = true) => api("pulls/7", {
    token: "t", deferRateLimit, run: () => ({ status: 0, stdout }),
    sleepSync: () => { throw new Error("an exhausted trusted read must return to the scheduler"); },
  });
  for (const response of ['{"message":"API rate limit exceeded for installation"}\n403', '{}\n403   0', '{}\n403  30', '{}\n429']) {
    assert.equal(call(response).rateLimited, true);
  }
  assert.deepEqual(call('{"message":"Resource not accessible by integration"}\n403'), { error: "HTTP 403", status: 403, message: "Resource not accessible by integration" });
  assert.deepEqual(call('{"message":"secondary rate limit"}\n403', false), { error: "HTTP 403", status: 403, message: "secondary rate limit" });
});

test("request(): a 429's Retry-After is honoured up to MAX_RETRY_AFTER_S, and a longer one is returned at once", async () => {
  const { MAX_RETRY_AFTER_S } = await import("../../tools/ci/github-api.mjs");
  const slept = [];
  const replies = ["{}\n429  3", '{"ok":1}\n200 "e"'];
  assert.deepEqual(api("x", { env: { GH_TOKEN: "t" }, sleepSync: (ms) => slept.push(ms), run: () => ({ status: 0, stdout: replies.shift() }) }), { json: { ok: 1 } });
  assert.deepEqual(slept, [3000], "Retry-After seconds, not the backoff list");
  let calls = 0;
  const long = request("x", { token: "t", sleepSync: () => { throw new Error("must not sleep"); }, run: () => (calls++, { status: 0, stdout: `{}\n429 "e" ${MAX_RETRY_AFTER_S + 50}` }) });
  assert.equal(long.status, 429); assert.equal(long.retryAfter, MAX_RETRY_AFTER_S + 50); assert.equal(calls, 1);
});

// --- shrink guard (#9209, #9173 F1): api() refuses a PATCH that cuts an issue/PR body under half, unless allowShrink: true.
const CUR = "## Goal\n" + "x".repeat(200);
/** A fake curl: a GET returns `{ body: cur }`, a PATCH echoes ok; `calls` records each method. */
function fake(cur = CUR, getStatus = 200) {
  const calls = [];
  const run = (_c, args) => {
    const i = args.indexOf("-X");
    const method = i >= 0 ? args[i + 1] : "GET";
    calls.push(method);
    return method === "GET"
      ? { status: 0, stdout: `${JSON.stringify({ body: cur })}\n${getStatus}` }
      : { status: 0, stdout: '{"ok":true}\n200' };
  };
  return { run, calls };
}
const base = { token: "t", retries: [] };

test("shrinkRefusal: under SHRINK_MIN refuses, at or over it passes, an empty current body never refuses", () => {
  assert.equal(SHRINK_MIN, 0.5);
  assert.match(shrinkRefusal("a".repeat(100), "a".repeat(49)), /49 chars, under 50% of the current 100.*--allow-shrink/);
  assert.equal(shrinkRefusal("a".repeat(100), "a".repeat(50)), null);
  assert.equal(shrinkRefusal("", "a"), null);
  assert.match(shrinkRefusal("a".repeat(10), "", SHRINK_MIN, "allowShrink: true"), /pass allowShrink: true/);
});

test("api() refuses a PATCH that leaves under half of a PR or issue body, and writes nothing", () => {
  for (const path of ["pulls/7", "issues/7", `https://api.github.com/repos/brycejmurrin/f1-game/issues/7`]) {
    const { run, calls } = fake();
    const r = api(path, { ...base, run, method: "PATCH", body: { body: "one line" } });
    assert.equal(r.shrinkRefused, true, path);
    assert.match(r.error, /refused: the new body is 8 chars.*allowShrink: true/);
    assert.deepEqual(calls, ["GET"], `${path}: only the read went out`);
  }
});

test("api() allowShrink: true opts out: no read, the PATCH goes out", () => {
  const { run, calls } = fake();
  const r = api("pulls/7", { ...base, run, method: "PATCH", body: { body: "one line" }, allowShrink: true });
  assert.deepEqual(r, { json: { ok: true } });
  assert.deepEqual(calls, ["PATCH"]);
});

test("api() checks the previous body even on an intentional shrink", () => {
  const cases = [
    [CUR, { error: "body guard: issues/7 changed after the edit was prepared; nothing written", bodyConflict: true }],
    [{ wrapped: CUR }, { error: "body guard: missing or malformed body for issues/7; nothing written", shrinkRefused: true }],
  ];
  for (const [existing, expected] of cases) {
    const { run, calls } = fake(existing);
    const r = api("issues/7", { ...base, run, method: "PATCH", body: { body: "one line" }, expectedBody: "stale copy", allowShrink: true });
    assert.deepEqual(r, expected);
    assert.deepEqual(calls, ["GET"]);
  }
  const { run, calls } = fake();
  assert.deepEqual(api("issues/7", { ...base, run, method: "PATCH", body: { body: "one line" }, expectedBody: CUR, allowShrink: true }), { json: { ok: true } });
  assert.deepEqual(calls, ["GET", "PATCH"]);
});

test("api() passes a body PATCH that keeps at least half, after reading the current body", () => {
  const { run, calls } = fake();
  const r = api("issues/7", { ...base, run, method: "PATCH", body: { body: CUR.slice(0, 150) } });
  assert.deepEqual(r, { json: { ok: true } });
  assert.deepEqual(calls, ["GET", "PATCH"]);
});

test("api() refuses when the current body cannot be read (the cut cannot be measured)", () => {
  const { run, calls } = fake(CUR, 404);
  const r = api("pulls/7", { ...base, run, method: "PATCH", body: { body: "x" } });
  assert.equal(r.shrinkRefused, true);
  assert.match(r.error, /reading the current body of pulls\/7 failed \(HTTP 404\)/);
  assert.deepEqual(calls, ["GET"]);
});

test("a prepared body edit refuses malformed or changed originals even with an explicit shrink", () => {
  for (const [value, error] of [[42, /malformed body/], [CUR + " changed", /changed after the edit/]]) {
    const { run, calls } = fake(value);
    const result = api("pulls/7", { ...base, run, method: "PATCH", body: { body: "short" }, expectedBody: CUR, allowShrink: true });
    assert.match(result.error, error);
    assert.deepEqual(calls, ["GET"]);
  }
  const { run, calls } = fake(null);
  assert.equal(api("issues/7", { ...base, run, method: "PATCH", body: { body: "first line" }, expectedBody: "" }).error, undefined);
  assert.deepEqual(calls, ["GET", "PATCH"]);
});

test("a prepared body edit leaves a 5xx PATCH for readback instead of retrying", () => {
  let writes = 0;
  const run = (_c, args) => {
    if (!args.includes("-X")) return { status: 0, stdout: `${JSON.stringify({ body: CUR })}\n200` };
    writes++;
    return { status: 0, stdout: "{}\n503" };
  };
  const result = api("issues/7", { token: "t", run, method: "PATCH", body: { body: CUR + " more" }, expectedBody: CUR });
  assert.equal(result.error, "HTTP 503");
  assert.equal(writes, 1);
});

test("shrinkGuard leaves other writes alone: comments, a state-only PATCH, POSTs, GETs", () => {
  const { run, calls } = fake();
  const o = { ...base, run };
  assert.equal(shrinkGuard("issues/comments/9", { ...o, method: "PATCH", body: { body: "x" } }), null);
  assert.equal(shrinkGuard("pulls/7", { ...o, method: "PATCH", body: { state: "closed" } }), null);
  assert.equal(shrinkGuard("issues/7/comments", { ...o, method: "POST", body: { body: "x" } }), null);
  assert.equal(shrinkGuard("pulls/7", o), null);
  assert.deepEqual(calls, [], "none of them read anything");
});

// --- quota wait (#9503 rec 2, 2026-12-08 18:36-19:29Z: every train build failed on a quota 403). Opt-in, fake clock.
import { quotaWaiter, quotaDelayMs, QUOTA_WAIT_CAP_MS, SECONDARY_WAIT_MS } from "../../tools/ci/github-api.mjs";
const NOW = 1_765_000_000_000;
const quotaRun = (replies, args = []) => (_c, a) => { args.push(a); return { status: 0, stdout: replies.shift() }; };

test("quotaWait: a spent-quota 403 sleeps until x-ratelimit-reset (+1 s), then retries once", () => {
  const slept = [];
  const w = quotaWaiter({ now: () => NOW, sleep: (ms) => slept.push(ms) });
  const reset = NOW / 1000 + 120;
  const args = [];
  const r = api("pulls", { token: "t", quotaWait: w, run: quotaRun([`{"message":"API rate limit exceeded for user ID 1."}\n403   0 ${reset}`, '[1]\n200'], args) });
  assert.deepEqual(r, { json: [1] });
  assert.deepEqual(slept, [121_000]);
  assert.equal(w.spentMs, 121_000);
  assert.ok(args[0].includes("-w") && args[0][args[0].indexOf("-w") + 1].includes("%header{x-ratelimit-reset}"), "the reset header is asked for");
});

test("quotaWait: a reset past the cap is not waited; the limited reply returns at once", () => {
  const w = quotaWaiter({ now: () => NOW, sleep: () => { throw new Error("must not sleep past the cap"); } });
  const reset = NOW / 1000 + QUOTA_WAIT_CAP_MS / 1000 + 60;
  const r = api("pulls", { token: "t", quotaWait: w, run: quotaRun([`{"message":"API rate limit exceeded"}\n403   0 ${reset}`]) });
  assert.equal(r.error, "HTTP 403");
  assert.equal(w.spentMs, 0);
});

test("quotaWait: one retry only, and one budget per waiter", () => {
  const slept = [];
  const w = quotaWaiter({ now: () => NOW, sleep: (ms) => slept.push(ms) });
  const limited = '{"message":"You have exceeded a secondary rate limit."}\n403';
  let calls = 0;
  const run = () => (calls++, { status: 0, stdout: limited });
  assert.equal(api("a", { token: "t", quotaWait: w, run }).error, "HTTP 403");
  assert.equal(calls, 2, "the first call and one retry");
  assert.deepEqual(slept, [SECONDARY_WAIT_MS]);
  // The budget defaults to the cap: 5 secondary waits fit, the 6th does not.
  for (let i = 0; i < 4; i++) api("a", { token: "t", quotaWait: w, run });
  assert.equal(slept.length, 5);
  api("a", { token: "t", quotaWait: w, run });
  assert.equal(slept.length, 5, "a spent budget waits no more");
});

test("quotaWait: a permission 403 is no quota limit (no wait), and without quotaWait nothing changes", () => {
  const w = quotaWaiter({ now: () => NOW, sleep: () => { throw new Error("no wait"); } });
  let calls = 0;
  const run = () => (calls++, { status: 0, stdout: '{"message":"Resource not accessible by integration"}\n403' });
  assert.equal(api("a", { token: "t", quotaWait: w, run }).error, "HTTP 403");
  assert.equal(calls, 1);
  calls = 0;
  assert.equal(api("a", { token: "t", sleepSync: () => {}, run: () => (calls++, { status: 0, stdout: '{"message":"API rate limit exceeded"}\n403   0 1' }) }).error, "HTTP 403");
  assert.equal(calls, 1, "a caller that did not opt in fails at once, as before");
});

test("quotaDelayMs: Retry-After wins; spent quota waits for its reset; a named limit is secondary", () => {
  assert.equal(quotaDelayMs({ status: 403, retryAfter: 30 }, NOW), 30_000);
  assert.equal(quotaDelayMs({ status: 403, remaining: 0, reset: NOW / 1000 + 10 }, NOW), 11_000);
  assert.equal(quotaDelayMs({ status: 403, remaining: 0, reset: NOW / 1000 - 10 }, NOW), 1000, "a reset already past: retry after 1 s");
  assert.equal(quotaDelayMs({ status: 429 }, NOW), SECONDARY_WAIT_MS);
  assert.equal(quotaDelayMs({ status: 403, json: { message: "secondary rate limit" } }, NOW), SECONDARY_WAIT_MS);
  assert.equal(quotaDelayMs({ status: 403, json: { message: "Resource not accessible" } }, NOW), null);
  assert.equal(quotaDelayMs({ status: 404 }, NOW), null);
});

test("a 5xx on POST/PATCH/DELETE is returned, never re-sent (#10647: a retried POST can duplicate a comment)", () => {
  for (const method of ["POST", "PATCH", "DELETE", "post"]) {
    let n = 0;
    const slept = [];
    const r = api("issues/7/comments", { token: "t", method, body: { body: "x" }, sleepSync: (ms) => slept.push(ms),
      run: () => { n += 1; return { status: 0, stdout: "{}\n502" }; } });
    assert.equal(r.error, "HTTP 502", method);
    assert.equal(n, 1, `${method} sent once`);
    assert.deepEqual(slept, [], method);
  }
});

test("a 429 on a POST is still retried: GitHub refused it before any write (#10647)", () => {
  const replies = ["{}\n429", '{"id":1}\n201'];
  let n = 0;
  const r = api("issues/7/comments", { token: "t", method: "POST", body: { body: "x" }, sleepSync: () => {},
    run: () => { n += 1; return { status: 0, stdout: replies.shift() }; } });
  assert.deepEqual(r, { json: { id: 1 } });
  assert.equal(n, 2);
});

test("a 5xx on GET or PUT is still retried (#10647 keeps idempotent backoff)", () => {
  for (const method of ["GET", "PUT"]) {
    const replies = ["{}\n503", '{"ok":1}\n200'];
    const r = api("x", { token: "t", method, sleepSync: () => {}, run: () => ({ status: 0, stdout: replies.shift() }) });
    assert.deepEqual(r, { json: { ok: 1 } }, method);
  }
});

test("a 401 names itself: request() and api() carry authExpired, the error stays the bare status (#12854)", async () => {
  const { request: req, AUTH_EXPIRED_HINT, isAuthExpired } = await import("../../tools/ci/github-api.mjs");
  const run = () => ({ status: 0, stdout: '{"message":"Bad credentials"}\n401' });
  const r = req("pulls/1", { token: "t", run });
  assert.equal(r.status, 401);
  assert.equal(r.authExpired, true);
  const a = api("pulls/1", { token: "t", run });
  assert.equal(a.error, "HTTP 401", "closing-refs matches the bare status");
  assert.equal(a.authExpired, true);
  assert.equal(isAuthExpired(a), true);
  assert.equal(isAuthExpired(api("pulls/1", { token: "t", run: () => ({ status: 0, stdout: "{}\n403" }) })), false, "a 403 is no expired token");
  assert.match(AUTH_EXPIRED_HINT, /^token expired: use the connector or hand off$/);
});

test("request() with follow reports a reply that came off a redirect (the job-log blob hop)", async () => {
  const { request: req } = await import("../../tools/ci/github-api.mjs");
  let seen;
  const hop = req("actions/jobs/9/logs", { token: "t", follow: true, run: (_c, args) => (seen = args, { status: 0, stdout: "<Error/>\n403   1" }) });
  assert.equal(hop.status, 403);
  assert.equal(hop.redirected, true);
  assert.ok(seen.at(seen.indexOf("-w") + 1).endsWith(" %{num_redirects}"));
  assert.equal(req("actions/jobs/9/logs", { token: "t", follow: true, run: () => ({ status: 0, stdout: "x\n403   0" }) }).redirected, undefined);
  assert.equal(req("pulls", { token: "t", run: () => ({ status: 0, stdout: "{}\n200" }) }).redirected, undefined);
});
