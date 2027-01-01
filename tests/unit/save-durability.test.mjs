import { careerSlots } from "../helpers/career-slots.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
const src = (file) => fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8");

// A transactional async fixture: readwrite transactions commit in creation
// order, requests can enqueue more work, and aborts never publish staged puts.
// It honours the schema like IndexedDB (#13998 m1): open(name, version) fires
// onupgradeneeded only for a new or higher version and fails a lower one with
// VersionError; createObjectStore works only inside the upgrade and records its
// keyPath; put() keys a row by that keyPath and throws DataError when the row
// lacks it, so a real keyPath or version change breaks these tests.
function database() {
  const dbs = new Map(), meta = new Map(), handles = []; let failures = 0, losses = 0, down = false, stallCommits = 0;
  const domErr = (name, msg = name) => Object.assign(Error(msg), { name });
  return {
    dbs, meta, handles, failNext() { failures++; },
    // Pre-populate a store as an earlier boot at `version` would have left it.
    seed(name, store, rows, { version = 1, keyPath = "k" } = {}) {
      if (!dbs.has(name)) dbs.set(name, new Map());
      if (!meta.has(name)) meta.set(name, { version, keyPaths: new Map() });
      dbs.get(name).set(store, new Map(rows.map((r) => [r[keyPath], r])));
      meta.get(name).keyPaths.set(store, keyPath);
    },
    stallNextCommit() { stallCommits++; },
    // iOS: the next transaction dies with UnknownError and the handle is dead; no close event.
    loseNext() { losses++; }, down(on) { down = on; },
    open(name, version) {
      if (down) { const r = {}; queueMicrotask(() => { if (r.onerror) r.onerror(); }); return r; }
      if (version !== undefined && !(Number.isInteger(version) && version > 0)) throw new TypeError("version must be a positive integer");
      const had = meta.get(name), from = had ? had.version : 0, to = version ?? (from || 1);
      if (to < from) {
        const r = { error: domErr("VersionError") }; queueMicrotask(() => { if (r.onerror) r.onerror({ target: r }); }); return r;
      }
      if (!dbs.has(name)) dbs.set(name, new Map());
      if (!had) meta.set(name, { version: 0, keyPaths: new Map() });
      const info = meta.get(name), stores = dbs.get(name); let tail = Promise.resolve();
      let closed = false, upgrading = false;
      const db = {
        name, get version() { return info.version; },
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore(s, opts = {}) {
          if (!upgrading) throw domErr("InvalidStateError", "createObjectStore outside a versionchange transaction");
          if (stores.has(s)) throw domErr("ConstraintError");
          stores.set(s, new Map()); info.keyPaths.set(s, opts.keyPath ?? null);
        },
        close() { closed = true; },
        forceClose(notify = true) { closed = true; if (notify && db.onclose) db.onclose(); },
        transaction(s, mode) {
          if (closed) throw Object.assign(Error("closed"), { name: "InvalidStateError" });
          const tx = { oncomplete: null, onerror: null, onabort: null };
          const operations = []; let active = false, busy = false, staged;
          const fail = mode === "readwrite" && failures > 0; if (fail) failures--;
          const lose = !fail && losses > 0; if (lose) { losses--; closed = true; }
          const gone = Object.assign(Error("Connection to Indexed Database server lost. Refresh the page to try again."), { name: "UnknownError" });
          const finish = () => {
            if (operations.length || busy) { drain(); return; }
            if (stallCommits > 0 && mode === "readwrite") { stallCommits--; release(); return; }
            if (lose) { tx.error = gone; if (tx.onabort) tx.onabort({ target: tx }); }
            else if (fail) { if (tx.onabort) tx.onabort(); }
            else { if (mode === "readwrite") stores.set(s, staged); if (tx.oncomplete) tx.oncomplete(); }
            release();
          };
          const drain = () => {
            if (!active || busy) return; busy = true;
            queueMicrotask(() => {
              while (operations.length) {
                const [r, fn] = operations.shift();
                if (lose) { r.error = gone; if (r.onerror) r.onerror({ target: r }); continue; }
                r.result = fn(); if (r.onsuccess) r.onsuccess();
              }
              busy = false; setImmediate(finish);
            });
          };
          function request(fn) { const r = { onsuccess: null, onerror: null }; operations.push([r, fn]); drain(); return r; }
          tx.objectStore = () => ({
            get: (k) => request(() => staged.get(k)),
            getAll: () => request(() => [...staged.values()]),
            put: (r, key) => {
              const kp = info.keyPaths.get(s);
              if (kp && key !== undefined) throw domErr("DataError", "in-line keyPath store given an explicit key");
              const k = kp ? r?.[kp] : key;
              if (k === undefined) throw domErr("DataError", "row has no key at keyPath " + kp);
              return request(() => { staged.set(k, structuredClone(r)); return k; });
            },
            delete: (k) => request(() => staged.delete(k)),
          });
          let release; const next = new Promise((r) => { release = r; });
          const prior = tail; tail = next;
          prior.then(() => { staged = new Map(stores.get(s) || []); active = true; drain(); });
          return tx;
        },
      };
      handles.push(db);
      const r = { result: db };
      queueMicrotask(() => {
        if (to > info.version) {
          const oldVersion = info.version; info.version = to; upgrading = true;
          try { if (r.onupgradeneeded) r.onupgradeneeded({ oldVersion, newVersion: to, target: r }); } finally { upgrading = false; }
        }
        if (r.onsuccess) r.onsuccess();
      });
      return r;
    },
  };
}
function boot({ idb = database(), initial = [], disk = new Map(initial), navigator } = {}) {
  let blocked = false;
  const storage = { get length() { return disk.size; }, key: (i) => [...disk.keys()][i], getItem: (k) => disk.get(k) ?? null,
    setItem(k, v) { if (blocked) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); disk.set(k, String(v)); }, removeItem: (k) => disk.delete(k) };
  const c = vm.createContext({ console, setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a),
    Promise, navigator, indexedDB: idb, localStorage: storage,
    Log: { info() {}, warn() {} }, Teams: { LIST: [] }, window: { addEventListener() {} } });
  seedSaveMigrate(c);
  // The shell loads the registry just before store.js; its families drive the mirror and SaveHealth (#6602).
  vm.runInContext(src("js/core/save-schema-registry.js"), c, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(src("js/core/store.js") + ";globalThis.store=GameStore.store", c, { filename: absSrc("js/core/store.js") });
  return { c, store: c.store, disk, storage, idb, block: (on) => { blocked = on; } };
}
const tick = () => new Promise((r) => setImmediate(r));

// #13998 m1: the fake now honours the schema, so the real open() contract is pinned here.
test("the mirror opens apex26-store at its version with an in-line keyPath k", async () => {
  const h = boot(); await h.store.mirror.ready;
  const info = h.idb.meta.get("apex26-store");
  assert.equal(info.version, 1, "store.js MIRROR_VERSION");
  assert.equal(info.keyPaths.get("kv"), "k", "store.js createObjectStore keyPath");
  h.store.write("setup.ferrari", { n: 3 }); await h.store.mirrorFlush();
  assert.equal(h.idb.dbs.get("apex26-store").get("kv").get("apex26.setup.ferrari").k, "apex26.setup.ferrari");
});
test("the IDB fake refuses a store with another keyPath and a lower version", async () => {
  const idb = database();
  idb.seed("apex26-store", "kv", [], { version: 2, keyPath: "id" });
  const low = idb.open("apex26-store", 1); let err;
  await new Promise((r) => { low.onerror = (e) => { err = e.target.error; r(); }; });
  assert.equal(err.name, "VersionError");
  const ok = idb.open("apex26-store", 2); await new Promise((r) => { ok.onsuccess = r; });
  let upgraded = false; ok.onupgradeneeded = () => { upgraded = true; };
  const tx = ok.result.transaction("kv", "readwrite");
  assert.throws(() => tx.objectStore("kv").put({ k: "a" }), { name: "DataError" });
  assert.throws(() => ok.result.createObjectStore("x"), { name: "InvalidStateError" });
  assert.equal(upgraded, false);
});

