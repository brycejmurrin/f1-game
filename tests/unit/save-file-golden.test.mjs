// save-file-golden.test.mjs — #6602 phase 0: CHARACTERIZATION PINS for every save format × every fixture.
//
// Tests only: nothing in js/ changes. Each legacy file goes through the door the game uses today, in one
// node VM over a fake localStorage with the REAL GameStore, SaveMigrate, CareerBackup and SettingsExport:
//
//   settings-v1       SaveFile.applyDoor("settings")          (SAVES & DATA › LOAD SETTINGS FILE; #7933 m3)
//   garage-v1         SaveFile.applyDoor("garage")            (LOAD GARAGE FILE)
//   career-v1         SaveFile.applyDoor("career")            (SAVES & DATA › LOAD CAREER FILE)
//   career-backup-v1  CareerBackup.validate → applyWithUndo   (CAREER MODES › RESTORE … SAVES)
//   recovery-v1       SaveFile.read → apply({target})          (CAREER MODES › RECOVER SLOT)
//
// Fixtures: Bryce's three phone exports (tests/data/settings-live-export-*.json, byte-verbatim and never
// rewritten: #6602 P6, pinned by sha256 below) and the synthetic legacy files in tests/data/save-fixtures/
// (written once by today's writers from a seeded store, exportedAt/build frozen; see its README.md).
//
// OUTCOMES is the known list: what each corrupt variant does TODAY ("refused" = whole file refused,
// "skipped" = the bad row/slot skipped and the rest applied, "applied" = the doubtful part was accepted)
// beside the #6602 P4 target. A later phase that changes an outcome flips its row here on purpose, and
// KNOWN_DIVERGENT (today ≠ P4) must shrink with it.
//
// Run: node --test tests/unit/save-file-golden.test.mjs
import { careerSlots } from "../helpers/career-slots.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const fixture = (name) => JSON.parse(read("tests/data/save-fixtures/" + name));
// #8421: the fixtures' v2 slots climb to CAREER_V on the way in. With no Parts catalog in this VM the
// owed split grant stays pending (cleanParts consumes it on the first load that has the catalog).
const lift = (s) => (s && typeof s === "object" && s.v === 2 ? { ...s, v: 5, splitGrant: true, talks: null, mediaRound: null } : s);
const lifted = (slots) => (Array.isArray(slots) ? slots.map((r) => ({ ...r, data: lift(r.data) }))
  : Object.fromEntries(Object.entries(slots).map(([k, s]) => [k, lift(s)])));

// ── Bryce's real exports (P6: byte-verbatim) ────────────────────────────────
const BRYCE = {
  "2026-11-09": "992c072080f1d44d7b057d6b9a8a863a2afb9b11e12a87c77e72406d96ddffd5",
  "2026-11-10": "d56452c47e6b8ee5c8091325c1fe7f1c87d4d0a6f8122b458cfea0ebced55a56",
  "2026-11-26": "088ee6c587b17f0a5d65c700471617461e42eab740ced8ff54fd67fcff6d8df2",
};
const brycePath = (d) => "tests/data/settings-live-export-" + d + ".json";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15";

// Everything a settings row's normalize() reaches for, so a skip below is the importer's rule and not a
// missing module in the VM.
const LOAD = [
  "js/core/mat4.js", "js/data/settings-defaults.js", "js/data/teams.js", "js/career/save-migrate.js", "js/core/store.js",
  "js/input/controller-profiles.js", "js/input/steer-tuning.js", "js/input/pedal-travel.js", "js/ui/dock-layout.js",
  "js/car/custom-liveries.js", "js/ui/title-layout.js", "js/ui/screen-looks.js", "js/ui/appearance-studio-ui.js",
  "js/ui/appearance-studio.js", "js/ui/progress-backup.js",
  "js/career/career-backup-merge.js", "js/career/career-backup.js", "js/ui/settings-export.js", "js/career/save-file.js", "js/ui/settings-export-body.js",
];

