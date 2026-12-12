/* net-e2e-cli.test.mjs — #11502: the real-WebRTC harnesses and the relay probe, Node-only.
 *  1. rtc-e2e and rtc-e2e-room refuse under APEX_SUBAGENT BEFORE starting their static server (as rtc-e2e-3p
 *     does, #5712): a preload makes fetch, child_process and server listen() throw a marker, and the port is
 *     checked free afterwards.
 *  2. rtc-e2e-room rejects a bad --peers with exit 2 + usage before any server starts, and keeps a relay URL
 *     that carries its own "=" intact (--dry-run prints the parsed flags).
 *  3. nostr-probe's exported DEFAULT covers every RELAYS entry js/net/nostr.js ships.
 *
 * Run: node --test tests/unit/net-e2e-cli.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const PRELOAD = `
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const boom = (what) => () => { process.stderr.write("SERVER-SIDE-EFFECT " + what + "\\n"); process.exit(97); };
globalThis.fetch = boom("fetch");
const cp = require("node:child_process");
for (const k of ["spawn", "spawnSync", "fork", "exec", "execFile", "execSync", "execFileSync"]) cp[k] = boom(k);
const netm = require("node:net");
netm.Server.prototype.listen = boom("listen");
`;
const run = (tool, args = [], env = {}) => spawnSync(
  process.execPath,
  ["--import", `data:text/javascript,${encodeURIComponent(PRELOAD)}`, path.join(ROOT, tool), ...args],
  { cwd: ROOT, encoding: "utf8", timeout: 30000, env: { ...cleanEnv(), ...env } },
);
const listening = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(true); });
  s.once("error", () => resolve(false));
});

for (const [tool, port] of [["tools/net/rtc-e2e.mjs", 4467], ["tools/net/rtc-e2e-room.mjs", 4474]]) {
  test(`${path.basename(tool)} refuses a subagent before starting its server on ${port}`, async (t) => {
    const before = await listening(port);
    const r = run(tool, [], { APEX_SUBAGENT: "1" });
    const out = r.stdout + r.stderr;
    assert.doesNotMatch(out, /SERVER-SIDE-EFFECT/, out);
    assert.notEqual(r.status, 0, out);
    assert.match(out, /NOT RUN/, out);
    if (before) return t.skip(`port ${port} was already in use before the run; listener check not meaningful`);
    assert.equal(await listening(port), false, `a listener was left on ${port}`);
  });
}

test("rtc-e2e-room: --peers=abc exits 2 with the usage line before any server starts", () => {
  const r = run("tools/net/rtc-e2e-room.mjs", ["--peers=abc"]);
  const out = r.stdout + r.stderr;
  assert.doesNotMatch(out, /SERVER-SIDE-EFFECT/, out);
  assert.equal(r.status, 2, out);
  assert.match(r.stderr, /Usage: node tools\/net\/rtc-e2e-room\.mjs/);
});

test("rtc-e2e-room: a non-finite --delay exits 2 with usage", () => {
  const r = run("tools/net/rtc-e2e-room.mjs", ["--delay=soon"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /Usage:/);
});

test("rtc-e2e-room: a --relays value containing '=' survives intact", () => {
  const r = run("tools/net/rtc-e2e-room.mjs", ["--dry-run", "--relays=ws://h/?a=b,ws://k/?c=d", "--peers=3", "--delay=1.5"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()), { relay: "ws://h/?a=b,ws://k/?c=d", peers: 3, delay: 1.5 });
});

test("nostr-probe DEFAULT contains every RELAYS entry js/net/nostr.js ships", async () => {
  const src = readFileSync(path.join(ROOT, "js/net/nostr.js"), "utf8");
  const block = /const RELAYS = \[([\s\S]*?)\]/.exec(src);
  assert.ok(block, "js/net/nostr.js has no `const RELAYS = [...]`");
  const shipped = [...block[1].matchAll(/"(wss?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(shipped.length > 0, "RELAYS parsed empty");
  const { DEFAULT } = await import(path.join(ROOT, "tools/net/nostr-probe.mjs"));
  for (const u of shipped) assert.ok(DEFAULT.includes(u), `${u} is shipped but missing from nostr-probe DEFAULT`);
  assert.deepEqual(DEFAULT.slice(0, shipped.length), shipped, "the shipped list leads DEFAULT");
});