test("foreign writes, deletes and clear supersede failed JSON retry records", async () => {
  for (const op of ["write", "delete", "clear"]) {
    const h = boot(); await h.store.mirror.ready;
    h.block(true); h.store.write("setup.ferrari", { label: "old" }); h.store.write("other", "retry-me"); h.block(false);
    if (op === "write") h.disk.set("apex26.setup.ferrari", '{"label":"foreign"}'); else h.disk.delete("apex26.setup.ferrari");
    h.store.onForeignWrite({ key: op === "clear" ? null : "apex26.setup.ferrari", storageArea: h.storage });
    const r = h.store.retryFailed();
    assert.equal(r.retried, op === "clear" ? 0 : 1);
    assert.equal(h.storage.getItem("apex26.setup.ferrari"), op === "write" ? '{"label":"foreign"}' : null);
    await h.store.mirrorFlush();
  }
});
test("foreign ownership also prevents a queued garage mirror from replaying old data", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.block(true); h.store.write("setup.ferrari", { n: 1 }); h.block(false);
  h.disk.set("apex26.setup.ferrari", '{"n":2}'); h.store.onForeignWrite({ key: "apex26.setup.ferrari", storageArea: h.storage });
  await h.store.mirrorFlush();
  const row = h.idb.dbs.get("apex26-store").get("kv").get("apex26.setup.ferrari");
  assert.equal(row.v, '{"n":2}');
  h.disk.clear(); h.store.onForeignWrite({ key: null, storageArea: h.storage }); await h.store.mirrorFlush();
  assert.equal(h.idb.dbs.get("apex26-store").get("kv").get("apex26.setup.ferrari").v, null);
  const next = boot({ idb: h.idb }); await next.store.mirror.ready;
  assert.equal(next.store.get("setup.ferrari", null), null);
});
test("garage mirror allowlist restores quota-refused work, including presets, but excludes credentials and caches", async () => {
  const h = boot(); await h.store.mirror.ready; h.block(true);
  for (const k of ["setup.ferrari", "setupPresets.ferrari", "parts.mercedes", "livery.custom.custom", "customLogo"]) h.store.write(k, { authored: true });
  h.store.write("spotifyToken", "secret"); h.store.write("api.test", "cache"); await h.store.mirrorFlush();
  const rows = h.idb.dbs.get("apex26-store").get("kv"); assert.equal(rows.size, 5);
  const next = boot({ idb: h.idb }); await next.store.mirror.ready;
  assert.equal(next.store.get("setupPresets.ferrari").authored, true);
  assert.equal(next.store.get("spotifyToken", null), null);
});
test("garage mirrors enforce item, aggregate and key-count limits in transactions", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.store.write("customLogo", "x".repeat(270000));
  for (let i = 0; i < 5; i++) h.store.write("setup.team" + i, "x".repeat(240000));
  await h.store.mirrorFlush();
  assert.equal(h.store.mirror.skipped, 2); assert.ok(h.store.mirror.authoredBytes <= 2 * 1024 * 1024);
  const q = boot(); await q.store.mirror.ready;
  for (let i = 0; i < 100; i++) q.store.write("parts.t" + i, { n: i });
  await q.store.mirrorFlush(); assert.equal(q.store.mirror.authoredKeys, 96); assert.equal(q.store.mirror.skipped, 4);
});
// #13509 m3: the restore-side cap (store.js mirrorRestore) — an over-cap authored row is skipped, not restored.
test("restoring an over-cap authored mirror row skips it and still restores the rows under the cap", async () => {
  const idb = database();
  const big = "x".repeat(300000);   // (key + 300000 chars) × 2 bytes > the 512 KiB row cap
  idb.seed("apex26-store", "kv", [
    { k: "apex26.customLogo", v: JSON.stringify(big), lsOk: true },
    { k: "apex26.setup.ferrari", v: '{"n":7}', lsOk: true },
  ]);
  const h = boot({ idb });
  assert.equal(await h.store.mirror.ready, 1, "only the under-cap row is restored");
  assert.equal(h.store.mirror.skipped, 1);
  assert.equal(h.store.mirror.limitReason, "authored mirror limit");
  assert.equal(h.disk.has("apex26.customLogo"), false, "the over-cap row never reaches the disk");
  assert.equal(h.disk.get("apex26.setup.ferrari"), '{"n":7}');
  assert.equal(h.store.get("setup.ferrari").n, 7);
});
// #13509 m3: an IndexedDB open that never settles degrades to "no mirror" after MIRROR_OPEN_MS (4 s).
test("a mirror open that never fires times out at 4 s and the store runs localStorage-only", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const opens = [];
  const idb = { open() { const r = {}; opens.push(r); return r; } };   // no onsuccess, onerror or onblocked ever
  const h = boot({ idb });
  let n = "pending";
  h.store.mirror.ready.then((v) => { n = v; });
  await tick();
  assert.equal(opens.length, 1);
  t.mock.timers.tick(3999);
  await tick();
  assert.equal(n, "pending", "still opening before MIRROR_OPEN_MS");
  assert.equal(h.store.mirror.settled, false);
  t.mock.timers.tick(1);
  await tick(); await tick();
  assert.equal(n, 0, "the restore resolves with nothing restored");
  assert.equal(h.store.mirror.supported, false);
  assert.equal(h.store.mirror.settled, true);
  h.store.write("setup.ferrari", { n: 3 });
  assert.equal(h.disk.get("apex26.setup.ferrari"), '{"n":3}', "writes still land in localStorage");
  assert.equal(h.store.get("setup.ferrari").n, 3);
  t.mock.timers.reset();
});
test("authored mirror catches a foreign write even before its storage event arrives", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.store.write("setup.ferrari", { n: 1 }); h.disk.set("apex26.setup.ferrari", '{"n":99}');
  await h.store.mirrorFlush(); assert.equal(h.idb.dbs.get("apex26-store").get("kv").has("apex26.setup.ferrari"), false);
});
function points(h, extra = {}) {
  vm.runInContext(src("js/career/team-identity.js"), h.c, { filename: absSrc("js/career/team-identity.js") });
  vm.runInContext(src("js/career/restore-points.js") + ";globalThis.Points=CareerRestorePoints", h.c, { filename: absSrc("js/career/restore-points.js") });
  return h.c.Points.create({ store: h.store, indexedDB: h.idb, localStorage: h.storage, ...extra });
}
const save = (round = 0, flavour = "driver") => ({ v: 1, flavour, year: 2026, team: flavour === "myteam" ? "custom" : "haas", money: 100 + round, season: { round, pts: {}, teamPts: {}, results: [] } });
test("storage health and lazy restore history survive denied getters and recover without reload", async () => {
  const h = boot(); await h.store.mirror.ready;
  vm.runInContext(src("js/career/restore-points.js") + ";globalThis.Points=CareerRestorePoints", h.c, { filename: absSrc("js/career/restore-points.js") });
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  let denied = true;
  for (const [key, value] of [["indexedDB", h.idb], ["localStorage", h.storage]]) {
    Object.defineProperty(h.c, key, { configurable: true, get() {
      if (denied) throw Object.assign(new Error("Denied"), { name: "SecurityError" });
      return value;
    } });
  }
  assert.equal((await h.c.Health.inspect()).ok, false, "real lazy history must not escape the report's storage guard");
  assert.equal((await h.c.Points.list("driver", 0)).ok, false);
  denied = false;
  assert.equal((await h.c.Health.inspect()).ok, true);
  assert.equal((await h.c.Points.capture("driver", 0, save(1), { reason: "round" })).durable, true);
  const id = (await h.c.Points.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", save(5));
  denied = true;
  assert.equal((await h.c.Points.preview("driver", 0, id)).reason, "storage-unavailable");
  denied = false;
  const token = await h.c.Points.preview("driver", 0, id);
  assert.equal(token.ok, true);
  assert.equal((await h.c.Points.restore(token)).ok, true);
  assert.equal(h.store.get("career.driver.0").season.round, 1);
});
test("restore history is bounded per slot, captures only explicit boundaries and never fills primary storage", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h); const before = h.disk.size;
  assert.equal((await p.capture("driver", 0, save(), { reason: "autosave" })).ok, false);
  assert.equal((await p.capture("driver", 0, save(), { reason: "import" })).reason, "explicit-boundary-required", "no caller passes the bare import boundary");
  for (let r = 0; r < 5; r++) assert.equal((await p.capture("driver", 0, save(r), { reason: "round" })).durable, true);
  await p.capture("myteam", 1, save(9, "myteam"), { reason: "before-import" });
  assert.deepEqual(Array.from((await p.list("driver", 0)).items, (x) => x.summary.round), [4, 3, 2]);
  assert.equal((await p.list("myteam", 1)).items.length, 1); assert.equal(h.disk.size, before);
  assert.equal((await p.capture("driver", 0, { ...save(), large: "x".repeat(70000) }, { reason: "round" })).ok, false);
  assert.equal((await p.capture("driver", 0, { ...save(), v: 999 }, { reason: "round" })).ok, false);
});
test("restore preview requires its own token and refuses changed raw disk or revision", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  await p.capture("driver", 0, save(1), { reason: "round" }); const id = (await p.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", save(5));
  assert.equal((await p.restore({ ok: true })).reason, "preview-required");
  let token = await p.preview("driver", 0, id); h.store.write("career.driver.0", save(6));
  assert.equal((await p.restore(token)).reason, "slot-changed");
  token = await p.preview("driver", 0, id); h.disk.set("apex26.career.driver.0", JSON.stringify(save(7)));
  assert.equal((await p.restore(token)).reason, "slot-changed");
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).season.round, 7); await h.store.mirrorFlush();
});
test("confirmed restore saves a replacement checkpoint and the selected progress, with no active-career overwrite", async () => {
  const h = boot(); await h.store.mirror.ready; let engaged = false; const p = points(h, { inCareer: () => engaged });
  await p.capture("driver", 0, save(1), { reason: "round" }); const id = (await p.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", save(5)); const token = await p.preview("driver", 0, id);
  engaged = true; assert.equal((await p.restore(token)).reason, "leave-career-first"); engaged = false;
  const r = await p.restore(await p.preview("driver", 0, id)); assert.equal(r.ok, true); assert.equal(r.durable, true);
  assert.equal(h.store.get("career.driver.0").season.round, 1);
  assert.ok((await p.list("driver", 0)).items.some((x) => x.summary.round === 5 && x.reason === "before-restore")); await h.store.mirrorFlush();
});
test("restore refuses to replace setup sheets that the undo point cannot keep", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const slot = "career.driver.0", sheet = "careerSetup.driver.0.haas", extra = "careerSetup.driver.0.ferrari";
  h.store.write(sheet, { wingF: 2 });
  const { id } = await p.capture("driver", 0, save(1), { reason: "round" });
  h.store.write(slot, save(5));
  h.store.write(sheet, { wingF: 9 });
  h.store.write(extra, { pad: "x".repeat(5000) });
  const before = new Map(h.disk);
  const result = await p.restore(await p.preview("driver", 0, id));
  assert.equal(result.reason, "invalid-or-too-large");
  assert.equal(result.ok, false);
  assert.deepEqual(h.disk, before);
  assert.equal((await p.list("driver", 0)).items.length, 1);
  await h.store.mirrorFlush();
});
test("restore reports a durable career separately from a quota-refused setup sheet", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const sheet = "careerSetup.driver.0.haas";
  h.store.write("career.driver.0", save(1));
  h.store.write(sheet, { wingF: 2 });
  assert.equal((await p.capture("driver", 0, save(1), { reason: "round" })).durable, true);
  const id = (await p.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", save(5));
  h.store.write(sheet, { wingF: 9 });
  const write = h.store.write.bind(h.store);
  h.store.write = (key, value) => key === sheet ? { ok: true, durable: false, reason: "QuotaExceededError" } : write(key, value);
  const result = await p.restore(await p.preview("driver", 0, id));
  assert.equal(result.reason, "sheets-partial");
  assert.equal(result.primaryDurable, true);
  assert.equal(result.reloadRequired, true);
  assert.deepEqual(Array.from(result.sheetsFailed), [sheet]);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).season.round, 1);
  assert.equal(JSON.parse(h.disk.get("apex26." + sheet)).wingF, 9);
  assert.ok((await p.list("driver", 0)).items.some(row => row.reason === "before-restore"));
  await h.store.mirrorFlush();
});
test("restore leaves the previous durable slot and every setup sheet intact if the slot write runs out of storage", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const slot = "career.driver.0", sheet = "careerSetup.driver.0.haas", extra = "careerSetup.driver.0.ferrari";
  h.store.write(slot, save(1));
  h.store.write(sheet, { wingF: 2 });
  await p.capture("driver", 0, save(1), { reason: "round" });
  const id = (await p.list("driver", 0)).items[0].id;
  h.store.write(slot, save(5));
  h.store.write(sheet, { wingF: 9 });
  h.store.write(extra, { wingF: 7 });
  const set = h.storage.setItem.bind(h.storage);
  h.storage.setItem = (key, value) => {
    if (key === "apex26." + slot) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    return set(key, value);
  };
  const result = await p.restore(await p.preview("driver", 0, id));
  assert.equal(result.ok, false);
  assert.equal(result.reloadRequired, false);
  assert.equal(h.store.get(slot).season.round, 5);
  assert.equal(JSON.parse(h.disk.get("apex26." + sheet)).wingF, 9);
  assert.equal(JSON.parse(h.disk.get("apex26." + extra)).wingF, 7);
  await h.store.mirrorFlush();
});
test("#7310 R12 restore point clean tolerates missing SaveMigrate", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  h.c.SaveMigrate = undefined;
  assert.equal((await p.capture("driver", 0, save(1), { reason: "round" })).ok, false);
});

