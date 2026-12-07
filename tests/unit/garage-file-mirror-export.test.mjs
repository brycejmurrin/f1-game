// #8167: with primary storage refusing writes, boot serves the newer garage rows
// from the IndexedDB mirror (js/core/store.js mirrorRestore keeps them in the
// session cache), but the Garage File export read disk plus refused writes only,
// so it wrote the stale disk bias and dropped a mirror-only preset. The export
// must write the session's current garage, keep tombstones as deletions and
// leave unset keys out, and the SAVE GARAGE FILE path waits for the restore.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const src = (file) => fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));

// One object store; requests answer on a microtask, readwrite commits on the next macrotask.
function database() {
  const kv = new Map();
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
      tx.objectStore = () => ({
        get: (k) => request(() => staged.get(k)),
        getAll: () => request(() => [...staged.values()]),
        put: (r) => request(() => { staged.set(r.k, structuredClone(r)); }),
        delete: (k) => request(() => { staged.delete(k); }),
      });
      return tx;
    },
  };
  return { kv, open() { const r = { result: db }; queueMicrotask(() => { if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }); return r; } };
}

const FILES = ["js/data/settings-defaults.js", "js/data/garage-defaults.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js",
  "js/car/custom-liveries.js", "js/physics/consts.js", "js/garage/setup-tune.js", "js/ui/settings-export.js", "js/ui/settings-export-body.js"];

