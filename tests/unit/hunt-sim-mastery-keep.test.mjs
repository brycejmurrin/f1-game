/* hunt-sim-mastery-keep.test.mjs — MasteryStore.bank writes at most KEEP (63) entries.
 *
 * entries() trims to the newest 63 on READ; bank() wrote those 63 plus the new key, so the stored
 * record held 64 — one more than the module's "entries kept on disk" and progress-backup's MASTERY_MAX.
 *
 * Run: node --test tests/unit/hunt-sim-mastery-keep.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, Map });
vm.runInContext(readFileSync(join(ROOT, "js/race/mastery-store.js"), "utf8"), ctx, { filename: absSrc("js/race/mastery-store.js") });
const MS = vm.runInContext("MasteryStore", ctx);

test("banking a new key into a full store keeps 63 on disk and drops the oldest", () => {
  const data = new Map();
  const store = { get: (k, d) => (data.has(k) ? data.get(k) : d), set: (k, v) => data.set(k, v) };
  for (let i = 0; i < 70; i++) {
    MS.bank(store, "k" + i, 10 + i);
    assert.ok(data.get("circuitMastery").entries.length <= 63, `after ${i + 1} keys: ${data.get("circuitMastery").entries.length} stored`);
  }
  const keys = data.get("circuitMastery").entries.map((e) => e.key);
  assert.equal(keys.length, 63);
  assert.equal(keys.at(-1), "k69", "the newest key is kept");
  assert.equal(keys[0], "k7", "the oldest keys go first");
  // Re-banking a stored key neither grows nor evicts.
  assert.equal(MS.bank(store, "k30", 1), true);
  assert.equal(data.get("circuitMastery").entries.length, 63);
  assert.deepEqual(JSON.parse(JSON.stringify(MS.read(store, "k30"))), { best: 1, completed: 2 });
});

test("merged legacy classes keep the newest run's place when banking into a full store", () => {
  const lap = 'c2|spa|mclaren:lap:all';
  const raw = { version: 1, entries: [
    { key: '{"circuit":"spa","car":["mclaren"]}:lap:all', best: 78, completed: 3 },
    ...Array.from({ length: 62 }, (_, i) => ({ key: "k" + i, best: 100, completed: 1 })),
    { key: '{"circuit":"spa","car":["mclaren"],"tune":[1]}:lap:all', best: 80, completed: 4 },
  ] };
  const data = new Map([["circuitMastery", raw]]);
  const store = { get: k => data.get(k), set: (k, v) => data.set(k, v) };
  MS.bank(store, "next", 50);
  const saved = data.get("circuitMastery").entries;
  assert.equal(saved.length, 63);
  assert.equal(saved[0].key, "k1", "the oldest remaining class should be evicted first");
  assert.deepEqual(JSON.parse(JSON.stringify(saved.at(-2))), { key: lap, best: 78, completed: 7 });
  assert.equal(saved.at(-1).key, "next");
});

// #12891: Math.min(best, NaN) is NaN, JSON stores it as null and read() then drops the key: the saved best was lost.
test("banking a non-finite score keeps the saved best and completed count", () => {
  const data = new Map();
  const store = { get: (k, d) => (data.has(k) ? data.get(k) : d), set: (k, v) => data.set(k, JSON.parse(JSON.stringify(v))) };
  assert.equal(MS.bank(store, "spa:lap", 80), false);
  for (const bad of [NaN, Infinity, undefined]) {
    assert.equal(MS.bank(store, "spa:lap", bad), false, `bank(${bad}) improves nothing`);
    assert.deepEqual(JSON.parse(JSON.stringify(MS.read(store, "spa:lap"))), { best: 80, completed: 1 }, `bank(${bad}) keeps the best`);
  }
});

// #16165: entries() reads an unknown version as empty, so the next drill replaced a newer build's record.
test("a newer build's mastery record is byte-identical after a finished drill; version 1 still banks", () => {
  const boot = (raw) => {
    const data = new Map([["circuitMastery", raw]]);
    return { data, get: (k, d) => (data.has(k) ? data.get(k) : d), set: (k, v) => data.set(k, v) };
  };
  const newer = { version: 2, entries: [{ key: "spa:lap", best: 80, completed: 3, medal: "gold" }], extra: 1 }, before = JSON.stringify(newer);
  const s2 = boot(newer);
  assert.equal(MS.bank(s2, "spa:lap", 70), false);
  assert.equal(JSON.stringify(s2.data.get("circuitMastery")), before);
  const s1 = boot({ version: 1, entries: [{ key: "spa:lap", best: 80, completed: 3 }] });
  assert.equal(MS.bank(s1, "spa:lap", 70), true);
  assert.equal(s1.data.get("circuitMastery").entries[0].best, 70);
  const s0 = boot({ entries: [{ key: "spa:lap", best: 80, completed: 3 }] });   // unversioned: read as empty, replaced
  assert.equal(MS.bank(s0, "spa:lap", 90), false);
  assert.equal(JSON.stringify(s0.data.get("circuitMastery")), JSON.stringify({ version: 1, entries: [{ key: "spa:lap", best: 90, completed: 1 }] }));
});