test("#7310 R7 listing restore points trusts stored json without re-migrating every row", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  const origMigrate = h.c.SaveMigrate.migrateCareer;
  for (const round of [1, 2, 3]) assert.ok((await p.capture("driver", 0, save(round), { reason: "round" })).durable);
  let migrates = 0;
  h.c.SaveMigrate = Object.assign({}, h.c.SaveMigrate, { migrateCareer(c) {
    migrates++;
    return origMigrate(c);
  } });
  const items = (await p.list("driver", 0)).items;
  assert.equal(items.length, 3);
  assert.equal(migrates, 0, "read path should not migrate every stored point on each list");
});

test("#7310 R7 corrupt stored restore point is dropped on read", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  for (const round of [1, 2, 3]) assert.ok((await p.capture("driver", 0, save(round), { reason: "round" })).durable);
  const history = h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  history[1].json = "{invalid";
  assert.deepEqual(Array.from((await p.list("driver", 0)).items, (x) => x.summary.round), [3, 1]);
});

test("round capture validates history only until the retained slots are full", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  const capture = (round) => p.capture("driver", 0, save(round), { reason: "round" });
  for (const round of [1, 2, 3]) assert.ok((await capture(round)).durable);
  const history = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  const oldest = history()[2].json;
  let oldestReads = 0;
  h.c.JSON = { stringify: JSON.stringify, parse(raw) {
    if (raw === oldest) oldestReads++;
    return JSON.parse(raw);
  } };
  assert.ok((await capture(4)).durable);
  assert.equal(oldestReads, 0, "the evicted snapshot never needs to be parsed or migrated");
  history()[1].json = "{invalid";
  assert.ok((await capture(5)).durable);
  assert.deepEqual(Array.from((await p.list("driver", 0)).items, (x) => x.summary.round), [5, 4, 2]);
});
// #12466 P3: list() reused nothing from validItems' parse, and a refused boundary still cleaned (stringified) the save.
test("list parses each stored point once; a refused-reason capture serialises nothing", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  for (const round of [1, 2, 3]) assert.ok((await p.capture("driver", 0, save(round), { reason: "round" })).durable);
  const before = Array.from((await p.list("driver", 0)).items, (x) => x.summary);
  const stored = new Set(h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items.map((x) => x.json));
  const parses = new Map(); let stringifies = 0;
  h.c.JSON = { stringify(...a) { stringifies++; return JSON.stringify(...a); }, parse(raw) {
    if (stored.has(raw)) parses.set(raw, (parses.get(raw) || 0) + 1);
    return JSON.parse(raw);
  } };
  const after = Array.from((await p.list("driver", 0)).items, (x) => x.summary);
  assert.deepEqual(after, before, "summaries unchanged");
  assert.deepEqual(Array.from(parses.values()), [1, 1, 1], "each stored point parsed once");
  stringifies = 0;
  assert.equal((await p.capture("driver", 0, save(4), { reason: "autosave" })).reason, "explicit-boundary-required");
  assert.equal(stringifies, 0, "the boundary check runs before clean() serialises the save");
});
test("history transaction abort leaves prior points intact and reports unavailable history", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  await p.capture("driver", 0, save(1), { reason: "round" }); h.idb.failNext();
  assert.equal((await p.capture("driver", 0, save(2), { reason: "round" })).durable, false);
  assert.equal((await p.list("driver", 0)).items[0].summary.round, 1);
});
test("storage health reports measured categories; cleanup preserves every authored key and failed save", async () => {
  const h = boot(); await h.store.mirror.ready;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  h.block(true); h.store.write("unrelated", "unsaved"); h.block(false);
  for (const k of ["api.one", "realrace.two", "setup.ferrari", "career.driver.0", "ghost.monza", "customTracks", "customTeam"]) h.disk.set("apex26." + k, "xx");
  const o = { store: h.store, localStorage: h.storage, storage: { estimate: async () => ({ usage: 2000, quota: 10000 }) } };
  const r = await h.c.Health.inspect(o); assert.equal(r.estimate.usage, 2000); assert.equal(r.failed.length, 1);
  assert.ok(r.categories.some((x) => x.name === "Authored circuits"));
  const cleanup = h.c.Health.cleanup(o); assert.equal(cleanup.removed, 2); assert.equal(cleanup.ok, true);
  for (const k of ["setup.ferrari", "career.driver.0", "ghost.monza", "customTracks", "customTeam"]) assert.equal(h.disk.get("apex26." + k), "xx");
  assert.equal(h.store.writeFailed(), "QuotaExceededError");
});
test("storage health groups inputGhost with Laps and ghosts", async () => {
  const h = boot(); await h.store.mirror.ready;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  for (const k of ["ghost.monza", "inputGhost.v1", "ttlb.monza"]) h.disk.set("apex26." + k, "xx");
  const r = await h.c.Health.inspect({ store: h.store, localStorage: h.storage });
  const laps = r.categories.find((x) => x.name === "Laps and ghosts");
  assert.ok(laps, "Laps and ghosts category present");
  assert.equal(laps.keys, 3, "ghost + inputGhost + ttlb");
  const other = r.categories.find((x) => x.name === "Other settings and data");
  assert.equal(other ? other.keys : 0, 0, "inputGhost must not ghost under Other");
});
test("storage-health UI does no measurements or prompts until opened, and remains operable", async () => {
  const dom = makeDom(); let estimates = 0, prompts = 0;
  const h = boot(); await h.store.mirror.ready;
  h.c.document = dom.document; h.c.navigator = { storage: { estimate: async () => { estimates++; return { usage: 10, quota: 100 }; }, persist: () => { prompts++; } } };
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const host = dom.byId("test-health-host"), handle = h.c.Health.mount(host, { store: h.store });
  assert.equal(estimates, 0); assert.equal(prompts, 0);
  const fold = handle.root;
  assert.equal(fold.tagName, "DETAILS"); assert.equal(fold.children[0].tagName, "SUMMARY");
  assert.equal(!!fold.open, false);
  fold.open = true; dom.dispatch(fold, { type: "toggle" }); await tick();
  assert.equal(estimates, 1); assert.equal(prompts, 0);
  fold.open = false; dom.dispatch(fold, { type: "toggle" }); await tick();
  assert.equal(estimates, 1);
});
test("restore history keeps its keyboard trigger focusable and announces empty or failed reads", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  let finish, reads = 0;
  const api = { list() { reads++; return new Promise(resolve => { finish = resolve; }); } };
  const health = h.c.Health.mount(dom.byId("health-history"), { store: h.store, restorePoints: api });
  const [, slot, show, list, feedback] = health.root.children[1].children.at(-1).children;
  assert.equal(feedback?.getAttribute("aria-live"), "polite", "region exists before requesting history");
  slot.value = "driver.0";
  show.focus();
  const pending = show.onclick();
  assert.ok(!show.disabled, "native disabled drops keyboard focus");
  assert.equal(show.getAttribute("aria-disabled"), "true");
  await show.onclick();
  assert.equal(reads, 1);
  finish({ ok: true, items: [] }); await pending;
  assert.notEqual(show.getAttribute("aria-disabled"), "true");
  assert.equal(feedback.getAttribute("aria-live"), "polite");
  assert.equal(feedback.children[0].textContent, "No restore points for this slot yet.");
  const retry = show.onclick();
  slot.focus();
  finish({ ok: false }); await retry;
  assert.equal(feedback.children[0].textContent, "Restore history could not be read.");
  assert.equal(dom.document.activeElement, slot, "completion must not steal focus back");
  const stale = show.onclick();
  slot.value = "driver.1";
  slot.onchange();
  finish({ ok: true, items: [] }); await stale;
  assert.equal(feedback.children.length, 0);
  assert.equal(list.getAttribute("aria-live"), null);
  assert.equal(feedback.getAttribute("aria-live"), "polite");
});
test("storage report and clear-cache keep focus while working and ignore a second press (#14762)", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  const waiting = [];
  h.c.navigator = { storage: { estimate: () => new Promise(resolve => waiting.push(() => resolve({ usage: 1, quota: 2 }))) } };
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const panel = h.c.Health.mount(dom.byId("health-focus"), { store: h.store }).root.children[1];
  for (const b of [panel.children[2], panel.children[3]]) {
    waiting.length = 0;
    b.focus();
    const pending = b.onclick();
    assert.ok(!b.disabled, "native disabled drops keyboard focus: " + b.textContent);
    assert.equal(b.getAttribute("aria-disabled"), "true");
    await b.onclick();
    assert.equal(waiting.length, 1, "a second press starts nothing: " + b.textContent);
    waiting[0](); await pending;
    assert.equal(b.getAttribute("aria-disabled"), null);
    assert.equal(dom.document.activeElement, b);
  }
});
test("changing restore slots permits a new read while the previous slot is pending", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const reads = [];
  const api = { list(f, i) { return new Promise((resolve, reject) => reads.push({ f, i, resolve, reject })); } };
  const health = h.c.Health.mount(dom.byId("health-slots"), { store: h.store, restorePoints: api });
  const [, slot, show, , feedback] = health.root.children[1].children.at(-1).children;
  slot.value = "driver.0";
  const first = show.onclick();
  slot.value = "myteam.2";
  slot.onchange();
  const second = show.onclick();
  assert.deepEqual(reads.map(r => [r.f, r.i]), [["driver", 0], ["myteam", 2]]);
  reads[0].resolve({ ok: true, items: [] }); await first;
  assert.equal(feedback.children.length, 0);
  assert.equal(show.getAttribute("aria-disabled"), "true");
  await show.onclick();
  assert.equal(reads.length, 2);
  reads[1].reject(new Error("unavailable")); await second;
  assert.equal(show.getAttribute("aria-disabled"), null);
  assert.equal(feedback.children[0].textContent, "Restore history could not be read.");
});
test("cancelling a career restore keeps both rows and returns focus without applying a save", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const items = [2, 1].map(round => ({ id: String(round), at: round, reason: "round", summary: { year: 2026, round } }));
  let lists = 0, restores = 0;
  const api = {
    async list() { lists++; return { ok: true, items }; },
    async preview(f, i, id) { return { ok: true, point: items.find(item => item.id === id).summary }; },
    async restore() { restores++; return { ok: true, durable: true }; }
  };
  const health = h.c.Health.mount(dom.byId("health-cancel"), { store: h.store, restorePoints: api });
  const history = health.root.children[1].children.at(-1);
  const [, slot, show, list] = history.children;
  slot.value = "driver.0";
  await show.onclick();
  const rows = Array.from(list.children);
  assert.equal(rows.length, 2);
  await rows[1].onclick();
  const cancel = list.children[0].children.at(-1);
  assert.equal(cancel.textContent, "CANCEL");
  assert.equal(dom.document.activeElement, cancel);
  cancel.onclick();
  assert.deepEqual(list.children, rows);
  assert.equal(dom.document.activeElement, rows[1]);
  assert.equal(restores, 0);
  assert.equal(lists, 1);
  await rows[0].onclick();
  assert.equal(list.children[0].children[1].textContent, "RESTORE THIS POINT");
});
for (const completionOrder of [["first", "latest"], ["latest", "first"]]) {
  test(`career restore preview keeps the latest selection when ${completionOrder[0]} finishes first`, async () => {
    const h = boot(); await h.store.mirror.ready;
    const dom = makeDom(); h.c.document = dom.document;
    vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
    const items = [
      { id: "first", at: 2, reason: "round", summary: { year: 2026, round: 4 } },
      { id: "latest", at: 1, reason: "round", summary: { year: 2026, round: 2 } },
    ];
    const resolvePreview = new Map();
    const api = {
      async list() { return { ok: true, items }; },
      preview(f, i, id) { return new Promise(resolve => resolvePreview.set(id, resolve)); },
    };
    const health = h.c.Health.mount(dom.byId("health-preview-order"), { store: h.store, restorePoints: api });
    const [, slot, show, list] = health.root.children[1].children.at(-1).children;
    slot.value = "driver.0";
    await show.onclick();
    const rows = Array.from(list.children);
    const pending = { first: rows[0].onclick(), latest: rows[1].onclick() };
    for (const id of completionOrder) {
      resolvePreview.get(id)({ ok: true, point: items.find(item => item.id === id).summary });
      await pending[id];
    }
    const confirmation = list.children[0];
    assert.equal(confirmation.children[0].textContent, "Replace this slot's current progress (empty) with 2026, round 3?",
      "the newer selection should own the confirmation");
    const cancel = confirmation.children.at(-1);
    assert.equal(dom.document.activeElement, cancel);
    cancel.onclick();
    assert.deepEqual(list.children, rows);
    assert.equal(dom.document.activeElement, rows[1]);
    const retry = rows[0].onclick();
    resolvePreview.get("first")({ ok: true, point: items[0].summary });
    await retry;
    assert.equal(list.children[0].children[0].textContent, "Replace this slot's current progress (empty) with 2026, round 5?",
      "the restored rows should still accept a new selection");
  });
}
test("a durable career with unsaved setup sheets offers reload and identifies the slot", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const summary = { year: 2026, round: 1 };
  let complete;
  const api = {
    async list() { return { ok: true, items: [{ id: "point", at: 1, reason: "round", summary }] }; },
    async preview() { return { ok: true, point: summary }; },
    restore() { return new Promise(resolve => { complete = resolve; }); }
  };
  const health = h.c.Health.mount(dom.byId("health-partial"), { store: h.store, restorePoints: api });
  const [, slot, show, list] = health.root.children[1].children.at(-1).children;
  slot.value = "driver.1"; await show.onclick(); await list.children[0].onclick();
  const pending = list.children[0].children[1].onclick();
  assert.equal(slot.disabled, true);
  assert.equal(show.disabled, true);
  complete({ ok: false, durable: false, reason: "sheets-partial", primaryDurable: true,
    sheetsFailed: ["careerSetup.driver.1.haas"] });
  await pending;
  assert.equal(slot.disabled, false);
  assert.equal(show.disabled, false);
  assert.match(list.children[0].children[0].textContent, /Driver slot 2 was saved.*haas/);
  assert.equal(dom.document.activeElement.textContent, "RELOAD SAVED CAREER");
});
test("RESTORE THIS POINT keeps focus while restoring and a second press starts nothing (#14856)", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const summary = { year: 2026, round: 1 };
  let complete, restores = 0;
  const api = {
    async list() { return { ok: true, items: [{ id: "point", at: 1, reason: "round", summary }] }; },
    async preview() { return { ok: true, point: summary }; },
    restore() { restores++; return new Promise(resolve => { complete = resolve; }); }
  };
  const health = h.c.Health.mount(dom.byId("health-busy"), { store: h.store, restorePoints: api });
  const [, slot, show, list] = health.root.children[1].children.at(-1).children;
  slot.value = "driver.0"; await show.onclick(); await list.children[0].onclick();
  const accept = list.children[0].children[1];
  accept.focus();
  const pending = accept.onclick();
  assert.ok(!accept.disabled, "native disabled drops keyboard focus");
  assert.equal(accept.getAttribute("aria-disabled"), "true");
  assert.equal(dom.document.activeElement, accept);
  await accept.onclick();
  assert.equal(restores, 1, "the second press restored nothing");
  complete({ ok: false, durable: false, reason: "conflict" });
  await pending;
  assert.equal(dom.document.activeElement, show, "a failed restore hands focus to VIEW RESTORE POINTS");
  assert.equal(show.disabled, false);
});
test("storage health tolerates denied storage getters and keeps report and cleanup controls usable", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(`
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw Object.assign(new Error("denied"), { name: "SecurityError" }); } });
    globalThis.navigator = {};
    Object.defineProperty(navigator, "storage", { get() { throw Object.assign(new Error("denied"), { name: "SecurityError" }); } });
  `, h.c);
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const report = await h.c.Health.inspect();
  assert.equal(report.ok, false); assert.equal(report.reason, "local-storage-unavailable");
  assert.equal(report.estimateUnavailable, true);
  assert.equal(h.c.Health.cleanup().ok, false);
  const handle = h.c.Health.mount(dom.byId("health-denied-storage"), { store: h.store });
  const panel = handle.root.children[1], status = panel.children[0], refresh = panel.children[2], clear = panel.children[3];
  await handle.refresh(); assert.equal(refresh.disabled, false);
  assert.ok(panel.children[1].children[0].textContent.includes("could not be read"));
  await clear.onclick(); assert.equal(clear.disabled, false); assert.equal(refresh.disabled, false);
  assert.equal(status.textContent.includes("could not be removed"), true);
  // A failure in a health provider must not strand the buttons either.
  const failing = h.c.Health.mount(dom.byId("health-failing-history"), { store: h.store, restorePoints: { health() { throw Error("history unavailable"); } } });
  const fp = failing.root.children[1]; await failing.refresh();
  assert.equal(fp.children[2].disabled, false); assert.ok(fp.children[0].textContent.includes("report is unavailable"));
  await fp.children[3].onclick(); assert.equal(fp.children[3].disabled, false);
});
test("history unavailable and active-career preview are explicit refusals", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h, { indexedDB: { open() { throw Error("blocked"); } } });
  assert.equal((await p.capture("driver", 0, save(), { reason: "round" })).reason, "history-unavailable");
  const active = h.c.Points.create({ store: h.store, indexedDB: h.idb, localStorage: h.storage, inCareer: () => true });
  assert.equal((await active.preview("driver", 0, "unknown")).reason, "leave-career-first");
});


