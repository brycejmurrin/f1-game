/* store-cross-tab.test.mjs — GameStore must not answer from a cache the disk
 * has moved on from.
 *
 * THE BUG THIS GUARDS (docs/notes/ARCHITECTURE-REVIEW.md §8). `store._cache` exists so
 * the render loop never calls getItem/JSON.parse; it is filled on first read and
 * never invalidated. So with two tabs open: tab A reads `career`, tab B plays and
 * saves, tab A still answers every get("career") from memory, and tab A's next
 * set() writes its stale object straight over B's. Neither tab reports anything
 * — the player finishes a season in one window and finds it gone in the other.
 *
 * The fix is deliberately NOT a merge (two divergent career saves have no
 * defined join): on a foreign write, forget the cached key so the next read goes
 * to disk, and bump `rev` so memoised derivations re-run. That is the same
 * contract set() already offers, applied to a write this document did not make.
 *
 * A VM suite because store.js is pure data + localStorage with no DOM: the
 * sandbox supplies a localStorage and a window whose addEventListener records
 * the handler, so "the module arms itself at load" is itself an assertion.
 *
 * Run: node --test tests/unit/store-cross-tab.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";

const SRC = readFileSync(join(ROOT, "js/core/store.js"), "utf8");

/** Load store.js over a fake localStorage + window, returning the pieces a test
 *  needs: the module's `store`, the disk behind it, and the `storage` handler it
 *  installed (null if it installed none — which is itself a failure). */
function load(writeError = null) {
  const disk = new Map();
  let failWith = writeError;   // fail(null) lets the next write through (the quota freed up)
  const listeners = new Map();
  const sandbox = {
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      setItem: (k, v) => {
        if (failWith) { const e = new Error("blocked"); e.name = failWith; throw e; }
        disk.set(k, String(v));
      },
      removeItem: (k) => { disk.delete(k); },
    },
    // store.js logs through Log; SaveMigrate reads Teams only when migration runs.
    Log: { warn() {}, info() {} },
    Teams: { LIST: [] },
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = (type, fn) => { listeners.set(type, fn); };
  const ctx = vm.createContext(sandbox);
  seedSaveMigrate(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  const GameStore = vm.runInContext("GameStore", ctx);
  return { store: GameStore.store, GameStore, disk, sandbox, ctx, fail: (name) => { failWith = name; },
    onStorage: listeners.get("storage") || null };
}

function writeCounter(store) {
  let n = 0;
  for (const m of ["set", "write", "rawSet", "rawDel"]) {
    if (typeof store[m] !== "function") continue;
    const orig = store[m].bind(store);
    store[m] = (...args) => { n++; return orig(...args); };
  }
  return { reset() { n = 0; }, get count() { return n; } };
}

function runUiModule(h, file, globalName, prime) {
  prime(h.sandbox);
  const src = readFileSync(join(ROOT, file), "utf8").replace(/^const\b/gm, "var");
  vm.runInContext(src, h.ctx, { filename: absSrc(file) });
  return vm.runInContext(globalName, h.ctx);
}

test("durable-only refusal preserves prior pending session ownership for retry", () => {
  const h = load();
  const original = { money: 100 }, pending = { money: 150 };
  h.store.write("career.driver.0", original);
  h.fail("QuotaExceededError");
  h.store.write("career.driver.0", pending);
  const revision = h.store.rev, failed = JSON.stringify(h.store.failedKeys());
  const changes = [];
  h.store.subscribe(change => changes.push(change));
  const refused = h.store.write("career.driver.0", { money: 0 }, { requireDurable: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.durable, false);
  assert.equal(h.store.get("career.driver.0"), pending);
  assert.equal(h.store.rev, revision);
  assert.equal(JSON.stringify(h.store.failedKeys()), failed);
  assert.deepEqual(changes, []);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).money, 100);
  h.fail(null);
  assert.equal(h.store.retryFailed().durable, true);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).money, 150);
});

test("durable-only serialization refusals never replace prior cache or enqueue invalid retries", () => {
  const h = load(), original = { money: 100 }, cyclic = {};
  cyclic.self = cyclic;
  h.store.write("career.driver.0", original);
  const revision = h.store.rev, raw = h.disk.get("apex26.career.driver.0");
  for (const value of [() => {}, Symbol("unsupported"), 1n, cyclic]) {
    assert.equal(h.store.write("career.driver.0", value, { requireDurable: true }).ok, false);
    assert.equal(h.store.get("career.driver.0"), original);
    assert.equal(h.store.rev, revision);
    assert.equal(h.store.failedKeys().length, 0);
    assert.equal(h.disk.get("apex26.career.driver.0"), raw);
  }
});

test("write reports session success separately from reload durability", () => {
  const { store } = load("QuotaExceededError");
  const changes = [];
  store.subscribe((change) => changes.push(change));
  const result = store.write("career.driver.0", { money: 900 });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    ok: true, durable: false, reason: "QuotaExceededError",
  });
  assert.equal(store.get("career.driver.0", null).money, 900,
    "a failed disk write must still preserve the live session");
  assert.equal(changes.at(-1).durable, false,
    "the UI observer must receive the durability failure");
});

/** What the browser hands a `storage` listener for a foreign write. */
const evt = (key, newValue) => ({ key, newValue, storageArea: null });

test("the module arms its own storage listener at load", () => {
  const { onStorage } = load();
  assert.equal(typeof onStorage, "function",
    "store.js must install the listener itself — nothing calls an init() on this module, " +
    "so a listener that waits to be wired is a listener nobody wires");
});

test("without the listener the cache lies — the setup this suite is about", () => {
  const { store, disk } = load();
  disk.set("apex26.career", JSON.stringify({ money: 100 }));
  assert.equal(store.get("career", null).money, 100);   // first read fills the cache
  disk.set("apex26.career", JSON.stringify({ money: 900 }));   // "the other tab saved"
  assert.equal(store.get("career", null).money, 100,
    "the cache is supposed to hold — that is why the foreign write has to invalidate it");
});

test("a foreign write to an apex26. key drops exactly that key and the next read is fresh", () => {
  const { store, disk, onStorage } = load();
  disk.set("apex26.career", JSON.stringify({ money: 100 }));
  disk.set("apex26.track", JSON.stringify(4));
  assert.equal(store.get("career", null).money, 100);
  assert.equal(store.get("track", -1), 4);

  disk.set("apex26.career", JSON.stringify({ money: 900 }));
  onStorage(evt("apex26.career", JSON.stringify({ money: 900 })));

  assert.equal(store.get("career", null).money, 900, "the changed key must re-read from disk");
  // The untouched key stays cached — invalidating everything on every foreign
  // write would put getItem/JSON.parse back in the render loop, which is the
  // cost _cache exists to avoid.
  disk.set("apex26.track", JSON.stringify(11));
  assert.equal(store.get("track", -1), 4, "an unrelated key must NOT be dropped");
});

test("rev bumps on a foreign write, so memoised derivations re-run", () => {
  const { store, onStorage } = load();
  const before = store.rev;
  onStorage(evt("apex26.career", "{}"));
  assert.ok(store.rev > before, "rev is the invalidation signal set() already publishes");
});

test("keyRevision changes only for the key that moved", () => {
  const { store, onStorage } = load();
  const career0 = store.keyRevision("career.driver.0");
  const track0 = store.keyRevision("track");
  onStorage(evt("apex26.career.driver.0", "{}"));
  assert.notEqual(store.keyRevision("career.driver.0"), career0);
  assert.equal(store.keyRevision("track"), track0);
  store.set("track", 4);
  assert.notEqual(store.keyRevision("track"), track0, "local writes move the generation too");
});

test("subscribers receive named foreign changes and can unsubscribe", () => {
  const { store, onStorage } = load();
  const seen = [];
  const off = store.subscribe((change) => seen.push(change.key));
  onStorage(evt("apex26.seasonCfg", "{}"));
  off();
  onStorage(evt("apex26.track", "1"));
  assert.deepEqual(seen, ["seasonCfg"]);
});

test("a foreign clear() drops the whole cache", () => {
  const { store, disk, onStorage } = load();
  disk.set("apex26.career", JSON.stringify({ money: 100 }));
  disk.set("apex26.track", JSON.stringify(4));
  assert.equal(store.get("career", null).money, 100);
  assert.equal(store.get("track", -1), 4);

  disk.clear();
  onStorage(evt(null, null));   // storage.clear() in another tab: key === null

  assert.equal(store.get("career", "gone"), "gone");
  assert.equal(store.get("track", -1), -1);
});

test("a foreign write to someone else's key is ignored entirely", () => {
  const { store, onStorage } = load();
  const before = store.rev;
  for (const k of ["theme", "otherapp.career", "apex27.career", ""]) {
    assert.equal(store.onForeignWrite(evt(k, "x")), false, `${k} is not ours`);
  }
  assert.equal(store.rev, before, "a foreign key must not invalidate anything");
  assert.equal(store.onForeignWrite(null), false, "a missing event is inert, not a throw");
  onStorage(evt("theme", "dark"));   // through the installed handler too
  assert.equal(store.rev, before);
});

