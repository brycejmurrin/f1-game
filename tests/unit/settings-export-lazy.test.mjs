// settings-export-lazy.test.mjs — the SAVES & DATA split (#4748). js/ui/settings-export.js is FULL
// (FORMAT, SPEC, the garage gates, a façade); collect / apply / the files UI are SettingsExportBody
// in js/ui/settings-export-body.js (LAZY_SAVES_DATA). Before the body lands the façade must answer
// its synchronous gates itself and hand body calls a Promise of the SAME answer; and Bryce's own
// export must come back byte-identical whichever path loaded it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { seedSaveFile, seedSaveMigrate as seedSaveMigrateCareer } from "../helpers/seed-save-migrate.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const BRYCE = "tests/data/settings-live-export-2026-11-10.json";
const plain = (v) => JSON.parse(JSON.stringify(v));
const thenable = (v) => !!v && typeof v.then === "function";

/** A phone-shaped store over a Map "disk". lazy: the body is NOT evaluated; a LazyBundles stub injects it a
 *  macrotask after ensureSavesData is asked, the way a <script> lands. */
function boot({ lazy = false, mobile = true, disk: seed = {} } = {}) {
  const disk = new Map(Object.entries(seed));
  const full = (k) => (k.startsWith("apex26.") ? k : "apex26." + k);
  const store = {
    get(k, d) { const v = disk.get("apex26." + k); return v === undefined ? d : JSON.parse(v); },
    set(k, v) { if (v === undefined) disk.delete("apex26." + k); else disk.set("apex26." + k, JSON.stringify(v)); return true; },
    raw(k) { const v = disk.get(full(k)); return v === undefined ? null : v; },
    rawSet(k, v) { disk.set(full(k), String(v)); return true; },
    rawDel(k) { disk.delete(full(k)); return true; },
  };
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    GameStore: { store },
    GfxQuality: { defaultId: (m) => (m ? "medium" : "high") },
    Input: { keysAreDefault: () => true, padsAreDefault: () => true },
    navigator: { userAgent: "test" },
    localStorage: makeStorage(disk),
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedSaveFile(ctx);   // LAZY_SAVES_DATA beside the body: applySettings runs SaveFile.migrate (#7933 m1)
  const body = () => vm.runInContext(read("js/ui/settings-export-body.js"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });
  sb.asks = 0;
  sb.LazyBundles = { live: () => ({ ensureSavesData() {
    sb.asks++;
    return new Promise((resolve) => setImmediate(() => {
      if (vm.runInContext("typeof SettingsExportBody", ctx) === "undefined") body();
      resolve(true);
    }));
  } }) };
  for (const f of ["js/input/controller-profiles.js", "js/input/steer-tuning.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  ensureM4(ctx);
  vm.runInContext(read("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  if (!lazy) body();
  const SE = vm.runInContext("SettingsExport", ctx);
  const G = { gfx: { isMobile: mobile } };
  return { sb, ctx, disk, SE, G, hasBody: () => vm.runInContext("typeof SettingsExportBody", ctx) !== "undefined" };
}

test("before the body lands: SPEC and the garage gates answer synchronously, body calls get a Promise of the same answer", async () => {
  const lazy = boot({ lazy: true }), eager = boot();
  assert.equal(lazy.hasBody(), false);
  assert.equal(lazy.SE.loaded(), false);
  // FULL half: SaveSchemaRegistry / team-identity / career-backup read these at once.
  assert.ok(Array.isArray(lazy.SE.SPEC) && lazy.SE.SPEC.length > 100);
  assert.equal(lazy.SE.isGarageKey("livery.custom.mercedes"), true);
  assert.equal(lazy.SE.isGarageKey("career.driver.0"), false);
  assert.equal(lazy.SE.isCareerKey("careerSlot"), true);
  assert.deepEqual(plain(lazy.SE.garageValue("livery.custom.x", [{ id: "a", c1: [2, -1, 0.5], c2: [0, 0, 0] }])),
    [{ id: "a", c1: [1, 0, 0.5], c2: [0, 0, 0] }]);
  assert.equal(lazy.sb.asks, 0, "a gate read never asks for the body");
  // Body calls: one Promise, one fetch, the eager path's answer.
  const p = lazy.SE.collect("changes", lazy.G), q = lazy.SE.collectGarage();
  assert.ok(thenable(p) && thenable(q));
  assert.equal(lazy.sb.asks, 1, "concurrent calls share one load");
  const [a, g] = await Promise.all([p, q]);
  assert.deepEqual({ ...plain(a), exportedAt: 0 }, { ...plain(eager.SE.collect("changes", eager.G)), exportedAt: 0 });
  assert.deepEqual({ ...plain(g), exportedAt: 0 }, { ...plain(eager.SE.collectGarage()), exportedAt: 0 });
  // Once resident the façade is the body's own synchronous call again.
  assert.equal(lazy.SE.loaded(), true);
  assert.equal(thenable(lazy.SE.collect("changes", lazy.G)), false);
  assert.equal(lazy.sb.asks, 1);
});

test("garageRow / careerRow are null before the body and ask for it; create(G) hands G to the body that lands", async () => {
  const b = boot({ lazy: true, disk: { "apex26.gfxPreset": '"medium"' } });   // the phone's own default
  const made = b.SE.create(b.G);
  assert.equal(b.SE.garageRow(), null, "the garage door preloads; a cold row is absent, never a throw");
  assert.equal(b.SE.careerRow(), null);
  assert.equal(b.sb.asks, 1);
  assert.equal(await b.SE.ready(), true);
  assert.equal(b.hasBody(), true);
  // The instance create() returned before the body still answers, through the body, with the recorded G.
  const viaCreate = plain(await made.collect("changes"));
  assert.ok(!JSON.stringify(viaCreate.changed).includes("gfxPreset"),
    "the G create() recorded (a phone) reached the body: MEDIUM is the phone default, so not a change");
  assert.ok(JSON.stringify(plain(b.SE.collect("changes", { gfx: { isMobile: false } })).changed).includes("gfxPreset"),
    "the same store read with a desktop G does report it, so the check above can fail");
  assert.equal(b.SE.garageRow(), null, "no document in this VM: the body's create took its node branch");
});

test("a failed body load rejects the call, and the next call asks again", async () => {
  const b = boot({ lazy: true });
  let fail = true;
  b.sb.LazyBundles = { live: () => ({ ensureSavesData() {
    b.sb.asks++;
    if (fail) return Promise.resolve(false);
    vm.runInContext(read("js/ui/settings-export-body.js"), b.ctx, { filename: absSrc("js/ui/settings-export-body.js") });
    return Promise.resolve(true);
  } }) };
  await assert.rejects(b.SE.collect("changes", b.G), /did not load/);
  fail = false;
  const r = await b.SE.collect("changes", b.G);
  assert.equal(r.format, b.SE.FORMAT);
  assert.equal(b.sb.asks, 2);
});

// Bryce's own SAVE ALL SETTINGS (Home Screen app, 2026-11-10; tools/lib/bryce-phone.mjs). The split moved the
// importer and the exporter into another file: every byte they write and read must be what it was.
test("Bryce's export round-trips byte-identical through the lazy façade and the eager body alike", async () => {
  const file = JSON.parse(read(BRYCE));
  assert.equal(file.mode, "all");
  assert.equal(file.device.desktop, false);
  // What boot itself writes on the phone (scale.js RES_SCHEMA, steer-tuning.js STEER_SCHEMA): info rows, never imported.
  const BOOTED = { "apex26.resSchema": "2", "apex26.steerSchema": "5" };
  const eager = boot({ disk: BOOTED }), lazy = boot({ lazy: true, disk: BOOTED });
  const r1 = plain(eager.SE.applySettings(file, eager.G));
  const r2 = plain(await lazy.SE.applySettings(file, lazy.G));
  assert.deepEqual(r2, r1);
  assert.deepEqual({ ok: r1.ok, skipped: r1.skipped, failed: r1.failed }, { ok: true, skipped: 0, failed: 0 });
  assert.deepEqual([...lazy.disk].sort(), [...eager.disk].sort(), "both paths wrote the same bytes to the same keys");

  // EXACT VALUES: every row the file carries comes back as the same JSON text (143.25 stays 143.25, "1" stays "1").
  const back = plain(eager.SE.collect("all", eager.G));
  const lost = [];
  let rows = 0;
  for (const row of eager.SE.SPEC) {
    const g = file.settings[row.group];
    if (!g || !Object.hasOwn(g, row.k)) continue;
    rows++;
    if (JSON.stringify(back.settings[row.group][row.k]) !== JSON.stringify(g[row.k])) lost.push(`${row.group}.${row.k}`);
  }
  assert.deepEqual(lost, []);
  assert.equal(rows, Object.values(file.settings).reduce((n, grp) => n + Object.keys(grp).length, 0), "no value lacks a SPEC row");
  assert.equal(JSON.stringify(plain(await lazy.SE.collect("all", lazy.G)).settings), JSON.stringify(back.settings));

  // FIXED POINT: the re-exported file, loaded on a fresh phone, writes the first import's exact bytes at every key
  // that import wrote (the newer ALL file also names rows this build added since, at their defaults) and exports
  // the identical file again (timestamps and build aside).
  const again = boot({ lazy: true, disk: BOOTED });
  const r3 = plain(await again.SE.applySettings(back, again.G));
  assert.equal(r3.failed, 0);
  const drift = [...eager.disk].filter(([k, v]) => again.disk.get(k) !== v).map(([k]) => k);
  assert.deepEqual(drift, []);
  const strip = (f) => JSON.stringify({ ...f, exportedAt: 0, build: 0 });
  assert.equal(strip(plain(again.SE.collect("all", again.G))), strip(back));
});

// #8218: slot 1 is on disk; slot 2 and its 60% brake-bias sheet exist only in the
// IndexedDB mirror. A career file or Export All taken while that open/getAll is
// still held must not write a backup that omits slot 2.
const OPENING = "SAVE CAREER FILE — PREPARING BACKUP…";
const UNREAD = "SAVE CAREER FILE — NOT READY — A COMPLETE BACKUP CANNOT BE READ YET";

function careerSlot(i, seed) {
  return {
    v: 1, flavour: "driver", year: 2026, money: 100 + i, rep: 1, seat: 0, seed,
    driver: { name: "D" + i, code: "D" + i, num: 20 + i }, team: "ferrari",
    season: { round: 0, pts: {}, teamPts: {}, driverCodes: {} },
    owned: [], fitted: {}, results: [], history: [], dev: {}, tdev: {}, seats: {}, offers: [],
    budgetLvl: 0, facility: 0,
  };
}

function mirrorRows(lsOk) {
  return [
    { k: "apex26.career.driver.1", v: JSON.stringify(careerSlot(1, 7)), lsOk },
    { k: "apex26.careerSetup.driver.1.ferrari", v: JSON.stringify({ seed: 7, bias: 60 }), lsOk },
  ];
}

function makeIdb(rows, hold) {
  let openRelease = () => {}, readRelease = () => {};
  const openGate = hold === "open" ? new Promise((res) => { openRelease = res; }) : Promise.resolve();
  const readGate = hold === "getAll" ? new Promise((res) => { readRelease = res; }) : Promise.resolve();
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {}, close() {},
    transaction() {
      return { objectStore: () => ({
        getAll() {
          const req = { result: rows.map((r) => ({ ...r })), onsuccess: null, onerror: null };
          readGate.then(() => { if (req.onsuccess) req.onsuccess(); });
          return req;
        },
        get() {
          const req = { onsuccess: null, onerror: null };
          queueMicrotask(() => { req.result = undefined; if (req.onsuccess) req.onsuccess(); });
          return req;
        },
        put() { const req = { onsuccess: null, onerror: null }; queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); }); return req; },
        delete() { const req = { onsuccess: null, onerror: null }; queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); }); return req; },
      }) };
    },
  };
  return {
    open() {
      const req = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null };
      openGate.then(() => { req.result = db; if (req.onsuccess) req.onsuccess(); });
      return req;
    },
    release() { openRelease(); readRelease(); },
  };
}

