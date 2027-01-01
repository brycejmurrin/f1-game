// career-setup-file.test.mjs — #7937 m1 (umbrella #8031): the career file carries each slot's own setup
// sheets (careerSetup.<flavour>.<slot>.<team>, SetupTune.keyFor #5036), in both formats.
//
//   (1) CareerBackup.build and SettingsExport.collectCareer carry a slot's sheets; an empty slot's leftover
//       sheet, an earlier career's (another seed: SetupTune ignores it) and an out-of-bounds sheet stay out.
//   (2) KEEP: a store with no sheets exports exactly what it did before (no `setups`, no sheet keys), and the
//       legacy fixtures (tests/data/save-fixtures/, no sheets) import and re-export byte-identically.
//   (3) CareerBackup.validate bounds a row's `setups` (team id pattern, 4 KB per sheet, per-row cap).
//   (4) LOAD CAREER FILE admits careerSetup.<f>.<0-2>.<team> keys, joins them to their slot's row, and skips the rest.
//
//   (5) m2: import writes a row's sheets at careerSetup.<f>.<dst>.<team> for its DESTINATION slot and removes
//       that slot's other careerSetup.<f>.<dst>.* keys; other slots' sheets are untouched.
//   (6) m2: the sheets' revisions are pinned with the slot's: a sheet changed after the dry run refuses the
//       import as a conflict and nothing is written.
//
//   (7) m3: a restore point carries its slot's sheets; importing into slot N and then restoring the
//       "before-import" point brings back the career AND careerSetup.<f>.<N>.* byte-identical. A point taken
//       before m3 (no `setups`) leaves the sheets alone; a sheet changed after the preview refuses the restore.
//   (8) m2: applyWithUndo pins the sheets at its dry run, so a sheet saved during the restore-point await
//       refuses the import.
//
// The GARAGE file (m4) is a later step.
//
// Run: node --test tests/unit/career-setup-file.test.mjs
import { careerSlots } from "../helpers/career-slots.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const fixture = (name) => JSON.parse(read("tests/data/save-fixtures/" + name));

function makeDisk(seed = {}) {
  const disk = makeStorage(seed);
  disk._m = disk._map;
  return disk;
}

// The career file stack as save-integrity-phase2.test.mjs boots it.
const LOAD = ["js/core/mat4.js", "js/data/teams.js", "js/career/save-migrate.js", "js/core/store.js",
  "js/career/career-backup-merge.js", "js/career/career-backup.js", "js/ui/settings-export.js", "js/ui/settings-export-body.js"];
async function boot(seed = {}) {
  const disk = makeDisk(Object.fromEntries(Object.entries(seed).map(([k, v]) => ["apex26." + k, JSON.stringify(v)])));
  const sb = {
    Career: careerSlots, Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob, Promise, isNaN, isFinite, parseInt, parseFloat,
    RegExp, Error, TypeError, RangeError, Symbol, WeakMap, queueMicrotask, setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    navigator: { userAgent: "node", maxTouchPoints: 0, locks: { request(n, o, cb) { return Promise.resolve(cb({ name: n })); } } },
    localStorage: disk, Tracks: { LIST: [] },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of LOAD) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  vm.runInContext("GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;", ctx);
  await vm.runInContext("GameStore.store.careerWriter.ready", ctx);
  return { ctx, SE: vm.runInContext("SettingsExport", ctx), CB: vm.runInContext("CareerBackup", ctx),
           store: vm.runInContext("GameStore.store", ctx), disk };
}

// Six careers from the legacy career-v1 fixture, stored as the game stores them.
// #8421: the fixture's slots are v2; a v2 slot climbs to CAREER_V and, with no Parts catalog in this
// VM, keeps the owed split grant pending. CAREERS is the same slots as CURRENT saves, which round-trip as-is.
const lift = (s, extra) => (s && typeof s === "object" && s.v === 2 ? { ...s, v: 5, ...extra, talks: null, mediaRound: null } : s);
const liftAll = (o, extra) => Object.fromEntries(Object.entries(o).map(([k, s]) => [k, lift(s, extra)]));
const CAREERS = liftAll(fixture("career-v1.json").careers, {});
const SHEET = { arbF: 6, arbR: 5, ride: 3, rake: 2, bias: 56, seed: 110 };
const SHEET_B = { arbF: 2, arbR: 9, ride: 1, rake: 4, bias: 52, seed: 120 };
const SHEET_C = Object.assign({}, SHEET, { seed: 120 });

