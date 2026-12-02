// is-main.mjs — "was this module started as the script?" for an ESM tool: `if (isMain(import.meta.url)) main();`
// @doc One entry-point test for tools/: argv[1] and the module resolve to the same real file (symlinks followed).
import fs from "node:fs";
import { argv } from "node:process"; // the named import keeps tools-help-ratchet from reading this lib as a CLI
import { fileURLToPath } from "node:url";

/** True when `metaUrl` (a module's `import.meta.url`) is the file node was launched with. A missing argv[1], a
 *  `-e`/REPL run or an unreadable path is false, never a throw. */
export function isMain(metaUrl, argv1 = argv[1]) {
  if (!argv1) return false;
  try { return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(metaUrl)); }
  catch { return false; }
}
