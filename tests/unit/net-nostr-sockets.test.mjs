/* net-nostr-sockets.test.mjs — the room-code exchange's relay sockets, on a fake WebSocket.
 *
 * Two things a phone host hit in the field:
 *   - the REQ carried `since: now()` from Trystero — THIS device's clock — and a
 *     relay applies it to live events, so a phone a few minutes fast never
 *     heard the host's offer;
 *   - a socket the browser closed while the page was hidden (the host
 *     switching to a messaging app to send the code) was never reopened, so
 *     the room went deaf and the host was told "Nobody joined".
 * The module is evaluated in a VM with a WebSocket the test drives by hand and
 * a stub of the two vendored Trystero helpers it calls.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function boot({ joinMs, listenMs, stableMs, throwUrls, checkMs, noRelayMs, relays, holdFirstSign, reconnectMs, watchTimers } = {}) {
  const sockets = [];
  const signs = { n: 0, release: null };
  const firstHeld = holdFirstSign ? new Promise((r) => { signs.release = r; }) : null;
  const throws = new Set(throwUrls || []);
  const throwCount = new Map();
  class FakeWebSocket {
    constructor(url) {
      if (throws.has(url)) {
        const n = throwCount.get(url) || 0;
        throwCount.set(url, n + 1);
        if (n === 0) throw new TypeError("WebSocket stub refused");
      }
      this.url = url; this.readyState = 0; this.sent = [];
      this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null;
      sockets.push(this);
    }
    send(frame) { this.sent.push(frame); }
    close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) this.onclose({}); }
    // test controls
    open() { this.readyState = 1; if (this.onopen) this.onopen(); }
    drop() { this.readyState = 3; if (this.onclose) this.onclose({}); }   // the browser killed it
  }
  const listeners = new Map();
  const document = {
    hidden: false,
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    removeEventListener: (ev, fn) => { if (listeners.get(ev) === fn) listeners.delete(ev); },
  };
  // The two vendored Trystero helpers the exchange calls, with Trystero's
  // own REQ shape (kinds / since / #x), so the test proves what is stripped.
  const mod = {
    subscribe: (subId, topic) => JSON.stringify(["REQ", subId, { kinds: [topicToKind(topic)], since: Math.floor(Date.now() / 1000), "#x": [topic] }]),
    createEvent: async (topic, content) => {
      const n = ++signs.n;
      if (n === 1 && firstHeld) await firstHeld;
      return JSON.stringify(["EVENT", { id: "id" + n + "-" + Math.random().toString(36).slice(2), kind: topicToKind(topic), content, tags: [["x", topic]] }]);
    },
  };
  const sb = {
    console, Object, Array, String, Number, Promise, JSON, Math, Date, Map, Set, Error, TypeError, URL,
    Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, DataView,
    setTimeout, clearTimeout, setInterval, clearInterval, btoa, atob,
    crypto: webcrypto,
    WebSocket: FakeWebSocket,
    document,
    localStorage: { getItem: (k) => (k === "apex26.nostrRelays" ? JSON.stringify(relays || ["wss://a.test", "wss://b.test"]) : null), setItem() {}, removeItem() {} },
    Log: { info() {}, warn() {}, error() {} },
    __importNostr: () => Promise.resolve(mod),
  };
  const ctx = vm.createContext(sb);
  for (const f of ["js/net/bytes.js", "js/net/rendezvous.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const src = read("js/net/nostr.js");
  assert.ok(src.includes('import("@trystero-p2p/nostr")'), "the vendored import is the seam this test replaces");
  let patched = src.replace('import("@trystero-p2p/nostr")', "__importNostr()").replace(/^const\b/gm, "var");
  // A shortened guest find-window, so the reply-deadline case runs in seconds.
  if (joinMs) patched = patched.replace("const JOIN_TIMEOUT_MS = 12000", "const JOIN_TIMEOUT_MS = " + joinMs);
  if (listenMs) patched = patched.replace("const LISTEN_TIMEOUT_MS = 300000", "const LISTEN_TIMEOUT_MS = " + listenMs);
  if (checkMs) patched = patched.replace("const RELAY_CHECK_MS = 6000", "const RELAY_CHECK_MS = " + checkMs);
  if (noRelayMs) patched = patched.replace("const NO_RELAY_MAX_MS = 15000", "const NO_RELAY_MAX_MS = " + noRelayMs);
  if (stableMs) patched = patched.replace("Date.now() - openAt >= 5000", "Date.now() - openAt >= " + stableMs);
  if (reconnectMs) patched = patched.replace("const RECONNECT_MS = [1000, 2000, 4000, 8000, 15000]", "const RECONNECT_MS = " + JSON.stringify(reconnectMs));
  // watchTimers: expose the exchange's `timers` list and count the timers
  // actually pending, so a test can prove the list holds only live ids.
  const live = new Set();
  if (watchTimers) {
    patched = patched.replace("const timers = [];", "const timers = []; globalThis.__timers = timers;");
    sb.setTimeout = (fn, ms) => { const id = setTimeout(() => { live.delete(id); fn(); }, ms); live.add(id); return id; };
    sb.clearTimeout = (id) => { live.delete(id); clearTimeout(id); };
  }
  vm.runInContext(patched, ctx, { filename: absSrc("js/net/nostr.js") });
  const NetNostr = vm.runInContext("NetNostr", ctx);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  // The topics are PBKDF2-stretched (120 000 rounds) before any socket opens.
  const untilSockets = async (n) => { for (let i = 0; i < 300 && sockets.length < n; i++) await tick(); };
  return { live, timers: () => ctx.__timers, signs, NetNostr, NetRendezvous: vm.runInContext("NetRendezvous", ctx), NetBytes: vm.runInContext("NetBytes", ctx), sockets, document, listeners, tick, untilSockets, fire: (ev) => { const fn = listeners.get(ev); if (fn) fn(); } };
}

function subIdFromSocket(w) {
  const req = w.sent.find((f) => f.startsWith('["REQ"'));
  assert.ok(req, "REQ was sent before injecting an EVENT");
  return JSON.parse(req)[1];
}

function roomEvent(topic, contentB64, createdAt, kind, tags) {
  return {
    content: contentB64,
    created_at: createdAt,
    kind: kind ?? topicToKind(topic),
    tags: tags ?? [["x", topic]],
  };
}

async function offerTopic(h) {
  return h.NetRendezvous.topic("ABCDEF", "offer");
}

function topicToKind(topic) {
  return topic.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 10000 + 20000;
}

test("a WebSocket constructor throw schedules the same backoff retry as onclose", async () => {
  const h = boot({ throwUrls: ["wss://a.test"] });
  const roomP = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(h.sockets.filter((s) => s.url === "wss://a.test").length, 1,
    "the first connect attempt threw but a retry was scheduled for relay a");
  h.sockets[0].open();
  const room = await roomP;
  assert.equal(room.ok, true);
  room.stop();
});

test("a duplicated relay override yields one URL and one socket (#11625 m2)", async () => {
  const h = boot({ relays: ["wss://a.test", "wss://a.test"] });
  assert.deepEqual([...h.NetNostr.relayUrls()], ["wss://a.test"], "relayUrls() dedupes the override");
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(1);
  for (let i = 0; i < 10; i++) await h.tick();
  assert.equal(h.sockets.length, 1, "one socket for the one relay, not two");
  room.stop();
});

test("a relay connect storm signs the offer once and sends it once per socket (#9204 N4)", async () => {
  const urls = ["wss://a.test", "wss://b.test", "wss://c.test", "wss://d.test", "wss://e.test"];
  const h = boot({ relays: urls });
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(5);
  assert.equal(h.sockets.length, 5, "one socket per relay");
  for (const w of h.sockets) { w.open(); await h.tick(); }       // opening in turn, each after the last frame landed
  for (let i = 0; i < 10; i++) await h.tick();
  assert.equal(h.signs.n, 1, "sealed and signed once, not once per open");
  const events = h.sockets.map((w) => w.sent.filter((f) => JSON.parse(f)[0] === "EVENT"));
  assert.deepEqual(events.map((e) => e.length), [1, 1, 1, 1, 1], "each socket gets the offer exactly once");
  assert.equal(new Set(events.flat()).size, 1, "the same signed frame on every relay");
  room.stop();
});

test("sockets opening in the same tick share one in-flight sign and get one send each", async () => {
  const urls = ["wss://a.test", "wss://b.test", "wss://c.test", "wss://d.test", "wss://e.test"];
  const h = boot({ relays: urls });
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(5);
  for (const w of h.sockets) w.open();
  for (let i = 0; i < 10; i++) await h.tick();
  assert.equal(h.signs.n, 1);
  assert.deepEqual(h.sockets.map((w) => w.sent.filter((f) => JSON.parse(f)[0] === "EVENT").length), [1, 1, 1, 1, 1]);
  room.stop();
});

test("a rotate() while the open's sign is in flight: the stale offer is not sent after the new one (#9204 N4)", async () => {
  const h = boot({ holdFirstSign: true });
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "A", onJoiner: () => {} });
  await h.untilSockets(2);
  h.sockets[0].open();                        // signs A, held
  await h.tick();
  await room.rotate("B");                     // signs and sends B
  h.signs.release();                          // A's sign lands late
  for (let i = 0; i < 5; i++) await h.tick();
  const ids = h.sockets[0].sent.map((f) => JSON.parse(f)).filter((m) => m[0] === "EVENT").map((m) => m[1].id.split("-")[0]);
  assert.deepEqual(ids, ["id2"], "only the rotated offer reaches the relay");
  room.stop();
});

test("the REQ carries no `since`: a fast device clock must not filter the host's offer", async () => {
  const h = boot();
  const p = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(2);
  assert.equal(h.sockets.length, 2, "one socket per relay");
  h.sockets[0].open();
  await h.tick();
  const req = JSON.parse(h.sockets[0].sent[0]);
  assert.equal(req[0], "REQ");
  assert.ok(Array.isArray(req[2].kinds) && req[2]["#x"], "kinds and the topic tag survive");
  assert.equal(req[2].since, undefined, "no device-clock lower bound");
  const room = await p;
  assert.equal(room.ok, true);
  room.stop();
});

test("a socket the browser dropped is reopened, and once at return to the foreground", async () => {
  const h = boot();
  const p = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.tick();
  const room = await p;
  const [a, b] = h.sockets;
  a.open(); b.open();
  await h.tick();
  // The page is hidden; the browser kills both sockets.
  h.document.hidden = true;
  a.drop(); b.drop();
  assert.equal(h.sockets.length, 2, "nothing reopens while hidden and before the backoff");
  // Back to the foreground: reopened at once, one per relay, no duplicates.
  h.document.hidden = false;
  h.fire("visibilitychange");
  assert.equal(h.sockets.length, 4, "one new socket per relay");
  assert.deepEqual(h.sockets.slice(2).map((s) => s.url).sort(), ["wss://a.test", "wss://b.test"]);
  h.fire("visibilitychange");
  assert.equal(h.sockets.length, 4, "a second visibility event opens nothing while those are connecting");
  h.sockets[2].open();
  assert.equal(JSON.parse(h.sockets[2].sent[0])[0], "REQ", "the reopened socket re-subscribes");
  // With the page visible, a dropped socket comes back on the backoff alone.
  h.sockets[2].drop();
  assert.equal(h.sockets.length, 4);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(h.sockets.length, 5, "reopened after the first backoff step");
  assert.equal(h.sockets[4].url, "wss://a.test");
  room.stop();
  await h.tick();
  assert.equal(h.listeners.size, 0, "stop() removes the visibility listener");
});

test("a relay that opens then closes keeps backing off; one that stayed up is retried at 1 s (#4472)", async () => {
  const h = boot({ stableMs: 150 });
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(2);
  const url = h.sockets[0].url;
  const count = () => h.sockets.filter((s) => s.url === url).length;
  h.sockets[0].open(); h.sockets[0].drop();                      // flap 1: closes at once
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(count(), 2, "first retry after 1 s");
  h.sockets.filter((s) => s.url === url)[1].open(); h.sockets.filter((s) => s.url === url)[1].drop();   // flap 2
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(count(), 2, "second retry waits 2 s, not 1 s: the open did not reset the backoff");
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(count(), 3, "second retry after 2 s");
  const third = h.sockets.filter((s) => s.url === url)[2];
  third.open();
  await new Promise((r) => setTimeout(r, 200));                  // stayed open past stableMs
  third.drop();
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(count(), 4, "a socket that stayed up earns the 1 s backoff again");
  room.stop();
});

// #12889: later() used to keep every fired timer id until finish(), so a long
// listen with flapping relays grew the list by one id per reconnect.
test("50 relay closes leave only live timer ids in the exchange's timers list", async () => {
  const h = boot({ reconnectMs: [5, 5, 5, 5, 5], watchTimers: true });
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(2);
  const url = h.sockets[0].url;
  const latest = () => h.sockets.filter((s) => s.url === url).at(-1);
  try {
    for (let i = 0; i < 50; i++) {
      const before = h.sockets.length;
      latest().drop();
      for (let k = 0; k < 100 && h.sockets.length === before; k++) await new Promise((r) => setTimeout(r, 2));
      assert.equal(h.sockets.length, before + 1, `close ${i + 1} reconnected`);
    }
    const timers = h.timers();
    assert.ok(Array.isArray(timers), "the watchTimers seam exposed the exchange's list");
    assert.ok(timers.length <= h.live.size, `timers holds ${timers.length} ids, ${h.live.size} pending`);
    for (const id of timers) assert.ok(h.live.has(id), "every listed id is a pending timer");
  } finally { room.stop(); }
  assert.equal(h.timers().length, 0, "finish() empties the list");
});

test("after stop() a closing socket is not reopened", async () => {
  const h = boot();
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(1);
  h.sockets[0].open();
  room.stop();
  const n = h.sockets.length;
  h.fire("visibilitychange");
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(h.sockets.length, n, "nothing reopens once the exchange is over");
});

test("JOIN_TIMEOUT_MS is the ~8–15 s lobby join target, not a two-minute hang", () => {
  const h = boot();
  assert.ok(h.NetNostr.JOIN_TIMEOUT_MS >= 8000, "enough headroom for relay open + a few reposts");
  assert.ok(h.NetNostr.JOIN_TIMEOUT_MS <= 15000, "fake/missing codes must not sit on Looking for…");
});

test("HOST_TIMEOUT_MS is ~120 s so a typed room code still works (#1061 guest stay short)", () => {
  const h = boot();
  assert.ok(h.NetNostr.HOST_TIMEOUT_MS >= 60000, "host must outlast a human carrying the code");
  assert.ok(h.NetNostr.HOST_TIMEOUT_MS <= 180000, "not forever — INVITE ANOTHER refreshes");
  assert.ok(h.NetNostr.HOST_TIMEOUT_MS > h.NetNostr.JOIN_TIMEOUT_MS * 4,
    "host and guest deadlines must not share the 12 s JOIN window");
});

test("Nostr expired copy is actionable (no false 'couple of minutes' claim)", () => {
  const src = read("js/net/nostr.js");
  assert.match(src, /Nobody answered that code/);
  assert.match(src, /Check the letters/);
  assert.match(src, /fresh one/);
  assert.doesNotMatch(src, /Codes only last a couple of minutes/);
});

test("host expiry uses HOST_TIMEOUT_MS; guest keeps JOIN_TIMEOUT_MS (source)", () => {
  const src = read("js/net/nostr.js");
  assert.match(src, /const HOST_TIMEOUT_MS = 120000/);
  assert.match(src, /hosting \? HOST_TIMEOUT_MS : JOIN_TIMEOUT_MS/);
  assert.match(src, /clearExpire\(\)/, "guest clears expiry once the answer is posted");
});

test("host room survives past JOIN_TIMEOUT; guest still expires around it (acceptance)", async () => {
  // Live repro 14296/3faf59d9: host code T9Q4VH died at 12 s with JOIN_TIMEOUT
  // shared across roles. Real timers (PBKDF2 needs them); host + guest run in
  // parallel so wall time is one JOIN_TIMEOUT window, not two.
  const hostH = boot();
  const guestH = boot();
  let hostFail = null;
  const hostP = hostH.NetNostr.directExchange({
    code: "T9Q4VH", send: "OFFER", onJoiner: () => {},
    onFail: (r) => { hostFail = r; },
  });
  const guestP = guestH.NetNostr.directExchange({
    code: "ZZZZZZ",
    reply: async () => { throw new Error("no offer expected"); },
  });
  await Promise.all([hostH.untilSockets(1), guestH.untilSockets(1)]);
  hostH.sockets[0].open();
  guestH.sockets[0].open();
  const hostRoom = await hostP;
  assert.equal(hostRoom.ok, true, "host exchange resolves to a live room handle");

  const joinMs = guestH.NetNostr.JOIN_TIMEOUT_MS;
  assert.ok(joinMs <= 15000, "#1061 guest window intact");
  const guestRes = await Promise.race([
    guestP,
    new Promise((_, rej) => setTimeout(() => rej(new Error("guest hung past JOIN_TIMEOUT")), joinMs + 3000)),
  ]).then((r) => r, (e) => e);
  assert.equal(guestRes && guestRes.ok, false, "missing-code guest still fails");
  assert.equal(guestRes && guestRes.error, "expired", "…with expired, not a hang");

  // Same wall time is still well under HOST_TIMEOUT — host must not have fired onFail.
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(hostFail, null, "host must NOT expire at JOIN_TIMEOUT");
  assert.ok(hostH.sockets.some((s) => s.readyState === 1), "host sockets still open past guest expiry");
  hostRoom.stop();
});

test("a guest that finds the offer late is not expired while it builds the answer (bug-hunt 8.3)", async () => {
  // JOIN_TIMEOUT_MS (shortened to 1.5 s here) is the window to FIND the offer.
  // The reply (build + ICE gather) takes 2.5 s: longer than the whole window.
  // Before the fix the join timer kept running, won, and heard() returned
  // without ever publishing the answer.
  const h = boot({ joinMs: 1500 });
  assert.equal(h.NetNostr.JOIN_TIMEOUT_MS, 1500, "the patch took");
  const token = { cancelled: false };
  let res = null, replyDone = false;
  const p = h.NetNostr.directExchange({
    code: "ABCDEF", token,
    reply: async () => { await new Promise((r) => setTimeout(r, 2500)); replyDone = true; return "ANSWER"; },
  }).then((r) => { res = r; return r; });
  await h.untilSockets(1);
  const w = h.sockets[0];
  w.open();
  const sealed = await h.NetRendezvous.seal("ABCDEF", "OFFER", "offer");
  const now = Math.floor(Date.now() / 1000);
  const topic = await offerTopic(h);
  w.onmessage({ data: JSON.stringify(["EVENT", subIdFromSocket(w), roomEvent(topic, h.NetBytes.bytesToB64(sealed), now)]) });
  await new Promise((r) => setTimeout(r, 3300));      // past find window AND the reply
  assert.equal(replyDone, true, "precondition: the reply finished after the find window");
  assert.equal(res, null, "the exchange was not expired mid-reply");
  assert.ok(w.sent.some((f) => f.startsWith('["EVENT"')), "the answer reached the wire");
  token.cancelled = true;                              // tick() finishes it within a second
  await p;
});

test("a replayed old offer is ignored; a fresh offer is still answered (created_at floor)", async () => {
  // since is stripped (clock skew). Without a local floor a relay replaying an
  // earlier host session's offer would be answered. hostStartedAt − ~30 s.
  const h = boot();
  let answered = 0;
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({
    code: "ABCDEF", token,
    reply: async () => { answered++; return "ANSWER"; },
  });
  await h.untilSockets(1);
  const w = h.sockets[0];
  w.open();
  await h.tick();
  const req = JSON.parse(w.sent[0]);
  assert.equal(req[2].since, undefined, "since stays stripped");

  const now = Math.floor(Date.now() / 1000);
  const topic = await offerTopic(h);
  const subId = subIdFromSocket(w);
  const staleSealed = await h.NetRendezvous.seal("ABCDEF", "OLD-OFFER", "offer");
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(staleSealed), now - 3600)]) });
  await h.tick();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(answered, 0, "stale offer must not be answered");
  assert.ok(!w.sent.some((f) => f.startsWith('["EVENT"')), "no answer on the wire for stale");

  const freshSealed = await h.NetRendezvous.seal("ABCDEF", "NEW-OFFER", "offer");
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(freshSealed), now)]) });
  await h.tick();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(answered, 1, "fresh offer is answered");
  assert.ok(w.sent.some((f) => f.startsWith('["EVENT"')), "answer published for fresh offer");
  token.cancelled = true;
  await p;
});

// A relay replays an offer the host already used for an earlier guest (inside
// the 300 s created_at slack). The guest answered it, latched, and ignored the
// host's current offer; the host dropped the answer as wrong_offer.
async function guestHears(h, w, text, createdAt, opts = {}) {
  const sealed = await h.NetRendezvous.seal("ABCDEF", text, "offer");
  const topic = opts.topic ?? await offerTopic(h);
  const subId = opts.subId ?? subIdFromSocket(w);
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(sealed), createdAt, opts.kind, opts.tags)]) });
  for (let i = 0; i < 10; i++) await h.tick();
}
for (const reanswer of [true, false]) {
  test(`a guest ${reanswer ? "answers" : "(without reanswer) ignores"} a NEWER offer after answering a replayed one`, async () => {
    const h = boot();
    const replies = [];
    const token = { cancelled: false };
    const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reanswer,
      reply: async (offer) => { replies.push(offer); return "ANSWER-" + offer; } });
    await h.untilSockets(1);
    const w = h.sockets[0];
    w.open();
    const now = Math.floor(Date.now() / 1000);
    await guestHears(h, w, "CONSUMED-OFFER", now - 60);   // replayed: inside the slack
    assert.deepEqual(replies, ["CONSUMED-OFFER"], "the first offer heard is answered at once");
    await guestHears(h, w, "CONSUMED-OFFER", now - 55);   // a re-post of the same offer
    await guestHears(h, w, "OLDER-OFFER", now - 120);     // signed earlier by the host
    assert.equal(replies.length, 1, "neither a re-post nor an older offer is answered again");
    await guestHears(h, w, "CURRENT-OFFER", now);         // the host's live offer
    if (reanswer) {
      assert.deepEqual(replies, ["CONSUMED-OFFER", "CURRENT-OFFER"], "the newer offer is answered");
      const published = w.sent.filter((f) => f.startsWith('["EVENT"')).length;
      assert.ok(published >= 2, "both answers reached the wire");
    } else {
      assert.equal(replies.length, 1, "control: the default exchange still latches");
    }
    token.cancelled = true;
    await p;
  });
}

test("a guest's re-answer that fails keeps the answer already on the wire, and re-answers are bounded", async () => {
  const h = boot();
  const replies = [];
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reanswer: true,
    reply: async (offer) => { replies.push(offer); return offer === "B" ? null : "ANSWER-" + offer; } });
  await h.untilSockets(1);
  const w = h.sockets[0];
  w.open();
  const now = Math.floor(Date.now() / 1000);
  await guestHears(h, w, "A", now - 10);
  await guestHears(h, w, "B", now - 9);        // reply refuses (e.g. already connected)
  let settledEarly = false;
  p.then(() => { settledEarly = true; });
  for (let i = 0; i < 10; i++) await h.tick();
  assert.equal(settledEarly, false, "a failed re-answer does not fail the exchange");
  for (let k = 0; k < 6; k++) await guestHears(h, w, "C" + k, now - 8 + k);
  assert.equal(replies.length, 1 + h.NetNostr.REANSWER_MAX, "at most REANSWER_MAX further offers are answered");
  token.cancelled = true;
  await p;
});

// A relay refusing our event for its timestamp means this device's clock is
// off; the advice blamed the room code ("Every room relay is refusing this code").
test("a relay refusing our event as too old says the clock is off, not the code", async () => {
  const h = boot();
  const advised = [];
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {},
    onFail: (r) => advised.push(r) });
  await h.untilSockets(2);
  const [a] = h.sockets;
  a.open();
  for (let i = 0; i < 300 && !a.sent.some((f) => f.startsWith('["EVENT"')); i++) await h.tick();
  const ev = JSON.parse(a.sent.find((f) => f.startsWith('["EVENT"')))[1];
  a.onmessage({ data: JSON.stringify(["OK", ev.id, false, "invalid: created_at too early"]) });
  assert.equal(advised.length, 1, "advised once");
  assert.equal(advised[0].error, "clock_skew");
  assert.equal(advised[0].advisory, true);
  assert.match(advised[0].message, /clock/i);
  assert.doesNotMatch(advised[0].message, /this code/i);
  a.onmessage({ data: JSON.stringify(["OK", ev.id, false, "blocked: pubkey not admitted"]) });
  assert.equal(advised.length, 1, "no second, contradicting advisory");
  assert.ok(h.NetNostr.CLOCK_REFUSAL.test("invalid: event creation date is too far off from the current time"));
  assert.ok(!h.NetNostr.CLOCK_REFUSAL.test("blocked: pubkey not in our web of trust"));
  room.stop();
});

test("#16069: a refusal whose reason is not text never throws and still counts", async () => {
  const h = boot({ relays: ["wss://a.test"] });
  const advised = [];
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {},
    onFail: (r) => advised.push(r) });
  await h.untilSockets(1);
  const [a] = h.sockets;
  a.open();
  const published = () => a.sent.find((f) => f.startsWith('["EVENT"'));
  for (let i = 0; i < 300 && !published(); i++) await h.tick();
  try {
    const id = JSON.parse(published())[1].id;
    // String() of this object throws: neither member is callable.
    assert.doesNotThrow(() => a.onmessage({ data: JSON.stringify(["OK", id, false, { toString: 1, valueOf: 1 }]) }));
    assert.equal(advised.length, 1, "the only relay refused, so the host is told");
  } finally { room.stop(); }
});

// #11168: `rejectedBy` only grew, so a refuser that then closed still counted
// against the smaller live set and one more refusal raised "every relay".
test("a rejecting relay that closes no longer counts toward the all-rejected advice", async () => {
  const h = boot({ relays: ["wss://a.test", "wss://b.test", "wss://c.test"] });
  const advised = [];
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {},
    onFail: (r) => advised.push(r) });
  await h.untilSockets(3);
  const [a, b, c] = h.sockets;
  a.open(); b.open(); c.open();
  const published = (w) => w.sent.find((f) => f.startsWith('["EVENT"'));
  for (let i = 0; i < 300 && !(published(a) && published(b)); i++) await h.tick();
  const refuse = (w) => w.onmessage({ data: JSON.stringify(["OK", JSON.parse(published(w))[1].id, false, "blocked: not admitted"]) });
  try {
    refuse(a);
    a.drop();                                 // the refuser goes away: b and c are live
    refuse(b);                                // one of two live relays refuses
    assert.equal(advised.length, 0, "a closed refuser does not make one refusal read as all");
    refuse(c);
    assert.equal(advised.length, 1, "control: every live relay refusing still advises");
  } finally { room.stop(); }
});

test("the ICE-restart listener holds one socket set for a race, not a re-dial every JOIN window (perf hunt 6)", async (t) => {
  // Scaled clock, 1/120: JOIN 12 s -> 100 ms, LISTEN 300 s -> 2.5 s, so one
  // real second is a fake 120 s of healthy racing. The loop is transport.js
  // answerRestart: a quiet relay ("expired") is worth another listen.
  const SCALE = 120, joinMs = 12000 / SCALE, listenMs = 300000 / SCALE, fake120s = 120000 / SCALE;
  const race = async (listen) => {
    const h = boot({ joinMs, listenMs });
    assert.equal(h.NetNostr.LISTEN_TIMEOUT_MS, listenMs, "the patch took");
    const token = { cancelled: false }, t0 = Date.now();
    setTimeout(() => { token.cancelled = true; }, fake120s);
    let r = null;
    do r = await h.NetNostr.directExchange({ code: "R3STRT", token, listen, reply: async () => null });
    while (r && r.error === "expired" && !token.cancelled);
    assert.ok(Date.now() - t0 >= fake120s, "the listener ran the whole window");
    return h.sockets.length;
  };
  const relays = 2;   // the stub's apex26.nostrRelays
  const before = await race(false), after = await race(true);
  t.diagnostic(`sockets per fake 120 s with ${relays} relays: ${before} (JOIN window) -> ${after} (listen window)`);
  assert.equal(after, relays, "one WebSocket (one TLS handshake) per relay for the whole fake 120 s");
  assert.ok(before >= 2 * relays, `control: the JOIN-window listener re-dialled (${before} sockets)`);
});

// #6836 (#6632 S2): created_at must be a sane number, not just "not stale".
for (const [label, mk] of [
  ["far-future created_at", (now) => now + 3600],
  ["missing created_at", () => undefined],
  ["non-numeric created_at", () => "9999999999"],
]) {
  test(`an offer with ${label} is dropped undecrypted; the socket stays open`, async () => {
    const h = boot();
    let answered = 0;
    const token = { cancelled: false };
    const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reply: async () => { answered++; return "ANSWER"; } });
    await h.untilSockets(1);
    const w = h.sockets[0];
    w.open();
    await h.tick();
    const now = Math.floor(Date.now() / 1000);
    const topic = await offerTopic(h);
    const subId = subIdFromSocket(w);
    const sealed = await h.NetRendezvous.seal("ABCDEF", "BAD-CLOCK-OFFER", "offer");
    w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(sealed), mk(now))]) });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(answered, 0, label + " must not be answered");
    assert.notEqual(w.readyState, 3, "dropped, not poisoned");
    const ok = await h.NetRendezvous.seal("ABCDEF", "GOOD-OFFER", "offer");
    w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(ok), now)]) });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(answered, 1, "a normal offer is still answered");
    token.cancelled = true;
    await p;
  });
}

test("#11016: kind-1 and wrong-topic events schedule no decrypts; a matching event still joins", async () => {
  const h = boot();
  let answered = 0;
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reply: async () => { answered++; return "ANSWER"; } });
  await h.untilSockets(1);
  const w = h.sockets[0];
  w.open();
  await h.tick();
  const topic = await offerTopic(h);
  const subId = subIdFromSocket(w);
  const now = Math.floor(Date.now() / 1000);
  const noise = h.NetBytes.bytesToB64(new Uint8Array(96).fill(7));
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, noise, now, 1)]) });
  const wrongTopic = await h.NetRendezvous.topic("ZZZZZZ", "offer");
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(wrongTopic, noise, now)]) });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(answered, 0, "foreign events must not reach decrypt");
  const sealed = await h.NetRendezvous.seal("ABCDEF", "GOOD-OFFER", "offer");
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(sealed), now)]) });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(answered, 1, "a matching ephemeral event still joins");
  token.cancelled = true;
  await p;
});

// #6836 (#6632 S3): a junk flood from one relay must not starve another relay's offer.
test("a flood of junk events from one relay neither starves another relay's offer nor stays connected", async () => {
  const h = boot();
  let answered = 0;
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reply: async () => { answered++; return "ANSWER"; } });
  await h.untilSockets(2);
  const [a, b] = h.sockets;
  a.open(); b.open();
  await h.tick();
  const now = Math.floor(Date.now() / 1000);
  const topic = await offerTopic(h);
  const subA = subIdFromSocket(a);
  const subB = subIdFromSocket(b);
  const junk = (i) => h.NetBytes.bytesToB64(new Uint8Array(64).map((_, j) => (i * 7 + j * 13) & 255));
  for (let i = 0; i < 300; i++) {
    a.onmessage({ data: JSON.stringify(["EVENT", subA, roomEvent(topic, junk(i), now)]) });
  }
  const sealed = await h.NetRendezvous.seal("ABCDEF", "REAL-OFFER", "offer");
  b.onmessage({ data: JSON.stringify(["EVENT", subB, roomEvent(topic, h.NetBytes.bytesToB64(sealed), now)]) });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(answered, 1, "the real offer on the quiet relay was answered");
  assert.equal(a.readyState, 3, "the flooding relay was closed");
  token.cancelled = true;
  await p;
});

test("a burst of 39 valid events from one relay keeps it connected and the offer is answered", async () => {
  const h = boot();
  let answered = 0;
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reply: async () => { answered++; return "ANSWER"; } });
  await h.untilSockets(1);
  const w = h.sockets[0];
  w.open();
  await h.tick();
  const now = Math.floor(Date.now() / 1000);
  const topic = await offerTopic(h);
  const subId = subIdFromSocket(w);
  for (let i = 0; i < 39; i++) {
    const c = h.NetBytes.bytesToB64(new Uint8Array(64).map((_, j) => (i * 5 + j * 11) & 255));
    w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, c, now)]) });
  }
  await new Promise((r) => setTimeout(r, 150));
  const sealed = await h.NetRendezvous.seal("ABCDEF", "REAL-OFFER", "offer");
  w.onmessage({ data: JSON.stringify(["EVENT", subId, roomEvent(topic, h.NetBytes.bytesToB64(sealed), now)]) });
  await new Promise((r) => setTimeout(r, 150));
  assert.notEqual(w.readyState, 3, "under budget: not closed");
  assert.equal(answered, 1);
  token.cancelled = true;
  await p;
});

test("#11010 G339: stale created_at frames count toward the per-source flood budget", () => {
  const { NetNostr } = boot();
  const min = Math.floor(Date.now() / 1000);
  const inbox = NetNostr.createBoundedInbox(() => {}, min);
  const A = {};
  const stale = min - 99_999;
  let ok = 0;
  for (let i = 0; i < 45; i++) {
    if (inbox.accept("stale-" + i, stale, A) !== false) ok++;
  }
  assert.equal(ok, 40, "only SOURCE_BUDGET stale drops are accepted before the socket is poisoned");
});

test("#7711 row 3: dropping a relay with decrypts in flight never drives the active count below zero", async () => {
  const { NetNostr } = boot();
  const pending = [];
  const inbox = NetNostr.createBoundedInbox((content) => new Promise((r) => pending.push(r)), null);
  const now = Math.floor(Date.now() / 1000);
  const A = {};
  assert.equal(inbox.accept("m1", now, A), true);
  assert.equal(inbox.accept("m2", now, A), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 2, "precondition: both decrypts are in flight");
  assert.equal(inbox.stats().active, 2);
  inbox.dropSource(A);
  for (const r of pending) r();
  await new Promise((r) => setImmediate(r));
  assert.equal(inbox.stats().active, 0, "one decrement per decrypt");
  const B = {};
  let accepted = 0;
  for (let i = 0; i < NetNostr.MAX_HEARD_ACTIVE + 2; i++) {
    if (inbox.accept("x" + i, now, i < 2 ? B : {}) === true) accepted++;
  }
  assert.ok(accepted <= NetNostr.MAX_HEARD_ACTIVE, "the decrypt cap still holds, accepted " + accepted);
});

test("#7711 row 3: a relay re-added under the same key keeps an exact count while its old decrypts finish", async () => {
  const { NetNostr } = boot();
  const pending = [];
  const inbox = NetNostr.createBoundedInbox(() => new Promise((r) => pending.push(r)), null);
  const now = Math.floor(Date.now() / 1000);
  const A = {};
  inbox.accept("o1", now, A); inbox.accept("o2", now, A);
  await new Promise((r) => setImmediate(r));
  inbox.dropSource(A);
  assert.equal(inbox.stats().active, 0, "the dropped relay's slots come back at once");
  inbox.accept("n1", now, A);                     // the same socket key, a fresh budget
  await new Promise((r) => setImmediate(r));
  assert.equal(inbox.stats().active, 1);
  pending[0](); pending[1]();                     // the OLD decrypts finish
  await new Promise((r) => setImmediate(r));
  assert.equal(inbox.stats().active, 1, "old completions do not count down the new entry");
  pending[2]();
  await new Promise((r) => setImmediate(r));
  assert.equal(inbox.stats().active, 0);
});

test("#7928: sockets still connecting at the relay check do not fail the room; all closed does; the cap does", async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // (a) every socket still readyState 0 at the check: pending, not dead.
  let h = boot({ checkMs: 150, noRelayMs: 600 });
  let failed = [];
  let p = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {}, onFail: (r) => failed.push(r) });
  p.then((x) => { if (x && x.ok === false) failed.push(x); });
  await h.untilSockets(2);
  await wait(250);
  assert.equal(h.sockets.every((s) => s.readyState === 0), true, "precondition: still connecting");
  assert.equal(failed.length, 0, "no no_relay while a socket is connecting");
  h.sockets[0].open();   // the slow handshake finishes: the room stays up
  await wait(500);
  assert.equal(failed.length, 0, "an open relay keeps the room");
  (await p).stop();
  // (b) every socket closed at the check: fail now, not at the cap.
  h = boot({ checkMs: 150, noRelayMs: 5000 });
  const r = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER" });
  await h.untilSockets(2);
  h.sockets.slice().forEach((s) => s.drop());
  const res = await Promise.race([r, wait(1000).then(() => "late")]);
  assert.ok(res && res.ok === false && res.error === "no_relay", "all closed -> no_relay at the check");
  // (c) connecting forever: no_relay at the cap.
  h = boot({ checkMs: 100, noRelayMs: 400 });
  const t0 = Date.now();
  const r2 = h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER" });
  const res2 = await Promise.race([r2, wait(2000).then(() => "late")]);
  assert.ok(res2 && res2.error === "no_relay", "the cap ends a socket that never connects");
  assert.ok(Date.now() - t0 >= 350, "not before the cap");
});

test("#10164 m1: a relay that reopens after the guest's answer reposts still receives the answer", async () => {
  const h = boot();
  const token = { cancelled: false };
  const p = h.NetNostr.directExchange({ code: "ABCDEF", token, reply: async () => "ANSWER" });
  await h.untilSockets(2);
  const [a, b] = h.sockets;
  a.open(); b.open();
  await h.tick();
  b.drop();                                            // relay b goes away before the offer
  const sealed = await h.NetRendezvous.seal("ABCDEF", "OFFER", "offer");
  const topic = await offerTopic(h);
  a.onmessage({ data: JSON.stringify(["EVENT", subIdFromSocket(a), roomEvent(topic, h.NetBytes.bytesToB64(sealed), Math.floor(Date.now() / 1000))]) });
  await new Promise((r) => setTimeout(r, 4300));       // the answer and its 3 reposts (1.2 s apart) are done
  const back = h.sockets.filter((s) => s.url === "wss://b.test" && s !== b);
  assert.equal(back.length, 1, "precondition: relay b was redialled on the backoff");
  back[0].open();                                      // b comes back only now
  for (let i = 0; i < 10; i++) await h.tick();
  const events = back[0].sent.map((f) => JSON.parse(f)).filter((m) => m[0] === "EVENT");
  assert.equal(events.length, 1, "the reopened relay is sent the answer on open");
  const text = await h.NetRendezvous.open("ABCDEF", h.NetBytes.b64ToBytes(events[0][1].content), "answer");
  assert.equal(text, "ANSWER");
  token.cancelled = true;
  await p;
});

test("#10164 m2: a relay we closed for a bad frame is not redialled; a dropped one still is", async () => {
  const h = boot();
  const room = await h.NetNostr.directExchange({ code: "ABCDEF", send: "OFFER", onJoiner: () => {} });
  await h.untilSockets(2);
  const [a, b] = h.sockets;
  a.open(); b.open();
  await h.tick();
  a.onmessage({ data: "x".repeat(h.NetNostr.MAX_FRAME_CHARS + 1) });   // readRelayFrame says close
  assert.equal(a.readyState, 3, "the poisoning relay was closed");
  b.drop();                                            // an ordinary drop, for contrast
  h.fire("visibilitychange");                          // a foreground return redials missing relays
  await new Promise((r) => setTimeout(r, 1100));       // and past the first backoff step
  const count = (url) => h.sockets.filter((s) => s.url === url).length;
  assert.equal(count("wss://a.test"), 1, "the closed-by-frame relay is never redialled");
  assert.ok(count("wss://b.test") >= 2, "a relay the network dropped is still redialled");
  room.stop();
});
