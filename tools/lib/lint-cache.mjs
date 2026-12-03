// @ts-check
/**
 * @doc Content-sha-keyed disk cache of per-file linter results, shared by the tree linters (#7917 m2, #8021).
 *
 * vm-filename-lint, wait-polling-lint and assert-audit each parsed the whole tree with espree on every call, from
 * ratchets.mjs, from their own unit tests and from the commit hook: one parse of tests/unit is ~7.5 s. A shared
 * in-memory AST cache is not an option (all of tests/unit's ASTs hold ~1.3 GB of heap), so this caches each
 * linter's RESULT for one file, keyed by sha256 of (namespace, version, file name, source). `version` must change
 * whenever the result could: callers pass `linterVersion(import.meta.url)` (their own source plus espree's version).
 * Results must be plain JSON (each caller's test pins that). Same layout and switches as tools/lib/vm-script-cache.cjs:
 *   APEX_LINT_CACHE=0       compute every time, read and write nothing
 *   APEX_LINT_CACHE=<dir>   cache root (default artifacts/.lintcache)
 * A cache that cannot be read or written is a miss, never an error.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as espree from "espree";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(String(p)).update("\0");
  return h.digest("hex");
};

/** A linter's cache version: its own source text and the espree version that parses for it. */
export function linterVersion(metaUrl) {
  return sha("lint-cache-v1", espree.version, fs.readFileSync(fileURLToPath(metaUrl), "utf8")).slice(0, 16);
}

/** The cache root, or null when caching is off. */
export function cacheRoot(env = process.env) {
  if (env.APEX_LINT_CACHE === "0") return null;
  return env.APEX_LINT_CACHE || path.join(ROOT, "artifacts", ".lintcache");
}

/**
 * `compute()`'s result for this (namespace, version, file, src), from disk when an earlier call stored it.
 * @template T
 * @param {{ namespace: string, version: string, file: string, src: string, root?: string | null }} key
 * @param {() => T} compute
 * @returns {T}
 */
export function cachedResult({ namespace, version, file, src, root = cacheRoot() }, compute) {
  if (!root) return compute();
  const at = path.join(root, namespace, `${sha(version, file, src)}.json`);
  try { return JSON.parse(fs.readFileSync(at, "utf8")); } catch { /* a miss */ }
  const out = compute();
  try {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    const tmp = `${at}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, at);
  } catch { /* unwritable: the result is still right */ }
  return out;
}