test("engaging a career while pre-restore history commits cannot overwrite the active slot", async () => {
  const h = boot(); await h.store.mirror.ready; let engaged = false;
  const p = points(h, { inCareer: () => engaged });
  await p.capture("driver", 0, save(1), { reason: "round" });
  const id = (await p.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", save(5));
  const token = await p.preview("driver", 0, id);
  const pending = p.restore(token); // awaits the before-restore IndexedDB commit
  engaged = true;
  const result = await pending;
  assert.equal(result.reason, "leave-career-first");
  assert.equal(result.ok, false);
  assert.equal(h.store.get("career.driver.0").season.round, 5);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).season.round, 5);
  await h.store.mirrorFlush();
});


test("failed authored mirror cannot replace a newer primary after restart before its writer flushed", async () => {
  const h = boot({ initial: [["apex26.setup.ferrari", '{"n":0}']] }); await h.store.mirror.ready;
  h.block(true); h.store.write("setup.ferrari", { n: 1 }); await h.store.mirrorFlush(); h.block(false);
  const rows = h.idb.dbs.get("apex26-store").get("kv");
  assert.equal(rows.get("apex26.setup.ferrari").baseline, '{"n":0}');
  const fresh = boot({ idb: h.idb, initial: [["apex26.setup.ferrari", '{"n":2}']] });
  await fresh.store.mirror.ready;
  assert.equal(fresh.store.get("setup.ferrari").n, 2);
  assert.equal(fresh.disk.get("apex26.setup.ferrari"), '{"n":2}');
});
test("failed authored mirror still heals its exact failure baseline and a missing primary", async () => {
  for (const present of ['{"n":0}', null]) {
    const h = boot({ initial: [["apex26.setup.ferrari", '{"n":0}']] }); await h.store.mirror.ready;
    h.block(true); h.store.write("setup.ferrari", { n: 1 }); await h.store.mirrorFlush();
    const fresh = boot({ idb: h.idb, initial: present === null ? [] : [["apex26.setup.ferrari", present]] });
    await fresh.store.mirror.ready; assert.equal(fresh.store.get("setup.ferrari").n, 1); await fresh.store.mirrorFlush();
  }
});
test("legacy failed authored rows without a persisted baseline preserve an existing primary", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.idb.dbs.get("apex26-store").get("kv").set("apex26.setup.ferrari", { k: "apex26.setup.ferrari", v: '{"n":1}', lsOk: false });
  const fresh = boot({ idb: h.idb, initial: [["apex26.setup.ferrari", '{"n":2}']] }); await fresh.store.mirror.ready;
  assert.equal(fresh.store.get("setup.ferrari").n, 2);
});

test("a restore-point transaction that never settles is refused before import hangs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = boot(); await h.store.mirror.ready;
  h.idb.stallNextCommit();
  const p = points(h);
  const pending = p.capture("driver", 0, save(1), { reason: "before-import" });
  await tick();
  let settled = false;
  pending.then(() => { settled = true; });
  t.mock.timers.tick(7999);
  await tick();
  assert.equal(settled, false, "capture still pending before TX_MS");
  t.mock.timers.tick(1);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, "history-write-failed");
  t.mock.timers.reset();
});

