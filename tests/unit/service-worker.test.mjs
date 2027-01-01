import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { MessageChannel } from "node:worker_threads";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";

const SW_SOURCE = await readFile(new URL("../../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://apex.test";

// #6627: a `?b=` bust the network cannot answer, with no shell >= b cached, gets
// a no-store page that hops to the plain "./" navigation: never Response.error()
// (the installed iOS app has no reload control) and never the stale shell itself.
async function assertBustHop(res, msg, to = `${ORIGIN}/`) {
  assert.equal(res.status, 200, msg);
  assert.equal(res.headers.get("cache-control"), "no-store", msg);
  assert.equal(await res.text(), bustHopPage(to), msg);
}
const bustHopPage = (to) => `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1;url=${to.replace(/&/g, "&amp;")}"><title>Apex 26</title>` +
  `<script>location.replace(${JSON.stringify(to)} + location.hash)</script>`;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function requestKey(value) {
  if (typeof value === "string") return new URL(value, `${ORIGIN}/`).href;
  return value.url;
}

function createHarness({ fetchImpl, putImpl, deleteImpl, matchImpl, storageMatchImpl, immediateTimeout = false, immediateTimeoutMs = null, navigator, hostname = "apex.test", registration, posted, workerURL, globals, clientWindows, source = SW_SOURCE } = {}) {
  const listeners = new Map();
  const stores = new Map();
  const deleted = [];
  let windows = clientWindows;
  let keysCalls = 0;
  let skipped = 0;
  let claimed = 0;

  function storeFor(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }

  const caches = {
    async open(name) {
      const store = storeFor(name);
      return {
        // A put replaces any matching entry and appends the new one, so
        // keys() lists a re-put key last (w3c.github.io/ServiceWorker/#cache-keys).
        async put(request, response) {
          if (putImpl) await putImpl(name, request, response);
          store.delete(requestKey(request));
          store.set(requestKey(request), response.clone());
        },
        async match(request) {
          if (matchImpl) await matchImpl(name, request);
          // A fresh Response per match, as a real Cache gives: a second read of one entry must not find a spent body.
          const hit = store.get(requestKey(request));
          return hit && hit.clone();
        },
        async keys() {
          return Array.from(store.keys(), (k) => new Request(k));
        },
        async delete(request) {
          return store.delete(requestKey(request));
        },
      };
    },
    // CacheStorage.match(request, { cacheName }) searches ONE cache and never
    // creates it (w3c.github.io/ServiceWorker/#cache-storage-match); without
    // the option it walks every cache in creation order — Map insertion order.
    async match(request, options) {
      const key = requestKey(request);
      if (storageMatchImpl) await storageMatchImpl(request, options);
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
      keysCalls += 1;
      return Array.from(stores.keys());
    },
    async has(name) {
      return stores.has(name);
    },
    async delete(name) {
      if (deleteImpl) await deleteImpl(name);
      deleted.push(name);
      return stores.delete(name);
    },
  };

  const self = {
    location: { origin: ORIGIN, hostname, href: workerURL || `${ORIGIN}/sw.js?v=321` },
    ...(registration ? { registration } : {}),
    clients: {
      async claim() {
        claimed += 1;
      },
      // Worker->page log channel: absent unless a test collects the posts, so
      // every other test also proves sw.js tolerates a missing matchAll.
      // `windows` is mutable: a sweep that retained the predecessor must be
      // re-checked after the last window closes.
      ...(posted || clientWindows != null ? {
        async matchAll() {
          const n = windows == null ? 1 : windows;
          return Array.from({ length: n }, () => ({ postMessage: (m) => posted && posted.push(m) }));
        },
      } : {}),
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting() {
      skipped += 1;
    },
  };

  const context = vm.createContext({
    URL,
    crypto: webcrypto,
    AbortController,
    Request,
    Response,
    caches,
    fetch: fetchImpl || (() => Promise.reject(new Error("unexpected fetch"))),
    self,
    setTimeout: immediateTimeout
      ? (callback) => {
          queueMicrotask(callback);
          return 1;
        }
      : immediateTimeoutMs != null
        ? (callback, ms, ...args) => {
            if (ms === immediateTimeoutMs) { queueMicrotask(() => callback(...args)); return 1; }
            return setTimeout(callback, ms, ...args);
          }
      : setTimeout,
    clearTimeout,
    ...(navigator ? { navigator } : {}),
    ...(globals || {}),
  });
  vm.runInContext(source, context, { filename: absSrc("sw.js") });

  function lifecycleEvent(type) {
    const lifetimes = [];
    listeners.get(type)({
      waitUntil(promise) {
        lifetimes.push(Promise.resolve(promise));
      },
    });
    return {
      lifetimes,
      done: () => Promise.all(lifetimes),
    };
  }

  function fetchEvent(request, extra = {}) {
    const lifetimes = [];
    let responsePromise;
    listeners.get("fetch")({
      ...extra,
      request,
      respondWith(promise) {
        responsePromise = Promise.resolve(promise);
      },
      waitUntil(promise) {
        lifetimes.push(Promise.resolve(promise));
      },
    });
    return { lifetimes, responsePromise };
  }

  return {
    context,   // the worker's globals: a top-level sw.js function is callable as context.<name>
    stores,
    deleted,
    get skipped() {
      return skipped;
    },
    get claimed() {
      return claimed;
    },
    get keysCalls() {
      return keysCalls;
    },
    setClientWindows(n) { windows = n; },
    lifecycleEvent,
    messageEvent(data, ports) {
      const lifetimes = [];
      listeners.get("message")({ data, ports, waitUntil(p) { lifetimes.push(p); } });
      return Promise.all(lifetimes);
    },
    fetchEvent,
  };
}

function installFetch({ failEssential = false, failOptional = false } = {}) {
  return async (request) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) {
      return new Response('{"build":321}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname.endsWith("/index.html")) {
      return new Response(
        '<meta name="apex-build" content="321"><link rel="stylesheet" href="css/style.css?v=321">' +
          '<link rel="icon" href="assets/icon.png">' +
          '<script src="js/game.js?v=321"></script>',
        { status: 200 },
      );
    }
    if (failEssential && url.pathname.endsWith("/js/game.js")) {
      return new Response("missing", { status: 404 });
    }
    if (failOptional && url.pathname.endsWith("/assets/icon.png")) {
      return new Response("missing", { status: 404 });
    }
    return new Response("asset", { status: 200 });
  };
}

test("install rejects when an essential runtime asset cannot be cached", async () => {
  const harness = createHarness({ fetchImpl: installFetch({ failEssential: true }) });
  harness.stores.set("apex26-320", new Map([["healthy", new Response("old")]]));

  const install = harness.lifecycleEvent("install");

  await assert.rejects(install.done());
  assert.equal(harness.skipped, 0);
  assert.equal(harness.stores.get("apex26-320").has("healthy"), true);
});

test("install tolerates optional asset failures and waits for essential writes before skipping", async () => {
  const heldPut = deferred();
  let held = false;
  const ordinary = installFetch({ failOptional: true });
  const harness = createHarness({
    fetchImpl: async (request, init) =>
      requestKey(request).includes("/assets/pack/manifest.json?b=")
        ? new Response("pack unavailable", { status: 503 })
        : ordinary(request, init),
    putImpl: async (_name, request) => {
      if (!held && requestKey(request).includes("js/game.js")) {
        held = true;
        await heldPut.promise;
      }
    },
  });

  const install = harness.lifecycleEvent("install");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.skipped, 0);

  heldPut.resolve();
  await install.done();

  assert.equal(harness.skipped, 1);
  const current = harness.stores.get("apex26-321");
  assert.equal(current.has(`${ORIGIN}/js/game.js?v=321`), true);
  assert.equal(current.has(`${ORIGIN}/assets/icon.png`), false);
  assert.equal(current.has(`${ORIGIN}/assets/pack/manifest.json?b=321`), false);
});

test("the shell's inert grouped Home sheet is cached at install, so Grouped works offline (#16462)", async () => {
  const tag = /<link id="home-grouped-css"[^>]*>/.exec(await readFile(new URL("../../index.html", import.meta.url), "utf8"))[0];
  const ordinary = installFetch();
  const h = createHarness({ fetchImpl: async (request, init) => {
    const res = await ordinary(request, init);
    return new URL(requestKey(request), `${ORIGIN}/`).pathname === "/index.html" ? new Response(await res.text() + tag, { status: 200 }) : res;
  } });
  await h.lifecycleEvent("install").done();
  assert.equal(h.stores.get("apex26-321").has(`${ORIGIN}/css/home-grouped.css?v=dev`), true);
});

test("GLX fallback is required and deferred scripts use the runtime build pin", async () => {
  const ordinary = installFetch(), paths = [];
  const h = createHarness({ fetchImpl: async (request) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    paths.push(u.pathname + u.search);
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  const current = h.stores.get("apex26-321");
  // GLX (required) + TLX (critical optional) install-precache; WGX / editor /
  // XR / cam-editor are runtime-only (explicit opt-in) and must not inflate
  // first-title install.
  for (const family of ["glx", "three"]) {
    const files = paths.filter((p) => p.startsWith(`/js/render/${family}/`));
    assert.ok(files.length > 0, `${family} deferred family was cached`);
    assert.ok(files.every((p) => p.endsWith("?v=321")), `${family} URLs match loadBackendScripts pins`);
    assert.ok(files.every((p) => current.has(ORIGIN + p)));
  }
  const runtimeOnlyPrefixes = ["/js/render/webgpu/", "/js/editor/", "/js/xr/"];
  for (const prefix of runtimeOnlyPrefixes) {
    const hits = paths.filter((p) => p.startsWith(prefix));
    assert.deepEqual(hits, [], `${prefix} must not be install-precached (runtime-only opt-in)`);
    assert.ok(![...current.keys()].some((k) => k.includes(prefix)),
      `${prefix} keys must be absent from the settled install cache`);
  }
  const camEditorInstall = paths.filter((p) =>
    /\/js\/camera\/(tuner-panel|flyby-editor)\.js/.test(p));
  assert.deepEqual(camEditorInstall, [],
    "camera tuner/flyby-editor must not be install-precached (runtime-only opt-in)");
  assert.ok(![...current.keys()].some((k) => /\/js\/camera\/(tuner-panel|flyby-editor)\.js/.test(k)),
    "camera editor keys must be absent from the settled install cache");
  const broken = createHarness({ fetchImpl: (request) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    return u.pathname.startsWith("/js/render/glx/") ? Promise.resolve(new Response("missing", { status: 404 })) : ordinary(request);
  } });
  await assert.rejects(broken.lifecycleEvent("install").done(), /essential|cache|precache|fetch/i);
  assert.equal(broken.skipped, 0, "missing offline fallback must not activate a new worker");
});

// #10266: the required renderer set comes from the manifest, whatever directory a member lives in. Every
// DEFERRED.webgl2 member and every DEFERRED.three member outside TLX's own js/render/three/ (lod-select,
// soft-waiters) is cached under its loader pin, and a miss on any ONE of them fails the install: no SETTLED,
// no offline-status claiming a complete core.
test("every GLX and shared renderer DEFERRED member is required: one miss leaves the generation unsettled", async () => {
  const { DEFERRED } = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const expected = [...new Set([...DEFERRED.webgl2, ...DEFERRED.three.filter((f) => !f.startsWith("js/render/three/"))])];
  const shared = expected.filter((f) => !/^js\/render\/(glx|three)\//.test(f));
  assert.deepEqual(["js/render/shared/lod-select.js", "js/render/shared/soft-waiters.js"].filter((f) => !shared.includes(f)), [],
    "the manifest still routes the shared helpers through DEFERRED");
  const ordinary = installFetch(), paths = [];
  const h = createHarness({ fetchImpl: async (request) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    paths.push(u.pathname + u.search);
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  const current = h.stores.get("apex26-321");
  const status = await current.get(`${ORIGIN}/__apex_offline_status__`).clone().json();
  for (const f of expected) {
    const hit = paths.find((p) => p.startsWith(`/${f}?`));
    assert.ok(hit && hit.endsWith("?v=321"), `${f} fetched under the loadBackendScripts pin`);
    assert.ok(current.has(ORIGIN + hit), `${f} cached under ${hit}`);
  }
  assert.deepEqual(expected.filter((f) => !status.required.includes(f + "?v=321")), [], "each is in the install's required set");
  for (const f of shared) {
    const broken = createHarness({ fetchImpl: (request) => {
      const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      return u.pathname === `/${f}` ? Promise.resolve(new Response("missing", { status: 404 })) : ordinary(request);
    } });
    await assert.rejects(broken.lifecycleEvent("install").done(), undefined, `a ${f} miss must fail the install`);
    assert.equal(broken.skipped, 0, `a ${f} miss must not activate the new worker`);
    const gen = broken.stores.get("apex26-321");
    assert.ok(!gen || !gen.has(`${ORIGIN}/__apex_install_settled__`), `a ${f} miss must not write SETTLED`);
  }
});

test("the background install pool fetches race-entry bundles before circuits + scenery, at low priority (#4219 A)", async () => {
  const ordinary = installFetch(), calls = [];
  const h = createHarness({ fetchImpl: async (request, init) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    calls.push({ path: u.pathname, priority: init && init.priority });
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  const first = (prefix) => calls.findIndex((c) => c.path.startsWith(prefix));
  const scenery = first("/js/circuits/scenery/");
  const circuit = first("/js/circuits/");
  const order = ["/js/race/", "/js/track/build-worker.js", "/js/track/scenery/", "/js/audio/"].map((p) => [p, first(p)]);
  assert.equal(scenery > 0, true, "scenery is still install-precached");
  assert.deepEqual(order.filter(([, at]) => at < 0 || at > circuit || at > scenery), [],
    `race-entry bundles start before the first circuit (#${circuit}) / scenery (#${scenery}) fetch`);
  const background = calls.filter((c) => c.path.startsWith("/js/circuits/") || c.path.startsWith("/js/race/"));
  assert.deepEqual([...new Set(background.map((c) => c.priority))], ["low"], "optional install fetches ask for low priority");
});

// #15363 R2: a plain address (a Learn script, manifest.json, an icon) keeps its name when its bytes change, so an
// install that reads the HTTP cache can file the previous deploy's copy in the new generation.
test("an optional file at a plain address is revalidated at install; a hashed or path-pinned one is not", async () => {
  const ordinary = installFetch(), modes = new Map();
  const h = createHarness({ fetchImpl: async (request, init) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (init && init.priority === "low") modes.set(u.pathname.slice(1) + u.search, init.cache);
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  for (const f of ["learn/replay.js", "learn/aero/lab.js", "learn/aero/index.html", "locales/manifest.json", "icons/icon-180.png", "assets/icon.png"]) {
    assert.equal(modes.get(f), "no-cache", `${f} is revalidated`);
  }
  const pinned = [...modes].filter(([u]) => /\?v=|^vendor\/three-\d|\.woff2$/.test(u));
  assert.deepEqual([...new Set(pinned.map(([u]) => u.split("/")[0]))].sort(), ["assets", "js", "vendor"], "hashed scripts, fonts and three.js were all fetched");
  assert.deepEqual(pinned.filter(([, mode]) => mode !== undefined), [], "a pinned URL reads through the HTTP cache");
  const plain = [...modes].filter(([u]) => !u.includes("?") && !pinned.some(([p]) => p === u));
  assert.deepEqual(plain.filter(([, mode]) => mode !== "no-cache"), [], "every other plain address is revalidated");
});

// #15363 R3: a file added to LAZY_CAM_EDITOR is excluded from install, or named here with its reason.
test("every LAZY_CAM_EDITOR file is excluded from install or named as allowed", async () => {
  const { LAZY_CAM_EDITOR } = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const allowed = ["js/camera/cockpit-class.js"];   // the garage and a class car's cockpit load it
  const ordinary = installFetch(), fetched = new Set();
  const h = createHarness({ fetchImpl: async (request) => {
    fetched.add(new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`).pathname.slice(1));
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  assert.deepEqual(LAZY_CAM_EDITOR.filter((f) => fetched.has(f)), allowed);
});

// #14975 E2: a wider isRuntimeOnlyOptional dropped js/career/, js/data/ or js/net/ from the offline install unnoticed.
test("every seeded js file outside the named doors is in the cache after install", async () => {
  const M = createRequire(import.meta.url)("../../tools/manifest.cjs");
  // Doors a race session never opens (sw.js isRuntimeOnlyOptional). A new exclusion is a decision: name it here.
  const doors = new Set([...M.DEFERRED.webgpu, ...M.LAZY_EDITOR, ...M.LAZY_XR,
    "js/lighting/tuner-panel.js", "js/camera/tuner-panel.js", "js/camera/flyby-editor.js"]);
  const kept = ["bahrain", "monza"].map((id) => `js/circuits/scenery/${id}.js`);   // no recents: the default and first race
  const seed = SW_SOURCE.slice(SW_SOURCE.indexOf("const optional = new Set(["), SW_SOURCE.indexOf("/@gen-shell:sw-optional"));
  const seeded = [...new Set([...seed.matchAll(/^\s*"(js\/[^"?]+\.js)"/gm)].map((m) => m[1]))];
  for (const dir of ["js/career/", "js/data/", "js/net/", "js/race/", "js/audio/"]) {
    assert.ok(seeded.some((f) => f.startsWith(dir)), `the seed was read: it lists ${dir}`);
  }
  const h = createHarness({ fetchImpl: installFetch() });
  await h.lifecycleEvent("install").done();
  const cached = new Set([...h.stores.get("apex26-321").keys()].map((k) => new URL(k, `${ORIGIN}/`).pathname.slice(1)));
  const skipped = (f) => doors.has(f) || (f.startsWith("js/circuits/scenery/") && !kept.includes(f));
  assert.deepEqual(seeded.filter((f) => cached.has(f) === skipped(f)), [], "seeded files on the wrong side of the offline install");
});

test("default-off vendors are omitted from the optional precache seed", () => {
  // Rapier (debris opt-in), jsQR (QR scan), trystero (room code) used to ride
  // the install pool (~2.5 MB). They stay reachable via fetch-miss cache.put.
  assert.doesNotMatch(SW_SOURCE, /vendor\/rapier-[\d.]+\/rapier\.mjs/,
    "Rapier must not be install-precached (default apex26.debris is off)");
  assert.doesNotMatch(SW_SOURCE, /vendor\/jsqr-[\d.]+\/jsQR\.js/,
    "jsQR must not be install-precached (QR scan path only)");
  assert.doesNotMatch(SW_SOURCE, /vendor\/trystero-[\d.]+/,
    "trystero must not be install-precached (room-code path only)");
  assert.match(SW_SOURCE, /isRuntimeOnlyOptional/,
    "runtime-only skip helper must exist (seeded for gen-shell, skipped at install)");
  // equal+.test keeps the assertPinsAll tree metric flat; install behaviour
  // above already proves the doors are skipped — these only lock path classes.
  assert.equal(/\|\| \/\^js\\\/editor\\\//.test(SW_SOURCE), true,
    "LAZY_EDITOR must be runtime-only (title door, not first-title install)");
  assert.equal(/\|\| \/\^js\\\/xr\\\//.test(SW_SOURCE), true,
    "LAZY_XR must be runtime-only (ENTER VR door)");
  assert.equal(/tuner-panel\|flyby-editor/.test(SW_SOURCE), true,
    "LAZY_CAM_EDITOR panels must be runtime-only");
  assert.match(SW_SOURCE, /OFF by default|default-off|apex26\.debris/i,
    "Rapier comment must not claim ON by default");
});

test("runtime-only opt-ins still cache.put on first fetch miss", async () => {
  const ordinary = installFetch();
  const harness = createHarness({
    hostname: "example.com", // not DEV_HOST — cache-first path
    fetchImpl: async (request) => {
      const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (u.pathname.includes("/js/render/webgpu/") ||
          u.pathname.includes("/js/editor/") ||
          u.pathname.includes("/js/xr/") ||
          /\/js\/camera\/(tuner-panel|flyby-editor)\.js$/.test(u.pathname) ||
          u.pathname.includes("/vendor/rapier-") ||
          u.pathname.includes("/vendor/jsqr-") ||
          u.pathname.includes("/vendor/trystero-")) {
        return new Response("runtime-asset", { status: 200 });
      }
      return ordinary(request);
    },
  });
  await harness.lifecycleEvent("install").done();
  const name = "apex26-321";
  // New door probes: join path parts so impact-map does not treat this suite
  // as a caller of Designer.open / XrSession.plan / CamTuner helpers.
  const door = (...parts) => `${ORIGIN}/${["js", ...parts].join("/")}?v=321`;
  const probes = [
    `${ORIGIN}/js/render/webgpu/wgx.js?v=321`,
    door("editor", "designer.js"),
    door("xr", "apex-xr.js"),
    door("camera", "tuner-panel.js"),
    `${ORIGIN}/vendor/rapier-0.19.3/rapier.mjs`,
    `${ORIGIN}/vendor/jsqr-1.4.0/jsQR.js`,
    `${ORIGIN}/vendor/trystero-0.25.4/nostr/index.js`,
  ];
  for (const url of probes) {
    assert.equal(harness.stores.get(name).has(url), false,
      `${url} must not be present after install`);
    const ev = harness.fetchEvent(new Request(url));
    const res = await ev.responsePromise;
    assert.equal(res.status, 200);
    await Promise.all(ev.lifetimes);
    assert.equal(harness.stores.get(name).has(url), true,
      `${url} must be runtime-cached on first use`);
  }
});

test("install bypasses the HTTP cache only for mutable shell/version essentials", async () => {
  const seen = [];
  const ordinary = installFetch();
  const harness = createHarness({
    fetchImpl: async (request, init) => {
      seen.push({ request, init: init || {} });
      return ordinary(request);
    },
  });

  await harness.lifecycleEvent("install").done();
  const rows = seen.map((x) => ({
    path: new URL(typeof x.request === "string" ? x.request : x.request.url, `${ORIGIN}/`).pathname,
    cache: x.init.cache,
  }));
  for (const path of ["/index.html", "/version.json"]) {
    const calls = rows.filter((x) => x.path === path);
    assert.ok(calls.length, `${path} should be fetched during install`);
    assert.ok(calls.every((x) => x.cache === "no-store"),
      `${path} is mutable and must never seed a new generation from HTTP cache`);
  }
  // One shell download seeds both shell keys ("./" is the same document).
  assert.equal(rows.filter((x) => x.path === "/index.html").length, 1, "the shell is fetched once per install");
  assert.equal(rows.filter((x) => x.path === "/").length, 0, "\"./\" reuses the parsed shell, no second download");
  const cached = [...harness.stores.values()].find((m) => m.has(`${ORIGIN}/`));
  assert.ok(cached && cached.has(`${ORIGIN}/index.html`), "both shell keys are seeded");
  assert.equal(await cached.get(`${ORIGIN}/`).text(), await cached.get(`${ORIGIN}/index.html`).text());
  const script = rows.find((x) => x.path === "/js/game.js");
  assert.ok(script, "versioned script should be precached");
  assert.equal(script.cache, undefined,
    "versioned assets should still reuse the page's HTTP-cache download");
});

test("a never-settling optional fetch cannot block service-worker installation", async () => {
  const ordinary = installFetch();
  const harness = createHarness({
    immediateTimeoutMs: 4000,
    fetchImpl: (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/assets/icon.png")) return new Promise(() => {});
      return ordinary(request);
    },
  });

  await harness.lifecycleEvent("install").done();
  assert.equal(harness.skipped, 1);
  assert.equal(harness.stores.get("apex26-321").has(`${ORIGIN}/assets/icon.png`), false);
});

test("timed-out optional fetches are aborted before the pool advances", async () => {
  const ordinary = installFetch();
  let aborted = 0;
  const harness = createHarness({
    immediateTimeoutMs: 4000,
    fetchImpl: (request, init = {}) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (!url.pathname.endsWith("/assets/icon.png")) return ordinary(request);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted++;
          reject(new Error("aborted"));
        }, { once: true });
      });
    },
  });

  await harness.lifecycleEvent("install").done();
  assert.equal(aborted, 1);
  assert.equal(harness.skipped, 1);
});

test("install icons have declared PNG dimensions and are seeded for offline use", async () => {
  const root = new URL("..", new URL("..", import.meta.url));
  const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
  const required = [
    { src: "icons/icon-192.png", width: 192, purpose: null },
    { src: "icons/icon-512.png", width: 512, purpose: null },
    { src: "icons/icon-maskable-512.png", width: 512, purpose: "maskable" },
  ];

  for (const expected of required) {
    const icon = manifest.icons.find((entry) => entry.src === expected.src);
    assert.ok(icon, `${expected.src} is missing from manifest.json`);
    assert.equal(icon.sizes, `${expected.width}x${expected.width}`);
    if (expected.purpose) assert.match(icon.purpose || "", new RegExp(`(^|\\s)${expected.purpose}(\\s|$)`));
    const png = await readFile(new URL(expected.src, root));
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
    assert.equal(png.readUInt32BE(16), expected.width);
    assert.equal(png.readUInt32BE(20), expected.width);
    assert.match(SW_SOURCE, new RegExp(`["]${expected.src.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}["]`));
  }

  // audit4 L7: every manifest shortcut icon must be in the optional seed, or an
  // installed PWA that re-asks for it offline misses the OS shortcut artwork.
  const shortcutIcons = [...new Set((manifest.shortcuts || []).flatMap((s) =>
    (s.icons || []).map((i) => i.src).filter(Boolean)))];
  assert.ok(shortcutIcons.length > 0, "manifest shortcuts declare at least one icon");
  for (const src of shortcutIcons) {
    const png = await readFile(new URL(src, root));
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
    assert.match(SW_SOURCE, new RegExp(`["]${src.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}["]`),
      `${src} must be in sw.js optional seed (audit4 L7)`);
  }
});

test("sw.js comments do not keep the audit4 L4 obsolete payload counts", () => {
  // Live shell grew past "145 script tags / ~5.8 MB"; agents copying those
  // figures plan the wrong install budget (docs/archive/notes/system-audit-4/live-site.md L4).
  assert.doesNotMatch(SW_SOURCE, /145 script tags/);
  assert.doesNotMatch(SW_SOURCE, /~5\.8 MB/);
  assert.doesNotMatch(SW_SOURCE, /These three are LAZY_AGENT/);
});

test("cache-first responses return promptly while waitUntil retains the runtime write", async () => {
  const heldPut = deferred();
  const harness = createHarness({
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return new Response("fresh", { status: 200 });
    },
    putImpl: async (_name, request) => {
      if (requestKey(request).endsWith("/assets/sfx.ogg")) await heldPut.promise;
    },
  });
  const request = new Request(`${ORIGIN}/assets/sfx.ogg`);

  const event = harness.fetchEvent(request);
  const state = await Promise.race([
    Promise.all(event.lifetimes).then(() => "settled"),
    new Promise((resolve) => setTimeout(() => resolve("pending"), 0)),
  ]);
  assert.equal(state, "pending");
  const response = await event.responsePromise;
  assert.equal(await response.text(), "fresh");
  heldPut.resolve();
  await Promise.all(event.lifetimes);
  assert.ok(harness.stores.get("apex26-321").has(request.url));
});

test("a stalled version lookup cannot delay a downloaded asset on deployed or dev hosts", async () => {
  for (const hostname of ["apex.test", "localhost"]) {
    const version = deferred();
    const harness = createHarness({ hostname, fetchImpl: async (req) =>
      req === "version.json" ? version.promise : new Response("script") });
    const req = new Request(`${ORIGIN}/js/data/hub.js?v=321`);
    const event = harness.fetchEvent(req);
    assert.equal(event.lifetimes.length, 1, "write lifetime registered during fetch dispatch");
    const response = await Promise.race([event.responsePromise,
      new Promise((resolve) => setTimeout(() => resolve(null), 100))]);
    version.resolve(new Response('{"build":321}'));
    assert.ok(response, hostname + ": response must not wait for version.json");
    assert.equal(await response.text(), "script");
    await Promise.all(event.lifetimes);
    assert.ok(harness.stores.get("apex26-321").has(req.url));
  }
});

test("successful navigation remains attached to waitUntil through its cache write", async () => {
  const heldPut = deferred();
  const harness = createHarness({
    fetchImpl: (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) {
        return Promise.resolve(new Response('{"build":321}', { status: 200 }));
      }
      return Promise.resolve(new Response(
        '<meta name="apex-build" content="321">online shell',
        { status: 200 },
      ));
    },
    putImpl: async (_name, request) => {
      if (requestKey(request) === `${ORIGIN}/race`) await heldPut.promise;
    },
  });
  harness.stores.set(
    "apex26-320",
    new Map([[`${ORIGIN}/index.html`, new Response("offline shell", { status: 200 })]]),
  );

  const event = harness.fetchEvent({
    method: "GET",
    mode: "navigate",
    url: `${ORIGIN}/race`,
  });
  assert.equal(event.lifetimes.length, 1);

  const beforePut = await Promise.race([
    Promise.all(event.lifetimes).then(() => "settled"),
    new Promise((resolve) => setTimeout(() => resolve("pending"), 0)),
  ]);
  assert.equal(beforePut, "pending");

  const response = await event.responsePromise;
  assert.equal(
    await response.text(),
    '<meta name="apex-build" content="321">online shell',
    "network response is available while put remains blocked",
  );
  heldPut.resolve();
  await Promise.all(event.lifetimes);
  assert.equal(
    await (await harness.stores.get("apex26-321").get(`${ORIGIN}/race`)).text(),
    '<meta name="apex-build" content="321">online shell',
  );
});

test("navigation and version 5xx responses fall back to healthy cached entries", async () => {
  const harness = createHarness({
    fetchImpl: async () => new Response("server error", { status: 502 }),
  });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/index.html`, new Response("offline shell", { status: 200 })],
    [`${ORIGIN}/version.json`, new Response('{"build":320}', { status: 200 })],
  ]));

  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` });
  assert.equal(await (await nav.responsePromise).text(), "offline shell");

  const version = harness.fetchEvent(new Request(`${ORIGIN}/version.json?_=${Date.now()}`));
  assert.equal(await (await version.responsePromise).json().then((v) => v.build), 320);
});

test("an online version.json fetch reject does not serve a stale precache", async () => {
  const harness = createHarness({
    navigator: { onLine: true },
    fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/version.json`, new Response('{"build":320}', { status: 200 })],
  ]));

  const version = harness.fetchEvent(new Request(`${ORIGIN}/version.json?_=${Date.now()}`));
  assert.equal((await version.responsePromise).status, 0);
});

test("a slow online navigate serves the precached shell", async () => {
  // navigator.onLine only says a link exists. An installed PWA on a slow link
  // used to lose the 3 s race and get Response.error() — the browser's error
  // page instead of the shell it had precached. The shell's own version guard
  // refreshes it once version.json does answer, so the cached shell is safe.
  const harness = createHarness({
    immediateTimeoutMs: 3000,
    navigator: { onLine: true },
    fetchImpl: () => new Promise(() => {}),
  });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/index.html`, new Response("precached shell", { status: 200 })],
  ]));

  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` });
  const res = await nav.responsePromise;
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "precached shell");
});

test("a dead online shell-bust navigate with no shell at or above b hops to ./ after the bust deadline (#6627)", async () => {
  // The stale shell (< b) is never served under the bust; the bounded BUST_WAIT_MS deadline still ends a fetch that
  // never answers, and the answer is the hop to the plain shell navigation, not the browser's error page.
  const harness = createHarness({
    immediateTimeoutMs: 15000,
    navigator: { onLine: true },
    fetchImpl: () => new Promise(() => {}),
  });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/index.html`, new Response("stale shell", { status: 200 })],
  ]));

  const bust = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` });
  await assertBustHop(await bust.responsePromise);
});

