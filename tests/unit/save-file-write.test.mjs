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
import { ROOT, read } from "../helpers/root.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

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

test("write kind recovery (#8404): the broken-storage export is an envelope RECOVER SLOT reads as the legacy file", () => {
  const SF = boot();
  const legacy = fixture("recovery-v1.json");
  const persistence = { durable: false, reason: "QuotaExceededError" };
  const w = SF.write({ recovery: { ...legacy, persistence }, garage: fixture("garage-v1.json") }, { kind: "recovery", build: "b1" });
  assert.equal(w.ok, true);
  assert.deepEqual([w.file.format, w.file.kind, w.file.build], ["apex26-save", "recovery", "b1"]);
  assert.deepEqual(Object.keys(w.file.sections), ["career"], "a recovery file carries only the live career");
  assert.deepEqual(plain(w.file.persistence), persistence);
  const back = plain(SF.read(JSON.stringify(w.file, null, SF.SAVE_INDENT)));
  const want = plain(SF.read(legacy));
  assert.deepEqual([back.kind, back.sections, back.skipped], [want.kind, want.sections, want.skipped]);
  assert.equal(plain(SF.preview(back)).door, "recovery", "LOAD FILE sends it to RECOVER SLOT");
  assert.equal(SF.write({ recovery: { ...legacy, career: null, season: null } }, { kind: "recovery" }).reason, "nothing-to-save");
  const season = { round: 2 };
  const alone = plain(SF.read(SF.write({ recovery: { format: "apex26-recovery-v1", career: null, season } }, { kind: "recovery" }).file));
  assert.deepEqual([alone.skipped, alone.sections.career.recovery], [[], { season }], "no live career: the standalone season is still saved");
  assert.equal(SF.write({ g: fixture("garage-v1.json") }, { kind: "recovery" }).reason, "nothing-to-save", "a recovery never takes a backup's files");
});

test("download (#8404): the one sink saves the file as write measured it; a native failure never falls back to an anchor", async () => {
  const SF = boot();
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, Map, Set, Date, String, RegExp, Error, Blob, Promise, setTimeout: () => 0,
    Log: { info() {}, warn() {}, debug() {}, error() {} } });
  seedSaveFile(ctx);
  const anchors = [];
  Object.assign(ctx, { URL: { createObjectURL: (b) => (anchors.push(b), "blob:x"), revokeObjectURL() {} },
    document: { body: { appendChild() {} }, createElement: () => ({ click() { anchors.push(this.download); }, remove() {} }) } });
  const file = SF.write({ g: fixture("garage-v1.json") }).file;
  const r = plain(await vm.runInContext("SaveFile", ctx).download(file, "a.json"));
  assert.deepEqual(r, { ok: true, name: "a.json" });
  assert.equal(await anchors[0].text(), JSON.stringify(file, null, SF.SAVE_INDENT));
  assert.equal(anchors[1], "a.json");
  const err = new Error("Share canceled");
  ctx.NativeDownload = { viable: () => true, saveBlob: async () => { throw err; } };
  ctx.document.createElement = () => assert.fail("a native failure must not fall back to an anchor");
  await assert.rejects(vm.runInContext("SaveFile", ctx).download(file, "b.json"), (e) => e === err);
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

