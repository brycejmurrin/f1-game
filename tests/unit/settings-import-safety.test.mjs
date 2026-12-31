// settings-import-safety.test.mjs — LOAD SETTINGS must not hurt the device it lands on (batch #5096).
//
//   #5004  a file from an older steering schema runs the STEER_MIGRATIONS ladder before its values are written
//   #5005  a desktop file on the phone leaves every perDevice row (renderer, quality, resolution) alone
//          and storage refusing one write puts every key back (all or nothing)
//   #5032  the METRICS switch is never imported (it loads the agent surface at every boot)
//   #5023  the GARAGE / CREW / LIGHTING looks round-trip through the settings file
//
// Real js/ui/settings-export.js + js/input/steer-tuning.js in a node VM over a Map "disk". No browser.
// Run: node --test tests/unit/settings-import-safety.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const FORMAT = "apex26-settings-v1";

function boot({ disk: seed = {}, mobile = false, refuseAt = 0 } = {}) {
  const disk = new Map(Object.entries(seed));
  const full = (k) => (k.startsWith("apex26.") ? k : "apex26." + k);
  let writes = 0;
  const refused = () => refuseAt > 0 && ++writes === refuseAt;
  const store = {
    get(k, d) { const v = disk.get("apex26." + k); return v === undefined ? d : JSON.parse(v); },
    set(k, v) {
      if (refused()) return false;
      if (v === undefined) disk.delete("apex26." + k); else disk.set("apex26." + k, JSON.stringify(v));
      return true;
    },
    raw(k) { const v = disk.get(full(k)); return v === undefined ? null : v; },
    rawSet(k, v) { if (refused()) return false; disk.set(full(k), String(v)); return true; },
    rawDel(k) { disk.delete(full(k)); return true; },
  };
  const logs = [];
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info: (_s, m) => logs.push(m), warn() {}, debug() {}, error() {}, enabled: () => false },
    GameStore: { store },
    GfxQuality: { defaultId: (m) => (m ? "medium" : "high") },
    Input: { keysAreDefault: () => true, padsAreDefault: () => true },
    navigator: { userAgent: "test" },
    localStorage: makeStorage(disk),
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/input/controller-profiles.js", "js/input/steer-tuning.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  ensureM4(ctx);
  vm.runInContext(read("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  seedSaveFile(ctx);   // LAZY_SAVES_DATA beside the body: applySettings runs SaveFile.migrate (#7933 m1)
  vm.runInContext(read("js/ui/settings-export-body.js"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });   // the LAZY_SAVES_DATA body (#4748)
  const SE = vm.runInContext("SettingsExport", ctx), ST = vm.runInContext("SteerTuning", ctx), Body = vm.runInContext("SettingsExportBody", ctx);
  const G = { gfx: { isMobile: mobile } };
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return { disk, logs, ST, SE, Body, SF: vm.runInContext("SaveFile", ctx), G, loadFile: (file) => plain(SE.applySettings(file, G)), load: (settings, extra = {}) => plain(SE.applySettings({ format: FORMAT, settings, ...extra }, G)),
    collect: (mode) => plain(SE.collect(mode, G)) };
}

test("#5004: a schema-2 file's PACE 3 is migrated onto today's grid (0.750 of ground speed, notch 9), not read as 0.527", () => {
  const b = boot();
  b.load({ steering: { steerSchema: 2, pace: 3 } });
  assert.equal(b.disk.get("apex26.pace"), "9");
  assert.equal(b.disk.has("apex26.steerSchema"), false, "the file's version is context, never written");
});

test("#5004: every rung above the file's version runs, only over keys the file carries", () => {
  const b = boot({ disk: { "apex26.drivingHelp": "4" } });
  b.load({ steering: { steerSchema: 3, adaptiveButtons: 1, gripSteer: "x" } });
  assert.equal(b.disk.get("apex26.adaptiveButtons"), "6", "v4: old ON becomes mid strength");
  assert.equal(b.disk.get("apex26.gripSteer"), "1", "v5: a non-number grip steer is OFF");
  assert.equal(b.disk.get("apex26.drivingHelp"), "4", "a key the file does not carry is the device's own");
  assert.deepEqual(JSON.parse(JSON.stringify(b.ST.migrateValues(1, { drivingHelp: 6, raceLine: 2 }))), { drivingHelp: 1, raceLine: 0 });
});

test("#14935: a schema-3 file with ADAPTIVE BUTTONS off (0) loads as OFF (1), not as a strength", () => {
  const b = boot();
  b.load({ steering: { steerSchema: 3, adaptiveButtons: 0 } });
  assert.equal(b.disk.get("apex26.adaptiveButtons"), "1");
});

// #9466: the file ladder logged "key: (unset) -> value" for rungs whose key the file lacks, which it never wrote.
test("#9466: migrateValues logs only the migrations it applied to keys the file carries", () => {
  const b = boot();
  b.logs.length = 0;
  b.ST.migrateValues(1, { pace: 3 });
  assert.deepEqual(b.logs.filter((m) => /drivingHelp|raceLine/.test(m)), [], "absent keys are not migrated, so not logged");
  b.logs.length = 0;
  b.ST.migrateValues(1, { drivingHelp: 6 });
  assert.equal(b.logs.filter((m) => /drivingHelp 6 -> 1/.test(m)).length, 1, "a carried key that changed still logs");
  assert.deepEqual(b.logs.filter((m) => /raceLine/.test(m)), []);
});

// #12883 (#12866 R1): a prototype name as the old pace must not read Object.prototype.
test("#12883: migrateValues never reads an inherited member as an old pace", () => {
  const b = boot();
  for (const pace of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    const out = b.ST.migrateValues(2, { pace });
    assert.equal(out.pace, pace, `pace ${pace}: off the v2 grid, so the file's value is left as it was, never a prototype member`);
  }
  assert.equal(b.logs.filter((m) => /RACE PACE regrid/.test(m)).length, 0, "no regrid line for a non-grid pace");
});

test("#5004: a file at or past STEER_SCHEMA is written as it is", () => {
  for (const steerSchema of [5, 99]) {
    const b = boot();
    b.load({ steering: { steerSchema, pace: 3, adaptiveButtons: 1 } });
    assert.equal(b.disk.get("apex26.pace"), "3", "schema " + steerSchema);
    assert.equal(b.disk.get("apex26.adaptiveButtons"), "1", "schema " + steerSchema);
  }
  assert.equal(boot().ST.STEER_SCHEMA, 5);
});

test("#12633: a file without a steerSchema stamp is pre-stamp (v1) and migrates, as boot reads it", () => {
  const b = boot();
  b.load({ steering: { pace: 3, adaptiveButtons: 1 } });
  assert.equal(b.disk.get("apex26.pace"), "9", "an unstamped v2-era PACE 3 runs the ladder");
});

// #14139 (hunt #14138 H1): steerSchema is an info row, so a CHANGES export dropped it and LOAD SETTINGS read the
// file as v1: drivingHelp reset to OFF and PACE regridded on values already at today's schema.
test("#14139: a CHANGES export carries steerSchema, so its pace and driving help round-trip unmigrated", () => {
  const src = boot({ disk: { "apex26.pace": "5", "apex26.drivingHelp": "2" } });
  const file = src.collect("changes");
  assert.equal(file.settings.steering.steerSchema, src.ST.STEER_SCHEMA, "unstored: this build's own version");
  assert.equal(boot({ disk: { "apex26.steerSchema": "5" } }).collect("changes").settings.steering.steerSchema, 5, "stored: the stamp as stored");
  const dst = boot();
  dst.loadFile(file);
  assert.equal(dst.disk.get("apex26.pace"), "5");
  assert.equal(dst.disk.get("apex26.drivingHelp"), "2");
  assert.equal(dst.disk.has("apex26.steerSchema"), false, "the stamp is context, never written");
  const all = boot().collect("all");
  assert.equal(all.settings.steering.steerSchema, src.ST.STEER_SCHEMA, "ALL, unstored: this build's version, not the v1 default");
  const fresh = boot().collect("changes");
  assert.deepEqual(fresh.changed, [], "the stamp is never a change");
  assert.deepEqual(fresh.settings, { steering: { steerSchema: src.ST.STEER_SCHEMA } }, "a no-change file is the stamp alone");
  assert.equal(src.Body._data.settingsScope(fresh), "No supported settings or progress", "the stamp is not counted as a setting");
});

// #16041 S6: a CHANGES file saved before #14139 has no stamp, but its `build` says the game wrote it.
test("#16041: an unstamped CHANGES file that carries a build is current; one without a build still migrates", () => {
  const steering = { pace: 3, drivingHelp: 6, raceLine: 2, adaptiveButtons: 1 };
  const load = (extra, via) => {
    const b = boot();
    const file = { format: FORMAT, mode: "changes", build: "abc1234", settings: { steering: { ...steering } }, ...extra };
    if (via) assert.equal(b.SF.applyDoor("settings", file, { G: b.G }).ok, true);
    else b.loadFile(file);
    assert.equal(b.disk.has("apex26.steerSchema"), false, "the stamp is context, never written");
    return Object.fromEntries(Object.keys(steering).map((k) => [k, JSON.parse(b.disk.get("apex26." + k))]));
  };
  for (const via of [false, true]) {
    assert.deepEqual(load({}, via), steering, "kept as saved");
    for (const old of [{ build: null }, { mode: "all" }, { settings: { steering: { ...steering, steerSchema: 2 } } }]) {
      assert.equal(load(old, via).pace, 9, "the ladder still runs for " + JSON.stringify(old));
    }
  }
});

test("#16069: a file with driving help and no ADAPTIVE key turns a new phone's first-boot ADAPTIVE off", () => {
  const fresh = () => boot({ mobile: true, disk: { "apex26.assistsAdaptive": "true", "apex26.drivingHelp": "5" } });
  const at = (b, k) => JSON.parse(b.disk.get("apex26." + k));
  const mine = JSON.parse(read("tests/data/settings-live-export-2026-12-17.json"));
  assert.equal("assistsAdaptive" in mine.settings.steering, false, "the file is older than the key");
  const b = fresh();
  assert.equal(b.loadFile(mine).ok, true);
  assert.equal(at(b, "drivingHelp"), mine.settings.steering.drivingHelp);
  assert.equal(at(b, "assistsAdaptive"), false);
  const kept = fresh();
  kept.loadFile({ ...mine, settings: { steering: { ...mine.settings.steering, assistsAdaptive: true } } });
  assert.equal(at(kept, "assistsAdaptive"), true, "a file that says ADAPTIVE keeps it");
  const other = fresh();
  other.load({ audio: { volMusic: 0.5 } });
  assert.equal(at(other, "assistsAdaptive"), true, "a file with no driving help leaves it alone");
});

const DESKTOP_DISPLAY = { gfxPreset: "high", gfxBackend: "wgx", tlxForceGL: "1", xrBackend: "webgpu" };

test("#5005: a desktop file on the phone keeps the phone's renderer, quality and resolution, and says how many it skipped", () => {
  const phone = { "apex26.gfxPreset": JSON.stringify("medium"), "apex26.gfxBackend": "glx" };
  const b = boot({ mobile: true, disk: phone });
  const r = b.load({ display: DESKTOP_DISPLAY, audio: { sfx: false } }, { device: { desktop: true, userAgent: "x" } });
  assert.equal(b.disk.get("apex26.gfxPreset"), JSON.stringify("medium"));
  assert.equal(b.disk.get("apex26.gfxBackend"), "glx");
  assert.equal(b.disk.has("apex26.tlxForceGL"), false);
  assert.equal(b.disk.has("apex26.xrBackend"), false);
  assert.equal(b.disk.get("apex26.sfx"), "false", "a preference still crosses devices");
  assert.equal(r.applied, 1);
  assert.equal(r.skipped, 4);
});

test("#5005: the same file on another desktop applies its display rows", () => {
  const b = boot({ mobile: false });
  const r = b.load({ display: DESKTOP_DISPLAY }, { device: { desktop: true } });
  assert.equal(b.disk.get("apex26.gfxBackend"), "wgx");
  assert.equal(b.disk.get("apex26.tlxForceGL"), "1");
  assert.equal(r.applied, 4);
});

test("#5032: METRICS is never imported, and the receipt counts it skipped", () => {
  const b = boot();
  const r = b.load({ metrics: { metrics: "1", metricsPage: "log" } });
  assert.equal(b.disk.has("apex26.metrics"), false);
  assert.equal(b.disk.get("apex26.metricsPage"), "log", "the panel's layout prefs still travel");
  assert.equal(r.skipped, 1);
});

// The garage bundle is lazy, so the rows pin the id lists; these read them from the modules' own literals.
function keysOf(file, open) {
  const src = read(file), at = src.indexOf(open);
  return [...src.slice(at, src.indexOf("\n};", at)).matchAll(/^ {2}([a-z]\w*):/gm)].map((m) => m[1]);
}
const crewLooks = () => JSON.parse(read("js/garage/scene-crew.js").match(/const LOOKS = (\[[^\]]*\]);/)[1]);