async function boot({ desktop = false } = {}) {
  const disk = new Map();
  const saved = [];
  const sb = {
    Career: careerSlots, Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob, Promise, isNaN, isFinite, parseInt, parseFloat,
    RegExp, Error, TypeError, RangeError, Symbol, WeakMap, queueMicrotask,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    // The device the file lands on: Bryce's iPhone, or a Mac. locks grants this tab the career writer.
    navigator: { userAgent: desktop ? MAC_UA : IPHONE_UA, maxTouchPoints: desktop ? 0 : 5,
      locks: { request(name, opts, cb) { return Promise.resolve(cb({ name })); } } },
    localStorage: {
      get length() { return disk.size; },
      key(i) { return Array.from(disk.keys())[i]; },
      getItem(k) { return disk.has(k) ? disk.get(k) : null; },
      setItem(k, v) { disk.set(k, String(v)); },
      removeItem(k) { disk.delete(k); },
    },
    NativeDownload: { viable: () => true, saveBlob: async (blob, name) => { saved.push({ name, size: blob.size }); } },
    // recoveryEnvelope checks calendars against Tracks.LIST.
    Tracks: { LIST: Array.from({ length: 24 }, (_, i) => ({ id: "t" + i })) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of LOAD) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  vm.runInContext("GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;", ctx);
  await vm.runInContext("GameStore.store.careerWriter.ready", ctx);
  ctx.SeasonCal = { writeConflict: () => false };   // eager in the page
  const SE = vm.runInContext("SettingsExport", ctx);
  const CB = vm.runInContext("CareerBackup", ctx);
  const SF = vm.runInContext("SaveFile", ctx);
  const store = vm.runInContext("GameStore.store", ctx);
  assert.equal(store.careerWriteStatus().ok, true, "the harness owns the career writer");
  const G = { gfx: { isMobile: !desktop }, soundOn: false };
  // download() is private to the LAZY_SAVES_DATA body: evaluate its real source against the façade's caps.
  const body = read("js/ui/settings-export-body.js");
  const at = body.indexOf("const RESTORE_LIMIT_MSG"), end = body.indexOf("async function download(");
  const download = vm.runInContext("(function () { const { FORMAT, SETTINGS_MAX_BYTES, GARAGE_FORMAT, GARAGE_MAX_BYTES, CAREER_FORMAT }"
    + " = SettingsExport._core; " + body.slice(at, body.indexOf("\n}\n", end) + 2) + "; return download; })()",
    ctx, { filename: absSrc("js/ui/settings-export-body.js") });
  const slot = (f, i) => { const s = disk.get("apex26.career." + f + "." + i); return s == null ? null : JSON.parse(s); };
  return {
    disk, saved, SE, CB, SF, store, G, slot, download, PT: vm.runInContext("PedalTravel", ctx),
    core: vm.runInContext("SettingsExport._core", ctx),
    CAREER_V: vm.runInContext("SaveMigrate.CAREER_V", ctx),
    ST: vm.runInContext("SteerTuning", ctx),
    SPEC: vm.runInContext("SettingsExport.SPEC", ctx),
    // Each door, exactly as the UI calls it: SAVES & DATA and RECOVER SLOT read through SaveFile (#7933 m3).
    settings: (file) => plain(SF.applyDoor("settings", file, { G })),
    garage: (file) => plain(SF.applyDoor("garage", file)),
    careerFile: async (file) => plain(await SF.applyDoor("career", file)),
    backup: async (file, text) => {
      const v = CB.validate(file, text);
      if (!v.ok) return plain(v);
      return plain(await CB.applyWithUndo(v.envelope, { otherFlavourConfirmed: true, rawText: text }));
    },
    recovery: async (file, target, text) => plain(await SF.apply(SF.read(text == null ? file : text), { only: ["career"], target, rawText: text })),
    seedCareers(file) {
      for (const [k, v] of Object.entries(file.careers)) store.set(k, v);
    },
  };
}

const sixSlots = (h) => Object.fromEntries(["driver", "myteam"].flatMap((f) => [0, 1, 2].map((i) => [f + ":" + i, h.slot(f, i)])));
const money = (h) => Object.fromEntries(Object.entries(sixSlots(h)).map(([k, v]) => [k, v && v.money]));
const OVERSIZE = (bytes) => "x".repeat(bytes + 1024);

// ── P6: the real fixtures are never rewritten ──────────────────────────────
test("Bryce's live exports are byte-verbatim (sha256 pinned; #6602 P6)", () => {
  for (const [d, sha] of Object.entries(BRYCE)) {
    const bytes = fs.readFileSync(path.join(ROOT, brycePath(d)));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), sha, brycePath(d) + " was rewritten");
  }
});

// ── settings-v1 × Bryce's fixtures × {his phone, a Mac} ────────────────────
// applied/skipped are what the receipt reports today. deviceSkipped is the perDevice rows a file from the
// other kind of device leaves alone (#5005); the phone files land cleanly on the phone.
const SETTINGS_GOLDEN = {
  "2026-11-09": {
    phone: { applied: 194, skipped: 0, deviceSkipped: 0, preferences: { applied: 194, skipped: 0, failed: 0 }, ttlb: 0, progress: 0 },
    desktop: { applied: 184, skipped: 7, deviceSkipped: 7, preferences: { applied: 184, skipped: 7, failed: 0 }, ttlb: 0, progress: 0 },
  },
  "2026-11-10": {
    phone: { applied: 194, skipped: 0, deviceSkipped: 0, preferences: { applied: 194, skipped: 0, failed: 0 }, ttlb: 0, progress: 0 },
    desktop: { applied: 184, skipped: 7, deviceSkipped: 7, preferences: { applied: 184, skipped: 7, failed: 0 }, ttlb: 0, progress: 0 },
  },
  // 11-26 (his current export; 11-25 retired in #7607 with the same receipt) on the phone: one preference skip
  // (the noImport METRICS switch, #5032) and one progress skip: his
  // MY CIRCUIT (progress.circuits) waits for the editor's CustomTracks, which this VM does not load.
  "2026-11-26": {
    phone: { applied: 330, skipped: 2, deviceSkipped: 0, preferences: { applied: 228, skipped: 1, failed: 0 }, ttlb: 100, progress: 2 },
    desktop: { applied: 315, skipped: 13, deviceSkipped: 11, preferences: { applied: 213, skipped: 12, failed: 0 }, ttlb: 100, progress: 2 },
  },
};
// Rows a settings import never writes, by design: migration-version context (row.info) and noImport rows.
const NEVER_WRITTEN = (row) => row.info || row.noImport;
// Headline values Bryce reads on his phone (UI SIZE, BUTTON), straight from each file.
const HEADLINE = {
  "2026-11-09": { uiScale: 61, hudBtnScale: null },
  "2026-11-10": { uiScale: 70, hudBtnScale: 143.25 },
  "2026-11-26": { uiScale: null, hudBtnScale: 130 },
};