test("a slow-but-alive online shell bust with no cached shell at or above b returns the late network shell (#4924)", async () => {
  // The 3 s fail-fast had nothing to fall back to here, so it only dropped a fetch that answered a moment later:
  // an installed PWA landed on "cannot open the page" after the boot guard or UPDATE READY navigated to ?b=.
  const harness = createHarness({
    immediateTimeoutMs: 3000,
    navigator: { onLine: true },
    fetchImpl: () => new Promise((resolve) => setTimeout(() => resolve(new Response("new shell", { status: 200 })), 50)),
  });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/index.html`, new Response("stale shell", { status: 200 })],
  ]));

  const bust = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` });
  const res = await bust.responsePromise;
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "new shell");
});

test("a deep-link navigation is not cached under its query URL", async () => {
  // Every `?b=` / `?log=` navigation used to be put under its full URL — one
  // entry per distinct query that no fallback ever read back (the offline
  // path matches "index.html"). Only the bare shell URL is written.
  const shell = '<meta name="apex-build" content="321">online shell';
  const harness = createHarness({
    fetchImpl: (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) {
        return Promise.resolve(new Response('{"build":321}', { status: 200 }));
      }
      return Promise.resolve(new Response(shell, { status: 200 }));
    },
  });

  const deep = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?log=data:debug` });
  assert.equal(await (await deep.responsePromise).text(), shell);
  await Promise.all(deep.lifetimes);
  assert.equal(harness.stores.has("apex26-321"), false, "a query navigation opens no cache");

  const bare = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  assert.equal(await (await bare.responsePromise).text(), shell);
  await Promise.all(bare.lifetimes);
  assert.ok(harness.stores.get("apex26-321").has(`${ORIGIN}/`), "the bare shell URL is still written");
});

test("an online cache-first miss rides a slow network instead of erroring", async () => {
  // On a miss there is nothing to fall back to: a fail-fast timeout could only
  // break requests a no-SW page would have completed (slow TTFB), and dropped
  // the late response uncached. The SW now waits for the network on a miss.
  let resolveFetch;
  const harness = createHarness({
    navigator: { onLine: true },
    fetchImpl: (request) => {
      const u = typeof request === "string" ? request : request.url;
      if (u.includes("version.json")) return Promise.resolve(new Response('{"build":7}', { status: 200 }));
      return new Promise((resolve) => { resolveFetch = resolve; });
    },
  });
  const ev = harness.fetchEvent({
    method: "GET",
    mode: "same-origin",
    url: `${ORIGIN}/js/game.js?v=1`,
  });
  while (!resolveFetch) await new Promise((r) => setImmediate(r));  // cache miss resolves first
  resolveFetch(new Response("late asset", { status: 200 }));
  const res = await ev.responsePromise;
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "late asset");
});

test("an online cache-first miss with a dead network returns an error response", async () => {
  const harness = createHarness({
    navigator: { onLine: true },
    fetchImpl: () => Promise.reject(new TypeError("network down")),
  });
  const ev = harness.fetchEvent({
    method: "GET",
    mode: "same-origin",
    url: `${ORIGIN}/js/game.js?v=1`,
  });
  assert.equal((await ev.responsePromise).status, 0);
});

test("a 404 or 500 for a plain asset reaches the page but is never cached (#15229)", async () => {
  const url = `${ORIGIN}/js/game.js?v=1`;
  for (const status of [404, 500, 200]) {
    const harness = createHarness({ fetchImpl: async (request) => requestKey(request).includes("version.json")
      ? new Response('{"build":321}', { status: 200 })
      : new Response(`answer ${status}`, { status }) });
    const ev = harness.fetchEvent(new Request(url));
    const res = await ev.responsePromise;
    assert.equal(res.status, status);
    assert.equal(await res.text(), `answer ${status}`);
    await Promise.all(ev.lifetimes);
    const filed = [...harness.stores.values()].some((store) => store.has(url));
    assert.equal(filed, status === 200, `${status}: only a good answer is filed`);
  }
});

test("a cache-bust navigation answered non-ok hops to ./, never the generic cached shell (#6627)", async () => {
  for (const status of [500, 503, 404]) {
    const harness = createHarness({ navigator: { onLine: true }, fetchImpl: async () => new Response("server error", { status }) });
    harness.stores.set("apex26-old", new Map([
      [`${ORIGIN}/index.html`, new Response("stale shell", { status: 200 })],
    ]));
    const bust = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` });
    await assertBustHop(await bust.responsePromise, `HTTP ${status}`);
  }
  // A deploy under a sub-path hops to that directory, not the origin root.
  const sub = createHarness({ fetchImpl: async () => new Response("unavailable", { status: 503 }) });
  sub.stores.set("apex26-old", new Map([[`${ORIGIN}/index.html`, new Response("stale shell", { status: 200 })]]));
  const res = await sub.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/f1-game/?b=321` }).responsePromise;
  assert.equal(await res.text(), bustHopPage(`${ORIGIN}/f1-game/`));
  // The hop keeps every other query parameter (?log=, deep links); only `b` goes.
  const kept = await sub.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/f1-game/?log=net&b=321&inputdebug=1` }).responsePromise;
  await assertBustHop(kept, "query kept", `${ORIGIN}/f1-game/?log=net&inputdebug=1`);
});

test("a failed cache-bust navigation with no cached shell at all still fails (nothing to hop to)", async () => {
  const harness = createHarness({ navigator: { onLine: true }, fetchImpl: async () => new Response("unavailable", { status: 503 }) });
  const bust = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` });
  assert.equal((await bust.responsePromise).status, 0);
});

// A SPENT ?b= (no newer than the cached shell) is an ordinary query navigation.
// THE SHELL RACE IS 300 ms ONLY WHERE A CACHED SHELL CAN ANSWER. A plain navigation with a cached shell stops waiting
// for a silent host at SHELL_RACE_MS; with no cached shell, and for the `?b=` bust and version.json, the waits are
// the ones above. The harness fires only the SHELL_RACE_MS timer at once, so a branch that still needed 3 s would take 3 s.
const SHELL_RACE_MS = Number(/const SHELL_RACE_MS = (\d+);/.exec(SW_SOURCE)?.[1]);
const lateShell = (ms, body) => () => new Promise((resolve) => setTimeout(() => resolve(new Response(body, { status: 200 })), ms));
test("a plain navigation with a cached shell stops waiting for the network at SHELL_RACE_MS", async () => {
  assert.equal(SHELL_RACE_MS, 300); // Bryce's `decision: #7387 row 8 A` (2026-11-28 02:31Z; was 1000, #6671), not a widened tolerance
  // Which timer answered, not how long it took (#11388): the shell race fires at once, every other wait runs real
  // time and is recorded when it fires. An answer from the 3 s navigation race would show up in `fired`.
  const fired = [];
  const raceTimer = (cb, ms, ...a) => ms === SHELL_RACE_MS
    ? (queueMicrotask(() => cb(...a)), 1)
    : setTimeout(() => { fired.push(ms); cb(...a); }, ms);
  const harness = createHarness({ globals: { setTimeout: raceTimer }, navigator: { onLine: true }, fetchImpl: () => new Promise(() => {}) });
  harness.stores.set("apex26-old", new Map([[`${ORIGIN}/index.html`, new Response("precached shell", { status: 200 })]]));
  const res = await harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` }).responsePromise;
  assert.equal(await res.text(), "precached shell");
  assert.deepEqual(fired, [], "answered at the shell race, not the 3 s navigation race");
});
test("settled fetches release unused service worker race timers", async () => {
  const pending = new Map();
  const harness = createHarness({
    globals: {
      setTimeout(callback, ms) { pending.set(callback, ms); return callback; },
      clearTimeout(handle) { pending.delete(handle); },
    },
    navigator: { onLine: true },
    fetchImpl: async (req) => {
      if (requestKey(req).endsWith("/version.json")) throw new Error("offline");
      return new Response("fresh");
    },
  });
  for (const path of ["/?play", "/?b=999", "/version.json", "/assets/pack/model.bin", "/assets/voice/test.json"]) {
    const mode = path.startsWith("/?") ? "navigate" : "cors";
    const event = harness.fetchEvent({ method: "GET", mode, url: ORIGIN + path });
    const response = await event.responsePromise;
    if (path === "/version.json") assert.equal(response.type, "error");
    else assert.equal(await response.text(), "fresh");
    await Promise.all(event.lifetimes);
  }
  assert.deepEqual([...pending.values()], []);
});
test("a network that answers inside the shell race still wins over the cached shell", async () => {
  const harness = createHarness({ navigator: { onLine: true }, fetchImpl: lateShell(30, "network shell") });
  harness.stores.set("apex26-old", new Map([[`${ORIGIN}/index.html`, new Response("precached shell", { status: 200 })]]));
  const res = await harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` }).responsePromise;
  assert.equal(await res.text(), "network shell");
});
for (const status of [200, 503]) {
  test(`navigation during a slow cache read prefers a usable response (HTTP ${status})`, async () => {
    const url = ORIGIN + "/?track=monza";
    const read = deferred(), network = deferred();
    let pending = false;
    const h = createHarness({
      immediateTimeoutMs: SHELL_RACE_MS,
      navigator: { onLine: true },
      storageMatchImpl(request) {
        if (requestKey(request) === url) { pending = true; return read.promise; }
      },
      fetchImpl: async request => requestKey(request) === url ? network.promise : new Response('{"build":321}'),
    });
    h.stores.set("apex26-321", new Map([[`${ORIGIN}/index.html`, new Response("cached")]]));
    const ev = h.fetchEvent({ method: "GET", mode: "navigate", url });
    let answer;
    ev.responsePromise.then(res => { answer = res; });
    await new Promise(setImmediate);
    assert.equal(pending, true);
    network.resolve(new Response("fresh", { status }));
    await new Promise(setImmediate);
    const servedDuringRead = !!answer;
    read.resolve();
    assert.equal(await (await ev.responsePromise).text(), status === 200 ? "fresh" : "cached");
    assert.equal(servedDuringRead, status === 200);
    await Promise.all(ev.lifetimes);
  });
}
for (const status of [200, 503, 0]) {
  test(`navigation keeps a pending cache read in the shell race when the network returns ${status || "an error"}`, async () => {
    const url = `${ORIGIN}/index.html`;
    const read = deferred(), network = deferred();
    let lookups = 0;
    const h = createHarness({
      immediateTimeoutMs: SHELL_RACE_MS,
      storageMatchImpl(request) {
        if (requestKey(request) !== url) return;
        if (++lookups > 1) throw new Error("cache unavailable");
        return read.promise;
      },
      fetchImpl: async request => requestKey(request) === url + "?track=spa" ? network.promise : new Response('{"build":321}'),
    });
    h.stores.set("apex26-321", new Map([[url, new Response("cached shell")]]));
    const ev = h.fetchEvent({ method: "GET", mode: "navigate", url: url + "?track=spa" });
    await new Promise(setImmediate);
    assert.equal(lookups, 1);
    if (status) network.resolve(new Response("network", { status }));
    else network.reject(new TypeError("offline"));
    await new Promise(setImmediate);
    read.resolve();
    assert.equal(await (await ev.responsePromise).text(), status === 200 ? "network" : "cached shell");
    assert.equal(lookups, 1);
  });
}
test("with no cached shell the navigation keeps waiting past the shell race for the network", async () => {
  const harness = createHarness({ immediateTimeoutMs: SHELL_RACE_MS, navigator: { onLine: true }, fetchImpl: lateShell(150, "first shell") });
  const res = await harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` }).responsePromise;
  assert.equal(await res.text(), "first shell", "the first launch has nothing cached: the late network answer is the page");
});
test("the shell race does not apply to a ?b= bust or to version.json", async () => {
  const harness = createHarness({ immediateTimeoutMs: SHELL_RACE_MS, navigator: { onLine: true },
    fetchImpl: (req) => lateShell(150, /version\.json/.test(req.url || req) ? '{"build":400}' : "new shell")() });
  harness.stores.set("apex26-old", new Map([
    [`${ORIGIN}/index.html`, new Response("stale shell", { status: 200 })],
    [`${ORIGIN}/version.json`, new Response('{"build":1}', { status: 200 })],
  ]));
  const bust = await harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` }).responsePromise;
  assert.equal(await bust.text(), "new shell", "a bust never takes the stale shell early");
  const version = await harness.fetchEvent({ method: "GET", mode: "cors", url: `${ORIGIN}/version.json?_=1` }).responsePromise;
  assert.equal(await version.text(), '{"build":400}', "version.json still waits for the true latest build");
});

// Every update reload (boot guard, UPDATE READY) lands on `?b=<build>`; a tab
// restored or bookmarked there was failed outright offline and on a slow link
// — the browser's error page instead of the precached shell, forever.
function settledShellHarness({ online, fetchImpl }) {
  const harness = createHarness({ immediateTimeoutMs: 3000, navigator: { onLine: online }, fetchImpl });
  harness.stores.set("apex26-321", new Map([
    [`${ORIGIN}/index.html`, new Response("shell 321", { status: 200 })],
    [`${ORIGIN}/version.json`, new Response('{"build":321}', { status: 200 })],
    [`${ORIGIN}/__apex_install_complete__`, new Response("c")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("s")],
  ]));
  return harness;
}
for (const [label, online, fetchImpl] of [
  ["offline", false, () => Promise.reject(new TypeError("offline"))],
  ["on a slow link", true, () => new Promise(() => {})],
]) {
  test(`${label}, a spent ?b= reloads the cached shell; a newer one hops to ./ (#6627)`, async () => {
    for (const b of ["321", "300"]) {
      const h = settledShellHarness({ online, fetchImpl });
      const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=${b}` });
      const res = await nav.responsePromise;
      assert.equal(res.status, 200, `?b=${b} is no newer than the cached 321`);
      assert.equal(await res.text(), "shell 321");
    }
    const h = settledShellHarness({ online, fetchImpl });
    const fresh = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=322` });
    await assertBustHop(await fresh.responsePromise, "a bust newer than the cache never gets the stale shell");
  });
}

// #3284: the cache order is settled-first, so an OLDER settled shell came
// before a NEWER unsettled one that already held index.html — and the first
// shell found below `b` ended the search, failing a bust the newer cache could
// answer. A qualifying shell anywhere in the order wins; none hops to ./ (#6627).
for (const [label, online, fetchImpl] of [
  ["offline", false, () => Promise.reject(new TypeError("offline"))],
  ["on a slow link", true, () => new Promise(() => {})],
]) {
  test(`${label}, a ?b= bust skips an older settled shell for a newer unsettled one (#3284)`, async () => {
    const h = settledShellHarness({ online, fetchImpl });
    h.stores.set("apex26-322", new Map([
      [`${ORIGIN}/index.html`, new Response("shell 322", { status: 200 })],
      [`${ORIGIN}/__apex_install_complete__`, new Response("c")],
    ]));
    const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=322` });
    const res = await nav.responsePromise;
    assert.equal(res.status, 200, "the newer unsettled cache holds a shell >= the bust");
    assert.equal(await res.text(), "shell 322");
    const newer = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=323` });
    await assertBustHop(await newer.responsePromise, "nothing cached is >= 323");
  });
}

// The page strips the spent `b` itself: the boot guard runs on the shell it
// asked for, so ?b= has done its job. Query and hash (#vs= invites) survive.
test("the index.html boot guard removes ?b= from the address bar, keeping query and hash", async () => {
  const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  const guard = html.split("<script>").map((c) => c.split("</script>")[0])
    .find((c) => c.includes('meta[name="apex-build"]') && c.includes("apex26.shellReloadedTo"));
  assert.ok(guard, "the shell version guard script is found");
  for (const [search, want] of [["?log=net&b=105", "/f1-game/?log=net#vs=CODE"], ["?b=105", "/f1-game/#vs=CODE"]]) {
    let replaced = null;
    vm.runInContext(guard, vm.createContext({
      URLSearchParams,
      document: { querySelector: () => ({ content: "105" }) },
      navigator: {},
      location: { pathname: "/f1-game/", search, hash: "#vs=CODE", replace() { throw new Error("no reload: same build"); } },
      history: { state: { k: 1 }, replaceState: (st, _t, u) => { assert.deepEqual(st, { k: 1 }); replaced = u; } },
      fetch: () => new Promise(() => {}),
      sessionStorage: { getItem: () => null, setItem() {} },
    }));
    assert.equal(replaced, want, `${search} → ${want}`);
  }
});

test("install rejects a missing or invalid build instead of creating apex26-0", async () => {
  for (const body of ["{}", '{"build":0}', "not json"]) {
    const harness = createHarness({
      fetchImpl: async (request) => {
        const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
        if (url.pathname.endsWith("/version.json")) return new Response(body, { status: 200 });
        if (url.pathname.endsWith("/index.html")) return new Response("<script src=\"js/game.js?v=1\"></script>", { status: 200 });
        return new Response("asset", { status: 200 });
      },
    });
    await assert.rejects(harness.lifecycleEvent("install").done());
    assert.equal(harness.stores.has("apex26-0"), false);
    assert.equal(harness.skipped, 0);
  }
});

// L8-c: install calls skipWaiting LAST (after SETTLED), so a browser never
// activates an unsettled generation — the old activate-only "not settled: no
// claim, no sweep" branch was reachable only by firing activate with no install,
// as these two tests used to. What remains is the ONE guarded sweep
// (sweepStaleCaches), for the real case: a worker restarted between install and
// activate re-reads version.json, and a deploy in that gap names a newer, EMPTY
// generation. It must claim (it is the active worker) but never sweep below a
// generation that holds nothing.
test("activate after a version drift (current generation empty) claims but deletes nothing", async () => {
  const harness = createHarness({ fetchImpl: installFetch() });
  harness.stores.set("apex26-320", new Map([["healthy", new Response("old")]]));
  harness.stores.set("apex26-321", new Map([
    [`${ORIGIN}/__apex_install_complete__`, new Response("complete")],
  ]));

  await harness.lifecycleEvent("activate").done();

  assert.deepEqual(harness.deleted, [], "COMPLETE alone (or nothing) must not delete the previous generation");
  assert.equal(harness.stores.has("apex26-320"), true);
  assert.equal(harness.claimed, 1, "activation always claims; only the sweep is guarded");
});

test("install writes SETTLED before it calls skipWaiting, so activation always meets a settled cache", async () => {
  let settledAtSkip = null;
  const harness = createHarness({ fetchImpl: installFetch({ failOptional: true }) });
  const install = harness.lifecycleEvent("install");
  // Observe the order: poll the store until skipWaiting has been called.
  const watch = (async () => {
    for (let i = 0; i < 400 && harness.skipped === 0; i++) await new Promise((r) => setTimeout(r, 1));
    const store = harness.stores.get("apex26-321");
    settledAtSkip = !!(store && store.has(`${ORIGIN}/__apex_install_settled__`));
  })();
  await install.done(); await watch;
  assert.equal(harness.skipped, 1);
  assert.equal(settledAtSkip, true, "skipWaiting only after the background pool settled");
  const src = SW_SOURCE.replace(/\/\/.*$/gm, "");
  assert.ok(src.indexOf("await self.skipWaiting()") > src.indexOf("cache.put(INSTALL_SETTLED_URL"),
    "skipWaiting is install's last step");
  assert.equal((src.match(/self\.skipWaiting\(\)/g) || []).length, 1, "and the only one");
});

// #15229: the test above reads the cache only after skipWaiting, so a SETTLED written before the optional
// files passed it. An install killed there would count as finished and let the sweep take the last good copy.
test("SETTLED is absent while an optional file is still downloading, and present once it lands", async () => {
  const held = deferred(), asked = deferred();
  const ordinary = installFetch();
  const harness = createHarness({ fetchImpl: async (request, init) => {
    if (requestKey(request) === `${ORIGIN}/assets/icon.png`) { asked.resolve(); await held.promise; }
    return ordinary(request, init);
  } });
  const has = (path) => harness.stores.get("apex26-321").has(`${ORIGIN}/${path}`);
  const install = harness.lifecycleEvent("install");
  await Promise.race([asked.promise, install.done().then(() => assert.fail("the install never asked for the held file"))]);
  await settle();
  assert.equal(has("__apex_install_complete__"), true, "the required files are in");
  assert.ok([...harness.stores.get("apex26-321").keys()].some((k) => k.includes("/js/render/three/")),
    "the install-critical pool lands before the background pool that holds this file");
  assert.equal(has("__apex_install_settled__"), false, "an install with a file still pending is not finished");
  assert.equal(harness.skipped, 0);

  held.resolve();
  await install.done();
  assert.equal(has("assets/icon.png"), true);
  assert.equal(has("__apex_install_settled__"), true);
  assert.equal(harness.skipped, 1);
});

test("activation removes prior caches after a settled successful install", async () => {
  const harness = createHarness({ fetchImpl: installFetch({ failOptional: true }) });
  harness.stores.set("apex26-320", new Map([["healthy", new Response("old")]]));
  harness.stores.set("apex26-322", new Map([["healthy", new Response("newer")]]));
  harness.stores.set("unrelated", new Map());

  await harness.lifecycleEvent("install").done();
  await harness.lifecycleEvent("activate").done();

  assert.deepEqual(harness.deleted, ["apex26-320"]);
  assert.equal(harness.stores.has("apex26-321"), true);
  assert.equal(harness.stores.has("apex26-322"), true, "a stale worker must preserve a newer generation");
  assert.equal(harness.stores.has("unrelated"), true);
  assert.equal(harness.claimed, 1);
});

// #11567 S1: the activate sweep's failure is logged, never fatal: clients.claim() still runs.
test("activate claims clients even when the stale-cache sweep's caches.delete rejects", async () => {
  const posted = [];
  const harness = createHarness({ fetchImpl: installFetch({ failOptional: true }), posted,
    deleteImpl: async () => { throw new Error("delete refused"); } });
  harness.stores.set("apex26-320", new Map([["healthy", new Response("old")]]));
  await harness.lifecycleEvent("install").done();
  await harness.lifecycleEvent("activate").done();
  assert.equal(harness.claimed, 1, "a rejected sweep must not skip clients.claim()");
  assert.ok(posted.some((m) => m.level === "warn" && /activate sweep failed: delete refused/.test(m.msg)), "the failure is logged");
  assert.ok(harness.stores.has("apex26-320"), "the delete really was refused");
});

// #11567 S2: a learn-script lookup that throws (shell body .text()) falls back to the network.
test("a Telemetry Detective script resolves from the network when the cached shell body throws", async () => {
  const harness = createHarness({ fetchImpl: generationFetch({ offline: false }) });
  const brokenShell = { clone: () => brokenShell, ok: true, status: 200, text: async () => { throw new TypeError("body stream failed"); } };
  harness.stores.set("apex26-321", new Map([[`${ORIGIN}/index.html`, brokenShell]]));
  for (const path of ["js/core/mat4.js", "js/data/telemetry-model.js"]) {
    const ev = harness.fetchEvent(new Request(`${ORIGIN}/${path}`));
    const res = await ev.responsePromise;
    assert.equal(await res.text(), "network", `${path} falls back instead of rejecting`);
    await Promise.all(ev.lifetimes);
  }
});

test("a deploy-window cache-name failure must not discard a good response", async () => {
  // currentCacheName() reads version.json; during a Pages deploy window (or
  // behind a captive portal) that read rejects while the actual asset fetch
  // succeeded. The old shape awaited the cache write inside the same try as
  // the response return, so one flaky version.json hard-failed every uncached
  // GET and navigation with a 200 in hand.
  const harness = createHarness({
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) throw new Error("deploy window");
      return new Response("fresh", { status: 200 });
    },
    navigator: { onLine: true },
  });

  const asset = await harness.fetchEvent(new Request(`${ORIGIN}/assets/sfx.ogg`)).responsePromise;
  assert.equal(await asset.text(), "fresh", "cache-first GET must return the good response");

  const nav = await harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` }).responsePromise;
  assert.equal(await nav.text(), "fresh", "navigation must return the good response");
});

// #14975 C3: the test above never lets version.json recover, so a remembered rejection passed it.
test("one failed version.json read does not stop the same worker caching once it recovers", async () => {
  let down = true;
  const h = createHarness({
    fetchImpl: async (request) => {
      if (!requestKey(request).endsWith("/version.json")) return new Response("fresh", { status: 200 });
      if (down) throw new TypeError("offline");
      return new Response('{"build":321}', { status: 200 });
    },
  });
  const load = async (path) => {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/${path}`));
    assert.equal(await (await ev.responsePromise).text(), "fresh");
    await Promise.all(ev.lifetimes);
  };
  await load("assets/first.ogg");
  assert.equal(h.stores.size, 0, "no build name yet: nothing is filed");
  down = false;
  await load("assets/second.ogg");
  assert.equal(h.stores.get("apex26-321")?.has(`${ORIGIN}/assets/second.ogg`), true, "the next read names the build and the file is kept");
});

test("a quota-refused cache write must not discard a good response", async () => {
  const harness = createHarness({
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return new Response("fresh", { status: 200 });
    },
    putImpl: async () => { throw new Error("QuotaExceededError"); },
    navigator: { onLine: true },
  });
  const asset = await harness.fetchEvent(new Request(`${ORIGIN}/assets/sfx.ogg`)).responsePromise;
  assert.equal(await asset.text(), "fresh");
});

test("a hosted preview updates Spotify code and styles without a build bump, keeping the latest offline", async () => {
  let revision = "old";
  const preview = createHarness({
    hostname: "example--3456--preview.chatgpt.site",
    fetchImpl: async req => {
      const path = new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
      if (path === "/js/audio/spotify.js" || path === "/css/tuner.css") {
        if (!revision) throw new TypeError("offline");
        return new Response(revision);
      }
      return installFetch()(req);
    },
  });
  await preview.lifecycleEvent("install").done();
  for (const path of ["js/audio/spotify.js?v=321", "css/tuner.css?v=dev"]) {
    for (const version of ["old", "updated", null]) {
      revision = version;
      const event = preview.fetchEvent(new Request(ORIGIN + "/" + path));
      const response = await event.responsePromise;
      await Promise.all(event.lifetimes);
      assert.equal(await response.text(), version || "updated", path + " revision " + version);
    }
  }
});