test("write (#11280 H4): a newer build's backup slot keeps its setup sheets as careerSetup rows", () => {
  const SF = boot();
  const w = SF.write({ career: { format: "apex26-career-backup-v1", slots: [{ flavour: "driver", i: 0, data: { v: 99 }, setups: { haas: { seed: 1 } } }] } });
  const data = plain(w.file.sections.career.data);
  assert.deepEqual(data["career.driver.0"], { v: 99 });
  assert.deepEqual(data["careerSetup.driver.0.haas"], { seed: 1 });
  assert.equal(w.file.skipped, undefined, "nothing dropped at save");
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

// THE PIN (#6602 phase 10 Done-when; #8404 retired the last two legacy writers): only SaveFile.write builds a save
// file and only SaveFile.download saves it. A js/ file that both names a save format and holds a download sink is a
// writer; save-file.js is the one left.
const WRITERS = Object.freeze(["js/career/save-file.js"]);
test("pin: only SaveFile.write builds a save file and SaveFile.download saves it", () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = d + "/" + e.name;
    if (e.isDirectory()) { if (!/^js\/(vendor|three)/.test(p)) walk(p); } else if (p.endsWith(".js")) files.push(p);
  } };
  walk("js");
  const SAVE_FORMAT = /apex26-(settings|garage|career|career-backup|recovery)-v1|apex26-save\b/;
  const SINK = /saveBlob\(|saveLink\(|\.download\s*=/;
  const writers = files.filter((f) => { const s = read(f); return SAVE_FORMAT.test(s) && SINK.test(s); }).sort();
  assert.deepEqual(writers, WRITERS);
  const built = files.filter((f) => f !== "js/career/save-file.js" && /format:\s*"apex26-save"/.test(read(f)));
  assert.deepEqual(built, [], "no file but save-file.js builds the envelope");
  const body = read("js/ui/settings-export-body.js");
  const dl = body.slice(body.indexOf("async function download("), body.indexOf("function settingsScope("));
  assert.match(dl, /SaveFile\.saveable\(obj\)/, "every SAVES & DATA button's download goes through SaveFile.write");
  assert.doesNotMatch(dl, /JSON\.stringify\(obj\b/, "no collector file is downloaded as-is");
  assert.match(dl, /SaveFile\.download\(w\.file/, "the body saves through the one sink");
  const backup = read("js/career/career-backup.js"), exp = backup.slice(backup.indexOf("async function exportAll("), backup.indexOf("function validate("));
  assert.match(exp, /SaveFile\.write\(\{ career: envelope \}/, "CAREER MODES EXPORT writes through SaveFile.write");
  assert.match(exp, /SaveFile\.download\(w\.file/, "and saves through its sink");
  const sel = read("js/ui/select-screen.js"), rec = sel.slice(sel.indexOf("const exportRecovery ="), sel.indexOf('if ($("save-retry"))'));
  assert.match(rec, /SaveFile\.exportRecovery\(G\.season,/, "the recovery export is SaveFile's");
  const sf = read("js/career/save-file.js"), own = sf.slice(sf.indexOf("async function exportRecovery("), sf.indexOf("function settingsView("));
  assert.match(own, /= write\([\s\S]*kind: "recovery"[\s\S]*await download\(w\.file/, "written and saved through the one writer and sink");
});

// #12466 B5: the career door re-wraps and migrates the section, then CareerBackup.validate holds it to the
// same 5 MiB. A ~4.99 MB section that read() accepted was refused too-large on apply; read() now refuses it
// up front (the end-to-end boundary through applyDoor lives in save-file-golden.test.mjs).
test("read: a ~4.99 MB career section is refused up front, never accepted then refused on apply", () => {
  const SF = boot();
  const CAREER_FILE_CAP = SF.FILE_CAP["apex26-career-v1"];
  assert.ok(SF.SECTION_CAP.career < CAREER_FILE_CAP, "the section cap keeps headroom below CareerBackup.MAX_BYTES");
  const career = fixture("career-v1.json");
  const pad = (bytes) => { const f = plain(career); f.careers["career.driver.1"].notes = ""; f.careers["career.driver.1"].notes = "n".repeat(bytes - new Blob([JSON.stringify(f.careers)]).size); return f; };
  const near = pad(Math.floor(4.99 * 1024 * 1024));   // 4.99 MiB: under the 5 MiB file cap, over the section cap
  const env = { format: SF.FORMAT, v: SF.V, sections: { career: { v: career.careers["career.driver.0"].v, data: near.careers } } };
  assert.ok(new Blob([JSON.stringify(env.sections.career.data)]).size <= CAREER_FILE_CAP);
  const r = plain(SF.read(env));
  assert.equal(r.sections.career, undefined, "envelope: the section is left out");
  assert.deepEqual(r.skipped, [{ section: "career", key: null, reason: "too-large" }]);
  const legacy = plain(SF.read(near));
  assert.equal(legacy.ok, true);
  assert.equal(legacy.sections.career, undefined, "legacy career-v1: the section is left out too");
  assert.deepEqual(legacy.skipped, [{ section: "career", key: null, reason: "too-large" }]);
  // The writer holds the same cap: never save what the door would refuse.
  assert.deepEqual(plain(SF.write({ career: near })), { ok: false, reason: "nothing-to-save", skipped: [{ section: "career", key: null, reason: "too-large" }] });
  // Under the section cap it reads as before.
  assert.ok(plain(SF.read(pad(SF.SECTION_CAP.career - 4096))).sections.career);
});
