/* net-lobby-rendezvous.test.mjs — a ROOM CODE pairs two real lobbies (#13170 m4).
 *
 * net-lobby-lifecycle stubs NetRendezvous, so nothing proved that what
 * lobby.js hands NetRendezvous.hostRoom / swap (the code, the offer, the
 * mintOffer / onJoiner / reply callbacks) is what rendezvous.js and nostr.js
 * read. Here two game VMs each run their REAL lobby.js, rendezvous.js and
 * nostr.js; their WebSockets reach one shared in-memory relay that routes an
 * EVENT to every REQ whose `#x` holds its topic, as a NIP-01 relay does.
 *
 * Only two seams are stubbed: the vendored Trystero import (subscribe /
 * createEvent, as net-nostr-sockets.test.mjs stubs it) and NetHandshake, whose
 * SDP needs an RTCPeerConnection. Each host offer mints a loopback pair held
 * CONNECTING (`hold`); it opens only when the host's acceptAnswer receives the
 * guest's answer to THAT offer, and the guest only answers an offer the relay
 * delivered. So the pair can only connect through the code exchange.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const NOSTR_SRC = fs.readFileSync(path.join(ROOT, "js/net/nostr.js"), "utf8");
const topicToKind = (topic) => topic.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 10000 + 20000;

// One relay, every socket of both VMs. Delivery is a host-realm macrotask, like a real socket.
function makeRelay() {
  const live = new Set();
  const published = [];   // { from, topic }
  class FakeWebSocket {
    constructor(url) {
      this.url = url; this.readyState = 0; this.subs = new Map();
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      live.add(this);
      setTimeout(() => { if (this.readyState !== 0) return; this.readyState = 1; if (this.onopen) this.onopen(); }, 0);
    }
    send(frame) {
      const m = JSON.parse(frame);
      if (m[0] === "REQ") { this.subs.set(m[1], (m[2] && m[2]["#x"]) || []); return; }
      if (m[0] !== "EVENT") return;
      const ev = m[1];
      const topic = ((ev.tags || []).find((t) => t[0] === "x") || [])[1];
      published.push({ from: this, topic });
      for (const s of live) {
        if (s.readyState !== 1) continue;
        for (const [sid, xs] of s.subs) {
          if (!xs.includes(topic)) continue;
          const data = JSON.stringify(["EVENT", sid, ev]);
          setTimeout(() => { if (s.readyState === 1 && s.onmessage) s.onmessage({ data }); }, 0);
        }
      }
    }
    close() { if (this.readyState === 3) return; this.readyState = 3; live.delete(this); if (this.onclose) this.onclose({}); }
  }
  return { FakeWebSocket, published };
}

// The two Trystero helpers nostr.js calls, with Trystero's REQ shape.
const trystero = {
  subscribe: (subId, topic) => JSON.stringify(["REQ", subId, { kinds: [topicToKind(topic)], since: Math.floor(Date.now() / 1000), "#x": [topic] }]),
  createEvent: async (topic, content) => JSON.stringify(["EVENT", {
    id: "ev-" + Math.random().toString(36).slice(2), kind: topicToKind(topic), content,
    created_at: Math.floor(Date.now() / 1000), tags: [["x", topic]],
  }]),
};

// The real nostr.js, re-evaluated with its vendored import replaced; rendezvous.js
// reads the NetNostr global at call time, so it picks this copy up.
function wireRelay(game, relay) {
  const { sandbox, ctx } = game;
  sandbox.WebSocket = relay.FakeWebSocket;
  // The page has both; game-vm does not (no other VM caller encodes base64).
  if (typeof sandbox.btoa !== "function") Object.assign(sandbox, { btoa, atob });
  sandbox.__importNostr = () => Promise.resolve(trystero);
  sandbox.localStorage.setItem("apex26.nostrRelays", JSON.stringify(["wss://relay.test"]));
  assert.ok(NOSTR_SRC.includes('import("@trystero-p2p/nostr")'), "the vendored import is the seam this test replaces");
  vm.runInContext(NOSTR_SRC.replace('import("@trystero-p2p/nostr")', "__importNostr()").replace(/^const\b/gm, "var"),
    ctx, { filename: absSrc("js/net/nostr.js") });
  assert.equal(typeof sandbox.NetRendezvous.hostRoom, "function", "the real rendezvous.js is loaded");
}

// Held loopback pairs; offer i opens only on the guest's answer to offer i.
function wireHandshake(host, guest, log) {
  const pairs = [];
  host.G.netLobby.setTransportFactory(() => {
    const p = host.sandbox.NetTransport.loopback({ latencyMs: 0, hold: true });
    pairs.push(p);
    return p[0];
  });
  guest.G.netLobby.setTransportFactory(() => (pairs.length ? pairs[pairs.length - 1][1] : null));
  const idx = (t, end) => pairs.findIndex((p) => p[end] === t);
  host.sandbox.NetHandshake = Object.assign({}, host.sandbox.NetHandshake, {
    createInvite: async (t) => { const i = idx(t, 0); log.push("offer-" + i); return { ok: true, code: "offer-" + i }; },
    acceptAnswer: async (t, answer) => {
      const i = idx(t, 0);
      log.push("host got " + answer);
      if (answer !== "answer-" + i) return { ok: false, error: "wrong_offer", message: "" };
      t.release();
      return { ok: true };
    },
  });
  guest.sandbox.NetHandshake = Object.assign({}, guest.sandbox.NetHandshake, {
    acceptInvite: async (t, invite) => {
      const i = idx(t, 1);
      log.push("guest got " + invite);
      if (invite !== "offer-" + i) return { ok: false, error: "wrong_offer", message: "" };
      return { ok: true, code: "answer-" + i };
    },
  });
  return pairs;
}

test("a room code pairs a real host and joiner lobby through rendezvous.js + nostr.js over one relay (#13170 m4)", async () => {
  const host = await createGame({}), guest = await createGame({});
  const H = host.G.netLobby, J = guest.G.netLobby;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const statusOf = (g) => String((g.sandbox.document.getElementById("vs-status") || {}).textContent || "");
  const pump = async (pred, what, turns = 600) => {
    for (let i = 0; i < turns && !pred(); i++) { await sleep(20); host.flushTimers(true); guest.flushTimers(true); }
    assert.ok(pred(), what + " (host: " + JSON.stringify(statusOf(host)) + ", guest: " + JSON.stringify(statusOf(guest)) + ")");
  };
  const relay = makeRelay();
  const log = [];
  try {
    wireRelay(host, relay); wireRelay(guest, relay);
    const pairs = wireHandshake(host, guest, log);

    H.open();
    const hosted = await H.codeHost();
    assert.equal(hosted.ok, true, "codeHost opened a room: " + JSON.stringify(hosted));
    assert.equal(hosted.subscribed, true, "…on the public relay path (NetRendezvous.hostRoom)");
    const code = hosted.code;
    assert.ok(guest.sandbox.NetRendezvous.valid(code), "a valid room code: " + code);
    await pump(() => relay.published.length >= 1, "the host's offer reached the relay");
    assert.equal(pairs.length, 1, "one offer, one held pair");
    assert.equal(pairs[0][0].status, "connecting", "nothing connects before the code is used");

    J.open();
    let joined = null;
    J.codeJoin(code).then((r) => { joined = r || { ok: false }; });
    await pump(() => log.includes("guest got offer-0"), "the joiner heard the host's offer over the relay");
    await pump(() => log.includes("host got answer-0"), "the host heard the joiner's answer over the relay");
    await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer,
      "both lobbies reached the paired room");
    assert.doesNotMatch(statusOf(guest), /Looking for/, "the joiner is past \"Looking for…\"");
    const topics = new Set(relay.published.map((p) => p.topic));
    assert.equal(topics.size, 2, "offer and answer rode two topics of the one code");
    await pump(() => joined, "codeJoin settled once paired");
    // onConnected stops the code wait, so a join that paired settles `cancelled`
    // (silently: codeJoin says nothing for it); anything else is a real failure.
    assert.ok(joined.ok || joined.error === "cancelled", "…without an error: " + JSON.stringify(joined));
    assert.equal(J.status().connected, true, "…and the joiner is still paired");
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});