test("#5023: the GARAGE / CREW / LIGHTING look rows offer exactly the ids the garage modules accept", () => {
  const b = boot();
  for (const [k, ids] of [["garageLook", keysOf("js/garage/scene-prims.js", "const LOOKS = {")],
    ["crewLook", crewLooks()], ["garageMood", keysOf("js/garage/scene.js", "const MOODS = {")]]) {
    for (const id of ids) {
      const r = b.load({ appearance: { [k]: id } });
      assert.equal(r.applied, 1, k + " " + id);
      assert.equal(b.disk.get("apex26." + k), id);
    }
    assert.equal(b.load({ appearance: { [k]: "nope" } }).skipped, 1, k + " refuses an unknown id");
  }
});

test("#5023: a chosen garage look is in SAVE SETTINGS (changes) and comes back on LOAD", () => {
  const src = boot({ disk: { "apex26.garageLook": "carbon", "apex26.crewLook": "classic", "apex26.garageMood": "night" } });
  const file = src.collect("changes");
  assert.deepEqual(file.settings.appearance, { garageLook: "carbon", crewLook: "classic", garageMood: "night" });
  const dst = boot();
  dst.load(file.settings);
  assert.equal(dst.disk.get("apex26.garageLook"), "carbon");
  assert.equal(dst.disk.get("apex26.crewLook"), "classic");
  assert.equal(dst.disk.get("apex26.garageMood"), "night");
});

