/* seed-save-migrate.mjs — put the real `SaveMigrate` IIFE into a Node VM host.
 *
 * js/core/store.js delegates career/season migration to SaveMigrate at eval.
 * Unit harnesses that load store.js without the shell must run this first
 * (after Teams when remapPoints will run).
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "./abs-src.mjs";
import { seedNativeDownload } from "./seed-native-download.mjs";

const SAVE_MIGRATE_JS = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/career/save-migrate.js"),
  "utf8",
);

const SAVE_MIGRATE_EVAL = SAVE_MIGRATE_JS.replace(/^const\b/gm, "var");

/** Evaluate js/career/save-migrate.js into an existing VM context. */
export function seedSaveMigrate(ctx) {
  vm.runInContext(SAVE_MIGRATE_EVAL, ctx, { filename: absSrc("js/career/save-migrate.js") });
  return ctx;
}

/** Install SaveMigrate on globalThis for eval() harnesses. */
export function seedSaveMigrateGlobal() {
  if (globalThis.SaveMigrate) return globalThis.SaveMigrate;
  vm.runInThisContext(SAVE_MIGRATE_EVAL + "\nglobalThis.SaveMigrate = SaveMigrate;", { filename: absSrc("js/career/save-migrate.js") });
  return globalThis.SaveMigrate;
}

const MAT4_EVAL = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/core/mat4.js"),
  "utf8",
).replace(/^const\b/gm, "var");
const SAVE_FILE_EVAL = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/career/save-file.js"),
  "utf8",
).replace(/^const\b/gm, "var");

const SAVE_FILE_UI_EVAL = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/ui/save-file-ui.js"),
  "utf8",
).replace(/^const\b/gm, "var");

/** Evaluate js/career/save-file.js (LAZY_SAVES_DATA; applySettings calls SaveFile.migrate, #7933 m1) into a VM
 *  context with its LOAD FILE button (js/ui/save-file-ui.js), seeding M4 (isObj) and SaveMigrate first when the host has none, as the page has them. */
export function seedSaveFile(ctx) {
  if (vm.runInContext("typeof M4", ctx) === "undefined") vm.runInContext(MAT4_EVAL, ctx, { filename: absSrc("js/core/mat4.js") });
  if (vm.runInContext("typeof SaveMigrate", ctx) === "undefined") seedSaveMigrate(ctx);
  seedNativeDownload(ctx);   // SaveFile.download saves through it; a harness's fake native side stays
  vm.runInContext(SAVE_FILE_EVAL, ctx, { filename: absSrc("js/career/save-file.js") });
  vm.runInContext(SAVE_FILE_UI_EVAL, ctx, { filename: absSrc("js/ui/save-file-ui.js") });   // the body's LOAD FILE (#7933 m4)
  return ctx;
}
