/*
 * The rendezvous relay — a Cloudflare Worker + one Durable Object per opaque room id.
 *
 * This is the ONLY server anywhere in Apex 26, it is optional, and its entire
 * job is to hold two short strings for a couple of minutes so two browsers can
 * find each other. Once WebRTC connects, every byte of gameplay goes directly
 * between the players and this never sees another packet.
 *
 * WHY A DURABLE OBJECT rather than a KV store or a plain Worker: "exactly two
 * people meet using one token" needs ONE canonical place. A Durable Object is
 * one instance per id by construction, so there is no window where the host
 * writes to one region and the guest reads from another and finds nothing.
 * Regional edge runtimes need a cross-region broadcast to paper over exactly
 * that; this does not.
 *
 * WHAT IT DELIBERATELY DOES NOT DO:
 *   - No accounts, usernames, or directory. A code is disposable; there is
 *     nothing to claim, squat, impersonate or recover.
 *   - No logging of payloads or addresses. The payload is an already-compressed
 *     SDP the two peers exchange anyway, and it is dropped on expiry.
 *   - No serving beyond the per-slot TTL. An expiry alarm cleans up stored slots.
 *
 * DEPLOY:
 *   cd worker && npx wrangler deploy
 * then in the game (devtools console, once):
 *   localStorage.setItem("apex26.rendezvous", "https://<your-worker>.workers.dev")
 * With that key unset the public Nostr relay pool does the rendezvous instead
 * and the game is unchanged.
 */

// Two minutes is chosen by the thing it has to outlive: a human sharing
// a token with a friend and that friend pasting it. It is also short enough
// that abandoned rooms do not accumulate. Token entropy resists guessing.
const TTL_MS = 120000;

// A slot is one side's blob. Named rather than positional so a mismatched
// client gets a 404 instead of quietly reading the wrong half.
const SLOTS = new Set(["offer", "answer"]);

// Bounded because this is an unauthenticated endpoint on the public internet:
// the real payload is ~250 bytes of SDP, sealed browser-side (AES-GCM, a
// 16-byte salt, a 12-byte IV, a 16-byte tag, base64 at 4/3), and 12 KB is
// generous for a client that packs its SDP badly while still making the
// object useless as bulk storage. Check the v2 base64url envelope structure;
// only the clients can authenticate/decrypt it (js/net/rendezvous.js sealPrivate).
const ENVELOPE_TAG = "v2.";
const MAX_SEALED_PAYLOAD = 12288;
// JSON adds a few bytes around `payload` and the stable owner capability.
const MAX_BODY = MAX_SEALED_PAYLOAD + 512;

// Defence in depth before a request reaches a Durable Object. The buckets live
// in ONE isolate's memory: Cloudflare runs many isolates (and locations), each
// with its own map, so the effective per-IP ceiling is these numbers times the
// isolates an attacker reaches. It is NOT a quota guard: even one isolate lets
// one IP make 200 requests/minute (288,000/day), above the Workers Free plan's
// 100,000 Durable Object requests/day, and on the Free plan an exhausted daily
// limit makes further requests FAIL until 00:00 UTC (worker/README.md §Cost).
// Real clients write at most twice and poll about 50 times/minute; these
// ceilings leave retry/NAT headroom. Account-wide limits need a WAF rule.
const RATE_WINDOW_MS = 60000;
const WRITE_LIMIT = 20;
const READ_LIMIT = 180;
const RATE_BUCKET_CAP = 4096;
const rateBuckets = new Map();

function rateAllowed(request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const kind = request.method === "GET" ? "read" : "write";
  const limit = kind === "read" ? READ_LIMIT : WRITE_LIMIT;
  const key = ip + ":" + kind;
  const now = Date.now();
  let rec = rateBuckets.get(key);
  if (!rec || now - rec.start >= RATE_WINDOW_MS) rec = { start: now, n: 0 };
  rec.n++;
  // Reinsert so Map order is recency order. That makes the hard-cap eviction
  // below deterministic and preserves buckets that are still actively used.
  rateBuckets.delete(key);
  rateBuckets.set(key, rec);
  if (rateBuckets.size > RATE_BUCKET_CAP) {
    // A cap that only deletes expired entries is not a cap: a burst of fresh
    // IPv6 addresses can grow the map forever and make every cleanup O(n).
    // Drop least-recently-used buckets until the invariant is restored.
    while (rateBuckets.size > RATE_BUCKET_CAP) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest == null) break;
      rateBuckets.delete(oldest);
    }
  }
  return rec.n <= limit;
}

