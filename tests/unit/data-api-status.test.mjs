// R8 N9: an error body of literal "null" is a LEGAL JSON parse whose .detail
// read used to throw a TypeError out of fetchOnce — an error carrying no
// .status and no "HTTP 401"/"HTTP 403" text, which let a lockout serve stale
// cache past the refusal in request(). The guard is `j && (j.detail||j.error)`.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { makeStorage, makeStorageFaults } from "../helpers/storage-faults.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const apiSource = (await Promise.all(["api-transport", "api"].map((name) =>
  readFile(new URL(`../../js/data/${name}.js`, import.meta.url), "utf8")))).join("\n")
  // #11694 S2: F1API no longer re-exports the transport's forget; tests evict through the
  // instance api.js created, captured as globalThis.__transport.
  .replace("Object.freeze(F1Transport);", "{ const make = F1Transport.create; " +
    "F1Transport.create = function () { return (globalThis.__transport = make.apply(this, arguments)); }; }\n" +
    "Object.freeze(F1Transport);");

// Own the clock so stalled bodies test the actual 15 s attempt deadline,
// not a shortened timeout or a second timer started after headers.
function bodyFailureHarness({ status = 403, body = "reject", retryAfter = null, controller = true, controllerType = AbortController, headersDelay = 0 } = {}) {
  let now = 1_000_000, nextId = 0;
  const timers = new Map(), calls = [], writes = [], lateBodies = [];
  const url = "https://api.openf1.org/v1/weather?session_key=7";
  const key = "apex26.api." + url;
  const stale = JSON.stringify({ t: now - 1000, data: [{ rainfall: 99 }] });
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    Date: Clock, AbortController: controller ? controllerType : undefined,
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    localStorage: { getItem: (k) => k === key ? stale : null,
      setItem: (k, v) => writes.push({ k, v }), length: 1, key: () => key, removeItem() {} },
    fetch(url, init) {
      calls.push({ url, signal: init && init.signal, at: now });
      if (status === null) return Promise.reject(new TypeError("offline"));
      const read = () => {
        if (body === "throw") throw new TypeError("body threw");
        if (body === "reject") return Promise.reject(new TypeError("body rejected"));
        if (body === "primitive") return Promise.reject("unreadable body");
        if (body === "frozen") return Promise.reject(Object.freeze(new Error("frozen body")));
        return new Promise((resolve, reject) => {
          lateBodies.push({ resolve, reject });
          if (body === "abort" && init) init.signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("body aborted"), { name: "AbortError" })));
        });
      };
      const response = { ok: status === 200, status,
        headers: { get: () => retryAfter }, text: read, json: read };
      return headersDelay ? new Promise((resolve) =>
        context.setTimeout(() => resolve(response), headersDelay)) : Promise.resolve(response);
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context);
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
    }
    now = target; await flush();
  }
  return { api: context.api, context, calls, writes, timers, lateBodies, flush, advance };
}

for (const status of [401, 403]) {
  for (const body of ["reject", "throw", "stall", "abort"]) {
    test(`HTTP ${status} with a ${body} error body refuses cached weather`, async () => {
      const h = bodyFailureHarness({ status, body });
      let settled = false;
      const result = h.api.weather(7, 0).then(
        (value) => { settled = true; return { value }; },
        (error) => { settled = true; return { error }; });
      await h.flush();
      if (body === "stall" || body === "abort") {
        await h.advance(14999);
        assert.equal(settled, false, "body reading shares the original deadline");
        await h.advance(1);
        assert.equal(h.calls[0].signal.aborted, true);
      }
      const out = await result;
      assert.equal(out.value, undefined, "the cached rainfall must not hide a lockout");
      assert.equal(out.error.status, status);
      assert.equal(out.error.retryAfterMs, 0);
      if (body === "stall" || body === "abort") assert.equal(out.error.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=7");
      assert.equal(out.error.cancelled, undefined, "a deadline is not user cancellation");
      assert.equal(h.calls.length, 1, "authentication failures never retry");
      assert.equal(h.timers.size, 0, "the deadline is reclaimed");
      assert.equal(h.api.cancelAll(), 0, "no controller leaks after failure");
      assert.equal(h.writes.length, 0, "the cache is untouched");
    });
  }
}

test("known error status survives a stalled body even without AbortController", async () => {
  const h = bodyFailureHarness({ controller: false });
  const result = h.api.weather(7, 0).catch((error) => error);
  await h.flush();
  assert.equal((await result).status, 403);
  assert.equal(h.timers.size, 0);
  const stalled = bodyFailureHarness({ controller: false, body: "stall" });
  const pending = stalled.api.weather(7, 0).catch((error) => error);
  await stalled.flush(); await stalled.advance(15000);
  assert.equal((await pending).status, 403);
  assert.equal(stalled.timers.size, 0);
});

test("headers arriving late do not restart or extend the attempt deadline", async () => {
  const h = bodyFailureHarness({ status: 401, body: "stall", headersDelay: 14000 });
  let settled = false;
  const pending = h.api.weather(7, 0).catch((error) => { settled = true; return error; });
  await h.flush(); await h.advance(14000);
  assert.equal(h.lateBodies.length, 1, "headers arrived and body consumption began");
  await h.advance(999);
  assert.equal(settled, false);
  await h.advance(1);
  const error = await pending;
  assert.equal(error.status, 401);
  assert.equal(error.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=7");
  h.lateBodies[0].resolve('{"detail":"late detail"}');
  await h.flush();
  assert.equal(error.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=7", "late body completion cannot mutate the delivered timeout");
  assert.equal(h.calls.length, 1);
  assert.equal(h.writes.length, 0);
  assert.equal(h.timers.size, 0);
});

test("primitive and frozen body rejections retain response metadata", async () => {
  for (const body of ["primitive", "frozen"]) {
    const h = bodyFailureHarness({ body });
    const error = await h.api.weather(7, 0).catch((error) => error);
    assert.equal(error.status, 403);
    assert.equal(error.retryAfterMs, 0);
    assert.equal(h.timers.size, 0);
  }
});

test("cancelAll during an error body drops cached and queued weather and ignores late completion", async () => {
  const h = bodyFailureHarness({ body: "stall", status: 429, retryAfter: "60" });
  const first = h.api.weather(7, 0).catch((error) => error);
  const queued = h.api.weather(8, 0).catch((error) => error);
  await h.flush();
  assert.equal(h.calls.length, 1);
  assert.equal(h.api.cancelAll(), 1);
  for (const error of await Promise.all([first, queued])) assert.equal(error.cancelled, true);
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.timers.size, 0);
  h.lateBodies[0].resolve('{"detail":"too late"}');
  await h.flush(); await h.advance(90000);
  assert.equal(h.calls.length, 1, "late error bodies cannot retry");
  assert.equal(h.writes.length, 0);
  const fresh = h.api.weather(8, 0).catch((error) => error);
  await h.flush();
  assert.equal(h.calls.length, 2, "cancellation releases the provider queue");
  h.api.cancelAll(); assert.equal((await fresh).cancelled, true);
});

for (const body of ["reject", "stall"]) {
  test(`HTTP 429 with a ${body} body preserves the Retry-After ceiling`, async () => {
    const h = bodyFailureHarness({ status: 429, body, retryAfter: "120" });
    const result = h.api.request("https://api.openf1.org/v1/weather?session_key=7", 0, { cache: false })
      .catch((error) => error);
    await h.flush();
    if (body === "stall") await h.advance(15000);
    const error = await result;
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 120000);
    assert.equal(h.calls.length, 1, "long Retry-After fails fast instead of retrying");
    assert.equal(h.timers.size, 0);
  });
}

test("a stalled 429 keeps its 60 s retry delay outside the provider queue", async () => {
  const h = bodyFailureHarness({ status: 429, body: "stall", retryAfter: "60" });
  const result = h.api.weather(7, 0).catch((error) => error);
  await h.flush(); await h.advance(15000);
  assert.equal(h.calls.length, 1);
  assert.equal([...h.timers.values()][0].at - h.calls[0].at, 75000);
  const other = h.api.weather(8, 0).catch((error) => error);
  await h.flush();
  assert.equal(h.calls.length, 1, "a different endpoint waits for the shared Retry-After window");
  h.api.cancelAll();
  assert.equal((await result).cancelled, true);
  assert.equal((await other).cancelled, true);
  assert.equal(h.timers.size, 0);
});

test("rejected 503 bodies keep the existing two-retry budget and offline fallback", async () => {
  const h = bodyFailureHarness({ status: 503 });
  const result = h.api.weather(7, 0);
  await h.flush();
  assert.equal(h.calls.length, 1);
  await h.advance(10000);
  assert.equal(h.calls.length, 2);
  await h.advance(20000);
  assert.equal((await result).rainfall, 99, "exhausted server retries still allow stale fallback");
  assert.equal(h.calls.length, 3);
  assert.equal(h.timers.size, 0);
});

test("offline fetches and stalled successful bodies still allow cached weather", async () => {
  const offline = bodyFailureHarness({ status: null });
  assert.equal((await offline.api.weather(7, 0)).rainfall, 99);
  assert.equal(offline.timers.size, 0);
  const h = bodyFailureHarness({ status: 200, body: "stall" });
  const result = h.api.weather(7, 0);
  await h.flush(); await h.advance(15000);
  assert.equal((await result).rainfall, 99);
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.api.cancelAll(), 0);
  assert.equal(h.timers.size, 0);
});

test("replay location downloads bypass the raw cache while telemetry retains it", async () => {
  const cached = JSON.stringify({ t: Date.now(), data: [{ date: "2026-10-04T12:00:00Z", x: 10, y: 20 }] });
  let fetches = 0, writes = 0;
  const ctx = vm.createContext({ Date, AbortController, setTimeout, clearTimeout,
    localStorage: { getItem: () => cached, setItem() { writes++; } },
    fetch: async () => { fetches++; return { ok: true, json: async () => [{ date: "2026-10-04T12:00:01Z", x: 30, y: 40 }] }; },
  });
  seedLog(ctx); vm.runInContext(apiSource, ctx);
  const api = vm.runInContext("F1API", ctx);
  assert.equal((await api.locationData(123, 1, null, null))[0].x, 10);
  assert.equal(fetches, 0, "ordinary telemetry keeps its cache");
  assert.equal((await api.locationData(123, 1, null, null, { cache: false }))[0].x, 30);
  assert.equal(fetches, 1); assert.equal(writes, 0, "coverage-aware replay owns its persistence");
});

function lockoutHarness(status, body) {
  const url = "https://api.openf1.org/v1/weather?session_key=7";
  const key = "apex26.api." + url;
  const stale = JSON.stringify({ t: 1, data: [{ rainfall: 99 }] });
  const context = vm.createContext({
    fetch: async () => ({
      ok: false, status,
      headers: { get: () => null },
      text: async () => body,
    }),
    AbortController,
    localStorage: {
      length: 1,
      getItem: (k) => k === key ? stale : null,
      setItem() {}, key: () => key, removeItem() {},
    },
    Date, setTimeout, clearTimeout,
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  return context.__api;
}

test('a "null" error body cannot dodge the 403 stale-cache refusal', async () => {
  const api = lockoutHarness(403, "null");
  await assert.rejects(api.weather(7, 0), (err) => {
    // The generic HTTP path must fire — with its status attached — instead of
    // a statusless TypeError from reading .detail off null.
    assert.equal(err.status, 403);
    assert.equal(err.message, "HTTP 403 for https://api.openf1.org/v1/weather?session_key=7");
    return true;
  });
});

test('a "null" error body cannot dodge the 401 stale-cache refusal', async () => {
  const api = lockoutHarness(401, "null");
  await assert.rejects(api.weather(7, 0), (err) => {
    assert.equal(err.status, 401);
    assert.equal(err.message, "HTTP 401 for https://api.openf1.org/v1/weather?session_key=7");
    return true;
  });
});

test("a structured detail body still surfaces its own message and status", async () => {
  const api = lockoutHarness(403, JSON.stringify({ detail: "Not authenticated" }));
  await assert.rejects(api.weather(7, 0), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.message, "Not authenticated");
    return true;
  });
});

