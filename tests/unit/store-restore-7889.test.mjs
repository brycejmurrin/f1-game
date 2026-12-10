// #7889 (batch #7761 rows 2-5, 7): the durable-mirror restore and the write
// paths of js/core/store.js. A restore that loses localStorage mid-loop still
// announces what it already wrote; a throwing IndexedDB executor resolves
// false and keeps its batch; a tombstone for an absent key is a no-op; an
// unserialisable value is refused without a retry record; and a foreign write
// that replaces a refused value warns instead of dropping it silently.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const src = (file) => fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const tick = () => new Promise((r) => setImmediate(r));

// A small IndexedDB stand-in: one object store, requests answer on a
// microtask, readwrite commits on the next macrotask. `throwNext(n)` makes
// the next n objectStore() calls throw, as an ended transaction does.
function database(rows = []) {
  const kv = new Map(rows.map((r) => [r.k, r]));
  let throws = 0;
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {}, close() {},
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const staged = new Map(kv);
      let open = 0;
      const settle = () => { if (open === 0) setImmediate(() => { for (const k of [...kv.keys()]) if (!staged.has(k)) kv.delete(k); for (const [k, v] of staged) kv.set(k, v); if (tx.oncomplete) tx.oncomplete(); }); };
      const request = (fn) => {
        const r = { onsuccess: null, onerror: null }; open++;
        queueMicrotask(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); open--; settle(); });
        return r;
      };
      tx.objectStore = () => {
        if (throws > 0) { throws--; throw Object.assign(new Error("transaction finished"), { name: "TransactionInactiveError" }); }
        return {
          get: (k) => request(() => staged.get(k)),
          getAll: () => request(() => [...staged.values()]),
          put: (r) => request(() => { staged.set(r.k, structuredClone(r)); }),
          delete: (k) => request(() => { staged.delete(k); }),
        };
      };
      return tx;
    },
  };
  return {
    kv, throwNext(n = 1) { throws = n; },
    open() { const r = { result: db }; queueMicrotask(() => { if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }); return r; },
  };
}

function boot({ idb = database(), initial = [], readThrows = () => false } = {}) {
  const disk = new Map(initial), warns = [];
  let blocked = false;
  const storage = {
    get length() { return disk.size; }, key: (i) => [...disk.keys()][i],
    getItem(k) { if (readThrows(k)) throw Object.assign(new Error("denied"), { name: "SecurityError" }); return disk.get(k) ?? null; },
    setItem(k, v) { if (blocked) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); disk.set(k, String(v)); },
    removeItem: (k) => disk.delete(k),
  };
  const c = vm.createContext({ console, setTimeout, clearTimeout, Promise, indexedDB: idb, localStorage: storage,
    Log: { info() {}, warn(_, m) { warns.push(m); } }, Teams: { LIST: [] }, window: { addEventListener() {} } });
  seedSaveMigrate(c);
  vm.runInContext(src("js/core/save-schema-registry.js"), c, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(src("js/core/store.js") + ";globalThis.store=GameStore.store", c, { filename: absSrc("js/core/store.js") });
  const events = [];
  c.store.subscribe((e) => events.push(e));
  return { store: c.store, disk, storage, idb, warns, events, block: (on) => { blocked = on; } };
}

test("store restore: localStorage that throws mid-loop still notifies the rows already restored", async () => {
  const idb = database([
    { k: "apex26.setup.a", v: '{"n":1}', lsOk: true, baseline: null },
    { k: "apex26.setup.b", v: '{"n":2}', lsOk: true, baseline: null },
  ]);
  const h = boot({ idb, readThrows: (k) => k === "apex26.setup.b" });
  assert.equal(await h.store.mirror.ready, 1);
  assert.equal(h.disk.get("apex26.setup.a"), '{"n":1}');
  assert.equal(h.store.get("setup.a").n, 1);
  assert.deepEqual(h.events.filter((e) => e.restored && !e.restoredBatch).map((e) => e.key), ["setup.a"]);
  assert.ok(h.events.some((e) => e.restoredBatch), "the batch event still fires");
  assert.equal(h.store.mirror.inventoryKnown, false, "a cut-short scan does not claim the full inventory");
  assert.equal(h.store.mirror.settled, true);
});