for (const d of Object.keys(BRYCE)) {
  test(`settings-v1 ${d}: golden receipt on his phone and on a Mac`, async () => {
    const file = JSON.parse(read(brycePath(d)));
    for (const device of ["phone", "desktop"]) {
      const h = await boot({ desktop: device === "desktop" });
      const r = h.settings(file);
      const got = { applied: r.applied, skipped: r.skipped, deviceSkipped: r.deviceSkipped, preferences: r.sections.preferences,
        ttlb: r.sections.leaderboards.applied, progress: r.sections.progress.applied };
      assert.equal(r.ok, true);
      assert.equal(r.failed, 0);
      if (process.env.SAVE_GOLDEN_PRINT) console.log(d, device, JSON.stringify(got));
      else assert.deepEqual(got, SETTINGS_GOLDEN[d][device], `${d} on ${device}`);
    }
  });

  test(`settings-v1 ${d}: file → apply → collect("all") gives back every importable row on his phone`, async () => {
    const file = JSON.parse(read(brycePath(d)));
    const h = await boot();
    h.settings(file);
    const back = plain(h.SE.collect("all", h.G));
    const drift = [];
    // Button profiles come back in their normalized shape: stray slider* without an edge is dropped (#14140 H4).
    const canon = (k, v) => /ButtonProfiles$/.test(k) ? plain(h.PT.normalizeProfiles(v, true)) : v;
    for (const row of h.SPEC) {
      const g = file.settings[row.group];
      if (!g || !Object.hasOwn(g, row.k) || NEVER_WRITTEN(row)) continue;
      if (JSON.stringify(back.settings[row.group][row.k]) !== JSON.stringify(canon(row.k, g[row.k]))) drift.push(row.group + "." + row.k);
    }
    assert.deepEqual(drift, [], "rows that did not survive the round trip");
    for (const [k, v] of Object.entries(HEADLINE[d])) assert.deepEqual(back.settings.display[k], v, `${d} display.${k}`);
    if (file.settings.appearance && file.settings.appearance.appearanceShapes) {
      assert.deepEqual(back.settings.appearance.appearanceShapes, file.settings.appearance.appearanceShapes, "appearanceShapes portrait/landscape");
    }
  });

  test(`settings-v1 ${d}: write → read is a fixed point (collect, apply on a fresh phone, collect)`, async () => {
    const a = await boot();
    a.settings(JSON.parse(read(brycePath(d))));
    const first = plain(a.SE.collect("all", a.G));
    const b = await boot();
    assert.equal(b.settings(first).failed, 0);
    const second = plain(b.SE.collect("all", b.G));
    assert.deepEqual(second.settings, first.settings);
  });
}

// ── synthetic legacy files: clean round trips ──────────────────────────────
test("garage-v1 fixture: apply on an empty device, collectGarage gives the same garage", async () => {
  const file = fixture("garage-v1.json");
  const h = await boot();
  const r = h.garage(file);
  assert.deepEqual({ ok: r.ok, applied: r.applied, skipped: r.skipped, failed: r.failed }, { ok: true, applied: 7, skipped: 0, failed: 0 });
  // #7937 m4: the garage WRITER no longer carries careerSetup.* (the career file does); the reader still loads it.
  const written = Object.fromEntries(Object.entries(file.garage).filter(([k]) => !k.startsWith("careerSetup.")));
  assert.deepEqual(plain(h.SE.collectGarage()).garage, written);
  assert.deepEqual(JSON.parse(h.disk.get("apex26.careerSetup.haas")), file.garage["careerSetup.haas"]);
});

test("career-v1 fixture: six slots and the live pointer round-trip through LOAD CAREER FILE", async () => {
  const file = fixture("career-v1.json");
  const h = await boot();
  const r = await h.careerFile(file);
  assert.deepEqual({ ok: r.ok, applied: r.applied, skipped: r.skipped, failed: r.failed }, { ok: true, applied: 8, skipped: 0, failed: 0 });
  const back = plain(h.SE.collectCareer());
  assert.deepEqual(back.careers, lifted(file.careers));
  assert.deepEqual(back.badges, file.badges);
  assert.equal(JSON.parse(h.disk.get("apex26.careerSlot")), "driver:1");
});

test("career-backup-v1 fixture: six slots round-trip through RESTORE … SAVES", async () => {
  const file = fixture("career-backup-v1.json");
  const h = await boot();
  const r = await h.backup(file, JSON.stringify(file));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.written.length, 6);
  const back = plain(h.CB.build());
  assert.deepEqual(back.slots, lifted(file.slots));
  assert.deepEqual(back.badges, file.badges);
});

test("recovery-v1 fixture: the one live career lands in the chosen slot, migrated to CAREER_V", async () => {
  const file = fixture("recovery-v1.json");
  const h = await boot();
  const r = await h.recovery(file, { flavour: "driver", i: 2 }, JSON.stringify(file));
  assert.equal(r.ok, true, r.reason);
  const got = h.slot("driver", 2);
  assert.equal(got.v, h.CAREER_V);
  assert.equal(got.money, file.career.money);
  assert.deepEqual(got.driver, file.career.driver);
  assert.equal(h.slot("driver", 0), null, "only the chosen slot is written");
});

test("legacy fixtures cross the doors the way career-ui routes them", async () => {
  const h = await boot();
  // The CAREER MODES door refuses a career-v1 file (career-ui.js sends it to SAVES & DATA) because
  // CareerBackup does not read it; the SAVES & DATA door refuses a backup file.
  assert.equal(h.CB.validate(fixture("career-v1.json")).reason, "wrong-format");
  assert.equal((await h.careerFile(fixture("career-backup-v1.json"))).ok, false);
  assert.equal(h.CB.validate(fixture("recovery-v1.json")).reason, "wrong-format");
  assert.equal(h.CB.recoveryEnvelope(fixture("career-backup-v1.json"), { flavour: "driver", i: 0 }).reason, "wrong-format");
  assert.equal(h.settings(fixture("garage-v1.json")).ok, false);
  assert.equal(h.garage(JSON.parse(read(brycePath("2026-11-26")))).ok, false);
});