// The origins the game is served from (#10821 PR-04-1). A browser on any other
// page gets no allow-origin header and a 403, so a third-party site cannot
// drive this relay from its visitors' browsers. The list mirrors
// js/core/native.js canonicalOrigin(): the hosted site, the Electron shell
// (app://apex), Capacitor on Android (https://localhost) and iOS
// (capacitor://localhost). Local dev (`node tools/serve.mjs`) is any port on a
// loopback host. An operator serving a fork elsewhere adds its origins with the
// ALLOWED_ORIGINS var (comma-separated) in wrangler.toml or the dashboard.
// A request with NO Origin header is not a browser cross-origin call: CORS
// cannot constrain such a client (it can forge any header), so it passes.
const GAME_ORIGINS = new Set([
  "https://brycejmurrin.github.io",
  "app://apex",
  "https://localhost",
  "capacitor://localhost",
]);
const DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

function originAllowed(origin, env) {
  if (GAME_ORIGINS.has(origin) || DEV_ORIGIN.test(origin)) return true;
  const extra = env && typeof env.ALLOWED_ORIGINS === "string" ? env.ALLOWED_ORIGINS : "";
  return extra.split(",").some((o) => o.trim() !== "" && o.trim() === origin);
}

const CORS = {
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-expose-headers": "x-apex-rendezvous",
  "x-apex-rendezvous": "3",
  "access-control-max-age": "86400",
  vary: "Origin",
};

const json = (obj, status = 200, extraHeaders = null) => new Response(obj == null ? "" : JSON.stringify(obj), {
  status,
  headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store", ...(extraHeaders || {}) },
});

// Echo an allowed Origin on a response (the Room's included): never "*".
function withOrigin(res, origin) {
  if (!origin) return res;
  const out = new Response(res.body, res);
  out.headers.set("access-control-allow-origin", origin);
  return out;
}

// POST bodies are JSON (#10821 PR-04-1). Requiring the JSON media type also
// makes every browser POST a preflighted one, so the Origin gate above runs
// before any write a page could otherwise send as a "simple" text/plain form.
const isJson = (request) => /^application\/json\s*(;|$)/i.test(request.headers.get("content-type") || "");

async function boundedBody(request) {
  const rawLength = request.headers.get("content-length");
  if (rawLength != null && /^\d+$/.test(rawLength) && Number(rawLength) > MAX_BODY) {
    return { tooBig: true, text: null };
  }
  if (!request.body) return { tooBig: false, text: "" };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += bytes.byteLength;
      if (total > MAX_BODY) {
        try { await reader.cancel("body too large"); } catch (_) {}
        return { tooBig: true, text: null };
      }
      chunks.push(bytes);
    }
  } finally {
    try { reader.releaseLock(); } catch (_) {}
  }

  const joined = new Uint8Array(total);
  let off = 0;
  for (const chunk of chunks) { joined.set(chunk, off); off += chunk.byteLength; }
  return { tooBig: false, text: new TextDecoder().decode(joined) };
}

export class Room {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const slot = url.searchParams.get("slot");
    if (!SLOTS.has(slot)) return json({ error: "bad_slot" }, 400);

    if (request.method === "GET") {
      const rec = await this.state.storage.get(slot);
      // Expiry is checked on READ as well as swept on a timer: an object that
      // has been idle since before its alarm fired must not serve a stale
      // offer to someone who typed a recycled code.
      if (!rec || Date.now() >= rec.expires) return json({ error: "not_found" }, 404);
      return json({ payload: rec.payload });
    }

    if (request.method === "POST") {
      const raw = await boundedBody(request);
      if (raw.tooBig) return json({ error: "too_big" }, 413);
      let body = null;
      try { body = JSON.parse(raw.text); } catch (_) {}
      const payload = body && body.payload;
      const owner = body && body.owner;
      if (typeof payload !== "string") return json({ error: "bad_payload" }, 400);
      if (new TextEncoder().encode(payload).byteLength > MAX_SEALED_PAYLOAD) return json({ error: "too_big" }, 413);
      // salt(16) + IV(12) + GCM tag(16), encoded without base64 padding.
      const encoded = payload.slice(ENVELOPE_TAG.length);
      if (!payload.startsWith(ENVELOPE_TAG) || encoded.length < 59 ||
          encoded.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
        return json({ error: "bad_payload" }, 400);
      }
      if (owner != null && (typeof owner !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(owner))) {
        return json({ error: "bad_owner" }, 400);
      }

      // SQLite storage operations in this closure participate in the transaction:
      // https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#transaction
      // Keep the slot update and earliest-expiry alarm atomic with alarm cleanup.
      return this.state.storage.transaction(async () => {
        const storage = this.state.storage;
        const existing = await storage.get(slot);
        // A retry is recognized by the stable owner capability, not ciphertext:
        // each seal uses a fresh salt and IV.
        if (slot === "offer" && existing && Date.now() < existing.expires) {
          const sameOwner = owner && existing.owner && owner === existing.owner;
          if (!sameOwner) return json({ error: "taken" }, 409);
        }
        // #10821 PR-04-2: an answer belongs to a live offer, and the first one
        // stands. With no live offer there is nobody to answer (a stray or
        // pre-planted answer would otherwise wait for the next host on this
        // room id); a second answer would replace the guest's. The worker sees
        // only ciphertext, so the offer-id binding itself is checked where the
        // answer is opened (js/net/handshake.js acceptAnswer, offer id `o`).
        if (slot === "answer") {
          const offer = await storage.get("offer");
          if (!offer || Date.now() >= offer.expires) return json({ error: "no_offer" }, 409);
          if (existing && Date.now() < existing.expires) return json({ error: "taken" }, 409);
        }
        await storage.put(slot, { payload, owner: owner || null, expires: Date.now() + TTL_MS });
        let next = Infinity;
        for (const name of SLOTS) {
          const rec = await storage.get(name);
          if (rec) next = Math.min(next, rec.expires);
        }
        await storage.setAlarm(next);
        return json({ ok: true });
      });
    }

