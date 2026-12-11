import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { absSrc } from "../helpers/abs-src.mjs";

import worker, { Room } from "../../worker/rendezvous.js";

function roomHarness() {
  const records = new Map();
  const calls = { get: 0, put: 0, alarm: 0 };
  const state = {
    storage: {
      async get(key) { calls.get++; return records.get(key); },
      async put(key, value) { calls.put++; records.set(key, value); },
      async setAlarm(at) { calls.alarm++; calls.alarmAt = at; },
      async delete(key) { records.delete(key); },
      async deleteAlarm() { calls.alarmAt = null; },
      async deleteAll() { calls.deleteAll = (calls.deleteAll || 0) + 1; records.clear(); },
      // SQLite transactions use storage itself; the legacy txn object has no alarm methods.
      async transaction(fn) { return fn({}); },
    },
    async blockConcurrencyWhile(fn) { return fn(); },
  };
  return { room: new Room(state), records, calls };
}

const sealed = (label) => "v2." + Buffer.concat([Buffer.alloc(44), Buffer.from(label)]).toString("base64url");

const route = "https://relay.test/v3/r/" + "a".repeat(64) + "/offer";
const url = route + "?slot=offer";

test("Worker stores a valid bounded payload", async () => {
  const h = roomHarness();
  const response = await h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: sealed("c2VhbGVkLW9mZmVy") }),
  }));

  assert.equal(response.status, 200);
  assert.equal(h.calls.put, 1);
  assert.equal(h.records.get("offer").payload, sealed("c2VhbGVkLW9mZmVy"));
  assert.equal(h.records.get("offer").owner, null, "an owner capability is optional");
});

test("Worker stores only the v2 sealed envelope — plaintext and v1 are refused", async () => {
  // 2026-09-10: the room-code payload is AES-GCM under a per-envelope salt with
  // the slot as AAD (js/net/rendezvous.js). Anything else is free storage on a
  // Durable Object, so it is a 400, never a put.
  const h = roomHarness();
  for (const payload of ["APEX1.s.OFFER", "v1.legacy-ciphertext", "v2.", ""]) {
    const response = await h.room.fetch(new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload }),
    }));
    assert.equal(response.status, 400, JSON.stringify(payload) + " must be refused");
  }
  assert.equal(h.calls.put, 0);
});

test("Worker uses the owner capability instead of randomized ciphertext equality", async () => {
  const h = roomHarness();
  const owner = "owner_capability_123456";
  const post = (payload, cap = owner) => h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload, owner: cap }),
  }));

  assert.equal((await post(sealed("first-ciphertext"))).status, 200);
  assert.equal((await post(sealed("second-ciphertext"))).status, 200,
    "same owner may retry with a fresh salt + IV");
  assert.equal((await post(sealed("attacker"), "different_owner_12345")).status, 409);
  assert.equal(h.records.get("offer").payload, sealed("second-ciphertext"));
});

test("Worker rejects an oversized Content-Length before reading the stream", async () => {
  const h = roomHarness();
  let pulls = 0;
  const body = new ReadableStream({
    pull(controller) { pulls++; controller.enqueue(new TextEncoder().encode("{")); },
  });
  const response = await h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": "100000" },
    body,
    duplex: "half",
  }));

  assert.equal(response.status, 413);
  // Node's Request constructor pre-pulls one chunk while wrapping a stream. The
  // Worker itself must not ask for another; reading the body would hang here
  // because this source deliberately never closes.
  assert.ok(pulls <= 1, "declared oversize bodies should not be consumed by the Worker");
  assert.equal(h.calls.put, 0);
});

test("Worker byte-caps a streamed body without Content-Length before JSON parsing", async () => {
  const h = roomHarness();
  const invalidOversizeJson = "{" + "x".repeat(20000);
  const response = await h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: invalidOversizeJson,
  }));

  assert.equal(response.status, 413, "size wins over the malformed-JSON error");
  assert.equal(h.calls.put, 0);
});

test("Worker rejects irrelevant JSON padding around a short valid payload", async () => {
  const h = roomHarness();
  const response = await h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: "ok", junk: "x".repeat(20000) }),
  }));

  assert.equal(response.status, 413);
  assert.equal(h.calls.get, 0, "oversized requests must not touch Durable Object storage");
  assert.equal(h.calls.put, 0);
});

