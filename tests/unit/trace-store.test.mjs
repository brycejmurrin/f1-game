/* trace-store.test.mjs — DataTraceStore, the on-device store of gathered circuit
 * traces (#13447), over a small fake IndexedDB. Every failure settles: list → [],
 * put → false, and a failed open is tried again on the next call.
 *
 * Run: node --test tests/unit/trace-store.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = readFileSync(new URL("../../js/data/trace-store.js", import.meta.url), "utf8");
const MONZA = { circuit: "Monza", country: "Italy", driver: "LEC", lapDur: 80, sf: [1, 2], nLoc: 300, trace: [[1, 2], [3, 4]] };
const SPA = { ...MONZA, circuit: "Spa", country: "Belgium" };

/** One object store; `mode` picks how the next open() ends. */
function fakeIdb() {
  const data = new Map(), dbs = [];
  const idb = { data, dbs, opens: 0, mode: "ok", txFails: false, open() {
    idb.opens++;
    const mode = idb.mode, r = {};
    if (mode === "throw") throw new Error("SecurityError");
    if (mode === "silent") return r;
    queueMicrotask(() => {
      if (mode === "error") { r.onerror(); return; }
      if (mode === "blocked") { r.onblocked(); return; }
      r.result = connect();
      r.onupgradeneeded();
      r.onsuccess();
    });
    idb.request = r;
    return r;
  } };
  function connect() {
    let made = false;
    const db = {
      closed: false,
      close() { db.closed = true; },
      objectStoreNames: { contains: () => made },
      createObjectStore() { made = true; },
      transaction() {
        if (db.closed) throw Object.assign(new Error("the connection is closing"), { name: "InvalidStateError" });
        const tx = {}, failing = idb.txFails, unknown = db.unknown;
        // A dropped connection can also abort late: the request's error bubbles first (tx.error still null).
        queueMicrotask(() => queueMicrotask(() => {
          if (unknown) { tx.onerror?.(); tx.error = Object.assign(new Error("lost"), { name: "UnknownError" }); tx.onabort(); }
          else if (failing) tx.onabort(); else tx.oncomplete();
        }));
        tx.objectStore = () => ({
          getAll() { const rq = {}; queueMicrotask(() => { rq.result = [...data.values()].map((v) => structuredClone(v)); }); return rq; },
          put(value, key) { if (!failing && !unknown) data.set(key, structuredClone(value)); return {}; },
        });
        return tx;
      },
    };
    dbs.push(db);
    return db;
  }
  idb.connect = connect;
  return idb;
}

