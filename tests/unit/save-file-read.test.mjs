// save-file-read.test.mjs — #7933 m1-m2 (#6602 phases 4-5): SaveFile.migrate is the one ladder, SaveFile.read the
// any-format reader. Both are pure and live in LAZY_SAVES_DATA (the eager shell is at its budget).
//
// migrate: the career rungs give exactly what SaveMigrate.migrateCareer gives; the settings legacy shapes
// (REDUCE MOTION under appearance, the old brakeCue row, steerSchema) moved out of applySettings unchanged; ttlb
// v1→v2 is GameStore's packer; one version rule for every marker; a newer record is reported, never migrated down.
// read: every legacy fixture (and Bryce's real phone exports) reads into the expected sections; a newer-build
// career slot is skipped and reported, the rest kept (D2); file-level junk is refused; a new envelope round-trips.
// The phase-0 goldens (save-file-golden.test.mjs) pin the doors.
//
// Run: node --test tests/unit/save-file-read.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { careerSlots } from "../helpers/career-slots.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const fixture = (name) => JSON.parse(read("tests/data/save-fixtures/" + name));
const run = (ctx, f) => loadJs(ctx, f, { constToVar: true });

function boot() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, Map, Set, Date, String, RegExp, Error, Blob,
    Log: { info() {}, warn() {}, debug() {}, error() {} } });
  run(ctx, "js/core/mat4.js");
  run(ctx, "js/data/teams.js");
  run(ctx, "js/input/steer-tuning.js");
  seedSaveFile(ctx);
  // The ttlb rung uses the store's own board packer (store.js is not loaded here: its two pure helpers are).
  const store = read("js/core/store.js");
  const a = store.indexOf("  function ttParseBoard(b) {"), b = store.indexOf("  function ttWrite(trackId, laps) {");
  vm.runInContext("var GameStore = (function () { const store = null; " + store.slice(a, b)
    + " return { ttParseBoard, ttPackBoard }; })();", ctx, { filename: absSrc("js/core/store.js") });
  return { SF: vm.runInContext("SaveFile", ctx), SM: vm.runInContext("SaveMigrate", ctx), ST: vm.runInContext("SteerTuning", ctx), GS: vm.runInContext("GameStore", ctx) };
}

const SAVES_LOAD = ["js/core/mat4.js", "js/data/teams.js", "js/career/save-migrate.js", "js/core/store.js",
  "js/career/career-backup-merge.js", "js/career/career-backup.js", "js/ui/settings-export.js", "js/career/save-file.js",
  "js/ui/settings-export-body.js"];

