/* sw-voice-prune-10879.test.mjs — a voice-cache write that hits storage quota
 * still evicts the oldest persona and stores the new one (#10879 G131).
 * Other caches keep a single put: a quota error there does not prune voices.
 *
 * Run: node --test tests/unit/sw-voice-prune-10879.test.mjs
 */
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SW_SOURCE = await readFile(new URL("../../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://apex.test";
const VOICE_CACHE = "apex26-voice";
const VOICE_KEEP_IDS = Number(/const VOICE_KEEP_IDS = (\d+)/.exec(SW_SOURCE)[1]);

function requestKey(value) {
  if (typeof value === "string") return new URL(value, `${ORIGIN}/`).href;
  return value.url;
}

function voiceId(key) {
  return key.split("/").pop().split(".")[0];
}

function voiceIds(store) {
  return new Set([...store.keys()].map(voiceId));
}

async function storedBytes(store) {
  let n = 0;
  for (const response of store.values()) n += (await response.clone().arrayBuffer()).byteLength;
  return n;
}

// `quotaVoice`: a new persona cannot land while the voice cache is already at
// the cap (the phone is full). `quotaAll`: every put throws, for a non-voice
// write. Both throw the DOMException Cache Storage raises on a full quota.
function createHarness({ quotaVoice = false, quotaAll = false, quotaBytes = 0, bodyFor } = {}) {
  const listeners = new Map();
  const stores = new Map();
  const order = [];

  function storeFor(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }

  const caches = {
    async open(name) {
      const store = storeFor(name);
      return {
        async put(request, response) {
          const key = requestKey(request);
          const id = voiceId(key);
          if (quotaAll || (quotaVoice && name === VOICE_CACHE)) {
            const ids = voiceIds(store);
            if (quotaAll || (!ids.has(id) && ids.size >= VOICE_KEEP_IDS)) {
              order.push(`put-quota ${name}`);
              throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
            }
          }
          if (quotaBytes > 0 && name === VOICE_CACHE) {
            const extra = (await response.clone().arrayBuffer()).byteLength;
            const replaced = store.has(key) ? (await store.get(key).clone().arrayBuffer()).byteLength : 0;
            if ((await storedBytes(store)) - replaced + extra > quotaBytes) {
              order.push(`put-quota ${name} ${id}`);
              throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
            }
          }
          order.push(`put ${name} ${id}`);
          store.delete(key);
          store.set(key, response.clone());
        },
        async match(request) {
          return store.get(requestKey(request));
        },
        async keys() {
          return Array.from(store.keys(), (k) => new Request(k));
        },
        async delete(request) {
          const key = requestKey(request);
          order.push(`delete ${voiceId(key)}`);
          return store.delete(key);
        },
      };
    },
    async match(request, options) {
      const key = requestKey(request);
      if (options && options.cacheName != null) {
        const store = stores.get(options.cacheName);
        return store && store.has(key) ? store.get(key).clone() : undefined;
      }
      for (const store of stores.values()) {
        if (store.has(key)) return store.get(key).clone();
      }
      return undefined;
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name) {
      return stores.delete(name);
    },
  };

  const self = {
    location: { origin: ORIGIN, hostname: "apex.test", href: `${ORIGIN}/sw.js?v=321` },
    clients: { async claim() {} },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting() {},
  };

  vm.runInContext(SW_SOURCE, vm.createContext({
    URL, crypto: webcrypto, AbortController, Request, Response, caches,
    fetch: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      const body = bodyFor ? bodyFor(url.pathname) : "fresh";
      return new Response(body, { status: 200 });
    },
    self, setTimeout, clearTimeout,
  }), { filename: absSrc("sw.js") });

  function fetchEvent(request) {
    const lifetimes = [];
    let responsePromise;
    listeners.get("fetch")({
      request,
      respondWith(promise) { responsePromise = Promise.resolve(promise); },
      waitUntil(promise) { lifetimes.push(Promise.resolve(promise)); },
    });
    return { lifetimes, responsePromise };
  }

  return { stores, order, fetchEvent };
}

function seedVoices(store, n) {
  for (let i = 0; i < n; i++) {
    for (const ext of ["json", "bin"]) {
      const key = `${ORIGIN}/assets/voice/seed${i}-radio.${ext}`;
      store.set(key, new Response(`${i}.${ext}`, { status: 200 }));
    }
  }
}

test("G131: a voice put at the quota cap still evicts the oldest id and stores the new one (#10879)", async () => {
  const h = createHarness({ quotaVoice: true });
  const voice = h.stores.get(VOICE_CACHE) || h.stores.set(VOICE_CACHE, new Map()).get(VOICE_CACHE);
  seedVoices(voice, VOICE_KEEP_IDS);
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/newest-coach.json`));
  assert.equal(await (await ev.responsePromise).text(), "fresh", "the page still receives the download");
  await Promise.all(ev.lifetimes);
  const ids = voiceIds(voice);
  assert.equal(ids.has("newest-coach"), true, "the new voice is stored after the quota put");
  assert.equal(ids.has("seed0-radio"), false, "the oldest persona is evicted so the put can land");
  assert.equal(ids.size, VOICE_KEEP_IDS, "the voice cache stays at its cap");
  const putAt = h.order.findIndex((e) => e === `put ${VOICE_CACHE} newest-coach`);
  const evictAt = h.order.findIndex((e) => e === "delete seed0-radio");
  assert.ok(evictAt >= 0 && putAt > evictAt, `oldest id is deleted before the put lands: ${h.order.join(" | ")}`);
});

test("a quota failure on a non-voice cache does not prune the voice cache (#10879)", async () => {
  const h = createHarness({ quotaAll: true });
  const voice = new Map();
  h.stores.set(VOICE_CACHE, voice);
  seedVoices(voice, VOICE_KEEP_IDS);
  const before = [...voice.keys()];
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/layers.bin`));
  assert.equal(await (await ev.responsePromise).text(), "fresh", "a quota-refused pack write still returns the response");
  await Promise.all(ev.lifetimes);
  assert.deepEqual([...voice.keys()], before, "the pack put does not evict voice ids");
  assert.ok(h.order.some((e) => e.startsWith("put-quota ") && !e.includes(VOICE_CACHE)),
    `the non-voice put is the one that hit quota: ${h.order.join(" | ")}`);
});