test("a cache entry stamped in the future (clock stepped back) is not served as fresh", async () => {
  // (now - t) < ttl is trivially true for a negative age, so an entry written
  // before the device clock was stepped back read as fresh for as long as the
  // skew lasted. The sweep has the same blind spot (fixed alongside).
  const url = "https://api.openf1.org/v1/weather?session_key=7";
  const key = "apex26.api." + url;
  const future = JSON.stringify({ t: Date.now() + 3_600_000, data: [{ rainfall: 99 }] });
  let fetched = 0;
  const context = vm.createContext({
    fetch: async () => { fetched++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => [{ rainfall: 1 }], text: async () => JSON.stringify([{ rainfall: 1 }]) }; },
    AbortController,
    localStorage: { length: 1, getItem: (k) => (k === key ? future : null), setItem() {}, key: () => key, removeItem() {} },
    Date, setTimeout, clearTimeout,
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const out = await context.__api.weather(7, 60_000);
  assert.equal(fetched, 1, "the future-stamped entry must not satisfy the TTL");
  assert.equal(out.rainfall, 1, "the live answer wins (weather() maps the last row to an object)");
});

// ---- net+data hunt 2026-09-02 §Round 2: hub close aborts nothing / Retry-After
// capped at 25 s / quota purge by age not size --------------------------------

test("a session result cached before the session froze is refetched, not served for a week", async () => {
  // sessionTtl() picks the TTL at READ time: once a session is 6 h old it said
  // "frozen, a week", so the empty classification cached an hour into the race
  // was served for seven days. The TTL is now capped at the time since the
  // freeze instant, which an entry written before it always exceeds.
  let now = Date.parse("2026-10-04T13:00:00Z");   // the race started 12:00Z
  let published = false, fetches = 0;
  const store = new Map();
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const context = vm.createContext({
    fetch: async (url) => {
      fetches++;
      let body = [];
      if (/sessions\?meeting_key/.test(url)) body = [{ session_key: 9999, meeting_key: 1, session_name: "Race", session_type: "Race", date_start: "2026-10-04T12:00:00Z" }];
      else if (/session_result/.test(url)) body = published ? [{ position: 1, driver_number: 1 }] : [];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
    AbortController,
    localStorage: makeStorage(store),
    Date: FakeDate, setTimeout: (f) => setImmediate(f), clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const api = context.__api;
  await api.sessionsForMeeting(1);                 // the picker records date_start
  assert.equal((await api.sessionResult(9999)).length, 0, "an hour in: not published yet");
  published = true;
  now += 6.5 * 3600e3;                             // 7.5 h after the start: frozen, and published
  assert.equal((await api.sessionResult(9999)).length, 1, "the pre-freeze empty entry is refetched");
  const after = fetches;
  now += 5 * 24 * 3600e3;
  assert.equal((await api.sessionResult(9999)).length, 1);
  assert.equal(fetches, after, "an entry written after the freeze is served from cache");
});

const hubSource = await readFile(new URL("../../js/data/hub.js", import.meta.url), "utf8");

// fetch that never resolves, exposes its AbortSignal, and can be told to
// resolve late; timers are collected so the 400 ms pacing gap is fired by hand.
function cancelHarness() {
  const calls = [], timers = [];
  let resolveFirst = null;
  const context = vm.createContext({
    fetch(url, init) {
      calls.push({ url: String(url), signal: init && init.signal });
      if (calls.length === 1) {
        return new Promise((resolve, reject) => {
          resolveFirst = resolve;
          init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => [{ rainfall: 3 }] });
    },
    AbortController,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date,
    // The 15 s fetch deadline is not under test: collecting it would let
    // fireTimers() abort a controller whose fetch already answered.
    setTimeout(fn, ms) { if (ms === 15000) return 0; timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const fireTimers = async () => { while (timers.length) { timers.shift().fn(); await settle(); } };
  return { api: context.__api, calls, timers, settle, fireTimers, resolveFirst: () => resolveFirst };
}

test("cancelAll() aborts the in-flight fetch, drops the queued one, and frees the serialized queue", async () => {
  const h = cancelHarness();
  const inFlight = h.api.weather(1, 0).catch((e) => e);     // on the wire, never answers
  const queued = h.api.sessionPositions(1).catch((e) => e);     // waiting behind it in the queue
  await h.settle();
  assert.equal(h.calls.length, 1, "the second request is serialized behind the first");
  assert.equal(h.calls[0].signal.aborted, false);

  const aborted = h.api.cancelAll();
  assert.equal(aborted, 1, "one controller was live");
  assert.equal(h.calls[0].signal.aborted, true, "the live fetch is aborted, not left to its 15 s timeout");
  const [e1, e2] = [await inFlight, await queued];
  assert.equal(e1.cancelled, true, "aborted request rejects with the cancelled shape");
  assert.equal(e2.cancelled, true, "queued request rejects without ever fetching");
  assert.equal(h.calls.length, 1, "the queued request never hit the network");

  // A request made AFTER the cancel is not stuck behind the dead ones.
  const fresh = h.api.weather(2, 0);
  await h.settle();
  await h.fireTimers();   // the 400 ms pacing gap, if any
  assert.equal(h.calls.length, 2, "a post-cancel request reaches the network");
  assert.equal(h.calls[1].signal.aborted, false, "a new controller, not the aborted one");
  assert.equal((await fresh).rainfall, 3);

  // The hub's close() is where this is wired — a source pin, since hub.js needs a DOM.
  const closeBody = /function close\(\) \{[\s\S]*?\n  \}\n/.exec(hubSource)[0];
  assert.match(closeBody, /F1API\.cancelAll\(\)/, "DataHub.close() must call F1API.cancelAll()");
  assert.match(closeBody, /for \(const k in gen\)/, "close() bumps every tab generation so the cancelled rejections are ignored");
});

test("same-resource callers share one fetch, then cancelAll detaches the next generation", async () => {
  const h = cancelHarness();
  const first = h.api.weather(1, 0).catch((e) => e);
  const duplicate = h.api.weather(1, 0).catch((e) => e);
  await h.settle();
  assert.equal(h.calls.length, 1, "duplicate URL is coalesced before the shared queue");

  h.api.cancelAll();
  const [e1, e2] = await Promise.all([first, duplicate]);
  assert.equal(e1.cancelled, true);
  assert.equal(e2.cancelled, true);

  const reopened = h.api.weather(1, 0);
  await h.settle();
  await h.fireTimers();
  assert.equal(h.calls.length, 2, "the reopened hub owns a fresh request generation");
  assert.equal((await reopened).rainfall, 3);
});

function pacedHarness(firstStatus = 200) {
  let now = 1_000_000, nextId = 0;
  const timers = new Map(), calls = [];
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    Date: Clock, AbortController,
    localStorage: { getItem: () => null },
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch: async (url) => {
      calls.push({ url, at: now });
      const status = calls.length === 1 ? firstStatus : 200;
      return { ok: status === 200, status, headers: { get: () => null }, json: async () => [], text: async () => "" };
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context);
  const flush = () => new Promise((r) => setImmediate(r));
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
    }
    now = target; await flush();
  }
  return { api: context.api, calls, timers, flush, advance };
}

function overlapHarness(reply = () => ({ delay: 2000, data: [] }), onTimer = null) {
  let now = 1_000_000, nextId = 0;
  const timers = new Map(), calls = [], active = { openf1: 0, other: 0 }, peak = { openf1: 0, other: 0 };
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({ Date: Clock, AbortController,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn: () => { fn(); if (onTimer) onTimer(ms); }, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, init) {
      const provider = url.startsWith("https://api.openf1.org/") ? "openf1" : "other";
      const call = { url, at: now, signal: init.signal };
      calls.push(call); active[provider]++; peak[provider] = Math.max(peak[provider], active[provider]);
      const spec = reply(url, calls.length), status = spec.status || 200;
      const body = () => new Promise((resolve, reject) => {
        let ended = false, timer;
        const finish = (value, error) => {
          if (ended) return;
          ended = true; active[provider]--; context.clearTimeout(timer);
          init.signal.removeEventListener("abort", abort);
          error ? reject(error) : resolve(value);
        };
        const abort = () => finish(null, new Error("aborted body"));
        init.signal.addEventListener("abort", abort, { once: true });
        if (spec.delay != null) timer = context.setTimeout(() => finish(spec.data || []), spec.delay);
      });
      const response = { ok: status === 200, status,
        headers: { get: () => { if (spec.headerRead) spec.headerRead(); return spec.retryAfter || null; } }, json: body,
        text: () => body().then(() => JSON.stringify({ detail: "rate limited" })) };
      if (spec.headersReady) return new Promise(resolve => spec.headersReady(() => resolve(response)));
      return spec.headersDelay ? new Promise(resolve => context.setTimeout(() => resolve(response), spec.headersDelay))
        : Promise.resolve(response);
    } });
  seedLog(context); vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
    }
    now = target; await flush();
  }
  async function finish(promise) {
    let done = false, value, failure;
    promise.then(v => { done = true; value = v; }, e => { done = true; failure = e; });
    await flush();
    for (let i = 0; !done && i < 500; i++) {
      const next = [...timers.values()].sort((a, b) => a.at - b.at)[0];
      assert.ok(next, "pending request graph owns a timer");
      await advance(next.at - now);
    }
    assert.equal(done, true, "request graph settles within a bounded number of clock steps");
    if (failure) throw failure;
    return value;
  }
  return { api: context.api, context, calls, timers, peak, active, advance, flush, finish, get now() { return now; } };
}

const rawURL = n => "https://api.openf1.org/v1/location?session_key=" + n;
const rawRequest = (h, n) => h.api.request(rawURL(n), 0, { cache: false });

test("provider bodies overlap at cap two while shared callers, cancellation and other providers stay independent", async () => {
  const h = overlapHarness(() => ({ delay: null }));
  const first = rawRequest(h, 1), duplicate = rawRequest(h, 1);
  assert.equal(first, duplicate, "duplicate URLs share the complete attempt");
  const jobs = [first, rawRequest(h, 2), rawRequest(h, 3)].map(p => p.catch(e => e));
  await h.flush(); await h.advance(400);
  assert.deepEqual(h.calls.map(c => c.at), [1_000_000, 1_000_400]);
  await h.advance(400);
  assert.equal(h.calls.length, 2, "a third body waits for capacity after the pacing gap expires");
  const other = h.api.request("https://api.jolpi.ca/ergast/f1/2026.json", 0, { cache: false }).catch(e => e);
  await h.flush();
  assert.equal(h.calls.length, 3, "Jolpica has its own body capacity and start coordinator");
  assert.equal(h.api.cancelAll(), 3, "both OpenF1 bodies and the other provider retain abort ownership");
  assert.ok((await Promise.all([...jobs, other])).every(e => e.cancelled));
  assert.ok(h.calls.every(c => c.signal.aborted));
  assert.equal(h.timers.size, 0, "cancel releases pacing/capacity waits and body deadlines");
  const fresh = rawRequest(h, 4).catch(e => e); await h.flush();
  assert.equal(h.calls.length, 4, "a new generation is not held by cancelled bodies");
  h.api.cancelAll(); assert.equal((await fresh).cancelled, true);
  assert.equal(h.peak.openf1, 2);
});

test("overlapping attempts retain separate original deadlines and release capacity on timeout", async () => {
  const h = overlapHarness(url => ({ delay: url === rawURL(3) ? 0 : null }));
  const first = rawRequest(h, 1).catch(e => e), second = rawRequest(h, 2).catch(e => e);
  const third = rawRequest(h, 3);
  await h.flush(); await h.advance(14999);
  assert.equal(h.calls.length, 2);
  await h.advance(1);
  assert.equal((await first).message, "Request timed out for https://api.openf1.org/v1/location?session_key=1");
  assert.equal(h.calls[0].signal.aborted, true);
  assert.equal(h.calls[1].signal.aborted, false);
  assert.equal(h.calls[2].at, 1_015_000, "first deadline releases a slot without waiting for the second body");
  await third;
  await h.advance(400);
  assert.equal((await second).message, "Request timed out for https://api.openf1.org/v1/location?session_key=2");
  assert.equal(h.calls[1].signal.aborted, true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.peak.openf1, 2);
});

test("bounded overlap preserves 400 ms starts and the shared 28-start sliding minute window", async () => {
  const h = overlapHarness(() => ({ delay: 1000 }));
  await h.finish(Promise.all(Array.from({ length: 35 }, (_, i) => rawRequest(h, i))));
  assert.equal(h.peak.openf1, 2);
  const starts = h.calls.map(c => c.at);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 400);
  for (const start of starts) assert.ok(starts.filter(t => t <= start && start - t < 60000).length <= 28);
  assert.equal(starts[28] - starts[0], 60050);
  assert.equal(h.timers.size, 0);
});

test("429 backoff releases body capacity and honours Retry-After alongside independent requests", async () => {
  const attempts = new Map();
  const h = overlapHarness(url => {
    const n = (attempts.get(url) || 0) + 1; attempts.set(url, n);
    return url === rawURL(1) && n === 1 ? { status: 429, retryAfter: "60", delay: 100 }
      : { delay: 2000 };
  });
  const requests = Promise.all([1, 2, 3].map(n => rawRequest(h, n)));
  await h.finish(requests);
  assert.equal(h.calls.length, 4);
  assert.deepEqual(h.calls.map(c => c.at - 1_000_000), [0, 60000, 60400, 62000]);
  assert.equal(h.peak.openf1, 2);
  assert.equal(h.timers.size, 0);
});

for (const delay of [100, 2000]) test(`four-driver dependent telemetry graph with ${delay} ms bodies preserves inputs and bounded pacing`, async () => {
  const t0 = Date.parse("2026-09-20T11:00:00Z");
  const h = overlapHarness(url => {
    const endpoint = new URL(url).pathname;
    const rows = endpoint.endsWith("/laps")
      ? [1, 4, 16, 44].map(driver_number => ({ driver_number, lap_number: 4, lap_duration: 90, date_start: new Date(t0).toISOString(), is_pit_out_lap: false }))
      : endpoint.endsWith("/car_data") ? Array.from({ length: 4 }, (_, i) => ({ date: new Date(t0 + i * 270).toISOString(),
        speed: 250, throttle: 100, brake: 0, n_gear: 8, rpm: 10000, drs: 12 }))
      : endpoint.endsWith("/location") ? Array.from({ length: 4 }, (_, i) => ({ date: new Date(t0 + i * 270).toISOString(), x: 100 + i, y: 200 + i })) : [];
    return { delay, data: rows };
  });
  h.context.DataTelemetryView = { create: () => ({}) };
  for (const name of ["core/mat4", "data/telemetry-model", "data/telemetry"]) {
    let source = await readFile(new URL(`../../js/${name}.js`, import.meta.url), "utf8");
    if (name === "data/telemetry") source = source.replace("return { loadTelemetry, closeTelemPopup,",
      "return { loadTelemetry, closeTelemPopup, fetchDriverTel,");
    vm.runInContext(source, h.context, { filename: absSrc(`js/${name}.js`) });
  }
  const controller = vm.runInContext("DataTelemetry.create({})", h.context);
  const values = await h.finish(Promise.all([1, 4, 16, 44].map((num, i) => controller.fetchDriverTel(123, { num }, i === 0))));
  // #13720: one session-wide /laps for all four lanes (was one per driver: 14 calls).
  const laps = h.calls.filter(c => new URL(c.url).pathname.endsWith("/laps"));
  assert.equal(laps.length, 1, "four lanes share one /laps request");
  assert.equal(new URL(laps[0].url).searchParams.get("driver_number"), null);
  assert.equal(h.calls.length, 11);
  assert.ok(values.every(value => value.car.length === 4 && value.loc.length === 4));
  for (const num of [1, 4, 16, 44]) {
    const driver = h.calls.filter(c => new URL(c.url).searchParams.get("driver_number") === String(num));
    assert.ok(driver.length >= 2 && driver.every(c => c.at >= laps[0].at + delay), "lap metadata settles before its dependent time-window requests start");
  }
  assert.equal(h.now - 1_000_000, delay === 100 ? 4100 : 12400,   // #13720: 5300 / 14400 with a /laps per lane
    "fast bodies stay pacing-bound; slow bodies overlap within the two-request cap");
  assert.equal(h.peak.openf1, delay === 100 ? 1 : 2);
  assert.equal(h.timers.size, 0);
});

test("cancel during OpenF1 pacing releases work without erasing the actual minute budget", async () => {
  const h = pacedHarness();
  const openf1 = (n) => h.api.request("https://api.openf1.org/v1/laps?session_key=" + n, 0, { cache: false });
  for (let i = 0; i < 28; i++) {
    const p = openf1(i); await h.flush(); if (i) await h.advance(400); await p;
  }
  const cancelled = openf1(28).catch((e) => e);
  await h.flush();
  assert.equal(h.calls.length, 28);
  assert.equal([...h.timers.values()][0].at - h.calls.at(-1).at, 49250);

  // Provider separation also matters before cancellation: a standings fetch
  // does not spend OpenF1 quota and must not wait for it.
  await h.api.request("https://api.jolpi.ca/ergast/f1/2026.json", 0, { cache: false });
  assert.equal(h.calls.length, 29);
  assert.equal(h.api.cancelAll(), 0, "the blocked request has no fetch controller yet");
  await h.flush();
  assert.equal(h.timers.size, 0, "the obsolete pacing timer is reclaimed immediately");
  assert.equal((await cancelled).cancelled, true);

  let done = false;
  const fresh = openf1(29).then(() => { done = true; });
  await h.flush();
  await h.advance(49249);
  assert.equal(done, false, "closing the hub cannot reset the server's quota window");
  assert.equal(h.calls.length, 29);
  await h.advance(1); await fresh;
  assert.equal(h.calls.length, 30);
  assert.equal(h.calls.at(-1).at - h.calls[0].at, 60050);
  const next = openf1(30); await h.flush(); await h.advance(400); await next;
  assert.equal(h.calls.length, 31, "cancelled reservations did not consume extra quota");
});

test("cancel during retry backoff rejects promptly and never retries", async () => {
  const h = pacedHarness(429);
  const p = h.api.request("https://api.openf1.org/v1/laps", 0, { cache: false }).catch((e) => e);
  await h.flush();
  assert.equal(h.timers.size, 1);
  h.api.cancelAll(); await h.flush();
  assert.equal(h.timers.size, 0);
  assert.equal((await p).cancelled, true);
  await h.advance(10000);
  assert.equal(h.calls.length, 1);
});

test("a response stuck after headers is abortable and releases the shared queue on close", async () => {
  const calls = [];
  const context = vm.createContext({
    fetch(url, init) {
      calls.push({ url, signal: init.signal });
      return Promise.resolve({ ok: true, json: () => calls.length === 1
        ? new Promise(() => {}) : Promise.resolve([{ rainfall: 4 }]) });
    },
    AbortController, Date, setTimeout, clearTimeout,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const api = context.__api;
  const first = api.weather(1, 0).catch((e) => e);
  const queued = api.weather(2, 0).catch((e) => e);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1, "body reading occupies the queue slot");
  assert.equal(api.cancelAll(), 1, "a controller remains live through body parsing");
  const [a, b] = await Promise.all([first, queued]);
  assert.equal(a.cancelled, true);
  assert.equal(b.cancelled, true);
  assert.equal(calls.length, 1);
  const recovered = await api.weather(3, 0);
  assert.equal(recovered.rainfall, 4, "a new request can start after the aborted body");
});

test("a response body that ignores abort is still bounded by the full-attempt timeout", async () => {
  let deadline = null, calls = 0;
  const context = vm.createContext({
    fetch() {
      calls++;
      return Promise.resolve({ ok: true, json: () => calls === 1
        ? new Promise(() => {}) : Promise.resolve([{ rainfall: 7 }]) });
    },
    AbortController, Date,
    setTimeout(fn, ms) { if (ms === 15000) { deadline = fn; return 1; } return setTimeout(fn, ms); },
    clearTimeout(id) { if (id !== 1) clearTimeout(id); },
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const first = context.__api.weather(1, 0).catch((e) => e);
  await new Promise((r) => setImmediate(r));
  deadline();
  const err = await first;
  assert.equal(err.message, "Request timed out for https://api.openf1.org/v1/weather?session_key=1");
  assert.equal(err.cancelled, undefined, "deadline remains a fetch failure, eligible for stale fallback");
  const recovered = await context.__api.weather(2, 0);
  assert.equal(recovered.rainfall, 7);
});

test("Data Hub, LIVE, and telemetry keep failed state distinct from a valid empty response", async () => {
  assert.match(hubSource, /status:\s*node[^\n]+dh-empty[^\n]+\?\s*"empty"\s*:\s*"ready"/);
  assert.match(hubSource, /status:\s*"failed",\s*error:\s*err/);
  const liveSource = await readFile(new URL("../../js/data/live.js", import.meta.url), "utf8");
  const telemetrySource = await readFile(new URL("../../js/data/telemetry.js", import.meta.url), "utf8");
  assert.match(liveSource, /failed\.length === batch\.length/);
  assert.match(liveSource, /data-state", hadData \? "stale" : "failed"/);
  assert.match(telemetrySource, /Couldn't load telemetry drivers/);
  assert.doesNotMatch(telemetrySource, /F1API\.sessionDrivers\([^)]*\)\.catch\(function \(\) \{ return null; \}\)/);
  assert.match(telemetrySource, /F1API\.carData\([\s\S]{0,180}F1API\.locationData/);
});

// 429 fixture: `retryAfter` is the header value; timers are collected so the
// backoff sleep is observable instead of slept.
function retryHarness(retryAfter) {
  const timers = [];
  let calls = 0, now = 1_000_000;
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    fetch: async () => {
      calls++;
      return { ok: false, status: 429, headers: { get: (k) => (/retry-after/i.test(k) ? retryAfter : null) }, text: async () => "" };
    },
    AbortController,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date: Clock,
    setTimeout(fn, ms) { if (ms === 15000) return 0; timers.push({ fn: () => { now += ms; fn(); }, ms }); return timers.length; }, clearTimeout() {},   // skip the fetch deadline
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  return { api: context.__api, timers, calls: () => calls, settle };
}

test("#11563 S4.4-6: a 429 with no readable Retry-After pauses the lane, so the next request waits", async () => {
  const h = retryHarness(null);
  const errors = [];
  h.api.weather(7, 0).catch((e) => { errors.push(e); });
  await h.settle();
  assert.equal(h.calls(), 1);
  h.api.weather(9, 0).catch((e) => { errors.push(e); });
  await h.settle();
  while (h.timers.length && h.timers.some((t) => t.ms < 1000)) {   // the 400 ms pacing gap
    const i = h.timers.findIndex((t) => t.ms < 1000);
    h.timers.splice(i, 1)[0].fn(); await h.settle();
  }
  assert.equal(h.calls(), 1, "the second request does not fire into the 429 window");
  assert.ok(h.timers.filter((t) => t.ms >= 9000).length >= 2, "both the retry and the next request sleep out the default pause");
  assert.equal(errors.length, 0, "both requests are parked on their timers, not rejected");
});

test("Retry-After is honoured as sent up to 90 s; longer than that fails fast on the first 429", async () => {
  // 60 s (the value OpenF1 commonly sends) used to be clamped to 25 s, so both
  // retries fired INSIDE the window — three 429s for one answer.
  const sixty = retryHarness("60");
  let parkedErr = null;
  sixty.api.weather(7, 0).catch((e) => { parkedErr = e; });   // parked on a fake timer that never fires
  await sixty.settle();
  assert.equal(sixty.timers.length, 1, "one backoff sleep is scheduled");
  assert.equal(sixty.timers[0].ms, 60000, "the sleep is the server's 60 s, not the 25 s cap");
  sixty.timers.shift().fn();
  await sixty.settle();
  while (sixty.timers.length && sixty.timers[0].ms < 1000) { sixty.timers.shift().fn(); await sixty.settle(); }   // the 400 ms pacing gap
  assert.equal(sixty.calls(), 2, "the retry fired after the full window");
  assert.equal(sixty.timers.length && sixty.timers[0].ms, 60000, "the second backoff honours the header too");
  assert.equal(parkedErr, null, "the parked request never rejected while its backoff timer was pending");

  // Past the ceiling nothing is retried: one request, the existing error shape.
  const twoMin = retryHarness("120");
  const err = await twoMin.api.weather(8, 0).catch((e) => e);
  assert.equal(twoMin.calls(), 1, "no retry against a 120 s ask");
  assert.equal(twoMin.timers.length, 0, "no backoff timer either");
  assert.equal(err.status, 429);
  assert.equal(err.message, "HTTP 429 for https://api.openf1.org/v1/weather?session_key=8");
  assert.equal(err.retryAfterMs, 120000, "the server's ask is reported uncapped");
});

test("the quota purge evicts telemetry bodies largest-first before any small schedule/standings entry", async () => {
  // purgeOldestCache(16) by timestamp alone: fourteen small fresh entries plus
  // four huge car_data/location laps stamped NEWEST → the old order evicted
  // every small entry and kept two of the multi-KB laps that caused the quota
  // error in the first place.
  const now = Date.now();
  const store = new Map();
  const entry = (t, data) => JSON.stringify({ t, data });
  const smallKeys = [];
  for (let i = 0; i < 14; i++) {
    const k = "apex26.api.https://api.jolpi.ca/ergast/f1/2026/" + (i % 2 ? "driverstandings" : "schedule") + i + ".json";
    smallKeys.push(k);
    store.set(k, entry(now - (14 - i) * 3_600_000, { i }));   // i=13 is the freshest
  }
  const big = "x".repeat(40_000);
  const telemKeys = [
    "apex26.api.https://api.openf1.org/v1/car_data?session_key=1&driver_number=1&date%3E=a&date%3C=b",
    "apex26.api.https://api.openf1.org/v1/location?session_key=1&driver_number=1&date%3E=a&date%3C=b",
    "apex26.api.https://api.openf1.org/v1/car_data?session_key=2&driver_number=4&date%3E=a&date%3C=b",
    "apex26.api.https://api.openf1.org/v1/location?session_key=2&driver_number=4&date%3E=a&date%3C=b",
  ];
  telemKeys.forEach((k, i) => store.set(k, entry(now - 60_000 * (i + 1), big + i)));
  let quotaThrows = 1;
  const context = vm.createContext({
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [{ rainfall: 1 }] }),
    AbortController,
    localStorage: {
      get length() { return store.size; },
      key: (i) => [...store.keys()][i] ?? null,
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem(k, v) { if (quotaThrows-- > 0) throw new Error("QuotaExceededError"); store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
    Date, setTimeout, clearTimeout,
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  await context.__api.weather(9, 60_000);

  for (const k of telemKeys) assert.equal(store.has(k), false, "telemetry body survived the purge: " + k);
  assert.equal(store.has(smallKeys[13]), true, "the freshest schedule entry must survive");
  assert.equal(store.has(smallKeys[12]), true, "the second-freshest standings entry must survive");
  assert.equal(store.has("apex26.api.https://api.openf1.org/v1/weather?session_key=9"), true, "the new entry landed after the purge");
});

test("hunt fixes: OpenF1 is held under 30 req/min, cancelled rounds never reach the picker, the default is a round that has started", async () => {
  const { readFileSync } = await import("node:fs");
  const api = apiSource;
  assert.match(api, /const OPENF1_PER_MIN = 28/);
  assert.match(api, /if \(_of1Recent\.length >= OPENF1_PER_MIN\) wait = Math\.max\(wait, _of1Recent\[0\] \+ 60000 - now \+ 50\);/);
  assert.match(api, /out\.cancelled = m\.is_cancelled === true;/);
  assert.match(api, /return m\.meetingKey !== null && !m\.cancelled;/);
  const hub = readFileSync(new URL("../../js/data/session-select.js", import.meta.url), "utf8");
  assert.match(hub, /started\.length \? started\[started\.length - 1\] : ms\[0\]/, "never December's unrun Abu Dhabi by default");
});

// THE DATA HUB'S CACHE MUST NOT COST THE GAME ITS SAVES. localStorage is one
// ~5 MiB quota per origin (MDN: Storage quotas and eviction criteria); a
// multi-MB /position body filled it and every career/settings/ghost write
// after it failed. Oversized bodies are not cached, and a full quota drops the
// disposable apex26.api.* cache so the save can land.
async function quotaCtx() {
  const { readFile } = await import("node:fs/promises");
  const vmm = await import("node:vm");
  const QUOTA = 5 * 1024 * 1024;
  const m = new Map();
  const used = () => { let n = 0; for (const [k, v] of m) n += k.length + v.length; return n; };
  const localStorage = {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { v = String(v); const prev = m.has(k) ? k.length + m.get(k).length : 0;
      if (used() - prev + k.length + v.length > QUOTA) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
      m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
  };
  const big = "x".repeat(4_900_000);
  const fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [{ driver_number: 1, position: 1, pad: big }] });
  const Log = { warn() {}, info() {}, debug() {}, error() {} };
  const ctx = vmm.createContext({ localStorage, Log, fetch, setTimeout, clearTimeout, AbortController, SaveMigrate: {} });
  for (const f of ["js/core/store.js", "js/data/api-transport.js", "js/data/api.js"]) vmm.runInContext(await readFile(f, "utf8"), ctx, { filename: f });
  return { ctx, m, run: (src) => vmm.runInContext(src, ctx) };
}

test("a multi-MB data-hub body is not cached, so the next save stays durable", async () => {
  const { m, run } = await quotaCtx();
  await run("F1API.sessionPositions(9999)");
  assert.equal([...m.keys()].filter((k) => k.startsWith("apex26.api.")).length, 0);
  const r = run("GameStore.store.write('career', {money: 2e6, blob: 'y'.repeat(400000)})");
  assert.equal(r.durable, true);
});

test("a full quota drops the disposable api cache and the save lands", async () => {
  const { m, run } = await quotaCtx();
  m.set("apex26.api.https://api.openf1.org/v1/position", "z".repeat(5_000_000));
  const r = run("GameStore.store.write('career', {money: 3e6, blob: 'y'.repeat(400000)})");
  assert.equal(r.durable, true);
  assert.equal([...m.keys()].filter((k) => k.startsWith("apex26.api.")).length, 0);
  assert.equal(run("GameStore.store.rawSet('apex26.x', 'y'.repeat(300000))"), true);
});

test("a quota full of real-race scripts is freed too, and the career save lands", async () => {
  const { m, run } = await quotaCtx();
  m.set("apex26.career", JSON.stringify({ money: 1 }));
  for (let i = 0; i < 115; i++) m.set("apex26.realrace.v1." + (9000 + i), "s".repeat(45_000));
  m.set("apex26.realrace.lru", "[]");
  const r = run("GameStore.store.write('settings', {blob: 'y'.repeat(300000)})");
  assert.equal(r.durable, true);
  assert.equal([...m.keys()].filter((k) => k.startsWith("apex26.realrace.")).length, 0);
  assert.equal(m.get("apex26.career"), JSON.stringify({ money: 1 }), "only disposable keys are dropped");
});


test("pit duration prefers OpenF1 lane_duration and accepts cached legacy pit_duration", async () => {
  const rows = [{ lane_duration: 22.2, pit_duration: 99 }, { pit_duration: 23.4 },
    { lane_duration: null, pit_duration: 24.5 }, { lane_duration: 0, pit_duration: 30 }];
  const context = vm.createContext({ fetch: async () => ({ ok: true, status: 200,
    headers: { get: () => null }, json: async () => rows, text: async () => JSON.stringify(rows) }),
    AbortController, Date, setTimeout, clearTimeout });
  seedLog(context);
  const api = vm.runInContext(apiSource + ";F1API", context);
  const pits = await api.pits(1);
  assert.deepEqual(Array.from(pits, (p) => p.duration), [22.2, 23.4, 24.5, 0]);
});

test("placeLabel remaps a moved venue's OpenF1 meeting country", () => {
  const context = vm.createContext({ Date, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, json: async () => [] }) });
  seedLog(context);
  vm.runInContext(apiSource, context);
  const api = vm.runInContext("F1API", context);
  assert.equal(api.placeLabel("Kuala Lumpur", "Bahrain"), "Kuala Lumpur, Malaysia");
  assert.equal(api.placeLabel("Kuala Lumpur", "Bahrain", " · "), "Kuala Lumpur · Malaysia");
  assert.equal(api.placeLabel("Sakhir", "Bahrain"), "Sakhir, Bahrain");
  assert.equal(api.placeLabel("Baku", "Azerbaijan"), "Baku, Azerbaijan");
  assert.equal(api.placeLabel("", "Bahrain"), "Bahrain");
});

test("carData drops rows with unparseable dates (same rule as locationData)", async () => {
  const rows = [
    { date: "2026-07-26T14:00:00.000Z", speed: 280, throttle: 100, brake: 0, n_gear: 8, rpm: 10000, drs: 0 },
    { date: "not-a-date", speed: 50, throttle: 0, brake: 100, n_gear: 1, rpm: 2000, drs: 0 },
    { date: "2026-07-26T14:00:01.000Z", speed: 290, throttle: 100, brake: 0, n_gear: 8, rpm: 10500, drs: 0 },
  ];
  const locRows = rows.map((r) => ({ date: r.date, x: 10, y: 20 }));
  let path = "";
  const context = vm.createContext({
    fetch: async (url) => {
      path = String(url);
      const body = /\/location\?/.test(path) ? locRows : rows;
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => body, text: async () => JSON.stringify(body) };
    },
    AbortController, localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date, setTimeout, clearTimeout,
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context);
  const car = await context.api.carData(1, 44, "2026-07-26T14:00:00.000Z", "2026-07-26T14:00:02.000Z");
  // Behaviour pin (avoid source-text match pins): windowed filters must use the
  // same percent-encoding as deltaUrl so proxies cannot truncate the range.
  assert.ok(path.includes("date%3E=" + encodeURIComponent("2026-07-26T14:00:00.000Z")),
    "windowed start filter matches deltaUrl encoding: " + path);
  assert.ok(path.includes("date%3C=" + encodeURIComponent("2026-07-26T14:00:02.000Z")),
    "windowed end filter is percent-encoded too: " + path);
  assert.equal(/date>=|date<=/.test(path), false, "bare >/< must not appear in the OpenF1 URL");
  const loc = await context.api.locationData(1, 44, "2026-07-26T14:00:00.000Z", "2026-07-26T14:00:02.000Z");
  assert.equal(car.length, 2, "bad date row must be dropped");
  assert.equal(car[0].t, 0);
  assert.ok(Math.abs(car[1].t - 1) < 1e-9, "second sample is 1 s after the first, got " + car[1].t);
  assert.equal(car[0].speed, 280);
  assert.equal(car[1].speed, 290);
  assert.ok(car.every((c) => c.date > 0), "no sentinel date:0");
  assert.equal(loc.length, 2, "locationData already dropped the bad date");
});

test("telemetry and locations sort valid timestamps and keep the first valid duplicate", async () => {
  const at = (s) => new Date(Date.parse("2026-07-26T14:00:00Z") + s * 1000).toISOString();
  const rows = [{ date: at(2), speed: 72, x: 30, y: 40 }, { date: "bad", speed: 999, x: 1, y: 2 },
    { date: at(0), speed: 36, x: 10, y: 20 }, { date: at(1), speed: 54, x: 20, y: 30 },
    { date: at(1), speed: 999, x: 999, y: 999 }];
  const context = vm.createContext({ fetch: async () => ({ ok: true, status: 200,
    headers: { get: () => null }, json: async () => rows }), AbortController, Date, setTimeout, clearTimeout });
  seedLog(context);
  const api = vm.runInContext(apiSource + ";F1API", context);
  const car = await api.carData(1, 44), loc = await api.locationData(1, 44);
  assert.deepEqual(Array.from(car, (r) => r.t), [0, 1, 2]);
  assert.deepEqual(Array.from(car, (r) => r.speed), [36, 54, 72]);
  assert.deepEqual(Array.from(loc, (r) => r.x), [10, 20, 30]);
  let distance = 0;
  for (let i = 1; i < car.length; i++) distance += car[i].speed / 3.6 * (car[i].t - car[i - 1].t);
  assert.equal(distance, 35, "integration advances along the sorted clock");
});

test("export gather waits 90 s when fastestLap returns HTTP 429", async () => {
  const exportSrc = await readFile(new URL("../../js/data/export.js", import.meta.url), "utf8");
  const sleeps = [];
  const logs = [];
  let lapCalls = 0;
  const context = vm.createContext({
    Date, setTimeout: (fn, ms) => { sleeps.push(ms); queueMicrotask(fn); return sleeps.length; },
    clearTimeout() {},
    TextEncoder, Uint8Array, Uint32Array, Math, JSON, Promise, Object, Array, String, Number, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    F1API: {
      meetings: async () => [{ meetingKey: 1, circuit: "Monza", country: "Italy", name: "Italian Grand Prix" }],
      sessionsForMeeting: async () => [{ sessionKey: 9, name: "Qualifying" }],
      sessionDrivers: async () => [{ num: 16, code: "LEC" }],
      fastestLap: async () => {
        lapCalls++;
        if (lapCalls === 1) {
          const e = new Error("HTTP 429 for https://api.openf1.org/v1/laps");
          e.status = 429;
          throw e;
        }
        return { dateStart: "2026-07-26T14:00:00.000Z", lapDuration: 80 };
      },
      locationData: async () => {
        const pts = [];
        // This successful candidate covers its declared 80 s lap, including both boundaries.
        for (let i = 0; i < 40; i++) pts.push({ x: i, y: i * 2, date: Date.parse("2026-07-26T14:00:00.000Z") + i * 80000 / 39 });
        return pts;
      },
    },
  });
  vm.runInContext(exportSrc + ";globalThis.DataExport=DataExport", context);
  const { gatherStartLines } = context.DataExport.create({
    el: () => ({}), clear() {}, isOpen: () => true,
  });
  const out = await gatherStartLines(2026, (m) => logs.push(m));
  assert.ok(logs.some((m) => /rate limited/.test(m)), "outer 429 path must log the wait: " + logs.join(" | "));
  assert.ok(sleeps.includes(90000), "must sleep 90 s before retry, sleeps=" + sleeps.join(","));
  assert.ok(lapCalls >= 2, "meeting retried after the wait");
  assert.ok(out.circuits.Monza, "circuit captured after the rate-limit retry");
});

test("meetings(null) uses the clock season, never ?year=null", async () => {
  let path = "";
  const context = vm.createContext({
    fetch: async (url) => {
      path = String(url);
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => [], text: async () => "[]" };
    },
    AbortController, localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    Date, setTimeout, clearTimeout, encodeURIComponent,
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context);
  await context.api.meetings(null);
  assert.match(path, /\/meetings\?year=\d{4}$/);
  assert.doesNotMatch(path, /year=null/);
  await context.api.meetings(undefined);
  assert.match(path, /\/meetings\?year=\d{4}$/);
  // #11523 H1: seasonOf, as its siblings: not ?year=NaN or ?year=abc.
  const clock = String(new Date().getFullYear());
  for (const bad of ["abc", NaN, "", 1949]) {
    await context.api.meetings(bad);
    assert.equal(path, "https://api.openf1.org/v1/meetings?year=" + clock, "meetings(" + String(bad) + ") asks the clock season");
  }
  await context.api.meetings("2024");
  assert.match(path, /year=2024$/);
});

test("#11523 H3 / #12554 K1: the transport exports only what api.js reads, and F1API re-exports none of its cache internals", () => {
  const context = vm.createContext({ AbortController, localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} }, Date, setTimeout, clearTimeout });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  assert.deepEqual(Object.keys(context.__transport).sort(), ["cancelAll", "forget", "request", "staleMark", "staleSince"]);
  assert.equal(typeof context.api.isoMicros, "function", "isoMicros is the shared export LIVE reads");
});

test("export Download: the ZIP holds the JSON then one map per circuit, with CRC-32s and a central directory that match", async () => {
  // makeZip / crc32 are private to DataExport.create, so this drives the real
  // path: Gather (mocked F1API) → Download → the Blob handed to createObjectURL.
  const { crc32 } = await import("node:zlib");
  const exportSrc = await readFile(new URL("../../js/data/export.js", import.meta.url), "utf8");
  class El {
    constructor(tag, cls, text) {
      this.tagName = String(tag).toUpperCase(); this.className = cls || ""; this.textContent = text || "";
      this.children = []; this.attrs = {}; this.on = {}; this.disabled = false;
      const set = new Set(this.className.split(" ").filter(Boolean));
      this.classList = { toggle: (c, v) => (v ? set.add(c) : set.delete(c)), contains: (c) => set.has(c) };
    }
    appendChild(c) { this.children.push(c); return c; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(t, fn) { this.on[t] = fn; }
    click() { if (this.on.click) this.on.click(); }
    remove() {}
  }
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const noop2d = new Proxy({}, { get: () => () => {}, set: () => true });
  let zipBlob = null;
  const context = vm.createContext({
    Date, setTimeout: (fn) => { queueMicrotask(fn); return 1; }, clearTimeout() {},
    TextEncoder, Uint8Array, Uint32Array, Math, JSON, Promise, Object, Array, String, Number, isFinite, Blob,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    URL: { createObjectURL: (b) => { zipBlob = b; return "blob:zip"; }, revokeObjectURL() {} },
    document: {
      body: { appendChild() {} },
      createElement: (tag) => tag === "canvas"
        ? { width: 0, height: 0, getContext: () => noop2d, toBlob: (cb) => cb(new Blob([PNG])) }
        : new El(tag),
    },
    F1API: {
      meetings: async () => [{ meetingKey: 1, circuit: "Monza" }, { meetingKey: 2, circuit: "Marina Bay" }],
      sessionsForMeeting: async () => [{ sessionKey: 9, name: "Qualifying" }],
      sessionDrivers: async () => [{ num: 16, code: "LEC" }],
      fastestLap: async () => ({ dateStart: "2026-07-26T14:00:00.000Z", lapDuration: 80 }),
      // ZIP coverage needs complete candidate laps; epoch-zero dates are outside this lap.
      locationData: async () => Array.from({ length: 40 }, (_, i) => ({
        x: i, y: i * 2, date: Date.parse("2026-07-26T14:00:00.000Z") + i * 80000 / 39
      })),
    },
  });
  // export.js saves through DataTabUtils.saveBlob (js/data/tab-utils.js)
  seedNativeDownload(context);
  vm.runInContext(await readFile(new URL("../../js/data/tab-utils.js", import.meta.url), "utf8") + ";globalThis.DataTabUtils=DataTabUtils", context, { filename: absSrc("js/data/tab-utils.js") });
  vm.runInContext(exportSrc + ";globalThis.DataExport=DataExport", context);
  const wrap = await context.DataExport.create({ el: (t, c, x) => new El(t, c, x), clear() {}, isOpen: () => true }).loadExport();
  const [gather, download] = wrap.children.find((c) => c.className === "dh-export-row").children;
  const settle = async (done) => { for (let i = 0; i < 5000 && !done(); i++) await new Promise((r) => setImmediate(r)); };
  // The gathered year is the default (first) year pill, read from the realm's clock: the expected file
  // name follows that same value, so the test holds across a New Year (#13198).
  const year = context.DataTabUtils.openf1Years()[0];
  gather.click();
  await settle(() => !download.disabled);
  assert.equal(download.disabled, false, "gather finished and unlocked Download");
  download.click();
  await settle(() => zipBlob);
  assert.ok(zipBlob, "Download produced a ZIP blob");
  assert.equal(zipBlob.type, "application/zip");
  const z = Buffer.from(await zipBlob.arrayBuffer());
  // Local entries, in order.
  const local = [];
  for (let o = 0; z.readUInt32LE(o) === 0x04034b50;) {
    const n = z.readUInt16LE(o + 26), sz = z.readUInt32LE(o + 22);
    const name = z.toString("utf8", o + 30, o + 30 + n), data = z.subarray(o + 30 + n, o + 30 + n + sz);
    assert.equal(z.readUInt32LE(o + 18), sz, `${name}: stored, so compressed size = size`);
    assert.equal(z.readUInt32LE(o + 14), crc32(data), `${name}: local CRC-32`);
    local.push({ name, offset: o, data });
    o += 30 + n + sz;
  }
  assert.deepEqual(local.map((e) => e.name), [`startlines-${year}.json`, "img/Monza.png", "img/Marina_Bay.png"],
    "JSON first, then one map per circuit in gather order (safeName applied)");
  const json = JSON.parse(local[0].data.toString("utf8"));
  assert.equal(json.year, year);
  assert.deepEqual(Object.keys(json.circuits), ["Monza", "Marina Bay"]);
  assert.deepEqual([...local[1].data], [...PNG]);
  // End of central directory → central entries agree with the local ones.
  const eocd = z.length - 22;
  assert.equal(z.readUInt32LE(eocd), 0x06054b50);
  assert.equal(z.readUInt16LE(eocd + 10), local.length);
  let c = z.readUInt32LE(eocd + 16);
  assert.equal(c + z.readUInt32LE(eocd + 12), eocd, "central directory ends at the EOCD record");
  for (const e of local) {
    assert.equal(z.readUInt32LE(c), 0x02014b50);
    const n = z.readUInt16LE(c + 28);
    assert.equal(z.toString("utf8", c + 46, c + 46 + n), e.name);
    assert.equal(z.readUInt32LE(c + 16), crc32(e.data), `${e.name}: central CRC-32`);
    assert.equal(z.readUInt32LE(c + 42), e.offset, `${e.name}: central offset points at its local header`);
    c += 46 + n;
  }
});

// Scripted fetch: `routes` maps a URL substring to a response spec (or a
// function returning one); the clock is owned so TTL and stale-copy age are exact.
function routeHarness(routes, { store = new Map(), start = Date.parse("2026-10-15T12:00:00Z") } = {}) {
  let now = start;
  const calls = [];
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const context = vm.createContext({
    fetch: async (url) => {
      calls.push(String(url));
      const key = Object.keys(routes).find((k) => String(url).includes(k));
      let spec = key ? routes[key] : { status: 200, body: [] };
      if (typeof spec === "function") spec = spec();
      if (spec === "offline") throw new TypeError("Failed to fetch");
      const text = typeof spec.body === "string" ? spec.body : JSON.stringify(spec.body);
      return { ok: spec.status >= 200 && spec.status < 300, status: spec.status,
        headers: { get: () => null }, json: async () => JSON.parse(text), text: async () => text };
    },
    AbortController,
    localStorage: makeStorage(store),
    Date: FakeDate, setTimeout: (f) => setImmediate(f), clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context);
  return { api: context.__api, context, calls, store, tick: (ms) => { now += ms; }, now: () => now };
}

const NO_RESULTS = { status: 404, body: { detail: "No results found." } };

// #2185: OpenF1 answers "no data yet" with HTTP 404 {"detail":"No results found."}
// (measured 2026-10-15: session_result?session_key=11392, pit?session_key=9934).
test("#2185 an OpenF1 404 'No results found.' resolves [] and is cached; any other 404 rejects", async () => {
  const h = routeHarness({ "/session_result": NO_RESULTS, "/pit?": NO_RESULTS,
    "/laps?": NO_RESULTS, "/weather?": { status: 404, body: { detail: "Not Found" } } });
  assert.deepEqual([...await h.api.sessionResult(11392, 60e3)], []);
  assert.deepEqual([...await h.api.request("https://api.openf1.org/v1/pit?session_key=9934", 60e3)], []);
  assert.equal(await h.api.fastestLap(9934, 1), null, "no laps → the no-lap branch, not a rejection");
  const before = h.calls.length;
  await h.api.sessionResult(11392, 60e3);
  assert.equal(h.calls.length, before, "the empty answer is cached under the normal TTL");
  await assert.rejects(h.api.weather(7, 60e3), (e) => e.status === 404);
});

test("RESULTS retains the classification offline when both disk writes hit quota", async () => {
  const routes = { "/session_result": { status: 200, body: [{ position: 1, driver_number: 4 }] } };
  const h = routeHarness(routes);
  const disk = makeStorageFaults({ quotaBytes: 0 });
  h.context.localStorage = disk.storage;
  const written = h.now();
  assert.equal((await h.api.sessionResult(11392, 60000))[0].num, 4);
  assert.equal(disk.events.filter(e => e.fault === "QuotaExceededError").length, 2);
  routes["/session_result"] = "offline";
  h.tick(1000);
  assert.equal((await h.api.sessionResult(11392, 60000))[0].num, 4);
  assert.equal(h.calls.length, 1);
  assert.equal(h.api.staleSince(0), null);
  h.tick(60000);
  assert.equal((await h.api.sessionResult(11392, 60000))[0].num, 4);
  assert.equal(h.calls.length, 2);
  assert.equal(h.api.staleSince(0), written);
});

// #2190 (1): a refetch that fails and serves the localStorage copy reports
// WHEN that copy was written, so the tab footnote cannot say "just now".
test("#2190 a stale-cache serve is reported with the entry's time; a fresh fetch is not", async () => {
  const url = "https://api.openf1.org/v1/weather?session_key=7";
  const store = new Map();
  const h = routeHarness({ "/weather?": "offline" }, { store });
  const written = h.now() - 3 * 3600e3;
  store.set("apex26.api." + url, JSON.stringify({ t: written, data: [{ rainfall: 1 }] }));
  const mark = h.api.staleMark();
  assert.equal((await h.api.request(url, 60e3)).length, 1, "the offline copy is served");
  assert.equal(h.api.staleSince(mark), written);
  const mark2 = h.api.staleMark();
  const g = routeHarness({ "/weather?": { status: 200, body: [{ rainfall: 0 }] } });
  await g.api.request(url, 60e3);
  assert.equal(h.api.staleSince(mark2), null, "nothing stale since the second mark");
  assert.equal(g.api.staleSince(0), null, "a network answer is never stale");
});

// #2190 (2): a body over CACHE_MAX_CHARS stays out of localStorage but is held
// in a small in-memory LRU, so the next request inside its TTL is not refetched,
// and an older small disk entry no longer stands in for it.
test("#2190 an oversize body is served from memory within its TTL and replaces the disk copy", async () => {
  const url = "https://api.openf1.org/v1/position?session_key=9999";
  const big = Array.from({ length: 6000 }, (_, i) => ({ driver_number: 1, position: 1, date: "2026-10-04T12:00:" + String(i).padStart(6, "0") }));
  const store = new Map();
  let offline = false;
  const h = routeHarness({ "/position?": () => offline ? "offline" : { status: 200, body: big } }, { store });
  store.set("apex26.api." + url, JSON.stringify({ t: h.now() - 2 * 3600e3, data: [{ position: 20 }] }));
  const ttl = 60 * 60e3;
  assert.equal((await h.api.request(url, ttl)).length, big.length);
  assert.equal(store.has("apex26.api." + url), false, "the small, older disk entry is dropped");
  const n = h.calls.length;
  assert.equal((await h.api.request(url, ttl)).length, big.length);
  assert.equal(h.calls.length, n, "second request within TTL: no network");
  h.tick(ttl + 1); offline = true;
  assert.equal((await h.api.request(url, ttl)).length, big.length, "stale fallback is the big body, not the old disk one");
  offline = false;
  for (let i = 0; i < 4; i++) await h.api.request("https://api.openf1.org/v1/position?session_key=" + (100 + i), ttl);
  offline = true;
  await assert.rejects(h.api.request(url, ttl), "the LRU holds 4 bodies: the oldest is evicted, not kept forever");
});

for (const headersDelay of [0, 200]) test(`429 headers at ${headersDelay} ms pause pending starts across cancel/reopen`, async () => {
  const h = overlapHarness(url => url === rawURL(1)
    ? { status: 429, retryAfter: "60", delay: null, headersDelay } : { delay: 10 });
  const jobs = [1, 2, 3, 4].map(n => rawRequest(h, n).catch(e => e));
  await h.flush(); await h.advance(1600);
  assert.equal(h.calls.length, 1, "known headers stop even a reservation already sleeping for 400 ms");
  const other = h.api.request("https://api.jolpi.ca/ergast/f1/2026.json", 0, { cache: false });
  await h.flush(); await h.advance(10); await other;
  assert.equal(h.calls.length, 2, "unrelated provider starts while the throttle body is stalled");
  assert.equal(h.api.cancelAll(), 1);
  assert.ok((await Promise.all(jobs)).every(e => e.cancelled));
  assert.equal(h.timers.size, 0, "cancel cleans body deadlines and shared pause waits");
  const fresh = rawRequest(h, 5); await h.flush();
  await h.advance(60000 + headersDelay - (h.now - 1_000_000) - 1);
  assert.equal(h.calls.length, 2, "reopen retains the announced provider window");
  await h.advance(1);
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].at, 1_060_000 + headersDelay);
  await h.advance(10); await fresh;
  assert.equal(h.timers.size, 0);
});

for (const status of [401, 403]) test(`${status} headers retain per-request auth semantics without a permanent provider lock`, async () => {
  const h = overlapHarness(url => url === rawURL(1) ? { status, delay: null, retryAfter: "60" } : { delay: 10 });
  const refused = rawRequest(h, 1).catch(e => e), sibling = rawRequest(h, 2);
  await h.flush(); await h.advance(410); await sibling;
  assert.equal(h.calls.length, 2, "auth refusal does not invent a provider-wide lifetime");
  await h.advance(14590);
  assert.equal((await refused).status, status, "body timeout preserves auth status and never retries");
  const fresh = rawRequest(h, 3); await h.flush(); await h.advance(10); await fresh;
  assert.equal(h.calls.length, 3);
  assert.equal(h.timers.size, 0);
});


test("429 header microtasks interleaved with a waking pacing reservation cannot pass the final start gate", async () => {
  for (let hops = 0; hops < 12; hops++) {
    let headers, known = false, lateStarts = 0;
    const h = overlapHarness(url => {
      if (url === rawURL(1)) return { status: 429, retryAfter: "60", delay: null,
        headersReady: resolve => { headers = resolve; }, headerRead: () => { known = true; } };
      if (known) lateStarts++;
      return { delay: 10 };
    }, ms => {
        if (ms !== 400) return;
        let pending = Promise.resolve();
        for (let i = 0; i < hops; i++) pending = pending.then(() => {});
        pending.then(headers);
      });
    const jobs = [rawRequest(h, 1), rawRequest(h, 2)].map(p => p.catch(e => e));
    await h.flush(); await h.advance(400);
    // Some orders legitimately start before headers are delivered. In every
    // order, once headers publish their window a third start must be blocked.
    assert.equal(known, true);
    assert.equal(lateStarts, 0, `pacing wake must not cross a published throttle, microtask offset ${hops}`);
    const before = h.calls.length;
    const third = rawRequest(h, 3).catch(e => e);
    await h.flush(); await h.advance(800);
    assert.equal(h.calls.length, before, `no start after known throttle, microtask offset ${hops}`);
    h.api.cancelAll();
    assert.ok((await Promise.all([...jobs, third])).every(e => e.cancelled || Array.isArray(e)));
    assert.equal(h.timers.size, 0);
  }
});

test("RACE IT caches bulk positions without serializing them and fresh bypasses that cache", async () => {
  const big = Array.from({ length: 10000 }, (_, i) => ({ driver_number: i % 22 + 1,
    position: i % 22 + 1, date: "2026-10-01T12:00:00.000Z" }));
  const h = routeHarness({ "/position?": { status: 200, body: big } });
  const serialized = [];
  h.context.JSON = { parse: JSON.parse, stringify(value) {
    if (value && Array.isArray(value.data) && value.data.length === big.length) serialized.push(value);
    return JSON.stringify(value);
  } };
  evalRealRace(h.context, ";globalThis.realRace=DataRealRaceFetch");
  const first = await h.context.realRace.fetchRaw(123, false);
  assert.equal(first.positions.length, big.length);
  assert.equal(serialized.length, 0, "the bulk history never reaches JSON.stringify");
  assert.equal(h.store.has("apex26.api.https://api.openf1.org/v1/position?session_key=123"), false);
  const positionCalls = () => h.calls.filter((url) => url.includes("/position?")).length;
  const second = await h.context.realRace.fetchRaw(123, false);
  assert.equal(second.positions, first.positions, "same parsed object reused from memory");
  assert.equal(positionCalls(), 1);
  // Separate provider windows: this test is about cache policy, not quota pacing.
  h.tick(60001);
  await h.context.realRace.fetchRaw(123, true);
  assert.equal(positionCalls(), 2, "explicit refresh still downloads positions");
  assert.equal(serialized.length, 0);
});

// #9468: LIVE's whole-session /position and /intervals snapshots are memory-only,
// so a multi-MB body never reaches JSON.stringify just to be discarded.
test("LIVE whole-session /position and /intervals are cached in memory without serializing", async () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ driver_number: i % 22 + 1, position: i % 22 + 1,
    gap_to_leader: i % 22, date: "2026-10-15T11:" + String(i % 60).padStart(2, "0") + ":00.000Z" }));
  const h = routeHarness({ "/position?": { status: 200, body: rows(3000) }, "/intervals?": { status: 200, body: rows(3000) } });
  const serialized = [];
  h.context.JSON = { parse: JSON.parse, stringify(value) {
    if (value && Object.prototype.hasOwnProperty.call(value, "data")) serialized.push(value);
    return JSON.stringify(value);
  } };
  const first = [await h.api.sessionPositions(4242), await h.api.sessionIntervals(4242)];
  assert.equal(serialized.length, 0, "no cache payload is stringified");
  assert.equal([...h.store.keys()].filter((k) => k.startsWith("apex26.api.")).length, 0, "nothing lands on disk");
  const second = [await h.api.sessionPositions(4242), await h.api.sessionIntervals(4242)];
  assert.equal(h.calls.length, 2, "the second read is served from memory");
  assert.deepEqual(second.map((s) => s.cursor), first.map((s) => s.cursor));
});