// The committed shell reads `?v=dev` for every asset (tools/gen/gen-shell.mjs);
// hashes exist only in the deploy's staged copy. A cache-first worker on a
// dev host would therefore pin the first js/css it saw for the life of the
// cache generation, so sw.js goes network-first there and keeps the cache as
// the offline fallback. Playwright pages run on 127.0.0.1 and exercise it.
test("a dev host fetches assets network-first and falls back to the cache offline", async () => {
  // install: the stock fixture precaches js/game.js?v=321 as "asset";
  // live: the network serves a newer copy; offline: the network throws.
  let phase = "install";
  const fetchImpl = async (request) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (phase !== "install" && url.pathname.endsWith("/js/game.js")) {
      if (phase === "offline") throw new TypeError("offline");
      return new Response("fresh-from-network", { status: 200 });
    }
    return installFetch()(request);
  };
  const dev = createHarness({ fetchImpl, hostname: "127.0.0.1" });
  await dev.lifecycleEvent("install").done();
  phase = "live";
  const hit = dev.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=321`));
  assert.equal(await (await hit.responsePromise).text(), "fresh-from-network",
    "on a dev host the network wins over the precached copy");
  phase = "offline";
  const miss = dev.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=321`));
  assert.equal(await (await miss.responsePromise).text(), "fresh-from-network",
    "offline, the network-first branch falls back to what it last cached");
  // #11628 R5: the network-first branch is same-origin only because the cross-origin return above it is.
  phase = "live";
  const foreign = dev.fetchEvent(new Request("https://api.jolpi.ca/ergast/f1/current.json"));
  assert.equal(foreign.responsePromise, undefined, "a dev host never answers a cross-origin fetch (no respondWith)");

  phase = "install";
  const prod = createHarness({ fetchImpl, hostname: "brycejmurrin.github.io" });
  await prod.lifecycleEvent("install").done();
  phase = "live";
  const cached = prod.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=321`));
  assert.equal(await (await cached.responsePromise).text(), "asset",
    "on the deployed host the content-hashed precache is served cache-first");
});

// TWO GENERATIONS COEXIST FOR LONGER THAN `activate` ASSUMES. The old worker
// reads version.json lazily, so mid-deploy a fetch can open a cache under the
// NEWER build's name while the previous generation is still on disk, and
// `activate` is the only sweep. caches.match() walks caches in CREATION order,
// so an unversioned key (index.html, version.json) was answered from the OLDEST
// generation. Matching now prefers the current build, then newest first.
function generationFetch(state) {
  return async (request) => {
    if (state.offline) throw new TypeError("offline");
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
    return new Response("network", { status: 200 });
  };
}

test("an offline fallback prefers the current generation's shell over an older one", async () => {
  const state = { offline: false };
  const harness = createHarness({ fetchImpl: generationFetch(state) });
  // 320 is created FIRST, so a creation-order caches.match() reaches it first.
  harness.stores.set("apex26-320", new Map([
    [`${ORIGIN}/index.html`, new Response("old shell", { status: 200 })],
    [`${ORIGIN}/version.json`, new Response('{"build":320}', { status: 200 })],
  ]));
  harness.stores.set("apex26-321", new Map([
    [`${ORIGIN}/index.html`, new Response("current shell", { status: 200 })],
    [`${ORIGIN}/version.json`, new Response('{"build":321}', { status: 200 })],
  ]));
  // One ordinary online navigation resolves the worker's build name.
  const warm = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await warm.responsePromise; await Promise.all(warm.lifetimes);

  state.offline = true;
  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` });
  assert.equal(await (await nav.responsePromise).text(), "current shell");
  const version = harness.fetchEvent(new Request(`${ORIGIN}/version.json?_=1`));
  assert.equal((await (await version.responsePromise).json()).build, 321);
});

test("with the build still unknown, the newest generation answers first", async () => {
  const harness = createHarness({ fetchImpl: generationFetch({ offline: true }) });
  harness.stores.set("apex26-320", new Map([[`${ORIGIN}/index.html`, new Response("old shell", { status: 200 })]]));
  harness.stores.set("apex26-321", new Map([[`${ORIGIN}/index.html`, new Response("newer shell", { status: 200 })]]));
  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` });
  assert.equal(await (await nav.responsePromise).text(), "newer shell");
});

// #7918 m13 (#8328 row 6): a worker restarted between install and activate has no
// memoised name, and offline the no-store version.json read rejects. Activation must
// still claim, from the newest SETTLED local generation, and sweep nothing.
function offlineActivateHarness({ fetchImpl, ...rest } = {}) {
  const h = createHarness({ fetchImpl: fetchImpl || (async () => { throw new TypeError("offline"); }), ...rest });
  h.stores.set("apex26-319", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.set("apex26-321", new Map([["a", new Response("x")]]));   // newer but never settled
  return h;
}

test("activate offline with no memoised name still claims, naming the newest settled generation", async () => {
  const posted = [];
  const h = offlineActivateHarness({ posted });
  await h.lifecycleEvent("activate").done();
  await settle();
  assert.equal(h.claimed, 1, "a rejected version.json read must not skip clients.claim()");
  assert.deepEqual(h.deleted, [], "no known name: the guarded sweep deletes nothing");
  assert.deepEqual(posted.map((m) => m.msg), ["activate offline: offline; serving apex26-320", "activated apex26-320"]);
});

test("activate offline with no settled generation on the device still fails", async () => {
  const h = createHarness({ fetchImpl: async () => { throw new TypeError("offline"); } });
  h.stores.set("apex26-321", new Map([["a", new Response("x")]]));
  await assert.rejects(h.lifecycleEvent("activate").done(), /offline/);
  assert.equal(h.claimed, 0);
});

test("activate on a swKill version.json does not fall back to a local generation", async () => {
  const h = offlineActivateHarness({ fetchImpl: async () => new Response('{"build":321,"swKill":true}', { status: 200 }) });
  await assert.rejects(h.lifecycleEvent("activate").done(), /swKill/);
  assert.equal(h.claimed, 0, "a retired worker never claims");
});

// #8642: on lie-fi the read HANGS instead of rejecting. The wait is bounded
// (ACTIVATE_NET_MS); the timeout takes the same local fallback, so the worker claims.
const ACTIVATE_NET_MS = Number(/const ACTIVATE_NET_MS = (\d+);/.exec(SW_SOURCE)?.[1]);

test("activate with a version.json read that never settles claims within the bound and sweeps nothing", async () => {
  assert.ok(ACTIVATE_NET_MS > 0 && ACTIVATE_NET_MS <= 2000, "activate's network wait is a short bound");
  const posted = [];
  const h = offlineActivateHarness({ posted, fetchImpl: () => new Promise(() => {}), immediateTimeoutMs: ACTIVATE_NET_MS });
  await h.lifecycleEvent("activate").done();
  await settle();
  assert.equal(h.claimed, 1, "a hanging version.json read must not block clients.claim()");
  assert.deepEqual(h.deleted, [], "no known name: the guarded sweep deletes nothing");
  assert.deepEqual(posted.map((m) => m.msg), [
    `activate offline: version.json read timed out after ${ACTIVATE_NET_MS} ms; serving apex26-320`, "activated apex26-320"]);
});

test("activate: a swKill answer inside the bound still fails activation", async () => {
  const kill = () => new Promise((resolve) => setTimeout(() => resolve(new Response('{"build":321,"swKill":true}', { status: 200 })), 5));
  const h = createHarness({ fetchImpl: kill });
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  await assert.rejects(h.lifecycleEvent("activate").done(), /swKill/);
  assert.equal(h.claimed, 0, "the timer never masks a kill");
});

function sweepHarness({ complete, settled = complete, clientWindows } = {}) {
  const harness = createHarness({ fetchImpl: generationFetch({ offline: false }), clientWindows });
  harness.stores.set("apex26-319", new Map([["a", new Response("x")]]));
  harness.stores.set("apex26-320", new Map([
    ["a", new Response("x")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  harness.stores.set("apex26-321", new Map([
    ...(complete ? [[`${ORIGIN}/__apex_install_complete__`, new Response("complete")]] : []),
    ...(settled ? [[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]] : []),
  ]));
  harness.stores.set("apex26-322", new Map([["a", new Response("x")]]));   // a newer, still-installing generation
  harness.stores.set("someone-else", new Map([["a", new Response("x")]]));
  return harness;
}
async function twoFetches(harness) {
  for (let i = 0; i < 2; i++) {
    const ev = harness.fetchEvent(new Request(`${ORIGIN}/assets/sfx-${i}.ogg`));
    await ev.responsePromise; await Promise.all(ev.lifetimes);
  }
}

test("stale generations are swept from the fetch path once the current one is complete", async () => {
  const harness = sweepHarness({ complete: true, clientWindows: 0 });
  await twoFetches(harness);   // the first resolves the build name, the second sweeps
  assert.deepEqual(harness.deleted.slice().sort(), ["apex26-319", "apex26-320"]);
  assert.ok(harness.stores.has("apex26-322"), "a NEWER generation is never deleted by an older name");
  assert.ok(harness.stores.has("someone-else"), "only apex26-* caches are ours");
  assert.ok(harness.stores.has("apex26-321"));
  await twoFetches(harness);
  assert.equal(harness.deleted.length, 2, "one sweep per worker lifetime, not one per fetch");
});

test("the fetch-path sweep keeps one settled prior generation while a window client remains (#2194)", async () => {
  const harness = sweepHarness({ complete: true, clientWindows: 1 });
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, ["apex26-319"], "N-2 and older go; N-1 stays for the open tab");
  assert.ok(harness.stores.has("apex26-320"));
});

test("a sweep that kept the prior generation drops it on the next navigation once every window has closed", async () => {
  const harness = sweepHarness({ complete: true, clientWindows: 1 });
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, ["apex26-319"], "N-1 stays while a window is open");
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, ["apex26-319"], "asset fetches do not resweep while that window remains");
  harness.setClientWindows(0);
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, ["apex26-319"], "asset fetches stay quiet after the window closes");
  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise;
  await Promise.all(nav.lifetimes);
  const droppedPrev = harness.deleted.indexOf("apex26-320") >= 0;
  assert.equal(droppedPrev, true, "the next navigation drops the predecessor once no window remains");
  assert.equal(harness.stores.has("apex26-321"), true, "the current settled generation stays");
  assert.equal(harness.stores.has("apex26-322"), true, "a newer installing generation is still kept");
  assert.equal(harness.stores.has("someone-else"), true, "only apex26-* generations are swept");
});

for (const lifecycle of ["fetch", "activate"]) {
  for (const clientWindows of [0, 1]) {
    test(`${lifecycle} sweep retains the newest settled cache across build gaps (windows=${clientWindows})`, async () => {
      let offline = false;
      const h = createHarness({ clientWindows, fetchImpl: (request) => offline
        ? Promise.reject(new TypeError("offline")) : generationFetch({ offline: false })(request) });
      const voice = `${ORIGIN}/assets/voice/bella-radio.bin`;
      const kept = `${ORIGIN}/assets/voice/george.bin`;
      h.stores.set("apex26-voice", new Map([[kept, new Response("voice cache")]]));
      for (const build of [290, 300, 319, 320, 321, 322]) {
        h.stores.set(`apex26-${build}`, new Map([
          ...([290, 300, 321].includes(build) ? [[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]] : []),
          ...(build === 300 ? [[voice, new Response("downloaded voice")]] : []),
        ]));
      }
      if (lifecycle === "activate") await h.lifecycleEvent("activate").done();
      else await twoFetches(h);
      assert.deepEqual(h.deleted.slice().sort(), clientWindows
        ? ["apex26-290", "apex26-319", "apex26-320"]
        : ["apex26-290", "apex26-300", "apex26-319", "apex26-320"]);
      assert.ok(h.stores.has("apex26-322"), "newer installing cache is never swept");
      assert.ok(h.stores.has("apex26-voice"), "the voice cache is outside the generations: never swept (audit4 B8)");
      offline = true;
      const keptEvent = h.fetchEvent(new Request(kept));
      assert.equal(await (await keptEvent.responsePromise).text(), "voice cache");
      await Promise.all(keptEvent.lifetimes);
      const event = h.fetchEvent(new Request(voice));
      const response = await event.responsePromise;
      if (clientWindows) assert.equal(await response.text(), "downloaded voice");
      else assert.equal(response.status, 0);
      await Promise.all(event.lifetimes);
    });
  }
}

// #11300 H3: activate's sweep and a fetch-path maybeSweep share one in-flight sweep.
test("a fetch that lands while activate sweeps joins that sweep instead of starting a second", async () => {
  let gated = false, arrived = 0, release;
  const gate = new Promise((r) => { release = r; });
  const settledKey = `${ORIGIN}/__apex_install_settled__`;
  // Every sweep parks at its SETTLED check on the current generation while gated, so two could overlap.
  const h = createHarness({ fetchImpl: generationFetch({ offline: false }), clientWindows: 0,
    storageMatchImpl: async (request, options) => {
      if (gated && options && options.cacheName === "apex26-321" && requestKey(request) === settledKey) { arrived++; await gate; }
    } });
  for (const [k, v] of sweepHarness({ complete: true, settled: false }).stores) h.stores.set(k, v);
  await twoFetches(h);   // learns the build name; an unsettled current generation sweeps nothing
  assert.deepEqual(h.deleted, []);
  h.stores.get("apex26-321").set(settledKey, new Response("settled"));
  gated = true;
  const act = h.lifecycleEvent("activate");
  for (let i = 0; i < 400 && !arrived; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(arrived, 1, "activate's sweep is parked at the gate");
  // An asset fetch, not a navigation: a navigation also runs the repair probe, which reads SETTLED itself.
  const nav = h.fetchEvent(new Request(`${ORIGIN}/assets/sfx-2.ogg`));
  await new Promise((r) => setTimeout(r, 20));
  release();
  await act.done();
  await nav.responsePromise; await Promise.all(nav.lifetimes);
  assert.equal(arrived, 1, "the fetch joined the in-flight sweep instead of starting its own");
  assert.deepEqual(h.deleted.slice().sort(), ["apex26-319", "apex26-320"], "each stale generation deleted once");
});

// #14977 row 1: a full disk refuses an optional put, the install settles anyway, and the sweep
// used to delete the predecessor that held the last good copy.
test("an optional file the quota refused is not swept away with the old generation (#14977)", async () => {
  const monza = hash12("body of js/circuits/monza.js"), key = `${ORIGIN}/js/circuits/monza.js?v=${monza}`;
  let full = true;
  const net = lazyShellFetch({ "js/circuits/monza.js": monza });
  const state = { offline: false };
  const h = createHarness({ clientWindows: 0, workerURL: `${ORIGIN}/sw.js?v=322`, globals: { crypto: webcrypto },
    fetchImpl: (req, init) => state.offline ? Promise.reject(new TypeError("offline")) : net(req, init),
    putImpl: (name, request) => {
      if (full && name === "apex26-322" && requestKey(request) === key) throw new DOMException("full", "QuotaExceededError");
    } });
  h.stores.set("apex26-320", new Map([["a", new Response("x")], [`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.set("apex26-321", new Map([
    [key, new Response("body of js/circuits/monza.js")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  await h.lifecycleEvent("install").done();
  assert.ok(h.stores.get("apex26-322").has(`${ORIGIN}/__apex_install_settled__`), "the install still settles");
  assert.ok(!h.stores.get("apex26-322").has(key), "the refused put left a hole");
  await h.lifecycleEvent("activate").done();
  assert.deepEqual(h.deleted, ["apex26-320"], "only the generation holding nothing the new one lacks goes");
  assert.deepEqual([...h.stores.get("apex26-321").keys()], [key], "the kept generation is pruned to the files still owed");
  state.offline = true;
  const off = h.fetchEvent(new Request(key));
  assert.equal(await (await off.responsePromise).text(), "body of js/circuits/monza.js", "the file still answers offline");
  await Promise.all(off.lifetimes);
  // Room again: the next navigation copies the file across and the old generation goes.
  full = false; state.offline = false;
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise; await Promise.all(nav.lifetimes);
  assert.deepEqual(h.deleted, ["apex26-320", "apex26-321"]);
  state.offline = true;
  const later = h.fetchEvent(new Request(key));
  assert.equal(await (await later.responsePromise).text(), "body of js/circuits/monza.js");
  await Promise.all(later.lifetimes);
});

test("the rescue frees room by pruning, leaves bare keys alone and survives a corrupt record (#14977)", async () => {
  const monza = hash12("body of js/circuits/monza.js"), key = `${ORIGIN}/js/circuits/monza.js?v=${monza}`;
  const settled = [`${ORIGIN}/__apex_install_settled__`, new Response("settled")], filler = `${ORIGIN}/assets/filler.bin`;
  const run = async ({ putImpl, corrupt, clientWindows = 0 }) => {
    const h = createHarness({ clientWindows, workerURL: `${ORIGIN}/sw.js?v=322`, globals: { crypto: webcrypto },
      fetchImpl: lazyShellFetch({ "js/circuits/monza.js": monza }), putImpl: (...a) => putImpl && putImpl(h, ...a) });
    h.stores.set("apex26-320", new Map([[key, new Response("body of js/circuits/monza.js")], settled]));
    h.stores.set("apex26-321", new Map([[key, new Response("body of js/circuits/monza.js")], [filler, new Response("x")],
      [`${ORIGIN}/manifest.json`, new Response("old manifest")], settled]));
    await h.lifecycleEvent("install").done();
    if (corrupt) h.stores.get("apex26-322").set(`${ORIGIN}/__apex_offline_status__`, new Response("not json"));
    await h.lifecycleEvent("activate").done();
    return h;
  };
  // The disk has room for the file only once the old generation's other entries are gone.
  const tight = await run({ putImpl: (h, name, request) => {
    const k = requestKey(request);
    if (name === "apex26-322" && (k === key || k.endsWith("/manifest.json")) && h.stores.get("apex26-321")?.has(filler)) throw new DOMException("full", "QuotaExceededError");
  } });
  assert.deepEqual(tight.deleted.slice().sort(), ["apex26-320", "apex26-321"], "pruning freed the room, so nothing is kept");
  assert.ok(tight.stores.get("apex26-322").has(key));
  assert.ok(!tight.stores.get("apex26-322").has(`${ORIGIN}/manifest.json`), "an old deploy's bare file is never copied forward");
  const corrupt = await run({ corrupt: true, putImpl: (h, name, request) => {
    if (name === "apex26-322" && requestKey(request) === key) throw new DOMException("full", "QuotaExceededError");
  } });
  assert.deepEqual(corrupt.deleted.slice().sort(), ["apex26-320", "apex26-321"], "an unreadable record does not stop the sweep");
  // An open window retains N-1, which holds the file: N-2 is not kept beside it.
  const open = await run({ clientWindows: 1, putImpl: (h, name, request) => {
    if (name === "apex26-322" && requestKey(request) === key) throw new DOMException("full", "QuotaExceededError");
  } });
  assert.deepEqual(open.deleted, ["apex26-320"]);
});

test("with no window clients, the sweep also deletes the immediate prior generation", async () => {
  const harness = sweepHarness({ complete: true, clientWindows: 0 });
  await twoFetches(harness);
  assert.deepEqual(harness.deleted.slice().sort(), ["apex26-319", "apex26-320"]);
});

test("no fetch-path sweep between the essential marker and the optional pool (SETTLED gates the sweep)", async () => {
  const harness = sweepHarness({ complete: true, settled: false });
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, [], "an old active worker must not delete its own cache while the new install is still seeding lazy assets");
});

// #15229: every generation holds its own shell, so the answer names the one the launch opened.
async function offlineLaunchShell(generations) {
  const h = createHarness({ fetchImpl: generationFetch({ offline: true }) });
  for (const [build, marker] of generations) {
    h.stores.set(`apex26-${build}`, new Map([
      [`${ORIGIN}/index.html`, new Response(`shell ${build}`)],
      ...(marker ? [[`${ORIGIN}/__apex_install_${marker}__`, new Response(marker)]] : []),
    ]));
  }
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  const text = await (await nav.responsePromise).text();
  await Promise.all(nav.lifetimes);
  return text;
}

test("offline, a FINISHED install outranks a newer half-written generation", async () => {
  assert.equal(await offlineLaunchShell([[320, "settled"], [322, null]]), "shell 320");
});

test("offline, a COMPLETE generation ranks below a SETTLED one and above one with no marker", async () => {
  assert.equal(await offlineLaunchShell([[320, "settled"], [322, "complete"]]), "shell 320");
  assert.equal(await offlineLaunchShell([[320, "complete"], [322, null]]), "shell 320");
});

test("no fetch-path sweep while the current generation is incomplete", async () => {
  const harness = sweepHarness({ complete: false });
  await twoFetches(harness);
  assert.deepEqual(harness.deleted, [], "never strand a client on an unfinished cache");
});

test("a worker that outlived a deploy does not write the new build's shell into its old cache", async () => {
  // currentCacheName() is remembered for the worker's life, so a query-less
  // navigation after a deploy put build N+1's shell into apex26-N — and
  // offline, that shell's ?v= scripts were in no settled cache (bug hunt
  // 2026-09-26). The shell is written only where its apex-build matches.
  let BUILD = 5, ONLINE = true;
  const shell = (b) => `<meta name="apex-build" content="${b}"><script src="js/game.js?v=h${b}"></script>`;
  const net = async (request) => {
    if (!ONLINE) throw new TypeError("Failed to fetch");
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) return new Response(JSON.stringify({ build: BUILD }), { status: 200 });
    if (url.pathname === "/" || url.pathname.endsWith("/index.html")) return new Response(shell(BUILD), { status: 200 });
    if (url.pathname.endsWith("/js/game.js")) return new Response("game@" + url.search, { status: 200 });
    return new Response("asset", { status: 200 });
  };
  const h = createHarness({ fetchImpl: net, navigator: { get onLine() { return ONLINE; } } });
  await h.lifecycleEvent("install").done();
  await h.lifecycleEvent("activate").done();
  BUILD = 6;
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise; await Promise.all(nav.lifetimes);
  const stored = h.stores.get("apex26-5").get(`${ORIGIN}/`);
  assert.ok(!stored || !(await stored.clone().text()).includes('content="6"'), "build 6's shell must not land in apex26-5");
  ONLINE = false;
  const off = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  const html = await (await off.responsePromise).text();
  const src = html.match(/src="([^"]+)"/)[1];
  const js = h.fetchEvent({ method: "GET", mode: "no-cors", url: `${ORIGIN}/${src}` });
  assert.notEqual((await js.responsePromise).type, "error", "the offline shell's own scripts are cached");
});

// Cache-order memo (sw.js cacheOrder): caches.keys() + two marker lookups per
// generation used to run on every cache-first request.
test("the cache order is computed once per worker, not once per request", async () => {
  const h = createHarness({ fetchImpl: generationFetch({ offline: true }) });
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/a.js`, new Response("old", { status: 200 })]]));
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/a.js`, new Response("new", { status: 200 })]]));
  for (let i = 0; i < 5; i++) {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/a.js`));
    assert.equal(await (await ev.responsePromise).text(), "new", "newest generation still answers first");
    await Promise.all(ev.lifetimes);
  }
  assert.equal(h.keysCalls, 1, "five cache-first hits share one caches.keys() walk");
});

test("the memoised cache order is dropped when the sweep deletes generations", async () => {
  const h = sweepHarness({ complete: true, clientWindows: 0 });
  await twoFetches(h);   // resolves the name, then sweeps 319/320
  assert.equal(h.deleted.length, 2);
  const before = h.keysCalls;
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/sfx-0.ogg`));
  await ev.responsePromise; await Promise.all(ev.lifetimes);
  assert.ok(h.keysCalls > before, "the lookup after a sweep re-reads the cache set");
});

test("activation drops the memoised order, and a cache the order never listed still answers", async () => {
  const h = createHarness({ fetchImpl: installFetch() });
  await h.lifecycleEvent("install").done();
  const warm = h.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=321`));
  assert.equal(await (await warm.responsePromise).text(), "asset");
  const before = h.keysCalls;
  await h.lifecycleEvent("activate").done();
  const again = h.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=321`));
  assert.equal(await (await again.responsePromise).text(), "asset");
  assert.ok(h.keysCalls > before + 1, "activate reads keys once itself, and the next lookup recomputes the order");
  h.stores.set("elsewhere", new Map([[`${ORIGIN}/late.js`, new Response("late", { status: 200 })]]));
  const late = h.fetchEvent(new Request(`${ORIGIN}/late.js`));
  assert.equal(await (await late.responsePromise).text(), "late");
});

// No navigation preload: a preloaded navigation goes through the HTTP cache, so a
// just-deployed shell could come back stale. The shell REVALIDATES instead
// ("no-cache": always a conditional request, a 304 reuses the HTTP-cached copy).
// https://developer.mozilla.org/en-US/docs/Web/API/NavigationPreloadManager
test("the worker never enables navigation preload and a plain navigation revalidates (no-cache)", async () => {
  assert.doesNotMatch(SW_SOURCE, /navigationPreload|preloadResponse/);
  const seen = [];
  const net = async (request, init) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
    seen.push(init && init.cache);
    return new Response("network shell", { status: 200 });
  };
  const h = createHarness({ fetchImpl: net });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  await h.lifecycleEvent("activate").done();
  seen.length = 0;
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` },
    { preloadResponse: Promise.resolve(new Response("preloaded shell", { status: 200 })) });
  assert.equal(await (await nav.responsePromise).text(), "network shell");
  await Promise.all(nav.lifetimes);
  assert.deepEqual(seen, ["no-cache"]);
});

test("the ?b= shell bust ignores the preload and keeps its own no-store fetch", async () => {
  const seen = [];
  const net = async (request, init) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
    seen.push(init && init.cache);
    return new Response("fresh shell", { status: 200 });
  };
  const h = createHarness({ fetchImpl: net });
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=9` },
    { preloadResponse: Promise.resolve(new Response("preloaded shell", { status: 200 })) });
  assert.equal(await (await nav.responsePromise).text(), "fresh shell");
  await Promise.all(nav.lifetimes);
  assert.deepEqual(seen, ["no-store"]);
});

// WORKER -> PAGE LOG CHANNEL. The worker has no `Log`, so it posts
// { type: "apex-sw-log", level, msg } for lifecycle failures only; index.html's
// SW listener forwards them to Log("sw"). The fetch path is hot: cache-write
// failures are reported ONCE per worker, never per request.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("sw log channel: optional precache misses post ONE aggregated warn", async () => {
  const posted = [];
  const harness = createHarness({ fetchImpl: installFetch({ failOptional: true }), posted });
  await harness.lifecycleEvent("install").done();
  await settle();
  const warns = posted.filter((m) => m.type === "apex-sw-log" && m.level === "warn");
  assert.equal(warns.length, 1, JSON.stringify(posted));
  assert.match(warns[0].msg, /precache: 1 of \d+ optional assets not cached \(first: assets\/icon\.png\)/);
  assert.equal(harness.skipped, 1, "a logged optional miss still completes the install");
});

test("sw log channel: an essential miss posts install failed and still rejects", async () => {
  const posted = [];
  const harness = createHarness({ fetchImpl: installFetch({ failEssential: true }), posted });
  await assert.rejects(harness.lifecycleEvent("install").done(), /Unable to precache essential asset/);
  await settle();
  assert.ok(posted.some((m) => m.level === "warn" && /^install failed: Unable to precache essential asset/.test(m.msg)), JSON.stringify(posted));
});

test("sw log channel: a clean install posts nothing; activate posts one info", async () => {
  const posted = [];
  const harness = createHarness({ fetchImpl: installFetch(), posted });
  await harness.lifecycleEvent("install").done();
  await settle();
  assert.deepEqual(posted, []);
  await harness.lifecycleEvent("activate").done();
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ type: "apex-sw-log", level: "info", msg: "activated apex26-321" }]);
});

test("sw log channel: cache-write failures are reported once per worker, not per fetch", async () => {
  const posted = [];
  const harness = createHarness({
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return new Response("fresh", { status: 200 });
    },
    putImpl: async () => { throw new Error("QuotaExceededError"); },
    navigator: { onLine: true },
    posted,
  });
  for (const f of ["a.ogg", "b.ogg", "c.ogg"]) {
    const res = await harness.fetchEvent(new Request(`${ORIGIN}/assets/${f}`)).responsePromise;
    assert.equal(await res.text(), "fresh");
  }
  await settle();
  assert.equal(posted.length, 1, JSON.stringify(posted));
  assert.match(posted[0].msg, /^cache write failed: QuotaExceededError/);
});