test("#5005: storage refusing one write puts back every key the import touched (nothing half-applied)", () => {
  const seed = { "apex26.sfx": "true", "apex26.volSfx": "0.2", "apex26.portraitOk": "0" };
  const b = boot({ disk: seed, refuseAt: 2 });
  const r = b.load({ audio: { sfx: false, volSfx: 0.9, music: false }, display: { portraitOk: "1" } });
  assert.deepEqual(Object.fromEntries(b.disk), seed);
  assert.equal(r.ok, false);
  assert.equal(r.applied, 0);
  assert.equal(r.skipped, 0);
  assert.equal(r.failed, 1);
  assert.equal(r.rejectedTtlb, 0);
  assert.equal(r.reason, "Preferences were not changed.");
  assert.deepEqual(r.rows, [{ section: "settings", key: "music", status: "failed", reason: "write refused" }]);
});

// Bryce's own SAVE ALL SETTINGS from the Home Screen app (2026-11-10): the file that has to come back whole.
test("Bryce's real phone export loads on a phone with nothing skipped, failed or rewritten", () => {
  const file = JSON.parse(read("tests/data/settings-live-export-2026-11-10.json"));
  assert.equal(file.device.desktop, false);
  // A phone that already holds other choices: the import must replace them, not merge around them.
  const b = boot({ mobile: true, disk: { "apex26.uiScale": "130", "apex26.hudBtnScale": "80", "apex26.resMode": '"low"', "apex26.steerSchema": "5", "apex26.resSchema": "2" } });
  const r = b.loadFile(file);
  assert.equal(r.ok, true);
  assert.deepEqual({ skipped: r.skipped, failed: r.failed }, { skipped: 0, failed: 0 });
  const back = b.collect("all").settings, lost = [];
  let rows = 0;
  for (const row of b.SE.SPEC) {
    const g = file.settings[row.group];
    if (!g || !Object.prototype.hasOwnProperty.call(g, row.k)) continue;
    rows++;
    try { assert.deepEqual(back[row.group][row.k], g[row.k]); } catch (_) { lost.push(`${row.group}.${row.k}`); }
  }
  assert.deepEqual(lost, []);
  // Every value in the file is one the importer knows: none is dropped for lack of a SPEC row.
  assert.equal(rows, Object.values(file.settings).reduce((n, grp) => n + Object.keys(grp).length, 0));
  assert.equal(back.display.uiScale, 70);
  assert.equal(back.display.hudBtnScale, 143.25);
  // The imported values round-trip. CHANGED is relative to the current factory profile.
  const nowDefault = ["appearance.homeScene", "appearance.uiContrast", "audio.sound"];
  const newlyDifferent = ["a11y.cbCues",   // #6907: his saved OFF is an explicit choice; the default is AUTO now
    "appearance.textSize", "audio.music", "audio.volMusic", "audio.volSfx",
    "camera.cockpitSeat", "camera.helmetVisorColor", "camera.helmetVisorIntensity",
    "steering.adaptiveButtons",    // pace: notch 11 is the default again (#6025 holds the notch-17 move)
    "driving.raceGrid"];           // #6564: the default grid is QUALIFYING now; his saved RANDOM loads unchanged (checked above)
  const expected = file.changed.filter(k => !nowDefault.includes(k)).concat(newlyDifferent).sort();
  assert.deepEqual(b.collect("all").changed.sort(), expected);
});

