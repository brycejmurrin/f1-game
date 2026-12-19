/* Apex 26 — real-race session cache and position traces. One localStorage script per session, and one IndexedDB recording of every car's OpenF1 /location samples. */
const DataRealRaceFetch = (function () {
  "use strict";

  const { SCRIPT_V } = DataRealRaceScript;
  const base = () => F1API.OPENF1;   // read at call time: F1API loads after this file
  const TTL = 7 * 24 * 60 * 60 * 1000;   // a finished race never changes; the same TTL api.js gives a historic session
  const CACHE_KEY = "apex26.realrace.v1.";   // one compact script per session key (the raw laps body is 480 KB and never cached)
  // A script is ~45 KB; one per watched session with no eviction filled the 5 MB origin quota
  // after ~115 sessions and starved every save. Keep the newest few (an LRU index, newest first).
  const CACHE_LRU = "apex26.realrace.lru";
  const CACHE_MAX = 8;
  // The bodies that still change after the flag: stewards' rewrites (penalties, DSQs,
  // reclassification) and the feeds OpenF1 fills in late (pit, overtakes, radio), whose
  // partial body would otherwise stick for 7 days. A provisional rebuild refetches only
  // these, so the 7-day cache stays for the rest (#13110 m2).
  const REVALIDATE_PATHS = ["/session_result?", "/race_control?", "/pit?", "/overtakes?", "/team_radio?"];
  const RAW_PATHS = ["/sessions?", "/drivers?", "/laps?", "/stints?", "/pit?", "/overtakes?", "/race_control?", "/weather?", "/session_result?", "/position?", "/team_radio?"];
  // The real positions (OpenF1 /location, ~3.7 Hz per car, 2-5 MB a car for a race) — fetched once
  // per car, kept at TRACE_HZ in IndexedDB (a 22-car race is ~1.5 MB there), never in localStorage.
  const TRACE_V = 2;
  const TRACE_HZ = 2;
  const TRACE_DB = "apex26.replay", TRACE_STORE = "traces";
  const TRACE_MAX = 8;              // races kept (~1.5 MB each); the newest-first order lives in the store under TRACE_LRU
  const TRACE_LRU = "__lru";
  const TRACE_OPEN_MS = 4000;       // a blocked/never-settling open() degrades to "no cache"
  const TRACE_PAD_S = 90;   // seconds of positions before lights out (the grid) and after the last lap

  const arr = (v) => (Array.isArray(v) ? v : []);
  // Sessions whose last fetchRaw could not find their meeting's name: their script carries a
  // fallback "<country> Grand Prix" name, so remember() skips them and the next open retries (#13110 m1).
  const nameless = new Set();

  // ── Fetching: one script per session, through F1API's queue and rate window ──
  /** options.revalidate: drop the cached REVALIDATE_PATHS bodies first, so the
   *  rebuild of a provisional script reads the stewards' latest (and the shared
   *  cache the Results tab reads is refreshed with it). Through F1API's paced queue. */
  function fetchRaw(sessionKey, fresh, options) {
    if (!fresh && options && options.revalidate) forgetPaths(sessionKey, REVALIDATE_PATHS);
    const q = (path, opts) => F1API.request(base() + path + "session_key=" + encodeURIComponent(sessionKey), TTL, fresh ? Object.assign({}, opts, { cache: false }) : opts);
    const requests = [
      q("/sessions?"), q("/drivers?"), q("/laps?", { cache: false }), q("/stints?"), q("/pit?"), q("/overtakes?"),
      q("/race_control?"), q("/weather?"), q("/session_result?"), q("/position?", { cache: "memory" }), q("/team_radio?"),
    ];
    // The weekend's NAME lives on the meeting, not the session (F1API.meetings is the picker's cached list).
    // Its year is known once /sessions answers, so the lookup overlaps the rest of the batch (#13720);
    // null is a miss (no year, or the lookup failed), never a rejection.
    const meetingsP = requests[0].then((rows) => {
      const s = arr(rows)[0];
      return s && s.meeting_key != null && s.year ? F1API.meetings(s.year).then((ms) => ({ ms })) : null;
    }).catch(() => null);
    const rawResult = Promise.all(requests).then((r) => {
      const session = arr(r[0])[0] || { session_key: sessionKey };
      const raw = { session, drivers: r[1], laps: r[2], stints: r[3], pits: r[4], overtakes: r[5], raceControl: r[6], weather: r[7], result: r[8], positions: r[9], teamRadio: r[10] };
      if (session.meeting_key == null || !session.year) { nameless.delete(String(sessionKey)); return raw; }
      return meetingsP.then((got) => {
        // A list without this meeting (a stale cached year) or without its name is a miss too.
        const m = got && arr(got.ms).find((x) => x.meetingKey === session.meeting_key);
        if (m && m.name) { session.meeting_name = m.name; nameless.delete(String(sessionKey)); }
        else nameless.add(String(sessionKey));
        return raw;
      });
    });
    // Keep cancellation ownership while siblings drain, including on a fail-fast result.
    if (options?.trackRequests) options.trackRequests(Promise.allSettled([...requests, rawResult]));
    return rawResult;
  }

  /** Drop the cached bodies of a race that was not complete, so the next open
   *  refetches them: api.js caches each for seven days, which would otherwise
   *  freeze an unfinished classification for a week. */
  function forgetRaw(sessionKey) { forgetPaths(sessionKey, RAW_PATHS); }
  function forgetPaths(sessionKey, paths) {
    try { F1API.forgetSession(sessionKey, paths); }   // memory too: a body over 256K never reaches localStorage
    catch (e) { /* no storage: nothing was cached */ }
  }

  // ── The real positions: one /location pull per car, kept in IndexedDB ──
  // ONE connection per page, memoised (the js/core/store.js mirrorOpen pattern): a get or put
  // each opened its own and never closed it, and a version bump would block on every one.
  let _traceDb = null;
  function traceDb() {
    if (_traceDb) return _traceDb;
    _traceDb = new Promise((res) => {
      let settled = false, timer = null, r = null;
      const finish = (db) => {
        if (settled) { if (db) { try { db.close(); } catch (e) { /* late open after a block or timeout: nothing owns it */ } } return; }
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (db) db.onversionchange = db.onclose = () => { try { db.close(); } catch (e) { /* already closed */ } _traceDb = null; };
        res(db || null);
      };
      try { if (typeof indexedDB === "undefined" || !indexedDB) { finish(null); return; } r = indexedDB.open(TRACE_DB, 1); }
      catch (e) { finish(null); return; }
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains(TRACE_STORE)) db.createObjectStore(TRACE_STORE); };
      r.onsuccess = () => finish(r.result);
      r.onerror = r.onblocked = () => finish(null);
      if (typeof setTimeout === "function") timer = setTimeout(() => finish(null), TRACE_OPEN_MS);
    }).then((db) => { if (!db) _traceDb = null; return db; });   // never memoise a failure
    return _traceDb;
  }
  // A miss reads in a readonly transaction; only a hit opens a readwrite one, to move
  // the race to the front of the LRU order (#13110 m3).
  function traceGet(sessionKey, script) {
    return traceDb().then((db) => new Promise((res) => {
      if (!db) { res(null); return; }
      try {
        const key = String(sessionKey), tx = db.transaction(TRACE_STORE, "readonly");
        let hit = null;
        const rq = tx.objectStore(TRACE_STORE).get(key);
        rq.onsuccess = () => {
          const v = rq.result;
          if (v && v.v === TRACE_V && v.complete && v.cars && (!script || traceFits(v, script))) hit = v;
        };
        tx.oncomplete = () => { if (hit) traceBump(db, key).then(() => res(hit)); else res(null); };
        tx.onerror = tx.onabort = () => res(null);
      } catch (e) { res(null); }
    }));
  }
  /** Move `key` to the front of the stored LRU order. Advisory: settles true or false, never throws. */
  function traceBump(db, key) {
    return new Promise((res) => {
      try {
        const tx = db.transaction(TRACE_STORE, "readwrite"), st = tx.objectStore(TRACE_STORE);
        const order = st.get(TRACE_LRU);
        order.onsuccess = () => {
          try { const prev = Array.isArray(order.result) ? order.result.map(String) : [];
            st.put([key].concat(prev.filter((k) => k !== key)).slice(0, TRACE_MAX), TRACE_LRU); }
          catch (e) { try { tx.abort(); } catch (_) { /* already finished */ } }
        };
        tx.oncomplete = () => res(true);
        tx.onerror = tx.onabort = () => res(false);
      } catch (e) { res(false); }
    });
  }
  /** Store one race's positions and keep only the newest TRACE_MAX races (the photo-studio
   *  LIMIT pattern: the read, the prune and the put share one readwrite transaction). */
  function tracePut(traces) {
    return traceDb().then((db) => new Promise((res) => {
      if (!db) { res(false); return; }
      try {
        const key = String(traces.sessionKey);
        const t = db.transaction(TRACE_STORE, "readwrite"), st = t.objectStore(TRACE_STORE);
        const rq = st.get(TRACE_LRU);
        rq.onsuccess = () => {
          try {
            const prev = Array.isArray(rq.result) ? rq.result.map(String) : [];
            const order = [key].concat(prev.filter((k) => k !== key)).slice(0, TRACE_MAX);
            for (const k of prev) if (order.indexOf(k) < 0) st.delete(k);
            if (typeof st.getAllKeys === "function") {   // races stored before the order existed
              const all = st.getAllKeys();
              all.onsuccess = () => { for (const k of all.result || []) if (k !== TRACE_LRU && order.indexOf(String(k)) < 0) st.delete(k); };
            }
            st.put(traces, key);
            st.put(order, TRACE_LRU);
          } catch (e) { try { t.abort(); } catch (_) { /* already finished */ } }
        };
        t.oncomplete = () => res(true);
        t.onerror = t.onabort = () => res(false);   // quota: the next visit fetches again
      } catch (e) { res(false); }
    }));
  }
  /** One car's /location rows → Float32Array [t, x, y, …] at TRACE_HZ (t seconds from t0, x/y metres). */
  function packTrace(rows, t0) {
    const out = [];
    let last = -Infinity;
    const gap = 1000 / TRACE_HZ - 50;
    const kept = arr(rows).filter((r) => r && r.date != null && isFinite(+r.date) &&
      typeof r.x === "number" && typeof r.y === "number" && isFinite(r.x) && isFinite(r.y));
    // OpenF1 answers in date order: sort only when a row is out of order (#13720).
    let ordered = true;
    for (let i = 1; i < kept.length && ordered; i++) if (kept[i].date < kept[i - 1].date) ordered = false;
    if (!ordered) kept.sort((a, b) => a.date - b.date);
    for (const r of kept) {
      const t = +r.date;   // the filter above kept only finite date/x/y rows
      if (t - last < gap) continue;
      last = t;
      out.push((t - t0) / 1000, r.x / 10, r.y / 10);
    }
    return Float32Array.from(out);
  }
  function traceEnd(script) {
    let end = 0;
    for (const d of script.drivers) arr(d.lapStart).forEach((ls, i) => { if (ls != null && d.laps[i] > 0) end = Math.max(end, ls + d.laps[i]); });
    return end;
  }
  // Session identity alone is not coverage: timing can grow after a successful
  // download. Include its clock, window, roster and completion state; legacy
  // entries without this stamp must be fetched again rather than trusted.
  function traceCoverage(script) {
    return JSON.stringify([script.t0, traceEnd(script), script.complete === true,
      script.drivers.map((d) => [d.num, !!d.dns, d.lapsDone || 0]).sort((a, b) => a[0] - b[0])]);
  }
  function traceFits(traces, script) {
    return !!(traces && traces.v === TRACE_V && traces.sessionKey === script.sessionKey &&
      traces.coverage === traceCoverage(script) && (!traces.complete || script.drivers.every((d) => d.dns || !timedLap(d) || usableTrace(traces.cars && traces.cars[d.num], d))));
  }
  // A lap-1 or zero-lap retiree has no lap start to judge coverage by: its trace,
  // however short, never blocks the set from caching (G274).
  function timedLap(driver) {
    return arr(driver.lapStart).some((ls) => ls != null && Number.isFinite(ls));
  }
  function usableTrace(car, driver) {
    let start = Infinity, end = 0;
    arr(driver.lapStart).forEach((ls, i) => {
      if (ls != null && Number.isFinite(ls)) {
        start = Math.min(start, ls);
        if (driver.laps[i] > 0) end = Math.max(end, ls + driver.laps[i]);
      }
    });
    const minimum = Math.max(2, Math.min(102, Math.floor(end * TRACE_HZ / 2))) * 3;
    if (!car || car.length < minimum || car.length % 3 || !isFinite(start)) return false;
    for (let i = 0; i < car.length; i += 3) {
      if (!Number.isFinite(car[i]) || !Number.isFinite(car[i + 1]) || !Number.isFinite(car[i + 2]) || (i && car[i] <= car[i - 3])) return false;
    }
    // Allow positioning dropouts around the line, but a dense minute of a long
    // race is not full coverage. Retirements use their own last timed lap.
    return car[0] <= start + 5 && car[car.length - 3] >= end - 5;
  }
  // = the OpenF1 lane's MAX_ACTIVE (api-transport.js): a third worker only held a queued body (#13720).
  const TRACE_CONCURRENCY = 2;
  /** The field's positions for a script: cached, else fetched car by car (onProgress(done, total)).
   *  options.refresh skips IndexedDB and the in-memory recording and downloads every car again. */
  function fetchTraces(script, onProgress, previous, options) {
    const refresh = !!(options && options.refresh);
    const checkCurrent = () => {
      if (options && options.current && !options.current()) {
        const error = new Error("positions download cancelled"); error.name = "AbortError"; throw error;
      }
    };
    try { checkCurrent(); } catch (error) { return Promise.reject(error); }
    if (!script || !script.t0 || !script.drivers) return Promise.reject(new Error("no timestamps in the script"));
    return (refresh ? Promise.resolve(null) : traceGet(script.sessionKey, script)).then((hit) => {
      checkCurrent();
      if (hit) return hit;
      const t0 = script.t0;
      const end = traceEnd(script);
      const startISO = new Date(t0 - TRACE_PAD_S * 1000).toISOString(), endISO = new Date(t0 + (end + TRACE_PAD_S) * 1000).toISOString();
      const traces = { v: TRACE_V, sessionKey: script.sessionKey, t0, hz: TRACE_HZ,
        coverage: traceCoverage(script), complete: false, cars: {}, failed: [] };   // onProgress hands this out mid-download: complete only once it is (G273)
      if (!refresh && traceFits(previous, script)) {
        for (const k in previous.cars || {}) if (!(previous.failed || []).includes(+k) && previous.cars[k].length >= 6) traces.cars[k] = previous.cars[k];
      }
      for (const d of script.drivers) if (traces.cars[d.num] && timedLap(d) && !usableTrace(traces.cars[d.num], d)) delete traces.cars[d.num];
      let done = 0;
      const total = script.drivers.length;
      // A small worker pool, not one request per car up front: a superseded load (checkCurrent throws)
      // stops issuing requests instead of leaving ~20 queued behind OpenF1's pacing (#10176).
      const queue = script.drivers.slice();
      let abort = null;
      const one = (d) => {
        checkCurrent();
        const work = d.dns
          ? Promise.resolve().then(() => { checkCurrent(); traces.cars[d.num] = new Float32Array(0); })
          : Object.prototype.hasOwnProperty.call(traces.cars, d.num)
          // Coverage-aware caching belongs here, rather than in the HTTP cache.
          ? Promise.resolve() : F1API.locationData(script.sessionKey, d.num, startISO, endISO, { cache: false })
            .then((rows) => {
              checkCurrent();
              const car = packTrace(rows, t0); traces.cars[d.num] = car;
              if (timedLap(d) && !usableTrace(car, d)) traces.failed.push(d.num);
            }, () => {
              checkCurrent(); traces.failed.push(d.num); traces.cars[d.num] = new Float32Array(0);
            });
        return work.then(() => { checkCurrent(); done++; if (onProgress) onProgress(done, total, traces); });
      };
      const worker = async () => {
        while (queue.length && !abort) {
          try { await one(queue.shift()); } catch (error) { abort = abort || error; }
        }
      };
      return Promise.all(Array.from({ length: Math.min(TRACE_CONCURRENCY, queue.length) }, worker))
        .then(() => { if (abort) throw abort; })
        // A failed request is not "no positions": a hub closed mid-load (F1API.cancelAll) or a dropped
        // connection. Such a set is NEVER cached (it would read as loaded, and every WATCH replay nothing).
        .then(() => {
          checkCurrent();
          const participating = script.drivers.filter((d) => !d.dns && timedLap(d));
          // RealReplay needs >100 samples to fit a reference car to the circuit.
          // Sparse fulfilled responses must remain retryable just like errors.
          if (!participating.some((d) => traces.cars[d.num] && traces.cars[d.num].length > 300)) {
            for (const d of participating) if (!traces.failed.includes(d.num)) traces.failed.push(d.num);
          }
          // A partial refresh must not replace a recording the player can already watch.
          if (refresh && traces.failed.length) throw new Error("the positions refresh did not load every car");
          traces.complete = script.complete === true && traces.failed.length === 0;
          if (!participating.length || participating.every((d) => traces.failed.includes(d.num))) throw new Error("the positions did not load");
          return traces.complete ? tracePut(traces).then(() => traces) : traces;
        });
    });
  }

  // A script assembled within a day of the start is PROVISIONAL: stewards'
  // penalties, DSQs and late lap rows land after the flag, so it is reused for
  // PROVISIONAL_MS and then rebuilt, refetching REVALIDATE_PATHS (#6603). One
  // fetched a day or more after the start is final. No dates (an older cache)
  // reads as final rather than refetching forever (hunt #5694 B3).
  const SETTLED_MS = 24 * 3600 * 1000, PROVISIONAL_MS = 30 * 60 * 1000;
  function settled(s, now) {
    const at = Date.parse(s.fetchedAt), start = Date.parse(s.dateStart);
    if (!Number.isFinite(at) || !Number.isFinite(start) || at - start >= SETTLED_MS) return true;
    return now - at >= 0 && now - at < PROVISIONAL_MS;
  }
  function stored(sessionKey) {
    try {
      const raw = localStorage.getItem(CACHE_KEY + sessionKey);
      const s = raw ? JSON.parse(raw) : null;
      return s && s.v === SCRIPT_V && s.complete === true && s.laps > 0 && Array.isArray(s.drivers) ? s : null;
    } catch (e) { return null; }
  }
  function cached(sessionKey) {
    const s = stored(sessionKey);
    const ok = s && settled(s, Date.now()) ? s : null;
    // A hit on the key already at the front changes nothing: skip the setItem (#10223 D2).
    if (ok && lruRead()[0] !== String(sessionKey)) lruWrite(lruFront(sessionKey));
    return ok;
  }
  /** The stored script whose provisional window lapsed (cached() returns null for
   *  it): the rebuild revalidates the stewards' bodies, and serves this one if the
   *  network fails. Null when there is none, or it is still fresh or final. */
  function provisional(sessionKey) {
    const s = stored(sessionKey);
    return s && !settled(s, Date.now()) ? s : null;
  }
  function lruRead() {
    try { const a = JSON.parse(localStorage.getItem(CACHE_LRU) || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; }
  }
  function lruFront(sessionKey) {
    const k = String(sessionKey);
    return [k].concat(lruRead().filter((x) => x !== k)).slice(0, CACHE_MAX);
  }
  function lruWrite(order) { try { localStorage.setItem(CACHE_LRU, JSON.stringify(order)); } catch (e) { /* quota: the order is advisory */ } }
  /** Drop every cached script not in `keep` — indexed ones and any written before the index existed. */
  function pruneScripts(keep) {
    try {
      const drop = new Set(lruRead().filter((k) => keep.indexOf(k) < 0).map((k) => CACHE_KEY + k));
      const n = typeof localStorage.length === "number" && typeof localStorage.key === "function" ? localStorage.length : 0;
      for (let i = 0; i < n; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(CACHE_KEY) === 0 && keep.indexOf(k.slice(CACHE_KEY.length)) < 0) drop.add(k);
      }
      for (const k of drop) localStorage.removeItem(k);
    } catch (e) { /* no storage */ }
  }
  function remember(script) {
    if (nameless.has(String(script.sessionKey))) return;   // a fallback name: never cache it for 7 days
    const order = lruFront(script.sessionKey);
    pruneScripts(order);   // before the write, so the room it frees is there for it
    try { localStorage.setItem(CACHE_KEY + script.sessionKey, JSON.stringify(script)); lruWrite(order); } catch (e) { /* quota: the next open refetches */ }
  }

  return { fetchRaw, forgetRaw, cached, provisional, remember, fetchTraces, packTrace, traceGet, tracePut, traceFits, get OPENF1() { return base(); }, TRACE_V, TRACE_MAX, CACHE_KEY, CACHE_MAX };
})();
Object.freeze(DataRealRaceFetch);