test("a Range request for streamed music bypasses the worker; a whole-file music fetch stays cache-first", async () => {
  // perf-memory M-4b: a phone streams assets/music/ through an <audio> element,
  // which asks for byte ranges, and Safari needs a 206 — never the cached 200.
  const fetched = [];
  const harness = createHarness({
    navigator: { onLine: true },
    fetchImpl: async (request) => { fetched.push(typeof request === "string" ? request : request.url); return new Response("mp3", { status: 200 }); },
  });
  const ranged = harness.fetchEvent({
    method: "GET", mode: "no-cors", url: `${ORIGIN}/assets/music/song2.mp3`,
    headers: new Headers({ Range: "bytes=0-" }),
  });
  assert.equal(ranged.responsePromise, undefined, "no respondWith: the browser answers the range natively");
  assert.equal(fetched.length, 0, "and the worker fetched nothing for it");
  const whole = harness.fetchEvent({ method: "GET", mode: "same-origin", url: `${ORIGIN}/assets/music/song2.mp3`, headers: new Headers() });
  assert.equal((await whole.responsePromise).status, 200, "a plain fetch (the desktop decode path) is still answered");
  const other = harness.fetchEvent({ method: "GET", mode: "same-origin", url: `${ORIGIN}/assets/sfx/f1_engine.mp3`, headers: new Headers({ Range: "bytes=0-" }) });
  assert.ok(other.responsePromise, "only assets/music/ is exempt");
});

// L8-c: assets/pack/ URLs carry no ?v= (js/render/shared/assets.js asks for bare
// paths, and the deploy stamps only the shell's own tags), so cache-first served
// a new build's JS the OLD generation's manifest + strips for a whole session —
// the layer index IS the MAT id. Network first, the cache as the fallback.
function packHarness({ net, immediateTimeoutMs } = {}) {
  const h = createHarness({
    immediateTimeoutMs,
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return net(url);
    },
  });
  h.stores.set("apex26-320", new Map([
    [`${ORIGIN}/assets/pack/manifest.json`, new Response('{"old":true}', { status: 200 })],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  return h;
}

test("the pack manifest is network-first: a new deploy's manifest beats the old generation's copy", async () => {
  const h = packHarness({ net: async () => new Response('{"new":true}', { status: 200 }) });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`));
  assert.equal(await (await ev.responsePromise).text(), '{"new":true}');
  await Promise.all(ev.lifetimes);
  assert.equal(h.stores.get("apex26-321").has(`${ORIGIN}/assets/pack/manifest.json`), true,
    "the fresh copy is cached under THIS build for offline");
});

test("offline, the pack falls back to the cached copy; with no copy it errors cleanly", async () => {
  const h = packHarness({ net: async () => { throw new TypeError("offline"); } });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`));
  assert.equal(await (await ev.responsePromise).text(), '{"old":true}');
  const miss = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/never-cached.png`));
  assert.equal((await miss.responsePromise).status, 0, "Response.error(), not a hang");
});

// #15229: the good copy sits in THIS build's cache, where a stored error page would replace it.
function packErrorHarness() {
  const url = `${ORIGIN}/assets/pack/manifest.json`;
  const h = packHarness({ net: async () => new Response("unavailable", { status: 503 }) });
  h.stores.set("apex26-321", new Map([
    [url, new Response('{"good":true}', { status: 200 })],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  return { h, url, ev: h.fetchEvent(new Request(url)) };
}

test("a 503 for the pack manifest is answered from the good cached copy (#15229)", async () => {
  const { ev } = packErrorHarness();
  const res = await ev.responsePromise;
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"good":true}');
  await Promise.all(ev.lifetimes);
});

test("a 503 for the pack manifest leaves the good cached copy in place (#15229)", async () => {
  const { h, url, ev } = packErrorHarness();
  await ev.responsePromise;
  await Promise.all(ev.lifetimes);
  const kept = h.stores.get("apex26-321").get(url);
  assert.equal(kept.status, 200);
  assert.equal(await kept.clone().text(), '{"good":true}');
});

test("a slow pack fetch loses the race to a cached copy, and its late answer is still cached", async () => {
  let release;
  const late = new Promise((r) => { release = r; });
  const h = packHarness({ immediateTimeoutMs: 3000, net: () => late });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`));
  assert.equal(await (await ev.responsePromise).text(), '{"old":true}', "the cache answers after NAV_RACE_MS");
  release(new Response('{"new":true}', { status: 200 }));
  await Promise.all(ev.lifetimes);
  assert.equal(await h.stores.get("apex26-321").get(`${ORIGIN}/assets/pack/manifest.json`).text(), '{"new":true}');
});

// #5629: the manifest under the page's build (`?b=<n>`) answers from the cache at
// once and revalidates behind it; a bare or malformed key keeps the network race.
test("a build-keyed pack manifest answers from the cache at once and revalidates behind it", async () => {
  let release;
  const late = new Promise((r) => { release = r; });
  const url = `${ORIGIN}/assets/pack/manifest.json?b=321`;
  const h = packHarness({ net: () => late });
  h.stores.get("apex26-320").set(url, new Response('{"cached":true}', { status: 200 }));
  const ev = h.fetchEvent(new Request(url));
  let settled = false;
  ev.responsePromise.then(() => { settled = true; });
  for (let i = 0; i < 20 && !settled; i++) await new Promise(setImmediate);
  assert.equal(settled, true, "no NAV_RACE_MS wait behind a stalled link");
  assert.equal(await (await ev.responsePromise).text(), '{"cached":true}');
  release(new Response('{"new":true}', { status: 200 }));
  await Promise.all(ev.lifetimes);
  assert.equal(await h.stores.get("apex26-321").get(url).text(), '{"new":true}', "the revalidated copy is cached under THIS build");
});

test("a build-keyed manifest with no cached copy waits for the network; a malformed key keeps the race", async () => {
  const h = packHarness({ net: async () => new Response('{"new":true}', { status: 200 }) });
  const miss = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json?b=321`));
  assert.equal(await (await miss.responsePromise).text(), '{"new":true}');
  const bad = `${ORIGIN}/assets/pack/manifest.json?b=0`;
  h.stores.get("apex26-320").set(bad, new Response('{"old":true}', { status: 200 }));
  const ev = h.fetchEvent(new Request(bad));
  assert.equal(await (await ev.responsePromise).text(), '{"new":true}', "?b=0 is not a build: network first");
});

for (const query of ["?b=321", ""]) {
  test(`a slow cache read cannot block a fresh pack manifest${query} after the network grace period`, async () => {
    const url = ORIGIN + "/assets/pack/manifest.json" + query;
    const read = deferred(), network = deferred();
    let pending = false;
    const h = createHarness({
      immediateTimeoutMs: 3000,
      storageMatchImpl(request) {
        if (requestKey(request) === url) { pending = true; return read.promise; }
      },
      fetchImpl: async request => requestKey(request) === url ? network.promise : new Response('{"build":321}'),
    });
    h.stores.set("apex26-321", new Map());
    const ev = h.fetchEvent(new Request(url));
    let answer;
    ev.responsePromise.then(res => { answer = res; });
    await new Promise(setImmediate); // let the bare manifest's simulated grace period expire
    assert.equal(pending, true);
    network.resolve(new Response("fresh"));
    await new Promise(setImmediate);
    read.resolve();
    assert.equal(answer?.status, 200);
    assert.equal(await answer.text(), "fresh");
    await Promise.all(ev.lifetimes);
    assert.equal(await h.stores.get("apex26-321").get(url).text(), "fresh");
  });
}

test("pack cache misses verify the body before returning or caching it", async () => {
  const bytes = Buffer.from(Array.from({ length: 120 }, (_, i) => i));
  const hash = createHash("md5").update(bytes).digest("hex");
  const url = `${ORIGIN}/assets/pack/strip.png?h=${hash}`;
  let body = Buffer.from("new deploy's different file");
  let fetches = 0;
  const h = packHarness({ net: async () => { fetches++; return new Response(body); } });
  const wrong = h.fetchEvent(new Request(url));
  assert.equal((await wrong.responsePromise).type, "error");
  await Promise.all(wrong.lifetimes);
  assert.equal([...h.stores.values()].some((cache) => cache.has(url)), false);

  body = bytes;
  const correct = h.fetchEvent(new Request(url));
  assert.deepEqual(Buffer.from(await (await correct.responsePromise).arrayBuffer()), bytes);
  await Promise.all(correct.lifetimes);
  assert.ok(h.stores.get("apex26-321").has(url));
  const cached = h.fetchEvent(new Request(url));
  assert.deepEqual(Buffer.from(await (await cached.responsePromise).arrayBuffer()), bytes);
  assert.equal(fetches, 2, "a verified cached response needs no additional fetch");
});

test("an ordinary ?v= asset stays cache-first (only the unversioned pack changed)", async () => {
  let fetched = 0;
  const h = packHarness({ net: async () => { fetched++; return new Response("net", { status: 200 }); } });
  h.stores.get("apex26-320").set(`${ORIGIN}/js/game.js?v=abc`, new Response("cached", { status: 200 }));
  const ev = h.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=abc`));
  assert.equal(await (await ev.responsePromise).text(), "cached");
  assert.equal(fetched, 0);
});

// #15473: the browser's HTTP cache may answer a bare fetch for 10 minutes after a deploy. A plain address missed at
// install must not be filed in the new generation from that old copy.
test("a cache miss on a plain address is revalidated before it is stored; a pinned one is not", async () => {
  const modes = [];
  const h = createHarness({ fetchImpl: async (request, init) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (u.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
    const mode = (init && init.cache) || request.cache;
    modes.push([u.pathname.slice(1) + u.search, mode]);
    // The HTTP cache still holds the previous deploy's copy; only a revalidating fetch gets past it.
    return new Response(mode === "default" ? "old" : "new", { status: 200 });
  }, source: withAssetHash(STILL, hash12("old")) });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const get = async (path, init) => {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/${path}`, init));
    const text = await (await ev.responsePromise).text();
    await Promise.all(ev.lifetimes);
    return text;
  };
  const store = h.stores.get("apex26-321");
  const plain = ["learn/replay.js", "learn/aero/index.html", "learn/aero/lab.js?car=a", "manifest.json", "icons/icon-180.png"];
  for (const f of plain) {
    assert.equal(await get(f), "new", `${f} is this deploy's copy`);
    assert.equal(await store.get(`${ORIGIN}/${f}`)?.clone().text(), "new", `${f} is filed from the network`);
  }
  assert.deepEqual(modes, plain.map((f) => [f, "no-cache"]));

  modes.length = 0;
  const pinned = [`js/game.js?v=${hash12("old")}`, "js/game.js?v=321", "vendor/three-0.187.0/three.core.min.js", "assets/fonts/a-b.woff2", STILL];
  for (const f of pinned) await get(f);
  assert.deepEqual(modes, pinned.map((f) => [f, "default"]), "a pinned address keeps the plain fetch");

  modes.length = 0;
  await get("learn/again.js", { cache: "reload" });
  assert.deepEqual(modes, [["learn/again.js", "reload"]], "a caller's cache:reload is not weakened");
});

// L8-c: assets/voice/ URLs carry no ?v= (voice-pack.js fetches bare .json + .bin
// pairs). Cache-first could pair a stale index with a fresh bin after deploy.
function voiceHarness({ net, immediateTimeoutMs } = {}) {
  const h = createHarness({
    immediateTimeoutMs,
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return net(url);
    },
  });
  h.stores.set("apex26-320", new Map([
    [`${ORIGIN}/assets/voice/george.json`, new Response('{"oldIndex":true}', { status: 200 })],
    [`${ORIGIN}/assets/voice/george.bin`, new Response("old-bytes", { status: 200 })],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  return h;
}

test("voice json is network-first: fetch runs before a stale cache can be the only answer", async () => {
  const order = [];
  const h = voiceHarness({
    net: async (url) => {
      order.push(`fetch:${url.pathname}`);
      return new Response(url.pathname.endsWith(".json") ? '{"newIndex":true}' : "new-bytes", { status: 200 });
    },
  });
  for (const path of ["/assets/voice/george.json"]) {
    order.length = 0;
    const ev = h.fetchEvent(new Request(`${ORIGIN}${path}`));
    const body = await (await ev.responsePromise).text();
    assert.equal(order[0], `fetch:${path}`, `${path} must hit the network first`);
    assert.notEqual(body, path.endsWith(".json") ? '{"oldIndex":true}' : "old-bytes");
    await Promise.all(ev.lifetimes);
    assert.equal(await h.stores.get("apex26-voice").get(`${ORIGIN}${path}`).text(), body,
      `${path} fresh copy is written to the fixed voice cache`);
    assert.equal(h.stores.get("apex26-321")?.get(`${ORIGIN}${path}`), undefined,
      `${path} is not copied into the generation (audit4 B8)`);
  }
});

test("a cached voice .bin is cache-first (no fetch); cache:reload and a miss go to the network (#7075 17b)", async () => {
  const order = [];
  const h = voiceHarness({ net: async (url) => { order.push(url.pathname); return new Response("new-bytes", { status: 200 }); } });
  h.stores.set("apex26-voice", new Map([[`${ORIGIN}/assets/voice/george.bin`, new Response("old-bytes")]]));
  const hit = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.bin`));
  assert.equal(await (await hit.responsePromise).text(), "old-bytes");
  await Promise.all(hit.lifetimes);
  assert.deepEqual(order, [], "a cached .bin costs no network round trip");
  const fresh = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.bin`, { cache: "reload" }));
  assert.equal(await (await fresh.responsePromise).text(), "new-bytes", "a digest-mismatch retry (cache:reload) reaches the network");
  await Promise.all(fresh.lifetimes);
  assert.equal(await h.stores.get("apex26-voice").get(`${ORIGIN}/assets/voice/george.bin`).text(), "new-bytes");
  const miss = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/other.bin`));
  assert.equal(await (await miss.responsePromise).text(), "new-bytes", "a miss falls back to network-first");
  await Promise.all(miss.lifetimes);
});

test("voice-pack re-asks past a cached .bin whose digest misses the fresh .json (#7075 17b)", async () => {
  const good = "GOOD!", bad = "STALE";
  const man = JSON.stringify({ clips: { a: [0, 5, 1] }, binary: { bytes: 5, sha256: createHash("sha256").update(good).digest("hex") } });
  const calls = [];
  const ctx = vm.createContext({ crypto: webcrypto, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, Log: { info() {} },
    fetch: async (url, init) => {
      calls.push(`${url.split("/").pop()}:${init && init.cache || ""}`);
      return new Response(url.endsWith(".json") ? man : (init && init.cache === "reload" ? good : bad));
    } });
  vm.runInContext(await readFile(new URL("../../js/audio/voice-pack.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/audio/voice-pack.js") });
  assert.equal(await ctx.VoicePack.create({}).load("george"), true);
  assert.deepEqual(calls.filter((c) => c.endsWith(".bin:reload")), ["george.bin:reload"]);
});

test("offline, voice json and bin fall back to the cached pair", async () => {
  const h = voiceHarness({ net: async () => { throw new TypeError("offline"); } });
  const j = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.json`));
  assert.equal(await (await j.responsePromise).text(), '{"oldIndex":true}');
  const b = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.bin`));
  assert.equal(await (await b.responsePromise).text(), "old-bytes");
});

test("a voice rebake during an active worker lifetime cannot play a mixed cached pair", async () => {
  const oldBin = "OLD!!", newBin = "NEW!!";
  const manifest = (bin) => JSON.stringify({ clips: { hello: [0, 5, 1] }, binary: {
    bytes: Buffer.byteLength(bin), sha256: createHash("sha256").update(bin).digest("hex"),
  } });
  let deployed = 321, binaryFault = true, offline = false;
  const brokenBin = deferred();
  const faults = []; brokenBin.promise.catch((e) => faults.push(e));   // the cached .bin answers first; the reload retry consumes it later
  const ordinary = installFetch();
  const h = createHarness({ fetchImpl: async (request) => {
    if (offline) throw new TypeError("offline");
    const url = new URL(typeof request === "string" ? request : request.url, ORIGIN);
    if (url.pathname.endsWith("version.json")) return new Response(JSON.stringify({ build: deployed }));
    if (url.pathname.endsWith("/george.json")) return new Response(manifest(deployed === 321 ? oldBin : newBin));
    if (url.pathname.endsWith("/george.bin")) return deployed === 321 ? new Response(oldBin) : binaryFault ? brokenBin.promise : new Response(newBin);
    return ordinary(request);
  } });
  await h.lifecycleEvent("install").done();
  await h.lifecycleEvent("activate").done();
  // Warm both files through the real fetch handler in generation 321.
  for (const ext of ["json", "bin"]) {
    const event = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.${ext}`));
    await event.responsePromise;
    await Promise.all(event.lifetimes);
  }
  deployed = 322;  // old worker remains active while the replacement installs
  const ctx = vm.createContext({ crypto: webcrypto, setTimeout, clearTimeout,
    setInterval: () => 1, clearInterval() {}, Log: { info() {} },
    fetch: async (url, init) => {
      const event = h.fetchEvent(new Request(new URL(url, ORIGIN), init));
      const response = await event.responsePromise;
      if (url.endsWith(".json")) {
        // JSON arrived from the new deployment; the sibling binary fails.
        brokenBin.reject(new TypeError("connection lost"));
      }
      await Promise.all(event.lifetimes);
      return response;
    },
  });
  vm.runInContext(await readFile(new URL("../../js/ui/update-check.js", import.meta.url), "utf8"), ctx);
  vm.runInContext("globalThis.updates = UpdateCheck.create({ booted:321 }); updates.markReady(322); globalThis.blocked = UpdateCheck.blocksLazyLoad();", ctx);
  assert.equal(ctx.blocked, true, "the script-loader guard does not own voice fetches");
  vm.runInContext(await readFile(new URL("../../js/audio/voice-pack.js", import.meta.url), "utf8"), ctx);
  const pack = ctx.VoicePack.create({});
  assert.equal(await pack.load("george"), false, "fresh index + old same-sized binary is rejected by digest");
  assert.equal(pack.ready("george"), false);
  assert.equal(pack.plan("george", "hello"), null);
  const cache = h.stores.get("apex26-voice");
  assert.equal(await cache.get(`${ORIGIN}/assets/voice/george.json`).clone().text(), manifest(newBin));
  assert.equal(await cache.get(`${ORIGIN}/assets/voice/george.bin`).clone().text(), oldBin);
  binaryFault = false;
  assert.equal(await ctx.VoicePack.create({}).load("george"), true, "a coherent fresh pair recovers");
  offline = true;
  assert.equal(await ctx.VoicePack.create({}).load("george"), true, "a coherent cached pair remains playable offline");
});

test("a slow voice fetch loses the race to cache, and its late answer is still cached", async () => {
  let release;
  const late = new Promise((r) => { release = r; });
  const h = voiceHarness({ immediateTimeoutMs: 3000, net: () => late });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/george.json`));
  assert.equal(await (await ev.responsePromise).text(), '{"oldIndex":true}');
  release(new Response('{"newIndex":true}', { status: 200 }));
  await Promise.all(ev.lifetimes);
  assert.equal(await h.stores.get("apex26-voice").get(`${ORIGIN}/assets/voice/george.json`).text(), '{"newIndex":true}');
});

test("a voice response whose ETag matches the cached copy is not re-written (audit4 B8)", async () => {
  const puts = [];
  const h = createHarness({
    putImpl: (name, req) => puts.push(`${name} ${typeof req === "string" ? req : req.url}`),
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return new Response("same-bytes", { status: 200, headers: { etag: '"v1"' } });
    },
  });
  const key = `${ORIGIN}/assets/voice/george.bin`;
  h.stores.set("apex26-voice", new Map([[key, new Response("same-bytes", { headers: { etag: '"v1"' } })]]));
  const ev = h.fetchEvent(new Request(key));
  assert.equal(await (await ev.responsePromise).text(), "same-bytes");
  await Promise.all(ev.lifetimes);
  assert.deepEqual(puts.filter((p) => p.includes("/assets/voice/")), [], "an unchanged pack costs no CacheStorage write");
});

test("the voice cache keeps the 6 most recently written ids, evicting the oldest id's bin and json together (#4219 B)", async () => {
  const h = voiceHarness({ net: async () => new Response("fresh", { status: 200 }) });
  const ids = Array.from({ length: 8 }, (_, i) => `seed${i}-radio`);
  h.stores.set("apex26-voice", new Map(ids.flatMap((id) => ["json", "bin"].map((ext) =>
    [`${ORIGIN}/assets/voice/${id}.${ext}`, new Response(`${id}.${ext}`, { status: 200 })]))));
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/voice/newest-coach.json`));
  assert.equal(await (await ev.responsePromise).text(), "fresh");
  await Promise.all(ev.lifetimes);
  const kept = [...h.stores.get("apex26-voice").keys()].map((k) => k.slice(`${ORIGIN}/assets/voice/`.length));
  assert.deepEqual(kept, [
    ...ids.slice(3).flatMap((id) => [`${id}.json`, `${id}.bin`]),
    "newest-coach.json",
  ], "9 ids written, cap 6: seed0..seed2 lose bin AND json; the read path never prunes");
});

test("pack routing is unchanged when voice is network-first", async () => {
  const h = packHarness({ net: async () => new Response('{"new":true}', { status: 200 }) });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`));
  assert.equal(await (await ev.responsePromise).text(), '{"new":true}');
});

// #13722: an unhashed pack file whose validator matches the copy in this build's
// generation costs no second full-body put; a changed validator still writes.
function packPutHarness(headersFor) {
  const puts = [];
  const h = createHarness({
    putImpl: (name, req) => puts.push(`${name} ${typeof req === "string" ? req : req.url}`),
    fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
      return new Response("pack-bytes", { status: 200, headers: headersFor(url) });
    },
  });
  const fetchPack = async (init) => {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`, init));
    assert.equal(await (await ev.responsePromise).text(), "pack-bytes");
    await Promise.all(ev.lifetimes);
  };
  return { h, fetchPack, packPuts: () => puts.filter((p) => p.includes("/assets/pack/")) };
}

for (const [label, headers] of [["ETag", { etag: '"p1"' }], ["Last-Modified", { "last-modified": "Wed, 16 Dec 2026 10:00:00 GMT" }]]) {
  test(`two identical unhashed pack fetches cost one put (same ${label}, #13722)`, async () => {
    const { fetchPack, packPuts } = packPutHarness(() => headers);
    await fetchPack();
    await fetchPack();
    assert.deepEqual(packPuts(), [`apex26-321 ${ORIGIN}/assets/pack/manifest.json`]);
  });
}

test("the same Last-Modified with a different Content-Length is new bytes (#13722)", async () => {
  let len = "10";
  const { fetchPack, packPuts } = packPutHarness(() => ({ "last-modified": "Wed, 16 Dec 2026 10:00:00 GMT", "content-length": len }));
  await fetchPack();
  len = "11";
  await fetchPack();
  assert.equal(packPuts().length, 2, "Last-Modified is only to the second");
});

test("a changed pack ETag still updates the cache (#13722)", async () => {
  let tag = '"p1"';
  const { h, fetchPack, packPuts } = packPutHarness(() => ({ etag: tag }));
  await fetchPack();
  tag = '"p2"';
  await fetchPack();
  assert.equal(packPuts().length, 2, "a new ETag is new bytes");
  assert.equal(h.stores.get("apex26-321").get(`${ORIGIN}/assets/pack/manifest.json`).headers.get("etag"), '"p2"');
});

test("a pack response with no validator, or a forced reload, is always written (#13722)", async () => {
  const bare = packPutHarness(() => ({}));
  await bare.fetchPack();
  await bare.fetchPack();
  assert.equal(bare.packPuts().length, 2, "no ETag or Last-Modified: assume changed");
  const reload = packPutHarness(() => ({ etag: '"p1"' }));
  await reload.fetchPack();
  await reload.fetchPack({ cache: "reload" });
  assert.equal(reload.packPuts().length, 2, "cache:reload replaces a copy that shares the ETag");
});

test("an older generation's matching pack copy does not skip this build's put (#13722)", async () => {
  const { h, fetchPack, packPuts } = packPutHarness(() => ({ etag: '"p1"' }));
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/assets/pack/manifest.json`, new Response("pack-bytes", { headers: { etag: '"p1"' } })]]));
  await fetchPack();
  assert.deepEqual(packPuts(), [`apex26-321 ${ORIGIN}/assets/pack/manifest.json`], "the sweep would take the old copy with it");
});

for (const cached of [false, true]) {
  test(`a fresh pack response bypasses a stalled generation read (cached=${cached})`, async () => {
    const version = deferred();
    const h = createHarness({ fetchImpl: async (request) => {
      const u = typeof request === "string" ? request : request.url;
      return u.includes("version.json") ? version.promise : new Response("fresh pack");
    } });
    const url = `${ORIGIN}/assets/pack/manifest.json`;
    if (cached) h.stores.set("apex26-320", new Map([[url, new Response("old pack")]]));
    const ev = h.fetchEvent(new Request(url));
    let settled = false;
    ev.responsePromise.then(() => { settled = true; });
    await new Promise(setImmediate);
    assert.equal(settled, true, "successful network response is not gated by version.json");
    assert.equal(await (await ev.responsePromise).text(), "fresh pack");
    let durable = false;
    Promise.all(ev.lifetimes).then(() => { durable = true; });
    await Promise.resolve();
    assert.equal(durable, false, "waitUntil still protects the deferred cache write");
    version.resolve(new Response('{"build":321}'));
    await Promise.all(ev.lifetimes);
    assert.equal(await h.stores.get("apex26-321").get(url).text(), "fresh pack");
  });
}

test("a pack response bypasses a stalled CacheStorage write without abandoning it", async () => {
  const write = deferred();
  const h = createHarness({
    fetchImpl: async (request) => new Response(String(typeof request === "string" ? request : request.url).includes("version.json") ? '{"build":321}' : "fresh pack"),
    putImpl: () => write.promise,
  });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json`));
  let answered = false, durable = false;
  ev.responsePromise.then(() => { answered = true; });
  Promise.all(ev.lifetimes).then(() => { durable = true; });
  await new Promise(setImmediate);
  assert.equal(answered, true);
  assert.equal(durable, false);
  assert.equal(await (await ev.responsePromise).text(), "fresh pack");
  write.resolve(); await Promise.all(ev.lifetimes);
  assert.equal(durable, true);
});