test("(1) both career writers carry a slot's sheets; leftovers and oversize sheets stay out", async () => {
  const careers = Object.assign({}, CAREERS);
  delete careers["career.myteam.2"];
  const h = await boot(Object.assign({}, careers, {
    "careerSetup.driver.0.haas": SHEET,
    "careerSetup.driver.1.haas": SHEET_B,
    "careerSetup.driver.1.ferrari": SHEET_C,
    "careerSetup.driver.1.mclaren": SHEET,                         // seed 110: an earlier career's, not exported
    "careerSetup.myteam.2.custom": SHEET,                          // its slot is empty: not exported
    "careerSetup.driver.2.haas": { junk: "x".repeat(5000) },       // over 4 KB: not exported
    "setup.haas": SHEET,                                            // free play: the GARAGE file's
  }));
  const env = plain(h.CB.build());
  const row = (f, i) => env.slots.find((s) => s.flavour === f && s.i === i);
  assert.deepEqual(row("driver", 0).setups, { haas: SHEET });
  assert.deepEqual(row("driver", 1).setups, { ferrari: SHEET_C, haas: SHEET_B }, "team ids sorted; the stale-seed sheet stays out");
  assert.equal("setups" in row("driver", 2), false, "the oversize sheet stays out");
  assert.equal("setups" in row("myteam", 2), false, "an empty slot's leftover sheet stays out");
  assert.equal("setups" in row("myteam", 0), false);

  const file = plain(h.SE.collectCareer());
  const sheetKeys = Object.keys(file.careers).filter((k) => k.startsWith("careerSetup."));
  assert.deepEqual(sheetKeys, ["careerSetup.driver.0.haas", "careerSetup.driver.1.ferrari", "careerSetup.driver.1.haas"]);
  assert.deepEqual(file.careers["careerSetup.driver.1.haas"], SHEET_B);
  assert.equal(Object.keys(file.careers).indexOf("careerSetup.driver.0.haas"), Object.keys(file.careers).indexOf("career.driver.0") + 1,
    "a sheet rides right after its slot");
  assert.equal(file.count, 5 + 1, "count still counts careers, not sheets (5 slots + badges; no pointer stored)");
});

test("(2) KEEP: no sheets → the same bytes as before, and the legacy fixtures round-trip byte-identically", async () => {
  const h = await boot(CAREERS);
  const env = plain(h.CB.build());
  assert.equal(env.slots.some((s) => "setups" in s), false);
  assert.deepEqual(env.slots.map((s) => Object.keys(s)), env.slots.map(() => ["flavour", "i", "data"]));
  const file = plain(h.SE.collectCareer());
  assert.deepEqual(Object.keys(file.careers), Object.keys(CAREERS));

  // career-v1 through LOAD CAREER FILE: same counts as the phase-0 golden, same bytes back.
  const v1 = fixture("career-v1.json");
  const a = await boot();
  const r = plain(await a.SE.applyCareer(v1));
  assert.deepEqual({ ok: r.ok, applied: r.applied, skipped: r.skipped, failed: r.failed }, { ok: true, applied: 8, skipped: 0, failed: 0 });
  assert.equal(JSON.stringify(plain(a.SE.collectCareer()).careers), JSON.stringify(liftAll(v1.careers, { splitGrant: true })));

  // career-backup-v1 through RESTORE … SAVES.
  const v1b = fixture("career-backup-v1.json");
  const b = await boot();
  const rb = plain(await b.CB.applyWithUndo(v1b, { rawText: JSON.stringify(v1b), otherFlavourConfirmed: true }));
  assert.equal(rb.ok, true, rb.reason);
  assert.equal(JSON.stringify(plain(b.CB.build()).slots),
    JSON.stringify(v1b.slots.map((r) => ({ ...r, data: lift(r.data, { splitGrant: true }) }))));
});

test("(2b) a file WITH sheets validates clean and its slots and sheets round-trip", async () => {
  const h = await boot(Object.assign({}, CAREERS, { "careerSetup.driver.0.haas": SHEET }));
  const env = plain(h.CB.build());
  const checked = h.CB.validate(env);
  assert.equal(checked.ok, true);
  assert.deepEqual(plain(checked.rejected), []);
  const file = plain(h.SE.collectCareer());
  const b = await boot();
  const r = plain(await b.SE.applyCareer(file));
  assert.deepEqual({ ok: r.ok, skipped: r.skipped, failed: r.failed }, { ok: true, skipped: 0, failed: 0 }, "a sheet is not a skipped key");
  assert.equal(JSON.stringify(plain(b.SE.collectCareer()).careers["career.driver.0"]), JSON.stringify(file.careers["career.driver.0"]));
  assert.deepEqual(plain(b.store.get("careerSetup.driver.0.haas", null)), SHEET, "the sheet lands with its slot (m2)");
});

test("(3) validate bounds a row's setups: team id, 4 KB per sheet, a per-row count", async () => {
  const h = await boot();
  const data = CAREERS["career.driver.0"];
  const reason = (setups) => {
    const r = h.CB.validate({ format: h.CB.FORMAT, slots: [{ flavour: "driver", i: 0, data, setups }] });
    assert.equal(r.ok, true);
    return r.rejected.length ? r.rejected[0].reason : null;
  };
  assert.equal(reason(undefined), null);
  assert.equal(reason({ haas: SHEET }), null);
  assert.equal(reason([SHEET]), "setups-not-object");
  assert.equal(reason("haas"), "setups-not-object");
  assert.equal(reason({ "bad team!": SHEET }), "setup-invalid");
  assert.equal(reason({ haas: [1, 2] }), "setup-invalid");
  assert.equal(reason({ haas: 7 }), "setup-invalid");
  assert.equal(reason({ haas: { pad: "x".repeat(4096) } }), "setup-invalid");
  assert.equal(reason(JSON.parse('{"haas":{"__proto__":{"x":1}}}')), "setup-invalid");
  const many = {};
  for (let i = 0; i <= h.CB.SHEETS_PER_SLOT; i++) many["t" + i] = SHEET;
  assert.equal(reason(many), "too-many-setups");
});