test("a write this tab made still wins its own cache — no self-invalidation loop", () => {
  const { store, disk, onStorage } = load();
  const foreign0 = store.foreign;
  store.set("track", 7);
  assert.equal(disk.get("apex26.track"), "7");
  assert.equal(store.get("track", -1), 7);
  // The disk moves behind the cache with NO event: only a `storage` event may
  // invalidate, so a get() that re-reads disk (a self-invalidating cache) shows 9.
  disk.set("apex26.track", "9");
  assert.equal(store.get("track", -1), 7, "set() must leave the key served from the cache");
  // A foreign write to ANOTHER apex26 key must not drop this key's cache.
  onStorage(evt("apex26.career", JSON.stringify({ money: 1 })));
  assert.equal(store.get("track", -1), 7, "an unrelated foreign write keeps the cached key");
  assert.equal(store.foreign, foreign0 + 1, "…while still counting as one foreign write");
  // The same event for THIS key is the real invalidation: the next read hits disk.
  onStorage(evt("apex26.track", "9"));
  assert.equal(store.get("track", -1), 9);
});


/* ── the durable mirror (IndexedDB) ──────────────────────────────────────────
 * Same module, second store: every apex26.career* / apex26.season* write is
 * also queued into an IndexedDB object store, and at boot a key localStorage
 * LACKS that the mirror holds comes back. The fake below is the smallest IDB
 * that answers open / transaction / put / delete / getAll with the async
 * callback shape the module drives; requests settle on a microtask and the
 * transaction's oncomplete on a macrotask, like the real thing. */
function fakeIndexedDb(seed = []) {
  const rows = new Map(seed.map(([k, v]) => [k, v]));
  const lsOk = new Map(seed.filter((e) => e.length > 2).map(([k, , ok]) => [k, ok]));   // [k, v, lsOk]
  const baseline = new Map(seed.filter((e) => e.length > 3).map(([k, , , v]) => [k, v]));
  const rowAt = (k) => ({ k, v: rows.get(k), lsOk: lsOk.get(k), ...(baseline.has(k) ? { baseline: baseline.get(k) } : {}) });
  let writeFailures = 0;
  let writeHolds = 0;
  let writeTransactions = 0;
  let opens = 0;
  let getAllCalls = 0;
  let getCalls = 0;
  const heldWrites = [];
  const request = (result) => {
    const r = { result, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); });
    return r;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction(_name, mode) {
      const fail = mode === "readwrite" && writeFailures > 0;
      if (fail) writeFailures--;
      if (mode === "readwrite") writeTransactions++;
      const writes = [];
      const t = { error: null, oncomplete: null, onerror: null, onabort: null };
      t.objectStore = () => ({
        put(row) { writes.push(() => { rows.set(row.k, row.v); lsOk.set(row.k, row.lsOk); if (Object.hasOwn(row, "baseline")) baseline.set(row.k, row.baseline); else baseline.delete(row.k); }); return request(row.k); },
        delete(k) { writes.push(() => { rows.delete(k); lsOk.delete(k); baseline.delete(k); }); return request(undefined); },
        get(k) { getCalls++; return request(rows.has(k) ? rowAt(k) : undefined); },
        getAll() { getAllCalls++; return request(Array.from(rows.keys(), rowAt)); },
      });
      const settle = () => {
        if (fail) { if (t.onabort) t.onabort(); }
        else {
          writes.forEach((write) => write());
          if (t.oncomplete) t.oncomplete();
        }
      };
      if (mode === "readwrite" && writeHolds > 0) {
        writeHolds--;
        heldWrites.push(settle);
      } else setTimeout(settle, 0);
      return t;
    },
  };
  return {
    rows, lsOk, baseline,
    failNextWrite() { writeFailures++; },
    holdNextWrite() { writeHolds++; },
    releaseNextWrite() { const settle = heldWrites.shift(); if (settle) settle(); },
    get heldWrites() { return heldWrites.length; },
    get writeTransactions() { return writeTransactions; },
    get opens() { return opens; },
    get getAllCalls() { return getAllCalls; },
    get getCalls() { return getCalls; },
    db,
    open() {
      opens++;
      const r = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => { if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); });
      return r;
    },
  };
}

function loadMirrored({ seed = [], disk = new Map(), writeError = null, quota = null, idb = fakeIndexedDb(seed), clock = null } = {}) {
  const windowListeners = new Map(), documentListeners = new Map();
  const document = { visibilityState: "visible", addEventListener(type, fn) { documentListeners.set(type, fn); } };
  const sandbox = {
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console, Promise,
    setTimeout: clock ? clock.setTimeout : setTimeout,
    clearTimeout: clock ? clock.clearTimeout : clearTimeout,
    queueMicrotask,
    indexedDB: idb,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      setItem: (k, v) => {
        const err = writeError || (quota && quota.on ? "QuotaExceededError" : null);
        if (err) { const e = new Error("blocked"); e.name = err; throw e; }
        disk.set(k, String(v));
      },
      removeItem: (k) => { disk.delete(k); },
    },
    Log: { warn() {}, info() {} },
    window: { addEventListener(type, fn) { windowListeners.set(type, fn); } },
    document,
    Teams: { LIST: [] },
  };
  const ctx = vm.createContext(sandbox);
  seedSaveMigrate(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  return { store: vm.runInContext("GameStore", ctx).store, disk, idb, ctx,
    visibility(state) { document.visibilityState = state; documentListeners.get("visibilitychange")?.(); },
    pagehide() { windowListeners.get("pagehide")?.(); } };
}

test("a career-only mirror flush reads its own key and leaves authored totals", async () => {
  const paint = JSON.stringify({ paint: "x".repeat(32) });
  const seed = [0, 1, 2].map((i) => [`apex26.livery.custom.car${i}`, paint, true]);
  const disk = new Map(seed.map(([k, v]) => [k, v]));
  const idb = fakeIndexedDb(seed);
  const { store } = loadMirrored({ seed, disk, idb });
  await store.mirror.ready;
  const bytes = store.mirror.authoredBytes, keys = store.mirror.authoredKeys;
  assert.equal(keys, 3, "restore counted the seeded liveries");
  assert.ok(bytes > 0);
  const scans = idb.getAllCalls, reads = idb.getCalls;
  store.write("career.driver.0", { money: 7 });
  assert.equal(store.get("career.driver.0").money, 7, "write stays synchronous");
  await store.mirrorFlush();
  assert.equal(idb.getAllCalls, scans, "a career flush must not getAll the mirror");
  assert.equal(idb.getCalls, reads + 1, "the flush reads the one career key");
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 7);
  assert.equal(idb.lsOk.get("apex26.career.driver.0"), true);
  assert.equal(store.mirror.authoredBytes, bytes, "authored totals stay at the last full scan");
  assert.equal(store.mirror.authoredKeys, keys);
  // The stale-tab guard still sees the previous row via get(), with liveries present.
  idb.rows.set("apex26.career.driver.0", JSON.stringify({ money: 9 }));
  idb.lsOk.set("apex26.career.driver.0", false);
  store.write("career.driver.0", { money: 1 });
  await store.mirrorFlush();
  assert.equal(idb.getAllCalls, scans, "the refused-row guard does not scan authored rows");
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 9);
  assert.equal(idb.lsOk.get("apex26.career.driver.0"), false);
});

test("an authored mirror flush still scans every row and refreshes the totals", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  const scans = idb.getAllCalls;
  assert.equal(store.mirror.authoredKeys, 0);
  store.write("career.driver.0", { money: 1 });
  store.write("livery.custom.car0", { paint: "red" });
  await store.mirrorFlush();
  assert.equal(idb.getAllCalls, scans + 1, "a batch that contains an authored key still getAlls");
  assert.equal(store.mirror.authoredKeys, 1);
  assert.ok(store.mirror.authoredBytes > 0);
  assert.equal(JSON.parse(idb.rows.get("apex26.livery.custom.car0")).paint, "red");
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 1);
});

test("career and season writes are mirrored into IndexedDB; other keys are not", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  store.set("career.driver.0", { money: 100 });
  store.set("season", { round: 3 });
  store.set("seasonCfg", { drop: 2 });
  store.set("careerSlot", "driver:0");
  store.set("musicSource", "all");           // a preference: localStorage only
  assert.equal(store.mirror.pending, 4, "the burst is queued, not written per call");
  await store.mirrorFlush();
  assert.deepEqual(Array.from(idb.rows.keys()).sort(),
    ["apex26.career.driver.0", "apex26.careerSlot", "apex26.season", "apex26.seasonCfg"]);
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 100);
  assert.equal(store.mirror.flushed, 4);
  store.set("career.driver.0", null);        // deleteSlot() writes null
  await store.mirrorFlush();
  assert.equal(idb.rows.has("apex26.career.driver.0"), false, "a deleted slot leaves the mirror too");
});

test("a quota-refused save still reaches the mirror", async () => {
  const { store, idb } = loadMirrored({ writeError: "QuotaExceededError" });
  await store.mirror.ready;
  const r = store.write("career.myteam.1", { money: 7 });
  assert.equal(r.durable, false);
  await store.mirrorFlush();
  assert.equal(JSON.parse(idb.rows.get("apex26.career.myteam.1")).money, 7,
    "the write localStorage refused is exactly the one the mirror exists for");
});