test('capture health is per-slot, bounded, separate from primary durability and clears on success', async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  assert.equal(h.store.write('career.driver.0', save(1)).durable, true);
  h.idb.failNext();
  assert.equal((await p.capture('driver', 0, save(1), { reason: 'round' })).ok, false);
  assert.equal(p.health()[0].state, 'unavailable'); assert.equal(p.health()[0].reason, 'history-write-failed');
  assert.equal(h.store.failedKeys().length, 0, 'history failure does not invent primary save failure');
  await p.capture('myteam', 1, save(2, 'myteam'), { reason: 'round' });
  assert.equal(p.health().find(r => r.flavour === 'myteam').state, 'saved');
  await p.capture('driver', 0, { ...save(3), huge: 'x'.repeat(70000) }, { reason: 'round' });
  assert.equal(p.health().find(r => r.flavour === 'driver').reason, 'invalid-or-too-large');
  await p.capture('driver', 0, save(4), { reason: 'round' });
  const status = p.health().find(r => r.flavour === 'driver'); assert.equal(status.state, 'saved'); assert.equal(status.reason, null);
  status.state = 'corrupt'; assert.equal(p.health().find(r => r.flavour === 'driver').state, 'saved', 'status returns a detached snapshot');
  for (let i = 0; i < 20; i++) await p.capture('driver', 999 + i, save(), { reason: 'round' });
  assert.equal(p.health().length, 2, 'invalid keys cannot expand health storage');
  vm.runInContext(src('js/ui/save-health.js') + ';globalThis.Health=SaveHealth', h.c, { filename: absSrc("js/ui/save-health.js") });
  const report = await h.c.Health.inspect({ store: h.store, localStorage: h.storage, restorePoints: p });
  assert.equal(report.history.length, 2); assert.equal(report.failed.length, 0);
  await h.store.mirrorFlush();
});

test('older capture completion cannot overwrite newer failure health, and UI labels history independently', async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const older = p.capture('driver', 0, save(1), { reason: 'round' });
  await p.capture('driver', 0, { ...save(2), huge: 'x'.repeat(70000) }, { reason: 'round' });
  await older;
  assert.equal(p.health()[0].reason, 'invalid-or-too-large');
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src('js/ui/save-health.js') + ';globalThis.Health=SaveHealth', h.c, { filename: absSrc("js/ui/save-health.js") });
  const handle = h.c.Health.mount(dom.byId('health-history-owner'), { store: h.store, restorePoints: p });
  handle.root.open = true; dom.dispatch(handle.root, { type: "toggle" }); await tick();
  const text = n => n.textContent + [...(n.children || [])].map(text).join(' ');
  assert.match(text(handle.root), /restore point unavailable \(invalid-or-too-large\)/);
  assert.match(text(handle.root), /Primary save status is separate/);
  assert.match(text(handle.root), /No failed primary writes/);
});


function career(h) {
  h.c.Teams = { POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], isReal: (t) => t.id !== "custom",
    LIST: [{ id: "haas", tier: 4, stats: {}, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] }] };
  h.c.Tracks = { LIST: [{ id: "a" }], SEASON: [{ id: "a" }], seasonIndex: () => 0 };
  h.c.Parts = { CATALOG: [], getFactorySetup: () => ({}), getCost: () => 0 };
  for (const file of ["js/core/hash32.js", "js/core/mat4.js", "js/data/driver-ratings.js", "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js"])
    vm.runInContext(src(file), h.c, { filename: absSrc(file) });
  return vm.runInContext("Career", h.c);
}
test("refused calendar adoption cannot enter the mirror or remove scored progress after recovery and reload", async () => {
  for (const ids of [["a", "gone"], ["gone"]]) {
    const key = "apex26.career.driver.0", original = save(1);
    original.season.calIds = ids; original.season.pts = { "haas:0": 25 };
    original.season.finishes = { "haas:0": [1] }; original.results = [{ r: 0, p: 1, pts: 25 }];
    const raw = JSON.stringify(original, null, 2);
    const h = boot({ initial: [[key, raw]] }); await h.store.mirror.ready;
    const c = career(h);
    // Establish the original checkpoint so recovery from a missing primary
    // proves the scored save survives, as well as protecting an existing primary.
    h.store.write("career.driver.0", original); await h.store.mirrorFlush();
    h.disk.set(key, raw); c.load();
    h.block(true); assert.equal(c.planning().adopt(), false); await h.store.mirrorFlush();
    const row = h.idb.dbs.get("apex26-store").get("kv").get(key);
    assert.deepEqual(JSON.parse(row.v), original); assert.equal(row.lsOk, true);
    assert.deepEqual(Array.from(h.store.get("career.driver.0").season.calIds), ids);
    h.block(false); assert.equal(h.store.retryFailed().retried, 0); assert.equal(h.disk.get(key), raw);
    for (const initial of [[[key, raw]], []]) {
      const fresh = boot({ idb: h.idb, initial }); await fresh.store.mirror.ready;
      const reloaded = career(fresh); reloaded.load();
      assert.deepEqual(Array.from(reloaded.data().season.calIds), ids);
      assert.equal(reloaded.data().results.length, 1); assert.equal(reloaded.data().season.pts["haas:0"], 25);
      assert.deepEqual(Array.from(reloaded.data().season.finishes["haas:0"]), [1]);
      assert.equal(reloaded.conflicted(), true); await fresh.store.mirrorFlush();
    }
  }
});
// #14980: mirrorRestore left any present disk string alone, so truncated bytes in a slot nothing had read yet
// blocked their own backup; the first read then dropped them and the slot showed EMPTY over a good row.
test("a truncated save in a non-live slot is restored from its backup row, not left to read as empty (#14980)", async () => {
  const key = "apex26.career.driver.1", good = save(4);
  const h = boot(); await h.store.mirror.ready;
  h.store.write("career.driver.1", good); await h.store.mirrorFlush();
  const live = ["apex26.career.driver.0", JSON.stringify(save(1))];
  const fresh = boot({ idb: h.idb, initial: [live, ["apex26.careerSlot", JSON.stringify("driver:0")], [key, JSON.stringify(good).slice(0, 40)]] });
  const c = career(fresh); c.load();
  assert.equal(await fresh.store.mirror.ready, 1, "the unreadable slot is restored");
  assert.deepEqual(JSON.parse(fresh.disk.get(key)), good);
  assert.equal(fresh.store.get("career.driver.1", null).money, good.money, "the slot reads as the backed-up career");
  assert.equal(c.data().money, save(1).money, "the live slot is untouched");
  // A readable present value is still the newer truth.
  const newer = save(6), kept = boot({ idb: h.idb, initial: [[key, JSON.stringify(newer)]] });
  assert.equal(await kept.store.mirror.ready, 0);
  assert.equal(kept.store.get("career.driver.1", null).money, newer.money);
});
test("ordinary quota-refused career saves keep session progress, retry and mirror recovery", async () => {
  const h = boot(); await h.store.mirror.ready; const c = career(h);
  h.store.write("career.driver.0", save()); c.load(); h.block(true);
  c.data().money = 876; c.save();
  assert.equal(c.saveStatus().ok, true); assert.equal(c.saveStatus().durable, false);
  assert.equal(h.store.get("career.driver.0").money, 876);
  assert.ok(h.store.failedKeys().some((r) => r.key === "career.driver.0")); await h.store.mirrorFlush();
  const fresh = boot({ idb: h.idb, initial: [...h.disk] }); await fresh.store.mirror.ready;
  assert.equal(fresh.store.get("career.driver.0").money, 876);
  h.block(false); assert.equal(h.store.retryFailed().durable, true);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).money, 876); await h.store.mirrorFlush();
});
test("supported MY TEAM emblems retain round history and before-restore undo at the identity size limit", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const old = save(1, "myteam"), latest = save(5, "myteam");
  const prefix = "data:image/png;base64,", logo = prefix + "A".repeat(400000 - prefix.length);
  latest.myTeamIdentity = { customLogo: logo, "livery.custom": "my-paint" };
  assert.equal(vm.runInContext("CareerTeamIdentity.value", h.c)("customLogo", logo), logo);
  assert.equal((await p.capture("myteam", 0, old, { reason: "round" })).durable, true);
  const oldId = (await p.list("myteam", 0)).items[0].id;
  assert.equal((await p.capture("myteam", 0, latest, { reason: "round" })).durable, true);
  const latestId = (await p.list("myteam", 0)).items[0].id;
  h.store.write("career.myteam.0", latest);
  assert.equal((await p.restore(await p.preview("myteam", 0, oldId))).durable, true);
  assert.equal(h.store.get("career.myteam.0").season.round, 1);
  const latestPoint = (await p.list("myteam", 0)).items.find((r) => r.id === latestId);
  assert.equal(latestPoint.summary.round, 5);
  assert.ok(latestPoint.bytes > p.limits.progressBytes); assert.ok(latestPoint.bytes <= p.limits.snapshotBytes);
  assert.equal((await p.restore(await p.preview("myteam", 0, latestId))).durable, true);
  assert.equal(h.store.get("career.myteam.0").myTeamIdentity.customLogo, logo);
  assert.equal(h.store.get("career.myteam.0").myTeamIdentity["livery.custom"], "my-paint");
  assert.equal(p.limits.totalBytes, p.limits.perSlot * p.limits.snapshotBytes * 6);
  await h.store.mirrorFlush();
});
test("restoring an older MY TEAM point captures a large current emblem even without a prior large point", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  await p.capture("myteam", 0, save(1, "myteam"), { reason: "round" });
  const id = (await p.list("myteam", 0)).items[0].id;
  const current = { ...save(5, "myteam"), myTeamIdentity: { customLogo: "data:image/png;base64," + "A".repeat(70000) } };
  h.store.write("career.myteam.0", current);
  assert.equal((await p.restore(await p.preview("myteam", 0, id))).durable, true);
  const undo = (await p.list("myteam", 0)).items.find((r) => r.reason === "before-restore");
  assert.equal(undo.summary.round, 5);
  assert.equal((await p.restore(await p.preview("myteam", 0, undo.id))).durable, true);
  assert.equal(h.store.get("career.myteam.0").myTeamIdentity.customLogo, current.myTeamIdentity.customLogo);
  await h.store.mirrorFlush();
});
test("history identity allowance rejects invalid or excessive emblems and preserves the progress budget", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const prefix = "data:image/png;base64,", valid = prefix + "A".repeat(70000);
  for (const data of [
    { ...save(0, "myteam"), myTeamIdentity: { customLogo: "x".repeat(70000) } },
    { ...save(0, "myteam"), myTeamIdentity: { customLogo: prefix + "A".repeat(400000) } },
    { ...save(0, "myteam"), myTeamIdentity: { customLogo: valid }, huge: "x".repeat(70000) },
    { ...save(), myTeamIdentity: { customLogo: valid } },
  ]) {
    assert.equal((await p.capture(data.flavour, 0, data, { reason: "round" })).reason, "invalid-or-too-large");
    assert.equal((await p.list(data.flavour, 0)).items.length, 0);
  }
});

