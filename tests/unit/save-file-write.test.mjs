// save-file-write.test.mjs — #7933 m5 (#6602 phase 8): SaveFile.write is the ONE builder of the apex26-save v1
// envelope. It runs each collector's own file through its legacy reader, so read(write(x)) gives exactly the
// sections read(x) gives (Bryce's real phone exports and the golden fixtures); `only` keeps the ticked sections;
// a section over its load cap is left out and named; a file over the envelope cap is refused (never save what
// cannot be loaded back, #6478 row 8). The SAVE FILE button's DOM test lives in settings-export.test.mjs.
//
// Run: node --test tests/unit/save-file-write.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const fixture = (name) => JSON.parse(read("tests/data/save-fixtures/" + name));
const run = (ctx, f) => vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });

function boot() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, Map, Set, Date, String, RegExp, Error, Blob,
    Log: { info() {}, warn() {}, debug() {}, error() {} } });
  run(ctx, "js/core/mat4.js");
  run(ctx, "js/data/teams.js");
  run(ctx, "js/input/steer-tuning.js");
  seedSaveFile(ctx);
  return vm.runInContext("SaveFile", ctx);
}
const settingsFile = () => JSON.parse(read("tests/data/settings-live-export-2026-11-26.json"));

test("write: read(write(files)) gives exactly the sections each legacy file reads into", () => {
  const SF = boot();
  const files = { settings: settingsFile(), garage: fixture("garage-v1.json"), career: fixture("career-v1.json") };
  const w = SF.write(files, { exportedAt: "2026-12-03T00:00:00Z", build: "abc" });
  assert.equal(w.ok, true);
  assert.deepEqual(plain(w.skipped), []);
  assert.deepEqual([w.file.format, w.file.v, w.file.kind, w.file.exportedAt, w.file.build], ["apex26-save", 1, "backup", "2026-12-03T00:00:00Z", "abc"]);
  const back = plain(SF.read(JSON.stringify(w.file, null, SF.SAVE_INDENT)));
  assert.equal(back.ok, true);
  assert.deepEqual(back.skipped, []);
  const want = {};
  for (const f of Object.values(files)) Object.assign(want, plain(SF.read(f)).sections);
  assert.deepEqual(Object.keys(back.sections).sort(), ["career", "garage", "progress", "settings"].filter((n) => want[n]).sort());
  assert.deepEqual(back.sections, want);
  assert.deepEqual(back.device, plain(SF.read(files.settings)).device, "the settings file's device rides the envelope");
  assert.equal(w.bytes, new Blob([JSON.stringify(w.file, null, SF.SAVE_INDENT)]).size, "bytes are the download's own");
  assert.deepEqual(plain(SF.preview(back)).sections.map((x) => x.name), plain(SF.preview(SF.read(w.file))).sections.map((x) => x.name));
});

test("write: only the ticked sections are written; nothing ticked is refused", () => {
  const SF = boot();
  const files = { settings: settingsFile(), garage: fixture("garage-v1.json"), career: fixture("career-v1.json") };
  const w = SF.write(files, { only: ["garage", "career"] });
  assert.deepEqual(Object.keys(w.file.sections).sort(), ["career", "garage"]);
  assert.deepEqual(plain(SF.write(files, { only: [] })), { ok: false, reason: "nothing-to-save", skipped: [] });
  assert.equal(SF.write({}, {}).reason, "nothing-to-save");
});

test("write: a recovery file or an unknown format is never written into a backup", () => {
  const SF = boot();
  const w = SF.write({ career: fixture("recovery-v1.json"), x: { format: "nope", garage: {} }, garage: fixture("garage-v1.json") });
  assert.deepEqual(Object.keys(w.file.sections), ["garage"]);
});

test("write: a section over its load cap is left out and named; the file over the envelope cap is refused", () => {
  const SF = boot();
  const big = "x".repeat(SF.SECTION_CAP.garage + 1);
  const w = SF.write({ garage: { format: "apex26-garage-v1", garage: { "parts.haas": big } }, career: fixture("career-v1.json") });
  assert.equal(w.ok, true);
  assert.deepEqual(Object.keys(w.file.sections), ["career"]);
  assert.deepEqual(plain(w.skipped), [{ section: "garage", key: null, reason: "too-large" }]);
  assert.deepEqual(plain(w.file.skipped), plain(w.skipped), "the file carries the skip so LOAD FILE names it");
  const r = plain(SF.read(w.file));
  assert.deepEqual(r.skipped.at(-1), { section: "garage", key: null, reason: "too-large" });
  // Each section under its own cap, the two together over the envelope's.
  const huge = "y".repeat(Math.floor(SF.MAX_BYTES / 2) + 16);
  const s = { format: "apex26-settings-v1", mode: "all", settings: { audio: { k: huge } }, ttlb: { t: huge } };
  const refused = SF.write({ settings: s });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "too-large");
});

test("write: the files passed in are never mutated", () => {
  const SF = boot();
  const files = { settings: settingsFile(), garage: fixture("garage-v1.json"), career: fixture("career-v1.json") };
  const before = JSON.stringify(files);
  SF.write(files, {});
  assert.equal(JSON.stringify(files), before);
});

