/* store-batch.test.mjs — store.batch(fn) holds notifications, replays the last
 * change per key, then sends one summary event (#7924 member 2, #7401 P3).
 *
 * Nothing calls batch() yet; member 4 moves the settings writers onto it. The
 * summary names its keys `batchKeys` and carries no `key`, `keys` or `local`:
 * subscribers matching `change.key === <name>`, `change.keys` or
 * `key === null` (a foreign clear) ignore it, and the save banner
 * (select-screen.js, `local && durable === false`) is not re-fired without the
 * per-key event's reason (PR #8414 review F1). A loose `change.key == null`
 * (desktop-graphics.js) does see it and refreshes once more: idempotent.
 * fn must be synchronous: an async fn's writes after its first await notify
 * at once, unbatched.
 *
 * Run: node --test tests/unit/store-batch.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadStore() {
  const m = new Map();
  const disk = { full: false };
  const quota = () => { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; };
  const ctx = {
    console,
    Log: { warn() {}, info() {}, error() {}, debug() {} },
    localStorage: {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => { if (disk.full) quota(); m.set(k, String(v)); },
      removeItem: (k) => { if (disk.full) quota(); m.delete(k); },
      clear: () => m.clear(),
      key: (i) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/store.js"), "utf8") + "\n;globalThis.GameStore = GameStore;", ctx,
    { filename: absSrc("js/core/store.js") });
  return { store: ctx.GameStore.store, disk };
}

const plain = (c) => JSON.parse(JSON.stringify(c));

test("outside a batch, set() notifies at once (unchanged)", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  store.set("a", 1);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].key, "a");
});

test("a batch holds every change until fn returns, then replays the last per key and one summary", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  const out = store.batch(() => {
    store.set("a", 1);
    store.set("b", 2);
    store.set("a", 3);
    assert.equal(seen.length, 0, "nothing reaches a listener inside the batch");
    assert.equal(store.get("a", 0), 3, "reads inside the batch see the writes");
    return "ret";
  });
  assert.equal(out, "ret", "batch returns fn's result");
  assert.deepEqual(seen.map((c) => c.key), ["b", "a", undefined]);
  const sum = seen[2];
  assert.deepEqual(plain(sum), { batch: true, batchKeys: ["b", "a"], durable: true, count: 3 });
  assert.equal(seen[1].key, "a", "a repeated key replays at its LAST write's position");
  assert.equal("keys" in sum, false, "the summary never uses `keys` (existing listeners match it)");
  assert.equal("key" in sum, false, "nor `key`: `change.key === null` means a foreign clear");
  assert.equal("local" in sum, false, "nor `local`: the save banner reads local && durable === false");
});

test("nested batches flush once, at the outermost", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  store.batch(() => {
    store.set("a", 1);
    store.batch(() => store.set("b", 2));
    assert.equal(seen.length, 0, "the inner batch does not flush");
  });
  assert.deepEqual(seen.map((c) => c.key), ["a", "b", undefined]);
  assert.equal(seen.filter((c) => c.batch).length, 1);
});

test("a throw still flushes the writes that happened, then rethrows", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  assert.throws(() => store.batch(() => { store.set("a", 1); throw new Error("boom"); }), /boom/);
  assert.deepEqual(seen.map((c) => c.key), ["a", undefined]);
  store.set("c", 1);
  assert.equal(seen.at(-1).key, "c", "the store is not left holding after a throw");
});

test("an empty batch sends nothing", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  assert.equal(store.batch(() => 7), 7);
  assert.equal(seen.length, 0);
});

test("a refused write keeps its non-durable change and marks the summary non-durable", () => {
  const { store, disk } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  store.batch(() => {
    store.set("a", 1);
    disk.full = true;
    store.set("b", 2);
    store.rawSet("r", "x");
  });
  const b = seen.find((c) => c.key === "b");
  assert.equal(b.durable, false);
  const r = seen.find((c) => c.key === "r");
  assert.equal(r.raw, true, "a raw-lane failure is held and replayed too");
  const sum = seen.at(-1);
  assert.equal(sum.batch, true);
  assert.equal(sum.durable, false);
  const banner = seen.filter((c) => c.local && c.durable === false);
  assert.deepEqual(banner.map((c) => c.key), ["b", "r"], "only the per-key events raise the banner");
  assert.ok(banner.every((c) => c.reason === "QuotaExceededError"), "each with its reason");
  assert.deepEqual([...sum.batchKeys], ["a", "b", "r"]);
});

test("a listener that writes during the replay notifies at once (no re-hold)", () => {
  const { store } = loadStore();
  const seen = [];
  store.subscribe((c) => { seen.push(c); if (c.key === "a") store.set("echo", 1); });
  store.batch(() => store.set("a", 1));
  assert.deepEqual(seen.map((c) => c.key), ["a", "echo", undefined]);
});

test("a key that fails then recovers replays its last (durable) change, after the key-less events in order", () => {
  const { store, disk } = loadStore();
  const seen = [];
  store.subscribe((c) => seen.push(c));
  store.batch(() => {
    disk.full = true;
    store.set("a", 1);
    store._notify({ key: null, foreign: true, clear: true });
    disk.full = false;
    store.set("a", 2);
  });
  assert.deepEqual(seen.map((c) => c.key), [null, "a", undefined]);
  assert.equal(seen[1].durable, true);
  assert.equal(seen[2].durable, true);
  assert.deepEqual([...seen[2].batchKeys], ["a"]);
});