// ── the known list: corrupt variants, today vs #6602 P4 ────────────────────
// Each probe builds one corrupt file from a fixture, runs it through its door on a fresh device and
// classifies what happened. "skipped" also proves the rest of the file still applied.
const SETTINGS_BASE = () => JSON.parse(read(brycePath("2026-11-10")));
const slotMut = (file, key, fn) => { const f = plain(file); f.careers[key] = fn(f.careers[key]); return f; };
const rowMut = (file, i, fn) => { const f = plain(file); f.slots[i] = { ...f.slots[i], data: fn(f.slots[i].data) }; return f; };
const recMut = (fn) => { const f = fixture("recovery-v1.json"); f.career = fn(f.career); return f; };
const bad = (d) => ({ ...d, money: "abc" });
const newer = (d) => ({ ...d, v: 99 });
const prim = () => 5;
const big = (d) => ({ ...d, notes: OVERSIZE(5 * 1024 * 1024) });

async function careerOutcome(file) {
  const h = await boot();
  const r = await h.careerFile(file);
  if (!r.ok) return "refused";
  const m = money(h);
  const rest = ["driver:0", "driver:2", "myteam:0", "myteam:1", "myteam:2"].every((k) => m[k] != null);
  return m["driver:1"] == null && rest && r.skipped >= 1 ? "skipped" : m["driver:1"] != null ? "applied" : "?";
}
async function backupOutcome(file) {
  const h = await boot();
  const r = await h.backup(file, JSON.stringify(file));
  if (!r.ok) return "refused";
  const m = money(h);
  const rest = ["driver:0", "driver:2", "myteam:0", "myteam:1", "myteam:2"].every((k) => m[k] != null);
  return m["driver:1"] == null && rest ? "skipped" : m["driver:1"] != null ? "applied" : "?";
}
async function recoveryOutcome(file) {
  const h = await boot();
  const r = await h.recovery(file, { flavour: "driver", i: 1 }, JSON.stringify(file));
  return r.ok ? (h.slot("driver", 1) ? "applied" : "skipped") : "refused";
}

const OUTCOMES = [
  // settings-v1 (row policy)
  { id: "settings/wrong-format", today: "refused", p4: "refused",
    probe: async () => ((await boot()).settings({ ...SETTINGS_BASE(), format: "apex26-settings-v9" }).ok ? "applied" : "refused") },
  { id: "settings/bad-row", today: "skipped", p4: "skipped",
    probe: async () => { const f = SETTINGS_BASE(); f.settings.audio.commentary = "loud"; const h = await boot(); const r = h.settings(f);
      return r.ok && r.skipped === 1 && r.applied === 193 && !h.disk.has("apex26.commentary") ? "skipped" : "applied"; } },
  { id: "settings/primitive-group", today: "skipped", p4: "skipped",
    probe: async () => { const f = SETTINGS_BASE(); const n = Object.keys(f.settings.audio).length; f.settings.audio = 5; const r = (await boot()).settings(f);
      return r.ok && r.applied === 194 - n ? "skipped" : "applied"; } },
  { id: "settings/oversize-at-apply", today: "refused", p4: "refused",   // SaveFile.read owns the 8 MiB cap (#7933 m3)
    probe: async () => { const f = SETTINGS_BASE(); f.padding = OVERSIZE(8 * 1024 * 1024); return (await boot()).settings(f).ok ? "applied" : "refused"; } },
  // garage-v1 (row policy, no version)
  { id: "garage/wrong-format", today: "refused", p4: "refused",
    probe: async () => ((await boot()).garage({ ...fixture("garage-v1.json"), format: "apex26-garage-v2" }).ok ? "applied" : "refused") },
  { id: "garage/bad-row", today: "skipped", p4: "skipped",
    probe: async () => { const f = fixture("garage-v1.json"); f.garage["livery.custom.haas"].push({ id: 7 }); const h = await boot(); const r = h.garage(f);
      return r.ok && r.droppedLiveries === 1 && r.applied === 7 ? "skipped" : "applied"; } },
  { id: "garage/primitive-row", today: "skipped", p4: "skipped",
    probe: async () => { const f = fixture("garage-v1.json"); f.garage["parts.haas"] = 5; const h = await boot(); const r = h.garage(f);
      return r.ok && r.skipped === 1 && r.applied === 6 && !h.disk.has("apex26.parts.haas") ? "skipped" : "applied"; } },
  { id: "garage/oversize-at-apply", today: "refused", p4: "refused",     // same, 1 MiB
    probe: async () => { const f = fixture("garage-v1.json"); f.padding = OVERSIZE(1024 * 1024); return (await boot()).garage(f).ok ? "applied" : "refused"; } },
  // career-v1 (per-slot policy)
  { id: "career-file/bad-slot", today: "skipped", p4: "skipped", probe: () => careerOutcome(slotMut(fixture("career-v1.json"), "career.driver.1", bad)) },
  { id: "career-file/newer-version-slot", today: "skipped", p4: "skipped", probe: () => careerOutcome(slotMut(fixture("career-v1.json"), "career.driver.1", newer)) },
  { id: "career-file/primitive-slot", today: "skipped", p4: "skipped", probe: () => careerOutcome(slotMut(fixture("career-v1.json"), "career.driver.1", prim)) },
  // applyCareer has no byte cap of its own; CareerBackup.validate refuses the re-wrapped envelope (too-large).
  { id: "career-file/oversize", today: "refused", p4: "refused", probe: () => careerOutcome(slotMut(fixture("career-v1.json"), "career.driver.1", big)) },
  // career-backup-v1 (per-row policy since #6587)
  { id: "career-backup/bad-slot", today: "skipped", p4: "skipped", probe: () => backupOutcome(rowMut(fixture("career-backup-v1.json"), 1, bad)) },
  { id: "career-backup/newer-version-slot", today: "skipped", p4: "skipped", probe: () => backupOutcome(rowMut(fixture("career-backup-v1.json"), 1, newer)) },
  { id: "career-backup/primitive-slot", today: "skipped", p4: "skipped", probe: () => backupOutcome(rowMut(fixture("career-backup-v1.json"), 1, prim)) },
  { id: "career-backup/oversize", today: "refused", p4: "refused", probe: () => backupOutcome(rowMut(fixture("career-backup-v1.json"), 1, big)) },
  // recovery-v1 (one slot: since #7933 m3 a bad career row is skipped and named, the rest of the file restores)
  { id: "recovery/bad-slot", today: "skipped", p4: "skipped", probe: () => recoveryOutcome(recMut(bad)) },
  { id: "recovery/newer-version-slot", today: "skipped", p4: "skipped", probe: () => recoveryOutcome(recMut(newer)) },
  { id: "recovery/primitive-slot", today: "skipped", p4: "skipped", probe: () => recoveryOutcome(recMut(prim)) },
  { id: "recovery/oversize", today: "refused", p4: "refused", probe: () => recoveryOutcome(recMut(big)) },
];

