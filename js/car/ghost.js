/* Ghost: records the player's lap and replays the best one as a translucent "ghost" car to race against — the core time-attack loop. Pure data layer (no rendering): one apex26.ghost.v1 store keyed by circuit id. */
"use strict";

const Ghost = (function () {
  const STORE_KEY = "ghost.v1";
  const KEY = "apex26." + STORE_KEY;
  const OLD_KEY = "apex_ghost_v1";   // pre-convention key; migrated once on load
  // One full trace measures about 40 KiB at 20 Hz. Reserve at most 512 KiB
  // (roughly twelve traces) in the shared localStorage bucket so ghosts cannot
  // crowd out career/settings saves.
  const MAX_STORE_BYTES = 512 * 1024;
  const HZ = 20;                 // samples per second while recording
  // A lap left open (parked, stuck, AFK) sampled at HZ without bound, and with no
  // best yet an hour-long lap became the ghost. Past ten minutes (several times the
  // slowest lap of the longest circuit) the lap is dropped, as an invalid one is.
  const MAX_LAP_S = 600;
  const MAX_SAMPLES = MAX_LAP_S * HZ;
  const MIN_SAMPLES = 8;         // ignore degenerate "laps"
  // Metres of arc. timeAt holds a shorter step. ShareCardData.timeAt blends above 1e-6:
  // that gate is a chart time axis, not this sample span.
  const MIN_SAMPLE_SPAN = 0.1;

  // One-time migration: adopt any store saved under the old, non-conforming key.
  (function migrateKey() {
    try {
      if (typeof localStorage === "undefined") return;
      if (localStorage.getItem(KEY) === null) {
        const old = localStorage.getItem(OLD_KEY);
        if (old !== null) {
          const parsed = JSON.parse(old);
          const result = GameStore.store.write(STORE_KEY, parsed);
          if (result.durable) localStorage.removeItem(OLD_KEY);
        }
      }
    } catch { /* storage disabled — nothing to migrate */ }
  })();

  let trackId = null, context = null, storageId = null;
  let best = null;               // { time, t:[], s:[], x:[] } for current track
  let rec = null;                // in-progress lap: { t:[], s:[], x:[] }
  let lastSampleT = -1;

  function round(v, places = 0) {
    const m = Math.pow(10, places);
    return Math.round(v * m) / m;
  }

  // Browsing circuits reuses the parsed store. Storage notifications replace it.
  let storeCache = null;
  let diskRaw;                   // the stored text storeForWrite parsed or writeStore wrote; never loadStore's, whose read may be cached
  let accessClock = Date.now();
  let repairQueued = false;
  let needsBudgetCheck = true;
  const pending = new Map();
  function loadStore() {
    if (storeCache) return storeCache;
    let parsed = GameStore.store.get(STORE_KEY, null);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      if (parsed !== null) Log.warn("car", "ghost store was not an object; starting empty");
      parsed = {};
    }
    for (const g of Object.values(parsed)) {
      if (g && Number.isFinite(g._used)) accessClock = Math.max(accessClock, g._used);
    }
    storeCache = parsed;
    needsBudgetCheck = true;
    return storeCache;
  }
  function touch(g) {
    accessClock = Math.max(accessClock + 1, Date.now());
    g._used = accessClock;
  }
  // Reuse the encoder across store budget checks and evictions.
  let _enc = null;
  function byteLength(json) {
    if (typeof TextEncoder === "function") {
      if (!_enc) _enc = new TextEncoder();
      return _enc.encode(json).byteLength;
    }
    // Ghost payloads are numeric arrays plus ASCII ids in normal play. Twice
    // UTF-16 length is a conservative fallback where TextEncoder is absent.
    return json.length * 2;
  }
  function thinTrace(g) {
    if (!g || !Array.isArray(g.t) || !Array.isArray(g.s) || !Array.isArray(g.x)) return false;
    const n = g.t.length;
    if (n <= MIN_SAMPLES || g.s.length !== n || g.x.length !== n) return false;
    const count = Math.max(MIN_SAMPLES, Math.ceil(n / 2));
    const indices = Array.from({ length: count }, (_, i) => Math.round(i * (n - 1) / (count - 1)));
    g.t = indices.map(i => g.t[i]);
    g.s = indices.map(i => g.s[i]);
    g.x = indices.map(i => g.x[i]);
    return true;
  }
  // An entry's text and size are kept until it changes, so a PB saved while driving serialises its own lap
  // and not every circuit's (#15620 A2). Only touch() and thinTrace() write to a stored entry.
  const _texts = new WeakMap();
  function entryText(id, g) {
    const hit = g && typeof g === "object" ? _texts.get(g) : null;
    if (hit && hit.id === id && hit.used === g._used && hit.t === g.t) return hit;
    const json = JSON.stringify(id) + ":" + JSON.stringify(g), text = { id, used: g?._used, t: g?.t, json, bytes: byteLength(json) };
    if (g && typeof g === "object") _texts.set(g, text);
    return text;
  }
  const storeText = (store) => "{" + Object.keys(store).map((id) => entryText(id, store[id]).json).join(",") + "}";
  function trimStore(store, detachTrace = false) {
    const k = typeof TextEncoder === "function" ? 1 : 2;
    // byteLength(storeText(store)): entries, n - 1 commas and the braces (short by one brace when empty).
    const total = () => Object.keys(store).reduce((size, id) => size + k + entryText(id, store[id]).bytes, k);
    if (total() <= MAX_STORE_BYTES) return { changed: false };
    let changed = false;
    for (const id of Object.keys(store)) {
      if (!valid(store[id])) { delete store[id]; changed = true; }
    }
    const used = (g) => Number.isFinite(g && g._used) ? g._used : 0;
    const oldest = Object.keys(store).sort((a, b) => used(store[a]) - used(store[b]));
    while (oldest.length > 1 && total() > MAX_STORE_BYTES) {
      delete store[oldest.shift()];
      changed = true;
    }
    const last = oldest[0];
    // A candidate deletion shares the surviving trace with the live cache until the write commits.
    if (detachTrace && last) store[last] = { ...store[last] };
    while (last && total() > MAX_STORE_BYTES && thinTrace(store[last])) changed = true;
    if (last && total() > MAX_STORE_BYTES) {
      delete store[last];
      changed = true;
    }
    return { changed };
  }
  function queueRepair() {
    if (!needsBudgetCheck || repairQueued) return;
    repairQueued = true;
    const run = () => {
      repairQueued = false;
      if (!storeCache) return;
      const store = storeForWrite();
      needsBudgetCheck = false;
      const repaired = trimStore(store);
      if (!repaired.changed) return;
      const result = writeStore(store);
      if (!result.durable) Log.warn("car", "ghost budget repair is session-only");
    };
    // loadTrack selects the plain circuit first; time-trial records.begin()
    // selects its comparable context later in the same task. Repair afterward
    // so that final entry gets its LRU promotion before anything is evicted.
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else if (typeof setTimeout === "function") setTimeout(run, 0);
    else run();
  }
  function betterGhost(a, b) {
    const av = valid(a), bv = valid(b);
    if (!av) return bv ? b : null;
    if (!bv) return a;
    const winner = a.time <= b.time ? a : b;
    winner._used = Math.max(Number(a._used) || 0, Number(b._used) || 0);
    return winner;
  }
  function rebaseStore(fresh) {
    if (!fresh || typeof fresh !== "object" || Array.isArray(fresh)) fresh = {};
    for (const [id, ghost] of Object.entries(fresh)) {
      if (!ghost || typeof ghost !== "object") continue;
      const cached = storeCache && storeCache[id];
      if (cached && cached.time === ghost.time && cached._used > (ghost._used || 0)) ghost._used = cached._used;
      if (Number.isFinite(ghost._used)) accessClock = Math.max(accessClock, ghost._used);
    }
    for (const [id, snap] of pending) {
      const winner = betterGhost(fresh[id], snap);
      if (winner) fresh[id] = winner;
    }
    storeCache = fresh;
    needsBudgetCheck = true;
    const current = storageId == null ? null : fresh[storageId];
    best = valid(current) ? current : null;
    if (best) touch(best);
    return fresh;
  }
  function onStoreChange(change) {
    if (!change || !change.foreign) return;
    if (change.clear) {
      pending.clear();
      storeCache = null;
      diskRaw = undefined;
      best = null;
      return;
    }
    if (change.key !== STORE_KEY) return;
    rebaseStore(GameStore.store.get(STORE_KEY, {}));
    queueRepair();
  }
  // A pagehide or idle write can beat another page's queued storage event.
  // The text is compared first: unchanged, the parsed copy still stands and no circuit is parsed again.
  function storeForWrite() {
    try {
      const raw = localStorage.getItem(KEY);
      if (storeCache && raw === diskRaw) return storeCache;
      const fresh = JSON.parse(raw);
      diskRaw = raw;
      return rebaseStore(fresh);
    } catch { return loadStore(); }
  }
  function writeStore(store, options) {
    const json = storeText(store), result = GameStore.store.write(STORE_KEY, store, { ...options, json });
    if (result.durable) diskRaw = json;
    return result;
  }
  if (typeof GameStore.store.subscribe === "function") GameStore.store.subscribe(onStoreChange);
  function saveStore(store) {
    storeCache = store;
    needsBudgetCheck = false;
    trimStore(store);
    return writeStore(store);
  }

  // Canonical JSON is collision-free and stable across object insertion order.
  function contextKey(value) {
    const stable = (v) => Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
    return JSON.stringify(stable(value));
  }
  // The circuit LAYOUT revision a comparable-class key was recorded on: the
  // first entry of its `layout` ([def.revision || 1, n, total], set by
  // js/race/session-records.js). A key without one — the pre-v2 legacy rows,
  // or anything unparsable — was recorded on revision 1.
  function layoutRevision(key) {
    if (typeof key !== "string" || !key) return 1;
    try {
      const c = JSON.parse(key), rev = c && Array.isArray(c.layout) ? c.layout[0] : null;
      return Number.isFinite(rev) && rev >= 1 ? rev : 1;
    } catch (_) { return 1; }
  }
  function valid(g) {
    if (!g || !(g.time > 0) || !Number.isFinite(g.time)) return false;
    const { t, s, x } = g;
    if (!Array.isArray(t) || !Array.isArray(s) || !Array.isArray(x) || s.length < MIN_SAMPLES || t.length !== s.length || x.length !== s.length) return false;
    return t.every((v, i) => Number.isFinite(v) && Number.isFinite(s[i]) && Number.isFinite(x[i])
      && v >= 0 && (i === 0 || (v >= t[i - 1] && s[i] >= s[i - 1])));
  }
  function setTrack(id, eventContext = null) {
    trackId = id; context = eventContext;
    storageId = context == null ? id : "v2:" + id + ":" + context;
    const g = loadStore()[storageId];
    const good = valid(g);
    if (good) touch(g);
    queueRepair();
    best = good ? g : null;
    rec = null;
    lastSampleT = -1;
    Log.info("car", `ghost load ${id}${best ? " ok" : " none"}`);
  }

  function hasGhost() { return !!best; }
  function bestTime() { return best ? best.time : Infinity; }
  // Export a detached lap for GhostShare. The portable guest path must never
  // retain or mutate this module's live PB arrays or metadata.
  function snapshot() {
    if (!best) return null;
    const out = { time: best.time, t: best.t.slice(), s: best.s.slice(), x: best.x.slice() };
    if (best.meta && typeof best.meta === "object") out.meta = Object.assign({}, best.meta);
    return out;
  }
  function meta() { return best && best.meta && typeof best.meta === "object" ? best.meta : null; }
  function medal() {
    const m = meta();
    return m && typeof m.medal === "string" ? m.medal : null;
  }

  // Begin recording a fresh lap (call at each lap start / lights-out).
  function startLap() {
    rec = { t: [], s: [], x: [] };
    lastSampleT = -1;
  }

  function record(t, s, x) {
    if (!rec) return;
    if (!Number.isFinite(t) || !Number.isFinite(s) || !Number.isFinite(x)) return;   // a NaN frame would become the stored best
    // Period-advance (not lastSampleT=t): summed 1/60 steps undershoot 1/HZ in
    // float and would otherwise skip to ~15 Hz (#5783 I4).
    if (rec.t.length && t - lastSampleT < 1 / HZ) return;
    if (rec.t.length >= MAX_SAMPLES || (rec.t.length && t - rec.t[0] > MAX_LAP_S)) { rec = null; return; }
    if (rec.s.length && s < rec.s[rec.s.length - 1]) return;
    // A stall (lapTime jumped more than a period) resyncs to t: advancing one
    // period per frame would record every frame until the clock caught up.
    const next = lastSampleT + 1 / HZ;
    lastSampleT = !rec.t.length || t - next >= 1 / HZ ? t : next;
    rec.t.push(round(t, 3));
    rec.s.push(round(s, 2));
    rec.x.push(round(x, 2));
  }

  // Defer trimming and writing the shared circuit store off the lap-line frame.
  function scheduleSave(id, snap) {
    touch(snap);
    pending.set(id, snap);
    loadStore()[id] = snap;   // immediately visible if another class is selected before idle
    const write = () => {
      _flushes.delete(write);
      if (pending.get(id) !== snap) return;   // cleared or superseded before the deferred write
      try {
        const store = storeForWrite();
        const result = saveStore(store);
        if (result.durable) {
          if (pending.get(id) === snap) pending.delete(id);
          Log.info("car", `ghost save ${id}`);
        }
        else Log.warn("car", `ghost save ${id} is session-only`);
      } catch { Log.warn("car", "ghost save fail"); }
      // A refused write still owns this pending lap. Keep one callback for a
      // later pause/pagehide flush, without retrying inside the current flush.
      if (pending.get(id) === snap) armFlush(write);
    };
    armFlush(write);
    if (typeof requestIdleCallback === "function") {
      // A LONG idle slot only: the write (trim + 2-3 stringifies of a store of up
      // to 512 KB + setItem) is one 5-30 ms job on a phone. With a 2 s timeout it
      // ran mid-race — a frame's idle tail is < 16 ms, so it overran into the next
      // frame. That slot rarely comes while the loop renders, so flush() (pause,
      // results, quit, hidden, pagehide) is what actually writes it.
      // …and a capped wait: a Time Trial driven lap after lap never pauses, so
      // after IDLE_CAP_MS any idle slot will do (one short write per PB lap).
      const since = Date.now();
      const idle = (dl) => {
        if (pending.get(id) !== snap) { _flushes.delete(write); return; }   // superseded: do not pin its lap until pagehide
        if (dl && typeof dl.timeRemaining === "function" && dl.timeRemaining() < 25 && Date.now() - since < IDLE_CAP_MS) { requestIdleCallback(idle); return; }
        write();
      };
      requestIdleCallback(idle);
    }
    // No rIC (iOS Safari): the same capped wait, not a 0 ms timer behind the PB lap-line frame (#5629).
    else if (typeof setTimeout === "function") setTimeout(write, IDLE_CAP_MS);
    else write();   // bare VM harness: no scheduler, write now
  }
  // Leaving the page with a record still pending: write it now (synchronous
  // localStorage is allowed in pagehide), or the new ghost dies with the tab.
  const _flushes = new Set();
  const IDLE_CAP_MS = 5000;    // one write per PB, so at worst one short hitch a lap
  let _flushArmed = false;
  function armFlush(fn) {
    _flushes.add(fn);
    if (_flushArmed || typeof addEventListener !== "function") return;
    _flushArmed = true;
    addEventListener("pagehide", flush);
    // A LONG idle slot never comes while the render loop runs (it asks for every
    // frame, on menus too: the spec gives < 16 ms between frames), and pagehide is
    // not fired when a phone swipes the app away or a tab is discarded — HIDDEN is
    // the last reliable moment. flush() is also called at the game's own off-race
    // moments (pause, results, quit), where a 5-30 ms write costs no race frame.
    if (typeof document !== "undefined" && document.addEventListener)
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  }
  /** Write every pending record now. */
  function flush() {
    const fns = Array.from(_flushes); _flushes.clear();
    for (const f of fns) { try { f(); } catch (_) { /* best effort on the way out */ } }
  }

  // `meta` (optional, a plain object — medal, pole, pace, weather) is stored
  // beside the lap it belongs to and only when that lap becomes the ghost, so
  // Ghost.meta() always describes the lap the player is racing against.
  function finishLap(lapTime, meta) {
    if (!Number.isFinite(lapTime) || lapTime <= 0) { rec = null; return false; }
    if (!rec || rec.t.length < MIN_SAMPLES) { rec = null; return false; }
    const done = rec;
    rec = null;
    if (lapTime >= bestTime()) return false;
    const next = { time: round(lapTime, 3), t: done.t, s: done.s, x: done.x };
    if (!valid(next)) return false;
    best = next;
    if (meta && typeof meta === "object") best.meta = meta;
    if (storageId != null) scheduleSave(storageId, best);
    return true;
  }

  // Binary search: largest index with arr[i] <= val.
  function findFloorIndex(arr, val) {
    let lo = 0, hi = arr.length - 1;
    if (val <= arr[0]) return 0;
    if (val >= arr[hi]) return hi;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (arr[mid] <= val) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // One sampler for every trace (#12459 H2): Ghost reads `best`, GhostShare its
  // guest. `out` is the caller's pool: at() runs per HUD tick (minimap dot + gap
  // delta), and callers read it synchronously and never retain it.
  function sampleAt(trace, t, out) {
    if (!trace || !trace.t || !Number.isFinite(t)) return null;
    const ts = trace.t, ss = trace.s, xs = trace.x, n = ts.length;
    if (n === 0) return null;
    if (t >= ts[n - 1]) {
      out.s = ss[n - 1]; out.x = xs[n - 1]; out.done = true;
      return out;
    }
    if (t <= ts[0]) {
      out.s = ss[0]; out.x = xs[0]; out.done = false;
      return out;
    }
    const i = findFloorIndex(ts, t);
    const j = Math.min(i + 1, n - 1);
    const span = ts[j] - ts[i];
    const f = span > 1e-6 ? Math.max(0, Math.min(1, (t - ts[i]) / span)) : 0;
    out.s = ss[i] + (ss[j] - ss[i]) * f; out.x = xs[i] + (xs[j] - xs[i]) * f; out.done = false;
    return out;
  }

  function sampleTimeAt(trace, s) {
    if (!trace || !trace.s || !trace.s.length || !Number.isFinite(s)) return null;
    const ss = trace.s, ts = trace.t, n = ss.length;
    if (s <= ss[0]) return ts[0];
    if (s >= ss[n - 1]) return ts[n - 1];
    const lo = findFloorIndex(ss, s);
    const j = Math.min(lo + 1, n - 1);
    const span = ss[j] - ss[lo];
    const f = span > MIN_SAMPLE_SPAN ? Math.max(0, Math.min(1, (s - ss[lo]) / span)) : 0;
    return ts[lo] + (ts[j] - ts[lo]) * f;
  }

  const atOut = { s: 0, x: 0, done: false };
  function at(t) { return sampleAt(best, t, atOut); }
  function timeAt(s) { return sampleTimeAt(best, s); }

  function clear(id) {
    if (id != null && typeof id !== "string") return false;
    const contextPrefix = id != null && !id.startsWith("v2:") ? "v2:" + id + ":" : null;
    const matches = key => id == null || key === id || (contextPrefix != null && key.startsWith(contextPrefix));
    const next = id == null ? {} : { ...storeForWrite() };
    for (const key of Object.keys(next)) if (matches(key)) delete next[key];
    trimStore(next, true);
    if (!writeStore(next, { requireDurable: true }).durable) return false;
    storeCache = next;
    for (const key of pending.keys()) if (matches(key)) pending.delete(key);
    if (id == null || (storageId != null && matches(storageId))) best = null;
    return true;
  }
  function speedAt(t) {
    if (!best || !Number.isFinite(t) || t < 0 || t > best.time) return null;
    const i = Math.min(best.t.length - 2, Math.max(0, findFloorIndex(best.t, t)));
    const dt = best.t[i + 1] - best.t[i];
    return dt > 1e-6 ? (best.s[i + 1] - best.s[i]) / dt : null;
  }

  return {
    setTrack, startLap, record, finishLap, at, timeAt, sampleAt, sampleTimeAt, contextKey, layoutRevision, MIN_SAMPLE_SPAN, // test seam
    context: () => context, track: () => trackId,
    hasGhost, bestTime, snapshot, meta, medal, clear, speedAt, flush,
    _t: { MAX_LAP_S, HZ },   // test-only (#10150)
  };
})();

// Allow use under Node for unit tests (and as a browser global otherwise).
if (typeof module !== "undefined" && module.exports) module.exports = Ghost;
