"use strict";
/*
 * MusicDb — the IndexedDB half of MusicLib (js/audio/music-lib.js), carved out
 * whole (#9274 m3): the one connection (open with a deadline, never caching a
 * failure), the lost-connection reopen, and one transaction per read or write.
 * The library state it reports into (whether storage is usable, the read
 * generation, the memoised init) stays in music-lib.js, which destructures
 * connectionLost and create at eval (LAZY_AUDIO_EDGES).
 *
 * The DB name, version and object store are a contract with every browser
 * that already holds uploads: renaming any of them orphans those files.
 */
window.MusicDb = (function () {
  const DB_NAME = "apex26.music";
  const STORE = "tracks";
  const DB_VERSION = 1;
  const OPEN_MS = 12000;

  // A throwing transaction() (InvalidStateError) or an UnknownError abort is
  // how a connection iOS dropped behind a suspended page shows itself.
  const connectionLost = (e) => !!e && (e.name === "InvalidStateError" || e.name === "UnknownError");

  // onOpen(ok) reports every settled open; onVersionChange() runs after
  // another tab's upgrade closed this connection; onClose() after the handle drops.
  function create({ onOpen, onVersionChange, onClose }) {
    let dbPromise = null;      // memoised open, so init() is safe to call twice
    let dbHandle = null;       // the connection dbPromise resolved to, while it is believed alive

    function openDb() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((res) => {
        let r;
        let settled = false;
        let timer = null;
        const finish = (db) => {
          if (settled) {
            // A timed-out/blocked open can still succeed later. Its promise has
            // already degraded to null, so nobody owns this connection; close it
            // rather than leaking an invisible handle that blocks future upgrades.
            if (db) { try { db.close(); } catch (e) { /* already closed: no handle remains to release */ } }
            return;
          }
          settled = true;
          if (timer !== null) clearTimeout(timer);
          if (db) {
            dbHandle = db;
            db.onclose = () => dropDb(db);
            db.onversionchange = () => {
              try { db.close(); } catch (e) { /* another lifecycle path closed it first */ }
              if (dbHandle === db) dbHandle = null;
              dbPromise = null;
              onVersionChange();   // the library forgets its read and goes dead
            };
          }
          res(db || null);
        };
        try {
          if (typeof indexedDB === "undefined" || !indexedDB) { finish(null); return; }
          r = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (e) { finish(null); return; }
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
        };
        r.onsuccess = () => finish(r.result);
        r.onerror = () => finish(null);
        // onblocked fires when another tab holds an older version open, and Safari
        // has shipped builds where open() simply never settles. Either way the
        // menu must not wait on it — resolve null and degrade.
        r.onblocked = () => finish(null);
        timer = setTimeout(() => finish(null), OPEN_MS);
      }).then((db) => {
        onOpen(!!db);
        // NEVER CACHE A FAILURE. The likeliest cause is a slow open, not absent
        // storage, and caching the null meant one unlucky boot disabled uploads
        // until the page was reloaded — with the panel insisting the browser
        // could not store files while it perfectly well could.
        if (!db) dbPromise = null;
        return db;
      });
      return dbPromise;
    }

    // iOS drops the connection behind a suspended page, often with no close
    // event: a throwing transaction() (InvalidStateError) or an UnknownError
    // abort is the only sign. The library on disk is intact and loaded tracks
    // keep playing, so only the handle is forgotten; the operation that found it
    // dead runs once more on a fresh connection.
    function dropDb(db) {
      if (dbHandle !== db) return;
      dbHandle = null; dbPromise = null;
      try { db.close(); } catch (e) { /* already closed */ }
      if (typeof onClose === "function") onClose();
    }
    function withDb(run, again) {
      return openDb().then((db) => new Promise((res, rej) => {
        if (!db) { rej(new Error("unavailable")); return; }
        const fail = (e) => {
          if (!connectionLost(e)) { rej(e); return; }
          dropDb(db);
          if (again) rej(e); else res(withDb(run, true));
        };
        try { run(db, res, fail); } catch (e) { fail(e); }
      }));
    }

    // One transaction per call. Resolves on `oncomplete`, not on the request's
    // success: a quota failure surfaces when the transaction tries to commit, and
    // reading the id early would let us report a write that never landed.
    function write(fn) {
      return withDb((db, res, fail) => {
        const t = db.transaction(STORE, "readwrite");
        let out;
        const r = fn(t.objectStore(STORE));
        if (r) r.onsuccess = () => { out = r.result; };
        t.oncomplete = () => res(out);
        // A request error bubbles before abort. Retrying on both would add the same track twice.
        t.onabort = () => fail(t.error || (r && r.error) || new Error("write failed"));
      });
    }

    function readAll() {
      return withDb((db, res, fail) => {
        const r = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
        r.onsuccess = () => res(r.result || []);
        r.onerror = () => fail(r.error || new Error("read failed"));
      });
    }

    return { openDb, write, readAll };
  }

  return { connectionLost, create };
})();