function viewBackup(r) {
  const slots = r && r.envelope && r.envelope.slots || [];
  const row = slots.find((s) => s && s.flavour === "driver" && s.i === 1) || null;
  const sheet = row && row.setups && row.setups.ferrari;
  return {
    ok: !!(r && r.ok === true),
    reason: r && r.reason ? r.reason : null,
    skipped: r && Array.isArray(r.skipped) ? r.skipped.length : null,
    slot2: !!(row && row.data),
    bias: sheet ? sheet.bias : null,
  };
}

// A page boot: store.js starts mirror restore during eval, then the career file buttons mount.
function bootCareer(opts = {}) {
  const disk = new Map(Object.entries(opts.disk || {}));
  const downloads = [];
  const blobs = new Map();
  let blobN = 0, calls = 0;
  const timers = new Map();
  let timerN = 0;
  const els = new Map();
  const touch = (node) => { if (node && node.id) els.set(node.id, node); };
  function make(tag) {
    const node = {
      tagName: String(tag || "div").toUpperCase(), id: "", className: "", textContent: "", title: "",
      hidden: false, disabled: false, type: "", children: [], style: {}, download: "", href: "",
      attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; },
      addEventListener() {}, remove() {},
      append(...kids) { for (const kid of kids) { node.children.push(kid); touch(kid); } },
      insertBefore(kid, ref) { if (ref == null) node.append(kid); else { node.children.splice(node.children.indexOf(ref), 0, kid); touch(kid); } return kid; },
      querySelector: () => null,
    };
    node.appendChild = (kid) => { node.append(kid); return kid; };
    node.click = () => { if (node.download) downloads.push(node); if (typeof node.onclick === "function") return node.onclick(); };
    return node;
  }
  const body = make("body");
  const host = make("div");
  host.id = "pm-panel-files";
  touch(host);
  const idb = opts.failOpen ? {
    open() { const req = { onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null }; queueMicrotask(() => { if (req.onerror) req.onerror(); }); return req; },
    release() {},
  } : (opts.noIdb ? { release() {} } : makeIdb(opts.rows || [], opts.hold || null));
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, Promise, Blob, console, queueMicrotask,
    setTimeout: (fn) => { const id = ++timerN; timers.set(id, fn); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    URL: {
      createObjectURL: (blob) => { const url = "blob:" + (++blobN); blobs.set(url, blob); return url; },
      revokeObjectURL() {},
    },
    localStorage: {
      get length() { return disk.size; },
      key: (i) => [...disk.keys()][i] ?? null,
      getItem: (k) => disk.has(k) ? disk.get(k) : null,
      setItem(k, v) {
        if (opts.refuse) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
        disk.set(k, String(v));
      },
      removeItem(k) { disk.delete(k); },
    },
    document: {
      readyState: "complete", body, hidden: false,
      getElementById: (id) => els.get(id) || null,
      createElement: make,
      querySelector: () => null,
      addEventListener() {},
    },
    window: { addEventListener() {} },
    Teams: { LIST: [] },
    Career: {
      FLAVOURS: ["driver", "myteam"], SLOTS: 3,
      slotKey: (f, i) => "career." + f + "." + i,
      flavourIn: (f) => (f === "myteam" ? "myteam" : "driver"),
    },
  };
  if (!opts.noIdb) sb.indexedDB = idb;
  if (opts.native) sb.NativeDownload = {
    viable: () => true,
    saveBlob() { calls++; return Promise.reject(Object.assign(new Error("dismissed"), { name: "AbortError" })); },
    isCancelled: (e) => !!(e && e.name === "AbortError"),
  };
  const ctx = vm.createContext(sb);
  ensureM4(ctx);
  seedSaveMigrateCareer(ctx);
  seedNativeDownload(ctx);
  for (const file of ["js/core/save-schema-registry.js", "js/core/store.js", "js/input/controller-profiles.js", "js/input/steer-tuning.js", "js/ui/settings-export.js", "js/career/save-file.js", "js/ui/save-file-ui.js", "js/ui/settings-export-body.js", "js/career/career-backup-merge.js", "js/career/career-backup.js"]) {
    vm.runInContext(read(file), ctx, { filename: absSrc(file) });
  }
  const SE = vm.runInContext("SettingsExport", ctx);
  SE.create({ soundOn: false });
  const row = SE.careerRow();
  touch(row);
  for (const kid of row.children) touch(kid);
  const store = vm.runInContext("GameStore.store", ctx);
  const CareerBackup = vm.runInContext("CareerBackup", ctx);
  const button = (id) => els.get(id);
  const careerAnchors = () => downloads.filter((a) => a.download.startsWith("apex26-career-") && !a.download.startsWith("apex26-career-backup-"));
  return {
    store, release: () => idb.release(), calls: () => calls, button,
    exportAll: () => CareerBackup.exportAll(),
    backupAnchors: () => downloads.filter((a) => a.download.startsWith("apex26-career-backup-")).length,
    clear() { downloads.length = 0; },
    async careerFiles() {
      const out = [];
      for (const a of careerAnchors()) {
        const json = JSON.parse(await blobs.get(a.href).text());
        assert.equal(json.format, "apex26-save", "SaveFile.write builds the career file (#7933 m6)");
        const careers = json.sections.career.data;
        const slots = [];
        for (const k of ["career.driver.0", "career.driver.1", "career.driver.2"]) if (Object.hasOwn(careers, k)) slots.push(k);
        const sheet = careers["careerSetup.driver.1.ferrari"];
        out.push({ slots, bias: sheet ? sheet.bias : null });
      }
      return out;
    },
  };
}