test("Worker applies the payload limit in bytes, not UTF-16 characters", async () => {
  const h = roomHarness();
  // 6,200 two-byte UTF-8 characters: under 12,288 JS characters, over 12,288
  // bytes, while the complete JSON body still fits inside the envelope cap.
  const response = await h.room.fetch(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: "v2." + "é".repeat(6200) }),
  }));

  assert.equal(response.status, 413);
  assert.equal(h.calls.put, 0);
});

test("Worker rejects non-client room-code lengths before allocating a Durable Object", async () => {
  let ids = 0;
  const env = { ROOM: { idFromName() { ids++; }, get() { throw new Error("unreachable"); } } };
  const response = await worker.fetch(new Request("https://relay.test/v3/r/abcd/offer"), env);
  assert.equal(response.status, 404);
  assert.equal(ids, 0);
});

test("Worker rate-limits room creation before allocating more Durable Objects", async () => {
  let ids = 0;
  const stub = { fetch: async () => new Response('{"ok":true}', { status: 200 }) };
  const env = { ROOM: { idFromName(code) { ids++; return code; }, get() { return stub; } } };
  const headers = {
    "content-type": "application/json",
    "cf-connecting-ip": "203.0.113.77",
  };
  let last;
  for (let i = 0; i < 21; i++) {
    const code = i.toString(16).padStart(64, "0");
    last = await worker.fetch(new Request(`https://relay.test/v3/r/${code}/offer`, {
      method: "POST", headers, body: JSON.stringify({ payload: "x" }),
    }), env);
  }
  assert.equal(last.status, 429);
  assert.equal(last.headers.get("retry-after"), "60");
  assert.equal(ids, 20, "limited requests must not resolve or create a Durable Object");
});

test("Worker rate-limits junk and legacy paths before they burn request quota", async () => {
  let ids = 0;
  const env = { ROOM: { idFromName() { ids++; }, get() { throw new Error("unreachable"); } } };
  const headers = { "cf-connecting-ip": "198.51.100.42" };
  let last;
  for (let i = 0; i < 181; i++) {
    last = await worker.fetch(new Request(`https://relay.test/v3/r/not-a-room/${i}`, {
      method: "GET", headers,
    }), env);
  }
  assert.equal(last.status, 429, "junk paths share the read budget");
  assert.equal(last.headers.get("retry-after"), "60");
  assert.equal(ids, 0, "junk paths must never name a Durable Object");

  const legacyHeaders = { "cf-connecting-ip": "198.51.100.43" };
  let legacy;
  for (let i = 0; i < 21; i++) {
    legacy = await worker.fetch(new Request(`https://relay.test/r/LEGACY${i}/offer`, {
      method: "POST",
      headers: { ...legacyHeaders, "content-type": "application/json" },
      body: JSON.stringify({ payload: sealed("legacy") }),
    }), env);
  }
  assert.equal(legacy.status, 429, "legacy /r/ writes share the write budget");
  assert.equal(ids, 0);
});

test("Worker rate-bucket storage is hard-capped under fresh address churn", async () => {
  const stub = { fetch: async () => new Response('{"ok":true}', { status: 200 }) };
  const env = { ROOM: { idFromName(code) { return code; }, get() { return stub; } } };
  const target = "2001:db8:rate::1";
  const post = (ip) => worker.fetch(new Request(route, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ payload: "x" }),
  }), env);

  for (let i = 0; i < 20; i++) assert.equal((await post(target)).status, 200);
  assert.equal((await post(target)).status, 429, "the target bucket starts exhausted");

  // More than the configured 4,096 fresh buckets must evict the oldest one;
  // the old implementation retained every fresh entry and this remained 429.
  for (let i = 0; i < 4110; i++) {
    const ip = `2001:db8:churn::${i.toString(16)}`;
    const res = await worker.fetch(new Request(route, {
      method: "GET", headers: { "cf-connecting-ip": ip },
    }), env);
    assert.equal(res.status, 200);
  }
  assert.equal((await post(target)).status, 200,
    "the least-recently-used bucket must have been evicted to enforce the cap");
});


