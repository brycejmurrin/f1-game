// merge-train --build errors (train-403, 2026-12-08): runs 48132268831 and 48134785725 logged only
// `= merge-train error — HTTP 403`. Every --build error names its call and GitHub's message; a rate-limited call
// (429, or a 403 naming a rate limit) is `= merge-train idle`, exit 0; a permission 403 stays an error, exit 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { api, isRateLimit, githubMessage, MESSAGE_MAX } from "../../tools/ci/github-api.mjs";
import { main, namedRequest } from "../../tools/ci/merge-train.mjs";

const reply = (status, message) => () => ({ error: `HTTP ${status}`, status, ...(message ? { message } : {}) });
const build = async (request, argv = ["--build"]) => {
  const lines = [];
  const code = await main(argv, { request, log: (s) => lines.push(String(s)) });
  return { code, lines };
};

test("api(): a non-2xx keeps the bare error, its status and GitHub's message (first MESSAGE_MAX chars)", () => {
  const long = "x".repeat(MESSAGE_MAX + 50);
  const r = api("pulls/7", { token: "t", retries: [], run: () => ({ status: 0, stdout: `${JSON.stringify({ message: long })}\n403` }) });
  assert.equal(r.error, "HTTP 403");
  assert.equal(r.status, 403);
  assert.equal(r.message.length, MESSAGE_MAX);
  assert.deepEqual(api("x", { token: "t", retries: [], run: () => ({ status: 0, stdout: "\n404" }) }), { error: "HTTP 404", status: 404 });
  assert.equal(githubMessage(null), "");
});

test("isRateLimit: 429, a rate-limit 403 (primary or secondary) and api()'s flag; never a permission 403", () => {
  assert.equal(isRateLimit({ status: 429 }), true);
  assert.equal(isRateLimit({ status: 403, message: "API rate limit exceeded for user ID 1." }), true);
  assert.equal(isRateLimit({ status: 403, message: "You have exceeded a secondary rate limit." }), true);
  assert.equal(isRateLimit({ status: 403, rateLimited: true }), true);
  assert.equal(isRateLimit({ status: 403, message: "Resource not accessible by personal access token" }), false);
  assert.equal(isRateLimit({ status: 403 }), false);
});

test("namedRequest: a failed call's error names its method and path (no query) and GitHub's message", () => {
  const { request, seen } = namedRequest(reply(403, "Resource not accessible by personal access token"));
  assert.equal(request("pulls?state=open&per_page=100").error, "GET pulls: HTTP 403 — Resource not accessible by personal access token");
  assert.equal(request("git/refs/heads/train/x", { method: "DELETE" }).error, "DELETE git/refs/heads/train/x: HTTP 403 — Resource not accessible by personal access token");
  assert.equal(seen.limited, "");
  const ok = namedRequest(() => ({ json: [1] }));
  assert.deepEqual(ok.request("pulls"), { json: [1] });
});

test("--build: a rate-limited 403 is an idle naming the route, exit 0", async () => {
  const { code, lines } = await build(reply(403, "API rate limit exceeded for user ID 1."));
  assert.equal(code, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^= merge-train idle — rate-limited on GET pulls; the next run retries \(GET pulls: HTTP 403 — API rate limit exceeded/);
  assert.ok(!lines.some((l) => /merge-train error/.test(l)));
});

test("--build: a 429 and a secondary rate limit are idles too", async () => {
  for (const r of [reply(429), reply(403, "You have exceeded a secondary rate limit.")]) {
    const { code, lines } = await build(r);
    assert.equal(code, 0, lines.join("\n"));
    assert.match(lines[0], /^= merge-train idle — rate-limited on GET pulls/);
  }
});

test("--build: a permission 403 stays an error that names its call and GitHub's message, exit 1", async () => {
  const { code, lines } = await build(reply(403, "Resource not accessible by personal access token"));
  assert.equal(code, 1);
  assert.deepEqual(lines, ["= merge-train error — GET pulls: HTTP 403 — Resource not accessible by personal access token"]);
});

test("--build: a bare 403 (no message) still names its call", async () => {
  const { code, lines } = await build(reply(403));
  assert.equal(code, 1);
  assert.deepEqual(lines, ["= merge-train error — GET pulls: HTTP 403"]);
});

test("--plan is untouched: its error keeps the old bare text", async () => {
  const lines = [];
  const code = await main(["--plan"], { request: reply(403, "API rate limit exceeded"), log: (s) => lines.push(String(s)) });
  assert.equal(code, 1);
  assert.deepEqual(lines, ["= merge-train error — open PRs: HTTP 403"]);
});