test("memory-only cache retains stale fallback, auth refusal, LRU and explicit invalidation", async () => {
  const url = "https://api.openf1.org/v1/position?session_key=7";
  const key = "apex26.api." + url, policy = { cache: "memory" }, ttl = 1000;
  let reply = { status: 200, body: [{ position: 1 }] };
  const h = routeHarness({ "/position?": () => reply });
  h.store.set(key, JSON.stringify({ t: h.now() - ttl - 1, data: [{ position: 20 }] }));
  const first = await h.api.request(url, ttl, policy);
  assert.equal(h.store.has(key), false, "successful memory write removes older disk copy");
  assert.equal(await h.api.request(url, ttl, policy), first);
  h.tick(ttl + 1); reply = "offline";
  const mark = h.api.staleMark();
  assert.equal(await h.api.request(url, ttl, policy), first);
  assert.notEqual(h.api.staleSince(mark), null);
  reply = { status: 403, body: { detail: "forbidden" } };
  await assert.rejects(h.api.request(url, ttl, policy), (e) => e.status === 403);
  reply = { status: 200, body: [{ position: 2 }] };
  for (let i = 0; i < 4; i++) await h.api.request(url + i, ttl, policy);
  reply = "offline";
  await assert.rejects(h.api.request(url, ttl, policy), "oldest memory entry was evicted");
  assert.equal(h.api.forget, undefined, "F1API.forget is gone (#11694 S2): forgetSession is the consumer API");
  h.context.__transport.forget(url + 3);
  await assert.rejects(h.api.request(url + 3, ttl, policy), "forget clears memory too");
});