const diskSlot1 = { "apex26.career.driver.0": JSON.stringify(careerSlot(0, 1)) };

async function heldExport(hold) {
  const h = bootCareer({ hold, disk: diskSlot1, rows: mirrorRows(true) });
  await Promise.resolve();
  const page = h.button("pm-career-save"), row = h.button("cr-career-save");
  const first = page.onclick(), second = page.onclick();
  await first; await second;
  await row.onclick();
  const during = {
    page: page.textContent, row: row.textContent,
    files: await h.careerFiles(),
    backups: [viewBackup(await h.exportAll()), viewBackup(await h.exportAll())],
    anchors: h.backupAnchors(),
  };
  h.clear();
  h.release();
  await h.store.mirror.ready;
  await Promise.resolve();
  await page.onclick();
  await row.onclick();
  return { during, after: { files: await h.careerFiles(), backup: viewBackup(await h.exportAll()), anchors: h.backupAnchors() } };
}

test("a held IndexedDB open or getAll never writes a career file missing slot 2 (#8218)", async () => {
  const after = {
    files: [
      { slots: ["career.driver.0", "career.driver.1"], bias: 60 },
      { slots: ["career.driver.0", "career.driver.1"], bias: 60 },
    ],
    backup: { ok: true, reason: null, skipped: 0, slot2: true, bias: 60 },
    anchors: 1,
  };
  const during = {
    page: OPENING, row: OPENING, files: [],
    backups: [
      { ok: false, reason: "recovery-pending", skipped: null, slot2: false, bias: null },
      { ok: false, reason: "recovery-pending", skipped: null, slot2: false, bias: null },
    ],
    anchors: 0,
  };
  assert.deepEqual(await Promise.all(["open", "getAll"].map(heldExport)), [{ during, after }, { during, after }]);
});

