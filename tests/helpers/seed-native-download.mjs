/* seed-native-download.mjs — put the real `NativeDownload` IIFE into a Node VM host.
 * The shell loads js/core/native-download.js before every module that saves a file. */
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";

const SRC = fs.readFileSync(new URL("../../js/core/native-download.js", import.meta.url), "utf8");

/** Evaluate js/core/native-download.js into an existing VM context; `over` replaces members:
 *  a fake native side, by default the one the harness already put there. A host that already loaded the real module is left alone. */
export function seedNativeDownload(ctx, over = ctx.NativeDownload) {
  if (typeof over?.safeName === "function") return ctx;
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/native-download.js") });
  if (over) ctx.NativeDownload = { ...ctx.NativeDownload, ...over };
  return ctx;
}