test("memory-only requests deduplicate by policy and detach after cancellation", async () => {
  const h = cancelHarness();
  const url = "https://api.openf1.org/v1/position?session_key=7";
  const first = h.api.request(url, 0, { cache: "memory" });
  const duplicate = h.api.request(url, 0, { cache: "memory" });
  const disk = h.api.request(url, 0);
  assert.equal(first, duplicate);
  assert.notEqual(first, disk, "different write policies cannot inherit each other's in-flight job");
  const outcomes = Promise.all([first, duplicate, disk].map((p) => p.catch((e) => e)));
  await h.settle();
  h.api.cancelAll();
  for (const error of await outcomes) assert.equal(error.cancelled, true);
  const fresh = h.api.request(url, 0, { cache: "memory" });
  await h.settle(); await h.fireTimers();
  assert.equal((await fresh)[0].rainfall, 3);
  assert.equal(h.calls.length, 2, "cancelled queued disk request never fetched; reopened request did");
});


test("a 30-day Retry-After date fails later calls fast with no fetch until the window ends (#9044 C1)", async () => {
  // The lane keeps the server's full window (no request inside it), but a call
  // past the 90 s ceiling rejects at the gate instead of spinning for minutes.
  const pauseMs = 30 * 24 * 60 * 60 * 1000;
  const h = overlapHarness(url => url === rawURL(1)
    ? { status: 429, retryAfter: new Date(1_000_000 + pauseMs).toUTCString(), delay: 0 }
    : { delay: 0 }, ms => assert.ok(Number.isFinite(ms) && ms >= 0 && ms <= 90000,
      "every fired timer uses a safe bounded delay"));
  const failed = rawRequest(h, 1).catch(e => e), pending = rawRequest(h, 2).catch(e => e);
  await h.flush(); await h.advance(400);
  assert.equal((await failed).retryAfterMs, pauseMs);
  const gated = await pending;
  assert.equal(gated.status, 429, "the sibling fails with the first call's error shape");
  assert.ok(gated.retryAfterMs > 90000 && gated.retryAfterMs <= pauseMs, "and reports the remaining window");
  assert.equal(h.calls.length, 1, "no request is sent inside the window");
  assert.equal(h.timers.size, 0, "nothing is left sleeping on the lane");
  h.api.cancelAll();
  const again = await rawRequest(h, 3).catch(e => e);
  assert.equal(again.status, 429, "cancel/reopen retains the valid long server window");
  assert.equal(h.calls.length, 1);
  await h.advance(pauseMs - (h.now - 1_000_000));
  await h.finish(rawRequest(h, 4));
  assert.equal(h.calls.length, 2, "the lane opens once the window has passed");
  assert.ok(h.calls[1].at >= 1_000_000 + pauseMs);
  assert.equal(h.timers.size, 0);
});

