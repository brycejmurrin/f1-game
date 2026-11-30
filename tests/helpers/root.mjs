// @doc The repo root and a repo-relative text reader for tests: one owner instead of a `const ROOT =` per file (#7404 row 4).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute repo root, no trailing slash (path.join it; never `ROOT + "rel"`). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `read("AGENTS.md")` → that file's text (utf8). An absolute path passes through. */
export const read = (rel) => fs.readFileSync(path.isAbsolute(rel) ? rel : path.join(ROOT, rel), "utf8");