// Today ≠ P4. A phase that fixes one removes it here and flips its OUTCOMES row in the same commit.
// #7933 m3 (SaveFile.apply, phase 6) flipped the last five: the reader owns every cap, and RECOVER SLOT skips a
// bad career row instead of refusing the file.
const KNOWN_DIVERGENT = [];

for (const o of OUTCOMES) {
  test(`known outcome ${o.id}: today ${o.today} (P4 target ${o.p4})`, async () => {
    const got = await o.probe();
    if (process.env.SAVE_GOLDEN_PRINT) console.log("OUTCOME", o.id, got);
    else assert.equal(got, o.today);
  });
}

test("KNOWN_DIVERGENT is exactly the OUTCOMES rows where today differs from the P4 target", () => {
  assert.deepEqual(OUTCOMES.filter((o) => o.today !== o.p4).map((o) => o.id), KNOWN_DIVERGENT);
});

// ── save side: export of a corrupt store, size caps on SAVE ────────────────
test("export side: a primitive stored career slot is left out and reported by both career writers", async () => {
  const h = await boot();
  h.seedCareers(fixture("career-v1.json"));
  h.store.set("career.driver.1", 5);
  const skipped = [];
  const env = plain(h.CB.build(skipped));
  assert.deepEqual(plain(skipped), [{ slot: "driver:1", reason: "slot-not-object" }], "#6587: the backup writer reports it");
  assert.equal(env.slots.find((s) => s.flavour === "driver" && s.i === 1).data, null);
  const file = plain(h.SE.collectCareer());
  assert.equal(Object.hasOwn(file.careers, "career.driver.1"), false, "the career file drops it silently (no skipped list)");
  assert.equal(Object.keys(file.careers).length, 6);
});

// #6602 phase 2 flipped this row: garage and career files now refuse on SAVE what LOAD would refuse.
test("save-side caps: every file format checks its load cap on SAVE (#6478-8)", async () => {
  const h = await boot();
  const SETTINGS_MAX = h.core.SETTINGS_MAX_BYTES, GARAGE_MAX = h.core.GARAGE_MAX_BYTES;
  assert.deepEqual([SETTINGS_MAX, GARAGE_MAX, h.CB.MAX_BYTES], [8 * 1024 * 1024, 1024 * 1024, 5 * 1024 * 1024], "load caps (#6602 §2)");
  // #7933 m6: each button's file is SaveFile.write's envelope; a section over its load cap refuses the whole file.
  await assert.rejects(h.download({ format: "apex26-settings-v1", settings: { audio: { pad: OVERSIZE(SETTINGS_MAX) } } }, "s.json"), RangeError);
  await assert.rejects(h.download({ format: "apex26-settings-v1", settings: { audio: { volMusic: 0.2 } }, ttlb: { pad: OVERSIZE(SETTINGS_MAX) } }, "p.json"), RangeError,
    "an oversize progress section refuses the settings file, never a silent partial");
  await assert.rejects(h.download({ format: "apex26-garage-v1", garage: { pad: OVERSIZE(GARAGE_MAX) } }, "g.json"), RangeError);
  await assert.rejects(h.download({ format: "apex26-career-v1", careers: {}, season: { pad: OVERSIZE(h.CB.MAX_BYTES) } }, "c.json"), RangeError);
  await h.download({ format: "apex26-garage-v1", garage: {} }, "small.json");
  assert.deepEqual(h.saved.map((s) => s.name), ["small.json"], "only the file that fits its load cap saves");
  h.store.set("badges", { pad: OVERSIZE(h.CB.MAX_BYTES) });
  // #12464 B1: an extra over its cap is dropped and named, never a whole-file refusal and never in the file.
  const r = plain(await h.CB.exportAll());
  assert.equal(r.ok, true, "CareerBackup.exportAll exports the slots without the oversize extra");
  assert.deepEqual(r.dropped.map((d) => d.key), ["badges"]);
  assert.equal(r.envelope.badges, undefined, "the oversize extra is not in the file");
});