test("a 300 s Retry-After rejects the next call within the attempt deadline (#9044 C1)", async () => {
  const h = overlapHarness(url => url === rawURL(1)
    ? { status: 429, retryAfter: "300", delay: 0 } : { delay: 0 });
  const t0 = h.now;
  const first = await h.finish(rawRequest(h, 1).catch(e => e));
  assert.equal(first.status, 429);
  const second = await h.finish(rawRequest(h, 2).catch(e => e));
  assert.equal(second.status, 429, "the second call rejects instead of waiting out 300 s");
  assert.ok(h.now - t0 <= 15000, "both settle within FETCH_TIMEOUT_MS of virtual time");
  assert.equal(h.calls.length, 1, "and the second never reaches the provider inside the window");
  assert.equal(h.timers.size, 0);
});

test("a finite Retry-After seconds value that overflows milliseconds cannot install an infinite pause", async () => {
  const h = overlapHarness(url => url === rawURL(1)
    ? { status: 429, retryAfter: "1e308", delay: 0 } : { delay: 0 });
  // Nonfinite converted milliseconds are ignored: the lane takes the bounded default 429 pause (#11563), never an infinite one.
  const t0 = h.now;
  const failed = rawRequest(h, 1).catch(e => e);
  await h.finish(rawRequest(h, 2));
  const sibling = h.calls.find(c => c.url === rawURL(2));
  assert.ok(sibling && sibling.at - t0 >= 10000 && sibling.at - t0 <= 10500, "the sibling waits out the default pause, then fires");
  h.api.cancelAll(); assert.equal((await failed).cancelled, true);
  await h.finish(rawRequest(h, 3));
  const reopened = h.calls.find(c => c.url === rawURL(3));
  assert.ok(reopened && Number.isFinite(reopened.at), "invalid header cannot leave a permanent provider pause");
  assert.equal(h.timers.size, 0);
});

