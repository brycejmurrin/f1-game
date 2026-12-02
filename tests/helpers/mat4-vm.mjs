// @doc Load js/core/mat4.js (M4 / V3: the shared scalar helpers, the M4.isNight / isWet session predicates and M4.isObj) into a vm sandbox, contextifying a plain object first; ensureM4 is the idempotent form.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "./abs-src.mjs";

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/core/mat4.js");
const SRC = fs.readFileSync(FILE, "utf8");

/** `withM4(sb)` → the contextified `sb` with M4 and V3 defined, before the modules that read them run. */
export function withM4(sb) {
  const ctx = vm.isContext(sb) ? sb : vm.createContext(sb);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/mat4.js") });
  return ctx;
}

/** `ensureM4(sb)` → `withM4(sb)` unless M4 is already bound there (a second mat4.js eval would redeclare `const M4`).
 * For loaders of the files that bind `M4.isObj` at eval (#7878): teams, settings-export, career-backup, …. */
export function ensureM4(sb) {
  const ctx = vm.isContext(sb) ? sb : vm.createContext(sb);
  return vm.runInContext("typeof M4", ctx) === "undefined" ? withM4(ctx) : ctx;
}