test("a same-URL worker installs a new generation and blocks old-shell lazy injection", async () => {
  const scriptURL = `${ORIGIN}/sw.js?v=320`, lazy = `${ORIGIN}/js/editor/codec.js?v=320`;
  const h = createHarness({ workerURL: scriptURL, fetchImpl: installFetch() });
  h.stores.set("apex26-320", new Map([
    [lazy, new Response("old code")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  await h.lifecycleEvent("install").done();
  await h.lifecycleEvent("activate").done();
  assert.deepEqual(h.deleted, [], "the prior settled generation is kept for old-shell lazy assets");
  assert.equal(h.claimed, 1);
  let appended = 0;
  const controller = { scriptURL, postMessage(data, ports) { h.messageEvent(data, ports); } };
  const ctx = vm.createContext({
    navigator: { serviceWorker: { controller } }, MessageChannel, setTimeout, clearTimeout,
    setInterval: () => 1, clearInterval() {}, Log: { info() {}, warn() {} },
    ApexRoster: { DEFERRED_EDGES: [] }, window: { __APEX_BUILD: 320 },
    document: { createElement: () => ({}), head: { appendChild() { appended++; } } },
  });
  vm.runInContext(await readFile(new URL("../../js/ui/update-check.js", import.meta.url), "utf8"), ctx);
  vm.runInContext(await readFile(new URL("../../js/core/script-loader.js", import.meta.url), "utf8"), ctx);
  vm.runInContext("globalThis.u = UpdateCheck.create({booted:320}); globalThis.loader = ScriptLoader.create();", ctx);
  assert.equal(await ctx.loader.load(["js/editor/codec.js"], []), false);
  assert.equal(appended, 0, "no request into the replacement generation");
  assert.equal(ctx.u.state().ready, 321, "UPDATE READY names the actual cache generation, not URL320");
  const lazyFetch = h.fetchEvent({ method: "GET", url: lazy });
  assert.equal(await (await lazyFetch.responsePromise).text(), "old code", "lazy ?v= from the prior generation still resolves");
  ctx.u.stop();
});

// bug-hunt 2.10: index.html's broken-install repair swept `caches.keys()` whole. github.io is
// a shared origin, so that deleted other projects' Cache Storage. It must delete apex26-* only.
test("the broken-install repair deletes only apex26- caches", async () => {
  const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  const at = html.indexOf("caches.keys()");
  assert.ok(at > 0, "the repair still enumerates caches");
  const body = html.slice(at, html.indexOf("}, true);", at));
  const filter = body.indexOf("/^apex26-\\d+$/.test(n)");
  const del = body.indexOf(".delete(el.src)");
  assert.ok(filter > 0 && del > filter, "names are filtered to the apex26- prefix before any delete");
  assert.ok(!/caches\.delete\(/.test(body), "never a whole cache (#5009)");
});

// #2424: offline (or an unreachable edge) a missing shell tag is a cache miss, not a broken install:
// the repair must not delete apex26-* caches until a network answer proves the edge is up.
async function runRepair({ onLine, fetchImpl, names = ["apex26-320", "other-proj"] }) {
  const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  const at = html.indexOf('var RETRY_KEY = "apex26.scriptRetry"');
  const end = html.indexOf("  // A CLEAN load clears the one-shot", at);
  assert.ok(at > 0 && end > at, "the repair block is still locatable");
  const listeners = {};
  const failed = "https://x.test/js/a.js?v=1";
  const caches = new Map(names.map((n) => [n, new Set([failed, "https://x.test/js/b.js?v=2", "__apex_install_settled__"])]));
  const open = async (n) => { if (!caches.has(n)) caches.set(n, new Set()); const c = caches.get(n); return { delete: async (u) => c.delete(u) }; };
  const calls = { reload: 0, shown: [], boot: { src: "" }, saved: 0 };
  const store = new Map();
  const ctx = vm.createContext({
    window: { addEventListener: (type, fn) => { if (type === "error") listeners.error = fn; } },
    location: { origin: "https://x.test", reload: () => { calls.reload++; } },
    navigator: { onLine },
    sessionStorage: { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    caches: { keys: async () => [...caches.keys()], delete: async (n) => caches.delete(n), open },
    fetch: fetchImpl,
    show: (...a) => calls.shown.push(a),
    recordError: () => {},
    // #7918 m9: the boot trail is declared above the sliced block; the repair records the failed src and saves it.
    boot: calls.boot,
    saveBoot: () => { calls.saved++; },
    Promise,
  });
  ctx.window.caches = ctx.caches;
  vm.runInContext(html.slice(at, end), ctx);
  listeners.error({ target: { tagName: "SCRIPT", src: failed, dataset: {} } });
  await new Promise((r) => setTimeout(r, 20));
  return { caches: [...caches.keys()], entries: Object.fromEntries([...caches].map(([n, c]) => [n, [...c].sort()])), calls };
}

test("the broken-install repair leaves apex26- caches alone while offline", async () => {
  let fetched = 0;
  const r = await runRepair({ onLine: false, fetchImpl: () => { fetched++; return Promise.resolve({}); } });
  assert.deepEqual(r.caches, ["apex26-320", "other-proj"]);
  assert.equal(r.calls.reload, 0);
  assert.equal(r.calls.shown.length, 1, "overlay shown");
  assert.equal(fetched, 0);
});

test("the broken-install repair leaves apex26- caches alone when the probe rejects", async () => {
  const r = await runRepair({ onLine: true, fetchImpl: () => Promise.reject(new TypeError("Failed to fetch")) });
  assert.deepEqual(r.caches, ["apex26-320", "other-proj"]);
  assert.equal(r.calls.reload, 0);
  assert.equal(r.calls.shown.length, 1);
});

// #5009: deleting whole generations took the active one's INSTALL markers and every precached
// lazy file, and an unchanged worker never re-precaches: offline status stayed "unknown" until
// the next deploy. Only the failed URL's entry goes, from each numbered generation.
test("the broken-install repair drops only the failed URL from apex26- generations and reloads once a network answer arrives", async () => {
  const r = await runRepair({ onLine: true, fetchImpl: () => Promise.resolve({ status: 404 }),
    names: ["apex26-319", "apex26-320", "apex26-voice", "other-proj"] });
  assert.deepEqual(r.caches.sort(), ["apex26-319", "apex26-320", "apex26-voice", "other-proj"], "no cache is deleted");
  for (const n of ["apex26-319", "apex26-320"]) {
    assert.deepEqual(r.entries[n], ["__apex_install_settled__", "https://x.test/js/b.js?v=2"], n + ": the failed entry goes, markers and other files stay");
  }
  for (const n of ["apex26-voice", "other-proj"]) assert.equal(r.entries[n].length, 3, n + " untouched (#4479, shared origin)");
  assert.equal(r.calls.reload, 1);
  // #7918 m9: the trail names the failed tag and is saved as an automatic retry before the reload.
  assert.equal(r.calls.boot.src, "https://x.test/js/a.js?v=1");
  assert.equal(r.calls.boot.retry, 1);
  assert.ok(r.calls.saved >= 1, "trail saved before the reload");
});

// ── The error catcher's reason serializer (same inline shell, other half) ──
// (r && (r.message || r)) || "unknown" rendered a plain-object rejection as
// "[object Object]" in BOTH the overlay and the __apexErrors ring, destroying
// the one detail a field report needs. No game code rejects with a plain
// object, so the shape that lands here is a platform object: its name and
// shape must survive.
async function runErrorCatcher() {
  const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  const script = html.split("<script>").map((c) => c.split("</script>")[0])
    .find((c) => c.includes("ON-SCREEN ERROR CATCHER"));
  assert.ok(script, "the error catcher script is found");
  const listeners = {};
  let overlay = null;
  const win = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); } };
  const ctx = vm.createContext({
    window: win,
    document: {
      querySelector: () => ({ content: "123" }),
      getElementById: () => overlay,
      createElement: () => ({ style: {}, textContent: "", onclick: null }),
      body: { appendChild: (d) => { overlay = d; } },
      documentElement: { appendChild: (d) => { overlay = d; } },
    },
    navigator: { onLine: true },
    location: { origin: "https://x.test" },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => new Promise(() => {}),
  });
  vm.runInContext(script, ctx);
  return {
    win,
    fire: (type, ev) => { for (const fn of listeners[type] || []) fn(ev); },
    text: () => (overlay ? overlay.textContent : ""),
    last: () => win.__apexErrors[win.__apexErrors.length - 1],
  };
}

test("the error catcher serializes a plain-object rejection instead of [object Object]", async () => {
  const h = await runErrorCatcher();
  h.fire("unhandledrejection", { reason: { code: "E_GL_LOST", detail: "context gone", status: 42 } });
  assert.ok(h.text().includes("Promise rejection"), h.text());
  assert.ok(h.text().includes('"code":"E_GL_LOST"'), h.text());
  assert.ok(h.text().includes('"detail":"context gone"'), h.text());
  assert.ok(!h.text().includes("[object Object]"), h.text());
  const rec = h.last();
  assert.equal(rec.kind, "rejection");
  assert.ok(rec.msg.includes('"code":"E_GL_LOST"'), rec.msg);
  assert.ok(!rec.msg.includes("[object Object]"), rec.msg);
});

test("the error catcher survives circular and BigInt reasons via the key-listing fallback", async () => {
  const h = await runErrorCatcher();
  const circ = { stage: "shader-compile" };
  circ.self = circ;
  h.fire("unhandledrejection", { reason: circ });
  assert.ok(h.text().includes("stage") && h.text().includes("self"), h.text());
  assert.ok(!h.text().includes("[object Object]"), h.text());
  assert.ok(h.last().msg.includes("self"), h.last().msg);
  h.fire("unhandledrejection", { reason: { n: 10n } });
  assert.ok(h.text().includes("(keys: n)"), h.text());
});

test("the error catcher keeps a platform object's name and message (DOMException shape)", async () => {
  const h = await runErrorCatcher();
  h.fire("unhandledrejection", { reason: new DOMException("GPU is not supported here", "NotSupportedError") });
  assert.ok(h.text().includes("NotSupportedError"), h.text());
  assert.ok(h.text().includes("GPU is not supported here"), h.text());
  assert.ok(!h.text().includes("[object Object]"), h.text());
  assert.ok(h.last().msg.includes("NotSupportedError"), h.last().msg);
});

test("the error catcher leaves Errors, strings, numbers and empty reasons as they were", async () => {
  const h = await runErrorCatcher();
  const err = new Error("kaboom");
  h.fire("unhandledrejection", { reason: err });
  assert.equal(h.last().msg, "kaboom", "an Error reason records its message exactly");
  assert.equal(h.last().detail, String(err.stack).slice(0, 800), "the stack still rides as the detail");
  assert.ok(h.text().includes("kaboom"), h.text());
  h.fire("unhandledrejection", { reason: "a plain string reason" });
  assert.equal(h.last().msg, "a plain string reason");
  h.fire("unhandledrejection", { reason: 42 });
  assert.equal(h.last().msg, "42");
  h.fire("unhandledrejection", {});
  assert.equal(h.last().msg, "unknown");
});

test("an empty-message Error surfaces its name instead of [object Object]", async () => {
  const h = await runErrorCatcher();
  const err = new TypeError("");
  err.stack = "STACKMARK";
  h.fire("unhandledrejection", { reason: err });
  assert.equal(h.last().msg, "TypeError");
  assert.ok(h.text().includes("STACKMARK"), h.text());
});

test("the error catcher caps an oversized object reason", async () => {
  const h = await runErrorCatcher();
  h.fire("unhandledrejection", { reason: { blob: "x".repeat(2000) } });
  assert.ok(h.text().includes('"blob":"' + "x".repeat(100)), h.text());
  assert.ok(!h.text().includes("x".repeat(600)), "the serialized reason is truncated, not dumped whole");
  assert.ok(h.text().includes("..."), h.text());
});

test("__apexReportError records the serialized shape of a non-Error value", async () => {
  const h = await runErrorCatcher();
  h.win.__apexReportError("gpu init", { code: 7, why: "no webgpu" });
  const rec = h.last();
  assert.equal(rec.kind, "caught");
  assert.ok(rec.msg.startsWith("Caught @ gpu init: "), rec.msg);
  assert.ok(rec.msg.includes('"why":"no webgpu"'), rec.msg);
  assert.ok(!rec.msg.includes("[object Object]"), rec.msg);
  assert.ok(h.text().includes('"why":"no webgpu"'), h.text());
  h.win.__apexReportError("loop", new Error("tick failed"));
  assert.equal(h.last().msg, "Caught @ loop: tick failed");
});

test("the window error handler serializes a non-Error e.error instead of String(e)", async () => {
  const h = await runErrorCatcher();
  h.fire("error", { message: "", error: { code: "X1", info: "bad thing" }, filename: "js/core/log.js", lineno: 1, colno: 2 });
  const rec = h.last();
  assert.equal(rec.kind, "error");
  assert.ok(rec.msg.includes('"code":"X1"'), rec.msg);
  assert.ok(!h.text().includes("[object Object]") && !h.text().includes("[object ErrorEvent]"), h.text());
  const err = new Error("script blew up");
  h.fire("error", { message: "script blew up", error: err, filename: "a.js", lineno: 3, colno: 4 });
  assert.equal(h.last().msg, "script blew up", "a messaged JS error is unchanged");
  assert.equal(h.last().detail, String(err.stack).slice(0, 800));
});

// R3-ASYNC-1: the generation query is a LOCAL fact. Answered from a no-store
// version.json read with no timeout, it left every lazy load() on lie-fi (a
// request that hangs while navigator.onLine is true) to the page's 1.5 s timer.
function askGeneration(h) {
  const ch = new MessageChannel();
  let timer;
  const reply = new Promise((resolve) => {
    ch.port1.once("message", (d) => resolve({ build: d.build }));
    timer = setTimeout(() => resolve({ build: "NO REPLY" }), 2000);   // the page's own timer is 1.5 s
  });
  h.messageEvent({ type: "apex-cache-generation" }, [ch.port2]);
  return reply.finally(() => { clearTimeout(timer); ch.port1.close(); });
}
function hangingVersion(counter) {
  return (request) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) { counter.n++; return new Promise(() => {}); }
    return Promise.reject(new Error("offline"));
  };
}

test("a hanging version.json still answers the generation query from the settled cache", async () => {
  const fetches = { n: 0 }, swTimers = [];
  // The SW's only timer on this path is the GENERATION_NET_MS network race; a local answer never arms it (#11388:
  // counted, not timed, so a loaded runner cannot red it).
  const h = createHarness({ fetchImpl: hangingVersion(fetches), globals: { setTimeout: (cb, ms, ...a) => { swTimers.push(ms); return setTimeout(cb, ms, ...a); } } });
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.set("apex26-322", new Map([[`${ORIGIN}/__apex_install_complete__`, new Response("complete")]]));   // half-installed: not served
  const r = await askGeneration(h);
  assert.equal(r.build, 321, "the newest SETTLED generation answers");
  assert.deepEqual(swTimers, [], "answered from the cache before any network race was armed");
  assert.equal(fetches.n, 0, "no version.json read while a local answer exists");
});

test("with nothing cached, the generation query races the network only briefly", async () => {
  const fetches = { n: 0 };
  const h = createHarness({ fetchImpl: hangingVersion(fetches), immediateTimeoutMs: 300 });
  const r = await askGeneration(h);
  assert.equal(r.build, 0, "unknown, so the page falls back to the registration URL");
  assert.equal(fetches.n, 1);
  // …and a network answer that arrives in time is still used.
  const ok = createHarness({ fetchImpl: installFetch() });
  assert.equal((await askGeneration(ok)).build, 321);
});

test("four sequential lazy loads behind a lie-fi worker finish well inside one page timeout", async () => {
  const h = createHarness({ fetchImpl: hangingVersion({ n: 0 }) });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const controller = { scriptURL: `${ORIGIN}/sw.js?v=321`, postMessage(data, ports) { h.messageEvent(data, ports); } };
  let appended = 0;
  // The page's generation timer is 1.5 s; record each page timer that FIRES. A load that waited one out shows up
  // here whatever the runner's load (#11388: no wall-clock bound).
  const pageFired = [];
  const pageTimer = (cb, ms, ...a) => setTimeout(() => { pageFired.push(ms); cb(...a); }, ms);
  const ctx = vm.createContext({
    navigator: { serviceWorker: { controller } }, MessageChannel, setTimeout: pageTimer, clearTimeout,
    setInterval: () => 1, clearInterval() {}, Log: { info() {}, warn() {} },
    ApexRoster: { DEFERRED_EDGES: [] }, window: { __APEX_BUILD: 321 },
    document: { createElement: () => ({}), head: { appendChild(el) { appended++; setImmediate(() => el.onload()); } } },
  });
  vm.runInContext(await readFile(new URL("../../js/ui/update-check.js", import.meta.url), "utf8"), ctx);
  vm.runInContext(await readFile(new URL("../../js/core/script-loader.js", import.meta.url), "utf8"), ctx);
  vm.runInContext("globalThis.u = UpdateCheck.create({booted:321}); globalThis.loader = ScriptLoader.create();", ctx);
  for (const f of ["js/circuits/monza.js", "js/circuits/scenery/monza.js", "js/race/pit-lane.js", "js/audio/engine.js"]) {
    assert.equal(await ctx.loader.load([f], []), true, f);
  }
  assert.equal(appended, 4);
  assert.deepEqual(pageFired, [], "no load waited out a page timer (each used to wait out the 1.5 s timer)");
  ctx.u.stop();
});

// R3-PHONE-8: lazy files were keyed `?v=<build>`, a new URL for ~200 files on
// every deploy whatever changed. The staged shell now carries a content-hash map
// (tools/ci/bump-cache.mjs); install seeds under it, and copies a file an older
// generation already holds under that exact hash instead of downloading it.
const hash12 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);
function lazyShellFetch(map, seen) {
  return async (request) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (seen) seen.push(url.pathname.slice(1) + url.search);
    if (url.pathname.endsWith("/version.json")) return new Response('{"build":322}', { status: 200 });
    if (url.pathname.endsWith("/index.html")) {
      return new Response(`<meta name="apex-build" content="322"><script src="js/game.js?v=${hash12("body of js/game.js")}"></script>` +
        (map ? `<script type="application/json" id="apex-lazy-v">${JSON.stringify(map)}</script>` : ""), { status: 200 });
    }
    return new Response("body of " + url.pathname.slice(1), { status: 200 });
  };
}

test("install seeds lazy files under the shell's content-hash map; no map keeps the build key", async () => {
  const map = { "js/circuits/monza.js": hash12("body of js/circuits/monza.js"), "js/render/glx/glx.js": hash12("body of js/render/glx/glx.js") };
  const h = createHarness({ fetchImpl: lazyShellFetch(map) });
  await h.lifecycleEvent("install").done();
  const keys = [...h.stores.get("apex26-322").keys()];
  assert.ok(keys.includes(`${ORIGIN}/js/circuits/monza.js?v=${map["js/circuits/monza.js"]}`), "optional lazy file under its hash");
  assert.ok(keys.includes(`${ORIGIN}/js/render/glx/glx.js?v=${map["js/render/glx/glx.js"]}`), "required GLX under its hash");
  assert.ok(keys.includes(`${ORIGIN}/js/circuits/spa.js?v=322`), "a file the map does not name keeps the build");
  assert.ok(!keys.includes(`${ORIGIN}/js/circuits/monza.js?v=322`));
  const dev = createHarness({ fetchImpl: lazyShellFetch(null) });
  await dev.lifecycleEvent("install").done();
  assert.ok(dev.stores.get("apex26-322").has(`${ORIGIN}/js/circuits/monza.js?v=322`), "no map: ?v=<build>, as before");
});

test("an unchanged hashed file is copied from the older generation, only when its bytes match the key", async () => {
  const monza = hash12("body of js/circuits/monza.js"), spa = hash12("body of js/circuits/spa.js");
  const seen = [];
  const h = createHarness({ fetchImpl: lazyShellFetch({ "js/circuits/monza.js": monza, "js/circuits/spa.js": spa }, seen),
    globals: { crypto: webcrypto } });
  h.stores.set("apex26-321", new Map([
    [`${ORIGIN}/js/circuits/monza.js?v=${monza}`, new Response("body of js/circuits/monza.js")],
    // a cache-first miss filed a newer deploy's body under this key (Pages ignores ?v=)
    [`${ORIGIN}/js/circuits/spa.js?v=${spa}`, new Response("some other build's spa")],
  ]));
  await h.lifecycleEvent("install").done();
  assert.ok(!seen.includes(`js/circuits/monza.js?v=${monza}`), "the unchanged file is not downloaded again");
  assert.ok(seen.includes(`js/circuits/spa.js?v=${spa}`), "a copy whose digest disagrees with its key is refetched");
  const cur = h.stores.get("apex26-322");
  assert.equal(await cur.get(`${ORIGIN}/js/circuits/monza.js?v=${monza}`).clone().text(), "body of js/circuits/monza.js");
  assert.equal(await cur.get(`${ORIGIN}/js/circuits/spa.js?v=${spa}`).clone().text(), "body of js/circuits/spa.js");
});


// #11300 H2: a body this worker verified carries its hash, so the next deploy's reuse skips the digest.
test("a reused body already stamped verified is copied with no digest; an unstamped one is digested once", async () => {
  const monza = hash12("body of js/circuits/monza.js"), spa = hash12("body of js/circuits/spa.js");
  const digested = [];
  const subtle = { digest: (alg, body) => { digested.push(new TextDecoder().decode(body)); return webcrypto.subtle.digest(alg, body); } };
  const seen = [];
  const h = createHarness({ fetchImpl: lazyShellFetch({ "js/circuits/monza.js": monza, "js/circuits/spa.js": spa }, seen),
    globals: { crypto: { subtle } } });
  h.stores.set("apex26-321", new Map([
    [`${ORIGIN}/js/circuits/monza.js?v=${monza}`, new Response("body of js/circuits/monza.js", { headers: { "X-Apex-Verified-Sha256": monza } })],
    [`${ORIGIN}/js/circuits/spa.js?v=${spa}`, new Response("body of js/circuits/spa.js")],
  ]));
  await h.lifecycleEvent("install").done();
  const count = (body) => digested.filter((b) => b === body).length;
  assert.equal(count("body of js/circuits/monza.js"), 0, "a stamped reused body is not digested again");
  assert.equal(count("body of js/circuits/spa.js"), 1, "an unstamped reused body is digested once");
  assert.ok(!seen.some((u) => u.startsWith("js/circuits/monza.js?") || u.startsWith("js/circuits/spa.js?")), "both reused, neither downloaded");
  const cur = h.stores.get("apex26-322");
  for (const [rel, hex] of [["monza", monza], ["spa", spa]]) {
    const hit = cur.get(`${ORIGIN}/js/circuits/${rel}.js?v=${hex}`);
    assert.equal(hit.headers.get("X-Apex-Verified-Sha256"), hex, rel + ": the copy is stamped for the next deploy");
    assert.equal(await hit.clone().text(), `body of js/circuits/${rel}.js`);
  }
  // A freshly downloaded hashed file is stamped too (the network path verified it).
  const entry = "js/" + "game" + ".js", entryHash = hash12("body of " + entry);
  assert.equal(cur.get(`${ORIGIN}/${entry}?v=${entryHash}`).headers.get("X-Apex-Verified-Sha256"), entryHash);
});

// #13066 R4: caches.match(url) returns the first copy across all caches; a bad one there must not end the reuse
// while another generation holds good bytes. apex26-320 is created first, so a creation-order walk meets it first.
test("install reuse skips an old generation's bad bytes for a newer generation's good copy, with no fetch", async () => {
  const monza = hash12("body of js/circuits/monza.js");
  const key = `${ORIGIN}/js/circuits/monza.js?v=${monza}`;
  const seen = [];
  const h = createHarness({ fetchImpl: lazyShellFetch({ "js/circuits/monza.js": monza }, seen) });
  h.stores.set("apex26-320", new Map([[key, new Response("stale bytes filed under the new key")]]));
  h.stores.set("apex26-321", new Map([[key, new Response("body of js/circuits/monza.js")]]));
  await h.lifecycleEvent("install").done();
  assert.ok(!seen.some((u) => u.startsWith("js/circuits/monza.js")), "the good copy is reused: no network fetch");
  const hit = h.stores.get("apex26-322").get(key);
  assert.equal(await hit.clone().text(), "body of js/circuits/monza.js", "the newer generation's good bytes are copied");
  assert.equal(hit.headers.get("X-Apex-Verified-Sha256"), monza);
});

test("reusePinned copies a path-pinned file from another generation, never from the one being filled", async () => {
  const h = createHarness();
  const rel = "vendor/three-0.187.0/three.core.min.js";
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/${rel}`, new Response("three-core")]]));
  const cache = await h.context.caches.open("apex26-322");
  assert.equal(await h.context.reusePinned(cache, rel, "apex26-322"), true, "reused with no fetch (the harness fetch rejects)");
  assert.equal(await h.stores.get("apex26-322").get(`${ORIGIN}/${rel}`).clone().text(), "three-core");
  const empty = await h.context.caches.open("apex26-323");
  assert.equal(await h.context.reusePinned(empty, "vendor/" + "absent-1.2.3/x.js", "apex26-323"), false, "no copy anywhere: the network path runs");
});

// #11300 H1: offline retry refuses a js/ key that is not 12-hex, so an optional keyed by the deploy's lazy map
// (tools/ci/bump-cache.mjs) is the one it can fill after an install miss. Any stamped seed shows it; the overlay
// pair the bug hit is pinned on the stamper side (load-order.test.mjs).
test("offline retry fills a missing 12-hex optional js file and refuses a build-keyed one", async () => {
  const monza = hash12("body of js/circuits/monza.js");
  let down = true;
  const shell = lazyShellFetch({ "js/circuits/monza.js": monza });
  const fetchImpl = (request) => {
    const u = typeof request === "string" ? request : request.url;
    if (down && /js\/circuits\/(monza|spa)\.js/.test(u)) return Promise.resolve(new Response("gone", { status: 503 }));
    return shell(request);
  };
  const h = createHarness({ fetchImpl, workerURL: `${ORIGIN}/sw.js?v=322` });
  await h.lifecycleEvent("install").done();
  const cache = h.stores.get("apex26-322");
  const hashed = `${ORIGIN}/js/circuits/monza.js?v=${monza}`, built = `${ORIGIN}/js/circuits/spa.js?v=322`;
  assert.ok(!cache.has(hashed) && !cache.has(built), "both missed at install");
  down = false;
  // One ask: the fake cache hands back its stored status Response, so a second read would find the body consumed.
  const before = await askOffline(h, "apex-offline-retry");
  assert.equal(before.coreReady, true);
  assert.equal(before.retrying, true);
  for (let i = 0; i < 400 && !cache.has(hashed); i++) await new Promise((r) => setTimeout(r, 2));
  assert.ok(cache.has(hashed), "the retry fills the hash-keyed optional");
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!cache.has(built), "a build-keyed js/ optional is never retried: the deploy map must key it");
});

test("install rejects mismatched or missing shell generation before opening a cache", async () => {
  for (const meta of ['<meta name="apex-build" content="320">', '']) {
    const ordinary = installFetch();
    let offline = false;
    const h = createHarness({ fetchImpl: (request) => offline ? Promise.reject(new Error("offline")) : requestKey(request).endsWith('/index.html')
      ? Promise.resolve(new Response(meta + '<script src="js/game.js?v=320"></script>')) : ordinary(request) });
    h.stores.set("apex26-320", new Map([
      [`${ORIGIN}/index.html`, new Response("healthy old shell")],
      [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    ]));
    await assert.rejects(h.lifecycleEvent("install").done(), /shell build does not match/);
    assert.equal(h.stores.has("apex26-321"), false);
    assert.equal(h.skipped, 0);
    assert.deepEqual(h.deleted, []);
    assert.equal(await (await h.stores.get("apex26-320").get(`${ORIGIN}/index.html`).clone()).text(), "healthy old shell");
    offline = true;
    const reload = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?offline=1` });
    assert.equal(await (await reload.responsePromise).text(), "healthy old shell");
    await Promise.all(reload.lifetimes);
  }
});

test("navigation returns the network shell before generation lookup and consumes its cache clone safely", async () => {
  const version = deferred();
  const shell = '<meta name="apex-build" content="321">fresh shell';
  const h = createHarness({ fetchImpl: (request) => requestKey(request).endsWith('/version.json')
    ? version.promise : Promise.resolve(new Response(shell)) });
  const event = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/race` });
  const response = await event.responsePromise;
  assert.equal(await response.text(), shell);
  let settled = false;
  const done = Promise.all(event.lifetimes).then(() => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(settled, false);
  version.resolve(new Response('{"build":321}'));
  await done;
  assert.equal(await h.stores.get("apex26-321").get(`${ORIGIN}/race`).text(), shell);
});

// Secondary documents share navigation caching, but never the game's shell.
for (const page of ["controller.html", "bench.html", "cockpit-view.html"]) {
  for (const query of ["?code=ROOM", "?b=321", "?b=322"]) {
    test(`offline ${page}${query} restores its own cached document`, async () => {
      const h = settledShellHarness({ online: false, fetchImpl: () => Promise.reject(new TypeError("offline")) });
      h.stores.get("apex26-321").set(`${ORIGIN}/${page}`, new Response(`own ${page}`));
      const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/${page}${query}` });
      assert.equal(await (await nav.responsePromise).text(), `own ${page}`);
    });
    test(`offline uncached ${page}${query} never serves the game shell`, async () => {
      const h = settledShellHarness({ online: false, fetchImpl: () => Promise.reject(new TypeError("offline")) });
      const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/${page}${query}` });
      assert.equal((await nav.responsePromise).status, 0);
    });
  }
}

for (const asset of ["js/career/career-ui.js", "js/career/career-planning-ui.js"]) {
  for (const failure of ["503", "quota", "interrupted"]) {
    test(`${asset} ${failure} aborts update and preserves offline prior generation`, async () => {
      let offline = false;
      const ordinary = lazyShellFetch(Object.fromEntries(["js/career/career-ui.js", "js/career/career-planning-ui.js"].map((u) => [u, hash12("body of " + u)])));
      const h = createHarness({
        fetchImpl: (request) => {
          if (offline) return Promise.reject(new TypeError("offline"));
          if (requestKey(request).includes("/" + asset)) {
            if (failure === "503") return Promise.resolve(new Response("unavailable", { status: 503 }));
            if (failure === "interrupted") return Promise.reject(new TypeError("connection interrupted"));
          }
          return ordinary(request);
        },
        putImpl: (_name, request) => {
          if (failure === "quota" && requestKey(request).includes("/" + asset)) {
            throw new DOMException("full", "QuotaExceededError");
          }
        },
      });
      h.stores.set("apex26-321", new Map([
        [`${ORIGIN}/`, new Response("old shell")],
        [`${ORIGIN}/index.html`, new Response("old shell")],
        [`${ORIGIN}/js/career/career-ui.js?v=aaaaaaaaaaaa`, new Response("old career")],
        [`${ORIGIN}/__apex_install_complete__`, new Response("complete")],
        [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
      ]));
      await assert.rejects(h.lifecycleEvent("install").done());
      assert.equal(h.skipped, 0);
      // #6625: the partial apex26-322 (shell + part of the required set) goes with
      // the failed install, because the settled apex26-321 still serves.
      assert.deepEqual(h.deleted, ["apex26-322"]);
      assert.equal(h.stores.has("apex26-322"), false);
      assert.ok(h.stores.get("apex26-321").has(`${ORIGIN}/__apex_install_settled__`));
      offline = true;
      // A rejected installing worker never controls clients; the previous worker
      // continues serving the retained generation, including after a restart.
      const active = createHarness({ fetchImpl: () => Promise.reject(new TypeError("offline")) });
      for (const [name, store] of h.stores) active.stores.set(name, store);
      const nav = active.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
      assert.equal(await (await nav.responsePromise).text(), "old shell");
      const lazy = active.fetchEvent({ method: "GET", url: `${ORIGIN}/js/career/career-ui.js?v=aaaaaaaaaaaa` });
      assert.equal(await (await lazy.responsePromise).text(), "old career");
      // The update reload's ?b=322 is never answered from the dropped partial shell.
      const bust = active.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=322` });
      await assertBustHop(await bust.responsePromise, "no shell >= 322 survives the failed install");
    });
  }
}