test("driverStandings refuses a body whose StandingsLists season disagrees with the asked year", async () => {
  const body = {
    MRData: {
      StandingsTable: {
        StandingsLists: [{
          season: "2025",
          round: "24",
          DriverStandings: [{
            position: "1", points: "99", wins: "3",
            Driver: { givenName: "Max", familyName: "Verstappen", code: "VER", permanentNumber: "1" },
            Constructors: [{ name: "Red Bull Racing" }]
          }]
        }]
      }
    }
  };
  const warns = [];
  let fetches = 0;
  const context = vm.createContext({
    fetch: async () => (fetches++, {
      ok: true, status: 200, headers: { get: () => null },
      json: async () => body, text: async () => JSON.stringify(body)
    }),
    AbortController, Date, setTimeout, clearTimeout,
    localStorage: makeStorage()   // a real cache: the refused page must not be served from it again
  });
  seedLog(context);
  context.Log.warn = function (ch, msg) { warns.push([ch, msg]); };
  vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  const mismatched = await context.api.driverStandings(2026);
  // Length pin (not deepEqual []): VM-realm arrays fail host deepStrictEqual.
  assert.equal(mismatched.length, 0, "wrong-season body must not paint as this year's table");
  assert.ok(warns.some((w) => /standings season mismatch/.test(String(w[1]))));
  body.MRData.StandingsTable.StandingsLists[0].season = "2026";
  // #11563 X3-1: the refused page is evicted, so the next read fetches again (no manual forget).
  const driverUrl = "https://api.jolpi.ca/ergast/f1/2026/driverstandings.json?limit=100";
  const ok = await context.api.driverStandings(2026);
  assert.equal(fetches, 2, "the second read went to the network, not the cached wrong-season page");
  assert.equal(ok.length, 1);
  assert.equal(ok[0].code, "VER");
  // A list with no season field stays accepted (legacy / truncated bodies).
  delete body.MRData.StandingsTable.StandingsLists[0].season;
  context.__transport.forget(driverUrl);
  const legacy = await context.api.driverStandings(2026);
  assert.equal(legacy.length, 1);
});

test("driverStandings names a mid-season mover's CURRENT team (the last Constructors entry)", async () => {
  // Jolpica 2025: Lawson ["Red Bull", "RB F1 Team"], Tsunoda the reverse — move order.
  const body = { MRData: { StandingsTable: { StandingsLists: [{ season: "2025", DriverStandings: [
    { position: "10", points: "38", wins: "0", Driver: { givenName: "Liam", familyName: "Lawson", code: "LAW" },
      Constructors: [{ name: "Red Bull" }, { name: "RB F1 Team" }] },
    { position: "17", points: "30", wins: "0", Driver: { givenName: "Yuki", familyName: "Tsunoda", code: "TSU" },
      Constructors: [{ name: "RB F1 Team" }, { name: "Red Bull" }] },
    { position: "20", points: "0", wins: "0", Driver: { givenName: "No", familyName: "Team", code: "NOT" } },
  ] }] } } };
  const context = vm.createContext({
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null },
      json: async () => body, text: async () => JSON.stringify(body) }),
    AbortController, Date, setTimeout, clearTimeout,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} }
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  const rows = await context.api.driverStandings(2025);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].team, "RB F1 Team", "Lawson drives for RB now, not the team he left");
  assert.equal(rows[1].team, "Red Bull", "Tsunoda moved up to Red Bull");
  assert.equal(rows[2].team, null, "no Constructors still yields no team");
});

test("constructorStandings also refuses a mismatched StandingsLists season", async () => {
  const body = {
    MRData: {
      StandingsTable: {
        StandingsLists: [{
          season: "2024",
          ConstructorStandings: [{ position: "1", points: "860", wins: "9", Constructor: { name: "McLaren" } }]
        }]
      }
    }
  };
  const context = vm.createContext({
    fetch: async () => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => body, text: async () => JSON.stringify(body)
    }),
    AbortController, Date, setTimeout, clearTimeout,
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} }
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  assert.equal((await context.api.constructorStandings(2026)).length, 0);
  body.MRData.StandingsTable.StandingsLists[0].season = "2026";
  context.__transport.forget("https://api.jolpi.ca/ergast/f1/2026/constructorstandings.json?limit=100");
  const ok = await context.api.constructorStandings(2026);
  assert.equal(ok[0].name, "McLaren");
});


function trackedControllers() {
  const records = [];
  class Controller extends AbortController {
    constructor() {
      super();
      const record = { controller: this, listeners: new Set() };
      records.push(record);
      const add = this.signal.addEventListener.bind(this.signal);
      const remove = this.signal.removeEventListener.bind(this.signal);
      this.signal.addEventListener = (type, listener, options) => {
        if (type === "abort") record.listeners.add(listener);
        return add(type, listener, options);
      };
      this.signal.removeEventListener = (type, listener, options) => {
        if (type === "abort") record.listeners.delete(listener);
        return remove(type, listener, options);
      };
    }
  }
  return { Controller, records };
}

test("transport owns attempt resources through body settlement and releases listeners on success", async () => {
  const { Controller, records } = trackedControllers();
  const h = bodyFailureHarness({ status: 200, body: "stall", controllerType: Controller });
  const request = h.api.request("https://api.openf1.org/v1/weather?session_key=71", 60000);
  await h.flush();
  assert.equal(records.length, 1);
  assert.equal(records[0].listeners.size, 1);
  assert.equal(h.timers.size, 1, "headers do not release the body deadline");
  h.lateBodies[0].resolve([{ rainfall: 2 }]);
  assert.equal((await request)[0].rainfall, 2);
  assert.equal(records[0].listeners.size, 0);
  assert.equal(records[0].controller.signal.aborted, false);
  assert.equal(h.timers.size, 0);
  assert.equal(h.api.cancelAll(), 0, "settled attempts cannot be aborted later");
  assert.equal(h.writes.length, 1);
});

test("transport reclaims resources after a synchronous host fetch failure and accepts a replacement host", async () => {
  const { Controller, records } = trackedControllers();
  const h = bodyFailureHarness({ status: 200, controllerType: Controller });
  h.context.fetch = function () { throw new TypeError("host fetch unavailable"); };
  await assert.rejects(h.api.request("https://example.test/first", 0, { cache: false }), /host fetch unavailable/);
  assert.equal(records[0].listeners.size, 0);
  assert.equal(h.timers.size, 0);
  assert.equal(h.api.cancelAll(), 0);
  let calls = 0;
  h.context.fetch = function () {
    calls++;
    return Promise.resolve({ ok: true, json: async () => ["replacement"] });
  };
  const answer = await h.api.request("https://api.openf1.org/v1/second", 0, { cache: false });
  assert.equal(answer[0], "replacement");
  assert.equal(calls, 1, "effects preserve live lookup of host methods");
  assert.equal(records[1].listeners.size, 0);
  assert.equal(h.timers.size, 0);
});

test("transport instances own independent cancellation scopes and late bodies cannot write cancelled cache", async () => {
  const { Controller, records } = trackedControllers();
  const h = bodyFailureHarness({ status: 200, body: "stall", controllerType: Controller });
  const sibling = vm.runInContext('F1Transport.create("https://api.openf1.org/v1", 604800000)', h.context);
  const first = h.api.request("https://api.openf1.org/v1/first", 60000).catch(error => error);
  const other = sibling.request("https://api.openf1.org/v1/other", 60000);
  await h.flush();
  assert.equal(h.lateBodies.length, 2);
  assert.equal(h.api.cancelAll(), 1);
  assert.equal((await first).cancelled, true);
  assert.equal(records[0].listeners.size, 0);
  assert.equal(records[1].controller.signal.aborted, false, "one instance cannot abort its sibling");
  assert.equal(h.timers.size, 1, "only the sibling still owns a deadline");
  h.lateBodies[0].resolve([{ rainfall: 1 }]);
  h.lateBodies[1].resolve([{ rainfall: 3 }]);
  assert.equal((await other)[0].rainfall, 3);
  await h.flush();
  assert.equal(h.writes.length, 1, "late cancelled completion never enters cache policy");
  assert.ok(h.writes[0].k.endsWith("/other"));
  assert.equal(records[1].listeners.size, 0);
  assert.equal(h.timers.size, 0);
  assert.equal(sibling.cancelAll(), 0);
});