test("mirror reopens after unexpected close or an InvalidStateError without losing a quota-refused batch", async () => {
  for (const notify of [true, false]) {
    const h = boot(); await h.store.mirror.ready;
    const old = h.idb.handles[0];
    old.forceClose(notify);
    if (notify) assert.equal(h.store.mirror.supported, false);
    h.block(true); h.store.write("career.driver.0", save(8));
    if (!notify) {
      assert.equal(await h.store.mirrorFlush(), false);
      assert.equal(h.store.mirror.pending, 1, "failed transaction retains its batch");
      assert.equal(h.store.mirror.supported, false);
    }
    assert.equal(await h.store.mirrorFlush(), true);
    assert.equal(h.idb.handles.length, 2, "closed handles are never reused");
    assert.equal(h.store.mirror.pending, 0);
    const row = h.idb.dbs.get("apex26-store").get("kv").get("apex26.career.driver.0");
    assert.equal(JSON.parse(row.v).season.round, 8);
    assert.equal(row.lsOk, false);
    old.onclose();
    assert.equal(h.store.mirror.supported, true, "a late event from the old handle cannot poison its replacement");
  }
});

test("a non-owning tab cannot restore, mirror, retry, import or checkpoint career saves", async () => {
  const idb = database(), disk = new Map([["apex26.career.driver.0", JSON.stringify(save(1))]]);
  const owner = boot({ idb, disk, navigator: { locks: { request: (_n, _o, cb) => Promise.resolve().then(() => cb({})) } } });
  await owner.store.mirror.ready;
  owner.block(true); owner.store.write("career.driver.0", save(9));
  await owner.store.mirrorFlush();
  const viewer = boot({ idb, disk, navigator: { locks: { request: (_n, _o, cb) => Promise.resolve().then(() => cb(null)) } } });
  await viewer.store.mirror.ready;
  assert.equal(viewer.store.careerWriter.state, "busy");
  assert.equal(JSON.parse(disk.get("apex26.career.driver.0")).season.round, 1, "viewer restore never publishes primary bytes");
  viewer.store.onForeignWrite({ key: "apex26.career.driver.0", storageArea: viewer.storage });
  assert.equal(await viewer.store.mirrorFlush(), false, "storage events cannot mirror stale career bytes from a viewer");
  assert.equal((await points(viewer).capture("driver", 0, save(2), { reason: "round" })).reason, "writer-busy");
  viewer.c.Career = careerSlots;
  ensureM4(viewer.c);
  vm.runInContext(src("js/career/career-backup-merge.js"), viewer.c, { filename: absSrc("js/career/career-backup-merge.js") });
  vm.runInContext(src("js/career/career-backup.js") + ";globalThis.backup=CareerBackup", viewer.c, { filename: absSrc("js/career/career-backup.js") });
  assert.equal(viewer.c.backup.writeSlot("driver", 0, save(2)).reason, "writer-busy");
  assert.equal(viewer.c.backup.wipeAllSlots, undefined, "no test-only slot wipe export");
  assert.equal(viewer.store.write("career.driver.0", save(3)).reason, "writer-busy");
  assert.equal(viewer.store.retryFailed().retried, 0);
  const row = idb.dbs.get("apex26-store").get("kv").get("apex26.career.driver.0");
  assert.equal(JSON.parse(row.v).season.round, 9, "quota-refused owner's durable mirror is preserved");
});

function installSaveRetry(h) {
  const source = src("js/ui/select-screen.js");
  const begin = source.indexOf("const retrySave = () => {");
  const end = source.indexOf("let recoveryExporting", begin);
  assert.ok(begin >= 0 && end > begin);
  h.c.SeasonCal = { writeConflict: () => false, ...h.c.SeasonCal };
  vm.runInContext(source.slice(begin, end) + ";globalThis.retrySaveAction=retrySave", h.c, { filename: absSrc("js/ui/select-screen.js") });
}

test("SAVE RETRY leaves a career a newer build saved out of its verdict (#16044 V1)", async () => {
  const h = boot({ navigator: {} });
  await h.store.mirror.ready;
  const notices = [];
  h.c.G = { announce: message => notices.push(message) };
  h.c.hideSaveWarning = () => {}; h.c.showSaveWarning = () => {};
  h.c.Career = { data: () => ({}), save() {}, inCareer: () => true, saveStatus: () => ({ ok: false, durable: false, reason: "newer-version" }) };
  installSaveRetry(h);
  h.c.retrySaveAction();
  assert.deepEqual(notices, ["SAVE RESTORED"], "storage works; the career waits for the update");
});

test("SAVE RETRY rebases a refused ghost before a queued storage event", async () => {
  const key = "apex26.ghost.v1";
  for (const navigator of [{}, { locks: { request: (_n, _o, cb) => Promise.resolve().then(() => cb(null)) } }]) {
    const h = boot({ navigator });
    await h.store.mirror.ready;
    const notices = [], warnings = [], idle = [];
    h.c.requestIdleCallback = fn => idle.push(fn);
    h.c.G = { announce: message => notices.push(message) };
    h.c.hideSaveWarning = () => {};
    h.c.showSaveWarning = reason => warnings.push(reason);
    vm.runInContext(src("js/car/ghost.js"), h.c, { filename: absSrc("js/car/ghost.js") });
    const ghost = vm.runInContext("Ghost", h.c);
    installSaveRetry(h);
    ghost.setTrack("monza", "dry");
    ghost.startLap();
    for (let i = 0; i < 100; i++) ghost.record(i, i * 50, 0);
    assert.equal(ghost.finishLap(100), true);
    h.block(true);
    ghost.flush();
    assert.equal(h.store.writeFailed(), "QuotaExceededError");
    h.c.retrySaveAction();
    assert.deepEqual(warnings, ["QuotaExceededError"]);
    assert.deepEqual(notices, []);

    // A second tab persists two laps while the storage notification is queued.
    const fast = { ...ghost.snapshot(), time: 99 };
    const foreign = { "v2:monza:dry": fast, spa: { ...fast, time: 105 } };
    h.disk.set(key, JSON.stringify(foreign));
    h.block(false);
    h.c.retrySaveAction();
    assert.deepEqual(notices, ["SAVE RESTORED"]);
    assert.equal(h.store.writeFailed(), null);
    const saved = JSON.parse(h.disk.get(key));
    assert.equal(saved["v2:monza:dry"].time, 99);
    assert.deepEqual(saved.spa, JSON.parse(JSON.stringify(foreign.spa)));
    h.store.onForeignWrite({ key, storageArea: h.storage });
    for (const fn of idle) fn({ timeRemaining: () => 40 });
    ghost.flush();
    assert.equal(ghost.bestTime(), 99);
    assert.deepEqual(JSON.parse(h.disk.get(key)), saved);
  }
});

test("SAVE RETRY heals unrelated settings in a read-only career tab and still retries the owning career", async () => {
  for (const owns of [false, true]) {
    const h = boot({ navigator: { locks: { request: (_n, _o, cb) => Promise.resolve().then(() => cb(owns ? {} : null)) } } });
    await h.store.mirror.ready;
    const notices = [], warnings = []; let careerSaves = 0, hidden = 0, result;
    const career = save(2);
    h.c.Career = {
      data: () => career, inCareer: () => owns,
      save() { careerSaves++; result = h.store.write("career.driver.0", career); },
      saveStatus: () => result,
    };
    h.c.G = { season: null, announce: message => notices.push(message) };
    h.c.hideSaveWarning = () => { hidden++; };
    h.c.showSaveWarning = reason => warnings.push(reason);
    installSaveRetry(h);
    h.block(true); h.store.write("volume", 0.25);
    if (owns) h.c.Career.save();
    h.block(false); h.c.retrySaveAction();
    assert.equal(careerSaves, owns ? 2 : 0, "intentional career read-only state is not a failed save retry");
    assert.equal(h.storage.getItem("apex26.volume"), "0.25");
    if (owns) assert.equal(JSON.parse(h.storage.getItem("apex26.career.driver.0")).season.round, 2);
    assert.equal(hidden, 1);
    assert.deepEqual(warnings, []);
    assert.deepEqual(notices, ["SAVE RESTORED"]);
    assert.equal(h.store.writeFailed(), null);
    await h.store.mirrorFlush();
  }
});

test("SAVE RETRY clears after a quota miss when the live career is ended", async () => {
  const h = boot();
  await h.store.mirror.ready;
  const notices = [], warnings = []; let hidden = 0, result;
  const career = { ...save(2), ended: "retired" };
  h.c.Career = {
    data: () => career, inCareer: () => true,
    save() { result = { ok: false, durable: false, reason: "ended" }; },
    saveStatus: () => result,
  };
  h.c.G = { season: null, announce: message => notices.push(message) };
  h.c.hideSaveWarning = () => { hidden++; };
  h.c.showSaveWarning = reason => warnings.push(reason);
  installSaveRetry(h);
  h.block(true); h.store.write("volume", 0.25);
  h.block(false); h.c.retrySaveAction();
  assert.equal(h.storage.getItem("apex26.volume"), "0.25");
  assert.equal(hidden, 1, "an ended career is a read-only refusal, not a failed save");
  assert.deepEqual(warnings, []);
  assert.deepEqual(notices, ["SAVE RESTORED"]);
  assert.equal(h.store.writeFailed(), null);
  await h.store.mirrorFlush();
});

test("SAVE RETRY clears after a quota miss when the live season is lossy", async () => {
  const h = boot();
  await h.store.mirror.ready;
  const notices = [], warnings = []; let hidden = 0;
  h.c.Career = { data: () => null, inCareer: () => false };
  h.c.SeasonCal = {
    save: () => ({ ok: false, durable: false, reason: "unknown circuit" }),
  };
  h.c.G = { season: { round: 1 }, announce: message => notices.push(message) };
  h.c.hideSaveWarning = () => { hidden++; };
  h.c.showSaveWarning = reason => warnings.push(reason);
  installSaveRetry(h);
  h.block(true); h.store.write("volume", 0.25);
  h.block(false); h.c.retrySaveAction();
  assert.equal(h.storage.getItem("apex26.volume"), "0.25");
  assert.equal(hidden, 1, "a lossy season refusal is not a failed save retry");
  assert.deepEqual(warnings, []);
  assert.deepEqual(notices, ["SAVE RESTORED"]);
  assert.equal(h.store.writeFailed(), null);
  await h.store.mirrorFlush();
});

