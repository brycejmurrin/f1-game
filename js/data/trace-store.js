/* Apex 26 — on-device store for gathered circuit traces. One IndexedDB record per season and circuit, so a cancelled gather can resume. */
const DataTraceStore = (function () {
  "use strict";

  const V = 1;   // bump when the record or row shape changes; list() skips every other version
  const DB = "apex26.circuitTraces", STORE = "traces";
  const OPEN_MS = 4000;   // a blocked/never-settling open() degrades to "nothing stored"

  // A throwing transaction() (InvalidStateError) or an UnknownError abort is how a connection
  // iOS dropped behind a suspended page shows itself (js/audio/music-db.js): no close event fires.
  const connectionLost = (e) => !!e && (e.name === "InvalidStateError" || e.name === "UnknownError");

  /** ONE memoised connection per page to database `name`, holding object store `store`.
   *  Shared with real-race-fetch.js (the apex26.replay positions). */
  function connection(name, store, openMs) {
    let _db = null, _live = null;
    function drop(db) {
      try { db.close(); } catch (e) { /* already closed */ }
      if (_live === db) { _live = null; _db = null; }
    }
    function open() {
      if (_db) return _db;
      const mine = _db = new Promise((res) => {
        let settled = false, timer = null, r = null;
        const finish = (db) => {
          if (settled) { if (db) { try { db.close(); } catch (e) { /* late open after a block or timeout: nothing owns it */ } } return; }
          settled = true;
          if (timer !== null) clearTimeout(timer);
          if (db) { _live = db; db.onversionchange = db.onclose = () => drop(db); }
          res(db || null);
        };
        try { if (typeof indexedDB === "undefined" || !indexedDB) { finish(null); return; } r = indexedDB.open(name, 1); }
        catch (e) { finish(null); return; }
        r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains(store)) db.createObjectStore(store); };
        r.onsuccess = () => finish(r.result);
        r.onerror = r.onblocked = () => finish(null);
        if (typeof setTimeout === "function") timer = setTimeout(() => finish(null), openMs);
      }).then((db) => { if (!db && _db === mine) _db = null; return db; });   // never memoise a failure
      return _db;
    }
    /** run(db, res, fail) is one attempt; it settles through res(value) or fail(error), and may throw.
     *  Wire fail to tx.onabort only: a request's error bubbles to tx.onerror while tx.error is still null.
     *  No database, or any failure, settles `miss`. A lost connection is forgotten and the
     *  attempt runs once more on a fresh one. Never rejects. */
    function withDb(run, miss, again) {
      return open().then((db) => new Promise((res) => {
        if (!db) { res(miss); return; }
        let failed = false;
        const fail = (e) => {
          if (failed) return;
          failed = true;
          const lost = connectionLost(e);
          if (lost) drop(db);
          if (lost && !again) res(withDb(run, miss, true)); else res(miss);
        };
        try { run(db, res, fail); } catch (e) { fail(e); }
      }));
    }
    return { withDb };
  }
  const traces = connection(DB, STORE, OPEN_MS);

  /** The stored records of one season, [{ v, year, key, meetingKey, testing, row }]: what
   *  gatherStartLines takes as `rows`. Settles [] on any failure, never throws. */
  function list(year) {
    return traces.withDb((db, res, fail) => {
      const tx = db.transaction(STORE, "readonly"), rq = tx.objectStore(STORE).getAll();
      tx.oncomplete = () => res((rq.result || []).filter((r) => r && r.v === V && r.year === Number(year) && r.row));
      tx.onabort = () => fail(tx.error);
    }, []);
  }

  /** Store one circuit's row, replacing the one held for that season and circuit.
   *  meta: { meetingKey, testing }. Settles true or false, never throws. */
  function put(year, key, row, meta) {
    return traces.withDb((db, res, fail) => {
      const m = meta || {}, y = Number(year), tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => res(true);
      tx.onabort = () => fail(tx.error);   // quota: the next gather fetches it again
      tx.objectStore(STORE).put({
        v: V, year: y, key: String(key), meetingKey: m.meetingKey == null ? null : m.meetingKey,
        testing: !!m.testing, row: row
      }, y + "|" + key);
    }, false);
  }

  return { list, put, connection };
})();
Object.freeze(DataTraceStore);