test("store mirror: an IndexedDB executor that throws resolves false, counts the failure and keeps the batch", async () => {
  const idb = database();
  const h = boot({ idb }); await h.store.mirror.ready;
  h.block(true); h.store.write("setup.ferrari", { n: 7 }); h.block(false);
  idb.throwNext(1);
  assert.equal(await h.store.mirrorFlush(false), false);
  assert.equal(h.store.mirror.failed, 1);
  assert.equal(h.store.mirror.pending, 1, "the batch is merged back for the next flush");
  assert.equal(await h.store.mirrorFlush(false), true);
  assert.equal(JSON.parse(idb.kv.get("apex26.setup.ferrari").v).n, 7);
});

test("store restore: a tombstone whose key is absent is a no-op across two boots", async () => {
  const idb = database([{ k: "apex26.setup.gone", v: null, lsOk: true, baseline: null }]);
  for (let i = 0; i < 2; i++) {
    const h = boot({ idb });
    assert.equal(await h.store.mirror.ready, 0, "boot " + (i + 1) + " restores nothing");
    assert.equal(h.store.mirror.restored, 0);
    assert.equal(h.events.filter((e) => e.restored).length, 0, "boot " + (i + 1) + " announces nothing");
    assert.equal(h.disk.has("apex26.setup.gone"), false);
    await h.store.mirrorFlush();
  }
  assert.equal(idb.kv.get("apex26.setup.gone").v, null, "the tombstone itself is kept");
});

test("store write: an unserialisable value is refused and never queued for SAVE RETRY", async () => {
  const h = boot(); await h.store.mirror.ready;
  const cyclic = {}; cyclic.self = cyclic;
  for (const v of [cyclic, 10n, () => 1]) {
    const r = h.store.write("settings.weird", v);
    assert.equal(r.ok, false);
    assert.equal(r.durable, false);
  }
  assert.equal(h.store.writeFailed(), null);
  assert.deepEqual(Array.from(h.store.failedKeys()), []);
  assert.equal(h.store.retryFailed().retried, 0);
  assert.equal(h.disk.has("apex26.settings.weird"), false);
});

test("store foreign write: replacing a refused value warns and notifies lost:true", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.block(true); h.store.write("setup.ferrari", { n: 1 }); h.block(false);
  h.disk.set("apex26.setup.ferrari", '{"n":2}');
  h.store.onForeignWrite({ key: "apex26.setup.ferrari", storageArea: h.storage });
  const ev = h.events.find((e) => e.foreign && e.key === "setup.ferrari");
  assert.equal(ev.lost, true);
  assert.ok(h.warns.some((m) => /apex26\.setup\.ferrari/.test(m) && /another tab/.test(m)), "the drop is logged");
  assert.equal(h.store.get("setup.ferrari").n, 2);
  // An ordinary foreign write (nothing refused here) carries no lost flag.
  h.disk.set("apex26.setup.other", '{"n":3}');
  h.store.onForeignWrite({ key: "apex26.setup.other", storageArea: h.storage });
  assert.equal(h.events.find((e) => e.key === "setup.other").lost, undefined);
  await tick();
});

// #10317 M3: a quota-refused career write is mirrored to IndexedDB and restored at the
// next boot, so the save warning must not say the progress is lost once the mirror
// has committed it. store.refusedMirrored() answers that; select-screen's
// saveWarningText() turns it into the banner's words.
// One object store; requests answer on a microtask, a readwrite commits on the next
// macrotask, or aborts when `fail` is set (a mirror that cannot write either).
function quotaDatabase() {
  const kv = new Map();
  const state = { fail: false };
  const db = {
    objectStoreNames: { contains: () => true }, createObjectStore() {}, close() {},
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const staged = new Map(kv);
      let open = 0;
      const settle = () => { if (open === 0) setImmediate(() => {
        if (state.fail) { if (tx.onabort) tx.onabort({ target: { error: { name: "QuotaExceededError" } } }); return; }
        kv.clear(); for (const [k, v] of staged) kv.set(k, v); if (tx.oncomplete) tx.oncomplete();
      }); };
      const request = (fn) => {
        const r = { onsuccess: null, onerror: null }; open++;
        queueMicrotask(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); open--; settle(); });
        return r;
      };
      tx.objectStore = () => ({
        get: (k) => request(() => staged.get(k)),
        getAll: () => request(() => [...staged.values()]),
        put: (r) => request(() => { staged.set(r.k, structuredClone(r)); }),
        delete: (k) => request(() => { staged.delete(k); }),
      });
      return tx;
    },
  };
  return { kv, state, open() { const r = { result: db }; queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); }); return r; } };
}