test("Worker refuses legacy secret-bearing routes and advertises the private protocol", async () => {
  const names = [];
  const h = roomHarness();
  const env = { ROOM: { idFromName(name) { names.push(name); return name; }, get() { return h.room; } } };
  const legacy = await worker.fetch(new Request("https://relay.test/r/ABC234/offer"), env);
  assert.equal(legacy.status, 426);
  assert.equal(names.length, 0, "legacy requests never name a Durable Object");
  const created = await worker.fetch(new Request(route, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: sealed("ciphertext"), owner: "owner_capability_123456" }),
  }), env);
  assert.equal(created.status, 200);
  assert.equal(names[0], "v3:" + "a".repeat(64));
  assert.equal(created.headers.get("x-apex-rendezvous"), "3");
  assert.match(created.headers.get("access-control-expose-headers"), /x-apex-rendezvous/);
  const read = await worker.fetch(new Request(route), env);
  assert.equal((await read.json()).payload, sealed("ciphertext"));
  const missing = await worker.fetch(new Request(route.replace("/offer", "/answer")), env);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("x-apex-rendezvous"), "3", "new empty room differs from an old Worker");
});


test("Worker keeps the earliest slot expiry and preserves a later live answer", async () => {
  const h = roomHarness();
  const realNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  try {
    const post = (slot) => h.room.fetch(new Request(route + "?slot=" + slot, {
      method: "POST", body: JSON.stringify({ payload: "v2." + "A".repeat(60) }),
    }));
    assert.equal((await post("offer")).status, 200);
    const firstExpiry = h.records.get("offer").expires;
    now += 119000;
    assert.equal((await post("answer")).status, 200);
    assert.equal(h.calls.alarmAt, firstExpiry, "later writes must not postpone old data cleanup");
    now = firstExpiry;
    assert.equal((await h.room.fetch(new Request(url))).status, 404, "expiry is inclusive");
    await h.room.alarm();
    assert.equal(h.records.has("offer"), false);
    assert.equal(h.records.has("answer"), true);
    assert.equal(h.calls.alarmAt, h.records.get("answer").expires);
    assert.equal(h.calls.deleteAll || 0, 0, "a room with a live slot keeps its storage");
    now = h.calls.alarmAt;
    await h.room.alarm();
    assert.equal(h.records.size, 0);
    assert.equal(h.calls.deleteAll, 1, "an emptied room drops its whole SQLite database");
    assert.equal(h.calls.alarmAt, null, "and its alarm (deleteAll keeps alarms before compat 2026-02-24)");
  } finally { Date.now = realNow; }
});

test("Room alarm skips deleteAll when a write lands between emptying and deletion", async () => {
  const h = roomHarness();
  const live = { payload: "v2." + "A".repeat(60), owner: null, expires: Date.now() + 120000 };
  // The transaction empties the room; a POST then lands before the delete step runs.
  h.room.state.blockConcurrencyWhile = async (fn) => { h.records.set("offer", live); return fn(); };
  await h.room.alarm();
  assert.equal(h.calls.deleteAll || 0, 0);
  assert.equal(h.records.get("offer"), live, "the racing write survives");
});

test("Worker rejects malformed v2 encoding and undersized crypto envelopes", async () => {
  const h = roomHarness();
  for (const payload of ["v2.plaintext!", "v2." + "A".repeat(20), "v2." + "A".repeat(61)]) {
    const res = await h.room.fetch(new Request(url, { method: "POST", body: JSON.stringify({ payload }) }));
    assert.equal(res.status, 400, payload);
  }
  assert.equal(h.calls.put, 0);
});


test("Worker accepts actual client envelopes including the minimum empty plaintext", async () => {
  const ctx = vm.createContext({ TextEncoder, TextDecoder, crypto: webcrypto, atob, btoa, Uint8Array });
  vm.runInContext(readFileSync(new URL("../../js/net/bytes.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/net/bytes.js") });
  const client = vm.runInContext(readFileSync(new URL("../../js/net/rendezvous.js", import.meta.url), "utf8") + ";NetRendezvous", ctx, { filename: absSrc("js/net/rendezvous.js") });
  for (const plaintext of ["", "APEX1.s.OFFER", "🏁 SDP fixture"]) {
    const payload = await client.sealPrivate("a".repeat(32), "offer", plaintext);
    const h = roomHarness();
    const res = await h.room.fetch(new Request(url, { method: "POST", body: JSON.stringify({ payload }) }));
    assert.equal(res.status, 200, "valid client payload must retain compatibility");
    assert.equal(h.records.get("offer").payload, payload);
  }
});