test("(4) LOAD CAREER FILE joins sheets to their slot's row and skips orphans and bad sheets", async () => {
  const h = await boot();
  const file = { format: "apex26-career-v1", careers: {
    "careerSetup.driver.0.haas": SHEET,                       // before its slot in the bag: still joined
    "career.driver.0": CAREERS["career.driver.0"],
    "careerSetup.driver.0.bad!": SHEET,                       // not a career key at all
    "careerSetup.driver.3.haas": SHEET,                       // no such slot: not a career key
    "setup.haas": SHEET,                                      // free play: the GARAGE file's
    "careerSetup.driver.0.ferrari": { pad: "x".repeat(5000) }, // over 4 KB
    "careerSetup.driver.2.haas": SHEET,                       // its slot is not in this file
  } };
  // m1 carries the joined sheets to CareerBackup as the row's `setups`; m2 writes them (2b, 5).
  let seen = null;
  const real = h.CB;
  h.ctx.CareerBackup = Object.assign({}, real, { applyWithUndo: (env, o) => { seen = plain(env); return real.applyWithUndo(env, o); } });
  const r = plain(await h.SE.applyCareer(file));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.applied, 2, "the slot and its joined sheet (written since m2)");
  assert.equal(r.skipped, 5, "the three bad keys, the oversize sheet and the orphan are each counted");
  assert.deepEqual(seen.slots.map((s) => [s.flavour, s.i, s.setups]), [["driver", 0, { haas: SHEET }]]);
});

// The slot's sheet keys in the store, as { key: value }.
const sheetsIn = (h, prefix) => Object.fromEntries(h.store.knownKeys().filter((k) => k.startsWith(prefix))
  .map((k) => [k, plain(h.store.get(k, null))]).filter(([, v]) => v != null).sort(([a], [b]) => a.localeCompare(b)));

test("(5) import re-keys a row's sheets to its destination slot and drops that slot's leftovers", async () => {
  // The file: driver slot 0's career and its sheets, moved to row index 2 (import into another slot).
  const src = await boot(Object.assign({}, CAREERS, { "careerSetup.driver.0.haas": SHEET, "careerSetup.driver.0.ferrari": SHEET }));
  const row = plain(src.CB.build()).slots.find((r) => r.flavour === "driver" && r.i === 0);
  assert.deepEqual(row.setups, { ferrari: SHEET, haas: SHEET });
  const env = { format: src.CB.FORMAT, slots: [Object.assign({}, row, { i: 2 })] };

  const dst = await boot({
    "careerSetup.driver.2.haas": SHEET_B,        // replaced by the file's
    "careerSetup.driver.2.mclaren": SHEET_B,     // not in the file: removed
    "careerSetup.driver.0.haas": SHEET_B,        // another slot: untouched
    "careerSetup.myteam.2.haas": SHEET_B,        // the other flavour's slot 2: untouched
    "careerSetup.driver.20.haas": SHEET_B,       // not slot 2's prefix: untouched
  });
  const r = plain(await dst.CB.applyWithUndo(env, { rawText: JSON.stringify(env) }));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.written, ["driver:2"]);
  assert.deepEqual(r.applied, ["career.driver.2", "careerSetup.driver.2.ferrari", "careerSetup.driver.2.haas"],
    "the removed leftover is not an applied key");
  assert.deepEqual(sheetsIn(dst, "careerSetup.driver.2."), { "careerSetup.driver.2.ferrari": SHEET, "careerSetup.driver.2.haas": SHEET });
  assert.deepEqual(plain(dst.store.get("careerSetup.driver.0.haas", null)), SHEET_B);
  assert.deepEqual(plain(dst.store.get("careerSetup.myteam.2.haas", null)), SHEET_B);
  assert.deepEqual(plain(dst.store.get("careerSetup.driver.20.haas", null)), SHEET_B);
  assert.equal(dst.disk.getItem("apex26.careerSetup.driver.2.mclaren"), null, "the leftover is gone from disk too");
  // The export of the destination now carries exactly the file's sheets for slot 2.
  assert.deepEqual(plain(dst.CB.build()).slots.find((x) => x.flavour === "driver" && x.i === 2).setups, { ferrari: SHEET, haas: SHEET });

  // A row WITHOUT sheets (an older file) still leaves the slot with no leftovers.
  const bare = { format: src.CB.FORMAT, slots: [{ flavour: "driver", i: 2, data: row.data }] };
  const r2 = plain(dst.CB.apply(bare, { rawText: JSON.stringify(bare) }));
  assert.equal(r2.ok, true, r2.reason);
  assert.deepEqual(sheetsIn(dst, "careerSetup.driver.2."), {});
  assert.deepEqual(r2.applied, ["career.driver.2"]);
});