async function bootCareerExport(seed = {}) {
  const disk = makeStorage(Object.fromEntries(Object.entries(seed).map(([k, v]) => ["apex26." + k, JSON.stringify(v)])));
  const sb = {
    Career: careerSlots, Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob, Promise,
    isNaN, isFinite, parseInt, parseFloat, RegExp, Error, TypeError, RangeError, Symbol, WeakMap, queueMicrotask,
    setTimeout: () => 0, clearTimeout() {}, Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    navigator: { userAgent: "node", maxTouchPoints: 0, locks: { request(n, o, cb) { return Promise.resolve(cb({ name: n })); } } },
    localStorage: disk, Tracks: { LIST: [] }, NativeDownload: { viable: () => true, saveBlob: async () => ({ ok: true }) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of SAVES_LOAD) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  vm.runInContext("GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;", ctx);
  await vm.runInContext("GameStore.store.careerWriter.ready", ctx);
  return { SF: vm.runInContext("SaveFile", ctx), CB: vm.runInContext("CareerBackup", ctx), store: vm.runInContext("GameStore.store", ctx) };
}

function careerBagWithNullEmpties(slotSave, SM) {
  const data = {};
  for (const f of ["driver", "myteam"]) {
    for (let i = 0; i < 3; i++) data["career." + f + "." + i] = (f === "driver" && i === 0) ? slotSave : null;
  }
  data.careerSlot = "driver:0";
  return { format: "apex26-save", v: 1, kind: "backup", exportedAt: "2026-12-24T00:00:00Z", build: "test",
    sections: { career: { v: SM.CAREER_V, data } } };
}

// ── migrate ────────────────────────────────────────────────────────────────
test("migrate career: every rung gives what migrateCareer gives, and the input is not mutated", () => {
  const { SF, SM } = boot();
  for (const [v, save] of [[undefined, { money: 5 }], [1, { v: 1, money: 7, season: { round: 2, pts: {}, teamPts: {}, driverCodes: {} } }],
    [2, { v: 2, money: 9, flavour: "myteam" }]]) {
    const before = plain(save);
    const r = plain(SF.migrate("career", v, save));
    assert.deepEqual(save, before, "migrate is pure");
    assert.equal(r.v, SM.CAREER_V);
    assert.deepEqual(r.data, plain(SM.migrateCareer(plain(save))), "v" + v + " climbs the same ladder");
  }
});

test("migrate: one version rule — a newer marker is reported, a bad marker or an unknown section is invalid", () => {
  const { SF, SM } = boot();
  assert.deepEqual(plain(SF.migrate("career", SM.CAREER_V + 1, { v: SM.CAREER_V + 1 })), { newer: true });
  assert.deepEqual(plain(SF.migrate("ttlb", 3, { v: 3, laps: [] })), { newer: true });
  assert.deepEqual(plain(SF.migrate("settings", 2, {})), { newer: true });
  for (const bad of [-1, 1.5, "x", null, {}]) assert.deepEqual(plain(SF.migrate("career", bad, {})), { invalid: true }, String(bad));
  assert.deepEqual(plain(SF.migrate("career", 2, "not a save")), { invalid: true });
  assert.deepEqual(plain(SF.migrate("nope", 1, {})), { invalid: true });
  assert.deepEqual(plain(SF.migrate("__proto__", 1, {})), { invalid: true });
  assert.equal(SF.migrate("career", "2", { v: "2", money: 1 }).v, SM.CAREER_V, "digit-only strings keep loading");
});

test("migrate ttlb: a v1 array packs to v2 (one context per class), a v2 board comes back as it was", () => {
  const { SF, GS } = boot();
  const ctxA = "A".repeat(40), ctxB = "B".repeat(40);
  const v1 = [{ t: 80.5, code: "YOU", ts: 1, context: ctxA }, { t: 81, code: "YOU", ts: 2, context: ctxA },
    { t: 82, code: "YOU", ts: 3, context: ctxB }, { t: 90, code: "OLD", ts: 4 }, { t: -1 }, null];
  const before = plain(v1);
  const r = plain(SF.migrate("ttlb", SF.ttlbVersion(v1), v1));
  assert.deepEqual(v1, before);
  assert.equal(r.v, 2);
  assert.deepEqual(r.data.classes, [ctxA, ctxB]);
  assert.deepEqual(r.data.laps.map((e) => e.c), [0, 0, 1, undefined]);
  assert.deepEqual(plain(GS.ttParseBoard(r.data)), plain(GS.ttParseBoard(v1)), "the rows a caller sees are unchanged");
  assert.deepEqual(plain(SF.migrate("ttlb", SF.ttlbVersion(r.data), r.data)).data, r.data, "idempotent");
  assert.equal(SF.ttlbVersion("junk"), null);
  assert.deepEqual(plain(SF.migrate("ttlb", 1, "junk")), { invalid: true });
});

test("ttPackBoard drops a stray `c` on a v1 row, so the lap keeps its own class (#12601)", () => {
  const { GS } = boot();
  const packed = plain(GS.ttPackBoard([{ t: 80, c: 1 }]));
  assert.equal("c" in packed.laps[0], false, "no context, so no class index");
  const ctxA = "A".repeat(40);
  const rows = [{ t: 81, code: "YOU", ts: 1, context: ctxA }, { t: 82, code: "OLD", ts: 2, c: 0 }];
  assert.deepEqual(plain(GS.ttParseBoard(GS.ttPackBoard(rows))),
    [{ t: 81, code: "YOU", ts: 1, context: ctxA }, { t: 82, code: "OLD", ts: 2 }], "round-trip keeps each lap on its class");
});

test("migrate settings: the legacy shapes move as they were, and a current file comes back equal", () => {
  const { SF, ST } = boot();
  const legacy = { appearance: { motion: "reduce", theme: "x" }, steering: { brakeCue: "on", steerSchema: 2, steerPace: 3 } };
  const before = plain(legacy);
  const r = plain(SF.migrate("settings", 1, legacy));
  assert.deepEqual(legacy, before, "migrate is pure");
  assert.equal(r.v, 1);
  assert.equal(r.data.a11y.motion, "reduce");
  assert.equal(r.data.driving.lineBrakeCue, "on");
  assert.equal(Object.hasOwn(r.data.steering, "brakeCue"), false);
  assert.deepEqual(r.data.steering, plain(ST.migrateValues(2, { steerSchema: 2, steerPace: 3 })), "the steerSchema rung is SteerTuning's ladder");
  const own = plain(SF.migrate("settings", 1, { appearance: { motion: "reduce" }, a11y: { motion: "off" },
    steering: { brakeCue: "on" }, driving: { lineBrakeCue: "off" } }));
  assert.equal(own.data.a11y.motion, "off", "the file's own a11y choice wins");
  assert.equal(own.data.driving.lineBrakeCue, "off");
  const current = { a11y: { motion: "auto" }, steering: { steerSchema: ST.STEER_SCHEMA, steerPace: 9 } };
  assert.deepEqual(plain(SF.migrate("settings", 1, current)).data, current);
  for (const junk of [undefined, null, 5, [1]]) assert.deepEqual(plain(SF.migrate("settings", 1, junk)).data, {}, String(junk));
});

// ── read ───────────────────────────────────────────────────────────────────
test("read: the five legacy formats are exactly the adapters", () => {
  const { SF } = boot();
  assert.deepEqual(plain(SF.LEGACY_FORMATS).sort(), ["apex26-career-backup-v1", "apex26-career-v1", "apex26-garage-v1",
    "apex26-recovery-v1", "apex26-settings-v1"]);
});

test("read: every Bryce phone export reads as a settings section (plus progress), nothing skipped", () => {
  const { SF } = boot();
  const files = fs.readdirSync(path.join(ROOT, "tests/data")).filter((f) => /^settings-live-export-\d{4}-\d\d-\d\d\.json$/.test(f));
  assert.ok(files.length >= 3);
  for (const name of files) {
    const text = read("tests/data/" + name);
    const file = JSON.parse(text);
    const r = plain(SF.read(text));
    assert.equal(r.ok, true, name);
    assert.equal(r.legacy, true);
    assert.equal(r.format, "apex26-settings-v1");
    assert.deepEqual(r.skipped, [], name);
    assert.equal(r.sections.settings.v, 1);
    assert.equal(r.sections.settings.mode, file.mode === "changes" ? "changes" : "all");
    assert.deepEqual(r.sections.settings.data, plain(SF.migrate("settings", 1, file.settings).data));
    assert.deepEqual(Object.keys(r.sections.settings.data).sort(), Object.keys(file.settings).sort(), name + ": every group survives");
    if (file.ttlb !== undefined) assert.deepEqual(r.sections.progress.data.ttlb, file.ttlb);
    if (file.progress !== undefined) assert.deepEqual(r.sections.progress.data.progress, file.progress);
    assert.deepEqual(r.device, file.device ?? null);
  }
});

test("read: garage-v1 and career-v1 fixtures keep every row", () => {
  const { SF, SM } = boot();
  const g = fixture("garage-v1.json");
  const rg = plain(SF.read(JSON.stringify(g)));
  assert.equal(rg.ok, true);
  assert.deepEqual(rg.sections, { garage: { v: 1, data: g.garage } });
  const c = fixture("career-v1.json");
  const rc = plain(SF.read(c));
  assert.equal(rc.sections.career.v, SM.CAREER_V);
  assert.deepEqual(rc.skipped, []);
  for (const k of Object.keys(c.careers)) assert.deepEqual(rc.sections.career.data[k], c.careers[k], k);
  assert.deepEqual(rc.sections.career.data.badges, c.badges);
});

test("read: career-backup-v1 maps slots to the career file's keys; recovery-v1 keeps its one career", () => {
  const { SF } = boot();
  const b = fixture("career-backup-v1.json");
  const rb = plain(SF.read(b));
  assert.equal(rb.ok, true);
  assert.deepEqual(rb.skipped, []);
  for (const row of b.slots) assert.deepEqual(rb.sections.career.data["career." + row.flavour + "." + row.i], row.data);
  assert.deepEqual(rb.sections.career.data.badges, b.badges);
  const withSheets = plain(b);
  withSheets.slots[0].setups = { haas: { arbF: 4, seed: 1 } };
  const rs = plain(SF.read(withSheets));
  const r0 = withSheets.slots[0];
  assert.deepEqual(rs.sections.career.data["careerSetup." + r0.flavour + "." + r0.i + ".haas"], { arbF: 4, seed: 1 }, "#7937 sheets ride their slot");
  const rec = fixture("recovery-v1.json");
  const rr = plain(SF.read(rec));
  assert.equal(rr.kind, "recovery");
  assert.deepEqual(rr.sections.career.recovery, { career: rec.career, season: rec.season });
  const aliased = { ...rec, season: plain(rec.career.season) };
  assert.deepEqual(plain(SF.read(aliased)).sections.career.recovery, { career: rec.career });
});

test("read: a newer-build or broken career slot is skipped and reported, the rest kept (D2)", () => {
  const { SF, SM } = boot();
  const c = fixture("career-v1.json");
  c.careers["career.driver.1"] = { v: SM.CAREER_V + 1, money: 1 };
  c.careers["career.myteam.0"] = [1, 2];
  const r = plain(SF.read(c));
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, [{ section: "career", key: "career.driver.1", reason: "newer-version" },
    { section: "career", key: "career.myteam.0", reason: "not-object" }]);
  assert.equal(Object.hasOwn(r.sections.career.data, "career.driver.1"), false);
  assert.deepEqual(r.sections.career.data["career.driver.0"], c.careers["career.driver.0"]);
  const b = fixture("career-backup-v1.json");
  b.slots.push({ flavour: "driver", i: 9, data: {} }, { ...b.slots[0] });
  const rb = plain(SF.read(b));
  assert.deepEqual(rb.skipped.map((s) => s.reason), ["bad-slot", "duplicate-slot"]);
});