// ── #7933 m6 (#6602 phases 9-10): seed emulation, the save door, the writer pin ──
test("toStorage: a settings file's store keys, raw lane by name, unset rows left out, never the progress", () => {
  const SF = boot();
  const file = { format: "apex26-settings-v1", settings: { audio: { volMusic: 0.2, gone: null }, display: { buildWorker: "1", hud: { a: 1 } } },
    ttlb: { monza: [] } };
  const st = plain(SF.toStorage(SF.read(file), ["buildWorker"]));
  assert.deepEqual(st, { ok: true, json: { volMusic: 0.2, hud: { a: 1 } }, raw: { buildWorker: "1" } });
  assert.deepEqual(plain(SF.toStorage(SF.read({ format: "apex26-garage-v1", garage: {} }), [])), { ok: true, json: {}, raw: {} });
  assert.deepEqual(plain(SF.toStorage(SF.read("not json"), [])), { ok: false, reason: "bad-json", json: {}, raw: {} });
  // An envelope SAVE FILE wrote seeds the same keys as the settings file it was built from.
  const live = settingsFile();
  assert.deepEqual(plain(SF.toStorage(SF.read(SF.write({ live }).file), ["buildWorker"])), plain(SF.toStorage(SF.read(live), ["buildWorker"])));
});

test("toStorage: an older steering sheet is stamped current, as apply() writes it (the ladder runs once)", () => {
  const SF = boot();
  const st = SF.toStorage(SF.read({ format: "apex26-settings-v1", settings: { steering: { steerSchema: 2 } } }), []);
  assert.equal(st.json.steerSchema, vmSteerSchema(SF));
});
const vmSteerSchema = () => Number(/const STEER_SCHEMA = (\d+);/.exec(read("js/input/steer-tuning.js"))[1]);

test("write: a newer build's career slot is carried raw (the legacy career writer kept it); read still skips it (D2)", () => {
  const SF = boot();
  const career = fixture("career-v1.json");
  const future = { ...career.careers["career.driver.0"], v: 99 };
  const file = { ...career, careers: { ...career.careers, "career.driver.2": future } };
  const w = SF.write({ career: file });
  assert.deepEqual(plain(w.file.sections.career.data["career.driver.2"]), future);
  assert.equal(w.file.skipped, undefined, "a carried slot is not a skip at save");
  const back = plain(SF.read(w.file));
  assert.deepEqual(back.skipped, [{ section: "career", key: "career.driver.2", reason: "newer-version" }]);
  assert.deepEqual(back.sections, plain(SF.read(file)).sections, "read(write(x)) still gives read(x)");
  const backup = fixture("career-backup-v1.json");
  const slots = backup.slots.map((s, j) => (j === 0 ? { ...s, data: { ...s.data, v: 99 } } : s));
  const key = "career." + slots[0].flavour + "." + slots[0].i;
  assert.equal(SF.write({ b: { ...backup, slots } }).file.sections.career.data[key].v, 99);
});

test("saveable: a collector's file becomes SaveFile.write's envelope; one section over its cap refuses the whole file", () => {
  const SF = boot();
  const g = fixture("garage-v1.json");
  const s = plain(SF.saveable(g));
  assert.equal(s.ok, true);
  assert.equal(s.file.format, "apex26-save");
  assert.deepEqual(s.file.sections, plain(SF.read(g)).sections);
  const env = SF.write({ g }).file;
  assert.equal(SF.saveable(env).file, env, "SAVE FILE's envelope passes as built");
  const big = { format: "apex26-settings-v1", settings: { audio: { volMusic: 0.1 } }, ttlb: { t: "x".repeat(SF.SECTION_CAP.progress + 1) } };
  assert.deepEqual(plain(SF.saveable(big)), { ok: false, reason: "too-large" });
  assert.deepEqual(plain(SF.saveable({ format: "nope" })), { ok: false, reason: "nothing-to-save" });
});

test("settingsView: the settings review reads a settings file or the envelope the same way", () => {
  const SF = boot();
  const live = settingsFile();
  const view = plain(SF.settingsView(SF.write({ live }).file));
  const want = plain(SF.read(live)).sections;
  assert.deepEqual(view.settings, want.settings.data);
  assert.deepEqual([view.ttlb, view.progress], [want.progress && want.progress.data.ttlb, want.progress && want.progress.data.progress]);
  assert.equal(SF.settingsView(live), live);
  assert.equal(SF.settingsView(fixture("garage-v1.json")), null);
});

// THE PIN (#6602 phase 10 Done-when): only SaveFile.write builds a save file. A js/ file that both names a save
// format and holds a download sink is a writer; the two left are named here and shrink, never grow.
const REMAINING_LEGACY_WRITERS = Object.freeze({
  "js/career/career-backup.js": "CareerBackup.exportAll (CAREER MODES SAVE CAREER FILE): its screen does not load LAZY_SAVES_DATA",
  "js/ui/select-screen.js": "the storage-failure recovery export (apex26-recovery-v1): eager, runs when the store is broken",
});
test("pin: only SaveFile.write builds a save file; the legacy writers left are named", () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = d + "/" + e.name;
    if (e.isDirectory()) { if (!/^js\/(vendor|three)/.test(p)) walk(p); } else if (p.endsWith(".js")) files.push(p);
  } };
  walk("js");
  const SAVE_FORMAT = /apex26-(settings|garage|career|career-backup|recovery)-v1|apex26-save\b/;
  const SINK = /saveBlob\(|\.download\s*=/;
  const writers = files.filter((f) => { const s = read(f); return SAVE_FORMAT.test(s) && SINK.test(s); }).sort();
  assert.deepEqual(writers, Object.keys(REMAINING_LEGACY_WRITERS).sort());
  const built = files.filter((f) => f !== "js/career/save-file.js" && /format:\s*"apex26-save"/.test(read(f)));
  assert.deepEqual(built, [], "no file but save-file.js builds the envelope");
  const body = read("js/ui/settings-export-body.js");
  const dl = body.slice(body.indexOf("async function download("), body.indexOf("function settingsScope("));
  assert.match(dl, /SaveFile\.saveable\(obj\)/, "every SAVES & DATA button's download goes through SaveFile.write");
  assert.doesNotMatch(dl, /JSON\.stringify\(obj\b/, "no collector file is downloaded as-is");
});