test("the complete strict Career group is required and loads offline under its content-hash keys", async () => {
  const roster = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const files = [...roster.LAZY_CAREER_UI, ...roster.LAZY_CAREER], edges = [...roster.LAZY_CAREER_UI_EDGES, ...roster.LAZY_CAREER_EDGES];
  const map = Object.fromEntries(files.map((u) => [u, hash12("body of " + u)]));
  const h = createHarness({ fetchImpl: lazyShellFetch(map) });
  h.stores.set("apex26-321", new Map([
    ["old", new Response("old")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]));
  await h.lifecycleEvent("install").done();
  const store = h.stores.get("apex26-322");
  const status = await store.get(`${ORIGIN}/__apex_offline_status__`).clone().json();
  for (const file of files) {
    const key = `${file}?v=${map[file]}`;
    assert.ok(store.has(`${ORIGIN}/${key}`));
    assert.ok(status.required.includes(key), `${file} belongs to the required install pool`);
  }
  const offline = createHarness({ fetchImpl: () => Promise.reject(new TypeError("offline")) });
  for (const [name, saved] of h.stores) offline.stores.set(name, saved);
  const loaded = [];
  const ctx = vm.createContext({
    window: { __APEX_BUILD: 322 }, ApexRoster: { DEFERRED_EDGES: [] }, setTimeout, clearTimeout,
    document: {
      getElementById: (id) => id === "apex-lazy-v" ? { textContent: JSON.stringify(map) } : null,
      createElement: (tag) => ({ tagName: tag.toUpperCase() }),
      head: { appendChild(script) {
        if (script.tagName !== "SCRIPT") return;
        const event = offline.fetchEvent({ method: "GET", url: `${ORIGIN}/${script.src}` });
        event.responsePromise.then(async (res) => {
          if (res.ok) { loaded.push(script.src.split("?")[0]); script.onload(); }
          else script.onerror();
          await Promise.all(event.lifetimes);
        });
      } },
    },
  });
  vm.runInContext(await readFile(new URL("../../js/core/script-loader.js", import.meta.url), "utf8") + "\n;globalThis.loader = ScriptLoader.create();", ctx, { filename: absSrc("js/core/script-loader.js") });
  assert.equal(await ctx.loader.load(files, edges, { strict: true }), true);
  assert.deepEqual([...loaded].sort(), [...files].sort(), "the whole group loads from installed caches");
  assert.ok(loaded.indexOf("js/career/career-planning-ui.js") < loaded.indexOf("js/career/career-ui.js"), "strict predecessor loads before the screen");
  await h.lifecycleEvent("activate").done();
  assert.deepEqual(h.deleted, [], "the settled prior generation stays while matchAll is absent");
});


test("fresh wrong-generation essential bytes reject installation and retain the old cache", async () => {
  const ordinary = lazyShellFetch({ "js/career/career-ui.js": hash12("expected career") });
  const h = createHarness({ fetchImpl: ordinary });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/index.html`, new Response("old shell")]]));
  await assert.rejects(h.lifecycleEvent("install").done(), /Content hash mismatch/);
  assert.ok(h.stores.has("apex26-321"));
  assert.equal(h.deleted.includes("apex26-321"), false);
});

test("runtime stamped asset rejects a mismatched network body without caching it", async () => {
  const url = `${ORIGIN}/js/fresh.js?v=${hash12("expected")}`;
  const h = createHarness({ fetchImpl: async () => new Response("other generation") });
  const event = h.fetchEvent({ method: "GET", url });
  const res = await event.responsePromise;
  await Promise.all(event.lifetimes);
  assert.equal(res.type, "error");
  for (const store of h.stores.values()) assert.equal(store.has(url), false);
});

test("optional stamped mismatch is omitted without poisoning the successful generation", async () => {
  const map = { "js/circuits/monza.js": hash12("expected monza") };
  const h = createHarness({ fetchImpl: lazyShellFetch(map) });
  await h.lifecycleEvent("install").done();
  const store = h.stores.get("apex26-322");
  assert.equal(store.has(`${ORIGIN}/js/circuits/monza.js?v=${map["js/circuits/monza.js"]}`), false);
  assert.equal(h.skipped, 1);
});

test("optional digest verification expires without caching a late verified response", { timeout: 5000 }, async () => {
  const body = "body of js/circuits/monza.js", hash = hash12(body), pending = new Map(), digest = deferred();
  let checked = false;
  const h = createHarness({ fetchImpl: lazyShellFetch({ "js/circuits/monza.js": hash }), globals: {
    setTimeout(callback, ms, ...args) {
      if (ms !== 4000) return setTimeout(callback, ms, ...args);
      const id = {}; pending.set(id, callback); return id;
    },
    clearTimeout(id) { if (!pending.delete(id)) clearTimeout(id); },
    crypto: { subtle: { digest(algorithm, bytes) {
      if (Buffer.from(bytes).toString() !== body) return webcrypto.subtle.digest(algorithm, bytes);
      checked = true;
      queueMicrotask(() => { for (const expire of pending.values()) expire(); });
      return digest.promise;
    } } },
  } });
  await h.lifecycleEvent("install").done();
  assert.equal(checked, true, "the deadline fires during digest work, not during fetch");
  const store = h.stores.get("apex26-322"), url = `${ORIGIN}/js/circuits/monza.js?v=${hash}`;
  assert.equal(h.skipped, 1, "optional verification cannot block a healthy installation");
  assert.equal(store.has(url), false);
  digest.resolve(await webcrypto.subtle.digest("SHA-256", Buffer.from(body)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.has(url), false, "late verification cannot write after its deadline");
});

test("required stamped admission fails closed without digest support", async () => {
  for (const crypto of [undefined, { subtle: { digest: async () => { throw new Error("digest unavailable"); } } }]) {
    const h = createHarness({ fetchImpl: lazyShellFetch(null), globals: { crypto } });
    await assert.rejects(h.lifecycleEvent("install").done(), /verify content hash|digest unavailable/);
    assert.equal(h.skipped, 0);
    assert.equal(h.stores.get("apex26-322").has(`${ORIGIN}/__apex_install_complete__`), false);
  }
});

test("cache retirement retains the actual previous settled build across gaps for old worker URLs", async () => {
  for (const clientWindows of [0, 1, undefined]) {
    const state = { offline: false }, body = "previous build worker", worker = `js/track/build-worker.js?v=${hash12(body)}`;
    const h = createHarness({ fetchImpl: generationFetch(state), clientWindows });
    const settled = () => [`${ORIGIN}/__apex_install_settled__`, new Response("settled")];
    h.stores.set("apex26-300", new Map([settled()]));
    h.stores.set("apex26-314", new Map([settled(), [`${ORIGIN}/${worker}`, new Response(body)]]));
    h.stores.set("apex26-320", new Map([[`${ORIGIN}/__apex_install_complete__`, new Response("complete")]]));
    h.stores.set("apex26-321", new Map([settled(), [`${ORIGIN}/js/track/build-worker.js?v=${hash12("current worker")}`, new Response("current worker")]]));
    h.stores.set("apex26-322", new Map([settled()]));
    h.stores.set("apex26-unknown", new Map([["unrelated", new Response("leave alone")]]));
    await h.lifecycleEvent("activate").done();
    const keepPrevious = clientWindows !== 0;
    assert.equal(h.stores.has("apex26-314"), keepPrevious, "missing clients API conservatively retains the installed predecessor");
    assert.ok(h.stores.has("apex26-321"));
    assert.ok(h.stores.has("apex26-322"), "newer caches are never retired by this worker");
    assert.ok(h.stores.has("apex26-unknown"), "unrecognized cache metadata stays untouched");
    assert.equal(h.stores.has("apex26-300"), false, "retention stays bounded to one actual predecessor");
    assert.equal(h.stores.has("apex26-320"), false, "a partial arithmetic predecessor cannot displace the older settled one");
    state.offline = true;
    const oldWorker = h.fetchEvent(new Request(`${ORIGIN}/${worker}`));
    const response = await oldWorker.responsePromise;
    if (keepPrevious) assert.equal(await response.text(), body, "an old-shell worker still resolves its exact changed content key offline");
    else assert.equal(response.type, "error");
    await Promise.all(oldWorker.lifetimes);
  }
});

test("essential preload URLs get one verified admission while optional-only hints and recovery remain intact", async () => {
  const files = Array.from({ length: 6 }, (_, i) => ({ path: `css/title-${i}.css`, body: `body { --fixture-${i}: ${i}; }` }));
  for (const scenario of ["cold", "warm", "corrupt"]) {
    const puts = new Map(), fetches = new Map(); let digests = 0;
    const urls = files.map(f => `${f.path}?v=${hash12(f.body)}`);
    const shell = '<meta name="apex-build" content="321">' + urls.map(u => `<link rel="preload" as="style" href="${u}"><link rel="stylesheet" href="${u}">`).join("") +
      '<link rel="preload" as="font" href="assets/fonts/fixture.woff2">';
    const h = createHarness({ fetchImpl: async request => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`), key = url.pathname.slice(1) + url.search;
      fetches.set(key, (fetches.get(key) || 0) + 1);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}');
      if (url.pathname.endsWith("/index.html")) return new Response(shell);
      const css = files.find(f => `/${f.path}` === url.pathname);
      if (css) return new Response(css.body);
      if (url.pathname.endsWith("/fixture.woff2")) return new Response("optional miss", { status: 404 });
      return new Response("asset");
    }, putImpl: (_name, request) => { const key = requestKey(request); puts.set(key, (puts.get(key) || 0) + 1); }, globals: {
      crypto: { subtle: { digest(algorithm, bytes) { digests++; return webcrypto.subtle.digest(algorithm, bytes); } } },
    } });
    if (scenario !== "cold") h.stores.set("apex26-314", new Map(files.map((f, i) => [`${ORIGIN}/${urls[i]}`, new Response(scenario === "corrupt" && i === 0 ? "corrupt" : f.body)])));
    await h.lifecycleEvent("install").done();
    const cache = h.stores.get("apex26-321"), status = await cache.get(`${ORIGIN}/__apex_offline_status__`).json();
    for (let i = 0; i < files.length; i++) {
      const url = urls[i];
      assert.equal(puts.get(`${ORIGIN}/${url}`), 1, `${scenario}: required CSS writes once`);
      assert.equal(fetches.get(url) || 0, scenario === "cold" || (scenario === "corrupt" && i === 0) ? 1 : 0, `${scenario}: no duplicate network fetch`);
      assert.equal(await cache.get(`${ORIGIN}/${url}`).text(), files[i].body);
      assert.ok(status.required.includes(url));
      assert.equal(status.optional.includes(url), false, "preload hints cannot duplicate required URLs");
    }
    assert.equal(digests, files.length + (scenario === "corrupt" ? 1 : 0), "one digest per required CSS, plus only a corrupt old-copy recovery");
    assert.ok(status.optional.includes("assets/fonts/fixture.woff2"), "optional-only fonts keep their existing policy");
    assert.equal(cache.has(`${ORIGIN}/assets/fonts/fixture.woff2`), false, "optional-only miss remains tolerated");
    assert.equal(h.skipped, 1);
  }
});

// #5007: runtime-cached sfx, the baked pack (?h=), opt-in vendors and the path-pinned three.js
// island lived only in the generation that first fetched them; the next deploy's install never
// carried them and activate swept the only copy (offline: gone; online: re-downloaded).
test("install carries runtime entries into the new generation, revalidated, and the sweep keeps them (#5007)", async () => {
  const md5 = (body) => createHash("md5").update(body).digest("hex");
  const H1 = md5("pack-x"), H2 = md5("pack-y-old");
  const poisonedKey = `assets/pack/z.ktx2?h=${md5("pack-z-old")}`;
  const seed = {
    [`${ORIGIN}/assets/pack/x.ktx2?h=${H1}`]: ["pack-x", { ETag: '"px"' }],          // unchanged → 304
    [`${ORIGIN}/assets/pack/y.ktx2?h=${H2}`]: ["pack-y-old", { ETag: '"py1"' }],      // rebaked → 200 → dropped
    [`${ORIGIN}/${poisonedKey}`]: ["pack-z-new", { ETag: '"pz"' }],                          // wrong bytes under old hash
    [`${ORIGIN}/assets/sfx/legacy.mp3`]: ["engine", { "Last-Modified": "Mon, 02 Nov 2026 00:00:00 GMT" }],   // not in ASSET_HASH
    [`${ORIGIN}/assets/sfx/changed.mp3`]: ["old-sfx", { ETag: '"c1"' }],             // changed → fresh body
    [`${ORIGIN}/assets/sfx/crowd.mp3`]: ["crowd", { ETag: '"cr"' }],                 // 200 with the same ETag → unchanged
    [`${ORIGIN}/assets/sfx/removed.mp3`]: ["gone", { ETag: '"r"' }],                // 404 → dropped
    [`${ORIGIN}/vendor/rapier-0.19.3/rapier.mjs`]: ["rapier", {}],                  // path-pinned, no validators
    [`${ORIGIN}/vendor/three-0.187.0/three.core.min.js`]: ["three-core", {}],       // install reuses, no download
    [`${ORIGIN}/assets/voice/a.bin`]: ["voice", { ETag: '"v"' }],                   // VOICE_CACHE's class: not carried
    [`${ORIGIN}/js/ui/hud.js?v=aaaaaaaaaaaa`]: ["old", {}],                            // a ?v= key nobody lists: not carried
    [`${ORIGIN}/assets/pack/manifest.json?b=320`]: ["man-320", { ETag: '"m"' }],      // the old build's key (#5629): not carried
  };
  const base = installFetch();
  const asked = [];
  let offline = false;
  const fetchImpl = async (request, init) => {
    if (offline) throw new TypeError("offline");
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    const h = (init && init.headers) || {};
    if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/vendor/three-")) asked.push(url.pathname + url.search);
    if (url.pathname === "/assets/pack/x.ktx2") return new Response(null, { status: h["If-None-Match"] === '"px"' ? 304 : 500 });
    if (url.pathname === "/assets/pack/y.ktx2") return new Response("pack-y-new", { status: 200, headers: { ETag: '"py2"' } });
    if (url.pathname === "/assets/pack/z.ktx2") return new Response(null, { status: 304 });
    if (url.pathname === "/assets/pack/manifest.json") {
      assert.equal(url.search, "?b=321");
      assert.equal(init.cache, "no-store");
      return new Response(JSON.stringify({ stripHash: H1 }));
    }
    if (url.pathname === "/assets/sfx/legacy.mp3") return new Response(null, { status: h["If-Modified-Since"] ? 304 : 500 });
    if (url.pathname === "/assets/sfx/changed.mp3") return new Response("new-sfx", { status: 200, headers: { ETag: '"c2"' } });
    if (url.pathname === "/assets/sfx/crowd.mp3") return new Response("crowd-again", { status: 200, headers: { ETag: '"cr"' } });
    if (url.pathname === "/assets/sfx/removed.mp3") return new Response("nope", { status: 404 });
    return base(request, init);
  };
  const harness = createHarness({ fetchImpl, clientWindows: 0 });
  harness.stores.set("apex26-320", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    ...Object.entries(seed).map(([k, [body, headers]]) => [k, new Response(body, { status: 200, headers })]),
  ]));
  await harness.lifecycleEvent("install").done();
  await harness.lifecycleEvent("activate").done();
  assert.equal(harness.stores.has("apex26-320"), false, "the old generation is swept");
  const now = harness.stores.get("apex26-321");
  const text = async (k) => (now.has(`${ORIGIN}/${k}`) ? now.get(`${ORIGIN}/${k}`).clone().text() : undefined);
  assert.equal(await text(`assets/pack/x.ktx2?h=${H1}`), "pack-x", "an unchanged pack file survives the deploy");
  assert.equal(await text("assets/sfx/legacy.mp3"), "engine", "sfx survives the deploy");
  assert.equal(await text("vendor/rapier-0.19.3/rapier.mjs"), "rapier", "an opt-in path-pinned vendor survives");
  assert.equal(await text("vendor/three-0.187.0/three.core.min.js"), "three-core", "the three.js island is reused");
  assert.equal(await text("assets/sfx/changed.mp3"), "new-sfx", "a changed bare file is stored fresh");
  assert.equal(await text("assets/sfx/crowd.mp3"), "crowd", "a 200 with the stored ETag counts as unchanged");
  assert.equal(await text(`assets/pack/y.ktx2?h=${H2}`), undefined, "a ?h= key whose file changed is dropped, never refilled with other bytes");
  assert.equal(await text(poisonedKey), undefined, "previously poisoned bytes cannot carry, even with a matching validator");
  assert.equal(await text("assets/sfx/removed.mp3"), undefined, "a file the deploy removed is dropped");
  assert.equal(await text("assets/voice/a.bin"), undefined, "voices are VOICE_CACHE's");
  assert.equal(await text("js/ui/hud.js?v=aaaaaaaaaaaa"), undefined, "unlisted ?v= keys are not carried");
  assert.equal(await text("assets/pack/manifest.json?b=320"), undefined, "a build-keyed manifest stays with its build (#5629)");
  assert.ok(!asked.includes("/vendor/three-0.187.0/three.core.min.js"), "no download for a path-pinned file already on the device");
  assert.equal(asked.filter((url) => url === "/assets/pack/manifest.json?b=321").length, 1);
  offline = true;
  const manifest = harness.fetchEvent(new Request(`${ORIGIN}/assets/pack/manifest.json?b=321`));
  assert.deepEqual(await (await manifest.responsePromise).json(), { stripHash: H1 });
  await Promise.all(manifest.lifetimes);
  const strip = harness.fetchEvent(new Request(`${ORIGIN}/assets/pack/x.ktx2?h=${H1}`));
  assert.equal(await (await strip.responsePromise).text(), "pack-x");
});

test("a retained generation cannot supply wrong pack bytes after an upgrade", async () => {
  const asset = `${ORIGIN}/assets/pack/x.bin`, contents = "expected bytes";
  const url = asset + "?h=" + createHash("md5").update(contents).digest("hex");
  const base = installFetch();
  let online = false, attempts = 0;
  const h = createHarness({ clientWindows: 1, fetchImpl: (request, init) => {
    if (requestKey(request) !== url) return base(request, init);
    attempts++;
    if (!online) throw new TypeError("offline");
    return new Response(contents);
  } });
  const previous = new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    [url, new Response("wrong generation")],
  ]);
  h.stores.set("apex26-320", previous);
  await h.lifecycleEvent("install").done();
  await h.lifecycleEvent("activate").done();
  assert.ok(h.stores.has("apex26-320"), "an open window retains its shell");
  async function read() {
    const event = h.fetchEvent(new Request(url));
    const response = await event.responsePromise;
    await Promise.all(event.lifetimes);
    return response;
  }
  assert.equal((await read()).type, "error", "offline must not serve the rejected predecessor");
  online = true;
  assert.equal(await (await read()).text(), contents, "an online retry repairs it");
  online = false;
  assert.equal(await (await read()).text(), contents, "the repaired copy works offline");
  assert.equal(attempts, 2, "only the miss and online recovery needed the network");

  // An old worker can also pre-fill the new cache before its own worker installs.
  // It must not mask a valid retained copy when the network is unavailable.
  h.stores.get("apex26-321").set(url, new Response("bad pre-fill"));
  previous.set(url, new Response(contents));
  assert.equal(await (await read()).text(), contents);
  assert.equal(attempts, 2);
});

for (const [badBuild, unreadable] of [[320, false], [321, false], [320, true], [321, true]]) {
  test(`install recovers a pack after a ${unreadable ? "read error" : "digest mismatch"} in generation ${badBuild}`, async () => {
    const body = "downloaded model", hash = createHash("md5").update(body).digest("hex");
    const url = ORIGIN + "/assets/pack/model.bin?h=" + hash;
    const install = installFetch();
    let packRequests = 0;
    const h = createHarness({
      clientWindows: 0,
      matchImpl(name, request) {
        if (unreadable && name === "apex26-" + badBuild && requestKey(request) === url) throw new Error("cache read failed");
      },
      fetchImpl(request, init) {
        if (requestKey(request) !== url) return install(request, init);
        packRequests++;
        throw new TypeError("pack unavailable");
      },
    });
    const previous = new Map([
      [ORIGIN + "/__apex_install_settled__", new Response("settled")],
      [url, new Response(body)],
    ]);
    h.stores.set("apex26-" + (badBuild - 1), previous);
    h.stores.set("apex26-" + badBuild, new Map([[url, new Response("different model")]]));

    await h.lifecycleEvent("install").done();
    await h.lifecycleEvent("activate").done();
    assert.equal(h.stores.has("apex26-" + (badBuild - 1)), false, "activation swept the valid predecessor");
    const event = h.fetchEvent(new Request(url));
    assert.equal(await (await event.responsePromise).text(), body, "valid downloaded bytes survive the sweep");
    await Promise.all(event.lifetimes);
    assert.equal(packRequests, 0, "repairing and reading this content-addressed entry requires no download");
  });
}

test("an unreadable new generation cannot hide a later verified pack copy offline", async () => {
  const contents = "pack", url = ORIGIN + "/assets/pack/x.bin?h=" + createHash("md5").update(contents).digest("hex");
  const h = createHarness({
    fetchImpl: async () => { throw new TypeError("offline"); },
    storageMatchImpl(req, options) {
      if (requestKey(req) === url && options?.cacheName === "apex26-322") throw new Error("cache read failed");
    },
  });
  // Prime this worker's cache order before another worker adds generations.
  await h.fetchEvent(new Request(ORIGIN + "/warm.js")).responsePromise;
  h.stores.set("apex26-322", new Map());
  h.stores.set("apex26-323", new Map([[url, new Response(contents)]]));
  const event = h.fetchEvent(new Request(url));
  assert.equal(await (await event.responsePromise).text(), contents);
  await Promise.all(event.lifetimes);
});

test("a failed cache read still lets a hashed pack file recover from the network", async () => {
  const contents = "pack", url = ORIGIN + "/assets/pack/x.bin?h=" + createHash("md5").update(contents).digest("hex");
  const h = createHarness({
    globals: { caches: {
      async keys() { return ["apex26-321"]; },
      async match(req) { if (requestKey(req) === url) throw new Error("cache read failed"); },
      async open() { return { async put() {} }; },
    } },
    fetchImpl: async (req) => requestKey(req) === url ? new Response(contents) : new Response('{"build":321}'),
  });
  const event = h.fetchEvent(new Request(url));
  assert.equal(await (await event.responsePromise).text(), contents);
  await Promise.all(event.lifetimes);
});

// ── W24 row 4: the version.json kill switch ──
function killHarness({ fetchImpl, unregister = async () => true } = {}) {
  let unregistered = 0;
  const h = createHarness({
    fetchImpl: fetchImpl || (async () => new Response('{"build":321,"swKill":true}', { status: 200 })),
    registration: { unregister: () => { unregistered++; return unregister(); } },
  });
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/index.html`, new Response("shell")]]));
  h.stores.set("apex26-voice", new Map());
  h.stores.set("other-proj", new Map());
  return { h, unregistered: () => unregistered };
}

test("kill switch: a version.json with swKill unregisters the worker and deletes every apex26 cache", async () => {
  const { h, unregistered } = killHarness();
  const ev = h.fetchEvent(new Request(`${ORIGIN}/version.json?_=1`));
  assert.equal((await (await ev.responsePromise).json()).swKill, true, "the page still gets the real answer");
  await Promise.all(ev.lifetimes);
  assert.equal(unregistered(), 1);
  assert.deepEqual([...h.stores.keys()], ["other-proj"], "apex26-<n> and apex26-voice go; another project's cache stays");
  const after = h.fetchEvent(new Request(`${ORIGIN}/js/game.js?v=abcdefabcdef`));
  assert.equal(after.responsePromise, undefined, "a retired worker no longer answers: the network does");
});

// #14975 C4: killWorker runs once per worker, so caches skipped here would stay for good.
test("kill switch: a refused unregister still deletes every apex26 cache", async () => {
  const { h, unregistered } = killHarness({ unregister: async () => { throw new Error("unregister refused"); } });
  const ev = h.fetchEvent(new Request(`${ORIGIN}/version.json?_=1`));
  await ev.responsePromise; await Promise.all(ev.lifetimes);
  assert.equal(unregistered(), 1, "the unregister was asked for, and refused");
  assert.deepEqual([...h.stores.keys()], ["other-proj"]);
});

test("kill switch: an install under the flag refuses to install and creates no cache", async () => {
  const fetchImpl = async (request) => {
    const u = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (u.pathname.endsWith("/version.json")) return new Response('{"build":321,"swKill":true}', { status: 200 });
    return installFetch()(request);
  };
  const h = createHarness({ fetchImpl });
  await assert.rejects(h.lifecycleEvent("install").done(), /swKill/);
  assert.equal(h.stores.has("apex26-321"), false);
  assert.equal(h.skipped, 0);
});

test("kill switch: a version.json without the flag (or swKill false) changes nothing", async () => {
  for (const body of ['{"build":321}', '{"build":321,"swKill":false}', '{"build":321,"swKill":"true"}']) {
    const { h, unregistered } = killHarness({ fetchImpl: async () => new Response(body, { status: 200 }) });
    const ev = h.fetchEvent(new Request(`${ORIGIN}/version.json?_=1`));
    await ev.responsePromise; await Promise.all(ev.lifetimes);
    assert.equal(unregistered(), 0, body);
    assert.ok(h.stores.has("apex26-320"), body);
  }
});

// #6625: a failed install takes its partial generation with it, but only while an
// older SETTLED generation can serve; a first install, or a build that already
// settled once, keeps its cache.
test("a failed install drops its partial cache only when an older settled generation remains (#6625)", async () => {
  const settledGen = (body) => new Map([
    [`${ORIGIN}/index.html`, new Response(body)],
    [`${ORIGIN}/__apex_install_complete__`, new Response("complete")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
  ]);
  const first = createHarness({ fetchImpl: installFetch({ failEssential: true }) });
  await assert.rejects(first.lifecycleEvent("install").done());
  assert.deepEqual(first.deleted, [], "a first install has nothing else to serve: keep it");
  assert.ok(first.stores.get("apex26-321").has(`${ORIGIN}/index.html`));

  const unsettledOlder = createHarness({ fetchImpl: installFetch({ failEssential: true }) });
  unsettledOlder.stores.set("apex26-320", new Map([[`${ORIGIN}/index.html`, new Response("old, never settled")]]));
  await assert.rejects(unsettledOlder.lifecycleEvent("install").done());
  assert.deepEqual(unsettledOlder.deleted, [], "an unsettled older cache is no fallback");

  const resettle = createHarness({ fetchImpl: installFetch({ failEssential: true }) });
  resettle.stores.set("apex26-320", settledGen("shell 320"));
  resettle.stores.set("apex26-321", settledGen("shell 321"));
  await assert.rejects(resettle.lifecycleEvent("install").done());
  assert.deepEqual(resettle.deleted, [], "a generation that already settled is never deleted by a failed re-install");

  const update = createHarness({ navigator: { onLine: true }, fetchImpl: installFetch({ failEssential: true }) });
  update.stores.set("apex26-320", settledGen("shell 320"));
  await assert.rejects(update.lifecycleEvent("install").done());
  assert.deepEqual(update.deleted, ["apex26-321"]);
  // The update reload's ?b=321 no longer finds the partial shell; the active worker hops it to "./".
  const active = createHarness({ immediateTimeoutMs: 15000, navigator: { onLine: true }, fetchImpl: () => new Promise(() => {}) });
  for (const [name, store] of update.stores) active.stores.set(name, store);
  await assertBustHop(await active.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=321` }).responsePromise);
});

// #6627 timeout branch, offline branch: same hop as the non-ok answer.
test("an offline ?b= bust newer than every cached shell hops to ./ instead of an error page (#6627)", async () => {
  const h = createHarness({ navigator: { onLine: false }, fetchImpl: () => Promise.reject(new TypeError("offline")) });
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/index.html`, new Response("stale shell")]]));
  await assertBustHop(await h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/?b=999` }).responsePromise);
  // The hop target is a plain navigation, which the cached shell answers offline.
  const plain = await h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` }).responsePromise;
  assert.equal(await plain.text(), "stale shell");
});

// #6629: iOS can evict apex26-<N> while keeping the registration. The active
// worker registered for N re-precaches it on the next plain online launch, or
// when the page asks for the offline status, and writes the markers again.
async function untilSettled(h, name = "apex26-321") {
  for (let i = 0; i < 400; i++) {
    const store = h.stores.get(name);
    if (store && store.has(`${ORIGIN}/__apex_install_settled__`)) return true;
    await new Promise((r) => setTimeout(r, 2));
  }
  return false;
}
function askOffline(h, type = "apex-offline-status") {
  const ch = new MessageChannel();
  const reply = new Promise((resolve) => ch.port1.once("message", resolve));
  h.messageEvent({ type }, [ch.port2]);
  return reply.finally(() => ch.port1.close());
}

test("an evicted generation is re-precached by the next plain online launch (#6629)", async () => {
  const h = createHarness({ navigator: { onLine: true }, fetchImpl: installFetch() });
  // Eviction kept the registration and then one runtime put re-created a marker-less apex26-321.
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/assets/sfx/beep.mp3`, new Response("runtime")]]));
  assert.equal((await askOffline(h)).known, false, "the damage reads as unknown");
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise;
  await Promise.all(nav.lifetimes);
  const store = h.stores.get("apex26-321");
  for (const k of ["index.html", "js/game.js?v=321", "css/style.css?v=321", "__apex_install_complete__", "__apex_install_settled__"]) {
    assert.ok(store.has(`${ORIGIN}/${k}`), k + " restored");
  }
  assert.ok(store.has(`${ORIGIN}/assets/sfx/beep.mp3`), "runtime entries survive the repair");
  assert.equal(h.skipped, 0, "a repair never calls skipWaiting");
  const status = await askOffline(h);
  assert.equal(status.known, true);
  assert.equal(status.coreReady, true);
});