test("read: file-level junk is refused whole; there is nothing to skip", () => {
  const { SF } = boot();
  assert.equal(SF.read("{nope").reason, "bad-json");
  assert.equal(SF.read("[]").reason, "not-object");
  assert.equal(SF.read({ format: "apex26-settings-v9" }).reason, "wrong-format");
  assert.equal(SF.read({ format: "toString" }).reason, "wrong-format");
  assert.equal(SF.read({ format: "apex26-save", v: 2, sections: {} }).reason, "newer-version");
  assert.equal(SF.read({ format: "apex26-save", v: "x", sections: {} }).reason, "invalid-version");
  assert.equal(SF.read(" ".repeat(8 * 1024 * 1024 + 1)).reason, "too-large");
});

test("read: the apex26-save envelope keeps known sections, skips unknown, newer and broken ones", () => {
  const { SF, SM } = boot();
  const env = { format: "apex26-save", v: 1, kind: "backup", exportedAt: "2026-12-02T00:00:00Z", build: "abc",
    device: { desktop: false }, sections: {
      settings: { v: 1, mode: "all", data: { a11y: { motion: "auto" } } },
      garage: { v: 1, data: { "parts.haas": { wing: 3 } } },
      career: { v: SM.CAREER_V, data: { "career.driver.0": { v: SM.CAREER_V, money: 3 }, "career.driver.1": { v: 99 }, careerSlot: "driver:0" } },
      progress: { v: 2, data: {} },
      photos: { v: 1, data: {} },
    }, skipped: [{ section: "career", key: "career.myteam.2", reason: "not-object" }] };
  const r = plain(SF.read(JSON.stringify(env)));
  assert.equal(r.ok, true);
  assert.equal(r.legacy, false);
  assert.deepEqual(Object.keys(r.sections).sort(), ["career", "garage", "settings"]);
  assert.deepEqual(r.sections.settings, env.sections.settings);
  assert.deepEqual(r.sections.career.data, { "career.driver.0": { v: SM.CAREER_V, money: 3 }, careerSlot: "driver:0" });
  assert.deepEqual(r.skipped, [
    { section: "career", key: "career.driver.1", reason: "newer-version" },
    { section: "progress", key: null, reason: "newer-version" },
    { section: "photos", key: null, reason: "unknown-section" },
    { section: "career", key: "career.myteam.2", reason: "not-object" },
  ]);
  assert.deepEqual([r.kind, r.exportedAt, r.build, r.device], ["backup", env.exportedAt, "abc", { desktop: false }]);
  assert.deepEqual(env.sections.career.data["career.driver.1"], { v: 99 }, "read never mutates the file");
});