// #4997 — iOS WebKit drops IndexedDB connections behind a suspended Home Screen
// app. The close event is not reliable there (WebKit bugs 273827, 277615): the
// first sign is transaction() throwing InvalidStateError or an UnknownError abort.
test("restore points reopen after a dropped connection: close event, silent InvalidStateError, UnknownError abort", async () => {
  const drops = {
    "close event": (db) => db.forceClose(true),
    "silent drop": (db) => db.forceClose(false),
    "UnknownError abort": (_db, idb) => idb.loseNext(),
  };
  for (const [label, drop] of Object.entries(drops)) {
    const h = boot(); await h.store.mirror.ready; const p = points(h);
    assert.equal((await p.capture("driver", 0, save(1), { reason: "round" })).durable, true);
    const before = h.idb.handles.length, old = h.idb.handles[before - 1];
    drop(old, h.idb);
    const r = await p.capture("driver", 0, save(2), { reason: "round" });
    assert.equal(r.ok && r.durable, true, label + ": the round capture lands on a fresh connection");
    assert.equal(h.idb.handles.length, before + 1, label + ": the dead handle is never reused");
    assert.equal(p.health()[0].state, "saved", label);
    const listed = await p.list("driver", 0);
    assert.deepEqual(listed.items.map((x) => x.summary.round), [2, 1], label + ": the earlier point survives");
    // A read is the first operation to find the next drop.
    drop(h.idb.handles[h.idb.handles.length - 1], h.idb);
    const again = await p.list("driver", 0);
    assert.equal(again.ok, true, label + ": VIEW RESTORE POINTS reads after a drop");
    assert.equal(again.items.length, 2, label);
  }
});
test("a RESTORE after a dropped connection still keeps its before-restore point", async () => {
  const h = boot({ navigator: undefined }); await h.store.mirror.ready; const p = points(h, { inCareer: () => false });
  assert.equal(h.store.write("career.driver.0", save(1)).ok, true);
  await p.capture("driver", 0, save(1), { reason: "round" });
  h.store.write("career.driver.0", save(4));
  const id = (await p.list("driver", 0)).items[0].id;
  h.idb.handles[h.idb.handles.length - 1].forceClose(false);
  const token = await p.preview("driver", 0, id);
  assert.equal(token.ok, true);
  h.idb.handles[h.idb.handles.length - 1].forceClose(false);
  const done = await p.restore(token);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(h.store.get("career.driver.0").season.round, 1);
  assert.ok((await p.list("driver", 0)).items.some((x) => x.reason === "before-restore" && x.summary.round === 4));
  await h.store.mirrorFlush();
});
test("restore points fail closed while IndexedDB cannot be reopened, keep prior points, and recover without a reload", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  await p.capture("driver", 0, save(1), { reason: "round" });
  h.idb.handles[h.idb.handles.length - 1].forceClose(false); h.idb.down(true);
  const lost = await p.capture("driver", 0, save(2), { reason: "round" });
  assert.equal(lost.ok, false); assert.equal(lost.durable, false); assert.equal(lost.reason, "history-unavailable");
  assert.equal(p.health()[0].state, "unavailable");
  assert.equal((await p.list("driver", 0)).ok, false);
  h.idb.down(false);
  assert.equal((await p.capture("driver", 0, save(3), { reason: "round" })).durable, true);
  assert.deepEqual((await p.list("driver", 0)).items.map((x) => x.summary.round), [3, 1]);
});
test("mirror treats an UnknownError abort as a dead connection: the batch is kept and lands on a reopened handle", async () => {
  const h = boot(); await h.store.mirror.ready;
  h.block(true); h.store.write("career.driver.0", save(8));
  h.idb.loseNext();
  assert.equal(await h.store.mirrorFlush(), false);
  assert.equal(h.store.mirror.pending, 1, "the only durable copy of a quota-refused save is retained");
  assert.equal(h.store.mirror.supported, false, "the dead handle is forgotten");
  assert.equal(await h.store.mirrorFlush(), true);
  assert.equal(h.idb.handles.length, 2);
  assert.equal(JSON.parse(h.idb.dbs.get("apex26-store").get("kv").get("apex26.career.driver.0").v).season.round, 8);
  const next = boot({ idb: h.idb }); await next.store.mirror.ready;
  assert.equal(next.store.get("career.driver.0").season.round, 8, "the save survives the next launch");
});

test("write failure announces recovery immediately, then augments the still-open warning when Files loads", async () => {
  const source = src("js/ui/select-screen.js");
  const start = source.indexOf('const saveWarning = $("save-warning");');
  const end = source.indexOf("const retrySave =", start);
  const script = new vm.Script(source.slice(start, end), {filename: absSrc("js/ui/select-screen.js")});
  for (const recover of [true, false]) {
    const h = boot(), dom = makeDom();
    await h.store.mirror.ready;
    const banner = dom.byId("save-warning");
    banner.hidden = true;
    let done, loads = 0, mounts = 0;
    h.c.$ = id => dom.byId(id);
    h.c.SettingsExport = { ready() { loads++; return new Promise(resolve => { done = resolve; }); } };
    script.runInContext(h.c);
    assert.equal(loads, 0, "a healthy title does not need the Files bundle");
    h.block(true);
    h.store.write("testSetting", 1);
    h.store.write("otherSetting", 2);
    assert.equal(banner.hidden, false);
    assert.equal(loads, 1);
    assert.match(dom.byId("save-warning-detail").textContent, /QuotaExceededError/);
    if (recover) vm.runInContext("hideSaveWarning()", h.c);
    h.c.SaveHealth = { mount(node) { assert.equal(node, banner); mounts++; } };
    done(true); await tick();
    assert.equal(mounts, recover ? 0 : 1);
  }
});

function garageReset(h) {
  h.c.document = { querySelector: () => null };
  for (const file of ["js/data/settings-defaults.js", "js/data/garage-defaults.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js",
    "js/car/custom-liveries.js", "js/physics/consts.js", "js/garage/setup-tune.js", "js/ui/settings-export.js", "js/ui/settings-export-body.js"]) {
    vm.runInContext(src(file), h.c, { filename: absSrc(file) });
    if (file === "js/physics/consts.js") h.c.PhysicsConsts = h.c.window.PhysicsConsts;
  }
  return vm.runInContext("({ reset: SettingsExport.resetGarage, tune: SetupTune })", h.c);
}

test("garage reset clears quota-refused setups from retries and mirror before reload", async () => {
  const h = boot(), garage = garageReset(h);
  await h.store.mirror.ready;
  h.disk.set("other-app.setup.ferrari", "keep-external");
  h.store.set("difficulty", "hard");
  h.store.set("career.driver.0", { keep: "career" });
  h.block(true);
  garage.tune.set("ferrari", { arbF: 11 });
  h.store.set("sfx", false);
  await h.store.mirrorFlush();
  h.block(false);
  const result = await garage.reset();
  assert.equal(result.failed, 0);
  assert.equal(h.disk.get("other-app.setup.ferrari"), "keep-external");
  assert.equal(garage.tune.get("ferrari").arbF, garage.tune.defaults("ferrari").arbF);
  assert.equal(h.store.retryFailed().retried, 1, "only the unrelated sound preference remains queued");
  await h.store.mirrorFlush();
  const reloaded = boot({ idb: h.idb, disk: h.disk });
  await reloaded.store.mirror.ready;
  assert.deepEqual([reloaded.store.getStored("setup.ferrari"), reloaded.store.get("difficulty"), reloaded.store.get("sfx"),
    reloaded.store.get("career.driver.0").keep], [undefined, "hard", false, "career"]);
});

test("garage reset waits for mirror inventory and clears a row that cannot restore to disk", async () => {
  const h = boot(), garage = garageReset(h);
  await h.store.mirror.ready;
  garage.tune.set("haas", { arbF: 11 });
  await h.store.mirrorFlush();
  const reloaded = boot({ idb: h.idb }), reset = garageReset(reloaded);
  reloaded.block(true);
  // Reset starts before the asynchronous restore finishes; haas cannot reach primary storage.
  const restoring = reloaded.store.mirror.ready.then(() => reloaded.block(false));
  const result = await reset.reset();
  await restoring;
  assert.equal(result.failed, 0);
  const again = boot({ idb: h.idb });
  await again.store.mirror.ready;
  assert.equal(again.store.getStored("setup.haas"), undefined, "reset tombstoned the mirror-only setup");
});

test("garage reset reports a refused mirror deletion instead of permitting its success reload", async () => {
  const h = boot(), garage = garageReset(h);
  await h.store.mirror.ready;
  garage.tune.set("ferrari", { arbF: 11 });
  await h.store.mirrorFlush();
  h.idb.failNext();
  const result = await garage.reset();
  assert.equal(result.failed, 1, "primary deletion alone cannot make the reset durable");
  assert.equal(result.ok, false, "a refused mirror deletion is not a successful reset (#11000)");
  await h.store.mirrorFlush();
  const reloaded = boot({ idb: h.idb });
  await reloaded.store.mirror.ready;
  assert.equal(reloaded.store.getStored("setup.ferrari"), undefined, "the retained mirror deletion is retryable");
});

test("garage reset reopens a closed mirror before reporting durable success", async () => {
  const h = boot(), garage = garageReset(h);
  await h.store.mirror.ready;
  garage.tune.set("ferrari", { arbF: 11 });
  await h.store.mirrorFlush();
  h.idb.handles.at(-1).forceClose(true);
  assert.equal(h.store.mirror.supported, false);
  const result = await garage.reset();
  assert.equal(result.failed, 0);
  assert.equal(h.store.mirror.pending, 0);
  const reloaded = boot({ idb: h.idb });
  await reloaded.store.mirror.ready;
  assert.equal(reloaded.store.getStored("setup.ferrari"), undefined);
});