test("the page's offline-status ask starts the repair of a missing generation (#6629)", async () => {
  const h = createHarness({ navigator: { onLine: true }, fetchImpl: installFetch() });
  assert.equal((await askOffline(h, "apex-offline-retry")).known, false);
  assert.equal(await untilSettled(h), true, "the required set and SETTLED are written back");
  assert.equal((await askOffline(h)).known, true);
});

// #14977 row 2: _repairOk was set once per worker, so a cache cleared later was never repaired.
test("a generation cleared after the worker checked it is repaired on the next offline-status ask (#14977)", async () => {
  const h = createHarness({ navigator: { onLine: true }, fetchImpl: installFetch() });
  await h.lifecycleEvent("install").done();
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise; await Promise.all(nav.lifetimes);   // the worker checks its settled generation once
  h.stores.delete("apex26-321");   // site caches cleared or evicted; the worker lives on
  assert.equal((await askOffline(h)).known, false);
  assert.equal(await untilSettled(h), true, "the repair runs again for the same generation name");
  const status = await askOffline(h);
  assert.equal(status.known, true);
  assert.equal(status.coreReady, true);
  // An older settled generation survives the clearing and answers the status: still a repair.
  h.stores.set("apex26-320", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  h.stores.delete("apex26-321");
  await askOffline(h);
  assert.equal(await untilSettled(h), true, "this worker's own generation is rebuilt");
});

test("the repair stands down for a healthy, foreign or superseded generation and offline (#6629)", async () => {
  let fetches = 0;
  const counting = (inner) => (req, init) => { fetches++; return inner(req, init); };
  // Healthy: one SETTLED check, no precache fetch beyond the navigation and version.json.
  const healthy = createHarness({ navigator: { onLine: true }, fetchImpl: counting(installFetch()) });
  healthy.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const a = healthy.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await a.responsePromise; await Promise.all(a.lifetimes);
  assert.equal(fetches, 2, "the navigation and its version.json read only");
  // Registered for an older build: version.json naming 321 is the next worker's to install.
  fetches = 0;
  const foreign = createHarness({ navigator: { onLine: true }, workerURL: `${ORIGIN}/sw.js?v=320`, fetchImpl: counting(installFetch()) });
  const b = foreign.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await b.responsePromise; await Promise.all(b.lifetimes);
  assert.equal(foreign.stores.get("apex26-321")?.has(`${ORIGIN}/__apex_install_settled__`) || false, false);
  assert.equal(fetches, 2);
  // A newer worker is installing: it owns the generation.
  fetches = 0;
  const superseded = createHarness({ navigator: { onLine: true }, registration: { installing: {}, waiting: null }, fetchImpl: counting(installFetch()) });
  const c = superseded.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await c.responsePromise; await Promise.all(c.lifetimes);
  assert.equal(fetches, 2);
  // Offline: no attempt at all.
  const offline = createHarness({ navigator: { onLine: false }, fetchImpl: () => Promise.reject(new TypeError("offline")) });
  const d = offline.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  assert.equal(d.lifetimes.length, 1);
  await d.responsePromise; await Promise.all(d.lifetimes);
  assert.equal(offline.stores.size, 0, "nothing re-created offline");
});

// #14975 D8: an offline attempt creates nothing either, but its failure starts the 10 min back-off.
test("an offline launch does not hold off the repair the next online launch needs (#6629)", async () => {
  const navigator = { onLine: false }, online = installFetch();
  const h = createHarness({ navigator, fetchImpl: async (req, init) => {
    if (!navigator.onLine) throw new TypeError("offline");
    return online(req, init);
  } });
  const launch = async () => {
    const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
    await nav.responsePromise; await Promise.all(nav.lifetimes);
  };
  await launch();
  navigator.onLine = true;
  await launch();
  assert.equal(h.stores.get("apex26-321")?.has(`${ORIGIN}/__apex_install_settled__`), true, "repaired on the first online launch");
});

test("a failed repair backs off instead of re-downloading on every launch; a core-incomplete status forces one (#6629)", async () => {
  let fail = true;
  const shellReads = [];
  const ok = installFetch();
  const h = createHarness({ navigator: { onLine: true }, fetchImpl: (req, init) => {
    if (requestKey(req).endsWith("/index.html")) shellReads.push(fail);
    if (fail && requestKey(req).includes("/js/game.js")) return Promise.resolve(new Response("missing", { status: 404 }));
    return ok(req, init);
  } });
  const launch = async () => { const n = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` }); await n.responsePromise; await Promise.all(n.lifetimes); };
  await launch();
  assert.equal(h.stores.get("apex26-321")?.has(`${ORIGIN}/__apex_install_settled__`) || false, false, "the essential 404 fails the repair");
  fail = false;
  await launch();
  assert.deepEqual(shellReads, [true], "inside the back-off window the second launch starts no precache");
  // SETTLED present but a required file gone: the page sees known && !coreReady and the ask forces a re-precache.
  const healthy = createHarness({ navigator: { onLine: true }, fetchImpl: installFetch() });
  await healthy.lifecycleEvent("install").done();
  healthy.stores.get("apex26-321").delete(`${ORIGIN}/js/game.js?v=321`);
  const first = await askOffline(healthy);
  assert.equal(first.known, true);
  assert.equal(first.coreReady, false);
  for (let i = 0; i < 400 && !healthy.stores.get("apex26-321").has(`${ORIGIN}/js/game.js?v=321`); i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal((await askOffline(healthy)).coreReady, true, "the required file is back");
});

// #6633 low rows L3–L6: each test fails on the base it fixes.
test("an online non-ok version.json is passed through, never a stale cached build (#6633 L3)", async () => {
  for (const status of [503, 404]) {
    const h = createHarness({
      navigator: { onLine: true },
      fetchImpl: async () => new Response("mid-deploy", { status }),
    });
    h.stores.set("apex26-320", new Map([[`${ORIGIN}/version.json`, new Response('{"build":320}', { status: 200 })]]));
    const ev = h.fetchEvent(new Request(`${ORIGIN}/version.json?_=1`));
    const res = await ev.responsePromise;
    assert.equal(res.status, status, `a ${status} reaches the guard as-is`);
    assert.equal(await res.text(), "mid-deploy", "no cached JSON is served while online");
  }
});

test("a rejecting CacheStorage read is a miss in packNetworkFirst, not a rejected respondWith (#6633 L4)", async () => {
  const broken = () => Promise.reject(new Error("storage error"));
  const caches = { match: broken, keys: broken, open: broken, delete: broken };
  const h = createHarness({ fetchImpl: async () => new Response("unavailable", { status: 503 }), globals: { caches } });
  for (const path of ["/assets/voice/george.json", "/assets/pack/manifest.json"]) {
    const ev = h.fetchEvent(new Request(`${ORIGIN}${path}`));
    const res = await ev.responsePromise;
    assert.equal(res.status, 503, `${path}: the network answer stands in for the unreadable cache`);
    await Promise.allSettled(ev.lifetimes);
  }
});

test("an optional asset's deadline is cleared once verified, so it cannot abort the cache write (#6633 L5)", async () => {
  const pending = new Map();
  let signal = null;
  const ordinary = installFetch();
  const h = createHarness({
    fetchImpl: (request, init = {}) => {
      if (requestKey(request).endsWith("/assets/icon.png")) signal = init.signal;
      return ordinary(request, init);
    },
    putImpl: async (_name, request) => {
      // The 4 s deadline expires while the verified body is being written.
      if (requestKey(request).endsWith("/assets/icon.png")) for (const expire of [...pending.values()]) expire();
    },
    globals: {
      setTimeout(callback, ms, ...args) {
        if (ms !== 4000) return setTimeout(callback, ms, ...args);
        const id = {}; pending.set(id, () => { pending.delete(id); callback(...args); }); return id;
      },
      clearTimeout(id) { if (!pending.delete(id)) clearTimeout(id); },
    },
  });
  await h.lifecycleEvent("install").done();
  assert.ok(signal, "the icon went through cacheOptionalAsset with an abort signal");
  assert.equal(signal.aborted, false, "a verified body is never aborted mid-put");
  assert.equal(h.stores.get("apex26-321").has(`${ORIGIN}/assets/icon.png`), true);
});

function orphanSweepHarness(registration, workerURL) {
  const h = createHarness({ fetchImpl: generationFetch({ offline: false }), clientWindows: 0, registration, workerURL });
  const settled = () => [`${ORIGIN}/__apex_install_settled__`, new Response("settled")];
  h.stores.set("apex26-320", new Map([settled()]));
  h.stores.set("apex26-321", new Map([settled()]));                      // current
  h.stores.set("apex26-322", new Map([["a", new Response("partial")]]));   // a killed install's leftover
  h.stores.set("apex26-323", new Map([settled()]));                      // a rolled-back deploy's
  return h;
}

test("the sweep drops newer unsettled and rolled-back generations no worker owns (#6633 L6)", async () => {
  const h = orphanSweepHarness({ installing: null, waiting: null, active: { scriptURL: `${ORIGIN}/sw.js?v=321` } });
  await twoFetches(h);
  assert.deepEqual(h.deleted.slice().sort(), ["apex26-320", "apex26-322", "apex26-323"]);
  assert.ok(h.stores.has("apex26-321"), "the current settled generation stays");
});

test("a newer generation is kept while a worker installs or waits, or this worker is not the current build's (#6633 L6)", async () => {
  const active = { scriptURL: `${ORIGIN}/sw.js?v=321` };
  for (const registration of [
    { installing: {}, waiting: null, active },
    { installing: null, waiting: {}, active },
    { installing: null, waiting: null, active: { scriptURL: `${ORIGIN}/sw.js?v=322` } },
    undefined,
  ]) {
    const h = orphanSweepHarness(registration);
    await twoFetches(h);
    assert.deepEqual(h.deleted, ["apex26-320"], JSON.stringify(registration ?? "no registration"));
  }
});

// #14975 C9: every case above runs as sw.js?v=321. This one is active and alone, but registered for 320.
test("an active worker registered for an older build keeps the newer generations (#6633 L6)", async () => {
  const workerURL = `${ORIGIN}/sw.js?v=320`;
  const h = orphanSweepHarness({ installing: null, waiting: null, active: { scriptURL: workerURL } }, workerURL);
  await twoFetches(h);
  assert.deepEqual(h.deleted, ["apex26-320"], "the sweep ran, and took only the older generation");
});

// #6823 17d: OPTIONAL_ASSET_MS is an idle timeout, not a wall clock. A fake clock
// owns every 4 s timer; the body stream advances it between chunks.
function idleClock() {
  let now = 0;
  const timers = new Map();
  const advance = (ms) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.due <= now) { timers.delete(id); t.callback(...t.args); }
  };
  const globals = {
    setTimeout(callback, ms, ...args) {
      if (ms !== 4000) return setTimeout(callback, ms, ...args);
      const id = {}; timers.set(id, { due: now + ms, callback, args }); return id;
    },
    clearTimeout(id) { if (!timers.delete(id)) clearTimeout(id); },
  };
  return { advance, globals };
}
function trickleBody(text, { gapMs, stallAfter = Infinity }, clock) {
  const bytes = Buffer.from(text), chunks = [];
  for (let i = 0; i < bytes.length; i += 8) chunks.push(bytes.subarray(i, i + 8));
  let sent = 0;
  return new ReadableStream({
    pull(ctrl) {
      if (sent >= stallAfter) { queueMicrotask(() => clock.advance(4001)); return new Promise(() => {}); }
      if (sent > 0) clock.advance(gapMs);
      if (sent >= chunks.length) { ctrl.close(); return; }
      ctrl.enqueue(new Uint8Array(chunks[sent++]));
    },
  });
}
function trickleHarness(opts) {
  const clock = idleClock();
  const body = "body of js/circuits/monza.js — a large lazy module on a slow phone link";
  const hash = hash12(body), url = `${ORIGIN}/js/circuits/monza.js?v=${hash}`;
  const ordinary = lazyShellFetch({ "js/circuits/monza.js": hash });
  const h = createHarness({
    globals: clock.globals,
    fetchImpl: (request, init) => requestKey(request) === url
      ? Promise.resolve(new Response(trickleBody(body, opts, clock), { status: 200 }))
      : ordinary(request, init),
  });
  return { h, url };
}

test("a slow optional body that keeps arriving is cached past the 4 s mark (#6823 17d)", async () => {
  // 10 chunks, 3 s apart: ~27 s in all, never 4 s without progress.
  const { h, url } = trickleHarness({ gapMs: 3000 });
  await h.lifecycleEvent("install").done();
  assert.equal(h.stores.get("apex26-322").has(url), true, "an idle timer, not a wall clock");
  assert.equal(h.skipped, 1);
});

test("an optional body that stalls past the idle window is still abandoned (#6823 17d)", async () => {
  // Three chunks 3 s apart (6 s in), then silence: cut only after 4 s with no chunk.
  const { h, url } = trickleHarness({ gapMs: 3000, stallAfter: 3 });
  await h.lifecycleEvent("install").done();
  assert.equal(h.stores.get("apex26-322").has(url), false, "no chunk for 4 s gives up on the asset");
  assert.equal(h.skipped, 1, "a stalled optional body never blocks the install");
});

// #14975 C7: a door opened BEFORE the update is install's to copy; promoteHit (next test) only sees later opens.
test("install copies the runtime-only doors the player opened into the new generation, with no download (#5007)", async () => {
  const opened = ["js/render/webgpu/wgx.js", "js/editor/designer.js", "js/xr/apex-xr.js"];
  const changed = "js/lighting/tuner-panel.js", unopened = "js/camera/tuner-panel.js";
  const body = (rel) => "body of " + rel;
  const map = Object.fromEntries([...opened, changed, unopened].map((rel) => [rel, hash12(body(rel))]));
  const keyOf = (rel) => `${ORIGIN}/${rel}?v=${map[rel]}`;
  const oldKey = `${ORIGIN}/${changed}?v=${hash12("last deploy's panel")}`;
  const seen = [];
  const h = createHarness({ fetchImpl: lazyShellFetch(map, seen) });
  h.stores.set("apex26-321", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    ...opened.map((rel) => [keyOf(rel), new Response(body(rel))]),
    [oldKey, new Response("last deploy's panel")],
  ]));
  await h.lifecycleEvent("install").done();
  const now = h.stores.get("apex26-322");
  for (const rel of opened) assert.equal(await now.get(keyOf(rel))?.clone().text(), body(rel), `${rel} is carried over`);
  for (const key of [keyOf(changed), oldKey, keyOf(unopened)]) assert.equal(now.has(key), false, `${key}: changed or never opened, so not carried`);
  assert.deepEqual(seen.filter((u) => Object.hasOwn(map, u.replace(/\?.*$/, ""))), [], "install never downloads a door");
});

// #7076 17c: a runtime-only door (WGX here) first opened AFTER the new install ran was answered
// from the retained predecessor and never copied forward, so the sweep that drops the
// predecessor once its windows close took the only copy and the next offline launch missed it.
test("a cache-first hit from an older generation is promoted into the current one and survives offline (#7076 17c)", async () => {
  const wgx = `${ORIGIN}/js/render/webgpu/wgx.js?v=${hash12("wgx-body")}`;
  const forged = `${ORIGIN}/js/editor/editor.js?v=${hash12("other-body")}`;   // bytes the key does not name
  const buildKeyed = `${ORIGIN}/js/xr/xr.js?v=320`;                            // a build-keyed key stays with its build
  const pinned = `${ORIGIN}/vendor/rapier-0.19.3/rapier.mjs`;                 // path-pinned: names its bytes too
  const oldShellScript = `${ORIGIN}/js/ui/hud.js?v=${hash12("hud-old")}`;     // an old tab's ordinary script: install's, not promoted
  const state = { offline: false };
  const harness = createHarness({ fetchImpl: generationFetch(state), clientWindows: 1 });
  harness.stores.set("apex26-320", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    [wgx, new Response("wgx-body")],
    [forged, new Response("tampered")],
    [buildKeyed, new Response("xr-320")],
    [pinned, new Response("rapier")],
    [oldShellScript, new Response("hud-old")],
  ]));
  harness.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  for (const u of [wgx, forged, buildKeyed, pinned, oldShellScript]) {
    const ev = harness.fetchEvent(new Request(u));
    await ev.responsePromise; await Promise.all(ev.lifetimes);
  }
  const now = harness.stores.get("apex26-321");
  assert.equal(await now.get(wgx)?.clone().text(), "wgx-body", "the verified hit is promoted");
  assert.equal(await now.get(pinned)?.clone().text(), "rapier", "a path-pinned hit is promoted");
  assert.equal(now.has(forged), false, "bytes that miss their digest stay where they were");
  assert.equal(now.has(buildKeyed), false, "a build-keyed entry is not promoted");
  assert.equal(now.has(oldShellScript), false, "an old shell's ordinary ?v= script is not promoted");
  assert.ok(harness.stores.has("apex26-320"), "the predecessor is kept while a window is open");
  harness.setClientWindows(0);
  const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });
  await nav.responsePromise; await Promise.all(nav.lifetimes);
  assert.equal(harness.stores.has("apex26-320"), false, "the predecessor is swept once its windows close");
  state.offline = true;
  const offline = harness.fetchEvent(new Request(wgx));
  assert.equal(await (await offline.responsePromise).text(), "wgx-body", "the promoted door still opens offline");
});

test("a hit from the current generation is not rewritten (#7076 17c)", async () => {
  const wgx = `${ORIGIN}/js/render/webgpu/wgx.js?v=${hash12("wgx-body")}`;
  const puts = [];
  const harness = createHarness({ fetchImpl: generationFetch({ offline: false }), putImpl: (name, req) => puts.push(name + " " + requestKey(req)) });
  harness.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")], [wgx, new Response("wgx-body")]]));
  const ev = harness.fetchEvent(new Request(wgx));
  assert.equal(await (await ev.responsePromise).text(), "wgx-body");
  await Promise.all(ev.lifetimes);
  assert.deepEqual(puts, []);
});

// #16222 row 8: clone() tees the body, and the branch promoteHit never reads is buffered whole. A hit that cannot be
// promoted (the current generation's own, or a newer one's) is served without a copy.
test("only a hit from an older generation is cloned for promotion (#16222)", async () => {
  const wgx = `${ORIGIN}/js/render/webgpu/wgx.js?v=${hash12("wgx-body")}`, realClone = Response.prototype.clone;
  const clonesFor = async (holder) => {
    const harness = createHarness({ fetchImpl: generationFetch({ offline: false }), clientWindows: 1 });
    const hit = new Response("wgx-body");
    for (const name of new Set(["apex26-321", holder])) harness.stores.set(name, new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
    harness.stores.get(holder).set(wgx, hit);
    const nav = harness.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/` });   // the worker learns the current name
    await nav.responsePromise; await Promise.all(nav.lifetimes);
    let clones = 0;
    // The harness's own match() clones the STORED entry; the worker's copy is made from what match() returned.
    Response.prototype.clone = function () { const c = realClone.call(this); if (this === hit) c.fromHit = true; else if (this.fromHit) clones++; return c; };
    try {
      const ev = harness.fetchEvent(new Request(wgx));
      assert.equal(await (await ev.responsePromise).text(), "wgx-body");
      await Promise.all(ev.lifetimes);
    } finally { Response.prototype.clone = realClone; }
    return clones;
  };
  assert.ok(await clonesFor("apex26-320") > 0, "an older hit is copied for the current cache");
  assert.equal(await clonesFor("apex26-321"), 0, "the current cache's own hit is not");
  assert.equal(await clonesFor("apex26-322"), 0, "nor is a newer generation's");
});

// #7076 17e: stills and sfx are requested under bare paths and were cache-first under the bare
// key, so a re-rendered still kept its first bytes for a whole generation. sw.js now files each
// under `<path>?v=<digest>` from ASSET_HASH, which gen-shell writes from the files themselves.
const ASSET_HASH_TABLE = (() => {
  const m = /const ASSET_HASH = (\{[\s\S]*?\n\});/.exec(SW_SOURCE);
  return m ? JSON.parse(m[1].replace(/,\n\}$/, "\n}")) : null;
})();
const STILL = ASSET_HASH_TABLE && Object.keys(ASSET_HASH_TABLE).find((k) => k.startsWith("assets/stills/"));
const withAssetHash = (rel, hash) => SW_SOURCE.replace(`"${rel}": "${ASSET_HASH_TABLE[rel]}"`, `"${rel}": "${hash}"`);

test("sw.js ASSET_HASH is the generated digest of every still and sfx file (#7076 17e)", async () => {
  const { swAssetHashes } = await import("../../tools/gen/gen-shell.mjs");
  assert.ok(ASSET_HASH_TABLE && STILL, "sw.js carries a stills table");
  assert.ok(ASSET_HASH_TABLE["assets/sfx/f1_engine.mp3"], "and the engine sample");
  assert.deepEqual(ASSET_HASH_TABLE, swAssetHashes(), "regenerate with npm run gen");
  const bytes = await readFile(new URL(`../../${STILL}`, import.meta.url));
  assert.equal(ASSET_HASH_TABLE[STILL], createHash("sha256").update(bytes).digest("hex").slice(0, 12));
});

test("a still is filed under its content key, and a changed still picks up a new one (#7076 17e)", async () => {
  const bare = `${ORIGIN}/${STILL}`;
  const v1 = "still-bytes-v1", v2 = "still-bytes-v2";
  const state = { offline: false, body: v1 };
  const fetched = [];
  const fetchImpl = async (request) => {
    if (state.offline) throw new TypeError("offline");
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
    fetched.push(url.pathname + url.search);
    return new Response(state.body, { status: 200 });
  };
  // Build 321's sw.js names v1.
  const h = createHarness({ fetchImpl, source: withAssetHash(STILL, hash12(v1)) });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const first = h.fetchEvent(new Request(bare));
  assert.equal(await (await first.responsePromise).text(), v1);
  await Promise.all(first.lifetimes);
  const store = h.stores.get("apex26-321");
  assert.equal(await store.get(`${bare}?v=${hash12(v1)}`)?.clone().text(), v1, "filed under its content key");
  assert.equal(store.has(bare), false, "never under the bare path");
  state.offline = true;
  const again = h.fetchEvent(new Request(bare));
  assert.equal(await (await again.responsePromise).text(), v1, "served from cache offline");
  assert.deepEqual(fetched, [`/${STILL}`], "the page's bare URL is what reaches the network, once");

  // The still is re-rendered: build 322's sw.js names v2. The v1 copy can no longer answer.
  state.offline = false; state.body = v2;
  const h2 = createHarness({ fetchImpl: async (r, i) => {
    const u = new URL(typeof r === "string" ? r : r.url, `${ORIGIN}/`);
    if (u.pathname.endsWith("/version.json")) return new Response('{"build":322}', { status: 200 });
    return fetchImpl(r, i);
  }, source: withAssetHash(STILL, hash12(v2)) });
  h2.stores.set("apex26-321", store);
  h2.stores.set("apex26-322", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const changed = h2.fetchEvent(new Request(bare));
  assert.equal(await (await changed.responsePromise).text(), v2, "the changed still is fetched, not the cached v1");
  await Promise.all(changed.lifetimes);
  assert.equal(await h2.stores.get("apex26-322").get(`${bare}?v=${hash12(v2)}`)?.clone().text(), v2, "under its new key");
});

test("a still whose network bytes miss the table is shown but never filed (#7076 17e)", async () => {
  const bare = `${ORIGIN}/${STILL}`;
  const h = createHarness({ fetchImpl: generationFetch({ offline: false }), source: withAssetHash(STILL, hash12("expected")) });
  h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
  const ev = h.fetchEvent(new Request(bare));
  assert.equal(await (await ev.responsePromise).text(), "network", "a lagging CDN edge still shows its image");
  await Promise.all(ev.lifetimes);
  assert.deepEqual([...h.stores.get("apex26-321").keys()], [`${ORIGIN}/__apex_install_settled__`]);
});

test("install carries a still by its digest with no network, a bare pre-#7076 copy included, and drops a stale hash (#7076 17e)", async () => {
  const sfx = "assets/sfx/f1_engine.mp3";
  const still = `${ORIGIN}/${STILL}`, engine = `${ORIGIN}/${sfx}`;
  const source = withAssetHash(STILL, hash12("still-now")).replace(`"${sfx}": "${ASSET_HASH_TABLE[sfx]}"`, `"${sfx}": "${hash12("engine-now")}"`);
  const base = installFetch();
  const asked = [];
  const fetchImpl = async (request, init) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    if (/^\/assets\/(stills|sfx)\//.test(url.pathname)) asked.push(url.pathname + url.search);
    return base(request, init);
  };
  const harness = createHarness({ fetchImpl, clientWindows: 0, source });
  harness.stores.set("apex26-320", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    [`${still}?v=${hash12("still-old")}`, new Response("still-old", { headers: { ETag: '"s1"' } })],   // re-rendered since
    [still, new Response("still-now")],                                                             // bare, pre-#7076, current bytes
    [`${engine}?v=${hash12("engine-now")}`, new Response("engine-now", { headers: { ETag: '"e"' } })],
  ]));
  await harness.lifecycleEvent("install").done();
  await harness.lifecycleEvent("activate").done();
  const now = harness.stores.get("apex26-321");
  assert.equal(await now.get(`${still}?v=${hash12("still-now")}`)?.clone().text(), "still-now", "a bare copy whose bytes match moves to the content key");
  assert.equal(await now.get(`${engine}?v=${hash12("engine-now")}`)?.clone().text(), "engine-now", "an unchanged sfx is carried");
  assert.equal(now.has(`${still}?v=${hash12("still-old")}`), false, "a stale hash is dropped");
  assert.equal(now.has(still), false, "the bare key is not carried");
  assert.deepEqual(asked, [], "no network for any of them");
});

test("promotion waits for a settled current generation and hashes a mismatching key once (#7076 17c)", async () => {
  const wgx = `${ORIGIN}/js/render/webgpu/wgx.js?v=${hash12("wgx-body")}`;
  const forged = `${ORIGIN}/js/editor/editor.js?v=${hash12("other-body")}`;
  let digests = 0;
  const subtle = webcrypto.subtle;
  const crypto = { subtle: { digest: (...a) => { digests += 1; return subtle.digest(...a); } } };
  const harness = createHarness({ fetchImpl: generationFetch({ offline: false }), globals: { crypto } });
  harness.stores.set("apex26-320", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    [wgx, new Response("wgx-body")],
    [forged, new Response("tampered")],
  ]));
  harness.stores.set("apex26-321", new Map());   // installing: no SETTLED marker yet
  const hit = async (u) => { const ev = harness.fetchEvent(new Request(u)); await ev.responsePromise; await Promise.all(ev.lifetimes); };
  await hit(wgx);
  assert.equal(harness.stores.get("apex26-321").has(wgx), false, "nothing is promoted into an unsettled generation");
  harness.stores.get("apex26-321").set(`${ORIGIN}/__apex_install_settled__`, new Response("settled"));
  await hit(wgx);
  assert.equal(harness.stores.get("apex26-321").has(wgx), true, "promoted once the generation settles");
  digests = 0;
  for (let i = 0; i < 3; i++) await hit(forged);
  assert.equal(digests, 1, "a key whose digest misses is hashed once per worker, not on every hit");
});

