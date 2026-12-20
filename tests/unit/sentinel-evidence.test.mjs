import { test } from "node:test";
import assert from "node:assert/strict";
import { statusFor, watchFileNumbers } from "../../tools/ci/sentinel-reconcile.mjs";

test("CRLF watch lists ignore whole-line and trailing comments just like LF", () => {
  for (const newline of ["\n", "\r\n"]) {
    assert.deepEqual(watchFileNumbers(["# 123", "#42 # retired #99", "43 # ignore #77", ""].join(newline)), [42, 43]);
  }
});

const sha = "a".repeat(40);
const url = `commits/${sha}/status`;
const green = Array.from({ length: 30 }, (_, i) => ({ context: "check-" + i, state: "success" }));
const failure = { context: "gate", state: "failure", description: "retest failed" };
const page = statuses => ({ json: { total_count: 31, state: "failure", statuses } });

test("a gate failure on the next page is visible even after 30 green statuses", () => {
  const calls = [];
  const result = statusFor(sha, path => {
    calls.push(path);
    return path === url ? page(green) : page([failure]);
  });
  assert.deepEqual(result, { reds: [failure] });
  assert.deepEqual(calls, [url, url + "?page=2"]);
});

test("an unreadable or truncated second page cannot clear a status check", () => {
  for (const [next, expected] of [
    [{ error: "HTTP 503" }, "HTTP 503"],
    [page([]), "incomplete or inconsistent status list"],
    [page([green[0]]), "missing or repeated status context"],
  ]) {
    const result = statusFor(sha, path => path === url ? page(green) : next);
    assert.equal(result.error, "commit status: page 2: " + expected);
    assert.equal(result.reds, undefined);
  }
});

test("a full page without a count or an unexplained failure is inconclusive", () => {
  for (const [json, expected] of [
    [{ state: "success", statuses: green }, "missing status count"],
    [{ state: "failure", statuses: green.slice(0, 1) }, "combined failure without a failed context"],
  ]) {
    assert.equal(statusFor(sha, () => ({ json })).error, "commit status: " + expected);
  }
});