test("no IndexedDB still exports the disk career, and a degraded mirror refuses (#8218)", async () => {
  const plain = bootCareer({ noIdb: true, disk: diskSlot1 });
  const page = plain.button("pm-career-save");
  const first = page.onclick(), second = page.onclick();
  await first; await second;
  assert.deepEqual({ files: await plain.careerFiles(), backup: viewBackup(await plain.exportAll()) }, {
    files: [{ slots: ["career.driver.0"], bias: null }],
    backup: { ok: true, reason: null, skipped: 0, slot2: false, bias: null },
  });
  const bad = bootCareer({ failOpen: true, disk: diskSlot1, rows: mirrorRows(true) });
  await bad.store.mirror.ready;
  const blocked = bad.button("pm-career-save");
  await blocked.onclick();
  assert.deepEqual({ page: blocked.textContent, files: await bad.careerFiles(), backup: viewBackup(await bad.exportAll()) }, {
    page: UNREAD, files: [],
    backup: { ok: false, reason: "inventory-unknown", skipped: null, slot2: false, bias: null },
  });
});

test("a dismissed save stays cancelled, and a quota refusal still exports the mirror slot (#8218)", async () => {
  const h = bootCareer({ hold: "open", disk: diskSlot1, rows: mirrorRows(true), native: true });
  await Promise.resolve();
  await h.button("pm-career-save").onclick();
  const pending = viewBackup(await h.exportAll());
  const duringCalls = h.calls();
  h.release();
  await h.store.mirror.ready;
  const page = h.button("pm-career-save");
  await page.onclick();
  let backup = "ok";
  try { await h.exportAll(); } catch (e) { backup = e && e.name === "AbortError" ? "cancelled" : "other"; }
  assert.deepEqual({ duringCalls, pendingReason: pending.reason, button: page.textContent, backup, calls: h.calls() }, {
    duringCalls: 0, pendingReason: "recovery-pending", button: "SAVE CAREER FILE — CANCELLED", backup: "cancelled", calls: 2,
  });
  const q = bootCareer({ disk: diskSlot1, rows: mirrorRows(false), refuse: true });
  await q.store.mirror.ready;
  await q.button("pm-career-save").onclick();
  assert.deepEqual({ files: await q.careerFiles(), backup: viewBackup(await q.exportAll()) }, {
    files: [{ slots: ["career.driver.0", "career.driver.1"], bias: 60 }],
    backup: { ok: true, reason: null, skipped: 0, slot2: true, bias: 60 },
  });
});

test("#7923 m8: the body's dep bag reads a sibling at call time — a lazy CareerBackup landing after the body is seen, a dropped one is absent", () => {
  const { sb, ctx } = boot();
  const data = vm.runInContext("SettingsExportBody._data", ctx);
  const CAREER = vm.runInContext("SettingsExport._core.CAREER_FORMAT", ctx);
  assert.equal(vm.runInContext("typeof CareerBackup", ctx), "undefined");
  assert.equal(data.saveCap(CAREER), 5 * 1024 * 1024, "absent: the body's own byte cap");
  assert.equal(data.futureCareerSlot({ v: 99 }), true, "the newer-build verdict needs no lazy module (#16298)");
  sb.CareerBackup = { MAX_BYTES: 12345, validate: () => ({ ok: false, reason: "newer-version" }) };
  assert.equal(data.saveCap(CAREER), 12345, "landed after the body: its cap wins");
  assert.equal(data.futureCareerSlot({ v: 99 }), true);
  delete sb.CareerBackup;
  assert.equal(data.saveCap(CAREER), 5 * 1024 * 1024, "dropped again: absent");
});