test("Worker answers OPTIONS and non-GET/POST before naming a Durable Object", async () => {
  let ids = 0;
  const env = { ROOM: { idFromName() { ids++; }, get() { throw new Error("unreachable"); } } };
  const opt = await worker.fetch(new Request(route, { method: "OPTIONS" }), env);
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get("access-control-allow-origin"), null, "never a wildcard");
  assert.equal(ids, 0);
  for (const method of ["PUT", "DELETE", "HEAD", "PATCH"]) {
    const res = await worker.fetch(new Request(route, { method }), env);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("allow"), "GET, POST, OPTIONS");
    assert.equal(ids, 0, method + " must not name a Durable Object");
  }
});

test("Room refuses an unknown slot without touching storage", async () => {
  const h = roomHarness();
  const res = await h.room.fetch(new Request("https://relay.test/?slot=nope"));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "bad_slot");
  assert.equal(h.calls.get, 0);
  assert.equal(h.calls.put, 0);
});

test("Worker rejects malformed owner capabilities and marks responses no-store", async () => {
  const h = roomHarness();
  for (const owner of ["short", "has spaces!!", "x".repeat(200), 12, true, {}]) {
    const res = await h.room.fetch(new Request(url, {
      method: "POST",
      body: JSON.stringify({ payload: sealed("owner-check"), owner }),
    }));
    assert.equal(res.status, 400, JSON.stringify(owner));
    assert.equal((await res.json()).error, "bad_owner");
  }
  assert.equal(h.calls.put, 0);

  const ok = await h.room.fetch(new Request(url, {
    method: "POST",
    body: JSON.stringify({ payload: sealed("owner-ok"), owner: "owner_capability_123456" }),
  }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const read = await h.room.fetch(new Request(url));
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("cache-control"), "no-store");
});

// --- #10821 PR-04-1: Origin allowlist and JSON-only writes ------------------

const originEnv = (extra) => {
  const h = roomHarness();
  const seen = { ids: 0 };
  return { h, seen, env: { ...(extra || {}), ROOM: { idFromName(n) { seen.ids++; return n; }, get() { return h.room; } } } };
};
let originIp = 0;
const fromOrigin = (origin, init = {}) => new Request(route, {
  ...init,
  headers: { "cf-connecting-ip": "192.0.2." + (++originIp % 250), ...(origin ? { origin } : {}), ...(init.headers || {}) },
});

// G225 (#10994): the 405 carries the origin header like every other answer, so
// a browser sees the 405 itself, not a CORS failure.
test("Worker 405 echoes an allowed origin", async () => {
  const { env } = originEnv();
  for (const method of ["PUT", "DELETE", "PATCH"]) {
    const res = await worker.fetch(fromOrigin("https://brycejmurrin.github.io", { method }), env);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://brycejmurrin.github.io", method);
    assert.equal(res.headers.get("vary"), "Origin");
  }
});

test("PR-04-1: the game's own origins are echoed, never a wildcard", async () => {
  const { env } = originEnv();
  for (const origin of ["https://brycejmurrin.github.io", "app://apex", "https://localhost",
    "capacitor://localhost", "http://127.0.0.1:3456", "http://localhost:8080", "http://[::1]:3456"]) {
    const pre = await worker.fetch(fromOrigin(origin, { method: "OPTIONS" }), env);
    assert.equal(pre.status, 204, origin);
    assert.equal(pre.headers.get("access-control-allow-origin"), origin, origin);
    assert.equal(pre.headers.get("vary"), "Origin");
    const read = await worker.fetch(fromOrigin(origin), env);
    assert.equal(read.status, 404, origin + " reaches the room");
    assert.equal(read.headers.get("access-control-allow-origin"), origin);
    assert.equal(read.headers.get("x-apex-rendezvous"), "3");
  }
});

test("PR-04-1: a foreign or opaque Origin is refused before a Durable Object is named", async () => {
  const { env, seen } = originEnv();
  for (const origin of ["https://evil.example", "null", "https://brycejmurrin.github.io.evil.example",
    "http://localhost.evil.example", "https://brycejmurrin.github.io:8443", "http://192.168.1.5:3456"]) {
    for (const method of ["OPTIONS", "GET", "POST"]) {
      const res = await worker.fetch(fromOrigin(origin, {
        method, ...(method === "POST" ? { headers: { "content-type": "application/json" },
          body: JSON.stringify({ payload: sealed("x") }) } : {}),
      }), env);
      assert.equal(res.status, 403, origin + " " + method);
      assert.equal(res.headers.get("access-control-allow-origin"), null, origin + " " + method);
    }
  }
  assert.equal(seen.ids, 0);
});

test("PR-04-1: an operator's ALLOWED_ORIGINS extends the list", async () => {
  const { env } = originEnv({ ALLOWED_ORIGINS: " https://fork.example , https://other.example" });
  const ok = await worker.fetch(fromOrigin("https://fork.example", { method: "OPTIONS" }), env);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://fork.example");
  const no = await worker.fetch(fromOrigin("https://evil.example", { method: "OPTIONS" }), env);
  assert.equal(no.status, 403);
});

test("PR-04-1: a POST without the JSON media type is 415 before a Durable Object is named", async () => {
  const { env, seen } = originEnv();
  const body = JSON.stringify({ payload: sealed("ctype"), owner: "owner_capability_123456" });
  for (const type of [null, "text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=x", "application/jsonx"]) {
    const res = await worker.fetch(fromOrigin("https://brycejmurrin.github.io", {
      method: "POST", headers: type ? { "content-type": type } : {}, body: type ? body : undefined,
    }), env);
    // A string body without an explicit type gets text/plain from fetch itself.
    assert.equal(res.status, 415, String(type));
    assert.equal(res.headers.get("access-control-allow-origin"), "https://brycejmurrin.github.io");
  }
  assert.equal(seen.ids, 0);
  const ok = await worker.fetch(fromOrigin("https://brycejmurrin.github.io", {
    method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body,
  }), env);
  assert.equal(ok.status, 200);
});

// --- #10821 PR-04-2: the answer slot belongs to a live offer ----------------

const answerUrl = route.replace("/offer", "/answer") + "?slot=answer";
const postSlot = (h, u, payload, owner) => h.room.fetch(new Request(u, {
  method: "POST", body: JSON.stringify({ payload, ...(owner ? { owner } : {}) }),
}));

test("PR-04-2: an answer with no offer is refused and stores nothing", async () => {
  const h = roomHarness();
  const res = await postSlot(h, answerUrl, sealed("stray-answer"));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "no_offer");
  assert.equal(h.calls.put, 0);
  assert.equal(h.records.has("answer"), false);
});

