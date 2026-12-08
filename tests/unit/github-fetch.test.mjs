// tools/ci/lib/github-fetch.mjs: the async GitHub client's shared retry loop and headers (#7935 m3).
import test from "node:test";
import assert from "node:assert/strict";
import { retryingFetch, githubHeaders, API_ROOT, REPO, RETRY_DELAYS_MS } from "../../tools/ci/lib/github-fetch.mjs";

const reply = (status) => ({ status, ok: status >= 200 && status < 300 });
const script = (...steps) => {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); const s = steps.shift(); if (s instanceof Error) throw s; return reply(s); } };
};

test("API_ROOT and the delay table come from github-api.mjs", () => {
  assert.equal(API_ROOT, `https://api.github.com/repos/${REPO}`);
  assert.deepEqual(RETRY_DELAYS_MS, [1000, 2000, 4000]);
});

test("githubHeaders: bearer, accept and API version; a user agent only when asked", () => {
  const h = githubHeaders("tok");
  assert.equal(h.Authorization, "Bearer tok");
  assert.equal(h.Accept, "application/vnd.github+json");
  assert.equal(h["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal("User-Agent" in h, false);
  assert.equal(githubHeaders("tok", { userAgent: "ua" })["User-Agent"], "ua");
});

test("a 5xx then a 200: one retry after the first delay", async () => {
  const s = script(502, 200), waits = [];
  const res = await retryingFetch("u", {}, { fetch: s.fetch, delay: async (ms) => { waits.push(ms); } });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [1000]);
  assert.equal(s.calls.length, 2);
});

test("a permanent 404 is returned at once", async () => {
  const s = script(404);
  const res = await retryingFetch("u", {}, { fetch: s.fetch, delay: async () => assert.fail("no wait") });
  assert.equal(res.status, 404);
});

test("the last attempt's response is returned whatever its status", async () => {
  const s = script(503, 503, 503, 503), waits = [];
  const res = await retryingFetch("u", {}, { fetch: s.fetch, delay: async (ms) => { waits.push(ms); } });
  assert.equal(res.status, 503);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  assert.equal(s.calls.length, 4);
});

test("network errors: retried by retryError, the last one is thrown", async () => {
  const s = script(new Error("fetch failed"), new Error("fetch failed"));
  await assert.rejects(retryingFetch("u", {}, { fetch: s.fetch, delay: async () => {}, delaysMs: [1] }), /fetch failed/);
  assert.equal(s.calls.length, 2);
  const t = script(new Error("bad"));
  await assert.rejects(retryingFetch("u", {}, { fetch: t.fetch, delay: async () => {}, retryError: () => false }), /bad/);
  assert.equal(t.calls.length, 1);
});

test("custom retryStatus and timeoutMs reach the request", async () => {
  const s = script(500);
  const res = await retryingFetch("u", { method: "GET" }, { fetch: s.fetch, retryStatus: (c) => c === 429, timeoutMs: 5000 });
  assert.equal(res.status, 500);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].init.method, "GET");
  assert.ok(s.calls[0].init.signal instanceof AbortSignal);
});