// #14935 D6: every real export is stamped schema 5, so none runs a rung. This hand-made file is a whole steering group
// from schema 1 (before GRIP STEER existed): the ladder rewrites its four keys and must leave the rest as saved.
test("#14935: a whole schema-1 steering group loads with only the ladder's own keys rewritten", () => {
  const file = JSON.parse(read("tests/data/steering-export-schema1.json"));
  const { steerSchema, ...saved } = file.settings.steering;
  assert.equal(steerSchema, 1);
  // The phone already holds other choices: the import replaces them.
  const seed = { "apex26.steerSchema": "5", "apex26.gripSteer": "8" };
  for (const k of Object.keys(saved)) seed["apex26." + k] = k === "preset" ? '"pro"' : "10";
  const b = boot({ mobile: true, disk: seed });
  const r = b.loadFile(file);
  assert.deepEqual({ ok: r.ok, skipped: r.skipped, failed: r.failed }, { ok: true, skipped: 0, failed: 0 });
  const got = Object.fromEntries(Object.keys(saved).map((k) => [k, JSON.parse(b.disk.get("apex26." + k))]));
  assert.deepEqual(got, { ...saved, drivingHelp: 1, raceLine: 0, pace: 12, adaptiveButtons: 1 });
  assert.equal(b.disk.get("apex26.gripSteer"), "8", "a key the file lacks stays the device's own");
  assert.equal(b.disk.get("apex26.steerSchema"), "5", "the device keeps its own stamp");
});