// W23 #3: no Jolpica URL carried `limit`, and MRData.total was never read, so a
// list past Jolpica's default page of 30 rows was cut off without a word. The
// fixture server pages like Jolpica (limit/offset/total) with a page cap, so a
// 31-row table needs a second page even when the cap ignores ?limit=100.
function jolpicaServer(rowsFor, cap) {
  const calls = [];
  const state = { failOffset: null };   // a page at this offset answers 404
  const fetch = async (url) => {
    const u = new URL(String(url));
    calls.push(u.pathname + u.search);
    const all = rowsFor(u.pathname);
    const limit = Math.min(Number(u.searchParams.get("limit") || 30), cap);
    const offset = Number(u.searchParams.get("offset") || 0);
    if (offset === state.failOffset) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    const page = all.rows.slice(offset, offset + limit);
    const body = { MRData: { limit: String(limit), offset: String(offset), total: String(all.rows.length), ...all.wrap(page) } };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const store = new Map();
  const context = vm.createContext({ fetch, AbortController, Date, setTimeout, clearTimeout,
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null,
      getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.api=F1API", context, { filename: absSrc("js/data/api.js") });
  return { api: context.api, calls, store, state };
}

const DRIVERS31 = Array.from({ length: 31 }, (_, i) => ({ position: String(i + 1), points: String(100 - i), wins: "0",
  Driver: { givenName: "D", familyName: "N" + (i + 1), code: "D" + (i + 1) }, Constructors: [{ name: "T" }] }));
const standingsTable = (rows) => ({ StandingsTable: { StandingsLists: [{ season: "2026", DriverStandings: rows }] } });

test("driverStandings asks for limit=100 and pages a 31-row table by MRData.total", async () => {
  const s = jolpicaServer(() => ({ rows: DRIVERS31, wrap: standingsTable }), 30);
  const rows = await s.api.driverStandings(2026);
  assert.equal(rows.length, 31, "the 31st driver is not cut off");
  assert.equal(rows[30].code, "D31");
  assert.equal(s.calls[0], "/ergast/f1/2026/driverstandings.json?limit=100");
  assert.equal(s.calls[1], "/ergast/f1/2026/driverstandings.json?limit=100&offset=30");
  assert.equal(s.calls.length, 2);
  const again = await s.api.driverStandings(2026);
  assert.equal(again.length, 31, "a cached first page is never mutated into a 62-row table");
});

// #14038 m1: JOLPICA_MAX_PAGES (js/data/api.js) bounds a feed whose total never
// arrives (a server stuck on 1 row/page against a huge total pages ~forever).
// 50 rows at 1 row/page: capped it is 10 calls; uncapped, 50 (fails fast).
test("Jolpica paging stops at the page cap even when total is never reached", async () => {
  const huge = Array.from({ length: 50 }, (_, i) => DRIVERS31[i % 31]);
  const s = jolpicaServer(() => ({ rows: huge, wrap: standingsTable }), 1);
  const rows = await s.api.driverStandings(2026);
  assert.equal(s.calls.length, 10, "ten pages, then stop");
  assert.equal(rows.length, 10);
  assert.equal(s.calls[9], "/ergast/f1/2026/driverstandings.json?limit=100&offset=9");
});

test("a failing second Jolpica page rejects rather than painting a cut-off table", async () => {
  const s = jolpicaServer(() => ({ rows: DRIVERS31, wrap: standingsTable }), 30);
  s.state.failOffset = 30;
  await assert.rejects(s.api.driverStandings(2026));
  assert.equal(s.calls[1], "/ergast/f1/2026/driverstandings.json?limit=100&offset=30", "the second page was asked for");
  s.state.failOffset = null;
  const rows = await s.api.driverStandings(2026);
  assert.equal(rows.length, 31, "the retry pages again and gets the whole table");
});

test("constructorStandings pages by MRData.total too", async () => {
  const teams = Array.from({ length: 31 }, (_, i) => ({ position: String(i + 1), points: "1", wins: "0",
    Constructor: { constructorId: "t" + (i + 1), name: "T" + (i + 1) } }));
  const c = jolpicaServer(() => ({ rows: teams, wrap: (rows) => ({ StandingsTable: { StandingsLists: [{ season: "2026", ConstructorStandings: rows }] } }) }), 30);
  const cons = await c.api.constructorStandings(2026);
  assert.equal(cons.length, 31);
  assert.equal(c.calls[1], "/ergast/f1/2026/constructorstandings.json?limit=100&offset=30");
});

test("a table that fits one page is one request", async () => {
  const s = jolpicaServer(() => ({ rows: DRIVERS31.slice(0, 2), wrap: standingsTable }), 100);
  assert.equal((await s.api.driverStandings(2026)).length, 2);
  assert.deepEqual(s.calls, ["/ergast/f1/2026/driverstandings.json?limit=100"]);
});

const raceRow = (i) => ({ season: "2026", round: String(i + 1), raceName: "GP " + (i + 1), date: "2026-03-01", time: "12:00:00Z",
  Circuit: { circuitId: "c" + (i + 1), circuitName: "C" + (i + 1), Location: { locality: "L", country: "X" } } });

test("schedule pages past 30 races and carries season + circuitId", async () => {
  const races = Array.from({ length: 31 }, (_, i) => raceRow(i));
  const s = jolpicaServer(() => ({ rows: races, wrap: (page) => ({ RaceTable: { season: "2026", Races: page } }) }), 30);
  const items = await s.api.schedule(2026);
  assert.equal(items.length, 31);
  assert.equal(items[30].circuitId, "c31");
  assert.equal(items[0].season, 2026);
  assert.equal(s.calls[0], "/ergast/f1/2026.json?limit=100");
});

// W23 #2: an EMPTY calendar (next year not published yet) used to be cached for
// 24 h, so the day it was published the tab still read "No calendar data".
test("an empty calendar answer is not kept in the cache", async () => {
  const s = jolpicaServer(() => ({ rows: [], wrap: (page) => ({ RaceTable: { season: "2027", Races: page } }) }), 100);
  assert.equal((await s.api.schedule(2027)).length, 0);
  assert.equal([...s.store.keys()].filter((k) => k.includes("2027")).length, 0, "no stored empty calendar, from either feed");
  await s.api.schedule(2027);
  const once = ["/ergast/f1/2027.json?limit=100", "/v1/meetings?year=2027", "/v1/sessions?year=2027"];
  assert.deepEqual(s.calls, [...once, ...once], "the next load asks Jolpica, then OpenF1, again");
});

test("an empty meetings(year) answer is not kept in the cache (#9044 C5)", async () => {
  let published = false;
  const store = new Map(), calls = [];
  const context = vm.createContext({
    fetch: async (url) => {
      calls.push(url);
      const body = published ? [{ meeting_key: 1300, meeting_name: "Australian Grand Prix", country_name: "Australia",
        circuit_short_name: "Melbourne", date_start: "2027-03-14T04:00:00Z" }] : [];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
    AbortController, Date,
    localStorage: makeStorage(store),
    setTimeout: (f) => setImmediate(f), clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  assert.equal((await context.__api.meetings(2027)).length, 0);
  assert.equal([...store.keys()].filter((k) => k.includes("meetings?year=2027")).length, 0, "no stored empty year");
  published = true;
  const list = await context.__api.meetings(2027);
  assert.equal(calls.length, 2, "the next load asks again");
  assert.equal(list.length, 1, "and sees the published calendar");
});

test("the latest session, once frozen, gets the historic TTL, not 10 min (#9044 C6)", async () => {
  // latestSession() and the picker both name session 9999; it started 3 days ago.
  let now = Date.parse("2026-12-10T12:00:00Z");
  let fetches = 0;
  const store = new Map();
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const session = { session_key: 9999, meeting_key: 1, session_name: "Race", session_type: "Race", date_start: "2026-12-07T12:00:00Z" };
  const context = vm.createContext({
    fetch: async (url) => {
      let body = [];
      if (/\/sessions\?/.test(url)) body = [session];
      else if (/session_result/.test(url)) { fetches++; body = [{ position: 1, driver_number: 1 }]; }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
    AbortController,
    localStorage: makeStorage(store),
    Date: FakeDate, setTimeout: (f) => setImmediate(f), clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  const api = context.__api;
  assert.equal((await api.latestSession()).sessionKey, 9999, "the key is the known-latest session");
  await api.sessionsForMeeting(1);                 // the picker records date_start
  await api.sessionResult(9999);
  assert.equal(fetches, 1);
  now += 2 * 3600e3;                               // well past the 10 min live TTL
  await api.sessionResult(9999);
  assert.equal(fetches, 1, "a frozen latest session is served from cache, not refetched every 10 min");
});

// ── #10223 D3: a NaN/undefined/"" year became "0" through `year | 0` and /0.json
// was cached as a historic season; anything not a finite year >= 1950 now asks
// the clock season. D2: DataRealRaceFetch.cached() rewrote the LRU index
// (JSON.parse + setItem) on every hit; a hit on the front key writes nothing.
const read10223 = (f) => readFile(new URL(`../../${f}`, import.meta.url), "utf8");
const fetchSource = await read10223("js/data/real-race-fetch.js");

function bootApi() {
  const urls = [];
  const ctx = vm.createContext({
    setTimeout, clearTimeout, AbortController,
    localStorage: makeStorage(),
    fetch: async (url) => {
      urls.push(String(url));
      const body = { MRData: { total: "0", limit: "100", RaceTable: { Races: [] }, StandingsTable: { StandingsLists: [] } } };
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
  });
  seedLog(ctx);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", ctx, { filename: absSrc("js/data/api.js") });
  return { api: ctx.__api, urls };
}

const YEAR = String(new Date().getFullYear());
// The season segment of a Jolpica URL: .../f1/<season>.json or .../f1/<season>/<what>.json.
const seasonInUrl = (u) => (String(u).split("/f1/")[1] || "").split(/[/.]/)[0];

for (const bad of [NaN, undefined, "", "abc", 0, 1949, Infinity]) {
  test(`D3: year ${String(bad)} asks the current season, never /0.json`, async () => {
    const { api, urls } = bootApi();
    await api.schedule(bad);
    await api.driverStandings(bad);
    await api.constructorStandings(bad);
    const jol = urls.filter((u) => u.includes("jolpi.ca")), o1 = urls.filter((u) => !u.includes("jolpi.ca"));
    assert.deepEqual(jol.map(seasonInUrl), [YEAR, YEAR, YEAR], "current season, never /0: " + urls.join(" "));
    // The empty calendar is then asked of OpenF1 (meetings, sessions), for the same year.
    assert.deepEqual(o1.map((u) => u.split("year=")[1]), [YEAR, YEAR], urls.join(" "));
  });
}

test("D3: a real year (number or string) still names that season", async () => {
  const { api, urls } = bootApi();
  await api.schedule(2024);
  await api.driverStandings("2023");
  assert.deepEqual(urls.filter((u) => u.includes("jolpi.ca")).map(seasonInUrl), ["2024", "2023"], urls.join(" "));
});

test("D2: two cached() hits on the front key write the LRU index 0 times", () => {
  const store = makeStorage();
  const sets = [];
  const localStorage = { ...store, setItem: (k, v) => { sets.push(k); store.setItem(k, v); } };
  const ctx = vm.createContext({ localStorage, DataRealRaceScript: { SCRIPT_V: 7 }, F1API: { OPENF1: "x" } });
  seedLog(ctx);
  vm.runInContext(fetchSource + ";globalThis.__D=DataRealRaceFetch", ctx, { filename: absSrc("js/data/real-race-fetch.js") });
  const D = ctx.__D;
  // Final (fetched a day after the start) so settled() serves it from the cache.
  const script = { v: 7, complete: true, laps: 51, drivers: [], sessionKey: 11377, fetchedAt: 2e12, start: 1e12 };
  D.remember(script);
  assert.ok(D.cached(11377), "the remembered script is served");
  sets.length = 0;
  assert.ok(D.cached(11377));
  assert.ok(D.cached(11377));
  assert.equal(sets.length, 0, "a front-key hit rewrites nothing: " + sets.join(","));
  // A hit on a key that is NOT at the front still moves it there.
  D.remember({ ...script, sessionKey: 9999 });
  sets.length = 0;
  assert.ok(D.cached(11377));
  assert.deepEqual(sets, ["apex26.realrace.lru"], "a non-front hit reorders the index once");
  assert.equal(JSON.parse(store.getItem("apex26.realrace.lru"))[0], "11377");
});

// ---- #11001 (Gemini R11): an empty ttl-0 OpenF1 answer must not poison a later
// long-TTL read (G271); ISO timestamps order by time, not by string (G276);
// a 0-second lap is a bad row, not the fastest lap (G277). -------------------
const liveTsSource = (await Promise.all(["tab-utils", "live"].map((name) =>
  readFile(new URL(`../../js/data/${name}.js`, import.meta.url), "utf8")))).join("\n");

function cacheTsHarness(bodyFor) {
  let now = Date.parse("2026-10-04T13:00:00Z");
  const store = new Map(), urls = [];
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const context = vm.createContext({
    fetch: async (url) => {
      urls.push(url);
      const body = bodyFor(url);
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
    },
    AbortController, localStorage: makeStorage(store),
    Date: FakeDate, setTimeout: (f) => setImmediate(f), clearTimeout() {},
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  return { api: context.__api, urls, store, FakeDate, advance: (ms) => { now += ms; } };
}

test("G271: an empty session-scoped answer fetched with ttl 0 is not served from cache to a later long-TTL read", async () => {
  let rows = [];
  const h = cacheTsHarness(() => rows);
  const url = "https://api.openf1.org/v1/session_result?session_key=9";
  assert.equal((await h.api.request(url, 0)).length, 0);
  rows = [{ position: 1, driver_number: 1 }];
  h.advance(1000);
  const later = await h.api.request(url, 7 * 24 * 3600e3);
  assert.equal(later.length, 1, "the week-long read refetches instead of serving the ttl-0 []");
  assert.equal(h.urls.length, 2);
});

test("G271: an empty answer stays fresh at most min(ttl, 10 min); a non-empty one keeps its TTL", async () => {
  let rows = [];
  const h = cacheTsHarness(() => rows);
  const url = "https://api.openf1.org/v1/session_result?session_key=9";
  const week = 7 * 24 * 3600e3;
  await h.api.request(url, 30e3);                       // a live 30 s poll writes []
  h.advance(31e3);
  await h.api.request(url, week);
  assert.equal(h.urls.length, 2, "past the writer's 30 s the [] is not fresh, whatever the reader's TTL");
  h.advance(5 * 60e3);
  await h.api.request(url, week);
  assert.equal(h.urls.length, 2, "a week-TTL [] is still held for its 10-minute window");
  h.advance(6 * 60e3);
  rows = [{ position: 1, driver_number: 1 }];
  await h.api.request(url, week);
  assert.equal(h.urls.length, 3, "past 10 minutes the [] is refetched");
  h.advance(3 * 24 * 3600e3);
  assert.equal((await h.api.request(url, week)).length, 1);
  assert.equal(h.urls.length, 3, "a non-empty answer is served for its full TTL");
});

test("G276: latest position and cursor order by parsed time, not string order", async () => {
  const rows = [
    { driver_number: 1, position: 3, date: "2026-10-04T13:00:00.500Z" },
    { driver_number: 1, position: 9, date: "2026-10-04T13:00:00Z" },          // earlier, but "Z" > ".5Z" as a string
    { driver_number: 1, position: 7, date: "" },                               // undated never wins over dated
    { driver_number: 4, position: 2, date: "2026-10-04T14:00:00+01:00" },     // 13:00Z
    { driver_number: 4, position: 1, date: "2026-10-04T13:30:00Z" },          // later, though "13" < "14"
    { driver_number: 4, position: 1, date: "2026-10-04T13:30:00.000789+00:00" },   // µs after: the cursor
    { driver_number: 4, position: 1, date: "2026-10-04T13:30:00.000123+00:00" },
  ];
  const h = cacheTsHarness(() => rows);
  const out = await h.api.livePositions(9);
  assert.deepEqual(JSON.parse(JSON.stringify(out.values)), [{ num: 4, pos: 1 }, { num: 1, pos: 3 }]);
  assert.equal(out.cursor, "2026-10-04T13:30:00.000789+00:00", "the cursor is the latest instant (to the µs), not the largest string");
});

test("G276: the LIVE delta cursors advance by parsed time and never to an undated stamp", () => {
  // #11523 H2: LIVE orders by the real F1API.isoMicros (api.js loads first), no copy of its own.
  const shared = cacheTsHarness(() => []).api.isoMicros, calls = [];
  const context = vm.createContext({ console, Map, Object, Array, Date,
    F1API: { isoMicros: (s) => { calls.push(s); return shared(s); } } });
  vm.runInContext(liveTsSource + ";globalThis.__live=DataLive", context, { filename: absSrc("js/data/live.js") });
  const live = context.__live;
  const state = { positions: new Map(), positionCursor: null, intervals: {}, intervalCursor: null };
  live._mergePositionBatch(state, { values: [], cursor: "2026-10-04T13:00:00.500Z" });
  live._mergePositionBatch(state, { values: [], cursor: "2026-10-04T13:00:00Z" });
  assert.equal(state.positionCursor, "2026-10-04T13:00:00.500Z", "a coarser, earlier stamp does not move the cursor back");
  live._mergePositionBatch(state, { values: [], cursor: "2026-10-04T13:59:59+01:00" });
  assert.equal(state.positionCursor, "2026-10-04T13:00:00.500Z", "13:59:59+01:00 is 12:59:59Z: larger string, earlier instant");
  live._mergePositionBatch(state, { values: [], cursor: "2026-10-04T14:00:01+00:00" });
  assert.equal(state.positionCursor, "2026-10-04T14:00:01+00:00");
  live._mergePositionBatch(state, { values: [], cursor: "garbage" });
  assert.equal(state.positionCursor, "2026-10-04T14:00:01+00:00", "an undated cursor never replaces a dated one");
  live._mergeIntervalBatch(state, { values: {}, cursor: "2026-10-04T13:00:00.250Z" });
  live._mergeIntervalBatch(state, { values: {}, cursor: "2026-10-04T13:00:00Z" });
  assert.equal(state.intervalCursor, "2026-10-04T13:00:00.250Z");
  // OpenF1 sends microseconds: two stamps inside one millisecond still order.
  live._mergeIntervalBatch(state, { values: {}, cursor: "2026-10-04T13:00:00.250789+00:00" });
  live._mergeIntervalBatch(state, { values: {}, cursor: "2026-10-04T13:00:00.250123+00:00" });
  assert.equal(state.intervalCursor, "2026-10-04T13:00:00.250789+00:00", "sub-millisecond order is kept");
  assert.ok(calls.includes("2026-10-04T13:00:00.250123+00:00"), "the sub-ms order came from the shared F1API.isoMicros");
});

// #12554 A2: LIVE's 30 s refresh re-downloaded the whole session's /weather with ttl 0
// and still wrote it to the cache. It is now a date>= delta like positions, never cached.
test("#12554 A2: two LIVE refreshes ask weather as a date>= delta and never write it to the cache", async () => {
  const rows = [
    { air_temperature: 20, track_temperature: 30, humidity: 50, rainfall: 0, wind_speed: 1, date: "2026-10-04T12:58:00.000100+00:00" },
    { air_temperature: 21, track_temperature: 31, humidity: 51, rainfall: 0, wind_speed: 2, date: "2026-10-04T12:59:00.000200+00:00" },
  ];
  let second = [];
  const h = cacheTsHarness((url) => /\/weather/.test(url) ? (/date%3E=/.test(url) ? second : rows) : []);
  const context = vm.createContext({ console, Map, Object, Array, Date, F1API: h.api });
  vm.runInContext(liveTsSource + ";globalThis.__live=DataLive", context, { filename: absSrc("js/data/live.js") });
  const live = context.__live;
  const state = { positions: new Map(), positionCursor: null, intervals: {}, intervalCursor: null, weatherCursor: null, weather: null };
  const refresh = async () => {
    const feed = live._liveFeedRequests(h.api, 7, state, "LIVE");
    await Promise.all([feed.position, feed.interval]);
    return live._mergeWeatherBatch(state, await feed.weather);
  };
  assert.equal((await refresh()).airT, 21, "the first refresh paints the last row");
  assert.equal((await refresh()).airT, 21, "a delta with no new row keeps the last reading");
  const weatherUrls = h.urls.filter((u) => /\/weather/.test(u));
  assert.equal(weatherUrls.length, 2);
  assert.doesNotMatch(weatherUrls[0], /date%3E=/);
  assert.equal(weatherUrls[1], "https://api.openf1.org/v1/weather?session_key=7&date%3E=" + encodeURIComponent(rows[1].date),
    "the second weather URL carries the date>= cursor");
  second = [{ air_temperature: 22, date: "2026-10-04T13:00:00Z" }];
  assert.equal((await refresh()).airT, 22, "a new row replaces the reading");
  assert.equal(state.weatherCursor, "2026-10-04T13:00:00Z");
  assert.deepEqual([...h.store.keys()].filter((k) => /weather/.test(k)), [], "no weather body reaches localStorage");
  await h.api.request(weatherUrls[0], 7 * 24 * 3600e3);
  assert.equal(h.urls.filter((u) => /\/weather/.test(u)).length, 4, "nor the memory cache: a week-long read refetches");
});

// #12554 A1: latestByDriver parsed the previous row's stamp again on every row, and
// cursorOf parsed every row a third time. One pass now parses each row once.
test("#12554 A1: positions and intervals parse each row's stamp once and keep their output", async () => {
  const rows = [];
  for (let i = 0; i < 60; i++) {
    const n = [1, 4, 16, 44][i % 4];
    rows.push({ driver_number: n, position: (i * 7) % 20 + 1, gap_to_leader: i % 9 === 0 ? "+1 LAP" : i / 10,
      date: new Date(Date.parse("2026-10-04T13:00:00Z") + ((i * 37) % 60) * 1000).toISOString().replace("Z", "0" + (i % 10) + "+00:00") });
  }
  rows.push({ driver_number: 4, position: 2, date: "" }, { driver_number: null, date: "2026-10-04T14:00:00Z" }, null);
  const dated = rows.filter((r) => r && typeof r.date === "string");
  const latest = new Map(), micros = (s) => { const ms = Date.parse(s); return ms * 1000 + +((/\.(\d+)/.exec(s) || [0, "0"])[1] + "000000").slice(3, 6); };
  for (const r of rows) {
    if (!r || r.driver_number == null) continue;
    const p = latest.get(r.driver_number), t = micros(r.date);
    if (!p || (!(micros(p.date) > t) && (Number.isFinite(t) || !Number.isFinite(micros(p.date))))) latest.set(r.driver_number, r);
  }
  const top = dated.reduce((a, r) => (Number.isFinite(micros(r.date)) && !(micros(a.date) >= micros(r.date)) ? r : a));
  for (const method of ["livePositions", "liveIntervals", "sessionPositions", "sessionIntervals"]) {
    const h = cacheTsHarness(() => rows);
    let parses = 0;
    h.FakeDate.parse = (v) => { parses++; return Date.parse(v); };
    const out = await h.api[method](9);
    assert.ok(parses <= rows.length, method + ": " + parses + " parses for " + rows.length + " rows");
    assert.equal(out.cursor, top.date, method + " cursor");
    if (/Positions/.test(method)) {
      const want = [...latest.values()].map((r) => ({ num: r.driver_number, pos: r.position })).sort((a, b) => a.pos - b.pos);
      assert.deepEqual(JSON.parse(JSON.stringify(out.values)), want, method);
    } else {
      const want = {};
      for (const r of latest.values()) want[r.driver_number] = typeof r.gap_to_leader === "string" ? r.gap_to_leader : r.gap_to_leader;
      assert.deepEqual(JSON.parse(JSON.stringify(out.values)), JSON.parse(JSON.stringify(want)), method);
    }
  }
});

test("G277: a 0-second or negative lap is not the fastest lap", async () => {
  const lap = (n, d) => ({ driver_number: 1, lap_number: n, lap_duration: d, date_start: "2026-10-04T13:0" + n + ":00Z", is_pit_out_lap: false });
  const h = cacheTsHarness(() => [lap(1, 0), lap(2, -3), lap(3, 92.5), lap(4, 91.25)]);
  const best = await h.api.fastestLap(9, 1);
  assert.equal(best.lapNumber, 4);
  assert.equal(best.lapDuration, 91.25);
  const none = cacheTsHarness(() => [lap(1, 0)]);
  assert.equal(await none.api.fastestLap(9, 1), null, "only bad rows: no fastest lap");
});

test("#11947 C3: an ISO Retry-After date is a date, not 2026 seconds", async () => {
  // retryHarness pins now at 1_000_000 ms; parseFloat("1970-01-01T00:16:50.000Z") was 1970 s.
  const soon = retryHarness(new Date(1_000_000 + 10000).toISOString());
  let parked = null;
  soon.api.weather(7, 0).catch((e) => { parked = e; });
  await soon.settle();
  assert.equal(soon.timers.length, 1, "a 10 s ask is retried, not failed fast as 1970 s");
  assert.equal(soon.timers[0].ms, 10000, "retryAfterMs is the date's 10 s");
  assert.equal(parked, null);

  const late = retryHarness(new Date(1_000_000 + 120000).toISOString());
  const err = await late.api.weather(8, 0).catch((e) => e);
  assert.equal(err.status, 429);
  assert.equal(err.retryAfterMs, 120000, "an ISO date 120 s ahead reports 120000 ms");

  // Bare seconds (padded too) and an RFC 7231 HTTP-date keep their meaning.
  for (const [hdr, ms] of [["10", 10000], [" 10 ", 10000], [new Date(1_000_000 + 10000).toUTCString(), 10000]]) {
    const h = retryHarness(hdr), errs = [];
    h.api.weather(9, 0).catch((e) => { errs.push(e); });
    await h.settle();
    assert.equal(h.timers.length && h.timers[0].ms, ms, JSON.stringify(hdr) + " sleeps " + ms + " ms");
    assert.deepEqual(errs, [], "parked on its backoff timer, not rejected");
  }
});

test("live cursor parses each candidate once and keeps the first spelling of a pre-epoch tie", async () => {
  const dates = ["1969-02-01T00:00:00.000001Z", "invalid", "1969-02-01T01:00:00.000001+01:00"];
  const rows = dates.map((date, i) => ({ driver_number: i + 1, position: i + 1, date }));
  for (const method of ["livePositions", "liveIntervals", "sessionPositions", "sessionIntervals"]) {
    const h = cacheTsHarness(() => rows);
    let parses = 0;
    h.FakeDate.parse = (value) => {
      if (dates.includes(value)) parses++;
      return Date.parse(value);
    };
    const out = await h.api[method](9);
    assert.equal(out.cursor, dates[0], method);
    assert.equal(parses, dates.length, method);
  }
});

test("#13721: a parsed disk cache hit is promoted into memCache so revisits skip localStorage", async () => {
  const url = "https://api.jolpi.ca/ergast/f1/2026/driverstandings.json?limit=100";
  const key = "apex26.api." + url;
  let now = 1_000_000, diskReads = 0;
  class Clock extends Date { static now() { return now; } }
  const payload = JSON.stringify({ t: now - 60_000, data: [{ Position: "1" }] });
  const context = vm.createContext({
    Date: Clock, AbortController, setTimeout, clearTimeout,
    fetch() { return Promise.reject(new Error("network must not run on a fresh cache hit")); },
    localStorage: {
      length: 1, key: () => key,
      getItem(k) { if (k === key) { diskReads++; return payload; } return null; },
      setItem() {}, removeItem() {},
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  const transport = context.__transport;
  assert.equal((await transport.request(url, 604800000))[0].Position, "1");
  assert.equal(diskReads, 1);
  assert.equal((await transport.request(url, 604800000))[0].Position, "1");
  assert.equal(diskReads, 1, "the second hit is served from memCache");
});

test("an expiry sweep keeps RESULTS refreshed by another tab after indexing", async () => {
  const a = routeHarness({ "/session_result": { status: 200, body: [{ driver_number: 8 }] } });
  const key = "apex26.api.https://api.openf1.org/v1/session_result?session_key=7";
  const minute = 60000, week = 7 * 24 * 60 * minute;
  a.store.set(key, JSON.stringify({ t: a.now() - week + minute, data: [{ driver_number: 1 }] }));
  await a.api.sessionResult(42);
  a.tick(2 * minute);
  const b = routeHarness({ "/session_result": { status: 200, body: [{ driver_number: 4 }] } },
    { store: a.store, start: a.now() });
  assert.equal((await b.api.sessionResult(7))[0].num, 4);
  a.tick(4 * minute);
  await a.api.sessionResult(43);
  const cold = routeHarness({ "/session_result": "offline" }, { store: a.store, start: a.now() });
  assert.equal((await cold.api.sessionResult(7))[0].num, 4);
  assert.deepEqual(cold.calls, []);
});

test("#13721: disk sweeps reuse the metadata index instead of re-reading every cached body", async () => {
  let now = 1_000_000, diskReads = 0;
  const store = new Map();
  const pad = "y".repeat(25_000);
  for (let i = 0; i < 200; i++) {
    const k = "apex26.api.https://api.jolpi.ca/ergast/f1/2026/standing" + i + ".json";
    store.set(k, JSON.stringify({ t: now - i * 1000, data: pad + i }));
  }
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    Date: Clock, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [{ rain: 1 }] }),
    localStorage: {
      get length() { return store.size; },
      key: (i) => [...store.keys()][i] ?? null,
      getItem(k) { if (store.has(k)) diskReads++; return store.get(k) ?? null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); },
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  await context.__api.weather(42, 604800000);
  diskReads = 0;
  now += 5 * 60 * 1000 + 1;
  await context.__api.weather(43, 604800000);
  assert.ok(diskReads < 40, "indexed purgeExpiredCache read " + diskReads + " bodies, not all 200");
});

test("#13721: Jolpica retries use a 2 s base while Retry-After still wins", async () => {
  const url = "https://api.jolpi.ca/ergast/f1/2026/driverstandings.json?limit=30";
  let now = 1_000_000, nextId = 0, calls = 0;
  const timers = new Map();
  class Clock extends Date { static now() { return now; } }
  const flush = () => new Promise((r) => setImmediate(r));
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
    }
    now = target; await flush();
  }
  const context = vm.createContext({
    Date: Clock, AbortController,
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    fetch: async () => {
      calls++;
      return { ok: false, status: 503, headers: { get: (h) => (/retry-after/i.test(h) ? "7" : null) }, text: async () => "" };
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  const pending = context.__transport.request(url, 0, { cache: false }).catch((e) => e);
  await flush();
  assert.equal(calls, 1);
  assert.equal([...timers.values()][0].at - now, 7000, "Retry-After beats the shorter lane base");
  await advance(7000);
  while ([...timers.values()].some((t) => t.at <= now + 500)) {
    const id = [...timers].find(([, t]) => t.at <= now + 500)[0];
    const t = timers.get(id); timers.delete(id); now = t.at; t.fn(); await flush();
  }
  assert.equal(calls, 2);
  assert.equal([...timers.values()][0].at - now, 7000, "the second retry still honours Retry-After");
  timers.forEach((t) => { now = t.at; t.fn(); });
  await flush();
  while (timers.size) { const t = [...timers.values()][0]; timers.delete([...timers.keys()][0]); now = t.at; t.fn(); await flush(); }
  const err = await pending;
  assert.equal(calls, 3);
  assert.equal(err.status, 503);
});

test("#13721: Jolpica 503 backoff uses 2s then 4s when Retry-After is absent", async () => {
  const url = "https://api.jolpi.ca/ergast/f1/2026/driverstandings.json?limit=30";
  let now = 1_000_000, nextId = 0, calls = 0;
  const timers = new Map();
  class Clock extends Date { static now() { return now; } }
  const flush = () => new Promise((r) => setImmediate(r));
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
    }
    now = target; await flush();
  }
  const context = vm.createContext({
    Date: Clock, AbortController,
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    localStorage: { length: 0, getItem: () => null, setItem() {}, key: () => null, removeItem() {} },
    fetch: async () => {
      calls++;
      return { ok: false, status: 503, headers: { get: () => null }, text: async () => "" };
    },
  });
  seedLog(context);
  vm.runInContext(apiSource + ";globalThis.__api=F1API", context, { filename: absSrc("js/data/api.js") });
  const pending = context.__transport.request(url, 0, { cache: false }).catch((e) => e);
  await flush();
  assert.equal(calls, 1);
  assert.equal([...timers.values()][0].at - now, 2000);
  await advance(2000);
  while ([...timers.values()].some((t) => t.at <= now + 500)) {
    const id = [...timers].find(([, t]) => t.at <= now + 500)[0];
    const t = timers.get(id); timers.delete(id); now = t.at; t.fn(); await flush();
  }
  assert.equal(calls, 2);
  assert.equal([...timers.values()][0].at - now, 4000);
  await advance(4000);
  while (timers.size) { const t = [...timers.values()][0]; timers.delete([...timers.keys()][0]); now = t.at; t.fn(); await flush(); }
  const err = await pending;
  assert.equal(calls, 3);
  assert.equal(err.status, 503);
});