// A page boot: store.js first (its mirror restore starts at eval), then the Saves & Data modules.
function boot({ idb, disk, refused = false }) {
  let blocked = refused;
  const quota = () => Object.assign(new Error("full"), { name: "QuotaExceededError" });
  const storage = {
    get length() { return disk.size; }, key: (i) => [...disk.keys()][i], getItem: (k) => disk.get(k) ?? null,
    setItem(k, v) { if (blocked) throw quota(); disk.set(k, String(v)); },
    removeItem(k) { if (blocked) throw quota(); disk.delete(k); },
  };
  const c = vm.createContext({ console, setTimeout, clearTimeout, Promise, indexedDB: idb, localStorage: storage,
    Log: { info() {}, warn() {} }, Teams: { LIST: [] }, window: { addEventListener() {} }, document: { querySelector: () => null } });
  seedSaveMigrate(c);
  vm.runInContext(src("js/core/save-schema-registry.js"), c, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(src("js/core/store.js") + ";globalThis.store=GameStore.store", c, { filename: absSrc("js/core/store.js") });
  for (const file of FILES) {
    vm.runInContext(src(file), c, { filename: absSrc(file) });
    if (file === "js/physics/consts.js") c.PhysicsConsts = c.window.PhysicsConsts;
  }
  const SE = vm.runInContext("SettingsExport", c), body = vm.runInContext("SettingsExportBody", c);
  return { c, store: c.store, SE, body, block: (on) => { blocked = on; } };
}

const PRESET = { v: 1, items: [{ id: "p1", name: "MONZA LOW", tune: null, trackId: "monza", at: 1 }] };

// Session 1 saves bias 54 durably, then the quota refuses: bias 60, a new named preset and the
// deletion of a setup reach only the mirror. Session 2 boots with the quota still refusing.
async function refusedGarage() {
  const idb = database(), disk = new Map();
  const first = boot({ idb, disk });
  await first.store.mirror.ready;
  const tune = vm.runInContext("SetupTune", first.c);
  PRESET.items[0].tune = tune.defaults("ferrari");
  first.store.set("setup.ferrari", { bias: 54 });
  first.store.set("setup.mercedes", { bias: 51 });
  first.store.set("parts.ferrari", { engine: "works" });
  first.block(true);
  assert.equal(first.store.set("setup.ferrari", { bias: 60 }), false, "the primary refuses");
  assert.equal(first.store.set("setupPresets.ferrari", PRESET), false);
  assert.equal(first.store.set("setup.mercedes", undefined), false, "the deletion is refused too");
  await first.store.mirrorFlush();
  assert.equal(disk.get("apex26.setup.ferrari"), '{"bias":54}', "disk keeps the stale bias");
  assert.equal(disk.has("apex26.setupPresets.ferrari"), false);
  return { idb, disk };
}

test("Garage File export writes the mirror-restored session garage, not stale disk (#8167)", async () => {
  const { idb, disk } = await refusedGarage();
  const h = boot({ idb, disk, refused: true });
  await h.store.mirror.ready;
  assert.equal(h.store.get("setup.ferrari").bias, 60, "the game boots on the mirror's bias");
  const file = plain(h.SE.collectGarage());
  assert.equal(file.garage["setup.ferrari"].bias, 60, "the file carries bias 60");
  assert.deepEqual(file.garage["setupPresets.ferrari"], plain(PRESET), "the file carries the mirror-only preset");
  assert.equal("setup.mercedes" in file.garage, false, "the mirror tombstone stays a deletion");
  assert.deepEqual(file.garage["parts.ferrari"], { engine: "works" }, "an untouched disk key is unchanged");
  assert.equal("livery.ferrari" in file.garage, false, "an unset key is not filled with its shipped default");
  assert.equal(file.count, Object.keys(file.garage).length);
});

test("SAVE GARAGE FILE waits for the mirror restore before collecting (#8167)", async () => {
  const { idb, disk } = await refusedGarage();
  const h = boot({ idb, disk, refused: true });
  const exporting = h.body._data.garageExport();
  assert.equal(plain(h.SE.collectGarage()).garage["setup.ferrari"].bias, 54, "before the restore only stale disk is known");
  const file = plain(await exporting);
  assert.equal(file.garage["setup.ferrari"].bias, 60);
  assert.ok(file.garage["setupPresets.ferrari"]);
  assert.equal("setup.mercedes" in file.garage, false);
});

test("Garage File includes a previously durable mirror when primary restore is refused", async () => {
  const idb = database(), disk = new Map();
  const first = boot({ idb, disk });
  await first.store.mirror.ready;
  assert.equal(first.store.set("setup.ferrari", { bias: 60 }), true);
  assert.equal(first.store.set("setup.mercedes", { bias: 51 }), true);
  await first.store.mirrorFlush();

  const missingKey = "apex26.setup.ferrari";
  const survivingKey = "apex26.setup.mercedes";
  const mirrored = structuredClone(idb.kv.get(missingKey));
  assert.equal(mirrored.lsOk, true);
  disk.delete(missingKey);
  disk.set(survivingKey, '{"bias":52}');

  const h = boot({ idb, disk, refused: true });
  const file = plain(await h.body._data.garageExport());
  assert.deepEqual(file.garage["setup.ferrari"], { bias: 60 });
  assert.deepEqual(file.garage["setup.mercedes"], { bias: 52 });
  assert.deepEqual(plain(h.store.sessionKeys()), ["setup.ferrari"]);
  assert.equal(disk.has(missingKey), false);
  assert.equal(h.store.mirror.pending, 0);
  await h.store.mirrorFlush();
  assert.deepEqual(idb.kv.get(missingKey), mirrored);

  const writable = boot({ idb, disk });
  await writable.store.mirror.ready;
  assert.equal(disk.get(missingKey), mirrored.v);
  assert.deepEqual(plain(writable.store.sessionKeys()), []);
});

test("a later durable write or a peer's write ends the session-only claim (#8167)", async () => {
  const { idb, disk } = await refusedGarage();
  const h = boot({ idb, disk, refused: true });
  await h.store.mirror.ready;
  assert.ok(h.store.sessionKeys().includes("setup.ferrari"));
  h.block(false);
  assert.equal(h.store.set("setup.ferrari", { bias: 61 }), true);
  assert.equal(h.store.sessionKeys().includes("setup.ferrari"), false, "disk owns it again");
  assert.equal(plain(h.SE.collectGarage()).garage["setup.ferrari"].bias, 61);
  disk.set("apex26.setupPresets.ferrari", JSON.stringify({ v: 1, items: [] }));
  h.store.onForeignWrite({ key: "apex26.setupPresets.ferrari", storageArea: undefined });
  assert.equal(h.store.sessionKeys().includes("setupPresets.ferrari"), false, "the peer's write wins");
  assert.deepEqual(plain(h.SE.collectGarage()).garage["setupPresets.ferrari"], { v: 1, items: [] });
});