// #11604 H7: an own "__proto__" from JSON.parse must not re-prototype a section's data bag.
test("read: a __proto__ key in a section's data is dropped, the bag keeps a plain prototype", () => {
  const { SF, SM } = boot();
  const text = '{"format":"apex26-save","v":1,"kind":"backup","sections":{'
    + '"career":{"v":' + SM.CAREER_V + ',"data":{"__proto__":{"evil":1},"careerSlot":"driver:0"}},'
    + '"garage":{"v":1,"data":{"__proto__":{"evil":2},"parts.haas":{"wing":3}}}}}';
  const r = SF.read(text);
  assert.equal(r.ok, true);
  for (const name of ["career", "garage"]) {
    const d = r.sections[name].data;
    const proto = Object.getPrototypeOf(d);
    assert.ok(proto && Object.getPrototypeOf(proto) === null, name + ": the prototype is Object.prototype");
    assert.equal("evil" in d, false, name + ": no inherited key");
    assert.equal(Object.prototype.hasOwnProperty.call(d, "__proto__"), false, name + ": no own __proto__ either");
  }
  assert.deepEqual(Object.keys(r.sections.career.data), ["careerSlot"]);
  assert.deepEqual(Object.keys(r.sections.garage.data), ["parts.haas"]);
});

// #14609: EXPORT ALL writes six rows with data:null for empty slots; careerRows must drop those before preview/apply.
test("#14609: apex26-save null career rows are not counted as slots on read", async () => {
  const slotSave = fixture("career-v1.json").careers["career.driver.0"];
  const { SF, SM } = boot();
  const rd = plain(SF.read(JSON.stringify(careerBagWithNullEmpties(slotSave, SM))));
  assert.equal(rd.ok, true);
  const careerPv = SF.preview(rd).sections.find((s) => s.name === "career");
  assert.equal(careerPv.count, 1);
  assert.match(careerPv.text, /^1 career slot/);
  assert.equal(Object.keys(rd.sections.career.data).filter((k) => /^career\.(driver|myteam)\.[0-2]$/.test(k)).length, 1);
  const dst = await bootCareerExport({ "career.driver.1": Object.assign({}, slotSave, { money: 200 }) });
  const applied = plain(await dst.SF.apply(rd, { only: ["career"] }));
  assert.equal(applied.sections.career.skipped, 0, "null rows in a stored file must not count as skipped");
  assert.ok(applied.sections.career.applied >= 1);
  assert.equal(dst.store.get("career.driver.1").money, 200, "null rows in a stored file do not overwrite empty locals");
});

