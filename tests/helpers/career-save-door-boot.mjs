/** Minimal VM boot: SaveFile.applyDoor("career") + Career.load (store migrate path). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { i18nStub } from "./i18n-stub.mjs";
import { absSrc } from "./abs-src.mjs";
import { ROOT } from "./root.mjs";

const FILES = [
  "js/core/mat4.js",
  "js/data/settings-defaults.js",
  "js/data/teams.js",
  "js/core/hash32.js",
  "js/data/driver-ratings.js",
  "js/physics/consts.js",
  "js/car/parts.js",
  "js/career/save-migrate.js",
  "js/core/store.js",
  "js/career/career-planning.js",
  "js/career/career-market.js",
  "js/career/career.js",
  "js/input/controller-profiles.js",
  "js/input/steer-tuning.js",
  "js/input/pedal-travel.js",
  "js/ui/dock-layout.js",
  "js/car/custom-liveries.js",
  "js/ui/title-layout.js",
  "js/ui/screen-looks.js",
  "js/ui/appearance-studio-ui.js",
  "js/ui/appearance-studio.js",
  "js/ui/progress-backup.js",
  "js/career/career-backup-merge.js",
  "js/career/career-backup.js",
  "js/ui/settings-export.js",
  "js/career/save-file.js",
  "js/ui/settings-export-body.js",
];

export async function bootCareerSaveDoor() {
  const disk = new Map();
  const ctx = vm.createContext({
    I18n: i18nStub(),
    Math, JSON, Object, Array, String, Number, Date, Set, Map, Promise, isNaN, isFinite, parseInt, parseFloat, console, queueMicrotask, Blob,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    navigator: { userAgent: "test", locks: { request(_n, _o, cb) { return Promise.resolve(cb({ name: "career" })); } } },
    localStorage: {
      get length() { return disk.size; },
      key(i) { return [...disk.keys()][i] ?? null; },
      getItem(k) { return disk.has(k) ? disk.get(k) : null; },
      setItem(k, v) { disk.set(k, String(v)); },
      removeItem(k) { disk.delete(k); },
    },
    Tracks: { LIST: [{ id: "monza" }], SEASON: [{ id: "monza" }], seasonIndex: () => 0 },
  });
  ctx.window = ctx;
  for (const f of FILES) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext("GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;", ctx);
  await vm.runInContext("GameStore.store.careerWriter.ready", ctx);
  return {
    disk,
    ctx,
    Career: vm.runInContext("Career", ctx),
    SaveFile: vm.runInContext("SaveFile", ctx),
    SaveMigrate: vm.runInContext("SaveMigrate", ctx),
    async loadCareerFile(file) {
      ctx.__careerFile = JSON.parse(JSON.stringify(file));
      const door = await vm.runInContext("SaveFile.applyDoor('career', __careerFile)", ctx);
      if (!door?.ok) return { door, loaded: null, data: null };
      const loaded = vm.runInContext("Career.load()", ctx);
      return { door, loaded, data: vm.runInContext("Career.data()", ctx) };
    },
  };
}