function quotaBoot(idb) {
  const disk = new Map();
  let blocked = false;
  const storage = {
    get length() { return disk.size; }, key: (i) => [...disk.keys()][i],
    getItem: (k) => disk.get(k) ?? null,
    setItem(k, v) { if (blocked) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); disk.set(k, String(v)); },
    removeItem: (k) => disk.delete(k),
  };
  const c = vm.createContext({ console, setTimeout, clearTimeout, Promise, indexedDB: idb, localStorage: storage,
    Log: { info() {}, warn() {} }, Teams: { LIST: [] }, window: { addEventListener() {} } });
  seedSaveMigrate(c);
  vm.runInContext(src("js/core/save-schema-registry.js"), c, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(src("js/core/store.js") + ";globalThis.store=GameStore.store", c, { filename: absSrc("js/core/store.js") });
  return { store: c.store, disk, block: (on) => { blocked = on; } };
}

// The REAL wording function, cut from js/ui/select-screen.js.
const saveWarningText = (() => {
  const sel = src("js/ui/select-screen.js");
  const body = sel.slice(sel.indexOf("const saveWarningText ="), sel.indexOf("let warnReason = null;"));
  return vm.runInContext(body + ";saveWarningText", vm.createContext({}), { filename: absSrc("js/ui/select-screen.js") });
})();

test("quota notice: a refused career write the mirror committed reads as kept, not lost", async () => {
  const idb = quotaDatabase(), h = quotaBoot(idb);
  await h.store.mirror.ready;
  let commits = 0;
  h.store.onMirrorCommit(() => commits++);
  h.block(true);
  const r = h.store.write("career.driver.0", { money: 77 });
  assert.equal(r.durable, false, "localStorage refused the write");
  assert.equal(h.store.refusedMirrored(), false, "nothing is committed yet: the warning starts as lost");
  await h.store.mirrorFlush(); await tick();
  assert.equal(JSON.parse(idb.kv.get("apex26.career.driver.0").v).money, 77);
  assert.equal(commits, 1, "the banner hears the commit");
  assert.equal(h.store.refusedMirrored(), true);
  const text = saveWarningText("QuotaExceededError", h.store.refusedMirrored());
  assert.equal(text, "Storage is full, but your latest progress was copied to this device's backup; the game tries to restore it the next time it opens (QuotaExceededError).",
    "#10468 M3: the restore can skip a row, so the copy is promised, not the restore");
  // A later refused key that the mirror does not cover turns it back to lost.
  h.store.write("career.driver.0", { money: 78 });
  assert.equal(h.store.refusedMirrored(), false, "a newer refused value is not committed yet");
});

test("quota notice: when the mirror write also fails, the current loss warning stays", async () => {
  const idb = quotaDatabase(), h = quotaBoot(idb);
  await h.store.mirror.ready;
  let commits = 0;
  h.store.onMirrorCommit(() => commits++);
  h.block(true); idb.state.fail = true;
  h.store.write("career.driver.0", { money: 77 });
  assert.equal(await h.store.mirrorFlush(false), false, "the mirror transaction aborted");
  assert.equal(commits, 0);
  assert.equal(h.store.refusedMirrored(), false);
  assert.equal(saveWarningText("QuotaExceededError", h.store.refusedMirrored()),
    "Progress will be lost when this page closes or reloads (QuotaExceededError).");
});

test("quota notice: a refused key outside the mirror (settings) keeps the loss warning", async () => {
  const idb = quotaDatabase(), h = quotaBoot(idb);
  await h.store.mirror.ready;
  h.block(true);
  h.store.write("career.driver.0", { money: 1 });
  h.store.write("volume", 0.4);
  await h.store.mirrorFlush(); await tick();
  assert.equal(h.store.mirrorPolicy.includes("volume"), false, "the test key is really unmirrored");
  assert.equal(h.store.refusedMirrored(), false, "one unmirrored refused key means progress can still be lost");
});
