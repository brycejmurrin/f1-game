/* game-modes-vm.mjs — GameModes (#9562) for harnesses that load one of its callers by hand.
 * GameModes is the one G.flow / G.session writer; it lives in the eager js/race/session-entry.js, so in the
 * game every caller finds it. A vm harness that loads a caller without that file gets "GameModes is not
 * defined": ensureGameModes(ctx) loads it once into a vm context, gameModesGlobal() installs it on
 * globalThis for harnesses that eval a caller in this realm (the ghost-share.test.mjs precedent). */
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "./abs-src.mjs";

const FILE = "js/race/session-entry.js";
export const GAME_MODES_SOURCE = fs.readFileSync(absSrc(FILE), "utf8");

/** Load session-entry.js into a vm context unless GameModes is already there; returns the context. */
export function ensureGameModes(ctx) {
  if (!vm.isContext(ctx)) vm.createContext(ctx);   // a plain runInNewContext sandbox: contextify it in place
  if (vm.runInContext("typeof GameModes", ctx) === "undefined") vm.runInContext(GAME_MODES_SOURCE, ctx, { filename: absSrc(FILE) });
  return ctx;
}

/** Install GameModes on globalThis (idempotent). Its openPicker reads the realm's Screens at call time. */
export function gameModesGlobal() {
  if (globalThis.GameModes) return globalThis.GameModes;
  const ctx = vm.createContext({ get Screens() { return globalThis.Screens; } });
  ensureGameModes(ctx);
  globalThis.GameModes = ctx.GameModes;
  return ctx.GameModes;
}