test("at boot the mirror restores only what localStorage lacks, and announces it", async () => {
  const disk = new Map([["apex26.career.driver.0", JSON.stringify({ money: 999 })]]);
  const { store } = loadMirrored({
    disk,
    seed: [
      ["apex26.career.driver.0", JSON.stringify({ money: 1 })],     // disk has a newer one: left alone
      ["apex26.career.myteam.0", JSON.stringify({ money: 55 })],    // evicted from localStorage: restored
      ["apex26.season", JSON.stringify({ round: 9 })],
      ["apex26.musicSource", JSON.stringify("all")],                // not a mirrored key: ignored
    ],
  });
  assert.equal(store.get("career.myteam.0", null), null, "the synchronous first read predates the restore");
  const changes = [];
  store.subscribe((c) => changes.push(c));
  const n = await store.mirror.ready;
  assert.equal(n, 2);
  assert.equal(store.get("career.driver.0").money, 999, "the disk's copy wins over the mirror's");
  assert.equal(store.get("career.myteam.0").money, 55, "the cached miss was dropped so the restore is read");
  assert.equal(store.get("season").round, 9);
  assert.equal(disk.has("apex26.musicSource"), false);
  const keyChanges = changes.filter((c) => !c.restoredBatch);
  assert.deepEqual(keyChanges.map((c) => c.key).sort(), ["career.myteam.0", "season"]);
  assert.ok(changes.every((c) => c.foreign && c.restored), "announced like a second tab's write, flagged restored");
  const batch = changes.find((c) => c.restoredBatch);
  assert.deepEqual(Array.from(batch.keys).sort(), ["career.myteam.0", "season"],
    "owners get one coherent notification after every restored row is on disk");
  assert.equal(store.mirror.restored, 2);
});

test("a failed mirror transaction retains its batch and a later flush retries it", async () => {
  const { store, idb } = loadMirrored({ writeError: "QuotaExceededError" });
  await store.mirror.ready;
  idb.failNextWrite();
  store.write("career.driver.0", { money: 321 });

  assert.equal(await store.mirrorFlush(), false);
  assert.equal(store.mirror.pending, 1, "an aborted transaction must remain pending");
  assert.equal(idb.rows.has("apex26.career.driver.0"), false);

  assert.equal(await store.mirrorFlush(), true, "the retained batch is retryable");
  assert.equal(store.mirror.pending, 0);
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 321);
});

test("a failed mirror batch never replaces a newer pending value for the same key", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  idb.failNextWrite();
  store.set("season", { round: 1 });
  const failed = store.mirrorFlush();
  store.set("season", { round: 2 });
  assert.equal(await failed, false);

  assert.equal(await store.mirrorFlush(), true);
  assert.equal(JSON.parse(idb.rows.get("apex26.season")).round, 2,
    "the write queued during the failed transaction is the one that survives");
});

test("overlapping mirror flushes serialize so an older value cannot commit last", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  idb.holdNextWrite();
  store.set("season", { round: 1 });
  const older = store.mirrorFlush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(idb.heldWrites, 1, "the older transaction is in flight");

  store.set("season", { round: 2 });
  const newer = store.mirrorFlush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(idb.writeTransactions, 1,
    "the newer burst must wait instead of opening a competing transaction");

  idb.releaseNextWrite();
  assert.equal(await older, true);
  assert.equal(await newer, true);
  assert.equal(idb.writeTransactions, 2);
  assert.equal(JSON.parse(idb.rows.get("apex26.season")).round, 2,
    "transaction completion order cannot roll the durable mirror back");
});

test("a quota-refused save to an EXISTING slot wins at the next boot, over the stale disk copy and its re-save", async () => {
  // Bug hunt 2026-09-22: the slot existed (V1 on disk), the quota refused V2,
  // so the mirror held V2 with the disk still on V1. Boot read V1, Career.load()
  // re-saved it, and the flush overwrote V2 in the mirror — the one case the
  // mirror exists for, lost.
  const disk = new Map([["apex26.career.driver.0", JSON.stringify({ money: 1 })]]);
  const { store, idb } = loadMirrored({
    disk,
    seed: [["apex26.career.driver.0", JSON.stringify({ money: 2 }), false]],
  });
  assert.equal(store.get("career.driver.0").money, 1, "the synchronous boot read sees the stale disk copy");
  store.set("career.driver.0", store.get("career.driver.0"), { migration: true });   // Career.load() persists what it read
  await store.mirror.ready;
  assert.equal(store.get("career.driver.0").money, 2, "the refused (newer) save is restored");
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).money, 2, "…onto the disk, now that it fits");
  await store.mirrorFlush();
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 2, "the boot re-save did not overwrite the mirror");
  assert.equal(idb.lsOk.get("apex26.career.driver.0"), true, "and the row now agrees with the disk");
});

test("a peer tab cannot replace an lsOk:false mirror row with an older lsOk:true value", async () => {
  // BUGS.md B5: Tab A quota-refused V2 (mirror lsOk:false). Tab B never saw
  // storage, still holds V1, and a successful save queues lsOk:true with V1.
  // THIS tab never restored V2 (it booted before the refusal; the row appears
  // afterwards, written by the peer). A tab that DID restore it owns the key
  // and may supersede it — that is the next test's case, and the 2026-09-29
  // restore test's. Seeding the row at this tab's boot used to stand in for
  // the peer, which stopped being equivalent once restore marks ownership.
  const key = "apex26.career.driver.0";
  const v2 = JSON.stringify({ money: 2 });
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  idb.rows.set(key, v2);         // the peer's quota-refused save lands in the mirror
  idb.lsOk.set(key, false);
  store.write("career.driver.0", { money: 1 });   // disk accepts (no writeError)
  await store.mirrorFlush();
  assert.equal(JSON.parse(idb.rows.get(key)).money, 2,
    "older lsOk:true must not overwrite the quota-refused newer row");
  assert.equal(idb.lsOk.get(key), false);
});

test("the tab that wrote the quota-refused row can still supersede it (no rollback on reload)", async () => {
  // B5's guard refused EVERY later lsOk:true write, including this tab's own
  // newer saves once the disk had room again: the reload then restored the
  // refused row over them (money 4 -> 2).
  const key = "apex26.career.driver.0";
  const disk = new Map(), quota = { on: false };
  const { store, idb } = loadMirrored({ disk, quota });
  await store.mirror.ready;
  store.set("career.driver.0", { money: 1 });
  await store.mirrorFlush();
  quota.on = true;
  store.set("career.driver.0", { money: 2 });   // refused: the mirror row is the newest copy
  await store.mirrorFlush();
  assert.equal(idb.lsOk.get(key), false);
  quota.on = false;
  store.set("career.driver.0", { money: 3 });
  store.set("career.driver.0", { money: 4 });
  await store.mirrorFlush();
  assert.equal(JSON.parse(disk.get(key)).money, 4);
  assert.equal(JSON.parse(idb.rows.get(key)).money, 4, "this tab's newer save replaced its own refused row");
  assert.equal(idb.lsOk.get(key), true, "so a reload restores nothing over the disk");
});

test("a refused career mirror cannot roll back a newer primary saved before the mirror flush", async () => {
  for (const short of ["career.driver.0", "season"]) {
    const key = "apex26." + short, disk = new Map(), quota = { on: false };
    const h = loadMirrored({ disk, quota });
    await h.store.mirror.ready;
    h.store.set(short, { money: 100, round: 1 });
    await h.store.mirrorFlush();
    quota.on = true;
    h.store.set(short, { money: 200, round: 2 });
    await h.store.mirrorFlush();
    const refused = h.idb.rows.get(key), original = JSON.stringify({ money: 100, round: 1 });
    assert.equal(h.idb.baseline.get(key), original, "refused row records the bytes it failed against");
    quota.on = false;
    // The next primary save survives process death before its debounced mirror write.
    const newer = JSON.stringify({ money: 300, round: 3 });
    const next = loadMirrored({ disk: new Map([[key, newer]]), seed: [[key, refused, false, original]] });
    await next.store.mirror.ready;
    assert.equal(next.disk.get(key), newer);
    assert.equal(next.store.get(short).round, 3);
    assert.equal(next.store.mirror.restored, 0);
    const recover = loadMirrored({ disk: new Map([[key, original]]), seed: [[key, refused, false, original]] });
    await recover.store.mirror.ready;
    assert.equal(recover.store.get(short).round, 2, "a genuinely refused save still recovers its original baseline");
    await recover.store.mirrorFlush();
  }
});

test("repeated automatic migrations keep the pre-repair baseline for genuine refused-save recovery", async () => {
  const key = "apex26.career.driver.0", original = JSON.stringify({ money: 100 });
  const refused = JSON.stringify({ money: 200, round: 2 });
  const h = loadMirrored({ disk: new Map([[key, original]]), seed: [[key, refused, false, original]] });
  h.store.write("career.driver.0", { money: 100, repaired: 1 }, { migration: true });
  h.store.write("career.driver.0", { money: 100, repaired: 2 }, { migration: true });
  await h.store.mirror.ready;
  assert.equal(h.disk.get(key), refused);
  assert.equal(h.store.get("career.driver.0").round, 2);
  await h.store.mirrorFlush();
});