// voice-pack.js loads <id>.json and only then the .bin. The json is a few
// bytes; the bin is megabytes. Evicting one persona for the json can free
// less than the bin still has to write (#10879).
test("G131: a voice .bin larger than the slot freed for its .json is stored after one more eviction (#10879)", async () => {
  const persona = 10;
  const budget = persona * VOICE_KEEP_IDS;
  const binBytes = 15;
  const h = createHarness({
    quotaBytes: budget,
    bodyFor: (path) => (path.endsWith(".bin") ? "B".repeat(binBytes) : "J"),
  });
  const voice = new Map();
  h.stores.set(VOICE_CACHE, voice);
  for (let i = 0; i < VOICE_KEEP_IDS; i++) {
    voice.set(`${ORIGIN}/assets/voice/seed${i}-radio.json`, new Response("j"));
    voice.set(`${ORIGIN}/assets/voice/seed${i}-radio.bin`, new Response("b".repeat(persona - 1)));
  }
  const jsonEv = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/newest-coach.json`));
  assert.equal(await (await jsonEv.responsePromise).text(), "J");
  await Promise.all(jsonEv.lifetimes);
  const binEv = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/newest-coach.bin`));
  assert.equal((await (await binEv.responsePromise).arrayBuffer()).byteLength, binBytes);
  await Promise.all(binEv.lifetimes);
  const ids = voiceIds(voice);
  const binKey = `${ORIGIN}/assets/voice/newest-coach.bin`;
  assert.ok(voice.has(binKey), "the bin is stored after the quota retry");
  assert.equal(await voice.get(binKey).text(), "B".repeat(binBytes), "the stored bin is the downloaded body");
  assert.equal(ids.has("seed0-radio"), false, "the oldest id was evicted for the json");
  assert.equal(ids.has("seed1-radio"), false, "a second id was evicted so the larger bin could land");
  assert.equal(ids.has("seed2-radio"), true, "eviction stops at the one persona the bin needed");
  const quotaAt = h.order.findIndex((e) => e.startsWith("put-quota"));
  const second = h.order.findIndex((e, i) => i > quotaAt && e === "delete seed1-radio");
  const landed = h.order.findIndex((e, i) => i > second && e === `put ${VOICE_CACHE} newest-coach`);
  assert.ok(quotaAt >= 0 && second > quotaAt && landed > second, `bin quota retries after another eviction: ${h.order.join(" | ")}`);
});
