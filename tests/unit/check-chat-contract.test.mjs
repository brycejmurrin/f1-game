// The hosted canary names the failing stage (#11518 m5): a validator throw after connect is `validate`, not `connect`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHostedCanary } from "../../tools/mcp/check-chat-contract.mjs";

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