test("without indexedDB the mirror is inert and the store is unchanged", async () => {
  const { store } = load();
  assert.equal(store.mirror.supported, false);
  assert.equal(await store.mirror.ready, 0);
  store.set("career.driver.0", { money: 1 });
  assert.equal(store.mirror.pending, 0);
  assert.equal(await store.mirrorFlush(), false);
});


/* ── the time-trial board's CLASS cap ────────────────────────────────────────
 * ttBoardAdd caps ten laps per comparable class; nothing capped the classes.
 * A class key is a whole stringified car config (~550 chars, stored in every
 * entry), and career progression mints a new one every round, so one circuit's
 * board grew without bound until the quota refused the write and the SESSION
 * ONLY banner went up for good. The trap: the select screen reads board[0].t as
 * the circuit record, so eviction must never drop the class that holds it. */
test("the time-trial board caps classes but keeps the record and the class in use", () => {
  const { GameStore } = load();
  // The record, set long ago in a class never driven again.
  GameStore.ttBoardAdd("monza", { t: 80, ts: 1, context: "old-record" });
  for (let i = 0; i < 20; i++) GameStore.ttBoardAdd("monza", { t: 90 + i, ts: 100 + i, context: "cfg" + i });
  const b = GameStore.ttBoard("monza");
  const classes = new Set(b.map((e) => e.context));
  assert.equal(classes.size, 6, `class count is not capped: ${classes.size}`);
  assert.equal(b[0].t, 80, "the circuit record was evicted");
  assert.ok(classes.has("cfg19"), "the class just written was evicted");
  assert.ok(classes.has("cfg15") && !classes.has("cfg14"), "the rest are not the most recently driven");
  // A slow lap in a brand-new class is written even though it records nothing.
  const after = GameStore.ttBoardAdd("monza", { t: 200, ts: 999, context: "fresh" });
  assert.ok(after.some((e) => e.context === "fresh"), "the class in use lost its only lap");
  assert.equal(after[0].t, 80);
});


test("BLOCKED storage: a read that throws is remembered, not retried (and re-logged) every frame", () => {
  let logs = 0, touches = 0;
  const ctx = {
    Log: { info() { logs++; }, warn() { logs++; } }, setTimeout, clearTimeout,
    get localStorage() { touches++; const e = new Error("The operation is insecure."); e.name = "SecurityError"; throw e; },
  };
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/store.js"), "utf8") + ";this.GS=GameStore;", ctx, { filename: absSrc("js/core/store.js") });
  const s = ctx.GS.store; logs = 0; touches = 0;
  for (let i = 0; i < 600; i++) assert.equal(s.get("hudProfile", "standard"), "standard");
  assert.equal(touches, 1, "one storage access, then memory");
  assert.equal(logs, 1, "one log line, not one per frame");
});

test("BLOCKED storage: a raw read that throws is remembered, not retried (and re-logged) every frame", () => {
  // Twin of the JSON-lane test above. XROpts.xrInput() and PerfGov hit store.raw
  // every frame; before this guard a blocked getItem re-logged 60×/s on the raw
  // lane while get() was already quiet.
  let logs = 0, touches = 0;
  const ctx = {
    Log: { info() { logs++; }, warn() { logs++; } }, setTimeout, clearTimeout,
    get localStorage() { touches++; const e = new Error("The operation is insecure."); e.name = "SecurityError"; throw e; },
  };
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/store.js"), "utf8") + ";this.GS=GameStore;", ctx, { filename: absSrc("js/core/store.js") });
  const s = ctx.GS.store; logs = 0; touches = 0;
  for (let i = 0; i < 600; i++) assert.equal(s.raw("xrInput"), null);
  assert.equal(touches, 1, "one storage access, then memory");
  assert.equal(logs, 1, "one log line, not one per frame");
});

test("BLOCKED storage: a throwing global getter does not abort boot when IndexedDB exists", async () => {
  const idb = fakeIndexedDb([["apex26.career.driver.0", JSON.stringify({ money: 7 })]]);
  const ctx = {
    Log: { info() {}, warn() {} }, indexedDB: idb, setTimeout, clearTimeout,
  };
  vm.createContext(ctx);
  vm.runInContext('Object.defineProperty(globalThis, "localStorage", { get() { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); } });', ctx);
  assert.throws(() => vm.runInContext("typeof localStorage", ctx), { name: "SecurityError" },
    "the VM global must invoke the denied storage getter");
  seedSaveMigrate(ctx);
  assert.doesNotThrow(() => vm.runInContext(SRC + ";this.GS=GameStore;", ctx),
    "store.js must finish boot even when the global storage getter throws");
  assert.equal(await ctx.GS.store.mirror.ready, 0);
  assert.equal(ctx.GS.store.mirror.settled, true,
    "denied storage must settle recovery before career boot checks the mirror");
  assert.equal(idb.opens, 0, "restore cannot write into blocked localStorage");
  assert.equal(ctx.GS.store.get("career.driver.0", null), null,
    "the live store still answers defaults while storage is blocked");
});

test("BLOCKED IndexedDB getter preserves primary writes and observer notifications", async () => {
  const { store, disk, sandbox } = load();
  // Install inside the context: a getter on the external sandbox alone does
  // not reproduce the browser's throwing global identifier access.
  vm.runInContext('Object.defineProperty(globalThis, "indexedDB", { get() { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); } });', sandbox);
  assert.throws(() => vm.runInContext("typeof indexedDB", sandbox), { name: "SecurityError" });
  const changes = [];
  store.subscribe((change) => changes.push(change));
  for (const key of ["career.driver.0", "parts.team"]) {
    const result = store.write(key, { money: 9 });
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true, durable: true, reason: null });
    assert.equal(JSON.parse(disk.get("apex26." + key)).money, 9);
    assert.equal(store.get(key).money, 9);
    assert.equal(changes.at(-1).key, key);
    assert.equal(changes.at(-1).durable, true);
  }
  assert.equal(changes.length, 2);
  assert.equal(store.writeFailed(), null);
  assert.equal(await store.mirror.ready, 0);
  assert.equal(store.mirror.pending, 0);
});

test("a restored newer row that LANDED makes this session its owner: its later saves replace the row, no rollback next boot", async () => {
  // Bug hunt 2026-09-29: the restore wrote the quota-refused row back to disk
  // but did not mark this session as its owner, so the flush guard refused
  // every later save over the lsOk:false row — and the NEXT boot restored that
  // stale value over all of this session's progress, every boot after.
  const key = "apex26.career.driver.0";
  const disk = new Map([[key, JSON.stringify({ money: 1 })]]);
  const { store, idb } = loadMirrored({ disk, seed: [[key, JSON.stringify({ money: 2 }), false]] });
  await store.mirror.ready;
  assert.equal(store.get("career.driver.0").money, 2, "the refused save is restored onto the disk");
  store.set("career.driver.0", { money: 3 });   // the session plays on
  await store.mirrorFlush();
  assert.equal(JSON.parse(idb.rows.get(key)).money, 3, "this session's save replaced the row");
  assert.equal(idb.lsOk.get(key), true);
  const next = loadMirrored({ disk, seed: [[key, idb.rows.get(key), idb.lsOk.get(key)]] });
  await next.store.mirror.ready;
  assert.equal(next.store.get("career.driver.0").money, 3, "the next boot keeps the progress");
});

// Fuzz-found 2026-09-30: JSON.parse turns an oversized numeric literal into
// Infinity without throwing, and store.get returned it into live state
// (career money / season points). Same shape as treating player input as a
// promise — refuse non-finite top-level numbers like a SyntaxError.
test("an oversized numeric literal on disk is refused, not returned as Infinity", () => {
  const { store, disk } = load();
  disk.set("apex26.career.money", "8".repeat(400));
  assert.equal(store.get("career.money", 0), 0,
    "digit overflow must fall back to the call-site default, not Infinity");
  disk.set("apex26.career.money", "1e309");
  store._cache.delete("apex26.career.money");
  assert.equal(store.get("career.money", 7), 7,
    "1e309 (JSON Infinity) must also fall back");
  disk.set("apex26.career.money", "42");
  store._cache.delete("apex26.career.money");
  assert.equal(store.get("career.money", 0), 42, "a finite number still loads");
});

