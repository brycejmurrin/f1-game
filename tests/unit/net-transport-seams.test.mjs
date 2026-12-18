/* net-transport-seams.test.mjs — the three js/net seams of #7609 (#7395 items 5, 6, 7), one block per seam.
 *
 *   1. NetTransport.STATUS + isDead(ep): the endpoint lifecycle is one frozen table and one predicate, not
 *      string literals spelt by hand at each read.
 *   2. The loopback carve: the in-memory test wire lives in js/net/transport-loopback.js (NetLoopback), loads
 *      with the agent surface beside apex-net, and NetTransport.loopback / seededRnd keep their names.
 *   2b. The rtc carve (#7928 m9): the WebRTC wire lives in js/net/transport-rtc.js (NetRtc), loads with the net stack
 *      and the phone controller, and NetTransport.rtc keeps its name.
 *   3. NetBytes.ERR + NetBytes.CODE: one typed-failure builder and one code list; nostr, scan and rendezvous
 *      build every failure through it (a count ratchet on the hand-written literal).
 *
 * Run: node --test tests/unit/net-transport-seams.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const load = (rel, name) => eval(read(rel) + ";" + name);
const manifest = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));

seedLogGlobal();
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
globalThis.NetIce = load("js/net/ice.js", "NetIce");
const NetTransport = load("js/net/transport.js", "NetTransport");
const Loopback = globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");
const Rtc = globalThis.NetRtc = load("js/net/transport-rtc.js", "NetRtc");

// Comments and string bodies out, so a count reads code only.
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ── 1. STATUS / isDead ───────────────────────────────────────────────────────
test("NetTransport.STATUS is the frozen endpoint lifecycle", () => {
  assert.deepEqual({ ...NetTransport.STATUS },
    { CONNECTING: "connecting", OPEN: "open", CLOSING: "closing", CLOSED: "closed" });
  assert.ok(Object.isFrozen(NetTransport.STATUS));
});

test("isDead is true for closing and closed only", () => {
  const { STATUS, isDead } = NetTransport;
  assert.equal(isDead({ status: STATUS.CONNECTING }), false);
  assert.equal(isDead({ status: STATUS.OPEN }), false);
  assert.equal(isDead({ status: STATUS.CLOSING }), true);
  assert.equal(isDead({ status: STATUS.CLOSED }), true);
});

test("a loopback endpoint walks the STATUS values and isDead follows the close", () => {
  const { STATUS, isDead } = NetTransport;
  const [a, b] = NetTransport.loopback({ latencyMs: 0 });
  assert.equal(a.status, STATUS.OPEN);
  assert.equal(isDead(a), false);
  a.close();
  assert.equal(a.status, STATUS.CLOSED);
  assert.ok(isDead(a) && isDead(b), "an empty queue closes the peer at once");
});

// ── 2. The loopback carve ────────────────────────────────────────────────────
test("the loopback wire lives in transport-loopback.js, not transport.js", () => {
  // transport.js without NetLoopback loaded has no wire to build: the body moved out.
  delete globalThis.NetLoopback;
  try { assert.throws(() => NetTransport.loopback({ latencyMs: 0 }), /NetLoopback is not defined/); }
  finally { globalThis.NetLoopback = Loopback; }
  assert.equal(typeof Loopback.create, "function");
  assert.equal(typeof Loopback.seededRnd, "function");
});

test("NetTransport.loopback and seededRnd keep their names and forward to NetLoopback", () => {
  const r1 = NetTransport.seededRnd(42), r2 = Loopback.seededRnd(42);
  for (let i = 0; i < 5; i++) assert.equal(r1(), r2(), "one LCG, one sequence");
  const [a, b] = NetTransport.loopback({ latencyMs: 0, rnd: NetTransport.seededRnd(1) });
  let got = null;
  b.onMessage((ch, data) => { got = [ch, data]; });
  a.pump(0); b.pump(0);
  assert.equal(a.send(NetTransport.EVENT, "hi"), true);
  b.pump(1);
  assert.deepEqual(got, [NetTransport.EVENT, "hi"]);
});

test("transport-loopback.js loads with the agent surface, before apex-net, and off the player path", () => {
  const f = "js/net/transport-loopback.js";
  const at = (list, name) => list.indexOf(name);
  const agent = manifest.LAZY_AGENT;
  // Roster positions, not source text: in LAZY_AGENT ahead of its one product-tree caller (apex-net); absent from
  // LAZY_NET (players who open VS FRIEND) and CONTROLLER (the phone controller page).
  assert.deepEqual({
    agent: at(agent, f) >= 0 && at(agent, f) < at(agent, "js/agent/apex-net.js"),
    net: at(manifest.LAZY_NET, f), controller: at(manifest.CONTROLLER, f),
  }, { agent: true, net: -1, controller: -1 });
});

// ── 2b. The rtc carve (#7928 m9) ─────────────────────────────────────────────
// A minimal RTCPeerConnection: enough for create() to build both host channels.
class FakePC {
  constructor(cfg) { this.cfg = cfg; this.connectionState = "new"; this.chans = []; }
  createDataChannel(label, o) { const ch = { label, o, readyState: "connecting", close() {} }; this.chans.push(ch); return ch; }
  close() { this.closed = true; }
}

test("the rtc wire lives in transport-rtc.js, not transport.js", () => {
  globalThis.RTCPeerConnection = FakePC;
  try {
    delete globalThis.NetRtc;
    try { assert.throws(() => NetTransport.rtc({ role: "host" }), /NetRtc is not defined/); }
    finally { globalThis.NetRtc = Rtc; }
  } finally { delete globalThis.RTCPeerConnection; }
  assert.deepEqual(Object.keys(Rtc).sort(),
    ["EVENT_CRITICAL", "EVENT_OUT_CAP", "EVENT_TERMINAL", "_test", "create"]);
});

test("NetRtc.create runs on injected deps only (no NetTransport or NetIce global)", () => {
  const poison = (name) => new Proxy({}, { get() { throw new Error(`NetRtc must not read ${name}`); } });
  const saved = { NetTransport: globalThis.NetTransport, NetIce: globalThis.NetIce };
  globalThis.NetTransport = poison("NetTransport");
  globalThis.NetIce = poison("NetIce");
  globalThis.RTCPeerConnection = FakePC;
  try {
    const { STATUS, isDead, STATE, EVENT } = NetTransport;
    const makeEndpoint = (name) => ({ name, status: STATUS.CONNECTING, pc: null });
    const ep = Rtc.create({ role: "host" }, {
      STATE, EVENT, CHANNELS: [STATE, EVENT], STATUS, isDead, makeEndpoint,
      iceServers: () => [{ urls: "stun:stun.test" }], relayOnly: () => false,
      turnFromStore: () => null, dropFetched: () => {},
    });
    assert.equal(ep.status, STATUS.CONNECTING);
    assert.equal(ep.pc.chans.length, 2);
  } finally {
    if (saved.NetTransport === undefined) delete globalThis.NetTransport; else globalThis.NetTransport = saved.NetTransport;
    if (saved.NetIce === undefined) delete globalThis.NetIce; else globalThis.NetIce = saved.NetIce;
    delete globalThis.RTCPeerConnection;
  }
});

test("NetTransport.rtc keeps its name and builds a STATUS-walking endpoint through NetRtc", () => {
  assert.equal(NetTransport.rtc({ role: "host" }), null, "no RTCPeerConnection: null, as before");
  globalThis.RTCPeerConnection = FakePC;
  try {
    const ep = NetTransport.rtc({ role: "host", restartCourier: null });
    assert.equal(ep.status, NetTransport.STATUS.CONNECTING);
    assert.deepEqual(ep.pc.chans.map((c) => [c.label, c.o]), [
      [NetTransport.STATE, { ordered: false, maxRetransmits: 0 }],
      [NetTransport.EVENT, { ordered: true }],
    ]);
    assert.equal(ep.stats().iceRestarts, 0);
    ep.close();
    assert.equal(ep.status, NetTransport.STATUS.CLOSED);
    assert.ok(NetTransport.isDead(ep) && ep.pc.closed);
  } finally { delete globalThis.RTCPeerConnection; }
});

test("transport-rtc.js loads after transport.js on the net stack and the phone controller", () => {
  const f = "js/net/transport-rtc.js";
  const after = (list) => list.indexOf(f) > list.indexOf("js/net/transport.js") && list.indexOf("js/net/transport.js") >= 0;
  assert.deepEqual({ net: after(manifest.LAZY_NET), controller: after(manifest.CONTROLLER), agent: manifest.LAZY_AGENT.indexOf(f) },
    { net: true, controller: true, agent: -1 });
});

// ── 3. NetBytes.ERR / NetBytes.CODE ──────────────────────────────────────────
test("NetBytes.ERR builds the typed failure, extra fields after the three", () => {
  assert.deepEqual(NetBytes.ERR("cancelled", ""), { ok: false, error: "cancelled", message: "" });
  assert.deepEqual(NetBytes.ERR(NetBytes.CODE.CLOCK_SKEW, "m", { advisory: true }),
    { ok: false, error: "clock_skew", message: "m", advisory: true });
  assert.deepEqual(NetBytes.ERR("x", "y", null), { ok: false, error: "x", message: "y" });
});

test("NetBytes.CODE is frozen and every value is its key in snake case", () => {
  assert.ok(Object.isFrozen(NetBytes.CODE));
  for (const [k, v] of Object.entries(NetBytes.CODE)) assert.equal(v, k.toLowerCase(), k);
});

const CONVERTED = ["js/net/nostr.js", "js/net/scan.js", "js/net/rendezvous.js"];

test("nostr, scan and rendezvous build no failure by hand (count ratchet: 0)", () => {
  for (const f of CONVERTED) {
    const src = code(read(f));
    // A hand-built `ok: false` (a private builder included) or a bare "cancelled" code: none left.
    assert.equal((src.match(/ok:\s*false|"cancelled"/g) || []).length, 0,
      `${f}: build it with NetBytes.ERR and spell the code NetBytes.CODE.CANCELLED`);
  }
});

test("every NetBytes.CODE name read in js/net exists", () => {
  const known = new Set(Object.keys(NetBytes.CODE));
  for (const f of fs.readdirSync(path.join(ROOT, "js/net")).filter((n) => n.endsWith(".js"))) {
    for (const m of read(`js/net/${f}`).matchAll(/NetBytes\.CODE\.([A-Z_]+)/g)) {
      assert.ok(known.has(m[1]), `js/net/${f}: NetBytes.CODE.${m[1]} is undefined`);
    }
  }
});