test("garage reset refuses an unread mirror inventory instead of hiding recoverable garage rows", async () => {
  const h = boot(), garage = garageReset(h);
  await h.store.mirror.ready;
  garage.tune.set("ferrari", { arbF: 11 });
  await h.store.mirrorFlush();
  h.idb.down(true);
  const next = boot({ idb: h.idb }), reset = garageReset(next);
  const result = await reset.reset();
  assert.equal(result.ok, false);
  assert.equal(next.disk.size, 0, "refused before applying any defaults");
  h.idb.down(false);
  const recovered = boot({ idb: h.idb });
  await recovered.store.mirror.ready;
  assert.equal(recovered.store.getStored("setup.ferrari").arbF, 11, "unread recovery data is preserved");
});
// #6604: a damaged (parseable, not a career) slot is restorable from a good point; a newer build's save is not.
test("#6604: restore over a damaged slot skips the before-restore point and reports it; newer saves stay refused", async () => {
  for (const damaged of [[1], { v: 1, flavour: "myteam" }, "junk", { v: "x", flavour: "driver" }]) {
    const h = boot(); await h.store.mirror.ready; const p = points(h);
    await p.capture("driver", 0, save(1), { reason: "round" }); const id = (await p.list("driver", 0)).items[0].id;
    h.store.write("career.driver.0", damaged);
    const token = await p.preview("driver", 0, id);
    assert.equal(token.ok, true, JSON.stringify(damaged));
    assert.equal(token.currentDamaged, true);
    const r = await p.restore(token);
    assert.equal(r.ok, true, JSON.stringify(damaged) + " " + r.reason);
    assert.equal(r.snapshot, "skipped-damaged");
    assert.equal(h.store.get("career.driver.0").season.round, 1);
    assert.equal((await p.list("driver", 0)).items.length, 1, "no restore point was made of the damaged value");
    await h.store.mirrorFlush();
  }
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  await p.capture("driver", 0, save(1), { reason: "round" }); const id = (await p.list("driver", 0)).items[0].id;
  h.store.write("career.driver.0", { ...save(5), v: 99 });
  const newer = await p.preview("driver", 0, id);
  assert.equal(newer.currentDamaged, false, "a newer build's save is not damaged");
  assert.equal((await p.restore(newer)).ok, false, "it can't be snapshotted, so it is never replaced");
  assert.equal(h.store.get("career.driver.0").v, 99);
  // An unreadable numeric v (2^60) may be a future build's: never replaced unsnapshotted.
  h.store.write("career.driver.0", { ...save(5), v: 2 ** 60 });
  const huge = await p.preview("driver", 0, id);
  assert.equal(huge.currentDamaged, false);
  assert.equal((await p.restore(huge)).ok, false);
  assert.equal(h.store.get("career.driver.0").v, 2 ** 60);
  // A legacy slot with no `v` (v0) is a career: it is kept as a restore point, not skipped.
  const legacy = save(4); delete legacy.v;
  h.store.write("career.driver.0", legacy);
  const r = await p.restore(await p.preview("driver", 0, id));
  assert.equal(r.ok, true); assert.equal(r.snapshot, undefined);
  assert.ok((await p.list("driver", 0)).items.some((x) => x.summary.round === 4 && x.reason === "before-restore"));
  await h.store.mirrorFlush();
});

// #9049 D2: a point this build cannot read (written by a newer build, then a
// downgrade) survives the next capture; it is only refused at restore.
test("#9049 D2 a capture keeps a stored restore point from a newer build", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  assert.ok((await p.capture("driver", 0, save(1), { reason: "round" })).durable);
  const history = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  const newer = JSON.stringify(Object.assign(save(2), { v: vm.runInContext("SaveMigrate.CAREER_V", h.c) + 1 }));
  history()[0].json = newer;
  assert.ok((await p.capture("driver", 0, save(3), { reason: "round" })).durable);
  assert.deepEqual(history().map((x) => x.json === newer), [false, true]);
});

test("refusing a newer restore point leaves even the oldest point in a full history intact", async () => {
  const h = boot(); await h.store.mirror.ready;
  const p = points(h);
  const history = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  for (const round of [1, 2, 3]) assert.ok((await p.capture("driver", 0, save(round), { reason: "round" })).durable);
  history()[2].json = JSON.stringify({ ...save(1), v: vm.runInContext("SaveMigrate.CAREER_V", h.c) + 1 });
  const before = structuredClone(history());
  h.store.write("career.driver.0", save(4));
  const token = await p.preview("driver", 0, before[2].id);
  assert.equal((await p.restore(token)).reason, "newer-version");
  assert.equal(h.store.get("career.driver.0").season.round, 4);
  assert.deepEqual(history(), before);
  // Unreadable setup sheets are refused earlier, at the preview, and change nothing either.
  history()[2].json = JSON.stringify(save(1)); history()[2].setups = "{broken";
  const badSheets = structuredClone(history());
  assert.equal((await p.preview("driver", 0, before[2].id)).ok, false);
  assert.equal(h.store.get("career.driver.0").season.round, 4);
  assert.deepEqual(history(), badSheets);
  delete history()[2].setups;
  // A valid point still restores, and still keeps the replaced save as an undo.
  assert.equal((await p.restore(await p.preview("driver", 0, before[1].id))).ok, true);
  assert.equal(h.store.get("career.driver.0").season.round, 2);
  assert.equal(history()[0].reason, "before-restore");
  assert.equal(JSON.parse(history()[0].json).season.round, 4);
});

test("#15494 a restore that writes nothing leaves a full history as it was; a successful one keeps the undo copy", async () => {
  const h = boot(); await h.store.mirror.ready;
  let engaged = false;
  const p = points(h, { inCareer: () => engaged });
  const slot = "career.driver.0";
  const history = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  const rounds = () => history().map((x) => JSON.parse(x.json).season.round);
  for (const round of [1, 2, 3]) assert.ok((await p.capture("driver", 0, save(round), { reason: "round" })).durable);
  h.store.write(slot, save(4));
  const before = structuredClone(history());
  const preview = () => p.preview("driver", 0, before[1].id);

  h.block(true);
  let result = await p.restore(await preview());
  assert.equal(result.ok, false);
  assert.equal(result.reloadRequired, false);
  assert.equal(h.store.get(slot).season.round, 4);
  assert.deepEqual(history(), before, "refused slot write");
  h.block(false);

  // A career entered while the undo copy commits refuses the restore too.
  let pending = p.restore(await preview());
  engaged = true;
  assert.equal((await pending).reason, "leave-career-first");
  engaged = false;
  assert.deepEqual(history(), before, "career entered");

  // The current save is already the newest point: the capture adds nothing, so nothing is taken back.
  h.store.write(slot, save(3));
  h.block(true);
  assert.equal((await p.restore(await preview())).ok, false);
  h.block(false);
  assert.deepEqual(history(), before, "duplicate capture");

  // A round captured between the two writes stays; only the unneeded undo copy goes.
  h.store.write(slot, save(4));
  h.block(true);
  pending = p.restore(await preview());
  await p.capture("driver", 0, save(6), { reason: "round" });
  assert.equal((await pending).ok, false);
  h.block(false);
  assert.deepEqual(rounds(), [6, 3, 2], "newer capture kept over the points before the restore");

  // When taking the copy back fails as well, the undo copy and the newer points are still there.
  const kept = rounds();
  h.block(true);
  const write = h.store.write.bind(h.store);
  h.store.write = (...args) => { h.idb.failNext(); return write(...args); };
  result = await p.restore(await p.preview("driver", 0, history()[1].id));
  h.store.write = write;
  h.block(false);
  assert.equal(result.ok, false);
  assert.deepEqual(rounds(), [4, ...kept.slice(0, 2)]);

  h.store.write(slot, save(7));
  result = await p.restore(await p.preview("driver", 0, history()[1].id));
  assert.equal(result.ok, true);
  assert.equal(h.store.get(slot).season.round, kept[0]);
  assert.equal(history()[0].reason, "before-restore");
  assert.equal(rounds()[0], 7);
  await h.store.mirrorFlush();
});

test("#15494 a slot replaced while its undo copy commits refuses the restore and keeps that copy", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  const history = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.0").items;
  for (const round of [1, 2, 3]) await p.capture("driver", 0, save(round), { reason: "round" });
  h.store.write("career.driver.0", save(4));
  const pending = p.restore(await p.preview("driver", 0, history()[1].id));
  h.store.write("career.driver.0", save(8));
  assert.equal((await pending).reason, "slot-changed");
  assert.equal(h.store.get("career.driver.0").season.round, 8);
  assert.equal(history()[0].reason, "before-restore");
  assert.equal(JSON.parse(history()[0].json).season.round, 4);
  await h.store.mirrorFlush();
});

test("#16298: a slot a newer build saved is neither restored over nor kept as a re-teamed point", async () => {
  const h = boot(); await h.store.mirror.ready; const p = points(h);
  h.c.Teams.LIST.push({ id: "haas", drivers: [{}, {}] });
  const { id } = await p.capture("driver", 0, save(1), { reason: "round" });
  const V = vm.runInContext("SaveMigrate.CAREER_V", h.c);
  h.store.write("career.driver.0", { ...save(5), v: V, team: "newteam", money: 777 });
  const before = h.disk.get("apex26.career.driver.0");
  const r = await p.restore(await p.preview("driver", 0, id));
  assert.deepEqual([r.ok, r.reason], [false, "newer-version"]);
  assert.equal(h.disk.get("apex26.career.driver.0"), before, "byte for byte");
  assert.equal((await p.capture("driver", 0, h.store.get("career.driver.0"), { reason: "before-import" })).reason, "newer-version");
  assert.deepEqual(Array.from((await p.list("driver", 0)).items, (x) => x.id), [id], "the history holds no Haas copy");
  await h.store.mirrorFlush();
});

test("#16298: a restore refused for a newer build's career says to update, not to keep the page open", async () => {
  const h = boot(); await h.store.mirror.ready;
  const dom = makeDom(); h.c.document = dom.document;
  vm.runInContext(src("js/ui/save-health.js") + ";globalThis.Health=SaveHealth", h.c, { filename: absSrc("js/ui/save-health.js") });
  const summary = { year: 2026, round: 1 };
  const api = {
    async list() { return { ok: true, items: [{ id: "point", at: 1, reason: "round", summary }] }; },
    async preview() { return { ok: true, point: summary }; },
    async restore() { return { ok: false, durable: false, reason: "newer-version" }; },
  };
  const health = h.c.Health.mount(dom.byId("health-newer"), { store: h.store, restorePoints: api });
  const [, slot, show, list] = health.root.children[1].children.at(-1).children;
  slot.value = "driver.0"; await show.onclick(); await list.children[0].onclick();
  await list.children[0].children[1].onclick();
  const text = list.children[0].children[0].textContent;
  assert.equal(text, "Driver slot 1 was not changed. A newer version of the game saved this career. Reload to update the game, then try again.");
});
