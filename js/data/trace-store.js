/* Apex 26 — on-device store for gathered circuit traces. One IndexedDB record per season and circuit, so a cancelled gather can resume. */
const DataTraceStore = (function () {
  "use strict";

  const V = 1;   // bump when the record or row shape changes; list() skips every other version
  const DB = "apex26.circuitTraces", STORE = "traces";
  const OPEN_MS = 4000;   // a blocked/never-settling open() degrades to "nothing stored"

  // ONE connection per page, memoised: the same rules as real-race-fetch.js traceDb.
  let _db = null;
  function open() {
    if (_db) return _db;
    _db = new Promise((res) => {
      let settled = false, timer = null, r = null;
      const finish = (db) => {
        if (settled) { if (db) { try { db.close(); } catch (e) { /* late open after a block or timeout: nothing owns it */ } } return; }
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (db) db.onversionchange = db.onclose = () => { try { db.close(); } catch (e) { /* already closed */ } _db = null; };
        res(db || null);
      };
      try { if (typeof indexedDB === "undefined" || !indexedDB) { finish(null); return; } r = indexedDB.open(DB, 1); }
      catch (e) { finish(null); return; }
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE); };
      r.onsuccess = () => finish(r.result);
      r.onerror = r.onblocked = () => finish(null);
      if (typeof setTimeout === "function") timer = setTimeout(() => finish(null), OPEN_MS);
    }).then((db) => { if (!db) _db = null; return db; });   // never memoise a failure
    return _db;
  }

  /** The stored records of one season, [{ v, year, key, meetingKey, testing, row }]: what
   *  gatherStartLines takes as `rows`. Settles [] on any failure, never throws. */
  function list(year) {
    return open().then((db) => new Promise((res) => {
      if (!db) { res([]); return; }
      try {
        const tx = db.transaction(STORE, "readonly"), rq = tx.objectStore(STORE).getAll();
        tx.oncomplete = () => res((rq.result || []).filter((r) => r && r.v === V && r.year === Number(year) && r.row));
        tx.onerror = tx.onabort = () => res([]);
      } catch (e) { res([]); }
    }));
  }

  /** Store one circuit's row, replacing the one held for that season and circuit.
   *  meta: { meetingKey, testing }. Settles true or false, never throws. */
  function put(year, key, row, meta) {
    return open().then((db) => new Promise((res) => {
      if (!db) { res(false); return; }
      try {
        const m = meta || {}, y = Number(year), tx = db.transaction(STORE, "readwrite");
        tx.oncomplete = () => res(true);
        tx.onerror = tx.onabort = () => res(false);   // quota: the next gather fetches it again
        tx.objectStore(STORE).put({
          v: V, year: y, key: String(key), meetingKey: m.meetingKey == null ? null : m.meetingKey,
          testing: !!m.testing, row: row
        }, y + "|" + key);
      } catch (e) { res(false); }
    }));
  }

  return { list, put };
})();
Object.freeze(DataTraceStore);