test("#14609: EXPORT ALL round-trip — one slot previews/applies as 1 applied, 0 skipped; null rows do not touch locals", async () => {
  const slotSave = fixture("career-v1.json").careers["career.driver.0"];
  const h = await bootCareerExport({ "career.driver.0": slotSave, careerSlot: "driver:0" });
  const exported = await h.CB.exportAll();
  assert.equal(exported.ok, true);
  const rd = plain(h.SF.read(JSON.stringify(exported.file)));
  const careerPv = h.SF.preview(rd).sections.find((s) => s.name === "career");
  assert.equal(careerPv.count, 1);
  const dst = await bootCareerExport({ "career.driver.1": Object.assign({}, slotSave, { money: 200 }) });
  const applied = plain(await dst.SF.apply(rd, { only: ["career"] }));
  assert.equal(applied.ok, true);
  assert.deepEqual({ applied: applied.sections.career.applied, skipped: applied.sections.career.skipped },
    { applied: 1, skipped: 0 });
  assert.equal(dst.store.get("career.driver.1").money, 200, "an empty export row leaves that local slot alone");
});

test("#16298: a career row for a team this build lacks is skipped as newer-version and never migrated", () => {
  const { SF, SM } = boot();
  const row = { v: SM.CAREER_V, flavour: "driver", team: "newteam", money: 777 };
  const r = SF.read({ format: "apex26-career-v1", careers: { "career.driver.1": row } });
  assert.deepEqual(plain(r.skipped), [{ section: "career", key: "career.driver.1", reason: "newer-version" }]);
  assert.deepEqual(plain(SF.migrate("career", SM.CAREER_V, row)), { newer: true });
});