test("a malformed favourites list cannot erase the device's circuits on import", () => {
  const key = "apex26.favTracks", prior = JSON.stringify(["monza"]);
  for (const favTracks of ["spa", { spa: true }, ["spa", null], [1], ["  "]]) {
    const b = boot({ disk: { [key]: prior } });
    const result = b.load({ driving: { favTracks }, audio: { sfx: false } });
    assert.equal(b.disk.get(key), prior);
    assert.equal(b.disk.get("apex26.sfx"), "false");
    assert.equal(result.applied, 1);
    assert.equal(result.skipped, 1);
  }
  const b = boot({ disk: { [key]: prior } });
  for (const favTracks of [["spa", "custom-not-installed"], [], null]) {
    assert.equal(b.load({ driving: { favTracks } }).applied, 1);
    assert.equal(b.disk.get(key), favTracks === null ? undefined : JSON.stringify(favTracks));
  }
});

// #13100 m1: typeOk was typeof-only, so a free string row took up to SETTINGS_MAX_BYTES into storage.
test("#13100 m1: an oversized free string is skipped, a normal one still lands", () => {
  const b = boot();
  const r = b.load({ driving: { tyreWear: "x".repeat(1e6) } });
  assert.equal(r.skipped, 1, "the oversized row is counted as skipped");
  assert.equal(b.disk.has("apex26.tyreWear"), false, "nothing reached storage");
  const ok = b.load({ driving: { tyreWear: "off" }, appearance: { menuAccentHex: "#00ff00" } });
  assert.equal(ok.skipped, 0);
  assert.equal(b.disk.get("apex26.tyreWear"), JSON.stringify("off"));
});

test("#13100 m1: a non-finite number on a numeric row without normalize is skipped", () => {
  const b = boot();
  const r = b.SE.applySettings({ format: FORMAT, settings: { audio: { volMusic: Infinity }, camera: { camMode: NaN } } }, { gfx: { isMobile: false } });
  assert.equal(r.skipped, 2);
  assert.equal(b.disk.has("apex26.volMusic"), false);
  assert.equal(b.disk.has("apex26.camMode"), false);
});