// review-race-career-data #4 (2026-10-04): one corrupt key set `broken`, the
// flag a quota or blocked storage sets, so the SESSION ONLY banner came up on
// every boot while every write still succeeded — and the bytes stayed on disk.
test("a corrupt key is removed and logged; storage is not flagged broken", () => {
  const { store, disk, warns } = bootLogged();
  disk.set("apex26.bad", "{oops");
  disk.set("apex26.good", JSON.stringify({ ok: 1 }));
  assert.equal(store.get("bad", "dflt"), "dflt", "the default is served");
  assert.equal(store.broken, null, "a corrupt value is not broken storage");
  assert.equal(store.writeFailed(), null);
  assert.equal(disk.has("apex26.bad"), false, "the corrupt key is removed from disk");
  assert.ok(warns.some((m) => /apex26\.bad was unreadable \(SyntaxError/.test(m) && /removed/.test(m)), "and Log says so");
  assert.deepEqual(store.get("good", null), { ok: 1 }, "other keys are untouched");
  assert.equal(disk.has("apex26.good"), true);
});

test("write(k, undefined) removes the key instead of storing the string \"undefined\"", () => {
  const { store, disk } = load();
  store.write("u", { a: 1 });
  assert.equal(disk.has("apex26.u"), true);
  const r = store.write("u", undefined);
  assert.equal(r.ok, true);
  assert.equal(r.durable, true);
  assert.equal(disk.has("apex26.u"), false, "no literal \"undefined\" on disk");
  assert.equal(store.get("u", "D"), "D", "this session reads the default");
  store.set("v", undefined);
  assert.equal(disk.has("apex26.v"), false);
  // The next boot reads the default with nothing flagged.
  const again = load();
  for (const [k, val] of disk) again.disk.set(k, val);
  assert.equal(again.store.get("u", "D"), "D");
  assert.equal(again.store.broken, null);
});

test("write rejects top-level functions and Symbols without deleting the previous value", () => {
  const { store, disk } = load();
  store.write("u", { a: 1 });
  const before = disk.get("apex26.u");

  const fn = store.write("u", () => 1);
  assert.equal(fn.ok, false);
  assert.equal(fn.durable, false);
  assert.equal(fn.reason, "TypeError");
  assert.equal(disk.get("apex26.u"), before, "a function must not delete the saved bytes");
  assert.deepEqual(store.get("u", null), { a: 1 }, "the prior cached value remains usable");

  const symbol = store.write("u", Symbol("unsupported"));
  assert.equal(symbol.ok, false);
  assert.equal(symbol.durable, false);
  assert.equal(symbol.reason, "TypeError");
  assert.equal(disk.get("apex26.u"), before, "a Symbol must not delete the saved bytes");
  assert.deepEqual(store.get("u", null), { a: 1 }, "the prior value remains after both rejected writes");
});

/** store.js over a disk whose setItem throws `fail.name` while it is set, with
 *  Log.warn captured. */
function bootLogged(fail = { name: null }) {
  const disk = new Map();
  const warns = [];
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      setItem: (k, v) => { if (fail.name) { const e = new Error("full"); e.name = fail.name; throw e; } disk.set(k, String(v)); },
      removeItem: (k) => { disk.delete(k); },
      key: (i) => [...disk.keys()][i], get length() { return disk.size; },
    },
    Log: { warn(ns, ...m) { warns.push(m.join(" ")); }, info() {} }, Teams: { LIST: [] },
  });
  ctx.window = ctx; ctx.addEventListener = () => {};
  seedSaveMigrate(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  return { store: vm.runInContext("GameStore", ctx).store, disk, warns };
}

test("writeFailed() names a failed write until that key is written durably again", () => {
  const fail = { name: "QuotaExceededError" };
  const { store } = bootLogged(fail);
  assert.equal(store.writeFailed(), null, "nothing failed yet");
  assert.equal(store.write("career.driver.0", { money: 1 }).durable, false);
  assert.equal(store.writeFailed(), "QuotaExceededError");
  fail.name = null;
  store.write("other", 1);
  assert.equal(store.writeFailed(), "QuotaExceededError", "a different key's success does not clear it");
  store.write("career.driver.0", { money: 2 });
  assert.equal(store.writeFailed(), null, "the same key written durably clears it");
});

// Exercise the domain owners too: migrations alter a save's bytes before the
// first write, and failed localStorage writes give Career no storage event.
function loadCareerMirrored(options = {}) {
  const h = loadMirrored(options);
  h.ctx.Blob = Blob; // CareerBackup measures UTF-8 file bytes with the browser Blob API.
  h.ctx.Teams = {
    LIST: [{ id: "haas", tier: 4, drivers: [
      { name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 },
    ] }],
    POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
    isReal: (t) => !!t && !t.custom && !t.legends,
  };
  h.ctx.Tracks = { LIST: [{ id: "a" }], SEASON: [{ id: "a" }] };
  h.ctx.Parts = { getFactorySetup: () => ({}), setLegality() {} };
  for (const file of ["js/core/hash32.js", "js/core/mat4.js", "js/data/driver-ratings.js",
    "js/career/career-market.js", "js/career/career.js", "js/career/career-objectives.js", "js/career/season-cal.js", "js/career/career-backup-merge.js", "js/career/career-backup.js"]) {
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), h.ctx, { filename: absSrc(file) });
  }
  for (const name of ["Career", "SeasonCal", "CareerBackup"]) h[name] = vm.runInContext(name, h.ctx);
  return h;
}
const careerKey = "apex26.career.driver.0";
const savedCareer = (money) => JSON.stringify({ v: 0, money, team: "haas", flavour: "driver" });

test("an explicit backup import before mirror restore survives Career.load migration re-saves", async () => {
  const disk = new Map([[careerKey, savedCareer(100)]]);
  const h = loadCareerMirrored({ disk, seed: [[careerKey, savedCareer(200), false]] });
  h.Career.load();
  const result = h.CareerBackup.apply({ format: h.CareerBackup.FORMAT,
    slots: [{ flavour: "driver", i: 0, data: JSON.parse(savedCareer(300)) }] });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(h.Career.data().money, 300);
  await h.store.mirror.ready;
  await h.store.mirrorFlush();
  assert.equal(h.Career.data().money, 300);
  assert.equal(JSON.parse(disk.get(careerKey)).money, 300);
  assert.equal(JSON.parse(h.idb.rows.get(careerKey)).money, 300);
});

test("automatic Career.load migration still adopts the newer refused mirror save", async () => {
  const disk = new Map([[careerKey, savedCareer(100)]]);
  const h = loadCareerMirrored({ disk, seed: [[careerKey, savedCareer(200), false]] });
  h.Career.load();
  assert.equal(h.ctx.SaveMigrate.CAREER_V >= 2, true, "planning choices have an explicit v2 migration");
  assert.equal(h.Career.data().v, h.ctx.SaveMigrate.CAREER_V, "boot migration reaches the current schema");
  assert.equal(h.Career.data().briefStake, null, "legacy brief remains Standard");
  assert.deepEqual(Object.keys(h.Career.data().sponsorPicks), [], "legacy sponsor remains the original offer");
  await h.store.mirror.ready;
  await h.store.mirrorFlush();
  assert.equal(h.Career.data().money, 200);
  assert.equal(JSON.parse(disk.get(careerKey)).money, 200);
  assert.equal(JSON.parse(h.idb.rows.get(careerKey)).money, 200);
});

test("deleting a career before restore cannot resurrect it, even when localStorage is full", async () => {
  for (const full of [false, true]) {
    const disk = new Map([[careerKey, savedCareer(100)]]);
    const h = loadCareerMirrored({ disk, quota: { on: full }, seed: [[careerKey, savedCareer(200), false]] });
    h.Career.load();
    assert.equal(h.Career.clear().ok, true);
    await h.store.mirror.ready;
    await h.store.mirrorFlush();
    assert.equal(h.Career.data(), null);
    assert.equal(h.store.get("career.driver.0"), null);
    const next = loadCareerMirrored({ disk, idb: h.idb });
    next.Career.load();
    await next.store.mirror.ready;
    await next.store.mirrorFlush();
    assert.equal(next.Career.data(), null, "deletion survives a reload after storage recovers");
    assert.equal(JSON.parse(disk.get(careerKey)), null);
  }
});