    return json({ error: "method" }, 405);
  }

  // A later answer must retain its own TTL, without retaining an expired offer.
  // Alarm delivery may be delayed by the platform; reads still enforce expiry.
  // When the room is empty, deleteAll() drops the object's whole SQLite database
  // so an abandoned room keeps no stored rows at all (storage API: deleteAll;
  // before compatibility date 2026-02-24 it does not clear the alarm, hence
  // deleteAlarm first). blockConcurrencyWhile holds off a POST that lands
  // between the two steps; if one did, its slot survives and its alarm stands.
  async alarm() {
    const storage = this.state.storage;
    const empty = await storage.transaction(async () => {
      let next = Infinity;
      const now = Date.now();
      for (const slot of SLOTS) {
        const rec = await storage.get(slot);
        if (!rec) continue;
        if (rec.expires <= now) await storage.delete(slot);
        else next = Math.min(next, rec.expires);
      }
      if (Number.isFinite(next)) { await storage.setAlarm(next); return false; }
      await storage.deleteAlarm();
      return true;
    });
    if (!empty) return;
    await this.state.blockConcurrencyWhile(async () => {
      for (const slot of SLOTS) if (await storage.get(slot)) return;
      await storage.deleteAll();
    });
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin");
    if (origin != null && !originAllowed(origin, env)) {
      // No allow-origin header: the browser refuses the response as well.
      return json({ error: "origin" }, 403);
    }
    if (request.method === "OPTIONS") return withOrigin(new Response(null, { status: 204, headers: CORS }), origin);
    // Refuse every other method HERE, before the rate limiter is consulted
    // and before a Durable Object is named: a PUT/DELETE/HEAD used to skip
    // rateAllowed() (which only keys GET/POST) and still allocate a billable
    // object just to be told 405 inside it.
    if (request.method !== "GET" && request.method !== "POST") {
      return withOrigin(json({ error: "method" }, 405, { allow: "GET, POST, OPTIONS" }), origin);
    }

    // Rate-limit GET/POST before path matching. Junk `/v3/r/...` and legacy
    // `/r/...` probes used to skip the limiter (404/426 returned first) and
    // still burned Worker request quota on the Free plan; DO naming stays
    // behind the match below.
    if (!rateAllowed(request)) {
      return withOrigin(json({ error: "rate_limited" }, 429, { "retry-after": "60" }), origin);
    }
    if (request.method === "POST" && !isJson(request)) {
      return withOrigin(json({ error: "content_type" }, 415), origin);
    }

    const url = new URL(request.url);
    // Legacy routes reveal the encryption secret to the operator. Never serve
    // or create them, even for a stale client. The new route contains only a
    // domain-separated id derived from a random 32-character private token.
    if (/^\/r\//.test(url.pathname)) return withOrigin(json({ error: "upgrade_required" }, 426), origin);
    const m = url.pathname.match(/^\/v3\/r\/([0-9a-f]{64})\/(offer|answer)$/);
    if (!m) return withOrigin(json({ error: "not_found" }, 404), origin);
    const [, roomId, slot] = m;

    // Prefix the namespace too: old six-character rooms are never reused.
    const id = env.ROOM.idFromName("v3:" + roomId);
    const stub = env.ROOM.get(id);
    const inner = new URL(request.url);
    inner.searchParams.set("slot", slot);
    return withOrigin(await stub.fetch(new Request(inner, request)), origin);
  },
};
