// The hosted canary names the failing stage (#11518 m5): a validator throw after connect is `validate`, not `connect`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSavedStatus, runHostedCanary } from "../../tools/mcp/check-chat-contract.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const argv = ["--hosted-canary", "http://127.0.0.1:9/mcp", "--expected-checkout", HEAD];

class Transport {
  constructor() { this.sessionId = undefined; }
  async close() {}
}
const clientWith = (connect) => class {
  async connect() { return connect(); }
  async close() {}
};

test("a validator throw after connect reports stage validate", async () => {
  const report = await runHostedCanary(argv, { ClientClass: clientWith(async () => {}), TransportClass: Transport,
    check: async () => { throw new TypeError("probe body is not an object"); } });
  assert.equal(report.ok, false);
  assert.equal(report.stage, "validate");
  assert.equal(report.reason, "validation_failed");
  assert.equal(report.expectedCheckout, HEAD);
});

test("a failed connect still reports stage connect", async () => {
  let checked = false;
  const report = await runHostedCanary(argv, { ClientClass: clientWith(async () => { throw new Error("refused"); }),
    TransportClass: Transport, check: async () => { checked = true; return { ok: true }; } });
  assert.equal(checked, false);
  assert.deepEqual([report.ok, report.stage, report.reason], [false, "connect", "connection_unverified"]);
});

test("saved status separates upstream file drift from checkout mismatch", () => {
  const status = {ok: true, server: {checkout: HEAD, stale: false}};
  const wrapped = {structuredContent: status};
  assert.equal(checkSavedStatus(status, HEAD).ok, true);
  assert.equal(checkSavedStatus(wrapped, HEAD).ok, true);
  const other = 'a'.repeat(40);
  assert.deepEqual(checkSavedStatus(wrapped, other), {
    ok: false, reason: 'checkout_mismatch', expectedCheckout: other,
    checkout: HEAD, sameRevision: false, watchedFilesChanged: false,
  });
  status.server.stale = true;
  assert.equal(checkSavedStatus(wrapped, HEAD).reason, 'watched_files_changed');
  delete status.server.stale;
  assert.equal(checkSavedStatus(status, HEAD).reason, 'freshness_unverified');
});

test("saved status fails closed on missing, malformed and errored replies", () => {
  const status = {ok: true, server: {checkout: HEAD, stale: false}};
  for (const invalid of [null, {}, {...status, ok: false}, {isError: true, structuredContent: status},
    {ok: true, server: {checkout: 'HEAD', stale: false}}]) {
    assert.equal(checkSavedStatus(invalid, HEAD).reason, 'invalid_status');
  }
  assert.throws(() => checkSavedStatus(status, 'main'));
});