test("a former mirror owner cannot overwrite another tab's finished career round", async () => {
  const disk = new Map(), idb = fakeIndexedDb(), quota = { on: false };
  const a = loadCareerMirrored({ disk, idb, quota });
  await a.store.mirror.ready;
  a.Career.start({ teamId: "haas", seed: 7 });
  await a.store.mirrorFlush();
  const b = loadCareerMirrored({ disk, idb, quota });
  await b.store.mirror.ready;
  b.Career.load(); await b.store.mirrorFlush();
  a.Career.load(); await a.store.mirrorFlush();
  for (const h of [a, b]) { h.Career.engage(true); h.SeasonCal.engage("career"); }
  quota.on = true;
  a.Career.markWeekendStarted(); await a.store.mirrorFlush();
  const player = { driverId: "haas:0", team: { id: "haas" }, code: "YOU",
    finished: true, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  const mate = { ...player, driverId: "haas:1", code: "BBB" };
  assert.equal(b.Career.scoreRound([player, mate], player, null).pos, 1);
  await b.store.mirrorFlush();
  const winner = idb.rows.get(careerKey);
  assert.equal(JSON.parse(winner).season.round, 1);
  assert.equal(a.Career.conflicted(), false, "quota failures generate no storage event");
  quota.on = false;
  a.Career.data().season.qualiOrder = [{ driverId: "haas:0", t: 90, pos: 1, human: true }];
  a.Career.save(); await a.store.mirrorFlush();
  assert.equal(idb.rows.get(careerKey), winner, "the peer's completed round stays durable");
  assert.equal(idb.lsOk.get(careerKey), false, "reload must still restore that round over stale disk");
  const next = loadCareerMirrored({ disk, idb });
  next.Career.load(); await next.store.mirror.ready; await next.store.mirrorFlush();
  assert.equal(next.Career.data().season.round, 1);
});

test("an aborted mirror transaction cannot grant ownership of a peer's next payload", async () => {
  const quota = { on: true };
  const h = loadMirrored({ quota });
  await h.store.mirror.ready;
  h.store.write("career.driver.0", { money: 1 }); await h.store.mirrorFlush();
  quota.on = false;
  h.idb.failNextWrite();
  h.store.write("career.driver.0", { money: 2 });
  assert.equal(await h.store.mirrorFlush(false), false);
  h.idb.rows.set(careerKey, JSON.stringify({ money: 2 }));
  h.idb.lsOk.set(careerKey, false);
  h.store.write("career.driver.0", { money: 3 }); await h.store.mirrorFlush();
  assert.equal(JSON.parse(h.idb.rows.get(careerKey)).money, 2);
  assert.equal(h.idb.lsOk.get(careerKey), false);
});


test("standalone season migration yields to recovery but an explicit replacement survives it", async () => {
  for (const explicit of [false, true]) {
    const key = "apex26.season";
    const disk = new Map([[key, JSON.stringify({ round: 0, pts: {} })]]);
    const h = loadCareerMirrored({ disk, seed: [[key, JSON.stringify({ round: 1, pts: { "haas:0": 25 } }), false]] });
    h.SeasonCal.load();
    // An unchanged APPLY now preserves the championship. Change a normalized
    // rule to exercise an intentional replacement while recovery is pending.
    if (explicit) {
      const result = h.SeasonCal.applyConfig({ ...h.SeasonCal.config(), laps: 10 });
      assert.equal(result.ok, true);
      assert.equal(result.season.config.laps, 10);
    }
    await h.store.mirror.ready;
    await h.store.mirrorFlush();
    assert.equal(JSON.parse(disk.get(key)).round, explicit ? 0 : 1);
    assert.equal(JSON.parse(h.idb.rows.get(key)).round, explicit ? 0 : 1);
    if (explicit) {
      assert.equal(JSON.parse(disk.get(key)).config.laps, 10);
      assert.equal(JSON.parse(h.idb.rows.get(key)).config.laps, 10);
    }
  }
});

test("unchanged standalone setup APPLY still recovers a newer mirror save", async () => {
  const key = "apex26.season";
  const recovered = JSON.stringify({ round: 1, pts: { "haas:0": 25 } });
  const disk = new Map([[key, JSON.stringify({ round: 0, pts: {} })]]);
  const h = loadCareerMirrored({ disk, seed: [[key, recovered, false]] });
  const season = h.SeasonCal.load();
  const revision = h.store.keyRevision("season");
  const result = h.SeasonCal.applyConfig(h.SeasonCal.config());
  assert.equal(result.ok, true);
  assert.equal(result.season, season, "unchanged setup preserves the current championship object");
  assert.equal(h.store.keyRevision("season"), revision, "no explicit replacement is queued");
  await h.store.mirror.ready;
  await h.store.mirrorFlush();
  assert.equal(disk.get(key), recovered, "disk keeps the recovered round and its points");
  assert.equal(h.idb.rows.get(key), recovered, "IDB must not be overwritten by the older no-op setup");
  assert.equal(h.store.get("season").round, 1, "the session reads the recovered championship too");
  assert.equal(h.store.get("season").pts["haas:0"], 25);
});

test("a stale deletion cannot remove a peer's newer mirror-only career", async () => {
  const quota = { on: true };
  const h = loadMirrored({ quota });
  await h.store.mirror.ready;
  h.store.write("career.driver.0", { money: 1 }); await h.store.mirrorFlush();
  h.idb.rows.set(careerKey, JSON.stringify({ money: 2 }));
  h.idb.lsOk.set(careerKey, false);
  quota.on = false;
  h.store.write("career.driver.0", null); await h.store.mirrorFlush();
  assert.equal(JSON.parse(h.idb.rows.get(careerKey)).money, 2);
  assert.equal(h.idb.lsOk.get(careerKey), false);
});


test("legacy slot migration cannot displace a newer current-layout mirror save", async () => {
  for (const legacy of ["apex26.career", "apex26.career.2"]) {
    const disk = new Map([[legacy, savedCareer(100)]]);
    const h = loadCareerMirrored({ disk, seed: [[careerKey, savedCareer(200), false]] });
    h.Career.persistMigrations();   // the boot step (#7338 C)
    assert.equal(h.Career.data().money, 100, "the synchronous boot step first migrates the legacy layout");
    assert.equal(JSON.parse(disk.get(legacy)), null, "the old key is retired after the copy succeeds");
    await h.store.mirror.ready;
    await h.store.mirrorFlush();
    assert.equal(h.Career.data().money, 200, legacy + ": recovery supersedes the automatic copy");
    assert.equal(JSON.parse(disk.get(careerKey)).money, 200);
    assert.equal(JSON.parse(h.idb.rows.get(careerKey)).money, 200);
    const next = loadCareerMirrored({ disk, idb: h.idb });
    next.Career.persistMigrations(); await next.store.mirror.ready; await next.store.mirrorFlush();
    assert.equal(next.Career.data().money, 200, "another boot keeps the recovered save");
  }
});

test("a storage event from another storage area (sessionStorage) leaves the cache alone", () => {
  const { store, disk, sandbox } = load();
  disk.set("apex26.career", JSON.stringify({ money: 100 }));
  assert.equal(store.get("career", null).money, 100);
  const rev = store.rev;
  const session = { getItem: () => null };   // a sibling window's sessionStorage
  assert.equal(store.onForeignWrite({ key: "apex26.career", newValue: "{}", storageArea: session }), false);
  assert.equal(store.onForeignWrite({ key: null, newValue: null, storageArea: session }), false,
    "sessionStorage.clear() must not drop the localStorage cache either");
  assert.equal(store.foreign, 0);
  assert.equal(store.rev, rev);
  disk.set("apex26.career", JSON.stringify({ money: 900 }));
  assert.equal(store.get("career", null).money, 100, "the key must still be served from cache");
  // A localStorage-area event is the foreign write this module exists for.
  assert.equal(store.onForeignWrite({ key: "apex26.career", newValue: "{}", storageArea: sandbox.localStorage }), true);
  assert.equal(store.get("career", null).money, 900);
});

test("retryFailed rewrites a refused JSON write once storage has room, and clears writeFailed", () => {
  const { store, disk, fail } = load("QuotaExceededError");
  assert.equal(store.set("volMusic", 0.3), false, "the outage refuses the write");
  assert.equal(store.writeFailed(), "QuotaExceededError");
  assert.equal(disk.has("apex26.volMusic"), false);
  const still = store.retryFailed();
  assert.equal(still.durable, false, "while the quota is still full the retry reports failure");
  assert.equal(still.reason, "QuotaExceededError");
  assert.equal(store.writeFailed(), "QuotaExceededError");
  fail(null);
  const res = store.retryFailed();
  assert.equal(res.durable, true);
  assert.equal(res.retried, 1);
  assert.equal(disk.get("apex26.volMusic"), "0.3", "the REFUSED value is what lands");
  assert.equal(store.writeFailed(), null);
  assert.equal(store.retryFailed().retried, 0, "nothing left to retry");
});

test("retryFailed carries the raw lane too, and a later successful write drops the entry", () => {
  const { store, disk, fail } = load("QuotaExceededError");
  assert.equal(store.rawSet("gfxQuality", "high"), false);
  assert.equal(store.set("track", 4), false);
  fail(null);
  store.set("track", 5);   // newer, durable: must not be rewritten with the stale 4
  const res = store.retryFailed();
  assert.equal(res.retried, 1);
  assert.equal(res.durable, true);
  assert.equal(disk.get("apex26.gfxQuality"), "high");
  assert.equal(disk.get("apex26.track"), "5");
  assert.equal(store.writeFailed(), null);
});

test("a value JSON cannot serialise is refused whole: cache, rev and mirror are untouched", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  store.set("career.driver.0", { money: 1 });
  await store.mirrorFlush();
  const rev = store.rev, keyRev = store.keyRevision("career.driver.0"), flushed = store.mirror.flushed;
  const cyc = { money: 2 }; cyc.self = cyc;
  for (const bad of [cyc, { n: 10n }]) {
    let r;
    assert.doesNotThrow(() => { r = store.write("career.driver.0", bad); }, "write reports the failure, it does not throw");
    assert.equal(r.ok, false);
    assert.equal(r.durable, false);
    assert.ok(r.reason, "a reason is named");
    assert.equal(store.get("career.driver.0", null).money, 1, "the cache still holds the last good value");
    assert.equal(store.rev, rev, "rev did not move");
    assert.equal(store.keyRevision("career.driver.0"), keyRev, "the key revision did not move");
    assert.equal(store.mirror.pending, 0, "no mirror op (a null json would tombstone the old row)");
  }
  await store.mirrorFlush();
  assert.equal(store.mirror.flushed, flushed, "nothing was flushed");
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 1, "the mirror row survives");
  // #7889: no SAVE RETRY record — the same value would fail the same way on
  // every retry, so the banner could never clear. The caller holds { ok:false }.
  assert.equal(store.writeFailed(), null, "an unserialisable value is not queued for retry");
  assert.equal(store.retryFailed().retried, 0);
  assert.equal(store.write("career.driver.0", { money: 3 }).ok, true, "a good write after it works");
});