test("(6) a sheet changed after its revision was pinned refuses the import; nothing is written", async () => {
  const data = CAREERS["career.driver.0"];
  const env = { format: "apex26-career-backup-v1", slots: [{ flavour: "driver", i: 1, data, setups: { haas: SHEET } }] };
  const mk = () => boot({ "careerSetup.driver.1.haas": SHEET_B, "careerSetup.driver.1.mclaren": SHEET_B });
  const cases = [
    ["a pinned sheet re-saved", (h) => h.store.write("careerSetup.driver.1.mclaren", SHEET_C)],
    ["a pinned sheet removed", (h) => h.store.write("careerSetup.driver.1.mclaren", undefined)],
    ["a new sheet saved", (h) => h.store.write("careerSetup.driver.1.ferrari", SHEET_C)],
  ];
  for (const [what, change] of cases) {
    const h = await mk();
    env.format = h.CB.FORMAT;
    const pin = { "driver:1": Object.fromEntries(["careerSetup.driver.1.haas", "careerSetup.driver.1.mclaren"].map((k) => [k, h.store.keyRevision(k)])) };
    const before = sheetsIn(h, "careerSetup.driver.1.");
    change(h);
    const changed = sheetsIn(h, "careerSetup.driver.1.");
    const r = plain(h.CB.apply(env, { rawText: JSON.stringify(env), expectedSheetRevisions: pin }));
    assert.deepEqual({ ok: r.ok, reason: r.reason, slot: r.slot }, { ok: false, reason: "conflict", slot: "driver:1" }, what);
    assert.equal(h.store.get("career.driver.1", null), null, what + ": the slot is not written");
    assert.deepEqual(sheetsIn(h, "careerSetup.driver.1."), changed, what + ": the sheets are as the change left them");
    assert.notDeepEqual(changed, before);
  }
  // Pinned and unchanged: the import goes through.
  const h = await mk();
  const pin = { "driver:1": Object.fromEntries(["careerSetup.driver.1.haas", "careerSetup.driver.1.mclaren"].map((k) => [k, h.store.keyRevision(k)])) };
  const ok = plain(h.CB.apply(Object.assign({}, env, { format: h.CB.FORMAT }), { expectedSheetRevisions: pin }));
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(sheetsIn(h, "careerSetup.driver.1."), { "careerSetup.driver.1.haas": SHEET });
});

// A minimal IndexedDB for CareerRestorePoints: one object store, async requests, commit on complete.
function fakeIdb() {
  const dbs = new Map();
  return { dbs, open(name) {
    if (!dbs.has(name)) dbs.set(name, new Map());
    const stores = dbs.get(name);
    const db = {
      objectStoreNames: { contains: (n) => stores.has(n) }, createObjectStore(n) { stores.set(n, new Map()); }, close() {},
      transaction(n) {
        const tx = { oncomplete: null, onerror: null, onabort: null }, rows = stores.get(n);
        let pending = 0;
        const req = (fn) => { const r = {}; pending++; setImmediate(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); if (--pending === 0) setImmediate(() => tx.oncomplete && tx.oncomplete()); }); return r; };
        tx.objectStore = () => ({ get: (k) => req(() => structuredClone(rows.get(k))), put: (v) => req(() => { rows.set(v.k, structuredClone(v)); return v.k; }) });
        return tx;
      },
    };
    const r = { result: db };
    setImmediate(() => { if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); });
    return r;
  } };
}
// boot() plus the real restore points over a fake IndexedDB, installed as the CareerRestorePoints CareerBackup reads.
async function bootWithPoints(seed) {
  const h = await boot(seed);
  vm.runInContext(read("js/career/restore-points.js").replace(/^const\b/gm, "var"), h.ctx, { filename: absSrc("js/career/restore-points.js") });
  h.idb = fakeIdb();
  h.points = vm.runInContext("CareerRestorePoints", h.ctx).create({ store: h.store, indexedDB: h.idb, localStorage: h.disk, inCareer: () => false });
  h.ctx.CareerRestorePoints = h.points;
  return h;
}
const diskOf = (h, prefix) => Object.fromEntries([...h.disk._m.keys()].filter((k) => k.startsWith("apex26." + prefix)).sort().map((k) => [k, h.disk.getItem(k)]));

test("applyWithUndo refuses when an oversized destination sheet prevents undo", async () => {
  const h = await bootWithPoints({ "career.driver.2": CAREERS["career.driver.2"],
    "careerSetup.driver.2.haas": SHEET_B, "careerSetup.driver.2.mclaren": { pad: "x".repeat(5000) } });
  const env = { format: h.CB.FORMAT, slots: [{ flavour: "driver", i: 2,
    data: CAREERS["career.driver.0"], setups: { haas: SHEET } }] };
  const before = diskOf(h, "career");
  const r = plain(await h.CB.applyWithUndo(env, { rawText: JSON.stringify(env) }));
  assert.equal(r.ok, false);
  assert.equal(r.reason, "undo-unavailable");
  assert.equal(r.detail, "invalid-or-too-large");
  assert.deepEqual(r.written, []);
  assert.deepEqual(diskOf(h, "career"), before);
});

