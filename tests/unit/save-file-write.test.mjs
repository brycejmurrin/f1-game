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