test("onversionchange drops the memoised IndexedDB handle, so the next flush reopens instead of using a closed db", async () => {
  const { store, idb } = loadMirrored();
  await store.mirror.ready;
  assert.equal(idb.opens, 1);
  idb.db.onversionchange();   // another tab upgrades the schema: the handle is closed
  store.set("career.driver.0", { money: 5 });
  await store.mirrorFlush();
  assert.equal(idb.opens, 2, "the memo was dropped and the store was opened again");
  assert.equal(JSON.parse(idb.rows.get("apex26.career.driver.0")).money, 5);
});


test("failed raw deletion replaces an older set and retries the deletion", () => {
  for (const priorSet of [false, true]) {
    const { store, disk, fail, sandbox } = load("SecurityError");
    disk.set("apex26.gfxHigh", "1");
    sandbox.localStorage.removeItem = (k) => { if (disk.has("apex26.deletionBlocked")) throw Object.assign(new Error("blocked"), { name: "SecurityError" }); disk.delete(k); };
    disk.set("apex26.deletionBlocked", "1");
    if (priorSet) store.rawSet("gfxHigh", "0");
    assert.equal(store.rawDel("gfxHigh"), false);
    assert.equal(store.raw("gfxHigh"), null);
    assert.equal(store.writeFailed(), "SecurityError");
    disk.delete("apex26.deletionBlocked"); fail(null);
    assert.equal(store.retryFailed().retried, 1);
    assert.equal(disk.has("apex26.gfxHigh"), false);
    assert.equal(store.writeFailed(), null);
  }
});

test("raw failures retain touch comfort and foreign writes supersede pending session values", () => {
  const { store, sandbox, disk, onStorage } = load("QuotaExceededError");
  vm.runInContext(readFileSync(join(ROOT, "js/camera/cam-comfort.js"), "utf8"), sandbox, { filename: absSrc("js/camera/cam-comfort.js") });
  const comfort = vm.runInContext("CamComfort", sandbox);
  assert.equal(comfort.boot(store, { maxTouchPoints: 1 }, {}), "on");
  assert.equal(comfort.active(store), true);
  disk.set("apex26.camComfortPref", "off");
  onStorage(evt("apex26.camComfortPref", "off"));
  assert.equal(comfort.active(store), false);
  assert.equal(store.retryFailed().retried, 0, "a foreign winner must not be overwritten by a stale retry");
  sandbox.SettingsDefaults = { has: (k) => k === "gfxHigh", get: () => "0" };
  sandbox.localStorage.removeItem = () => { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); };
  store.rawDel("gfxHigh");
  assert.equal(store.raw("gfxHigh"), "0", "a tombstone uses the shipped raw default");
  onStorage(evt(null, null));
  assert.equal(store.retryFailed().retried, 0);
});


test("hidden flush commits before debounce; visible leaves the mirror queued", async () => {
  const h = loadMirrored({ writeError: "QuotaExceededError" });
  await h.store.mirror.ready;
  assert.equal(h.store.write("career.driver.0", { money: 7 }).durable, false);
  h.visibility("visible");
  assert.equal(h.store.mirror.pending, 1);
  assert.equal(h.idb.writeTransactions, 0);
  h.visibility("hidden");
  await h.store.mirrorFlush();
  assert.equal(h.idb.rows.get("apex26.career.driver.0"), '{"money":7}');
  assert.equal(h.store.mirror.flushed, 1);
});

/** Timers that fire only when the test advances them: store.js gets these, the
 *  fake IndexedDB keeps the real ones to commit its transactions. */
function manualClock() {
  const timers = new Map();
  let now = 0, ids = 0;
  return {
    setTimeout(fn, ms) { timers.set(++ids, { at: now + ms, fn }); return ids; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now && timers.delete(id)) t.fn();
    },
  };
}

