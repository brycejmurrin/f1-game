// walk-source.mjs — the one recursive directory walk for tools/: absolute file paths under a directory.
// @doc `walkSource(dir, { match, skip })`: files depth-first in readdir order; replaces the copied walkJs/walkDir loops.
import fs from "node:fs";
import path from "node:path";

/** Files under `dir`, as `path.join(dir, …)` paths, depth first in `readdirSync` order (what the copied loops gave).
 *  `match(name, abs)` picks files (default: all); `skip(name, abs)` prunes a file or a whole directory before it is read.
 *  A symlink is followed (statSync), so a linked directory is walked like a real one. */
export function walkSource(dir, { match = () => true, skip = () => false } = {}, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (skip(name, abs)) continue;
    if (fs.statSync(abs).isDirectory()) walkSource(abs, { match, skip }, out);
    else if (match(name, abs)) out.push(abs);
  }
  return out;
}
