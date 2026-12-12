// #11507 m2: a CDN fetch failure aborts the route and is recorded, instead of
// escaping the handler and surfacing as the 30 s viewer-ready timeout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cdnRouteHandler } from "../../tools/viewer/viewer-shots.mjs";

const URL_ = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
function fakeRoute() {
  const calls = [];
  return { calls, request: () => ({ url: () => URL_ }),
    abort: async () => { calls.push(["abort"]); }, fulfill: async (o) => { calls.push(["fulfill", o]); } };
}

test("a failing fetcher aborts the route and records the could-not-fetch error", async () => {
  const failures = [], route = fakeRoute();
  const handler = cdnRouteHandler("cache", failures, (url) => { throw new Error(`could not fetch ${url}: curl: (6) host`); });
  await assert.doesNotReject(handler(route));
  assert.deepEqual(route.calls, [["abort"]]);
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /^could not fetch https:\/\/cdn\.jsdelivr\.net\//);
});

test("a working fetcher fulfils the route with the cached body", async () => {
  const failures = [], route = fakeRoute(), body = Buffer.from("export {}");
  let seen;
  await cdnRouteHandler("cache-dir", failures, (url, dir) => { seen = [url, dir]; return body; })(route);
  assert.deepEqual(seen, [URL_, "cache-dir"]);
  assert.deepEqual(route.calls, [["fulfill", { status: 200, contentType: "application/javascript", body }]]);
  assert.deepEqual(failures, []);
});