// ── #7933 m3: SaveFile.apply, the one policy over the per-section writers ───
const diskOf = (h) => Object.fromEntries([...h.disk].filter(([k]) => !k.startsWith("apex26.__")).sort());

test("apply: an apex26-save envelope applies settings, garage and career; a bad slot is skipped and named", async () => {
  const h = await boot();
  const career = fixture("career-v1.json");
  const careerData = Object.assign({}, career.careers, { "career.driver.1": { ...career.careers["career.driver.1"], v: 99 } });
  const file = { format: "apex26-save", v: 1, kind: "backup", sections: {
    settings: { v: 1, mode: "changes", data: { audio: { volMusic: 0.2 } } },
    garage: { v: 1, data: fixture("garage-v1.json").garage },
    career: { v: h.CAREER_V, data: careerData } } };
  const r = plain(await h.SF.apply(h.SF.read(JSON.stringify(file)), { G: h.G }));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.rows, [{ section: "career", key: "career.driver.1", reason: "newer-version" }]);
  assert.deepEqual(Object.keys(r.sections).sort(), ["career", "garage", "settings"]);
  assert.equal(h.disk.get("apex26.volMusic"), "0.2");
  assert.ok(h.disk.has("apex26.parts.haas"), "the garage section applied");
  assert.equal(h.slot("driver", 1), null, "the newer-build slot is never written (D2)");
  assert.equal(h.slot("driver", 0).money, career.careers["career.driver.0"].money, "the rest of the career applied");
});

test("apply: `only` keeps a door to its own sections", async () => {
  const h = await boot();
  const file = { format: "apex26-save", v: 1, sections: { settings: { v: 1, data: { audio: { volMusic: 0.3 } } },
    garage: { v: 1, data: fixture("garage-v1.json").garage } } };
  const r = plain(h.SF.apply(h.SF.read(file), { G: h.G, only: ["garage"] }));
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.sections), ["garage"]);
  assert.equal(h.disk.has("apex26.volMusic"), false);
});

test("doors: each SAVES & DATA door takes its own legacy format and the envelope, nothing else", async () => {
  const h = await boot();
  assert.equal((await h.careerFile(fixture("career-backup-v1.json"))).reason, "not an apex26-career-v1 file");
  assert.equal(h.garage(fixture("career-v1.json")).reason, "not an apex26-garage-v1 file");
  assert.equal(h.settings({ format: "apex26-save", v: 1, sections: { garage: { v: 1, data: {} } } }).reason, "not an apex26-settings-v1 file");
  const env = h.settings({ format: "apex26-save", v: 1, sections: { settings: { v: 1, data: { audio: { volMusic: 0.4 } } } } });
  assert.equal(env.ok, true);
  assert.equal(h.disk.get("apex26.volMusic"), "0.4");
});

test("doors: an older steering sheet is migrated once, the same as the direct applier", async () => {
  const file = { format: "apex26-settings-v1", mode: "changes", settings: { steering: { steerSchema: 2, steerPace: 3 } } };
  const a = await boot(), b = await boot();
  a.SE.applySettings(plain(file), a.G);
  b.settings(plain(file));
  assert.deepEqual(diskOf(b), diskOf(a));
});

// #12404 S1: a combined backup's settings section climbs the same ladder as the legacy file. envelope() copied it
// raw and settingsFile stamped it current, so an old PACE imported unmigrated.
test("apply: an envelope's older steering sheet is migrated once, the same as the legacy file", async () => {
  const steering = { steerSchema: 2, pace: 3 };
  const env = { format: "apex26-save", v: 1, kind: "backup", sections: { settings: { v: 1, mode: "changes", data: { steering } } } };
  const a = await boot(), b = await boot();
  const r = plain(a.SF.apply(a.SF.read(JSON.stringify(env)), { G: a.G }));
  assert.equal(r.ok, true, r.reason);
  const want = plain(a.ST.migrateValues(2, plain(steering)));
  assert.notEqual(want.pace, 3, "schema 2 PACE rescales on today's grid");
  assert.equal(JSON.parse(a.disk.get("apex26.pace")), want.pace, "the applied PACE is SteerTuning.migrateValues's");
  b.SE.applySettings({ format: "apex26-settings-v1", mode: "changes", settings: { steering: plain(steering) } }, b.G);
  assert.deepEqual(diskOf(a), diskOf(b), "the envelope applies what the legacy file applies");
});

test("recovery: a bad career row is skipped and named; a standalone season in the file still restores", async () => {
  const h = await boot();
  const file = { ...fixture("recovery-v1.json"), season: { round: 3 } };
  file.career = { ...file.career, money: "abc" };
  const plan = plain(h.SF.recovery(JSON.stringify(file), { flavour: "driver", i: 1 }));
  assert.equal(plan.ok, true, plan.reason);
  assert.deepEqual(plan.skipped, [{ section: "career", key: "career", reason: "nan-money" }]);
  assert.deepEqual(plan.envelope.slots, [], "no slot is staged");
  assert.deepEqual(plan.envelope.season, { round: 3 });
  const r = await h.recovery(file, { flavour: "driver", i: 1 }, JSON.stringify(file));
  assert.equal(r.ok, true, r.reason);
  assert.equal(h.slot("driver", 1), null);
  assert.equal(JSON.parse(h.disk.get("apex26.season")).round, 3);
});