test("PR-04-2: an answer to an expired offer is refused", async () => {
  const h = roomHarness();
  const realNow = Date.now;
  let now = 5000000;
  Date.now = () => now;
  try {
    assert.equal((await postSlot(h, url, sealed("offer"), "owner_capability_123456")).status, 200);
    now = h.records.get("offer").expires;
    const res = await postSlot(h, answerUrl, sealed("late-answer"));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, "no_offer");
    assert.equal(h.records.has("answer"), false);
  } finally { Date.now = realNow; }
});

test("PR-04-2: the first answer to a live offer stands; a second cannot overwrite it", async () => {
  const h = roomHarness();
  assert.equal((await postSlot(h, url, sealed("offer"), "owner_capability_123456")).status, 200);
  assert.equal((await postSlot(h, answerUrl, sealed("guest-answer"))).status, 200);
  for (const owner of [null, "owner_capability_123456", "attacker_capability_99"]) {
    const res = await postSlot(h, answerUrl, sealed("attacker-answer"), owner);
    assert.equal(res.status, 409, "owner " + owner);
    assert.equal((await res.json()).error, "taken");
  }
  assert.equal(h.records.get("answer").payload, sealed("guest-answer"));
  const read = await h.room.fetch(new Request(answerUrl));
  assert.equal((await read.json()).payload, sealed("guest-answer"));
});

test("PR-04-2: an expired answer may be replaced while its offer is still live", async () => {
  const h = roomHarness();
  const realNow = Date.now;
  let now = 7000000;
  Date.now = () => now;
  try {
    assert.equal((await postSlot(h, url, sealed("offer"), "owner_capability_123456")).status, 200);
    now += 1000;
    assert.equal((await postSlot(h, answerUrl, sealed("first-answer"))).status, 200);
    // Re-host keeps the offer alive (same owner) past the first answer's TTL.
    now = h.records.get("answer").expires - 500;
    assert.equal((await postSlot(h, url, sealed("offer-2"), "owner_capability_123456")).status, 200);
    now = h.records.get("answer").expires;
    assert.equal((await postSlot(h, answerUrl, sealed("second-answer"))).status, 200);
    assert.equal(h.records.get("answer").payload, sealed("second-answer"));
  } finally { Date.now = realNow; }
});