test("(7) import into slot N, then undo: the career and its careerSetup.<f>.<N>.* sheets come back byte-identical", async () => {
  const src = await boot(Object.assign({}, CAREERS, { "careerSetup.driver.0.haas": SHEET, "careerSetup.driver.0.ferrari": SHEET }));
  const row = plain(src.CB.build()).slots.find((r) => r.flavour === "driver" && r.i === 0);
  const env = { format: src.CB.FORMAT, slots: [Object.assign({}, row, { i: 2 })] };

  const h = await bootWithPoints({ "career.driver.2": CAREERS["career.driver.2"],
    "careerSetup.driver.2.haas": SHEET_B, "careerSetup.driver.2.mclaren": SHEET_B, "careerSetup.driver.1.haas": SHEET_B });
  const before = { career: diskOf(h, "career.driver.2"), sheets: diskOf(h, "careerSetup.driver.2."), other: diskOf(h, "careerSetup.driver.1.") };
  assert.equal(Object.keys(before.sheets).length, 2);

  const r = plain(await h.CB.applyWithUndo(env, { rawText: JSON.stringify(env) }));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(sheetsIn(h, "careerSetup.driver.2."), { "careerSetup.driver.2.ferrari": SHEET, "careerSetup.driver.2.haas": SHEET });
  assert.notDeepEqual(diskOf(h, "career.driver.2"), before.career);

  const items = (await h.points.list("driver", 2)).items;
  assert.deepEqual(items.map((x) => x.reason), ["before-import"]);
  const undo = plain(await h.points.restore(await h.points.preview("driver", 2, items[0].id)));
  assert.equal(undo.ok, true, undo.reason);
  assert.equal(undo.durable, true);
  assert.deepEqual(diskOf(h, "career.driver.2"), before.career, "the career key, byte for byte");
  assert.deepEqual(diskOf(h, "careerSetup.driver.2."), before.sheets, "the slot's sheets, byte for byte, the file's ferrari gone");
  assert.deepEqual(diskOf(h, "careerSetup.driver.1."), before.other, "another slot's sheets are untouched");
  // The undo kept what it replaced: restoring that "before-restore" point brings the import back, sheets included.
  const redo = (await h.points.list("driver", 2)).items.find((x) => x.reason === "before-restore");
  assert.equal((await h.points.restore(await h.points.preview("driver", 2, redo.id))).ok, true);
  assert.deepEqual(sheetsIn(h, "careerSetup.driver.2."), { "careerSetup.driver.2.ferrari": SHEET, "careerSetup.driver.2.haas": SHEET });
});

