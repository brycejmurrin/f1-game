/* Apex 26 — ScriptLoader: extracted runtime orchestration.
   Contract: docs/ARCHITECTURE.md. */
const ScriptLoader = (function () {
"use strict";
// THE URL OF A LAZY FILE (R3-PHONE-8). The deploy (tools/ci/bump-cache.mjs)
// writes a `path -> content hash` map into the staged shell as
// <script type="application/json" id="apex-lazy-v">, so a lazy file keeps its
// URL — and its HTTP-cache and SW entries — across every deploy that did not
// change it. `?v=<build>` changed every one of ~200 URLs per deploy. No map (the
// committed shell, a dev server) or no entry → the build, as before; sw.js's
// install stamp makes the same choice from the same block.
let _lazyV;
function lazyVersions() {
  if (_lazyV !== undefined) return _lazyV;
  _lazyV = null;
  try {
    const el = typeof document !== "undefined" && document.getElementById && document.getElementById("apex-lazy-v");
    const m = el ? JSON.parse(el.textContent) : null;
    if (m && typeof m === "object") _lazyV = m;
  } catch (_) { /* a malformed map: build-keyed URLs */ }
  return _lazyV;
}
// Full SHA-256 SRI pins the response bytes even when Pages ignores an old
// query key, or a deploy races the generation check. Never derive SRI from
// the twelve-hex URL key: it is not a complete digest.
let _lazyIntegrity;
function integrity(src) {
  if (_lazyIntegrity === undefined) {
    _lazyIntegrity = null;
    try {
      const el = document.getElementById && document.getElementById("apex-lazy-integrity");
      // Only the deployment metadata script defines a map. A preview or
      // inert DOM may expose an unrelated element with this id.
      if (el && el.tagName === "SCRIPT" && el.type === "application/json") {
        _lazyIntegrity = {};
        const map = JSON.parse(el.textContent);
        if (map && typeof map === "object" && !Array.isArray(map)) _lazyIntegrity = map;
      }
    } catch (_) { /* a present but malformed block fails closed */ }
  }
  if (_lazyIntegrity === null) return null; // dev and older deployed shells
  const value = Object.prototype.hasOwnProperty.call(_lazyIntegrity, src) ? _lazyIntegrity[src] : null;
  return typeof value === "string" && /^sha256-[A-Za-z0-9+/]{43}=$/.test(value) ? value : false;
}
function url(src) {
  const m = lazyVersions();
  const h = m && Object.prototype.hasOwnProperty.call(m, src) ? m[src] : null;
  return src + "?v=" + (typeof h === "string" && /^[0-9a-f]{12}$/.test(h) ? h : ((typeof window !== "undefined" && window.__APEX_BUILD) || 0));
}
// FETCH EVERY WAVE AT ONCE, EVALUATE IN ORDER (B·H8 load hunt, 2026-10-20). A file
// is injected only after its edges' predecessors have EVALUATED, so a bundle of
// depth N paid N network round trips back to back: cold GLX boot fetched its ten
// files in three waves, 4255 -> 4957 ms after navigation start, the bandwidth idle
// while each wave evaluated (4x CPU, Fast 4G). A <link rel=preload> under the
// exact URL, CORS mode and SRI inject() will use starts every gated file's fetch
// now; the <script> still runs only when its turn comes, so evaluation order,
// strict failure and the deadline are unchanged. A file inject() would refuse
// (integrity false) is not fetched. Returns how many links it added. opts.low: a
// speculative hint (renderer-boot's unsure guess, #3515) asks for fetchPriority low.
function preload(files, opts) {
  const low = !!(opts && opts.low);
  if (typeof document === "undefined" || !document.createElement || !document.head) return 0;
  let n = 0;
  for (const src of files || []) {
    const sri = integrity(src);
    if (sri === false) continue;
    const href = url(src);
    try { if (document.querySelector && document.querySelector('link[rel="preload"][href="' + href + '"]')) continue; }
    catch (_) { /* an odd href: add the link anyway */ }
    const el = document.createElement("link");
    el.rel = "preload";
    el.as = "script";
    el.href = href;
    el.crossOrigin = "anonymous";
    if (sri) el.integrity = sri;
    if (low) el.fetchPriority = "low";
    document.head.appendChild(el);
    n++;
  }
  return n;
}
// Fill the HTTP cache for hrefs the build worker is about to importScripts.
// importScripts does not join an in-flight <link rel=preload> (that hint is
// CORS-anonymous; classic worker imports are no-cors), but it does reuse a
// completed fetch() of the same URL. Fire-and-forget: the worker awaits its
// own fetch of these exact strings and then imports. Returns how many bodies
// were read. hrefs are final URLs (pageUrls), not bare paths — do not re-key them.
function warm(hrefs) {
  if (typeof fetch !== "function" || !hrefs || !hrefs.length) return Promise.resolve(0);
  return Promise.all(hrefs.map(async (href) => {
    try {
      const res = await fetch(href, { credentials: "same-origin" });
      if (!res || !res.ok) return 0;
      if (typeof res.arrayBuffer === "function") await res.arrayBuffer();
      return 1;
    } catch (_) { return 0; }
  })).then((xs) => xs.reduce((a, b) => a + b, 0));
}
// A hung lazy file fires neither load nor error (#2582): after SLOW_MS
// opts.onSlow fires; after DEADLINE_MS of responsive time it fails like onerror,
// so callers' fallbacks and retries run. Per load: opts.slowMs / deadlineMs.
const SLOW_MS = 10000, DEADLINE_MS = 25000;
// Transient github.io 5xx on a lazy <script>: retry the SAME file with a fresh
// query key before the bundle gives up (Data Hub, grip-steer, results-sheet, …).
const RETRY_MS = Object.freeze([400, 1200]);   // ONE table: lazy-bundles reads it as ScriptLoader.retryMs
// PAGE-LEVEL: classic scripts that have already evaluated in this tab (#3295).
// A fresh ScriptLoader (career UI retry clears its memo and calls create()
// again) has an empty opts.loaded; re-appending a const IIFE redeclares and the
// door stays on could-not-load until a full reload. Only STRICT loads skip the
// second insert — non-strict callers (scenery / circuit payloads) intentionally
// re-fetch when their registry entry was cleared ("next ask fetches again").
const evaluated = new Set();
// A share card can request qr.js while VS FRIEND is loading the network
// bundle. Both are strict loads of the same top-level const, so they must
// share the pending insertion as well as the completed evaluation.
const evaluating = new Map();
// src -> Promise<ready>: timed out, may still evaluate
const stranded = new Map();
// One admitted browser attempt owns only its element and responsive-time timers.
// It knows nothing about bundles, strict sharing, evaluated scripts or retries.
// onLoad runs IN the load event (not a later promise turn): readiness must be
// checked before dependent scripts can become eligible in the graph. probe:
// false when the caller ignores `retry` (#9137 M2), so an SRI error is not
// re-downloaded and hashed only to be discarded.
function browserAttempt(src, href, sri, opts, onLoad, probe) {
  return new Promise((resolve) => {
    const el = document.createElement("script");
    if (sri) el.integrity = sri;
    el.src = href;
    el.crossOrigin = "anonymous";
    // MARKED so index.html's broken-install repair (sweep + reload) skips it:
    // a lazy load error already resolves to its fallback, and a reload would loop.
    if (el.dataset) el.dataset.apexLazy = "1";   // guarded: a stubbed element has none
    const slowMs = (opts && opts.slowMs) || SLOW_MS, deadlineMs = (opts && opts.deadlineMs) || DEADLINE_MS;
    let slowT = null, deadT = null;
    const W = typeof window !== "undefined" ? window : null, timed = !!(W && typeof W.setTimeout === "function");
    // stale: the pinned file failed and no blip explains it, so its bytes may be another build's.
    const settle = (ok, retry, late, stale) => {
      if (timed) { W.clearTimeout(slowT); W.clearTimeout(deadT); }
      // Failed registration also retries with a fresh script. Drop the old tag.
      if (!ok) el.remove?.();
      resolve({ ok, retry: !!retry, late, stale });
    };
    if (timed) {
    slowT = W.setTimeout(() => {
      try { if (opts && opts.onSlow) opts.onSlow(src); } catch (_) { /* UI hook only */ }
    }, slowMs);
    // THE DEADLINE COUNTS RESPONSIVE TIME (#3157): a starved main thread must
    // not fail a file whose load event is queued. Each beat adds at most two ticks.
    const tickMs = Math.max(10, Math.min(1000, Math.floor(deadlineMs / 10)));
    let budget = 0, last = Date.now();
    const beat = () => {
      const t = Date.now();
      budget += Math.max(0, Math.min(t - last, 2 * tickMs));
      last = t;
      if (budget < deadlineMs) { deadT = W.setTimeout(beat, tickMs); return; }
      if (typeof Log !== "undefined") Log.warn("game", "lazy load timed out after " + deadlineMs + " ms: " + src);
      // A removed tag still runs when its fetch lands: report it (no 2nd const).
      let done;
      const late = new Promise((r) => { done = r; });
      el.onload = () => { let ok = false; try { ok = !!onLoad(); } catch (_) { /* readiness hook */ } done(ok); };
      el.onerror = () => done(false);
      settle(false, false, late);
    };
    deadT = W.setTimeout(beat, tickMs);
    }
    el.onload = () => settle(onLoad(), false);
    el.onerror = () => {
      if (!sri || !probe) { settle(false, !sri, null, !!sri); return; }
      if (timed) { W.clearTimeout(slowT); W.clearTimeout(deadT); }   // the probe is not the file's deadline
      sriFailureTransient(href, sri, timed ? W : null, deadlineMs).then((t) => settle(false, t, null, !t));
    };
    document.head.appendChild(el);
  });
}
// AN SRI LOAD THAT FAILED FOR GOOD IS NOT RETRIED (#7683, #7492 P4). onerror cannot
// tell a 503 from a hash mismatch (a deploy replaced the file under an old key):
// a retry can cure the first and never the second. Ask once: a network error, a
// 5xx, 408 or 429 is transient; any other 4xx (sw.js: 409 on a hash refusal, #10319), or a body that still fails its pin, is permanent. With
// no fetch (or no digest to compare) a 2xx counts as the mismatch. The probe busts
// the key as a retry would (a cache-first SW must not answer it), and a probe that
// hangs past the deadline counts as transient: the load always settles (#2582).
function sriFailureTransient(href, sri, W, deadlineMs) {
  if (typeof fetch !== "function") return Promise.resolve(false);
  let t;
  const hung = W ? new Promise((r) => { t = W.setTimeout(() => r(true), deadlineMs); }) : null;
  const probe = fetch(href + (href.indexOf("?") >= 0 ? "&" : "?") + "probe=1", { cache: "no-store", credentials: "same-origin" }).then(async (res) => {
    if (!res || res.status >= 500 || res.status === 408 || res.status === 429) return true;
    if (!res.ok) return false;
    const subtle = typeof crypto !== "undefined" && crypto.subtle;
    if (!subtle || typeof res.arrayBuffer !== "function") return false;
    const d = new Uint8Array(await subtle.digest("SHA-256", await res.arrayBuffer()));
    let bin = "";
    for (let i = 0; i < d.length; i++) bin += String.fromCharCode(d[i]);
    return "sha256-" + btoa(bin) === sri;   // the bytes match now: that failure was in flight
  }).catch(() => true);
  return hung ? Promise.race([probe, hung]).finally(() => W.clearTimeout(t)) : probe;
}

// Group lifecycle: drain started siblings before resolving a strict failure,
// admit successors only after success (or graceful non-strict failure), and
// preserve the caller's partial-success set. No browser/timer effects here.
function runLoadGraph(preds, pendingFiles, done, inflight, strict, loaded, opts, inject) {
  return new Promise((finish) => {
    let failed = false;
    const resume = () => {
      if (failed && strict) { if (!inflight.size) finish(false); return; }
      if (!pendingFiles.size && !inflight.size) { finish(!failed); return; }
      // Set preserves roster order and deleting the current entry does not skip the next.
      for (const src of pendingFiles) {
        if (!preds.get(src).every((p) => done.has(p))) continue;
        pendingFiles.delete(src);
        inflight.add(src);
        // A throw in UpdateCheck.prepareLazyLoad (or the Promise executor) rejects
        // inject(); unhandled, inflight never drained and resume() never finished,
        // so the caller awaited forever. Count it as a failed file instead.
        inject(src).catch((e) => {
          if (typeof Log !== "undefined") Log.warn("game", "lazy load threw: " + src + " — " + (e && e.message));
          return false;
        }).then((ok) => {
          inflight.delete(src);
          if (ok) {
            done.add(src);
            if (loaded) loaded.add(src);
            try { if (opts && opts.onSettled) opts.onSettled(src); } catch (_) { /* boot progress hook */ }
          }
          else { failed = true; if (!strict) done.add(src); }
          resume();
        });
      }
    };
    resume();
  });
}

function create() {
const BACKEND_EDGES = ApexRoster.DEFERRED_EDGES;
function loadBackendScripts(files, edges, opts) {
  const strict = !!(opts && opts.strict);
  // The legacy-worker timeout fallback belongs only to this load; a serial loader passes ONE
  // scope for its whole run (#7415), else an unresponsive worker cost 1500 ms per file.
  const generationScope = opts && opts.generationScope || {};
  const loaded = opts && opts.loaded;
  const pendingFiles = new Set(files.filter((f) => !loaded || !loaded.has(f)));
  const done = new Set(loaded || []), inflight = new Set();
  const preds = new Map(files.map((f) => [f, []]));
  for (const [a, b] of (edges || BACKEND_EDGES)) {
    if (preds.has(a) && preds.has(b)) preds.get(b).push(a);
  }
  // Strict bundles with a `loaded` set, and strict multi-file bundles, keep one inject per file per
  // attempt: a miss leaves siblings resident and the next ensure* retries only what is missing.
  // `transientRetry: false` (the idle lighting prefetch, which re-asks at race start) does the same.
  // Only non-strict loads and single-file strict loads without `loaded` retry a transient 5xx in place.
  const deferInjectRetry = (strict && (loaded || files.length > 1)) || (opts && opts.transientRetry === false);
  const injectOnce = (src, cacheBust) => {
    if (typeof UpdateCheck !== "undefined" && UpdateCheck.blocksLazyLoad()) {
      if (typeof Log !== "undefined") Log.warn("game", "lazy load refused, a newer build is active: " + src);
      return Promise.resolve({ ok: false, retry: false });
    }
    const sri = integrity(src);
    if (sri === false) {   // a stamped shell with no key for this file (#4992): refused, and now said out loud
      if (typeof Log !== "undefined") Log.warn("game", "lazy load refused, no integrity key in the stamped shell: " + src);
      return Promise.resolve({ ok: false, retry: false });
    }
    let href = url(src);
    if (cacheBust) href += (href.indexOf("?") >= 0 ? "&" : "?") + "retry=" + cacheBust;
    return browserAttempt(src, href, sri, opts, () => {
      let ready = true;
      try { if (opts && opts.ready) ready = !!opts.ready(src); }
      catch (_) { ready = false; }
      if (ready) evaluated.add(src);
      return ready;
    }, !deferInjectRetry).then((r) => {
      if (r.late) {
        stranded.set(src, r.late);
        r.late.then(() => { if (stranded.get(src) === r.late) stranded.delete(src); });
      }
      // The old worker still answers for this page's build, so only version.json can say why (#16044 V3).
      if (r.stale && typeof UpdateCheck !== "undefined" && UpdateCheck.lazyFailed) return UpdateCheck.lazyFailed().then(() => r, () => r);
      return r;
    });
  };
  // A strict retry waits one more deadline for it. Still silent then: the copy
  // may yet evaluate, so a second <script> would redeclare its const (#9137 M1).
  // Returns true while it is still in flight; the entry clears only when it settles.
  const awaitStranded = async (src) => {
    const late = stranded.get(src), W = typeof window !== "undefined" ? window : null;
    if (!late || !W || typeof W.setTimeout !== "function") return false;
    let t;
    const settled = await Promise.race([late.then(() => true), new Promise((r) => { t = W.setTimeout(() => r(false), (opts && opts.deadlineMs) || DEADLINE_MS); })]);
    W.clearTimeout(t);
    return !settled;
  };
  // #13643: each await of a lazy load writes one Log line, so a load that never settles names its stage.
  const step = (src, w) => { if (typeof Log !== "undefined" && Log.info) Log.info("game", "lazy load " + src + " awaits " + w); };
  const injectFile = async (src) => {
    step(src, "the worker check");
    if (typeof UpdateCheck !== "undefined" && UpdateCheck.prepareLazyLoad && !(await UpdateCheck.prepareLazyLoad(generationScope))) return false;
    // Strict retry: already evaluated in this tab — no second <script>.
    if (strict && !evaluated.has(src) && await awaitStranded(src)) {
      if (typeof Log !== "undefined") Log.warn("game", "lazy load still in flight after a second deadline, not re-injected: " + src);
      return false;
    }
    if (strict && evaluated.has(src)) return true;
    step(src, "its <script>");
    const optBust = opts && opts.cacheBust;
    if (deferInjectRetry) {
      const r = await injectOnce(src, optBust || 0);
      return r.ok;
    }
    const W = typeof window !== "undefined" ? window : null;
    const maxAttempts = RETRY_MS.length + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0 && W && typeof W.setTimeout === "function") {
        await new Promise((r) => W.setTimeout(r, RETRY_MS[attempt - 1]));
      }
      const bust = attempt > 0 ? attempt : (optBust || 0);
      const r = await injectOnce(src, bust);
      if (r.ok) return true;
      if (!r.retry) return false;
    }
    return false;
  };
  const inject = (src) => {
    if (!strict) return injectFile(src);
    const pending = evaluating.get(src);
    if (pending) step(src, "a load already in flight");
    if (pending) return pending.then((ok) => {
      if (!ok) return false;
      try { return !opts.ready || !!opts.ready(src); } catch (_) { return false; }
    });
    const task = injectFile(src).finally(() => {
      if (evaluating.get(src) === task) evaluating.delete(src);
    });
    evaluating.set(src, task);
    return task;
  };
  // Only files that WAIT for a predecessor: the first wave is injected below at once.
  const blocked = typeof UpdateCheck !== "undefined" && UpdateCheck.blocksLazyLoad && UpdateCheck.blocksLazyLoad();
  if (!blocked) preload([...pendingFiles].filter((f) => preds.get(f).some((p) => !done.has(p))));
  return runLoadGraph(preds, pendingFiles, done, inflight, strict, loaded, opts, inject);
}

return { load: loadBackendScripts };
}
  return { create, url, preload, warm, retryMs: RETRY_MS };
})();
Object.freeze(ScriptLoader);
