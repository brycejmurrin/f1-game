// sw-stamped.mjs — read sw.js's STAMPED_LAZY block (the lazy files its install stamp keys).
// @doc Parse sw.js's `const STAMPED_LAZY = [...]` JSON block, LF or CRLF line endings; throws when it is missing.
//
// WHY. bump-cache matched `\n` only, so a CRLF checkout (the weekly Windows desktop pack-smoke, autocrlf on
// windows-latest) found no block and failed "sw.js: no STAMPED_LAZY block to key" from 2026-12-15.

/** The STAMPED_LAZY entries (strings) of an sw.js source text. */
export function stampedLazyEntries(swText) {
  const m = String(swText).match(/\r?\nconst STAMPED_LAZY = (\[\r?\n[^\]]*\r?\n\]);/);
  if (!m) throw new Error("sw.js: no STAMPED_LAZY block to key");
  return JSON.parse(m[1]);
}