test("(7b) a point without setups leaves the sheets alone; a sheet changed after the preview refuses", async () => {
  const h = await bootWithPoints({ "career.driver.1": CAREERS["career.driver.1"], "careerSetup.driver.1.haas": SHEET_B });
  const saved = plain(await h.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" }));
  assert.equal(saved.ok, true, saved.reason);
  const rows = () => h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.1").items;
  assert.equal(rows()[0].setups, JSON.stringify({ haas: SHEET_B }), "the point carries the slot's sheets");

  // A sheet saved between preview and restore: refused, nothing written.
  let token = await h.points.preview("driver", 1, saved.id);
  h.store.write("careerSetup.driver.1.ferrari", SHEET_C);
  assert.equal(plain(await h.points.restore(token)).reason, "slot-changed");
  assert.deepEqual(plain(h.store.get("careerSetup.driver.1.ferrari", null)), SHEET_C);

  // A point taken before m3 has no `setups`: its restore writes the career only.
  delete rows().find((x) => x.id === saved.id).setups;
  token = await h.points.preview("driver", 1, saved.id);
  const r = plain(await h.points.restore(token));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(sheetsIn(h, "careerSetup.driver.1."), { "careerSetup.driver.1.ferrari": SHEET_C, "careerSetup.driver.1.haas": SHEET_B });

  // An out-of-bounds stored `setups` drops the point like any other invalid row.
  rows().find((x) => x.id === saved.id).setups = JSON.stringify({ "bad team!": SHEET });
  assert.equal((await h.points.list("driver", 1)).items.some((x) => x.id === saved.id), false);
});

test("(8) applyWithUndo pins the sheets at its dry run: one saved during the restore-point await refuses the import", async () => {
  const data = CAREERS["career.driver.0"];
  const h = await boot({ "career.driver.1": CAREERS["career.driver.1"], "careerSetup.driver.1.haas": SHEET_B });
  h.ctx.CareerRestorePoints = { capture: async () => { h.store.write("careerSetup.driver.1.mclaren", SHEET_C); return { ok: true, durable: true }; } };
  const env = { format: h.CB.FORMAT, slots: [{ flavour: "driver", i: 1, data, setups: { haas: SHEET } }] };
  const r = plain(await h.CB.applyWithUndo(env, { rawText: JSON.stringify(env) }));
  assert.deepEqual({ ok: r.ok, reason: r.reason, slot: r.slot }, { ok: false, reason: "conflict", slot: "driver:1" });
  assert.deepEqual(plain(h.store.get("career.driver.1", null)), plain(CAREERS["career.driver.1"]), "the slot is not written");
  assert.deepEqual(sheetsIn(h, "careerSetup.driver.1."), { "careerSetup.driver.1.haas": SHEET_B, "careerSetup.driver.1.mclaren": SHEET_C });
});

// #15523: two saved slots, each with a full history of three round points, and a file that replaces both.
async function bootFullHistories(extra = {}) {
  const h = await bootWithPoints(Object.assign({ "career.driver.1": CAREERS["career.driver.1"], "career.driver.2": CAREERS["career.driver.2"] }, extra));
  const old = (i, money) => Object.assign({}, CAREERS["career.driver." + i], { money });
  for (const i of [1, 2]) for (const money of [1, 2, 3]) {
    assert.equal((await h.points.capture("driver", i, old(i, money), { reason: "round" })).ok, true);
  }
  const slots = h.idb.dbs.get("apex26-restore-points").get("slots");
  h.old = old;
  h.history = (i) => structuredClone(slots.get("driver." + i).items);
  h.before = { 1: h.history(1), 2: h.history(2) };
  assert.deepEqual(h.before[2].map((x) => JSON.parse(x.json).money), [3, 2, 1]);
  const env = { format: h.CB.FORMAT, slots: [1, 2].map((i) => ({ flavour: "driver", i, data: CAREERS["career.driver.0"] })) };
  h.importBoth = async () => plain(await h.CB.applyWithUndo(env, { rawText: JSON.stringify(env) }));
  // Run `during(saved)` once, after the import's own capture of slot i committed.
  h.afterCapture = (i, during) => {
    let ran = false;
    h.ctx.CareerRestorePoints = Object.assign({}, h.points, { capture: async (f, n, data, o) => {
      const saved = await h.points.capture(f, n, data, o);
      if (n === i && !ran) { ran = true; await during(saved); }
      return saved;
    } });
  };
  return h;
}

test("#15523 an import refused by a conflict leaves every slot's full history as it was, on each retry", async () => {
  const h = await bootFullHistories();
  for (const money of [71, 72]) {
    h.afterCapture(2, () => { h.store.write("career.driver.1", h.old(1, money)); });
    const r = await h.importBoth();
    assert.deepEqual({ ok: r.ok, reason: r.reason, slot: r.slot }, { ok: false, reason: "conflict", slot: "driver:1" });
    assert.deepEqual(h.history(1), h.before[1]);
    assert.deepEqual(h.history(2), h.before[2]);
  }
});

test("#15523 a refused capture on a later slot takes the earlier slot's point back", async () => {
  const h = await bootFullHistories({ "careerSetup.driver.2.haas": { pad: "x".repeat(5000) } });
  const r = await h.importBoth();
  assert.deepEqual({ ok: r.ok, reason: r.reason, slot: r.slot }, { ok: false, reason: "undo-unavailable", slot: "driver:2" });
  assert.deepEqual(h.history(1), h.before[1]);
  assert.deepEqual(h.history(2), h.before[2]);
});

test("#15523 an import that wrote one slot keeps that slot's point and takes back the refused slot's", async () => {
  const h = await bootFullHistories();
  const write = h.store.write;
  h.store.write = function (k, v, o) { return k === "career.driver.2" ? { ok: false, durable: false, reason: "blocked" } : write.call(this, k, v, o); };
  const r = await h.importBoth();
  h.store.write = write;
  assert.deepEqual({ ok: r.ok, reason: r.reason, written: r.written }, { ok: false, reason: "blocked", written: ["driver:1"] });
  assert.deepEqual(h.history(1).map((x) => x.reason), ["before-import", "round", "round"]);
  assert.equal(JSON.parse(h.history(1)[0].json).money, CAREERS["career.driver.1"].money);
  assert.deepEqual(h.history(1).slice(1), h.before[1].slice(0, 2));
  assert.deepEqual(h.history(2), h.before[2]);
});

test("#15523 a point taken by something else during a refused import is kept", async () => {
  const h = await bootFullHistories();
  h.afterCapture(1, async () => {
    assert.equal((await h.points.capture("driver", 1, h.old(1, 9), { reason: "round" })).ok, true);
    h.store.write("career.driver.1", h.old(1, 9));
  });
  assert.equal((await h.importBoth()).reason, "conflict");
  assert.deepEqual(h.history(1).map((x) => JSON.parse(x.json).money), [9, 3, 2]);
  assert.deepEqual(h.history(2), h.before[2]);
});

test("#15523 a slot written only for this session keeps its point; the slots after it do not", async () => {
  const h = await bootFullHistories();
  const write = h.store.write;
  h.store.write = function (k, v, o) { const r = write.call(this, k, v, o); return k === "career.driver.1" ? { ok: true, durable: false, reason: "QuotaExceededError" } : r; };
  const r = await h.importBoth();
  h.store.write = write;
  assert.deepEqual({ durable: r.durable, written: r.written }, { durable: false, written: ["driver:1"] });
  assert.deepEqual(h.history(1).map((x) => x.reason), ["before-import", "round", "round"]);
  assert.deepEqual(h.history(2), h.before[2]);
});

test("#15523 a round capture that found its save already in the import's point keeps that point", async () => {
  const h = await bootFullHistories();
  h.afterCapture(1, async () => {
    const same = await h.points.capture("driver", 1, h.store.get("career.driver.1", null), { reason: "round" });
    assert.equal(same.duplicate, true);
    h.store.write("career.driver.1", h.old(1, 9));
  });
  assert.equal((await h.importBoth()).reason, "conflict");
  assert.equal(JSON.parse(h.history(1)[0].json).money, CAREERS["career.driver.1"].money);
  assert.deepEqual(h.history(2), h.before[2]);
});

test("#15523 a live slot captured twice in one refused import loses both points, newest first", async () => {
  const h = await bootFullHistories();
  let armed = h.store.keyRevision("career.driver.1"), captures = 0;
  h.ctx.Career = Object.assign({}, careerSlots, { slot: () => ({ flavour: "driver", i: 1 }), armedRevision: () => armed, conflicted: () => false });
  h.ctx.CareerRestorePoints = Object.assign({}, h.points, { capture: async (f, i, data, o) => {
    const saved = await h.points.capture(f, i, data, o);
    if (i !== 1) return saved;
    captures++;
    // First the live career saves its own slot, so it is captured again; then slot 2 changes and refuses the import.
    if (captures === 1) { h.store.write("career.driver.1", h.old(1, 81)); armed = h.store.keyRevision("career.driver.1"); }
    else h.store.write("career.driver.2", h.old(2, 82));
    return saved;
  } });
  const r = await h.importBoth();
  assert.deepEqual({ reason: r.reason, slot: r.slot, captures }, { reason: "conflict", slot: "driver:2", captures: 2 });
  assert.deepEqual(h.history(1), h.before[1]);
  assert.deepEqual(h.history(2), h.before[2]);
});

test("(7c) a slot whose sheets a point cannot all hold keeps them: no `setups`, and its restore leaves every sheet", async () => {
  const big = { pad: "x".repeat(5000), seed: 120 };
  for (const [what, extra] of [["an oversize sheet", { "careerSetup.driver.1.ferrari": big }],
    ["a 13th sheet", Object.fromEntries(Array.from({ length: 12 }, (_, n) => ["careerSetup.driver.1.t" + n, SHEET_B]))]]) {
    const h = await bootWithPoints(Object.assign({ "career.driver.1": CAREERS["career.driver.1"], "careerSetup.driver.1.haas": SHEET_B }, extra));
    const saved = plain(await h.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" }));
    assert.equal(saved.ok, true, what);
    const row = h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.1").items[0];
    assert.equal("setups" in row, false, what + ": the point carries no partial sheet set");
    const held = sheetsIn(h, "careerSetup.driver.1.");
    h.store.write("careerSetup.driver.1.haas", SHEET_C);
    const r = plain(await h.points.restore(await h.points.preview("driver", 1, saved.id)));
    assert.equal(r.ok, true, what + ": " + r.reason);
    assert.deepEqual(sheetsIn(h, "careerSetup.driver.1."), Object.assign({}, held, { "careerSetup.driver.1.haas": SHEET_C }), what + ": every sheet survives");
  }
});

test("(7d) a sheet the store refuses during restore is reported by name, not as a clean restore", async () => {
  const h = await bootWithPoints({ "career.driver.1": CAREERS["career.driver.1"], "careerSetup.driver.1.haas": SHEET_B });
  const saved = plain(await h.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" }));
  h.store.write("careerSetup.driver.1.haas", SHEET_C);
  const token = await h.points.preview("driver", 1, saved.id);
  const write = h.store.write;
  h.store.write = function (k, v, o) { return k === "careerSetup.driver.1.haas" ? { ok: false, durable: false, reason: "QuotaExceededError" } : write.call(this, k, v, o); };
  const r = plain(await h.points.restore(token));
  h.store.write = write;
  assert.deepEqual({ ok: r.ok, reason: r.reason, sheetsFailed: r.sheetsFailed, durable: r.durable }, { ok: false, reason: "sheets-partial", sheetsFailed: ["careerSetup.driver.1.haas"], durable: false });
});

// #16337: one set of limits for a saved sheet (a bounded team id, 4096 characters, 12 a slot). Every door that
// reads a file or a stored point gives the same answer, so a backup never holds a setup that a restore refuses.
const sized = (n) => { const o = { pad: "", seed: 120 }; o.pad = "x".repeat(n - JSON.stringify(o).length); return o; };
const bagOf = (setups) => Object.fromEntries([["career.driver.1", CAREERS["career.driver.1"]],
  ...Object.keys(setups).map((t) => ["careerSetup.driver.1." + t, setups[t]])]);
// A booted stack with one stored point on driver slot 1, and `pointTakes(setups)`: is that point still listed?
async function bootDoors() {
  const h = await bootWithPoints({ "career.driver.1": CAREERS["career.driver.1"] });
  assert.equal((await h.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" })).ok, true);
  h.pointTakes = async (setups) => {
    h.idb.dbs.get("apex26-restore-points").get("slots").get("driver.1").items[0].setups = JSON.stringify(setups);
    return (await h.points.list("driver", 1)).items.length === 1;
  };
  h.backupReason = (setups) => {
    const r = plain(h.CB.validate({ format: h.CB.FORMAT, slots: [{ flavour: "driver", i: 1, data: CAREERS["career.driver.1"], setups }] }));
    return r.rejected.length ? r.rejected[0].reason : null;
  };
  return h;
}

test("(9) backup, career file, restore point and save registry accept the same setups (#16337)", async () => {
  const h = await bootDoors();
  vm.runInContext(read("js/core/save-schema-registry.js").replace(/^const\b/gm, "var"), h.ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  const registry = vm.runInContext("SaveSchemaRegistry", h.ctx);
  assert.equal(JSON.stringify(sized(4096)).length, 4096);
  const own = JSON.parse('{"__proto__":{"x":1}}');
  const cases = [
    // what, team id, sheet, accepted, the id itself is fine
    ["a plain sheet", "haas", SHEET_B, true, true],
    ["a 64-character team id", "t".repeat(64), SHEET_B, true, true],
    ["every id character class", "A-z_09", SHEET_B, true, true],
    ["a 65-character team id", "t".repeat(65), SHEET_B, false, false],
    ["a dot in the id", "ha.as", SHEET_B, false, false],
    ["a space in the id", "ha as", SHEET_B, false, false],
    ["a 4096-character sheet", "haas", sized(4096), true, true],
    ["a 4097-character sheet", "haas", sized(4097), false, true],
    ["a list", "haas", [1, 2], false, true],
    ["a number", "haas", 7, false, true],
    ["null", "haas", null, false, true],
    ["an own __proto__ key", "haas", own, false, true],
  ];
  for (const [what, team, sheet, ok, idOk] of cases) {
    const setups = { [team]: sheet };
    assert.equal(h.backupReason(setups), ok ? null : "setup-invalid", what + ": backup file");
    assert.equal(await h.pointTakes(setups), ok, what + ": restore point");
    const r = plain(await (await boot()).SE.applyCareer({ format: "apex26-career-v1", careers: bagOf(setups) }));
    assert.deepEqual({ applied: r.applied, skipped: r.skipped }, ok ? { applied: 2, skipped: 0 } : { applied: 1, skipped: 1 }, what + ": career file");
    assert.equal(registry.resolve("careerSetup.driver.1." + team) !== null, idOk, what + ": save registry");
  }
  // What the two writers keep of a stored sheet stops at the same size.
  for (const [n, kept] of [[4096, true], [4097, false]]) {
    const w = await bootWithPoints({ "career.driver.1": CAREERS["career.driver.1"], "careerSetup.driver.1.haas": sized(n) });
    assert.equal("setups" in plain(w.CB.build()).slots.find((s) => s.flavour === "driver" && s.i === 1), kept, n + ": backup writer");
    await w.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" });
    assert.equal("setups" in w.idb.dbs.get("apex26-restore-points").get("slots").get("driver.1").items[0], kept, n + ": restore-point writer");
    // The GARAGE file's free-play sheet and class design share the size, not the other rules.
    for (const k of ["setup.haas", "carDesign.F2.haas"]) assert.equal(h.SE.garageValue(k, sized(n)) !== undefined, kept, n + ": " + k);
  }
  assert.notEqual(h.SE.garageValue("setup.haas", own), undefined, "the garage door does not refuse an own __proto__ key");
});

test("(10) twelve setups a slot everywhere; past twelve each door keeps its own answer (#16337)", async () => {
  const ids = Array.from({ length: 13 }, (_, n) => "t" + String(n).padStart(2, "0"));
  const many = (n) => Object.fromEntries(ids.slice(0, n).map((t) => [t, SHEET_B]));
  const h = await bootDoors();
  assert.equal(h.CB.SHEETS_PER_SLOT, 12);
  assert.equal(h.SE._core.CAREER_BAG_KEYS_MAX, 7 + 6 * 12);
  // Files and stored points: 12 pass; a 13th refuses the backup row and the point, and the career file drops just it.
  assert.equal(h.backupReason(many(12)), null);
  assert.equal(h.backupReason(many(13)), "too-many-setups");
  assert.equal(await h.pointTakes(many(12)), true);
  assert.equal(await h.pointTakes(many(13)), false);
  for (const n of [12, 13]) {
    const b = await boot();
    const r = plain(await b.SE.applyCareer({ format: "apex26-career-v1", careers: bagOf(many(n)) }));
    assert.deepEqual({ applied: r.applied, skipped: r.skipped }, { applied: 13, skipped: n - 12 });
    assert.deepEqual(Object.keys(sheetsIn(b, "careerSetup.driver.1.")), ids.slice(0, 12).map((t) => "careerSetup.driver.1." + t));
  }
  // Writers: the backup keeps the first 12 by team id, while a point keeps all of them or none.
  for (const n of [12, 13]) {
    const w = await bootWithPoints(bagOf(many(n)));
    assert.deepEqual(Object.keys(plain(w.CB.build()).slots.find((s) => s.flavour === "driver" && s.i === 1).setups), ids.slice(0, 12));
    await w.points.capture("driver", 1, CAREERS["career.driver.1"], { reason: "round" });
    const row = w.idb.dbs.get("apex26-restore-points").get("slots").get("driver.1").items[0];
    assert.deepEqual(row.setups && Object.keys(JSON.parse(row.setups)), n === 12 ? ids.slice(0, 12) : undefined);
  }
  // The point's own byte budget, which the two limits set.
  assert.equal(h.points.limits.setupBytes, 12 * (4096 + 80) * 2);
});