// #7497 row 2: shellAtLeast ran before the fetch handler's try, and its per-cache
// index.html match was unguarded, so one rejected CacheStorage.match rejected
// respondWith: the update-bust navigation got the browser's network error.
test("a rejected shell match under a ?b= bust still answers the navigation (#7497)", async () => {
  let failed = 0;
  const h = createHarness({
    immediateTimeoutMs: 3000,
    navigator: { onLine: false },
    fetchImpl: () => Promise.reject(new TypeError("offline")),
    storageMatchImpl: async (request, options) => {
      if (!failed && options && options.cacheName && requestKey(request).endsWith("/index.html")) {
        failed += 1;
        throw new DOMException("cache read failed", "UnknownError");
      }
    },
  });
  h.stores.set("apex26-9999", new Map([[`${ORIGIN}/index.html`, new Response("shell 9999", { status: 200 })]]));
  const res = await h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/index.html?b=9999` }).responsePromise;
  assert.equal(failed, 1, "the shell lookup did reject");
  assert.ok(res instanceof Response, "respondWith resolves to a Response");
  await assertBustHop(res, "the bust falls through to bustFallback", `${ORIGIN}/index.html`);
});

// #7520 2a: ONE STALLED ESSENTIAL NO LONGER HOLDS THE INSTALL OPEN. The essential
// idle window is scaled to 30 ms here (every other timer is real), so a hung
// request or a body that stops mid-stream rejects the install like a 404 does.
// On a base without the bound these tests time out instead of hanging the file.
const ESSENTIAL_IDLE_MS = Number(/const ESSENTIAL_ASSET_IDLE_MS = (\d+);/.exec(SW_SOURCE)?.[1]);
const essentialFired = { n: 0 };
const scaledEssentialTimer = { setTimeout: (cb, ms, ...a) => ms === ESSENTIAL_IDLE_MS
  ? setTimeout(() => { essentialFired.n++; cb(...a); }, 30)
  : setTimeout(cb, ms, ...a) };
function stallingFetch(mode, seen) {
  const ordinary = installFetch();
  return (request, init) => {
    if (!requestKey(request).endsWith("/js/game.js?v=321")) return ordinary(request, init);
    seen.signal = init && init.signal;
    if (mode === "request") return new Promise(() => {});
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("half")); } });   // never closes
    return Promise.resolve(new Response(body, { status: 200 }));
  };
}

test("an essential idle bound exists and is longer than the optional one (#7520 2a)", () => {
  const optional = Number(/const OPTIONAL_ASSET_MS = (\d+);/.exec(SW_SOURCE)[1]);
  assert.ok(ESSENTIAL_IDLE_MS > optional && ESSENTIAL_IDLE_MS <= 30000, `ESSENTIAL_ASSET_IDLE_MS ${ESSENTIAL_IDLE_MS}`);
});

for (const mode of ["request", "body"]) {
  test(`a stalled essential ${mode} rejects the install within the idle bound (#7520 2a)`, { timeout: 5000 }, async () => {
    const seen = {}, posted = [];
    const h = createHarness({ fetchImpl: stallingFetch(mode, seen), globals: scaledEssentialTimer, posted });
    essentialFired.n = 0;
    await assert.rejects(h.lifecycleEvent("install").done(), /Unable to precache essential asset: js\/game\.js\?v=321/);
    assert.ok(essentialFired.n >= 1, "the essential idle bound fired the rejection (#11388: counted, not timed)");
    assert.equal(seen.signal && seen.signal.aborted, true, "the stalled fetch is aborted, not left open");
    assert.equal(h.skipped, 0, "a failed install never skips waiting");
    await settle();
    assert.ok(posted.some((m) => /^install failed: Unable to precache essential asset/.test(m.msg)), JSON.stringify(posted));
  });
}

test("an install with no stall is unchanged by the essential idle bound (#7520 2a)", { timeout: 5000 }, async () => {
  const inits = [];
  const ordinary = installFetch();
  const h = createHarness({ globals: scaledEssentialTimer,
    // The no-stall control should not race a host timer against the scaled deadline.
    fetchImpl: (request, init) => {
      inits.push([requestKey(request), init]);
      return ordinary(request, init);
    } });
  await h.lifecycleEvent("install").done();
  assert.equal(h.skipped, 1);
  const cache = h.stores.get("apex26-321");
  assert.equal(await cache.get(`${ORIGIN}/js/game.js?v=321`).text(), "asset");
  const game = inits.find(([u]) => u.endsWith("/js/game.js?v=321"));
  assert.equal(game[1] && game[1].cache, undefined, "an immutable essential still reads through the HTTP cache");
  assert.notEqual(game[1] && game[1].signal && game[1].signal.aborted, true);
});

for (const [label, ahead] of [["the cache-name read", 1], ["the precached copy", 2]]) test(`install retries when ${label} of version.json is a build ahead, then settles`, async () => {
  const ordinary = installFetch();
  let reads = 0;
  const harness = createHarness({
    fetchImpl: async (request, init) => {
      const key = requestKey(request);
      if (key.endsWith("/version.json")) {
        reads++;
        return new Response(JSON.stringify({ build: reads === ahead ? 322 : 321 }), { status: 200 });
      }
      return ordinary(request, init);
    },
  });
  await harness.lifecycleEvent("install").done();
  assert.equal(harness.skipped, 1);
  assert.equal(harness.stores.has("apex26-321"), true);
  assert.equal(harness.stores.has("apex26-322"), false);
  assert.ok(reads >= 2, "version.json was re-read after the mismatch");
});

// #7918 m4 (#6609 D2 b): the install precaches the scenery of the default circuit
// plus the last 3 the player built, not all 52 closures. Circuit defs stay precached.
const SCENERY_RE = /\/js\/circuits\/scenery\/([a-z0-9_]+)\.js/;
async function installSceneryIds(h, calls) {
  calls.length = 0;
  await h.lifecycleEvent("install").done();
  return [...new Set(calls.map((p) => (SCENERY_RE.exec(p) || [])[1]).filter(Boolean))].sort();
}
function sceneryHarness() {
  const ordinary = installFetch(), calls = [];
  const h = createHarness({ fetchImpl: async (request, init) => {
    calls.push(new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`).pathname);
    return ordinary(request, init);
  } });
  return { h, calls };
}

test("a first install precaches the default and cold first-race scenery, and every circuit def (#7918 m4)", async () => {
  const { h, calls } = sceneryHarness();
  assert.deepEqual(await installSceneryIds(h, calls), ["bahrain", "monza"]);
  const defs = calls.filter((p) => /^\/js\/circuits\/[a-z0-9_]+\.js$/.test(p));
  const declared = SW_SOURCE.match(/"js\/circuits\/[a-z0-9_]+\.js"/g).length;
  assert.equal(defs.length, declared, "all circuit defs are still install-precached");
  const status = JSON.parse(await h.stores.get("apex26-321").get(`${ORIGIN}/__apex_offline_status__`).text());
  assert.deepEqual(status.optional.filter((u) => SCENERY_RE.test("/" + u)).map((u) => SCENERY_RE.exec("/" + u)[1]), ["bahrain", "monza"],
    "an unplayed circuit's scenery is not counted missing offline (nor retried)");
});

test("scenery fetches record the last 3 built circuits; the next install keeps them (#7918 m4)", async () => {
  const { h, calls } = sceneryHarness();
  await h.lifecycleEvent("install").done();
  for (const id of ["spa", "monza", "spa", "suzuka", "monaco"]) {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/js/circuits/scenery/${id}.js?v=321`));
    await ev.responsePromise;
    await Promise.all(ev.lifetimes);
  }
  const recent = await h.stores.get("apex26-meta").get(`${ORIGIN}/__apex_recent_circuits__`).clone().json();
  assert.deepEqual(recent, ["monaco", "suzuka", "spa"], "most recent first, deduplicated, at most 3");
  h.stores.delete("apex26-321");
  assert.deepEqual(await installSceneryIds(h, calls), ["bahrain", "monaco", "monza", "spa", "suzuka"]);
  const unplayed = h.fetchEvent(new Request(`${ORIGIN}/js/circuits/scenery/cota.js?v=321`));
  assert.equal(await (await unplayed.responsePromise).text(), "asset", "an unplayed circuit is fetched on pick");
  await Promise.all(unplayed.lifetimes);
  assert.ok(h.stores.get("apex26-321").has(`${ORIGIN}/js/circuits/scenery/cota.js?v=321`), "and runtime-cached");
});

// #14975 D12: there are only 3 slots, so a failed fetch would push out a circuit the player really built.
test("a failed scenery fetch takes no recent-circuit slot (#7918 m4)", async () => {
  const ordinary = installFetch();
  const h = createHarness({ fetchImpl: async (request, init) => {
    const id = (SCENERY_RE.exec(requestKey(request)) || [])[1];
    if (id === "cota") return new Response("missing", { status: 404 });
    if (id === "imola") throw new TypeError("connection lost");
    return ordinary(request, init);
  } });
  for (const [id, ok] of [["spa", true], ["cota", false], ["imola", false]]) {
    const ev = h.fetchEvent(new Request(`${ORIGIN}/js/circuits/scenery/${id}.js?v=321`));
    assert.equal((await ev.responsePromise).ok, ok, id);
    await Promise.all(ev.lifetimes);
  }
  assert.deepEqual(await h.stores.get("apex26-meta").get(`${ORIGIN}/__apex_recent_circuits__`).clone().json(), ["spa"]);
});

test("the SW's default circuit is the picker's first circuit (#7918 m4)", async () => {
  const meta = await readFile(new URL("../../js/track/circuit-meta.js", import.meta.url), "utf8");
  const first = /D\.push\(\{"id":"([a-z0-9_]+)"/.exec(meta)[1];
  assert.equal(/const DEFAULT_CIRCUIT = "([a-z0-9_]+)"/.exec(SW_SOURCE)[1], first);
  assert.equal(Number.isNaN(Number("meta")), true, "apex26-meta is never read as a build (cacheBuild)");
});

test("the cold first-race circuit is the one perf-sw-cache-hit races (#7918 m4)", async () => {
  const spec = await readFile(new URL("../specs/perf-sw-cache-hit.spec.js", import.meta.url), "utf8");
  const raced = /__apex\.race\("([a-z0-9_]+)"\)/.exec(spec)[1];
  assert.equal(/const FIRST_RACE_CIRCUIT = "([a-z0-9_]+)"/.exec(SW_SOURCE)[1], raced);
});

// #7918 m7 (#7492 phase 2 Done-when): with version.json at N+1 under worker N, no apex26-<N+1>
// cache is created by a runtime put; the page still gets its response. Its own build's
// generation (evicted, then re-created and repaired, #6629) is still written.
test("an old worker that read a newer version.json never creates apex26-<N+1> (#7918 m7)", async () => {
  for (const [workerBuild, want] of [[321, false], [322, true]]) {
    const h = createHarness({ workerURL: `${ORIGIN}/sw.js?v=${workerBuild}`, fetchImpl: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return new Response('{"build":322}', { status: 200 });
      return new Response("fresh", { status: 200 });
    } });
    h.stores.set("apex26-321", new Map([[`${ORIGIN}/__apex_install_settled__`, new Response("settled")]]));
    for (const u of [`${ORIGIN}/assets/sfx.ogg`, `${ORIGIN}/assets/pack/manifest.json`, `${ORIGIN}/js/data/hub.js?v=322`]) {
      const ev = h.fetchEvent(new Request(u));
      assert.equal(await (await ev.responsePromise).text(), "fresh", u);
      await Promise.all(ev.lifetimes);
    }
    assert.equal(h.stores.has("apex26-322"), want, `worker ${workerBuild}: apex26-322 ${want ? "is its own" : "is not created"}`);
  }
});

test("a rejecting per-generation match in matchPreferCurrent falls through to the network (#9136 M2)", async () => {
  const url = `${ORIGIN}/js/core/log.js?v=${hash12("network body")}`;  // verifyHashedResponse checks the tag
  const h = createHarness({
    fetchImpl: async (request) => (requestKey(request) === url ? new Response("network body", { status: 200 }) : new Response("{}", { status: 404 })),
    storageMatchImpl: (_req, options) => (options && options.cacheName != null ? Promise.reject(new Error("storage error")) : undefined),
  });
  h.stores.set("apex26-321", new Map());
  const ev = h.fetchEvent(new Request(url));
  const res = await ev.responsePromise;
  assert.equal(res.status, 200, "the cache-first asset resolves from the network, not a rejected respondWith");
  assert.equal(await res.text(), "network body");
  await Promise.allSettled(ev.lifetimes);
});

test("matchPreferCurrent checks each cache once on a miss and still finds a generation made after memoisation (#13091 R5)", async () => {
  const calls = [];
  const h = createHarness({ storageMatchImpl: (_req, options) => { calls.push(options && options.cacheName != null ? options.cacheName : "*"); } });
  h.stores.set("apex26-320", new Map());
  h.stores.set("apex26-321", new Map());
  const url = `${ORIGIN}/js/core/log.js?v=${hash12("body")}`;
  await h.context.cacheOrder();   // memoise the two-generation order
  calls.length = 0;
  assert.equal(await h.context.matchPreferCurrent(url), undefined, "a miss");
  assert.deepEqual(calls.slice().sort(), ["apex26-320", "apex26-321"], "each cache searched once, no all-cache re-walk");
  h.stores.set("apex26-322", new Map([[url, new Response("new gen", { status: 200 })]]));
  calls.length = 0;
  const hit = await h.context.matchPreferCurrent(url);
  assert.equal(await hit.text(), "new gen", "a generation created after the order was memoised is still found");
  assert.deepEqual(calls, ["apex26-321", "apex26-320", "apex26-322"], "the fallback walks only the untried name");
});

// #10318 M2 + M3: a worker on N whose online /index.html navigation learns N+1 before N+1 installs.
// M3: that navigation's shell write goes through runtimeCache(), so no apex26-<N+1> is created
// outside an install. M2: offline afterwards, the generation query answers N (what is served), not
// the learned name.
function learnsNewerHarness() {
  let online = true;
  const shell = '<!doctype html><meta name="apex-build" content="321"><title>Apex 26</title>';
  const h = createHarness({
    workerURL: `${ORIGIN}/sw.js?v=320`,
    navigator: { get onLine() { return online; } },
    fetchImpl: (request) => {
      if (!online) return Promise.reject(new TypeError("offline"));
      const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
      if (url.pathname.endsWith("/version.json")) return Promise.resolve(new Response('{"build":321}', { status: 200 }));
      return Promise.resolve(new Response(shell, { status: 200, headers: { "Content-Type": "text/html" } }));
    },
  });
  h.stores.set("apex26-320", new Map([
    [`${ORIGIN}/index.html`, new Response('<meta name="apex-build" content="320">', { status: 200 })],
    [`${ORIGIN}/__apex_install_complete__`, new Response("c")],
    [`${ORIGIN}/__apex_install_settled__`, new Response("s")],
  ]));
  return { h, offline() { online = false; } };
}

test("an /index.html navigation that learns a newer build creates no apex26-<N+1> cache (#10318 M3)", async () => {
  const { h } = learnsNewerHarness();
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/index.html` });
  assert.equal((await nav.responsePromise).status, 200);
  await Promise.all(nav.lifetimes);
  assert.deepEqual([...h.stores.keys()], ["apex26-320"], "the navigation write created no newer generation");
});

test("offline after learning N+1, the generation query answers the served N (#10318 M2)", async () => {
  const { h, offline } = learnsNewerHarness();
  const nav = h.fetchEvent({ method: "GET", mode: "navigate", url: `${ORIGIN}/index.html` });
  await nav.responsePromise;
  await Promise.all(nav.lifetimes);
  offline();
  assert.equal((await askGeneration(h)).build, 320, "generation N, not the learned N+1");
});

test("a rejected voice cache lookup still lets an offline request use a generation copy", async () => {
  const key = `${ORIGIN}/assets/voice/george.json`;
  const h = createHarness({
    immediateTimeout: true,
    fetchImpl: async () => { throw new TypeError("offline"); },
    storageMatchImpl: (_, options) => { if (options?.cacheName === "apex26-voice") throw new Error("read error"); },
  });
  h.stores.set("apex26-320", new Map([[key, new Response("legacy index")]]));
  const ev = h.fetchEvent(new Request(key));
  assert.equal(await (await ev.responsePromise).text(), "legacy index");
  await Promise.all(ev.lifetimes);
});

test("a rejected voice cache lookup for an ETag does not discard a fresh download", async () => {
  const key = `${ORIGIN}/assets/voice/george.json`;
  const h = createHarness({
    immediateTimeout: true,
    fetchImpl: async () => new Response("fresh index", { headers: { ETag: '"new"' } }),
    storageMatchImpl: (_, options) => { if (options?.cacheName === "apex26-voice") throw new Error("read error"); },
  });
  const ev = h.fetchEvent(new Request(key));
  assert.equal(await (await ev.responsePromise).text(), "fresh index");
  await Promise.all(ev.lifetimes);
  assert.equal(await h.stores.get("apex26-voice")?.get(key)?.text(), "fresh index");
});

// #13063 R3: THE TWO SHELL READS ARE IDLE-BOUNDED. version.json (currentCacheName) and
// index.html (precacheAssetLists) had no deadline, so a request or body that never
// arrives held the install open for good. The essential idle window is scaled to 30 ms.
function stallingShellFetch(file, mode, seen) {
  const ordinary = installFetch();
  return (request, init) => {
    if (!requestKey(request).endsWith("/" + file)) return ordinary(request, init);
    seen.signal = init && init.signal;
    if (mode === "request") return new Promise(() => {});
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); } });   // never closes
    return Promise.resolve(new Response(body, { status: 200 }));
  };
}
for (const file of ["index.html", "version.json"]) for (const mode of ["request", "body"]) {
  test(`a stalled ${file} ${mode} rejects the install within the idle bound (#13063 R3)`, { timeout: 5000 }, async () => {
    const seen = {}, posted = [];
    const h = createHarness({ fetchImpl: stallingShellFetch(file, mode, seen), globals: scaledEssentialTimer, posted });
    essentialFired.n = 0;
    const t0 = Date.now();
    await assert.rejects(h.lifecycleEvent("install").done(), (e) => /read stalled|aborted/i.test(String(e && (e.message || e.name))));
    assert.ok(Date.now() - t0 < 2000, "rejected within the scaled bound, not a host timeout");
    assert.ok(essentialFired.n >= 1, "the idle bound fired the rejection");
    assert.equal(seen.signal && seen.signal.aborted, true, "the stalled read is aborted, not left open");
    assert.equal(h.skipped, 0, "a failed install never skips waiting");
  });
}

// #13063 R2: only a 404 / 410 means the deploy removed a carried runtime file. A 503 or
// 429 to the conditional request is a flaky network: the old copy carries forward.
test("a transient error to a carry revalidation keeps the entry; a 404 or 410 still drops it (#13063 R2)", async () => {
  const statuses = { flaky503: 503, flaky429: 429, removed404: 404, removed410: 410 };
  const base = installFetch();
  const fetchImpl = async (request, init) => {
    const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
    const m = /^\/assets\/sfx\/(\w+)\.mp3$/.exec(url.pathname);
    if (m) {
      assert.equal((init.headers || {})["If-None-Match"], `"${m[1]}"`, "a conditional request");
      return new Response("err", { status: statuses[m[1]] });
    }
    return base(request, init);
  };
  const h = createHarness({ fetchImpl });
  h.stores.set("apex26-320", new Map([
    [`${ORIGIN}/__apex_install_settled__`, new Response("settled")],
    ...Object.keys(statuses).map((k) => [`${ORIGIN}/assets/sfx/${k}.mp3`, new Response("old-" + k, { status: 200, headers: { ETag: `"${k}"` } })]),
  ]));
  await h.lifecycleEvent("install").done();
  const now = h.stores.get("apex26-321");
  const text = async (k) => (now.has(`${ORIGIN}/assets/sfx/${k}.mp3`) ? now.get(`${ORIGIN}/assets/sfx/${k}.mp3`).clone().text() : undefined);
  assert.equal(await text("flaky503"), "old-flaky503", "a 503 keeps the carried entry in the new generation");
  assert.equal(await text("flaky429"), "old-flaky429", "a 429 keeps the carried entry in the new generation");
  assert.equal(await text("removed404"), undefined, "a 404 drops it");
  assert.equal(await text("removed410"), undefined, "a 410 drops it");
});

// #13063 R1: after the first rejection no worker takes a new item; the install has failed
// and its target generation may already be an orphan being deleted.
test("pooled stops taking new items after the first rejection (#13063 R1)", async () => {
  const h = createHarness();
  const calls = [];
  let atReject = -1;
  const items = Array.from({ length: 20 }, (_, i) => i);
  const run = h.context.pooled(items, 4, async (i) => {
    calls.push(i);
    await new Promise((r) => setTimeout(r, 1));
    if (i === 2) { atReject = calls.length; throw new Error("item 2 failed"); }
  });
  await assert.rejects(run, /item 2 failed/);
  for (let k = 0; k < 10; k++) await new Promise((r) => setTimeout(r, 2));   // let any straggler worker run on
  assert.ok(atReject > 0, "item 2 ran and rejected");
  assert.equal(calls.length, atReject, `no new item after the rejection: ${JSON.stringify(calls)}`);
  assert.ok(calls.length < items.length);
});

// #13222: THE SHELL BODY BOUND IS IDLE, NOT TOTAL. A ~390 KB index.html on weak cellular
// arrives slowly but keeps moving; a total 15 s body window failed that first install.
// Timers scale 1/50 here (idle 15 s → 300 ms, the read ceiling 180 s → 3.6 s), so a
// chunk every 2 s for 40 s in total is a chunk every 40 ms for 800 ms.
const SHELL_CEILING_MS = Number(/const SHELL_READ_CEILING_MS = (\d+);/.exec(SW_SOURCE)?.[1]);
const shellScaled = { n: 0 };
const shellScaledTimer = { setTimeout: (cb, ms, ...a) => (ms === ESSENTIAL_IDLE_MS || ms === SHELL_CEILING_MS)
  ? setTimeout(() => { if (ms === ESSENTIAL_IDLE_MS) shellScaled.n++; cb(...a); }, ms / 50)
  : setTimeout(cb, ms, ...a) };
function tricklingShellFetch(chunks, everyMs, sent, { stall = false } = {}) {
  const ordinary = installFetch();
  return async (request, init) => {
    if (!requestKey(request).endsWith("/index.html")) return ordinary(request, init);
    const html = await (await ordinary(request, init)).text();
    const enc = new TextEncoder();
    let timer = null;
    const body = new ReadableStream({
      start(c) {
        const step = () => {
          if (init && init.signal && init.signal.aborted) { c.error(init.signal.reason); return; }   // the abort ends the trickle
          if (sent.n >= chunks) { if (!stall) c.close(); return; }   // a stall never closes
          const i = sent.n++;
          // the real shell arrives in the first chunks; every later chunk is trailing whitespace
          c.enqueue(enc.encode(i === 0 ? html : " "));
          timer = setTimeout(step, everyMs);
        };
        timer = setTimeout(step, everyMs);
      },
      cancel() { clearTimeout(timer); },
    });
    return new Response(body, { status: 200 });
  };
}
test("a slow but progressing index.html (a chunk every 2 s for 40 s) still installs (#13222)", { timeout: 10000 }, async () => {
  assert.ok(Number.isFinite(SHELL_CEILING_MS) && SHELL_CEILING_MS > 40000, "the shell read ceiling outlasts a 40 s trickle");
  const sent = { n: 0 }, posted = [];
  const h = createHarness({ fetchImpl: tricklingShellFetch(20, 40, sent), globals: shellScaledTimer, posted });
  shellScaled.n = 0;
  const t0 = Date.now();
  await h.lifecycleEvent("install").done();
  const took = Date.now() - t0;
  assert.equal(sent.n, 20, "every chunk of the trickle was read");
  assert.ok(took >= 2 * (ESSENTIAL_IDLE_MS / 50), `the read outlived two idle windows (${took} ms), so the bound is not total`);
  const cached = h.stores.get("apex26-321");
  assert.ok(cached && cached.has(`${ORIGIN}/index.html`) && cached.has(`${ORIGIN}/`), "both shell keys are seeded");
  assert.ok(cached.has(`${ORIGIN}/js/game.js?v=321`), "the trickled shell was parsed: its script is precached");
});
test("index.html that sends one chunk then stalls still rejects within the idle bound (#13222)", { timeout: 10000 }, async () => {
  const sent = { n: 0 }, seen = {};
  const base = tricklingShellFetch(1, 40, sent, { stall: true });
  const fetchImpl = (request, init) => {
    if (requestKey(request).endsWith("/index.html")) seen.signal = init && init.signal;
    return base(request, init);
  };
  const h = createHarness({ fetchImpl, globals: shellScaledTimer, posted: [] });
  shellScaled.n = 0;
  const t0 = Date.now();
  await assert.rejects(h.lifecycleEvent("install").done(), (e) => /read stalled/i.test(String(e && e.message)));
  assert.ok(Date.now() - t0 < SHELL_CEILING_MS / 50, "the idle bound fired, not the ceiling");
  assert.equal(sent.n, 1, "one chunk arrived");
  assert.ok(shellScaled.n >= 1, "the idle bound fired the rejection");
  assert.equal(seen.signal && seen.signal.aborted, true, "the stalled read is aborted, not left open");
  assert.equal(h.skipped, 0, "a failed install never skips waiting");
});
test("a never-ending index.html trickle rejects at the shell read ceiling (#13222)", { timeout: 10000 }, async () => {
  const sent = { n: 0 };
  const h = createHarness({ fetchImpl: tricklingShellFetch(Infinity, 40, sent), globals: shellScaledTimer, posted: [] });
  await assert.rejects(h.lifecycleEvent("install").done(), (e) => /read exceeded/i.test(String(e && e.message)));
  assert.ok(sent.n > 20, "the trickle kept moving past every idle window");
  assert.equal(h.skipped, 0, "a failed install never skips waiting");
});

// #13064 R10: voice-pack.js re-asks with cache:"reload" after a digest failure. A bad
// cached .bin sharing the network's ETag used to stay, so the pack re-downloaded every session.
test("a cache:\"reload\" voice response replaces a bad cached copy with the same ETag; a normal one still skips the write (#13064 R10)", async () => {
  const key = `${ORIGIN}/assets/voice/george.bin`;
  const run = async (init) => {
    const puts = [];
    const h = createHarness({
      putImpl: (name, req) => puts.push(`${name} ${typeof req === "string" ? req : req.url}`),
      fetchImpl: async (request) => {
        const url = new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`);
        if (url.pathname.endsWith("/version.json")) return new Response('{"build":321}', { status: 200 });
        return new Response("good-bytes", { status: 200, headers: { etag: '"x"' } });
      },
    });
    h.stores.set("apex26-voice", new Map([[key, new Response("bad-bytes", { headers: { etag: '"x"' } })]]));
    const ev = h.fetchEvent(new Request(key, init));
    await (await ev.responsePromise).text();
    await Promise.all(ev.lifetimes);
    return { puts: puts.filter((p) => p.includes("/assets/voice/")), body: await h.stores.get("apex26-voice").get(key).clone().text() };
  };
  const reload = await run({ cache: "reload" });
  assert.equal(reload.body, "good-bytes", "the forced reload replaces the bad cached bytes");
  assert.equal(reload.puts.length, 1);
  const normal = await run({ cache: "no-store" });
  assert.deepEqual(normal.puts, [], "a normal network-first request with the same ETag still costs no write");
  assert.equal(normal.body, "bad-bytes");
});

// #13064 R6: maybeRepair(true) during a normal attempt joined it and dropped the force.
test("maybeRepair(true) during a pending maybeRepair(false) runs one forced repair after it (#13064 R6)", async () => {
  const h = createHarness({ fetchImpl: async () => new Response("{}", { status: 200 }) });
  const calls = [];
  const first = deferred();
  h.context.repairGeneration = (force) => {
    calls.push(force);
    return calls.length === 1 ? first.promise : Promise.resolve(true);
  };
  const a = h.context.maybeRepair(false);
  const b = h.context.maybeRepair(true);
  const c = h.context.maybeRepair(true);
  assert.deepEqual(calls, [false], "one attempt in flight");
  first.resolve(false);
  assert.equal(await a, true);
  assert.equal(await b, true);
  assert.equal(await c, true);
  assert.deepEqual(calls, [false, true], "exactly one forced repair follows, with force === true");
  await h.context.maybeRepair(false);
  assert.deepEqual(calls, [false, true, false], "the pending force is cleared once it ran");
});

// #13064 R7: a sweep that deletes a source generation between carryRuntime's keys() read
// and its open() must not see open() recreate it empty.
test("carryRuntime does not recreate a source cache deleted mid-carry (#13064 R7)", async () => {
  const h = createHarness({ fetchImpl: async () => new Response(null, { status: 304 }) });
  const sfx = (n) => [`${ORIGIN}/assets/sfx/${n}.mp3`, new Response(n, { status: 200, headers: { ETag: `"${n}"` } })];
  h.stores.set("apex26-319", new Map([sfx("a")]));
  h.stores.set("apex26-320", new Map([sfx("b")]));
  const keys = h.context.caches.keys;
  h.context.caches.keys = async () => {
    const out = await keys();
    h.stores.delete("apex26-319");   // the sweep lands right after the read
    return out;
  };
  const target = await h.context.caches.open("apex26-321");
  await h.context.carryRuntime(target, "apex26-321");
  h.context.caches.keys = keys;
  assert.equal((await h.context.caches.keys()).includes("apex26-319"), false, "the swept generation stays gone");
  assert.equal(h.stores.has("apex26-320"), true);
});
