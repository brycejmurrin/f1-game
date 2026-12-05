/* net-status-consts.test.mjs — #7928 m8: handshake, session and lobby name the
 * endpoint lifecycle through NetTransport.STATUS, and awaitOpen follows a
 * loopback from OPEN to CLOSED.
 *
 * Run: node --test tests/unit/net-status-consts.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedLogGlobal } from "../helpers/seed-log.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const load = (rel, name) => eval(read(rel) + ";" + name);
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

seedLogGlobal();
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
globalThis.NetIce = load("js/net/ice.js", "NetIce");
const NetTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");
const NetHandshake = load("js/net/handshake.js", "NetHandshake");

const READERS = ["js/net/handshake.js", "js/net/session.js", "js/net/lobby.js"];

test("handshake, session and lobby compare transport status against NetTransport.STATUS", () => {
  for (const f of READERS) {
    const src = code(read(f));
    const stray = src.split("\n").filter((l) => /\.status\s*(===|!==)\s*"/.test(l));
    assert.deepEqual(stray, [], f + ": compare transport.status against NetTransport.STATUS");
    assert.match(src, /NetTransport\.STATUS\./, f + " reads the lifecycle table");
  }
});

test("NetHandshake.awaitOpen walks a loopback through STATUS.OPEN and STATUS.CLOSED", async () => {
  const { STATUS } = NetTransport;
  const [a] = NetTransport.loopback({ latencyMs: 0 });
  assert.equal(a.status, STATUS.OPEN);
  assert.deepEqual(await NetHandshake.awaitOpen(a, { deadlineMs: 20000 }), { ok: true });
  a.close();
  assert.equal(a.status, STATUS.CLOSED);
  const closed = await NetHandshake.awaitOpen(a, { deadlineMs: 20000 });
  assert.equal(closed.ok, false);
  assert.equal(closed.error, "closed");
});
