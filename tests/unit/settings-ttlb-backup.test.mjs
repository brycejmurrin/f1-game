// settings-ttlb-backup.test.mjs — optional `ttlb` section in apex26-settings-v1
// (js/ui/settings-export.js): export, merge import, validation — not Data Hub export ZIP.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedSaveMigrate, seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { bootEditor, design, ellipse } from "../helpers/editor-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function boot(opts = {}) {
  const disk = new Map(Object.entries(opts.disk || {}));
  const store = {
    get(k, d) { const v = disk.get("apex26." + k); return v === undefined ? d : JSON.parse(v); },
    set(k, v) { disk.set("apex26." + k, JSON.stringify(v)); },
    raw(k) { const v = disk.get("apex26." + k); return v === undefined ? null : v; },
    rawSet(k, v) { disk.set("apex26." + k, String(v)); return true; },
    rawDel(k) { disk.delete("apex26." + k); return true; },
  };
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    GameStore: null,
    GameAudio: { tuneDefaults: () => ({}), layerDefaults: () => ({}) },
    GfxQuality: { defaultId: () => "high" },
    Input: { keysAreDefault: () => true, padsAreDefault: () => true },
    navigator: { userAgent: "test" },
    localStorage: {
      get length() { return disk.size; },
      key(i) { return Array.from(disk.keys())[i]; },
      getItem(k) { const v = disk.get(k); return v === undefined ? null : v; },
      setItem(k, v) { if (opts.denyWrites) throw Object.assign(new Error("quota refused"), { name: "QuotaExceededError" }); disk.set(k, v); },
      removeItem(k) { disk.delete(k); },
    },
  };
  sb.window = sb;
  if (opts.globals) Object.assign(sb, opts.globals);
  const ctx = vm.createContext(sb);
  seedSaveMigrate(ctx);
  vm.runInContext(read("js/core/store.js"), ctx, { filename: absSrc("js/core/store.js") });
  sb.GameStore = vm.runInContext("GameStore", ctx);
  ensureM4(ctx);
  vm.runInContext(read("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  seedSaveFile(ctx);   // LAZY_SAVES_DATA beside the body: applySettings runs SaveFile.migrate (#7933 m1)
  vm.runInContext(read("js/ui/settings-export-body.js"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });   // the LAZY_SAVES_DATA body (#4748)
  const SettingsExport = vm.runInContext("SettingsExport", ctx);
  const G = { gfx: { isMobile: false }, soundOn: false };
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return {
    SettingsExport, GameStore: sb.GameStore, G, disk,
    collect: (mode) => plain(SettingsExport.collect(mode, G)),
    loadSettings: (o) => plain(SettingsExport.applySettings(o, G)),
  };
}

const lap = (t, extra = {}) => ({
  t, teamId: "mclaren", code: "NOR", name: "Lando Norris", ts: 1000 + t, ...extra,
});

test("settings export round-trips ttlb boards (export, clear, import, laps match)", () => {
  const rows = [lap(90.1), lap(89.5, { code: "PIA" })];
  const src = boot({
    disk: { "apex26.ttlb.monza": JSON.stringify(rows) },
  });
  const collected = src.collect("all");
  assert.ok(collected.ttlb, "SAVE ALL carries ttlb when boards exist");
  assert.deepEqual(collected.ttlb.monza.map((e) => e.t).sort((a, z) => a - z), [89.5, 90.1]);
  const file = { format: "apex26-settings-v1", settings: {}, ttlb: collected.ttlb };
  src.disk.delete("apex26.ttlb.monza");

  const dst = boot();
  assert.equal(dst.loadSettings(file).applied, 2);
  const got = dst.GameStore.ttBoard("monza").map((e) => e.t).sort((a, z) => a - z);
  assert.equal(got.length, 2);
  assert.equal(got[0], 89.5);
  assert.equal(got[1], 90.1);
});

test("settings export includes refused updates and new session-only leaderboard keys", () => {
  const b = boot({ denyWrites: true, disk: { "apex26.ttlb.monza": JSON.stringify([lap(90)]) } });
  assert.equal(b.GameStore.ttBoardAddResult("monza", lap(89)).durable, false);
  assert.equal(b.GameStore.ttBoardAddResult("spa", lap(88)).durable, false);
  b.GameStore.store.set("spotify.token", "SECRET");
  b.GameStore.store.set("ttlb.invalid/id", [lap(87, { name: "SECRET" })]);
  b.GameStore.store.rawSet("ttlb.raw", "SECRET");
  const before = [...b.disk], failures = b.GameStore.store.failedKeys();
  const file = b.collect("all");
  assert.deepEqual(Object.keys(file.ttlb).sort(), ["monza", "spa"]);
  assert.deepEqual(file.ttlb.monza.map(e => e.t), [89, 90]);
  assert.deepEqual(file.ttlb.spa.map(e => e.t), [88]);
  assert.ok(!JSON.stringify(file).includes("SECRET"));
  assert.deepEqual([...b.disk], before, "export leaves refused writes pending");
  assert.deepEqual(b.GameStore.store.failedKeys(), failures);
  const target = boot();
  assert.equal(target.loadSettings({ ...file, settings: {} }).applied, 3);
  assert.equal(target.GameStore.ttBoard("spa")[0].t, 88);
});

test("a native 660-lap backup round-trips every circuit and class", () => {
  const src = boot(), tracks = Array.from({ length: 11 }, (_, i) => "track-" + i);
  for (const track of tracks) for (let c = 0; c < 6; c++) for (let n = 0; n < 10; n++) {
    src.GameStore.ttBoardAddResult(track, lap(80 + c + n / 100, { context: JSON.stringify({ physics: c }) }));
  }
  const file = { ...src.collect("all"), settings: {} }; // isolate lap counts from exported settings
  assert.equal(Object.values(file.ttlb).reduce((n, rows) => n + rows.laps.length, 0), 660);
  const serialized = JSON.stringify(file);
  assert.ok(Buffer.byteLength(serialized) < src.SettingsExport._core.SETTINGS_MAX_BYTES);
  const dst = boot(), result = dst.loadSettings(JSON.parse(serialized));
  assert.equal(result.applied, 660);
  assert.equal(result.skipped, 0);
  for (const track of tracks) assert.deepEqual(
    JSON.parse(JSON.stringify(dst.GameStore.ttBoard(track))), JSON.parse(JSON.stringify(src.GameStore.ttBoard(track))), track + " retains all six classes");
  assert.equal(dst.loadSettings(file).applied, 0, "re-import remains idempotent");
});

test("ttlb import retains finite track and lap work budgets", () => {
  const b = boot();
  const oversized = Object.fromEntries(Array.from({ length: 64 * 6 * 10 + 1 }, (_, i) => ["track-" + i, [lap(90)]]));
  assert.equal(b.loadSettings({ format: "apex26-settings-v1", ttlb: oversized }).rejectedTtlb, Object.keys(oversized).length);
  assert.equal(b.disk.size, 0, "too many tracks are refused before writes");
  const rows = Array.from({ length: 64 * 6 * 10 }, () => lap(90));
  rows.push(lap(89));
  const result = b.loadSettings({ format: "apex26-settings-v1", ttlb: { monza: rows } });
  assert.equal(result.applied, 1);
  assert.equal(result.skipped, rows.length - 1);
  assert.equal(b.GameStore.ttBoard("monza").length, 1);
  assert.equal(b.GameStore.ttBoard("monza")[0].t, 90, "rows beyond the native maximum are not applied");
});

test("settings leaderboard export round-trips the full shipped and custom roster within a finite budget", () => {
  const editor = bootEditor();
  const natives = editor.Tracks.LIST.filter((t) => !t.custom).map((t) => t.id);
  const customs = [];
  for (let i = 0; i < editor.C.LIMITS.items; i++) {
    const r = editor.C.upsert(design({ name: "CUSTOM " + i, pts: ellipse(36, 800 + i * 5, 500) }));
    assert.equal(r.ok, true); customs.push(r.id);
  }
  const ids = natives.concat(customs), globals = { Tracks: editor.Tracks, CustomTracks: editor.C };
  assert.ok(ids.length > 64, "fixture exceeds the old import limit");
  const src = boot({ globals });
  for (const id of ids) assert.equal(src.GameStore.ttBoardAddResult(id, lap(90)).durable, true);
  const file = { ...src.collect("all"), settings: {} }, dst = boot({ globals });
  assert.equal(Object.keys(file.ttlb).length, ids.length);
  const result = dst.loadSettings(file);
  assert.equal(result.applied, ids.length); assert.equal(result.rejectedTtlb, 0);
  for (const id of ids) assert.equal(dst.GameStore.ttBoard(id)[0].t, 90);
  const withOlderBoard = { ...file, ttlb: { ...file.ttlb, "former-circuit": [lap(90)] } };
  const fresh = boot({ globals });
  assert.equal(fresh.loadSettings(withOlderBoard).applied, ids.length + 1);
  assert.equal(fresh.GameStore.ttBoard("former-circuit").length, 1);
});

test("ttlb import reports quota-refused laps as failed rather than reloading them away", () => {
  const file = { format: "apex26-settings-v1", settings: {}, ttlb: { monza: [lap(90)] } };
  const opts = { denyWrites: true }, denied = boot(opts);
  const result = denied.loadSettings(file);
  assert.equal(result.applied, 0);
  assert.equal(result.failed, 1, "the existing import UI must keep the page instead of auto-reloading");
  assert.equal(denied.disk.has("apex26.ttlb.monza"), false);
  assert.equal(denied.GameStore.ttBoard("monza").length, 1, "session-only lap remains usable");
  opts.denyWrites = false;
  assert.equal(denied.loadSettings(file).applied, 1, "retry persists an already cached refused lap after storage recovers");
  assert.equal(denied.loadSettings(file).skipped, 1, "a durable duplicate remains a no-op");
  assert.equal(denied.GameStore.ttBoard("monza").length, 1, "retry never duplicates the cached lap");
  assert.equal(JSON.parse(denied.disk.get("apex26.ttlb.monza")).laps.length, 1);
  assert.equal(boot().loadSettings(file).applied, 1, "the same valid lap applies once storage accepts it");
});

test("ttlb import merges and keeps the best laps per class", () => {
  const ctxA = '{"physics":1}';
  const ctxB = '{"physics":2}';
  const local = boot({
    disk: {
      "apex26.ttlb.monza": JSON.stringify([
        lap(90, { context: ctxA, ts: 1 }),
        lap(88, { context: ctxB, ts: 2 }),
      ]),
    },
  });
  const file = {
    format: "apex26-settings-v1",
    settings: {},
    ttlb: {
      monza: [
        lap(87, { context: ctxA, ts: 3 }),
        lap(91, { context: ctxB, ts: 4 }),
        lap(89, { context: ctxB, ts: 5 }),
      ],
    },
  };
  local.loadSettings(file);
  const board = local.GameStore.ttBoard("monza");
  const byCtx = (c) => board.filter((e) => (e.context || null) === c).map((e) => e.t).sort((a, z) => a - z);
  assert.deepEqual(byCtx(ctxA), [87, 90]);
  assert.deepEqual(byCtx(ctxB), [88, 89, 91]);
});

test("ttlb import rejects invalid laps through ttParseBoard", () => {
  const dst = boot();
  const r = dst.loadSettings({
    format: "apex26-settings-v1",
    settings: {},
    ttlb: {
      monza: [null, { t: 0 }, { t: -1 }, { t: "nope" }, lap(90.5)],
      spa: { v: 2, classes: ["a"], laps: [null, { t: "bad" }, { t: 88, c: 0 }] },
    },
  });
  assert.equal(r.applied, 2, "only positive finite times apply");
  assert.equal(dst.GameStore.ttBoard("monza").length, 1);
  assert.equal(dst.GameStore.ttBoard("monza")[0].t, 90.5);
  assert.equal(dst.GameStore.ttBoard("spa").length, 1);
  assert.equal(dst.GameStore.ttBoard("spa")[0].t, 88);
});

test("old settings backups without ttlb still import", () => {
  const b = boot({ disk: { "apex26.volMusic": "0.5" } });
  const r = b.loadSettings({ format: "apex26-settings-v1", settings: { audio: { volMusic: 0.7 } } });
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(b.disk.get("apex26.volMusic")), 0.7);
  assert.equal(b.GameStore.ttBoard("monza").length, 0);
});


test("a newly imported slower lap that misses the board reports no change", () => {
  const dst = boot();
  for (let t = 80; t < 90; t++) dst.GameStore.ttBoardAddResult("monza", lap(t));
  const before = dst.disk.get("apex26.ttlb.monza");
  const result = dst.loadSettings({ format: "apex26-settings-v1", ttlb: { monza: [lap(99)] } });
  assert.equal(result.applied, 0);
  assert.equal(result.skipped, 1);
  assert.equal(dst.disk.get("apex26.ttlb.monza"), before);
});

test("a union of two backups restores boards beyond a single installed roster", () => {
  const source = boot();
  for (const group of ["a", "b"]) {
    const ttlb = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [group + i, [lap(80 + i)]]));
    assert.equal(source.loadSettings({ format: "apex26-settings-v1", ttlb }).applied, 40);
  }
  const result = boot().loadSettings(source.collect("changes"));
  assert.equal(result.applied, 80);
  assert.equal(result.rejectedTtlb, 0);
});