// #7933 m4: LOAD FILE previews every legacy format before it writes anything.
test("preview: every legacy format and Bryce's live export preview their sections; recovery names its door", async () => {
  const h = await boot();
  const pv = (f) => plain(h.SF.preview(h.SF.read(JSON.stringify(f))));
  const names = (f) => pv(f).sections.map((s) => s.name);
  assert.deepEqual(names(JSON.parse(read(brycePath("2026-11-26")))), ["settings", "progress"]);
  assert.deepEqual(names(fixture("garage-v1.json")), ["garage"]);
  const career = pv(fixture("career-v1.json")).sections[0];
  assert.deepEqual([career.name, career.count, career.text], ["career", 6, "6 career slots + badges"]);
  assert.deepEqual(names(fixture("career-backup-v1.json")), ["career"]);
  assert.equal(pv(fixture("career-backup-v1.json")).door, null);
  assert.equal(pv({ ...fixture("career-backup-v1.json"), myTeam: {} }).door, "team-identity");
  assert.equal(pv(fixture("recovery-v1.json")).door, "recovery");
  const bad = pv(slotMut(fixture("career-v1.json"), "career.driver.1", newer));
  assert.equal(bad.sections[0].count, 5);
  assert.deepEqual(bad.skipped, [{ section: "career", key: "career.driver.1", reason: "newer-version" }]);
});