/** Let an already started flush commit, without asking the store to flush. */
async function commitStarted() {
  for (let i = 0; i < 2; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

test("the debounce timer copies a save to the mirror by itself, and arms again for the next one", async () => {
  const clock = manualClock();
  const h = loadMirrored({ clock });
  await h.store.mirror.ready;
  const row = () => h.idb.rows.get("apex26.career.driver.0");
  for (const money of [1, 2]) {
    const before = row();
    h.store.write("career.driver.0", { money });
    clock.advance(499);
    await commitStarted();
    assert.equal(row(), before, "nothing is copied inside the 500 ms debounce");
    clock.advance(1);
    await commitStarted();
    assert.equal(row(), JSON.stringify({ money }), `write ${money} reached the mirror`);
  }
});

for (const [name, leave] of [
  ["visibilitychange to hidden", (h) => h.visibility("hidden")],
  ["pagehide", (h) => h.pagehide()],
]) {
  test(`${name} alone copies a pending save to the mirror`, async () => {
    const h = loadMirrored({ writeError: "QuotaExceededError", clock: manualClock() });
    await h.store.mirror.ready;
    h.store.write("career.driver.0", { money: 7 });
    leave(h);
    await commitStarted();
    assert.equal(h.idb.rows.get("apex26.career.driver.0"), '{"money":7}');
  });
}

test("hidden and pagehide serialize a held batch and retain the newer value after abort", async () => {
  const h = loadMirrored({ writeError: "QuotaExceededError" });
  await h.store.mirror.ready;
  h.idb.failNextWrite(); h.idb.holdNextWrite();
  h.store.write("career.driver.0", { money: 1 });
  h.visibility("hidden"); h.pagehide();
  // Let the mirror-open continuation start its transaction, without committing it.
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(h.idb.writeTransactions, 1);
  assert.equal(h.store.mirror.pending, 0);
  assert.equal(h.store.mirror.inFlight, 1);
  assert.equal(h.store.mirror.flushed, 0);
  assert.equal(h.idb.rows.size, 0);
  h.store.write("career.driver.0", { money: 2 });
  assert.equal(h.store.mirror.pending, 1);
  h.idb.releaseNextWrite();
  await h.store.mirrorFlush();
  assert.equal(h.idb.rows.get("apex26.career.driver.0"), '{"money":2}');
  assert.equal(h.store.mirror.inFlight, 0);
  assert.equal(h.store.mirror.pending, 0);
  assert.equal(h.store.mirror.flushed, 1);
  assert.equal(h.idb.writeTransactions, 2);
});

test("a newer time-trial board keeps its laps when the next lap is added (#13508 m1)", () => {
  const { GameStore, disk } = load();
  const L1 = { t: 81.2, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1 };
  disk.set("apex26.ttlb.monza", JSON.stringify({ v: 3, laps: [L1] }));
  const add = GameStore.ttBoardAddResult("monza", { t: 82, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 2 });
  assert.equal(add.ok, true);
  const board = GameStore.ttBoard("monza");
  assert.ok(board.some((e) => e.t === 81.2), "L1 from the v3 board survives");
  assert.ok(board.some((e) => e.t === 82), "the new lap landed");
});

test("quota recovery frees a third cache-section row and DISPOSABLE_PREFIXES is gone (#13508 m2)", () => {
  const disk = new Map();
  const localStorage = makeStorage(disk);
  const QUOTA = 4000;
  const used = () => { let n = 0; for (const [k, v] of disk) n += k.length + v.length; return n; };
  const put = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    v = String(v);
    const prev = disk.has(k) ? k.length + disk.get(k).length : 0;
    if (used() - prev + k.length + v.length > QUOTA) {
      const e = new Error("quota"); e.name = "QuotaExceededError"; throw e;
    }
    put(k, v);
  };
  let REG = readFileSync(join(ROOT, "js/core/save-schema-registry.js"), "utf8");
  const needle = '{ re: /^realrace\\./, section: "cache"';
  const spliced = REG.replace(needle, '{ re: /^quotaProbe\\./, section: "cache", owner: "test", lane: "json", v: 1, validate: validators.disposable },\n    ' + needle);
  if (spliced === REG) throw new Error("registry still has the realrace cache row to splice beside");
  REG = spliced;
  const sandbox = {
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console,
    localStorage,
    Log: { warn() {}, info() {} },
    Teams: { LIST: [] },
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  const ctx = vm.createContext(sandbox);
  seedSaveMigrate(ctx);
  vm.runInContext(REG, ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  const family = vm.runInContext("SaveSchemaRegistry.family('quotaProbe.x')", ctx);
  assert.equal(family && family.section, "cache", "the injected cache row is a cache-section key");
  disk.set("apex26.quotaProbe.x", "z".repeat(3600));
  disk.set("apex26.career", JSON.stringify({ money: 1 }));
  const store = vm.runInContext("GameStore.store", ctx);
  const r = store.write("career", { money: 2, blob: "y".repeat(800) });
  assert.equal(r.durable, true, "the career save lands after the cache row is freed");
  assert.equal([...disk.keys()].filter((k) => k.startsWith("apex26.quotaProbe.")).length, 0, "setRoomy freed the third cache row");
  assert.equal(disk.has("apex26.career"), true);
});

test("an invalid ttlb write warns once and still lands (#13508 m3)", () => {
  const disk = new Map();
  const warns = [];
  const sandbox = {
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console,
    localStorage: makeStorage(disk),
    Log: { warn(_ch, msg) { warns.push(String(msg)); }, info() {} },
    Teams: { LIST: [] },
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  const ctx = vm.createContext(sandbox);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/save-schema-registry.js"), "utf8"), ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  const store = vm.runInContext("GameStore.store", ctx);
  const r = store.write("ttlb.monza", { foo: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.durable, true);
  assert.equal(disk.get("apex26.ttlb.monza"), JSON.stringify({ foo: 1 }), "log-only: the invalid value still lands");
  assert.deepEqual(warns.filter((m) => m.includes("invalid save value")), ["invalid save value apex26.ttlb.monza"]);
});

// #13723: a durable write already knows the disk bytes it set; mirrorQueue must not read them back.
test("a durable mirrored write queues its own JSON as the disk baseline, with no getItem read-back (#13723)", async () => {
  const KEY = "apex26.career.driver.0";
  let reads = 0;
  class CountingDisk extends Map { get(k) { if (k === KEY) reads++; return super.get(k); } }
  const disk = new CountingDisk();
  const { store, idb } = loadMirrored({ disk });
  await store.mirror.ready;
  reads = 0;
  const big = { money: 1, notes: "x".repeat(100000) };
  assert.equal(store.write("career.driver.0", big).durable, true);
  assert.equal(reads, 0, "write() + mirrorQueue read the 100 KB career value back zero times");
  await store.mirrorFlush();
  assert.equal(idb.rows.get(KEY), disk.get(KEY), "the mirror row matches the disk bytes");
  assert.equal(idb.lsOk.get(KEY), true);
});


/* ── UI opts cross-tab (#14807) ──────────────────────────────────────────────
 * Each module caches settings at eval; a foreign write must re-read and repaint
 * without writing back (no echo loop between tabs). */
function appearancePrime(ctx) {
  const dataset = {};
  const style = new Map();
  const documentElement = {
    dataset,
    style: {
      setProperty: (k, v) => style.set(k, v),
      removeProperty: (k) => style.delete(k),
      getPropertyValue: (k) => style.get(k) || "",
    },
    getAttribute(k) { return k.startsWith("data-") ? dataset[k.slice(5)] : null; },
    setAttribute(k, v) { if (k.startsWith("data-")) dataset[k.slice(5)] = v; },
    removeAttribute(k) { if (k.startsWith("data-")) delete dataset[k.slice(5)]; },
  };
  Object.assign(ctx, {
    document: {
      readyState: "complete",
      documentElement,
      getElementById: () => null,
      createElement: () => ({ appendChild() {}, style: {}, dataset: {} }),
      addEventListener() {},
      querySelectorAll: () => [],
    },
    Teams: { LIST: [] },
    CvdPalette: { set() {}, srgbToLinear: (c) => c },
    SettingRow: undefined,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
  });
  ctx.window = ctx;
  ctx.window.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  seedDom(ctx);
}

test("AppearanceOpts matches the store and html dataset after a foreign write (#14807)", () => {
  const h = load();
  h.disk.set("apex26.uiTheme", JSON.stringify("dark"));
  const writes = writeCounter(h.store);
  const M = runUiModule(h, "js/ui/appearance-opts.js", "AppearanceOpts", appearancePrime);
  assert.equal(M.theme(), "dark");
  assert.equal(h.sandbox.document.documentElement.dataset.uiTheme, "dark");
  h.disk.set("apex26.uiTheme", JSON.stringify("light"));
  writes.reset();
  h.onStorage(evt("apex26.uiTheme", JSON.stringify("light")));
  assert.equal(h.store.get("uiTheme"), "light");
  assert.equal(M.theme(), "light");
  assert.equal(h.sandbox.document.documentElement.dataset.uiTheme, "light");
  assert.equal(writes.count, 0);
});

test("A11yOpts matches the store and html dataset after a foreign write (#14807)", () => {
  const h = load();
  h.disk.set("apex26.focusRing", JSON.stringify("standard"));
  const writes = writeCounter(h.store);
  const M = runUiModule(h, "js/ui/a11y-opts.js", "A11yOpts", (ctx) => {
    const dataset = {};
    Object.assign(ctx, {
      document: { readyState: "complete", documentElement: { dataset }, getElementById: () => null, addEventListener() {} },
      InputBindings: { parseHoldMode: (v) => v || { throttle: "hold", lookBack: "hold" } },
      Input: { setHoldMode() {} },
      SettingRow: undefined,
    });
    ctx.window = ctx;
    seedDom(ctx);
  });
  assert.equal(M._test.focusRing(), "standard");
  assert.equal(h.sandbox.document.documentElement.dataset.focus, undefined);
  h.disk.set("apex26.focusRing", JSON.stringify("high"));
  writes.reset();
  h.onStorage(evt("apex26.focusRing", JSON.stringify("high")));
  assert.equal(h.store.get("focusRing"), "high");
  assert.equal(M._test.focusRing(), "high");
  assert.equal(h.sandbox.document.documentElement.dataset.focus, "high");
  assert.equal(writes.count, 0);
});

test("PauseOpts matches the store and html dataset after a foreign write (#14807)", () => {
  const h = load();
  h.disk.set("apex26.pauseLayout", JSON.stringify("grid"));
  const writes = writeCounter(h.store);
  const M = runUiModule(h, "js/ui/pause-opts.js", "PauseOpts", (ctx) => {
    const dataset = {};
    Object.assign(ctx, {
      document: {
        readyState: "complete",
        documentElement: { dataset },
        getElementById: () => null,
        createElement: (tag) => ({ tagName: String(tag).toUpperCase(), appendChild() {}, children: [], attrs: {} }),
        addEventListener() {},
      },
      SettingRow: undefined,
      ScreenLooks: undefined,
      performance: { now: () => 0 },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
    });
    ctx.window = ctx;
    seedDom(ctx);
  });
  assert.equal(M.layoutMode(), "grid");
  assert.equal(h.sandbox.document.documentElement.dataset.pauseLayout, undefined);
  h.disk.set("apex26.pauseLayout", JSON.stringify("list"));
  writes.reset();
  h.onStorage(evt("apex26.pauseLayout", JSON.stringify("list")));
  assert.equal(h.store.get("pauseLayout"), "list");
  assert.equal(M.layoutMode(), "list");
  assert.equal(h.sandbox.document.documentElement.dataset.pauseLayout, "list");
  assert.equal(writes.count, 0);
});

test("Captions matches the store and html dataset after a foreign write (#14807)", () => {
  const h = load();
  h.disk.set("apex26.captions", JSON.stringify("on"));
  const writes = writeCounter(h.store);
  const M = runUiModule(h, "js/ui/captions.js", "Captions", (ctx) => {
    const dataset = {};
    Object.assign(ctx, {
      document: {
        readyState: "complete",
        documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset, removeAttribute() {} },
        getElementById: (id) => (id === "captions" ? {
          hidden: true,
          querySelector: () => ({ textContent: "", hidden: true }),
          attrs: {},
          setAttribute() {},
        } : null),
        addEventListener() {},
      },
      SettingRow: undefined,
      LiveRegion: { say() {} },
    });
    ctx.window = ctx;
    seedDom(ctx);
  });
  assert.equal(h.sandbox.document.documentElement.dataset.captions, "on");
  h.disk.set("apex26.captions", JSON.stringify("off"));
  writes.reset();
  h.onStorage(evt("apex26.captions", JSON.stringify("off")));
  assert.equal(h.store.get("captions"), "off");
  assert.equal(h.sandbox.document.documentElement.dataset.captions, "off");
  assert.equal(writes.count, 0);
});

test("PostFxOpts matches the store after a foreign write (#14807)", () => {
  const h = load();
  h.disk.set("apex26.gfxSsao", "1");
  h.disk.set("apex26.gfxGodrays", "1");
  const writes = writeCounter(h.store);
  const M = runUiModule(h, "js/ui/post-fx-opts.js", "PostFxOpts", (ctx) => {
    Object.assign(ctx, {
      document: { readyState: "complete", addEventListener() {} },
      GfxQuality: { isIPhone: () => false },
      SettingRow: undefined,
    });
    ctx.window = ctx;
  });
  assert.equal(M.ssaoOn(), true);
  assert.equal(M.godraysOn(), true);
  h.disk.set("apex26.gfxSsao", "0");
  h.disk.set("apex26.gfxGodrays", "0");
  writes.reset();
  h.onStorage(evt("apex26.gfxSsao", "0"));
  h.onStorage(evt("apex26.gfxGodrays", "0"));
  assert.equal(h.store.raw("apex26.gfxSsao"), "0");
  assert.equal(h.store.raw("apex26.gfxGodrays"), "0");
  assert.equal(M.ssaoOn(), false);
  assert.equal(M.godraysOn(), false);
  assert.equal(writes.count, 0);
});
