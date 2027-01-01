/* net-transport.test.mjs — the wire, tested with no wire.
 *
 * js/net/transport.js and js/net/handshake.js are pure logic: no DOM, no
 * renderer, no game state. So they get a node --test suite rather than a
 * Playwright spec — it runs in milliseconds instead of minutes, which matters
 * because these are the modules everything else in multiplayer sits on.
 *
 * The loopback transport is the reason this is testable at all. It wires two
 * endpoints together IN PROCESS with injectable latency, jitter and loss, and
 * it only delivers when pump(now) is called — so "what happens at 40% packet
 * loss" is a deterministic question with a repeatable answer, rather than
 * something that depends on how busy the machine was.
 *
 * Run: node --test tests/unit/net-transport.test.mjs   (npm run test:net-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { deflateRawSync } from "node:zlib";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { NetworkAdversary } from "../helpers/network-adversary.mjs";
import { ROOT } from "../helpers/root.mjs";

seedLogGlobal();
const load = (rel, name) =>
  eval(fs.readFileSync(path.join(ROOT, rel), "utf8") + ";" + name);

globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");   // both bind it at call time
const NetIce = load("js/net/ice.js", "NetIce");             // transport calls NetIce.create() at eval
const NetTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");   // NetTransport.loopback binds it at call time
globalThis.NetRtc = load("js/net/transport-rtc.js", "NetRtc");   // NetTransport.rtc binds it at call time (#7928 m9)
const NetHandshake = load("js/net/handshake.js", "NetHandshake");

test("ice.js is on the net roster ahead of transport.js", () => {
  const { LAZY_NET, LAZY_NET_EDGES, CONTROLLER } = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
  for (const list of [LAZY_NET, CONTROLLER]) {
    const ice = list.indexOf("js/net/ice.js");
    const transport = list.indexOf("js/net/transport.js");
    assert.ok(ice >= 0 && transport > ice, "NetIce.create() runs while transport.js evaluates");
  }
  assert.ok(
    LAZY_NET_EDGES.some(([a, b]) => a === "js/net/ice.js" && b === "js/net/transport.js"),
    "transport.js calls NetIce.create() at eval time, so the pair is a declared edge"
  );
});

test("network adversary can reorder headers and stall each response body", async () => {
  const net = new NetworkAdversary();
  const first = net.fetch("/telemetry?lap=1");
  const second = net.fetch("/telemetry?lap=2");
  assert.deepEqual(net.requests().map(r => r.url), ["/telemetry?lap=1", "/telemetry?lap=2"]);

  // Headers for the newer request arrive first. Neither body is readable until
  // the test explicitly releases bytes, so a consumer cannot accidentally pass
  // because Node completed a fast local response.
  net.respondHeaders(2);
  const secondResponse = await second;
  let secondDone = false;
  const secondBody = secondResponse.text().then(value => { secondDone = true; return value; });
  await Promise.resolve();
  assert.equal(secondDone, false, "body must remain stalled after headers");
  net.push(2, "new");
  net.end(2);
  assert.equal(await secondBody, "new");

  net.respondHeaders(1);
  net.push(1, "old");
  net.end(1);
  assert.equal(await (await first).text(), "old");
});

test("network adversary distinguishes request failure from a mid-body disconnect", async () => {
  const net = new NetworkAdversary();
  const failed = net.fetch("/retry");
  net.fail(1, new TypeError("offline"));
  await assert.rejects(failed, /offline/);

  const dropped = net.fetch("/retry");
  net.respondHeaders(2, { headers: { "content-type": "application/json" } });
  net.push(2, "{\"partial\":");
  const body = (await dropped).text();
  net.errorBody(2, new Error("socket closed"));
  await assert.rejects(body, /socket closed/);
});

test("network adversary aborts a pending response without leaving a delivery path", async () => {
  const net = new NetworkAdversary();
  const controller = new AbortController();
  const pending = net.fetch("/slow", { signal: controller.signal });
  controller.abort(new Error("selection changed"));
  await assert.rejects(pending, /selection changed/);
  assert.equal(net.request(1).aborted, true);
  assert.throws(() => net.respondHeaders(1), /already settled/);
});

// A seeded uniform, so a loss pattern is a fact rather than a coin flip.
function seededRnd(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 0x100000000; };
}

// ---------------------------------------------------------------------------
// Loopback transport
// ---------------------------------------------------------------------------

test("nothing is delivered before its latency has elapsed", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 50, rnd: seededRnd(1) });
  const got = [];
  b.onMessage((ch, d) => got.push(d));
  a.pump(0); b.pump(0);              // establish both epochs
  a.send(NetTransport.STATE, "x");
  b.pump(10); assert.equal(got.length, 0, "arrived at 10ms");
  b.pump(49); assert.equal(got.length, 0, "arrived at 49ms");
  b.pump(50); assert.equal(got.length, 1, "should have arrived at 50ms");
});

test("loss hits the unreliable channel and never the reliable one", () => {
  // 100% loss: the state channel goes silent, the event channel must not.
  // This is the honest model — the browser genuinely does guarantee the
  // reliable channel, so simulating loss on it would test an impossible case.
  const [a, b] = NetTransport.loopback({ latencyMs: 0, loss: 1, rnd: seededRnd(2) });
  let state = 0, event = 0;
  b.onMessage((ch) => { if (ch === NetTransport.STATE) state++; else event++; });
  for (let i = 0; i < 20; i++) {
    a.send(NetTransport.STATE, i);
    a.send(NetTransport.EVENT, i);
  }
  b.pump(1);
  assert.equal(state, 0, "state channel should have dropped everything");
  assert.equal(event, 20, "event channel must be lossless");
});

test("partial loss is reproducible for a given seed", () => {
  function run() {
    const [a, b] = NetTransport.loopback({ latencyMs: 0, loss: 0.4, rnd: seededRnd(99) });
    const got = [];
    b.onMessage((ch, d) => got.push(d));
    for (let i = 0; i < 100; i++) a.send(NetTransport.STATE, i);
    b.pump(1);
    return got.join(",");
  }
  assert.equal(run(), run(), "same seed must drop the same packets");
  const [a, b] = NetTransport.loopback({ latencyMs: 0, loss: 0.4, rnd: seededRnd(99) });
  let n = 0;
  b.onMessage(() => n++);
  for (let i = 0; i < 100; i++) a.send(NetTransport.STATE, i);
  b.pump(1);
  assert.ok(n > 40 && n < 80, `~60 of 100 should survive 40% loss, got ${n}`);
});

test("the reliable channel preserves send order", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 20, rnd: seededRnd(3) });
  const got = [];
  b.onMessage((ch, d) => got.push(d));
  a.pump(0); b.pump(0);              // establish both epochs — see loopback()
  for (let i = 0; i < 10; i++) a.send(NetTransport.EVENT, i);
  b.pump(100);
  assert.equal(got.join(","), "0,1,2,3,4,5,6,7,8,9");
});

test("traffic flows both ways and close is seen by both ends", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(4) });
  let toA = 0;
  a.onMessage(() => toA++);
  b.send(NetTransport.EVENT, "hi");
  a.pump(1);
  assert.equal(toA, 1, "b -> a should deliver");

  const closed = [];
  a.onClose(() => closed.push("a"));
  b.onClose(() => closed.push("b"));
  a.close();
  assert.deepEqual(closed.sort(), ["a", "b"], "both ends should be notified");
  assert.equal(a.send(NetTransport.EVENT, "x"), false, "send after close must fail");
});

test("a throwing message handler cannot take down the transport", () => {
  // A rendering bug upstream must not read as a dropped connection.
  const [a, b] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(5) });
  let second = 0;
  b.onMessage(() => { throw new Error("handler blew up"); });
  b.onMessage(() => second++);
  a.send(NetTransport.EVENT, 1);
  b.pump(1);
  assert.equal(second, 1, "the surviving handler should still have run");
  assert.equal(b.status, "open", "the transport should still be open");
});

test("RTC inbox pressure drops state snapshots, never reliable events", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  const channel = (label) => ({ label, readyState: "open", close() {} });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state"), event = channel("event");
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();

    const got = [];
    ep.onMessage((kind, data) => got.push([kind, data]));
    for (let i = 0; i < 80; i++) state.onmessage({ data: "s" + i });
    for (let i = 0; i < 80; i++) event.onmessage({ data: "e" + i });
    ep.pump();

    const states = got.filter(([kind]) => kind === fresh.STATE).map(([, data]) => data);
    const events = got.filter(([kind]) => kind === fresh.EVENT).map(([, data]) => data);
    assert.equal(states.length, 64, "only the newest bounded snapshot window survives");
    assert.equal(states[0], "s16");
    assert.deepEqual(events, Array.from({ length: 80 }, (_, i) => "e" + i),
      "reliable protocol events must remain complete and ordered");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("iceRelayOnly in the store builds a relay-only PeerConnection; without it no policy is set (#13165 m4)", () => {
  // The TURN test switch (localStorage apex26.iceRelayOnly = "true", ice.js relayOnly) only works if the
  // PeerConnection is CONSTRUCTED with iceTransportPolicy "relay": set later, the browser ignores it.
  const built = [];
  class FakePC {
    constructor(cfg) { built.push(cfg); this.connectionState = "new"; this.iceConnectionState = "new"; this.iceGatheringState = "new"; }
    close() {}
  }
  global.RTCPeerConnection = FakePC;
  try {
    for (const [stored, policy] of [["true", "relay"], [null, undefined], ["false", undefined]]) {
      global.localStorage = { getItem: (k) => (k === "apex26.iceRelayOnly" ? stored : null) };
      const fresh = load("js/net/transport.js", "NetTransport");
      built.length = 0;
      const ep = fresh.rtc({ role: "guest" });
      assert.ok(ep && built.length >= 1, "the endpoint built a PeerConnection");
      assert.equal(built[0].iceTransportPolicy, policy, `iceRelayOnly=${stored} → iceTransportPolicy ${policy}`);
      assert.ok(Array.isArray(built[0].iceServers), "iceServers ride the same construction");
      ep.close();
    }
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("a guest adopts only the expected data-channel labels, once each (NP-7)", () => {
  class FakePC {
    constructor() { this.connectionState = "new"; this.iceConnectionState = "new"; this.iceGatheringState = "new"; }
    close() {}
  }
  const channel = (label) => ({ label, readyState: "open", closed: 0, bufferedAmount: 0, send() {}, close() { this.closed++; } });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const opens = [];
    ep.onOpen(() => opens.push(1));
    const state = channel("state"), state2 = channel("state"), alien = channel("telemetry"), event = channel("event");
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: state2 });   // duplicate
    ep.pc.ondatachannel({ channel: alien });    // unknown
    assert.equal(state2.closed, 1, "duplicate label is refused");
    assert.equal(alien.closed, 1, "unknown label is refused");
    state.onopen();
    assert.equal(state2.onopen, undefined, "the refused channel was never wired");
    assert.equal(opens.length, 0, "one channel open is not an open transport");
    assert.equal(ep.status, "connecting");
    ep.pc.ondatachannel({ channel: event });
    event.onopen();
    assert.equal(opens.length, 1, "open fires once both DISTINCT kinds opened");
    assert.equal(ep.status, "open");
    assert.equal(ep.send(fresh.EVENT, "{}"), true, "the EVENT channel is the real one");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("RTC disconnects instead of dropping reliable events when its inbox overflows", () => {
  let pcClosed = 0;
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() { pcClosed++; }
  }
  const channel = (label) => ({ label, readyState: "open", close() {} });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state"), event = channel("event");
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    const closed = [];
    ep.onClose((why) => closed.push(why));

    for (let i = 0; i < 257; i++) event.onmessage({ data: "e" + i });

    assert.equal(ep.status, "closed");
    assert.deepEqual(closed, ["overflow"], "overflow must be explicit to the session");
    assert.equal(pcClosed, 1);
    assert.equal(ep.stats().queued, 0, "closing releases the retained payloads");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("RTC inbox overflow closes on queued byte cap, not only the EVENT count cap (#13492 R6)", () => {
  let pcClosed = 0;
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() { pcClosed++; }
  }
  const channel = (label) => ({ label, readyState: "open", close() {} });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  const rtcGuest = () => {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state"), event = channel("event");
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    return { ep, event };
  };
  try {
  {
    const { ep, event } = rtcGuest();
    const closed = [];
    ep.onClose((why) => closed.push(why));
    const chunk = "x".repeat(400_000);
    event.onmessage({ data: chunk });
    event.onmessage({ data: chunk });
    assert.equal(ep.status, "closed");
    assert.deepEqual(closed, ["overflow"], "two 600k strings exceed the 1 MiB inbox byte budget");
    assert.equal(pcClosed, 1);
  }
  pcClosed = 0;
  {
    const { ep, event } = rtcGuest();
    const closed = [];
    ep.onClose((why) => closed.push(why));
    const cap = 1024 * 1024;
    event.onmessage({ data: { size: cap + 1 } });
    assert.equal(ep.status, "closed");
    assert.deepEqual(closed, ["overflow"], "unknown Blob-shaped payload is sized fail-closed");
  }
  {
    const { ep, event } = rtcGuest();
    const closed = [];
    ep.onClose((why) => closed.push(why));
    event.onmessage({ data: {} });
    assert.equal(ep.status, "closed");
    assert.deepEqual(closed, ["overflow"], "an unknown payload shape is treated as over-cap");
  }
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("ICE gathering census is exposed in stats().candidates while the transport is live (#13492 R8)", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  const channel = (label) => ({ label, readyState: "open", close() {} });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state"), event = channel("event");
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    const pc = ep.pc;
    const fire = (line) => pc.onicecandidate({ candidate: { candidate: line } });
    fire("candidate:1 1 udp 1 192.168.0.1 9 typ host");
    fire("candidate:2 1 udp 1 peer.local 9 typ host");
    fire("candidate:3 1 udp 1 1.2.3.4 9 typ srflx");
    fire("candidate:4 1 udp 1 10.0.0.1 9 typ relay");
    pc.onicecandidate({ candidate: null });
    assert.deepEqual(ep.stats().candidates, { host: 2, srflx: 1, relay: 1, mdns: 1 },
      "host/srflx/relay and mDNS host lines are counted before close");
    assert.equal(ep.status, "open");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("closePc leaves no live handler: a channel message after close delivers nothing (#11168)", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  const channel = (label) => ({ label, readyState: "open", bufferedAmount: 0, send() {}, close() { this.readyState = "closed"; } });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const pc = ep.pc;
    const state = channel("state"), event = channel("event");
    pc.ondatachannel({ channel: state });
    pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    const got = [];
    ep.onMessage((ch, data) => got.push(data));
    ep.close();
    // A late browser event dispatches to whatever handler is still attached.
    for (const ch of [state, event]) if (ch.onmessage) ch.onmessage({ data: "late" });
    if (pc.onicecandidate) pc.onicecandidate({ candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 9 typ host" } });
    ep.pump(performance.now() + 1000);
    assert.deepEqual(got, [], "nothing is delivered after close");
    assert.equal(ep.stats().queued, 0, "nothing is queued after close");
    for (const ch of [state, event]) {
      assert.equal(ch.onmessage, null, ch.label + " onmessage is released");
      assert.equal(ch.onclose, null, ch.label + " onclose is released");
    }
    assert.equal(pc.onicecandidate, null, "onicecandidate is released");
    assert.equal(pc.ondatachannel, null, "ondatachannel is released");
    assert.equal(pc.onconnectionstatechange, null, "onconnectionstatechange is released");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("a congested outbound STATE queue drops the snapshot instead of buffering it", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  // maxRetransmits:0 only drops on the network — the local SCTP queue still
  // buffers, so a backed-up channel must refuse STATE sends (stale beats late).
  // EVENT here stays under its own (higher) outbound cap so this test isolates
  // STATE behaviour; EVENT backpressure has its own cases below.
  const channel = (label, buffered) => ({
    label, readyState: "open", bufferedAmount: buffered, sent: [],
    send(d) { this.sent.push(d); }, close() {},
  });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state", 999999), event = channel("event", 0);
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();

    assert.equal(ep.send(fresh.STATE, "snap"), false, "backed-up STATE send must drop");
    assert.equal(state.sent.length, 0);
    assert.equal(ep.send(fresh.EVENT, JSON.stringify({ t: "lap", d: 1 })), true,
      "EVENT under its own cap still delivers while STATE is backed up");
    assert.equal(event.sent.length, 1);

    state.bufferedAmount = 0;
    assert.equal(ep.send(fresh.STATE, "snap2"), true, "a drained queue accepts again");
    assert.equal(state.sent.length, 1);
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("EVENT cap: non-critical drops above the outbound buffer; criticals arrive in order", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  // EVENT used to call ch.send with no outbound backpressure (STATE alone had
  // a bufferedAmount cap). Strategy/LAP/retire spam could grow the SCTP queue
  // without limit. Above EVENT_BUFFER_CAP, non-critical types drop; critical
  // types (GO/START/RESULT/BYE/…) queue and flush on bufferedamountlow, in order.
  const channel = (label, buffered) => ({
    label, readyState: "open", bufferedAmount: buffered, sent: [],
    bufferedAmountLowThreshold: 0,
    onbufferedamountlow: null,
    send(d) { this.sent.push(d); }, close() {},
  });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state", 0), event = channel("event", 999999);
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    assert.ok(typeof event.onbufferedamountlow === "function",
      "EVENT channel must listen for bufferedamountlow to drain criticals");
    assert.ok(event.bufferedAmountLowThreshold > 0,
      "EVENT bufferedAmountLowThreshold must be set above zero");

    // QLIVE (a live preview) and STRATEGY (re-sent every second) are the sheddable ones.
    const lap = JSON.stringify({ t: "qlive", d: { t: 71.2 } });
    const strategy = JSON.stringify({ t: "strategy", d: { epoch: 1 } });
    assert.equal(ep.send(fresh.EVENT, lap), false, "non-critical QLIVE drops above EVENT cap");
    assert.equal(ep.send(fresh.EVENT, strategy), false, "non-critical STRATEGY drops above EVENT cap");
    assert.equal(event.sent.length, 0, "dropped non-criticals must not hit the wire");

    const go = JSON.stringify({ t: "go", d: { track: "monza" } });
    // A guest who pressed BACK during friend qualifying waits for this one-shot
    // event before building the race; a later START cannot bring it out of the lobby.
    const qgo = JSON.stringify({ t: "qgo", d: null });
    const start = JSON.stringify({ t: "start", d: { at: 1, hold: 0 } });
    const result = JSON.stringify({ t: "result", d: { order: [1] } });
    const bye = JSON.stringify({ t: "bye", d: null });
    assert.equal(ep.send(fresh.EVENT, go), true, "critical GO queues under pressure");
    assert.equal(ep.send(fresh.EVENT, qgo), true, "qualifying's QGO must survive pressure too");
    assert.equal(ep.send(fresh.EVENT, start), true, "critical START queues under pressure");
    assert.equal(ep.send(fresh.EVENT, result), true, "critical RESULT queues under pressure");
    assert.equal(ep.send(fresh.EVENT, bye), true, "critical BYE queues under pressure");
    // Lost, these desync the room for good: the whole grid, a finish/retirement, the race rules.
    const quali = JSON.stringify({ t: "quali", d: { driverId: "a", t: 71.2 } });
    const finLap = JSON.stringify({ t: "lap", d: { lap: 3, fin: 49.9 } });
    const settings = JSON.stringify({ t: "settings", d: { laps: 3 } });
    const qabort = JSON.stringify({ t: "qabort", d: null });
    for (const m of [quali, finLap, settings, qabort]) assert.equal(ep.send(fresh.EVENT, m), true, "critical " + JSON.parse(m).t + " queues");
    assert.equal(event.sent.length, 0, "criticals wait for the buffer to drain");

    // Still backed up: another LAP must keep dropping (not jump the critical queue).
    assert.equal(ep.send(fresh.EVENT, lap), false, "non-critical stays dropped while criticals are queued");

    event.bufferedAmount = 0;
    event.onbufferedamountlow();
    assert.deepEqual(event.sent, [go, qgo, start, result, bye, quali, finLap, settings, qabort],
      "critical EVENTs must flush in send order once bufferedAmount drains");
    event.onbufferedamountlow();
    assert.equal(event.sent.filter((m) => m === qgo).length, 1,
      "another drain notification must not send QGO twice");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("EVENT send OperationError below the cap keeps criticals in order until drain", () => {
  const { ep, event, state, done } = pcHarness();
  try {
    const go = '{"t":"go"}', start = '{"t":"start"}', sent = [];
    event.bufferedAmount = 50000;
    event.send = state.send = (data) => {
      if (event.bufferedAmount) throw new DOMException("SCTP buffer full", "OperationError");
      sent.push(data);
    };
    assert.equal(ep.send("state", "snapshot"), false);
    assert.equal(ep.send("event", '{"t":"qlive"}'), false);
    assert.equal(ep.send("event", go), true);
    assert.equal(ep.send("event", start), true);
    event.bufferedAmount = 10;
    event.onbufferedamountlow();
    assert.deepEqual(sent, [], "the first drain notification still had too little space");
    event.bufferedAmount = 0; // no second threshold crossing and no incoming messages
    assert.equal(ep.pump(), 0);
    assert.deepEqual(sent, [go, start]);
    event.onbufferedamountlow();
    assert.deepEqual(sent, [go, start], "no duplicate on a late notification");
    event.send = () => { throw new TypeError("oversized"); };
    assert.equal(ep.send("event", go), false, "permanent errors are not backpressure");
  } finally { done(); }
});

test("EVENT critical backlog is capped; a late BYE displaces the oldest", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  const channel = (label, buffered) => ({
    label, readyState: "open", bufferedAmount: buffered, sent: [],
    bufferedAmountLowThreshold: 0,
    onbufferedamountlow: null,
    send(d) { this.sent.push(d); }, close() {},
  });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state", 0), event = channel("event", 999999);
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();

    const lap = (i) => JSON.stringify({ t: "lap", d: { lap: i } });
    const bye = JSON.stringify({ t: "bye", d: null });
    let queued = 0;
    for (let i = 0; i < 300; i++) {
      if (ep.send(fresh.EVENT, lap(i))) queued++;
    }
    assert.equal(queued, 256, "critical backlog stops at EVENT_OUT_CAP");
    assert.equal(ep.send(fresh.EVENT, lap(999)), false, "another LAP is refused when full");
    assert.equal(ep.send(fresh.EVENT, bye), true, "BYE displaces the oldest critical");
    event.bufferedAmount = 0;
    event.onbufferedamountlow();
    assert.equal(event.sent[event.sent.length - 1], bye, "BYE is the last frame drained");
    assert.equal(event.sent.length, 256, "cap size preserved after displace");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

test("a small event cannot overtake a queued larger one once the buffer is under the cap", () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() {}
  }
  const channel = (label, buffered) => ({
    label, readyState: "open", bufferedAmount: buffered, sent: [],
    bufferedAmountLowThreshold: 0,
    onbufferedamountlow: null,
    send(d) { this.sent.push(d); }, close() {},
  });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    const ep = fresh.rtc({ role: "guest" });
    const state = channel("state", 0), event = channel("event", 999999);
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    const big1 = JSON.stringify({ t: "lap", d: { lap: 3, note: "x".repeat(200) } });
    const big2 = JSON.stringify({ t: "lap", d: { lap: 4, note: "y".repeat(200) } });
    const small = JSON.stringify({ t: "start", d: { at: 1, hold: 0 } });
    assert.equal(ep.send(fresh.EVENT, big1), true, "the first large critical queues under pressure");
    assert.equal(ep.send(fresh.EVENT, big2), true, "the second large critical queues behind it");
    event.bufferedAmount = 10;
    let throws = 1;
    event.send = (d) => {
      if (throws-- > 0) throw new DOMException("SCTP buffer full", "OperationError");
      event.sent.push(d);
    };
    assert.equal(ep.send(fresh.EVENT, small), true, "the small critical is accepted");
    assert.deepEqual(event.sent, [], "a failed drain leaves the large frames queued, and the small one waits");
    event.send = (d) => { event.sent.push(d); };
    event.bufferedAmount = 0;
    event.onbufferedamountlow();
    assert.deepEqual(event.sent, [big1, big2, small], "the small frame stays behind the queued large one");
  } finally {
    delete global.RTCPeerConnection;
    delete global.localStorage;
  }
});

// ---------------------------------------------------------------------------
// ICE configuration
// ---------------------------------------------------------------------------

test("no HARDCODED-PASSWORD relay ships, and a credentials URL becomes iceServers", async () => {
  // Open Relay's embeddable static credentials were retired by Metered — the
  // shipped config gathered ZERO relay candidates on a real device while STUN
  // worked, which is worse than shipping nothing: it looks like a relay exists
  // and diagnosis chases the wrong thing. That named constant must stay gone;
  // build 972's replacement DERIVES an expiring credential instead (see the
  // next test), which is a different thing wearing the same word "free".
  assert.equal(NetTransport.OPEN_RELAY, undefined, "the dead static relay must be gone");

  // The fetch path, driven with stubs: a credentials URL configured, the
  // endpoint answering the documented {iceServers: [...]} shape.
  const turnServer = { urls: ["turn:relay.example:443?transport=tcp"], username: "u", credential: "c" };
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? "https://app.example/api/turn?apiKey=x" : null) };
  global.fetch = async () => ({ ok: true, json: async () => ({ iceServers: [turnServer] }) });
  try {
    await NetTransport.prefetchIce();
    const list = NetTransport.iceServers({});
    assert.ok(list.some((s2) => s2.username === "u"), "fetched credentials must be merged");
    const urls = list.flatMap((s2) => (Array.isArray(s2.urls) ? s2.urls : [s2.urls]));
    assert.ok(urls.some((u) => u.startsWith("turn:")), "the merged entry is a relay");
    assert.ok(urls.some((u) => u.startsWith("stun:")), "STUN still present");
  } finally {
    delete global.localStorage;
    delete global.fetch;
  }
});

// A localStorage stub for the tests that need one flag set. The real one is a
// browser global; these modules read it directly on purpose, so that the real
// transport and any harness behave identically.
function withStore(map, fn) {
  global.localStorage = { getItem: (k) => (k in map ? map[k] : null) };
  try { return fn(); } finally { delete global.localStorage; }
}

test("NO relay ships by default, because both free ones were measured dead", () => {
  // Two independent vantage points, each with a Google-STUN control that DID
  // produce an srflx candidate, and zero relay candidates from Open Relay or
  // freestun on both. A dead relay is worse than none — it looks like a relay
  // exists and diagnosis chases the wrong thing — so the default is none, and
  // the lobby is then telling the truth when it says so.
  //
  // A FRESH module instance, because prefetchIce() memoises what it fetched
  // and an earlier test in this file configures a credentials URL. Asserting
  // "the default" against leaked state would pass or fail on test order.
  const fresh = load("js/net/transport.js", "NetTransport");
  const urls = fresh.iceServers({})
    .flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
  assert.ok(!urls.some((u) => /^turns?:/.test(u)),
    "no measured-dead TURN entry is baked into the synchronous list");
  assert.ok(urls.some((u) => /^stun:/.test(u)), "STUN is unaffected");
  assert.equal(fresh.hasRelay(), false,
    "before prefetchIce() resolves there is genuinely no relay, and hasRelay() "
    + "must say so — the lobby's failure copy branches on it");
});

test("no credential endpoint ships by default, and yours overrides it", async () => {
  // The relay is a FETCH URL with expiring credentials, not an embedded
  // password — that is the difference between this and the Open Relay static
  // credentials that were retired out from under build 971.
  //
  // It exists because two devices on ONE WI-FI could not reach each other:
  // the only host candidate a browser offers is mDNS-obfuscated, and when
  // that name will not resolve the sole remaining pair is srflx-to-srflx,
  // which needs router hairpinning that many do not do.
  const fresh = load("js/net/transport.js", "NetTransport");
  const seen = [];
  const turnServer = { urls: ["turn:relay.metered.example:443"], username: "u", credential: "c" };
  global.fetch = async (u) => { seen.push(u); return { ok: true, json: async () => ({ iceServers: [turnServer] }) }; };
  try {
    // No apex26.turnApi configured: no credential endpoint is fetched.
    global.localStorage = { getItem: () => null };
    await fresh.prefetchIce();
    assert.equal(seen.length, 0, "the default path stays STUN-only");
    assert.equal(fresh.hasRelay(), false, "no relay exists without an explicit endpoint");

    // A player (or a fork) who sets their own endpoint opts in explicitly.
    const mine = load("js/net/transport.js", "NetTransport");
    seen.length = 0;
    global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? "https://mine.example/creds" : null) };
    await mine.prefetchIce();
    assert.deepEqual(seen, ["https://mine.example/creds"],
      "a configured URL wins outright — never a silent fallback to ours");
  } finally {
    delete global.fetch; delete global.localStorage;
  }
});

test("the coturn REST credential is derived, not hardcoded, and expires", async () => {
  // The shared secret is published by the operator as its Nextcloud/Matrix
  // config, and the scheme is coturn's standard one:
  //   username   = <unix expiry>
  //   credential = base64(HMAC-SHA1(secret, username))
  // Pinning it against an independently computed HMAC is the point: a wrong
  // digest, a hex-instead-of-base64, or signing the secret with the username
  // as key all produce a credential that LOOKS right and is rejected by the
  // relay with a 401 nobody sees.
  const { createHmac } = await import("node:crypto");
  const before = Math.floor(Date.now() / 1000);
  global.localStorage = { getItem: (k) => (k === "apex26.freeTurn" ? "true" : null) };
  let relays;
  try {
    await NetTransport.prefetchIce();
    relays = NetTransport.iceServers({})
      .filter((s) => /openrelay/.test(Array.isArray(s.urls) ? s.urls[0] : s.urls));
  } finally { delete global.localStorage; }
  const after = Math.floor(Date.now() / 1000);
  assert.ok(relays.length, "opting in must produce a derived relay entry");

  const { username, credential } = relays[0];
  const expiry = Number(username);
  assert.ok(Number.isInteger(expiry), "the username IS the expiry, as an integer");
  assert.ok(expiry >= before + 86400 && expiry <= after + 86400,
    "the expiry must be a day out — a credential valid forever is a password");

  const want = createHmac("sha1", "openrelayprojectsecret").update(username).digest("base64");
  assert.equal(credential, want, "credential = base64(HMAC-SHA1(secret, username))");

  // Every derived entry shares one credential — they are the same host on
  // different ports, and re-deriving per port would spend three HMACs to get
  // the same answer.
  for (const r of relays) assert.equal(r.credential, credential);
  assert.ok(relays.some((r) => /:443\?transport=tcp/.test(r.urls)),
    "443/TCP must be offered — it is what survives a corporate firewall");
});

test("opting in adds relays LAST, and hasRelay() then says so", () => {
  // The lobby's failure copy branches on hasRelay(): "no relay is configured"
  // and "a relay is configured and did not answer" are opposite instructions
  // to give a stuck player, and getting it backwards sends them round a loop
  // that cannot succeed. So the predicate is pinned, not assumed.
  withStore({ "apex26.freeTurn": "true" }, () => {
    assert.equal(NetTransport.hasRelay(), true);
    const urls = NetTransport.iceServers({})
      .flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
    assert.ok(urls.some((u) => /^turns?:/.test(u)), "a TURN entry appears");
    assert.ok(urls.some((u) => /^stun:/.test(u)), "STUN is never displaced by it");
    // Intent ordering: STUN first (it is the cheap common case), free relays
    // LAST so anything the player configured outranks them.
    const freeAt = urls.findIndex((u) => /freestun|openrelay/.test(u));
    assert.ok(freeAt > 0, "the free relays are appended, never prepended");
  });
});

test("more STUN servers than one, from different operators", () => {
  // A single STUN server is a single point of failure for the one thing that
  // decides whether two people can connect at all: learning your public
  // address. When it fails you gather only LAN candidates, silently.
  assert.ok(NetTransport.STUN.length >= 2, "one STUN server is not a plan");
  const hosts = NetTransport.STUN.map((u) => u.split(":")[1]);
  assert.ok(new Set(hosts.map((h) => h.split(".").slice(-2).join("."))).size >= 2,
    "STUN servers must not all be the same operator");
});

// ---------------------------------------------------------------------------
// Handshake codec
// ---------------------------------------------------------------------------

test("an invite code round-trips through compression", async () => {
  const payload = {
    v: NetHandshake.MAGIC, b: 817, k: "offer",
    p: { team: "ferrari", driver: 0 },
    s: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=ice-ufrag:abcd\r\n".repeat(20),
  };
  const code = await NetHandshake.encodeCode(payload);
  const back = await NetHandshake.decodeCode(code);
  assert.equal(back.ok, true);
  assert.deepEqual(back.payload, payload);
});

test("the code is markedly smaller than the SDP it carries", async () => {
  // The whole point of compressing: a raw gathered SDP is a miserable paste.
  const sdp = ("a=candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host generation 0\r\n").repeat(40);
  const code = await NetHandshake.encodeCode({ v: NetHandshake.MAGIC, b: 1, k: "offer", p: null, s: sdp });
  assert.ok(code.startsWith(NetHandshake.MAGIC + ".z."), "should have taken the compressed path");
  assert.ok(code.length < sdp.length / 4, `expected heavy compression, got ${code.length} vs ${sdp.length}`);
});

test("garbage and truncated codes are rejected with a usable message", async () => {
  for (const bad of ["", "hello", "APEX1.z", "NOPE.z.AAAA"]) {
    const r = await NetHandshake.decodeCode(bad);
    assert.equal(r.ok, false, `"${bad}" should be rejected`);
    assert.ok(r.message && r.message.length > 10, "should explain itself to a human");
  }
  // Right envelope, ruined body.
  const truncated = await NetHandshake.decodeCode("APEX1.z.####");
  assert.equal(truncated.ok, false);
  assert.equal(truncated.error, "corrupt_code");
  assert.equal((await NetHandshake.decodeCode("APEX1.x.e30")).ok, false,
    "unknown envelopes must not bypass the plain-payload size policy");
});

test("packed SDP rejects non-object payloads and missing handshake fields as corrupt", async () => {
  const prior = globalThis.NetSdp;
  globalThis.NetSdp = { unpack: () => "v=0\r\n" };
  const packed = (json) => {
    const rest = Buffer.from(JSON.stringify(json));
    const joined = Buffer.concat([Buffer.from([0, 1, 7]), rest]);
    return "APEX1.s." + NetBytes.bytesToB64url(deflateRawSync(joined));
  };
  try {
    for (const payload of [null, "offer", [], { b: 1 }]) {
      const decoded = await NetHandshake.decodeCode(packed(payload));
      assert.equal(decoded.ok, false, `packed ${JSON.stringify(payload)} must be corrupt`);
      assert.equal(decoded.error, "corrupt_code");
    }
    globalThis.NetSdp.unpack = () => null;
    assert.equal((await NetHandshake.decodeCode(packed({ b: 1, k: "offer" }))).error, "corrupt_code",
      "a packed payload without reconstructable SDP must be corrupt");
  } finally {
    globalThis.NetSdp = prior;
  }
});

test("invite decoding rejects oversized encoded and plain payloads before use", async () => {
  const tooLong = "APEX1.p." + "A".repeat(512 * 1024 + 1);
  assert.equal((await NetHandshake.decodeCode(tooLong)).ok, false,
    "encoded input must be bounded before atob allocates it");

  // Still below the encoded ceiling, but above the decoded JSON/SDP ceiling.
  const plain = JSON.stringify({ k: "offer", pad: "x".repeat(270 * 1024) });
  const encoded = Buffer.from(plain).toString("base64url");
  assert.ok(encoded.length < 512 * 1024, "fixture must exercise the decoded cap");
  assert.equal((await NetHandshake.decodeCode("APEX1.p." + encoded)).ok, false);

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const id of ["vs-answer-in", "vs-invite-in"]) {
    assert.match(html, new RegExp(`<textarea id="${id}"[^>]*maxlength="524288"`),
      `${id} must enforce the same encoded ceiling before script runs`);
  }
});

test("whitespace from a sloppy copy/paste is tolerated", async () => {
  const code = await NetHandshake.encodeCode({ v: NetHandshake.MAGIC, b: 1, k: "offer", p: null, s: "v=0" });
  const mangled = "  " + code.slice(0, 10) + "\n  " + code.slice(10) + "\t\n";
  const back = await NetHandshake.decodeCode(mangled);
  assert.equal(back.ok, true, "a code split across lines by a chat client must still work");
});

test("a build mismatch is refused, and says which side is stale", () => {
  assert.equal(NetHandshake._test.checkBuild(817, 817).ok, true);

  const older = NetHandshake._test.checkBuild(817, 800);
  assert.equal(older.ok, false);
  assert.equal(older.error, "build_mismatch");
  assert.match(older.message, /ask them to reload/i);

  const newer = NetHandshake._test.checkBuild(800, 817);
  assert.equal(newer.ok, false);
  assert.match(newer.message, /reload the page to update/i);
});

// An UNKNOWN build is not a matching build. localBuild() used to answer a failed
// version.json fetch with 0 and memoise it, so two peers who had both failed —
// one flaky network, one service worker mid-update — compared 0 === 0 and were
// waved through the one guard that keeps mismatched splines, barriers and tuning
// constants off the same track. They then desynced on it, which is a far harder
// thing to diagnose than a refusal at the lobby.
test("an unknown build is refused, not treated as a match", () => {
  for (const [mine, theirs] of [[null, null], [null, 817], [817, null],
                                [undefined, 817], [817, undefined]]) {
    const r = NetHandshake._test.checkBuild(mine, theirs);
    assert.equal(r.ok, false, `checkBuild(${mine}, ${theirs}) must not pass`);
    assert.equal(r.error, "build_unknown");
    // The old failure mode told people to "reload the page to update", which
    // could not work: the reload hit the same dead fetch. Say what is true.
    assert.match(r.message, /could not confirm/i);
  }

  // A real pair of equal builds still matches — the guard above must not have
  // swallowed the ordinary case.
  assert.equal(NetHandshake._test.checkBuild(817, 817).ok, true);
  // 0 is a LEGITIMATE build number, not the sentinel it used to double as.
  assert.equal(NetHandshake._test.checkBuild(0, 0).ok, true);
  assert.equal(NetHandshake._test.checkBuild(0, 817).error, "build_mismatch");
});

test("SDP survives the round trip verbatim, CRLF-terminated", () => {
  const NetSdp = load("js/net/sdp.js", "NetSdp");
  // The regression this exists for. An earlier version stripped "regenerable"
  // attributes and rejoined with \n, which dropped the trailing terminator —
  // so the last line arrived unterminated and Chrome refused the whole
  // description with "Invalid SDP line". Every attribute must survive, every
  // line must end CRLF, and the final line must be terminated too.
  const sdp = [
    "v=0",
    "o=- 4611731400430051336 2 IN IP4 127.0.0.1",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "a=ice-ufrag:4ZcD",
    "a=ice-pwd:2/1muCWoOi3uLifh0NuRHlZw",
    "a=fingerprint:sha-256 AB:CD",
    "a=candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host",
    "a=sctp-port:5000",
    "a=max-message-size:262144",          // the line that was being orphaned
  ].join("\r\n") + "\r\n";

  const out = NetSdp.normaliseSdp(sdp);
  assert.equal(out, sdp, "the SDP must survive untouched");
  assert.ok(out.endsWith("\r\n"), "the final line MUST be terminated");
  assert.ok(out.includes("a=max-message-size:262144"));
  assert.ok(!out.includes("\n\n"), "no blank lines");

  // Bare-LF input (some stacks) is normalised up to CRLF rather than passed on.
  const lf = NetSdp.normaliseSdp("v=0\na=ice-ufrag:x\na=max-message-size:262144");
  assert.equal(lf, "v=0\r\na=ice-ufrag:x\r\na=max-message-size:262144\r\n");
});

test("the invite link keeps the code in the fragment", () => {
  // The fragment never leaves the browser, so the code never reaches a server
  // log — which matters because there is no server in this design at all.
  const code = "APEX1.z.SOMECODE";
  assert.equal(NetHandshake.inviteFromUrl("https://x.dev/#vs=" + code), code);
  assert.equal(NetHandshake.inviteFromUrl("https://x.dev/#a=1&vs=" + code), code);
  // A link pasted from a message carries the message's tail: the code ends at whitespace.
  assert.equal(NetHandshake.inviteFromUrl("https://x.dev/#vs=" + code + "\nSent from my iPhone"), code);
  assert.equal(NetHandshake.inviteFromUrl("https://x.dev/#vs=" + code + " see you on track"), code);
  assert.equal(NetHandshake.inviteFromUrl("https://x.dev/?vs=nope"), null,
    "a query-string code must NOT be honoured — that one does reach the server");
  assert.equal(
    NetHandshake._test.withoutInviteUrl("https://x.dev/play?renderer=glx#keep=1&vs=" + code + "&camera=chase"),
    "https://x.dev/play?renderer=glx#keep=1&camera=chase",
    "consuming an invite preserves unrelated query and fragment state",
  );
});

// ── round 8: teardown really tears down ──────────────────────────────────────
// A peer-initiated close used to flip ep.status directly, which turned
// shutdown() — the ONLY caller of pc.close() — into a permanent no-op: every
// normal "the other player closed the tab" leaked a live RTCPeerConnection,
// its ICE agent, and up to 1 MiB of inbox. These pin the routed-through-
// shutdown contract from every close origin, and its idempotency.

function pcHarness() {
  let closed = 0;
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    close() { closed++; }
  }
  const channel = (label) => ({ label, readyState: "open", close() {} });
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  const fresh = load("js/net/transport.js", "NetTransport");
  const ep = fresh.rtc({ role: "guest" });
  const state = channel("state"), event = channel("event");
  ep.pc.ondatachannel({ channel: state });
  ep.pc.ondatachannel({ channel: event });
  state.onopen(); event.onopen();
  const done = () => { delete global.RTCPeerConnection; delete global.localStorage; };
  return { ep, state, event, pcClosed: () => closed, done };
}

// NetPlay.stop() sends BYE and closes in one breath. shutdown("local") emptied
// the backpressure queue and called pc.close() at once, which aborts SCTP with
// the BYE still buffered: the peer kept a ghost rival until its own timeout.
test("a local close under backpressure sends the queued BYE before pc.close(), within a cap", async () => {
  const h = pcHarness();
  try {
    const sent = [];
    h.event.bufferedAmount = 1e6;                 // the SCTP buffer is backed up
    h.event.send = (d) => { sent.push(JSON.parse(d).t); };
    const reasons = [];
    h.ep.onClose((r) => reasons.push(r));
    assert.equal(h.ep.send("event", JSON.stringify({ t: "bye", d: {} })), true, "a critical BYE queues under backpressure");
    assert.deepEqual(sent, [], "fixture: nothing reached the channel yet");
    h.ep.close();
    assert.deepEqual(reasons, ["local"], "the close is reported at once, as before");
    assert.equal(h.ep.status, "closed");
    assert.equal(h.ep.send("event", JSON.stringify({ t: "lap", d: {} })), false, "nothing new is accepted");
    assert.deepEqual(sent, ["bye"], "the queued BYE is handed to the channel");
    assert.equal(h.pcClosed(), 0, "pc.close() waits while the buffer drains");
    h.event.bufferedAmount = 0;                   // it drained
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(h.pcClosed(), 1, "…then the pc is released");
    // A buffer that never drains is capped.
    const g = pcHarness();
    try {
      g.event.bufferedAmount = 1e6; g.event.send = () => {};
      g.ep.send("event", JSON.stringify({ t: "bye", d: {} }));
      g.ep.close();
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(g.pcClosed(), 0);
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(g.pcClosed(), 1, "released by the ~500 ms cap");
    } finally { g.done(); }
  } finally { h.done(); }
});

test("local close retries an SCTP-rejected BYE during the bounded linger", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const h = pcHarness(), sent = [];
  try {
    h.event.bufferedAmount = 50000;
    h.event.send = (data) => {
      if (h.event.bufferedAmount) throw new DOMException("full", "OperationError");
      sent.push(data);
    };
    const bye = '{"t":"bye"}';
    assert.equal(h.ep.send("event", bye), true);
    h.ep.close();
    assert.deepEqual(sent, []);
    h.event.bufferedAmount = 0;
    t.mock.timers.tick(50);
    assert.deepEqual(sent, [bye]);
    assert.equal(h.pcClosed(), 1);
  } finally { h.done(); }
});

test("a peer channel close releases the RTCPeerConnection, exactly once", () => {
  const h = pcHarness();
  try {
    const reasons = [];
    h.ep.onClose((r) => reasons.push(r));
    h.state.onclose();
    assert.equal(h.ep.status, "closed");
    assert.equal(h.pcClosed(), 1, "pc.close() must run on a peer-initiated close");
    assert.deepEqual(reasons, ["peer"]);
    h.ep.close();                       // a later local close must not double-release
    h.event.onclose?.();                // nor the second channel's close event (#11168: released)
    assert.equal(h.pcClosed(), 1, "shutdown must stay idempotent");
    assert.deepEqual(reasons, ["peer"], "close fires once");
  } finally { h.done(); }
});

test("a connectionState failure releases the RTCPeerConnection too", () => {
  const h = pcHarness();
  try {
    const reasons = [];
    h.ep.onClose((r) => reasons.push(r));
    h.ep.pc.connectionState = "failed";
    h.ep.pc.onconnectionstatechange();
    assert.equal(h.pcClosed(), 1, "pc.close() must run on a connection failure");
    assert.deepEqual(reasons, ["failed"]);
  } finally { h.done(); }
});

test("a close inside the disconnect grace window reclaims its timer", () => {
  // The grace timer's callback is guarded, so this was never a wrong close —
  // but shutdown() is the one teardown, and a live 5 s timer after it kept the
  // whole endpoint closure reachable: the leak class this round closed.
  const h = pcHarness();
  const realSet = global.setTimeout, realClear = global.clearTimeout;
  const live = new Set();
  global.setTimeout = (fn, ms) => { const id = realSet(() => { live.delete(id); fn(); }, ms); live.add(id); return id; };
  global.clearTimeout = (id) => { live.delete(id); realClear(id); };
  try {
    h.ep.pc.connectionState = "disconnected";
    h.ep.pc.onconnectionstatechange();
    assert.equal(live.size, 1, "the disconnect grace timer was not armed");
    h.ep.close();
    assert.equal(live.size, 0, "shutdown left the grace timer running");
  } finally {
    for (const id of live) realClear(id);
    global.setTimeout = realSet; global.clearTimeout = realClear;
    h.done();
  }
});

// #2195: the race's 25 s silence grace never reached the wire — the rtc
// endpoint closed 5 s into any "disconnected" spell, so a 6–25 s outage the
// race promises to ride out ended the session for good.
test("a race session's timeout sets the rtc disconnect grace: 6 s stays open, 26 s closes", () => {
  const realSet = global.setTimeout, realClear = global.clearTimeout;
  let now = 0;
  const timers = new Map();
  let nextId = 1;
  global.setTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; };
  global.clearTimeout = (id) => { timers.delete(id); };
  const advance = (ms) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
  };
  const run = (holdMs, raceGrace) => {
    const h = pcHarness();
    try {
      if (raceGrace) {
        globalThis.NetTransport = NetTransport;
        const NetSession = load("js/net/session.js", "NetSession");
        const s = NetSession.create({ transport: h.ep });
        s.setTimeoutMs(raceGrace);
      }
      h.ep.pc.connectionState = "disconnected";
      h.ep.pc.onconnectionstatechange();
      advance(holdMs);
      return { status: h.ep.status, closed: h.pcClosed() };
    } finally { timers.clear(); h.done(); }
  };
  try {
    assert.equal(run(6000, 25000).status, "open", "a 6 s blip closed a race wire");
    const long = run(26000, 25000);
    assert.equal(long.status, "closed", "a 26 s outage must still close");
    assert.equal(long.closed, 1);
    assert.equal(run(6000, 0).status, "closed", "the lobby keeps its 5 s grace");
  } finally { global.setTimeout = realSet; global.clearTimeout = realClear; }
});

test("raising disconnect grace re-arms a live lobby timer (lobby→race)", () => {
  // Lobby arms 5 s on a Wi-Fi blip; race start then setTimeoutMs(25000). Without
  // re-arming, the original handle still fired at 5 s and dropped the rival.
  const realSet = global.setTimeout, realClear = global.clearTimeout;
  let now = 0;
  const timers = new Map();
  let nextId = 1;
  global.setTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; };
  global.clearTimeout = (id) => { timers.delete(id); };
  const advance = (ms) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
  };
  const h = pcHarness();
  try {
    h.ep.pc.connectionState = "disconnected";
    h.ep.pc.onconnectionstatechange();
    assert.equal(timers.size, 1, "lobby grace armed");
    advance(1000);
    h.ep.setDisconnectGrace(25000);
    advance(5000);   // past the original 5 s deadline
    assert.equal(h.ep.status, "open", "the raised grace must outlive the lobby timer");
    advance(20000);  // full 25 s from the re-arm at t=1000
    assert.equal(h.ep.status, "closed", "the new grace still ends a real outage");
    assert.equal(h.pcClosed(), 1);
  } finally {
    global.setTimeout = realSet; global.clearTimeout = realClear;
    h.done();
  }
});

// #3556: an ICE "failed" once connected killed the peer on the spot, under
// the 25 s race grace, and nothing ever tried restartIce(). A pair of fake PCs
// that model the offer/answer state machine, plus an in-process courier,
// stand in for two browsers and the Nostr bus.
function restartPair(courier) {
  const realSet = global.setTimeout, realClear = global.clearTimeout;
  let now = 0, nextId = 1;
  const timers = new Map();
  global.setTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { at: now + (ms || 0), fn }); return id; };
  global.clearTimeout = (id) => { timers.delete(id); };
  const advance = (ms) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
  };
  // crypto.subtle.digest settles on the thread pool, not as a microtask.
  // A fixed number of turns raced the digest on a loaded CI runner, so a
  // positive expectation waits for its condition (bounded, real clock).
  const flush = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
  const until = async (cond, ms = 5000) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) await new Promise((r) => setImmediate(r));
    return cond();
  };
  let n = 0;
  class FakePC {
    constructor() {
      this.name = "p" + (n++);
      this.gen = 0;
      this.calls = [];
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "complete";
      this.signalingState = "stable";
      this.localDescription = this.remoteDescription = null;
      this.currentLocalDescription = this.currentRemoteDescription = null;
    }
    sdp(type) { this.gen++; return { type, sdp: "v=0\r\na=ice-ufrag:" + this.name + this.gen + "\r\na=ice-pwd:" + this.name + "pwd" + this.gen + "\r\n" }; }
    addEventListener() {}
    removeEventListener() {}
    restartIce() { this.calls.push("restartIce"); }
    async createOffer() { this.calls.push("createOffer"); return this.sdp("offer"); }
    async createAnswer() { this.calls.push("createAnswer"); return this.sdp("answer"); }
    async setLocalDescription(d) {
      if (d.type === "rollback") { this.calls.push("rollback"); this.signalingState = "stable"; this.localDescription = this.currentLocalDescription; return; }
      this.localDescription = d;
      if (d.type === "offer") { this.signalingState = "have-local-offer"; return; }
      this.signalingState = "stable";
      this.currentLocalDescription = d; this.currentRemoteDescription = this.remoteDescription;
    }
    async setRemoteDescription(d) {
      this.remoteDescription = d;
      if (d.type === "offer") { this.signalingState = "have-remote-offer"; return; }
      this.signalingState = "stable";
      this.currentRemoteDescription = d; this.currentLocalDescription = this.localDescription;
    }
    close() { this.calls.push("close"); }
  }
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: () => null };
  const fresh = load("js/net/transport.js", "NetTransport");
  const make = () => {
    const ep = fresh.rtc({ role: "guest", restartCourier: courier });
    const state = { label: "state", readyState: "open", close() {} };
    const event = { label: "event", readyState: "open", close() {} };
    ep.pc.ondatachannel({ channel: state });
    ep.pc.ondatachannel({ channel: event });
    state.onopen(); event.onopen();
    return ep;
  };
  const a = make(), b = make();
  // After close the handler is released (#11168): a late state event lands nowhere.
  const set = (ep, s) => { ep.pc.connectionState = s; ep.pc.onconnectionstatechange?.(); };
  const connect = async () => {
    await a.pc.setLocalDescription(await a.pc.createOffer());
    await b.pc.setRemoteDescription(a.pc.localDescription);
    await b.pc.setLocalDescription(await b.pc.createAnswer());
    await a.pc.setRemoteDescription(b.pc.localDescription);
    a.pc.calls.length = b.pc.calls.length = 0;
    set(a, "connected"); set(b, "connected");
  };
  const done = () => {
    a.close(); b.close(); // cancel passive/restart continuations before restoring real timers
    timers.clear();
    global.setTimeout = realSet; global.clearTimeout = realClear;
    delete global.RTCPeerConnection; delete global.localStorage;
  };
  return { a, b, set, connect, advance, flush, until, done };
}

function boardCourier({ delayAnswerAck = false } = {}) {
  const slots = new Map();
  const listens = [], offers = [];
  const slot = (code) => { if (!slots.has(code)) slots.set(code, {}); return slots.get(code); };
  return {
    codes: () => [...slots.keys()],
    listens, offers,
    offer: (code, sdp, token) => new Promise((resolve) => {
      offers.push({ code, sdp, token });
      const s = slot(code);
      s.offer = sdp;
      s.onAnswer = (out) => resolve({ ok: true, payload: out });
      if (s.wake) s.wake();
    }),
    answer: (code, reply, token, listen) => new Promise((resolve) => {
      const request = { code, reply, token, listen: !!listen, active: true }; listens.push(request);
      const s = slot(code);
      const go = async () => {
        const out = token.cancelled ? null : await reply(s.offer);
        if (!out || token.cancelled) { request.active = false; resolve({ ok: false, error: "cancelled" }); return; }
        s.onAnswer(out);
        request.complete = () => { request.active = false; resolve({ ok: true, payload: s.offer }); };
        if (!delayAnswerAck) request.complete();
      };
      if (s.offer) go(); else s.wake = go;
    }),
  };
}

test("ICE failed after connecting rides the grace and restarts ICE through the courier (#3556)", async () => {
  const courier = boardCourier();
  const h = restartPair(courier);
  try {
    await h.connect();
    h.a.setDisconnectGrace(25000);
    h.b.setDisconnectGrace(25000);
    h.set(h.a, "failed"); h.set(h.b, "failed");
    assert.equal(h.a.status, "open", "failed must not close a connected peer at once");
    h.advance(0);
    await h.until(() => h.a.stats().iceRestarts === 1 && h.a.pc.signalingState === "stable" &&
      !!h.a.pc.currentRemoteDescription && /pwd2/.test(h.a.pc.currentRemoteDescription.sdp));
    await h.flush();
    assert.ok(h.a.pc.calls.includes("restartIce"), "the original offerer calls restartIce()");
    assert.ok(!h.b.pc.calls.includes("restartIce") && !h.b.pc.calls.includes("createOffer"),
      "the answerer never offers — no glare");
    const codes = courier.codes();
    assert.equal(codes[0].length, 66, "a SHA-256 hex code plus the attempt tag");
    assert.equal(codes[0].slice(-2), "R0", "both sides met on one derived courier code");
    assert.deepEqual(codes.slice(1), [codes[0].slice(0, -1) + "1"],
      "the answerer then listens for a retry offer, on the next attempt's code");
    assert.equal(h.b.pc.currentRemoteDescription.sdp, h.a.pc.currentLocalDescription.sdp, "B applied A's restart offer");
    assert.equal(h.a.pc.currentRemoteDescription.sdp, h.b.pc.currentLocalDescription.sdp, "A applied B's restart answer");
    assert.ok(h.a.pc.currentLocalDescription.sdp.includes("a=ice-pwd:p0pwd2"), "the restart offer carries new credentials");
    assert.equal(h.a.pc.signalingState, "stable");
    assert.equal(h.a.stats().iceRestarts, 1);
    assert.equal(h.b.stats().iceRestarts, 1);
    h.set(h.a, "connected"); h.set(h.b, "connected");
    h.advance(30000);
    await h.flush();
    assert.equal(h.a.status, "open", "a recovered connection outlives the grace");
    assert.equal(h.b.status, "open");
    assert.ok(!h.a.pc.calls.includes("close"));
  } finally { h.done(); }
});

test("a courier offer that fails (no_relay mid network switch) does not end ICE restarts for the outage (#4998)", async () => {
  const board = boardCourier();
  let failNext = true;
  const courier = {
    ...board,
    offer: (code, sdp, token) => {
      if (failNext) { failNext = false; board.offers.push({ code, sdp, token, failed: true }); return Promise.resolve({ ok: false, error: "no_relay" }); }
      return board.offer(code, sdp, token);
    },
  };
  const h = restartPair(courier);
  try {
    await h.connect();
    h.a.setDisconnectGrace(25000);
    h.b.setDisconnectGrace(25000);
    h.set(h.a, "failed"); h.set(h.b, "failed");
    h.advance(0);
    assert.equal(await h.until(() => board.offers.length === 1), true, "the first restart offer went out");
    await h.flush();
    assert.equal(h.a.stats().iceRestarts, 1);
    // The network is back a few seconds later; nothing else changes state.
    for (let i = 0; i < 4 && h.a.stats().iceRestarts < 2; i++) { h.advance(1000); await h.flush(); }
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 2 && h.a.pc.signalingState === "stable" &&
      !!h.a.pc.currentRemoteDescription && h.a.pc.currentRemoteDescription.sdp === h.b.pc.currentLocalDescription.sdp), true,
      "the offerer tries again inside the grace and the answer lands (restarts: " + h.a.stats().iceRestarts + ")");
    assert.equal(board.offers[1].code, board.offers[0].code, "the retry stays on the attempt the answerer is listening for");
    h.set(h.a, "connected"); h.set(h.b, "connected");
    h.advance(30000);
    await h.flush();
    assert.equal(h.a.status, "open", "the recovered wire outlives the grace");
  } finally { h.done(); }
});

test("with no courier, ICE failed after connecting closes at the grace end, not at once", async () => {
  const h = restartPair(null);
  try {
    await h.connect();
    const reasons = [];
    h.a.onClose((r) => reasons.push(r));
    h.a.setDisconnectGrace(25000);
    h.set(h.a, "failed");
    h.advance(24000);
    assert.equal(h.a.status, "open", "the race's 25 s grace covers a failed pair too");
    h.advance(1000);
    assert.equal(h.a.status, "closed");
    assert.deepEqual(reasons, ["failed"]);
    assert.ok(!h.a.pc.calls.includes("restartIce"));
  } finally { h.done(); }
});

test("endEpisode resolves offerRestart's 8 s sleep instead of leaving the timer orphaned", async () => {
  let offers = 0;
  let releaseFirst;
  const courier = {
    offer: (code, sdp, token) => new Promise((resolve) => {
      offers++;
      if (offers === 1) releaseFirst = () => resolve({ ok: true, payload: "v=0\r\na=ice-pwd:p0pwd2\r\n" });
      else resolve({ ok: false });
    }),
    answer: () => Promise.resolve({ ok: false }),
  };
  const h = restartPair(courier);
  try {
    await h.connect();
    h.set(h.a, "disconnected");
    h.advance(3000);
    await h.until(() => !!releaseFirst, 3000);
    releaseFirst();
    await h.until(() => offers === 1, 3000);
    h.set(h.a, "connected");
    h.advance(100);
    await h.flush();
    h.set(h.a, "disconnected");
    h.advance(3000);
    // The second episode's restart code is a crypto.subtle.digest, which
    // settles on the thread pool: wait for the offer, not a fixed turn count.
    await h.until(() => offers === 2);
    assert.equal(offers, 2, "a second outage restarts ICE without waiting out the orphaned 8 s sleep");
  } finally { h.done(); }
});

test("a disconnect that heals before the restart answer rolls the pending offer back", async () => {
  const pending = { offer: () => new Promise(() => {}), answer: () => new Promise(() => {}) };
  const h = restartPair(pending);
  try {
    await h.connect();
    h.set(h.a, "disconnected");
    h.advance(2999);
    await h.flush();
    assert.ok(!h.a.pc.calls.includes("restartIce"), "a short blip starts no restart");
    h.advance(1);
    await h.until(() => h.a.pc.signalingState === "have-local-offer");
    assert.equal(h.a.pc.signalingState, "have-local-offer", "restart offer out after 3 s disconnected");
    h.set(h.a, "connected");
    await h.until(() => h.a.pc.signalingState === "stable");
    assert.ok(h.a.pc.calls.includes("rollback"));
    assert.equal(h.a.pc.signalingState, "stable", "the next outage starts from stable");
    assert.equal(h.a.status, "open");
  } finally { h.done(); }
});

test("connecting preserves the restart token and accepts its late valid answer", async () => {
  let pending;
  const courier = { offer: (code, sdp, token) => new Promise((resolve) => { pending = { code, sdp, token, resolve }; }),
    answer: () => new Promise(() => {}) };
  const h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000);
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => !!pending), true);
    h.set(h.a, "connecting"); await h.flush();
    assert.equal(pending.token.cancelled, false, "connecting is progress, not completed recovery");
    assert.equal(h.a.pc.signalingState, "have-local-offer");
    assert.equal(h.a.pc.calls.includes("rollback"), false);
    h.advance(1000);
    await h.b.pc.setRemoteDescription({ type: "offer", sdp: pending.sdp });
    await h.b.pc.setLocalDescription(await h.b.pc.createAnswer());
    pending.resolve({ ok: true, payload: h.b.pc.localDescription.sdp });
    assert.equal(await h.until(() => h.a.pc.signalingState === "stable"), true);
    assert.equal(h.a.pc.currentRemoteDescription.sdp, h.b.pc.localDescription.sdp);
    h.set(h.a, "connected"); h.advance(30000); await h.flush();
    assert.equal(pending.token.cancelled, true, "actual connected recovery closes the old restart generation");
    assert.equal(h.a.status, "open");
  } finally { h.done(); }
});

test("connecting keeps the outage deadline; close rejects a late answer and stale recovery event", async () => {
  let pending;
  const courier = { offer: (code, sdp, token) => new Promise((resolve) => { pending = { code, sdp, token, resolve }; }),
    answer: () => new Promise(() => {}) };
  const h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000);
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => !!pending), true);
    const original = h.a.pc.currentRemoteDescription;
    h.set(h.a, "connecting"); h.advance(24999);
    assert.equal(h.a.status, "open");
    h.advance(1);
    assert.equal(h.a.status, "closed", "an unfinished connecting state cannot remove the race's outage bound");
    assert.equal(pending.token.cancelled, true);
    const calls = h.a.pc.calls.slice();
    pending.resolve({ ok: true, payload: "late answer from a closed generation" });
    h.set(h.a, "connected"); await h.flush();
    assert.equal(h.a.pc.currentRemoteDescription, original);
    assert.deepEqual(h.a.pc.calls, calls, "late continuations/events cannot touch a closed PC");
    assert.equal(h.a.status, "closed");
  } finally { h.done(); }
});

test("actual connected recovery cancels an unanswered offer and refuses its late answer", async () => {
  let pending;
  const courier = { offer: (code, sdp, token) => new Promise((resolve) => { pending = { code, sdp, token, resolve }; }),
    answer: () => new Promise(() => {}) };
  const h = restartPair(courier);
  try {
    await h.connect();
    const original = h.a.pc.currentRemoteDescription;
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => !!pending), true);
    h.set(h.a, "connected");
    assert.equal(await h.until(() => h.a.pc.signalingState === "stable"), true);
    assert.equal(pending.token.cancelled, true);
    assert.equal(h.a.pc.calls.includes("rollback"), true);
    pending.resolve({ ok: true, payload: "answer from the canceled generation" });
    await h.flush(); h.advance(30000);
    assert.equal(h.a.pc.currentRemoteDescription, original);
    assert.equal(h.a.status, "open");
  } finally { h.done(); }
});

test("the healthy listener holds a long window; the answerer's own outage re-dials a fresh short one (perf hunt 6)", async () => {
  const courier = boardCourier(), h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000); h.b.setDisconnectGrace(25000);
    assert.equal(await h.until(() => courier.listens.length === 1), true);
    const healthy = courier.listens[0];
    assert.equal(healthy.listen, true, "a healthy race holds one long listen (no 12 s relay re-dial)");
    h.set(h.b, "failed"); h.advance(0);
    assert.equal(await h.until(() => courier.listens.length === 2), true, "the answerer's own outage listens again");
    const outage = courier.listens[1];
    assert.equal(healthy.token.cancelled, true, "the minutes-old socket set is dropped, not trusted");
    assert.equal(outage.listen, false, "an outage episode re-dials on the short window");
    assert.equal(outage.code, healthy.code, "…on the same credentials and attempt");
    h.a.close(); h.b.close(); await h.flush();
  } finally { h.done(); }
});

test("a connected answerer handles one-sided failure, retry, and subsequent credential generation", async () => {
  const courier = boardCourier(), h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000); h.b.setDisconnectGrace(25000);
    assert.equal(await h.until(() => courier.listens.length === 1), true, "the original answerer listens while healthy");
    const first = courier.listens[0];
    assert.equal(courier.offers.length, 0, "healthy endpoints never offer a restart");
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 1 && h.b.stats().iceRestarts === 1 &&
      h.a.pc.signalingState === "stable" && courier.listens.some((r) => r.code.slice(0, -2) !== first.code.slice(0, -2))), true);
    assert.equal(h.b.pc.connectionState, "connected", "the answerer never needed its own down event");
    assert.equal(h.b.pc.currentRemoteDescription.sdp, h.a.pc.currentLocalDescription.sdp);
    assert.equal(h.a.pc.currentRemoteDescription.sdp, h.b.pc.currentLocalDescription.sdp);
    const second = courier.listens.find((r) => r.code.slice(0, -2) !== first.code.slice(0, -2));
    assert.equal(second.code.slice(-2), "R0", "the next outage listens on the completed credentials");
    assert.ok(courier.listens.filter((r) => r.active && !r.token.cancelled).length <= 2);
    // The failed offerer has applied the answer but its new path is not yet
    // connected. Its retry still uses the previous generation's R1 topic.
    h.advance(8000);
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 2 && h.b.stats().iceRestarts === 2 &&
      h.a.pc.signalingState === "stable" && second.token.cancelled), true);
    assert.equal(courier.offers[1].code, first.code.slice(0, -1) + "1");
    assert.equal(h.b.pc.calls.includes("createOffer"), false, "only the original offerer can restart");
    h.set(h.a, "connected");
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 3 && h.b.stats().iceRestarts === 3 &&
      h.a.pc.signalingState === "stable"), true, "a second outage meets the still-connected answerer on the rotated secret");
    assert.notEqual(courier.offers[2].code.slice(0, -2), first.code.slice(0, -2));
    assert.equal(courier.offers[2].code.slice(-2), "R0");
    assert.ok(courier.listens.filter((r) => r.active && !r.token.cancelled).length <= 2,
      "obsolete generations do not accumulate live listeners");
    h.a.close(); h.b.close(); await h.flush();
    assert.ok(courier.listens.every((r) => r.token.cancelled));
    assert.ok(courier.offers.every((r) => r.token.cancelled));
    const before = h.b.pc.calls.slice();
    assert.equal(await first.reply("stale authenticated offer"), null);
    assert.deepEqual(h.b.pc.calls, before, "closed-generation courier callbacks are inert");
  } finally { h.done(); }
});

test("a healthy answerer rotates credentials before courier repost completion and expires only the old chain", async () => {
  const courier = boardCourier({ delayAnswerAck: true }), h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000); // B retains its shorter 5 s lobby grace
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 1 && h.a.pc.signalingState === "stable" &&
      courier.listens.some((r) => r.complete) && courier.listens.some((r) => !r.complete && r.code.slice(-2) === "R0")), true);
    const old = courier.listens.find((r) => r.complete);
    const fresh = courier.listens.find((r) => r !== old && !r.token.cancelled);
    assert.notEqual(fresh.code, old.code);
    assert.equal(old.active, true, "the answer is delivered while the real-style repost completion is still pending");
    h.set(h.a, "connected"); h.advance(5000); await h.flush();
    assert.equal(old.token.cancelled, true, "the previous retry chain expires at its own bound");
    assert.equal(fresh.token.cancelled, false, "its expiry cannot cancel the new credential generation");
    assert.equal(h.b.status, "open", "expiry of old signaling does not close a healthy connection");
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => h.a.stats().iceRestarts === 2 && h.b.stats().iceRestarts === 2 &&
      h.a.pc.signalingState === "stable"), true, "the next outage is answered without waiting for the old courier return");
    old.complete(); await h.flush();
    assert.equal(h.b.status, "open");
  } finally { h.done(); }
});

test("closing while a restart offer is being created prevents its late SDP mutation", async () => {
  const h = restartPair({ offer: () => new Promise(() => {}), answer: () => new Promise(() => {}) });
  try {
    await h.connect();
    const original = h.a.pc.localDescription;
    let release;
    h.a.pc.createOffer = () => new Promise((resolve) => { release = resolve; });
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => !!release), true);
    h.a.close();
    release({ type: "offer", sdp: "late SDP for a closed PC" }); await h.flush();
    assert.equal(h.a.pc.localDescription, original);
    assert.equal(h.a.pc.signalingState, "stable");
    assert.equal(h.a.status, "closed");
  } finally { h.done(); }
});

test("raising race grace also re-arms the answerer's live retry-generation expiry", async () => {
  const courier = boardCourier({ delayAnswerAck: true }), h = restartPair(courier);
  try {
    await h.connect(); h.a.setDisconnectGrace(25000);
    h.set(h.a, "failed"); h.advance(0);
    assert.equal(await h.until(() => courier.listens.some((r) => r.complete) && h.a.pc.signalingState === "stable"), true);
    const old = courier.listens.find((r) => r.complete);
    h.set(h.a, "connected");
    h.advance(1000); h.b.setDisconnectGrace(25000);
    h.advance(5000);
    assert.equal(old.token.cancelled, false, "lobby-to-race adoption extends the existing chain past its former deadline");
    h.advance(19999);
    assert.equal(old.token.cancelled, false);
    h.advance(1);
    assert.equal(old.token.cancelled, true, "the raised grace still bounds the old signaling generation");
    assert.equal(h.b.status, "open");
    old.complete(); await h.flush();
  } finally { h.done(); }
});

test("rtc stamps message ARRIVAL and hands it to onMessage; loopback stays unstamped", () => {
  // The clock-sync PONG math reads the third argument: rtc supplies a
  // performance.now() arrival stamp recorded at inbox push (pump-time
  // stamping put up to a frame of scheduling into every RTT sample — C-12).
  // Loopback deliberately passes none: its wire time is epoch-relative,
  // a different clock domain the session must not mix in.
  const h = pcHarness();
  try {
    const stamps = [];
    h.ep.onMessage((ch, data, at) => stamps.push(at));
    const before = performance.now();
    h.state.onmessage({ data: "x" });
    const after = performance.now();
    h.ep.pump();
    assert.equal(stamps.length, 1);
    assert.ok(stamps[0] >= before && stamps[0] <= after,
      `arrival stamp ${stamps[0]} outside [${before}, ${after}]`);
  } finally { h.done(); }

  const [a, b] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(7) });
  const atArgs = [];
  b.onMessage((ch, d, at) => atArgs.push(at));
  a.pump(0); b.pump(0);
  a.send(NetTransport.STATE, "y");
  b.pump(1);
  assert.deepEqual(atArgs, [undefined], "loopback must not invent an arrival clock");
});

// ── a malformed fetched ICE entry is not "this browser cannot do WebRTC" ─────
// Non-`stun:`/`turn:`/`turns:` urls are dropped at fetch (#11016). A
// well-formed `turn:` entry that still makes `new RTCPeerConnection` throw is
// dropped on the rtc() retry and must not stay cached for 55 minutes.
test("a fetched ICE entry that makes the constructor throw is dropped and rtc() retries STUN-only", async () => {
  const seen = [];
  class FakePC {
    constructor(cfg) {
      seen.push(cfg.iceServers);
      for (const e of cfg.iceServers) {
        const urls = Array.isArray(e.urls) ? e.urls : [e.urls];
        if (urls.some((u) => u === "turn:throws-on-construct:3478")) throw new TypeError("bad ICE url");
      }
      this.connectionState = "new"; this.iceConnectionState = "new"; this.iceGatheringState = "new";
    }
    createDataChannel(label) { return { label, readyState: "connecting", close() {} }; }
    close() {}
  }
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? "https://relay.example/creds" : null) };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ iceServers: [{ urls: "turn:throws-on-construct:3478", username: "u", credential: "c" }] }),
  });
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    await fresh.prefetchIce();
    assert.ok(fresh.iceServers({}).some((e) => e.urls === "turn:throws-on-construct:3478"), "the bad entry was cached");
    const ep = fresh.rtc({ role: "host" });
    assert.ok(ep && ep.pc, "the second construction must succeed");
    assert.equal(seen.length, 2, "one throw, one retry");
    assert.ok(seen[1].every((e) => (Array.isArray(e.urls) ? e.urls : [e.urls]).every((u) => /^stun:/.test(u))),
      "the retry gathers with STUN only");
    assert.ok(!fresh.iceServers({}).some((e) => e.urls === "turn:throws-on-construct:3478"),
      "the fetched list is forgotten, so the next prefetch is a fresh answer");
    // The STUN-only retry must stamp stats().turn false — hasRelay() after a
    // later good prefetch must not flip the already-built PC's failure copy.
    assert.equal(ep.stats().turn, false, "STUN-only retry stamps turn:false");
  } finally {
    delete global.RTCPeerConnection; delete global.localStorage; delete global.fetch;
  }
});

// ── stats().turn is the iceServers THIS PC was built with ───────────────────
// Lobby failureMsg branches on st.turn: "a relay was offered and did not carry
// it" vs "no relay is configured". hasRelay() is the LIVE module list — a
// credentials fetch that lands after new RTCPeerConnection (or expires while
// the PC still has TURN) made the copy lie. Stamp at construction.
test("stats().turn follows the PC's iceServers, not a later hasRelay() flip", async () => {
  class FakePC {
    constructor() {
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
    }
    createDataChannel(label) { return { label, readyState: "connecting", close() {} }; }
    close() {}
  }
  global.RTCPeerConnection = FakePC;
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? "https://relay.example/creds" : null) };
  try {
    const fresh = load("js/net/transport.js", "NetTransport");
    assert.equal(fresh.hasRelay(), false, "control: no relay yet");
    const ep = fresh.rtc({ role: "host" });
    assert.ok(ep && ep.pc);
    assert.equal(ep.stats().turn, false, "STUN-only PC reports turn:false");

    const turnServer = { urls: ["turn:relay.example:443"], username: "u", credential: "c" };
    global.fetch = async () => ({ ok: true, json: async () => ({ iceServers: [turnServer] }) });
    await fresh.prefetchIce();
    assert.equal(fresh.hasRelay(), true, "module list now has TURN");
    assert.equal(ep.stats().turn, false,
      "the already-built PC must not claim a relay it never gathered with");

    const withTurn = fresh.rtc({ role: "host" });
    assert.equal(withTurn.stats().turn, true, "a PC built after prefetch stamps turn:true");
    assert.equal(fresh.hasRelay(), true);
  } finally {
    delete global.RTCPeerConnection; delete global.localStorage; delete global.fetch;
  }
});

// ── the build is the one THIS shell is running ──────────────────────────────
// A tab left open across a deploy fetched the NEW version.json while running
// the OLD scripts. The shell stamps its own generation in <meta
// name="apex-build">, and that is what the handshake now reports; the fetch
// is the fallback for a shell with no stamp.
test("localBuild() reads the shell's apex-build meta before it fetches", async () => {
  let fetched = 0;
  global.fetch = async () => { fetched++; return { json: async () => ({ build: 2000 }) }; };
  global.document = { querySelector: (sel) => (sel === 'meta[name="apex-build"]' ? { content: " 1234 " } : null) };
  try {
    const fresh = load("js/net/handshake.js", "NetHandshake");
    assert.equal(fresh._test.metaBuild(), 1234);
    assert.equal(await fresh._test.localBuild(), 1234, "the meta wins");
    assert.equal(fetched, 0, "and version.json is never asked");
    global.document = { querySelector: () => null };
    const bare = load("js/net/handshake.js", "NetHandshake");
    assert.equal(bare._test.metaBuild(), null);
    assert.equal(await bare._test.localBuild(), 2000, "no stamp: the fetch still answers");
    assert.equal(fetched, 1);
  } finally { delete global.fetch; delete global.document; }
});

// ── peekCode: the format half of decodeCode, synchronous and connection-free ──
// The lobby runs it BEFORE it needs a transport, so a typo is refused as a
// typo while join() is still waiting on the ICE prefetch. It must agree with
// decodeCode on every shape decodeCode rejects without decoding.
test("peekCode refuses the shapes decodeCode refuses, synchronously, and accepts a real code", async () => {
  assert.equal(NetHandshake.peekCode("not-a-real-code").error, "bad_code");
  assert.match(NetHandshake.peekCode("not-a-real-code").message, /apex invite code/i);
  assert.equal(NetHandshake.peekCode("").error, "bad_code");
  assert.equal(NetHandshake.peekCode("APEX1.x.e30").error, "corrupt_code", "an unknown mode is corrupt, not foreign");
  assert.equal(NetHandshake.peekCode("APEX1.z").error, "bad_code", "two parts is not our shape");
  const ok = NetHandshake.peekCode("APEX1.p.e30");
  assert.equal(ok.ok, true); assert.equal(ok.mode, "p"); assert.equal(ok.body, "e30");
  for (const bad of ["not-a-real-code", "APEX1.x.e30", "APEX1.z"]) {
    assert.equal((await NetHandshake.decodeCode(bad)).error, NetHandshake.peekCode(bad).error, `decodeCode and peekCode agree on ${bad}`);
  }
});

test("loopback jitter never reorders the EVENT channel: it is reliable AND ordered on the real wire", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 40, jitterMs: 30, rnd: (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })() });
  const got = [];
  b.onMessage((ch, data) => { if (ch === NetTransport.EVENT) got.push(data); });
  a.pump(0); b.pump(0);
  for (let i = 0; i < 40; i++) a.send(NetTransport.EVENT, i);
  for (let t = 1; t < 400; t += 5) b.pump(t);
  assert.deepEqual(got, Array.from({ length: 40 }, (_, i) => i), "events arrive in send order under jitter");
});

test("a handler that closes the endpoint mid-pump stops the rest of that batch", () => {
  // rtc: EV.BYE → stop() → shutdown() inside one pump; the trailing MODEL /
  // LAP events in the same batch still reached handlers that do not check
  // `active` — "GAME VERSIONS DIFFER" for a peer that had already left.
  const [a, b] = NetTransport.loopback({ latencyMs: 0, rnd: () => 0.5 });
  let seen = 0;
  b.onMessage(() => { seen++; b.close(); });
  a.pump(0); b.pump(0);
  for (let i = 0; i < 5; i++) a.send(NetTransport.EVENT, i);
  b.pump(1);
  assert.equal(seen, 1, "nothing after the close is delivered");
  assert.equal(b.status, "closed");
});

// ── an answer names the offer it answers (L8-a) ─────────────────────────────
// An SDP answer carries only the answerer's credentials, so an answer to invite
// A used to be accepted onto a newer pending invite B and spin "Connecting…"
// for 60 s. The answer now carries `o` = hash of the offer's ufrag +
// fingerprint, and acceptAnswer refuses a mismatch as wrong_offer.
// ── waitForIce: completion between the pre-check and the listener must not hang ──
// Without a re-check after addEventListener, ICE can finish in that gap and the
// waiter sits until gatherTimeoutMs — room-code answers then race a dying courier.
test("waitForIce re-checks after listening and honors a null icecandidate end", async () => {
  class RacePC extends EventTarget {
    constructor() { super(); this.iceGatheringState = "gathering"; }
    addEventListener(type, fn, opts) {
      super.addEventListener(type, fn, opts);
      // Race: complete AFTER the initial === "complete" check, BEFORE any event.
      if (type === "icegatheringstatechange") this.iceGatheringState = "complete";
    }
  }
  const raced = new RacePC();
  const t0 = Date.now();
  assert.equal(await NetHandshake._test.waitForIce(raced, 4000), true,
    "must resolve from the post-listen re-check, not the 4 s timeout");
  assert.ok(Date.now() - t0 < 500, "must not wait out the gather timeout");

  class NullEndPC extends EventTarget {
    constructor() { super(); this.iceGatheringState = "gathering"; }
  }
  const nullEnd = new NullEndPC();
  const p = NetHandshake._test.waitForIce(nullEnd, 4000);
  nullEnd.dispatchEvent(Object.assign(new Event("icecandidate"), { candidate: null }));
  assert.equal(await p, true, "a null candidate ends gathering even if state lags");
});

// ── prefetchIce: keep last-good TURN while a TTL refresh is in flight ──────────
// Nulling fetchedIce before the replacement fetch lands forced iceServers() to
// STUN-only mid-refresh — a PC built in that window lost the relay it still had.
test("prefetchIce retains last-good TURN while a TTL refresh is in flight", async () => {
  const fresh = load("js/net/transport.js", "NetTransport");
  const turn1 = { urls: ["turn:relay.example:443"], username: "u1", credential: "c1" };
  const turn2 = { urls: ["turn:relay.example:443"], username: "u2", credential: "c2" };
  let now = 1_000_000;
  const realNow = Date.now.bind(Date);
  Date.now = () => now;
  let fetchN = 0;
  let resolveSecond;
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? "https://relay.example/creds" : null) };
  global.fetch = () => {
    fetchN++;
    if (fetchN === 1) {
      return Promise.resolve({ ok: true, json: async () => ({ iceServers: [turn1] }) });
    }
    return new Promise((r) => { resolveSecond = r; });
  };
  try {
    await fresh.prefetchIce();
    assert.ok(fresh.iceServers({}).some((e) => e.username === "u1"), "first fetch lands");
    now += 56 * 60 * 1000; // past ICE_CRED_TTL_MS (55 min)
    const refresh = fresh.prefetchIce();
    assert.equal(fetchN, 2, "TTL expiry starts a refresh");
    assert.ok(fresh.iceServers({}).some((e) => e.username === "u1"),
      "mid-refresh must still offer last-good TURN, not STUN-only");
    assert.equal(fresh.hasRelay(), true, "hasRelay stays true while refresh hangs");
    resolveSecond({ ok: true, json: async () => ({ iceServers: [turn2] }) });
    await refresh;
    assert.ok(fresh.iceServers({}).some((e) => e.username === "u2"), "replacement lands");
  } finally {
    Date.now = realNow;
    delete global.fetch;
    delete global.localStorage;
  }
});

test("prefetchIce follows TURN endpoint changes and removal", async () => {
  const fresh = load("js/net/transport.js", "NetTransport");
  let turnUrl = "https://relay-a.example/creds";
  const requested = [];
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? turnUrl : null) };
  global.fetch = async (url) => {
    requested.push(url);
    return { ok: true, json: async () => ({ iceServers: [{
      urls: "turn:" + new URL(url).host + ":443", username: url, credential: "c",
    }] }) };
  };
  try {
    await fresh.prefetchIce();
    assert.deepEqual(requested, ["https://relay-a.example/creds"]);
    assert.ok(fresh.iceServers({}).some((e) => e.username === turnUrl));

    turnUrl = "https://relay-b.example/creds";
    assert.ok(!fresh.iceServers({}).some((e) => e.username === requested[0]),
      "old endpoint credentials must disappear as soon as the setting changes");
    await fresh.prefetchIce();
    assert.deepEqual(requested, ["https://relay-a.example/creds", turnUrl]);
    assert.ok(fresh.iceServers({}).some((e) => e.username === turnUrl));

    turnUrl = null;
    await fresh.prefetchIce();
    assert.equal(fresh.hasRelay(), false, "removing the endpoint removes its relay");
    assert.equal(requested.length, 2, "removal does not start another fetch");
  } finally {
    delete global.fetch;
    delete global.localStorage;
  }
});

test("a late answer from an old TURN endpoint cannot replace the new relay", async () => {
  const fresh = load("js/net/transport.js", "NetTransport");
  let turnUrl = "https://relay-a.example/creds";
  let resolveA;
  global.localStorage = { getItem: (k) => (k === "apex26.turnApi" ? turnUrl : null) };
  global.fetch = (url) => {
    if (url.includes("relay-a")) return new Promise((resolve) => { resolveA = resolve; });
    return Promise.resolve({ ok: true, json: async () => ({ iceServers: [{ urls: "turn:relay-b.example", username: "b" }] }) });
  };
  try {
    const first = fresh.prefetchIce();
    turnUrl = "https://relay-b.example/creds";
    await fresh.prefetchIce();
    assert.ok(fresh.iceServers({}).some((e) => e.username === "b"));
    resolveA({ ok: true, json: async () => ({ iceServers: [{ urls: "turn:relay-a.example", username: "a" }] }) });
    await first;
    assert.ok(fresh.iceServers({}).some((e) => e.username === "b"));
    assert.ok(!fresh.iceServers({}).some((e) => e.username === "a"));
  } finally {
    delete global.fetch;
    delete global.localStorage;
  }
});

test("acceptAnswer refuses an answer built for an older offer, and refuses an id-less one", async () => {
  const fp = (n) => Array.from({ length: 32 }, (_, i) => ((i * n + 1) & 255).toString(16).padStart(2, "0").toUpperCase()).join(":");
  const sdp = (ufrag, f, setup) => ["v=0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "a=candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host", "a=ice-ufrag:" + ufrag,
    "a=ice-pwd:abcdefghijklmnopqrstuvwx", "a=fingerprint:sha-256 " + f, "a=setup:" + setup].join("\r\n") + "\r\n";
  const offerA = sdp("aaaa", fp(3), "actpass"), offerB = sdp("bbbb", fp(5), "actpass");
  const hostPc = (offer) => ({ signalingState: "have-local-offer", iceGatheringState: "complete",
    localDescription: { type: "offer", sdp: offer }, took: null,
    async setRemoteDescription(d) { this.took = d; this.signalingState = "stable"; } });
  const guestPc = () => ({ iceGatheringState: "complete", localDescription: null,
    async setRemoteDescription(d) { this.remote = d; },
    async createAnswer() { return { type: "answer", sdp: sdp("gggg", fp(7), "active") }; },
    async setLocalDescription(d) { this.localDescription = d; } });
  global.document = { querySelector: (sel) => (sel === 'meta[name="apex-build"]' ? { content: "817" } : null) };
  const priorSdp = globalThis.NetSdp, priorHash = globalThis.Hash32;
  globalThis.NetSdp = load("js/net/sdp.js", "NetSdp");
  globalThis.Hash32 = load("js/core/hash32.js", "Hash32");
  try {
    const hs = load("js/net/handshake.js", "NetHandshake");
    assert.match(hs._test.offerId(offerA), /^[0-9a-f]{8}$/);
    assert.notEqual(hs._test.offerId(offerA), hs._test.offerId(offerB), "fresh ufrag+fingerprint, fresh id");
    const inviteA = await hs.encodeCode({ b: 817, k: "offer", p: null, s: offerA });
    const answer = await hs.acceptInvite({ pc: guestPc() }, inviteA, { team: 1 });
    assert.equal(answer.ok, true);
    const decoded = await hs.decodeCode(answer.code);
    assert.equal(decoded.payload.o, hs._test.offerId(offerA), "the answer names offer A");

    const stale = await hs.acceptAnswer({ pc: hostPc(offerB) }, answer.code);
    assert.equal(stale.ok, false);
    assert.equal(stale.error, "wrong_offer");
    assert.match(stale.message, /older invite/i);

    const pcA = hostPc(offerA);
    assert.equal((await hs.acceptAnswer({ pc: pcA }, answer.code)).ok, true, "the right offer takes it");
    assert.equal(pcA.took.type, "answer");
    // A repost of the same answer against the same, now-answered offer is "already used", not "older invite".
    assert.equal((await hs.acceptAnswer({ pc: pcA }, answer.code)).error, "already_answered");

    // The OLD format (no `o`) still decodes but is refused (#6840 S6).
    const legacy = await hs.encodeCode({ b: 817, k: "answer", p: null, s: sdp("gggg", fp(7), "active") });
    assert.equal((await hs.acceptAnswer({ pc: hostPc(offerB) }, legacy)).error, "wrong_offer", "an id-less answer is refused");
  } finally {
    delete global.document;
    globalThis.NetSdp = priorSdp; globalThis.Hash32 = priorHash;
    if (priorHash === undefined) delete globalThis.Hash32;
  }
});


test("remote close drains accepted messages before terminal close on the next pump", () => {
  const h = pcHarness();
  try {
    const got = [];
    h.ep.onMessage((_, data) => got.push(data));
    h.ep.onClose(() => got.push("close"));
    h.event.onmessage({ data: "result" });
    h.event.onmessage({ data: "bye" });
    h.event.onclose();
    assert.equal(h.pcClosed(), 1, "wire resources release immediately");
    assert.deepEqual(got, []);
    h.state.onopen?.(); h.event.onopen?.();   // released by closePc (#11168)
    assert.equal(h.ep.status, "closing", "late opens cannot resurrect the wire");
    assert.equal(h.ep.send(NetTransport.EVENT, "late"), false);
    h.ep.pump();
    assert.deepEqual(got, ["result", "bye", "close"]);
    h.ep.pump();
    assert.equal(got.length, 3);
  } finally { h.done(); }
});

test("intentional local close discards accepted undelivered messages", () => {
  const h = pcHarness();
  try {
    let messages = 0;
    h.ep.onMessage(() => messages++);
    h.event.onmessage({ data: "result" });
    h.ep.close(); h.ep.pump();
    assert.equal(messages, 0);
  } finally { h.done(); }
});

test("BYE handling during remote-close drain can locally discard trailing mail", () => {
  const h = pcHarness();
  try {
    const got = [];
    h.ep.onMessage((_, data) => { got.push(data); if (data === "bye") h.ep.close(); });
    h.ep.onClose(() => got.push("close"));
    for (const data of ["result", "bye", "model"]) h.event.onmessage({ data });
    h.event.onclose(); h.ep.pump();
    assert.deepEqual(got, ["result", "bye", "close"]);
  } finally { h.done(); }
});

// ── rtc pump double-buffers its inbox ───────────────────────────────────────
// pump() used to detach the inbox with slice(0) on every frame that had mail.
// It now swaps two arrays; the detach guarantees above must survive the swap.
test("rtc pump: a BYE that shuts down mid-batch neither throws nor delivers the rest", () => {
  const h = pcHarness();
  try {
    const got = [];
    h.ep.onMessage((_, data) => { got.push(data); if (data === "bye") h.ep.close(); });
    for (const data of ["result", "bye", "model", "lap"]) h.event.onmessage({ data });
    assert.doesNotThrow(() => h.ep.pump());
    assert.deepEqual(got, ["result", "bye"]);
    assert.equal(h.ep.status, "closed");
    assert.equal(h.ep.pump(), 0, "nothing is left queued after the shutdown");
  } finally { h.done(); }
});

test("rtc pump: a message queued by a handler arrives on the NEXT pump, not this one", () => {
  const h = pcHarness();
  try {
    const got = [];
    let frame = 0;
    h.ep.onMessage((_, data) => {
      got.push(frame + ":" + data);
      if (data === "a") h.state.onmessage({ data: "queued-by-a" });
    });
    h.event.onmessage({ data: "a" });
    h.event.onmessage({ data: "b" });
    frame = 1; assert.equal(h.ep.pump(), 2);
    frame = 2; assert.equal(h.ep.pump(), 1);
    frame = 3; assert.equal(h.ep.pump(), 0);
    assert.deepEqual(got, ["1:a", "1:b", "2:queued-by-a"]);
  } finally { h.done(); }
});

test("rtc pump allocates no batch copy: the inbox alternates between two arrays", () => {
  const h = pcHarness();
  const push = Array.prototype.push, slice = Array.prototype.slice;
  const inboxes = [];
  let slices = 0, pumping = false;
  try {
    let got = 0;
    h.ep.onMessage(() => got++);
    Array.prototype.push = function (m) {
      // The transport's inbox record is the only pushed object with this shape.
      if (m && typeof m === "object" && "bytes" in m && "channel" in m && "at" in m) inboxes.push(this);
      return push.apply(this, arguments);
    };
    Array.prototype.slice = function () { if (pumping) slices++; return slice.apply(this, arguments); };
    for (let f = 0; f < 6; f++) {
      h.state.onmessage({ data: "s" + f });
      pumping = true; h.ep.pump(); pumping = false;
    }
    Array.prototype.push = push; Array.prototype.slice = slice;
    assert.equal(got, 6);
    assert.equal(inboxes.length, 6);
    assert.equal(slices, 0, "pump must not copy the inbox per frame");
    assert.notEqual(inboxes[0], inboxes[1], "the next frame's mail lands in the other buffer");
    for (let f = 2; f < 6; f++) assert.equal(inboxes[f], inboxes[f % 2], `frame ${f} reuses buffer ${f % 2}`);
  } finally {
    Array.prototype.push = push; Array.prototype.slice = slice;
    h.done();
  }
});

// #4770: with a private relay configured the ICE-restart courier must not
// fall back to the public Nostr relays (rendezvous.js: "a security boundary").
test("a private relay leaves the default ICE-restart courier off the public Nostr relays (#4770)", async () => {
  const calls = [];
  const spy = (...a) => { calls.push(a); return new Promise(() => {}); };
  const run = async (privateRelay) => {
    calls.length = 0;
    globalThis.NetNostr = { available: () => true, directExchange: spy };
    globalThis.NetRendezvous = { usingPrivateRelay: () => privateRelay };
    const h = restartPair(undefined);
    try {
      await h.connect();
      // A positive expectation waits for its condition (the digest settles off the microtask queue); the negative
      // one runs the same bounded wait, so it would see a call as late as the control does.
      await h.until(() => calls.length > 0, privateRelay ? 500 : 5000);
    } finally {
      h.done();
      delete globalThis.NetNostr; delete globalThis.NetRendezvous;
    }
    return calls.length;
  };
  assert.equal(await run(true), 0, "private relay: directExchange never called");
  assert.equal((await run(false)) > 0, true, "control: public default still listens");
});

// ── #10297: loopback congestion, awaitOpen unhooking ──────────────────────────
// m1: loopback was weaker than rtc: send() only refused a closed endpoint, so
// no net spec ever saw a backed-up STATE channel or a shed EVENT.
test("loopback EVENT critical backlog is capped like rtc; a late BYE displaces the oldest", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 10, bufferCap: 2 });
  a.pump(0); b.pump(0);
  const lap = (i) => JSON.stringify({ t: "lap", d: { lap: i } });
  const bye = JSON.stringify({ t: "bye", d: null });
  let queued = 0;
  for (let i = 0; i < 300; i++) {
    if (a.send(NetTransport.EVENT, lap(i))) queued++;
  }
  assert.equal(queued, 256, "critical backlog stops at EVENT_OUT_CAP");
  assert.equal(a.send(NetTransport.EVENT, lap(999)), false, "another LAP is refused when full");
  assert.equal(a.send(NetTransport.EVENT, bye), true, "BYE displaces the oldest critical");
  const got = [];
  b.onMessage((ch, d) => got.push(d));
  a.pump(50); b.pump(50);
  assert.equal(got.length, 256, "cap size preserved after displace");
  assert.equal(got[got.length - 1], bye, "BYE is the last frame delivered");
});

test("loopback bufferCap refuses a backed-up STATE send and sheds only non-critical EVENTs", () => {
  const [a, b] = NetTransport.loopback({ latencyMs: 10, bufferCap: 2 });
  a.pump(0); b.pump(0);
  assert.equal(a.send(NetTransport.STATE, "s1"), true);
  assert.equal(a.send(NetTransport.STATE, "s2"), true);
  assert.equal(a.send(NetTransport.STATE, "s3"), false, "third un-pumped STATE send is refused");
  assert.equal(a.send(NetTransport.EVENT, JSON.stringify({ t: "lap" })), true);
  assert.equal(a.send(NetTransport.EVENT, JSON.stringify({ t: "strategy" })), true);
  assert.equal(a.send(NetTransport.EVENT, JSON.stringify({ t: "strategy" })), false, "non-critical shed when backed up");
  assert.equal(a.send(NetTransport.EVENT, JSON.stringify({ t: "bye" })), true, "a critical EVENT still queues");
  const got = [];
  b.onMessage((ch, d) => got.push(ch + ":" + d));
  a.pump(20); b.pump(20);
  assert.equal(got.length, 5, "s1, s2, lap, strategy, bye");
  assert.equal(a.send(NetTransport.STATE, "s4"), true, "drained: the channel takes sends again");
  // Default: no cap, today's behaviour.
  const [c] = NetTransport.loopback({ latencyMs: 10 });
  for (let i = 0; i < 50; i++) assert.equal(c.send(NetTransport.STATE, "x" + i), true);
});

test("loopback EVENT_CRITICAL matches transport-rtc.js EVENT_CRITICAL", () => {
  assert.deepEqual(Object.keys(NetLoopback.EVENT_CRITICAL).sort(),
    Object.keys(NetRtc.EVENT_CRITICAL).sort());
});

// m2: awaitOpen hooked onOpen/onClose and never unhooked: a re-offer loop on
// one transport grew both handler lists by a pair per call.
test("awaitOpen unhooks its open/close handlers on every outcome", async () => {
  const fresh = NetTransport.loopback()[0];
  const base = { open: fresh._handlers.open.length, close: fresh._handlers.close.length };
  fresh.status = NetTransport.STATUS.CONNECTING;
  const timers = [];
  const clock = { setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: () => {} };
  for (let i = 0; i < 5; i++) {
    const p = NetHandshake.awaitOpen(fresh, { deadlineMs: 1000, clock });
    timers.shift()();
    assert.equal((await p).error, "timeout");
  }
  assert.equal(fresh._handlers.open.length, base.open, "open handlers did not grow");
  assert.equal(fresh._handlers.close.length, base.close, "close handlers did not grow");
  // An open that fires mid-emit unhooks without skipping the next handler.
  let after = 0;
  const p = NetHandshake.awaitOpen(fresh, {});
  fresh.onOpen(() => { after++; });
  fresh._emit("open");
  assert.deepEqual(await p, { ok: true });
  assert.equal(after, 1, "the handler after awaitOpen's still ran");
});
