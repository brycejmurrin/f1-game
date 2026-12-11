/* #11003 G299 G300 — retryFailed cue order and nested non-finite parse.
 * Run: node --test tests/unit/store-retry-parse-11003.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(`${ROOT}/js/core/store.js`, "utf8");

function loadStore(extra = {}) {
  const disk = extra.disk || new Map();
  let failWith = extra.failWith ?? null;
  const sandbox = {
    Math, JSON, Object, Array, String, Number, Map, isNaN, isFinite, console,
    setTimeout, clearTimeout, queueMicrotask, Promise,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      setItem: (k, v) => {
        if (failWith) { const e = new Error("blocked"); e.name = failWith; throw e; }
        disk.set(k, String(v));
      },
      removeItem: (k) => { disk.delete(k); },
      get length() { return disk.size; },
      key: (i) => [...disk.keys()][i] ?? null,
    },
    Log: { warn() {}, info() {} },
    Teams: { LIST: [] },
    window: null,
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  const ctx = vm.createContext(sandbox);
  seedSaveMigrate(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/store.js") });
  return { store: vm.runInContext("GameStore", ctx).store, disk,
    setFail: (name) => { failWith = name; } };
}

test("#11003 G300: nested non-finite numbers are refused like top-level overflow", () => {
  const { store, disk } = loadStore();
  const driverDef = { money: 0, rep: 0 };
  disk.set("apex26.career.driver.0", '{"money":1e309,"rep":3}');
  assert.deepEqual(store.get("career.driver.0", driverDef), driverDef);
  assert.equal(disk.has("apex26.career.driver.0"), false);
  store._cache.delete("apex26.season");
  disk.set("apex26.season", '{"pts":{"a":1e309}}');
  assert.deepEqual(store.get("season", { pts: {} }), { pts: {} });
});

test("#11003 G299: one retryFailed pass clears brakeCue and lineBrakeCue when line was queued second", () => {
  const disk = new Map([
    ["apex26.brakeCue", '"on"'],
    ["apex26.lineBrakeCue", '"on"'],
  ]);
  const { store, setFail } = loadStore({ disk });
  setFail("QuotaExceededError");
  store.write("brakeCue", 7);
  store.write("lineBrakeCue", "off");
  assert.equal(store.failedKeys().length, 2);
  setFail(null);
  assert.equal(store.retryFailed().durable, true);
  assert.equal(store.writeFailed(), null);
  assert.equal(disk.get("apex26.brakeCue"), "7");
  assert.equal(disk.get("apex26.lineBrakeCue"), '"off"');
});