/** Timers run at once when `instant`, so the open timeout needs no wall clock. */
function load(indexedDB, instant) {
  const ctx = vm.createContext({
    indexedDB,
    setTimeout: (fn) => { if (instant) queueMicrotask(fn); return 1; },
    clearTimeout() {},
  });
  vm.runInContext(SRC + ";globalThis.S=DataTraceStore", ctx, { filename: absSrc("js/data/trace-store.js") });
  return ctx.S;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("a stored trace reads back with its circuit key, meeting and testing flag, over one connection", async () => {
  const idb = fakeIdb(), S = load(idb);
  assert.equal(await S.put(2026, "Monza", MONZA, { meetingKey: 7, testing: true }), true);
  assert.deepEqual(plain(await S.list(2026)),
    [{ v: 1, year: 2026, key: "Monza", meetingKey: 7, testing: true, row: MONZA }]);
  assert.equal(await S.put(2026, "Monza", { ...MONZA, driver: "NOR" }, { meetingKey: 8, testing: false }), true);
  const [one, ...rest] = plain(await S.list(2026));
  assert.deepEqual([one.row.driver, one.meetingKey, one.testing, rest.length], ["NOR", 8, false, 0], "the same circuit is replaced");
  assert.equal(idb.opens, 1);
});

test("two seasons of one circuit are kept apart", async () => {
  const S = load(fakeIdb());
  await S.put(2025, "Monza", { ...MONZA, driver: "VER" });
  await S.put(2026, "Monza", MONZA);
  await S.put(2026, "Spa", SPA);
  assert.deepEqual(plain(await S.list(2025)).map((r) => r.row.driver), ["VER"]);
  assert.deepEqual(plain(await S.list(2026)).map((r) => r.key), ["Monza", "Spa"]);
  assert.deepEqual(plain(await S.list(2024)), []);
});

test("a record of another version is ignored", async () => {
  const idb = fakeIdb(), S = load(idb);
  await S.put(2026, "Monza", MONZA);
  await S.put(2026, "Spa", SPA);
  idb.data.get("2026|Monza").v = 0;
  assert.deepEqual(plain(await S.list(2026)).map((r) => r.key), ["Spa"]);
});

test("no IndexedDB at all settles to nothing stored", async () => {
  const S = load(undefined);
  assert.deepEqual(plain(await S.list(2026)), []);
  assert.equal(await S.put(2026, "Monza", MONZA), false);
});

for (const mode of ["throw", "error", "blocked", "silent"]) {
  test(`an open that ends "${mode}" settles, and the next call opens again`, async () => {
    const idb = fakeIdb(), S = load(idb, mode === "silent");
    idb.mode = mode;
    assert.deepEqual(plain(await S.list(2026)), []);
    assert.equal(await S.put(2026, "Monza", MONZA), false);
    assert.equal(idb.opens, 2, "a failed open is not memoised");
    if (mode === "silent") return;   // its instant timer would beat a good open too
    idb.mode = "ok";
    assert.equal(await S.put(2026, "Monza", MONZA), true);
    assert.equal((await S.list(2026)).length, 1);
    assert.equal(idb.opens, 3);
  });
}

test("a connection that arrives after the block is closed, not leaked", async () => {
  const idb = fakeIdb(), S = load(idb);
  idb.mode = "blocked";
  await S.list(2026);
  idb.request.result = idb.connect();
  idb.request.onsuccess();
  assert.equal(idb.dbs[0].closed, true);
});

test("a failed transaction settles false and [], and a version change drops the connection", async () => {
  const idb = fakeIdb(), S = load(idb);
  await S.put(2026, "Monza", MONZA);
  idb.txFails = true;
  assert.equal(await S.put(2026, "Spa", SPA), false);
  assert.deepEqual(plain(await S.list(2026)), []);
  idb.txFails = false;
  idb.dbs[0].onversionchange();
  assert.equal(idb.dbs[0].closed, true);
  assert.equal((await S.list(2026)).length, 1, "the next call reconnects");
  assert.equal(idb.opens, 2);
});

// #14978: iOS drops the connection behind a suspended page and fires no close event.
test("a connection dropped without a close event is reopened once, and the call succeeds", async () => {
  const idb = fakeIdb(), S = load(idb);
  assert.equal(await S.put(2026, "Monza", MONZA), true);
  idb.dbs[0].closed = true;   // no onclose: the throwing transaction() is the only sign
  assert.equal(await S.put(2026, "Spa", SPA), true, "the save runs again on a fresh connection");
  assert.equal(idb.opens, 2, "open() ran twice");
  idb.dbs[1].closed = true;
  assert.deepEqual(plain(await S.list(2026)).map((r) => r.key), ["Monza", "Spa"], "a read reopens too");
  assert.equal(idb.opens, 3);
});

test("a connection that is dead again on the retry settles, and is not kept", async () => {
  const idb = fakeIdb(), S = load(idb);
  await S.put(2026, "Monza", MONZA);
  const connect = idb.connect;
  idb.dbs[0].closed = true;
  idb.open = () => { idb.opens++; const r = {}; queueMicrotask(() => { r.result = connect(); r.result.closed = true; r.onsuccess(); }); return r; };
  assert.equal(await S.put(2026, "Spa", SPA), false, "one retry, then false");
  assert.equal(idb.opens, 2);
  assert.deepEqual(plain(await S.list(2026)), []);
  assert.equal(idb.opens, 4, "the dead handle was forgotten: the next call opens and retries again");
});

test("an UnknownError abort after a bubbled request error reopens once: one retry, and its answer is the answer", async () => {
  const idb = fakeIdb(), S = load(idb);
  await S.put(2026, "Monza", MONZA);
  idb.dbs[0].unknown = true;
  assert.equal(await S.put(2026, "Spa", SPA), true);
  assert.equal(idb.dbs[0].closed, true, "the dead handle is closed");
  assert.equal(idb.opens, 2, "exactly one retry");
  assert.deepEqual(plain(await S.list(2026)).map((r) => r.key), ["Monza", "Spa"]);
  assert.equal(idb.opens, 2);
});