test("settings preview counts the entries in the file before migration or device exclusions", async () => {
  const h = await boot();
  const file = { format: "apex26-settings-v1", mode: "changes", device: { desktop: false },
    settings: { appearance: { motion: "reduce" }, steering: { steerSchema: 5 },
      display: { resSchema: 2 }, metrics: { metrics: "0" } } };
  const rd = h.SF.read(file);
  const preview = h.SF.preview(rd).sections[0];
  assert.equal(preview.count, 4);
  assert.equal(preview.text, "4 settings entries in file (changed only)");
  const result = h.settings(file);
  assert.equal(result.applied, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.deepEqual(result.rows, [{ section: "settings", key: "metrics", reason: "device-local" }]);
});

test("both restore doors retain failed preference rows and successfully restored independent sections", async () => {
  const h = await boot();
  const file = { format: "apex26-settings-v1", settings: { audio: { music: true } } };
  const set = h.store.set.bind(h.store);
  h.store.set = (key, value) => key === "music" ? false : set(key, value);
  const refused = h.settings(file);
  assert.equal(refused.ok, false);
  assert.equal(refused.failed, 1);
  assert.equal(refused.applied, 0);
  assert.equal(refused.rows[0].key, "music");
  assert.equal(refused.rows[0].status, "failed");
  assert.ok(refused.reason);

  const combined = h.SF.write({ settings: file, garage: fixture("garage-v1.json") });
  assert.equal(combined.ok, true);
  const partial = h.SF.apply(h.SF.read(combined.file), { G: h.G });
  assert.equal(partial.ok, true);
  assert.equal(partial.failed, refused.failed);
  assert.equal(partial.applied, partial.sections.garage.applied);
  assert.ok(partial.applied > 0);
  assert.deepEqual(plain(partial.rows), refused.rows);
  assert.equal(partial.reason, refused.reason);
});

test("LOAD FILE applies a career-backup-v1 file through the career writer, the same six slots", async () => {
  const file = fixture("career-backup-v1.json");
  const h = await boot();
  const r = plain(await h.SF.apply(h.SF.read(JSON.stringify(file)), { G: h.G, only: ["career"] }));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(plain(h.CB.build()).slots.map((s) => s.data && s.data.money), file.slots.map((s) => s.data && s.data.money));
});

test("legacy recovery keeps an independent season when the career is absent or newer", async () => {
  const h = await boot();
  for (const career of [null, { ...fixture("recovery-v1.json").career, v: h.CAREER_V + 1 }]) {
    const plan = plain(h.SF.recovery({ format: "apex26-recovery-v1", career, season: { round: 3 } }, { flavour: "driver", i: 1 }));
    assert.equal(plan.ok, true, plan.reason);
    assert.deepEqual(plan.envelope.season, { round: 3 });
    assert.deepEqual(plan.envelope.slots, []);
    assert.equal(plan.skipped.length, career ? 1 : 0);
  }
});

test("legacy recovery does not turn a rejected career's season alias into standalone progress", async () => {
  const h = await boot();
  const old = fixture("recovery-v1.json");
  const career = { ...old.career, money: "abc" };
  const plan = plain(h.SF.recovery({ ...old, career, season: structuredClone(career.season) }, { flavour: "driver", i: 1 }));
  assert.equal(plan.ok, true);
  assert.equal(plan.envelope, null);
  assert.equal(plan.skipped[0].reason, "nan-money");
});

// #12466 B5: a career section read() accepts is never refused too-large by CareerBackup.validate on apply.
// The door re-wraps (slot wrappers) and migrates each row (v0 → CAREER_V adds defaults) before validate's
// 5 MiB check, so the section cap keeps headroom: at the cap, with the oldest rows, the door still applies.
test("career section at its cap applies through the door; over it, read() refuses it up front (#12466 B5)", async () => {
  const h = await boot();
  const file = plain(fixture("career-v1.json"));
  for (const k of Object.keys(file.careers)) if (/^career\./.test(k)) file.careers[k] = { ...file.careers[k], v: 0 };
  const sized = (bytes) => {
    const f = plain(file); f.careers["career.driver.1"].notes = "";
    f.careers["career.driver.1"].notes = "n".repeat(bytes - new Blob([JSON.stringify(f.careers)]).size);
    return { format: h.SF.FORMAT, v: h.SF.V, sections: { career: { v: h.CAREER_V, data: f.careers } } };
  };
  const at = sized(h.SF.SECTION_CAP.career);
  assert.ok(plain(h.SF.read(at)).sections.career, "read() accepts the section at its cap");
  const r = plain(await h.SF.applyDoor("career", at));
  assert.equal(r.ok, true, "accepted by read(), applied by the door: " + r.reason);
  assert.equal(h.slot("driver", 1).notes.length > 5e6, true, "the padded slot landed");
  const over = sized(h.SF.SECTION_CAP.career + 1);
  assert.equal(plain(h.SF.read(over)).sections.career, undefined, "one byte over: read() leaves it out");
  const h2 = await boot(), o = plain(await h2.SF.applyDoor("career", over));
  assert.deepEqual([o.applied, o.skipped, h2.slot("driver", 1)], [0, 1, null], "skipped and named, nothing written");
});

// #14126 R1: a legacy row with no flavour takes its key's. The door's pre-migrate stamped "driver" on a
// career.myteam.N row, and the backup gate refused the whole file as flavour-mismatch.
test("legacy career file: a flavour-less MY TEAM row writes its myteam slot (#14126 R1)", async () => {
  const h = await boot();
  const row = plain(fixture("career-v1.json").careers["career.myteam.0"]);
  delete row.flavour; row.v = 0;
  const r = plain(await h.SF.applyDoor("career", { format: "apex26-career-v1", careers: { "career.myteam.0": row } }));
  assert.equal(r.ok, true, "applied: " + r.reason);
  assert.equal(r.applied, 1);
  const got = h.slot("myteam", 0);
  assert.ok(got, "the myteam slot was written");
  assert.equal(got.flavour, "myteam", "it stays a MY TEAM career");
  assert.equal(h.slot("driver", 0), null, "and no driver slot");
});

// #14126 R5: the section cap is the slot rows' headroom; extras (daily history here) no longer count, so a
// legacy file under its 5 MiB file cap is not dropped whole as too-large.
test("legacy career file of ~5 MiB − 10 KiB with a large daily history is accepted (#14126 R5)", async () => {
  const h = await boot();
  const file = plain(fixture("career-v1.json"));
  const target = h.SF.FILE_CAP["apex26-career-v1"] - 10 * 1024;
  const size = () => new Blob([JSON.stringify(file)]).size;
  const days = {};
  file.daily = { days };
  // Each day row `"YYYY-MM-DD":{"laps":1},` is 24 bytes: fill to ~1 KiB under the target, then pad one slot.
  const k = Math.floor((target - size() - 1024) / 24);
  for (let n = 0; n < k; n++) days[(1000 + (n % 9000)) + "-" + String(Math.floor(n / 9000)).padStart(2, "0") + "-01"] = { laps: 1 };
  const slot = file.careers["career.driver.1"];
  slot.notes = (slot.notes || "") + "n".repeat(target - size());
  const bytes = size();
  assert.ok(new Blob([JSON.stringify(Object.fromEntries(Object.entries(file.careers).filter(([k]) => /^career\./.test(k))))]).size
    < h.SF.SECTION_CAP.career, "the slot rows alone are under the section cap");
  assert.ok(bytes > h.SF.SECTION_CAP.career && bytes <= h.SF.FILE_CAP["apex26-career-v1"], "between the section and file caps: " + bytes);
  const rd = plain(h.SF.read(file));
  assert.ok(rd.sections.career, "read() keeps the career section");
  assert.deepEqual(rd.skipped, []);
  const r = plain(await h.SF.applyDoor("career", file));
  assert.equal(r.ok, true, "applied: " + r.reason);
  assert.ok(r.applied >= 1 && h.slot("driver", 0), "the slots landed");
});

// #14126 R5 boundary: six minimal v0 rows grow most on migrate + re-wrap. At the legacy total bound
// (CAREER_CAP less 1 KiB a row) the door applies; one byte over, read() leaves the section out up front
// instead of accepting it and refusing it too-large on apply.
test("legacy career file at its total bound applies; one byte over is refused by read() (#14126 R5)", async () => {
  const sized = (h, over) => {
    const file = plain(fixture("career-v1.json"));
    for (const k of Object.keys(file.careers)) if (/^career\./.test(k)) file.careers[k] = { v: 0, notes: "" };
    const data = () => { const d = { ...file.careers }; if (file.badges) d.badges = file.badges; if (file.daily) d["daily.v1"] = file.daily; return d; };
    const sz = () => new Blob([JSON.stringify(data())]).size;
    const bound = h.SF.FILE_CAP["apex26-career-v1"] - 6 * 1024 + over;
    const days = {}; file.daily = { days };
    const k = Math.floor((bound - sz() - 1024) / 24);
    for (let n = 0; n < k; n++) days[(1000 + (n % 9000)) + "-" + String(Math.floor(n / 9000)).padStart(2, "0") + "-01"] = { laps: 1 };
    file.careers["career.driver.1"].notes = "n".repeat(bound - sz());
    assert.equal(sz(), bound);
    return file;
  };
  const h = await boot(), at = sized(h, 0);
  assert.ok(plain(h.SF.read(at)).sections.career, "read() accepts it at the bound");
  const r = plain(await h.SF.applyDoor("career", at));
  assert.equal(r.ok, true, "and the door applies it: " + r.reason);
  const h2 = await boot(), over = plain(h2.SF.read(sized(h2, 1)));
  assert.equal(over.sections.career, undefined, "one byte over: left out up front");
  assert.deepEqual(over.skipped, [{ section: "career", key: null, reason: "too-large" }]);
});
