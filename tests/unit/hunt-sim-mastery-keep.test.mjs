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
