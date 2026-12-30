#!/usr/bin/env node
// @doc Prints the GENERATED doc paths (`TARGET` of every gen-*.mjs), one per line; the hooks derive their block list from it.
// Full description: Prints the GENERATED doc paths (`TARGET` of every gen-*.mjs doc generator), one per line; the hooks derive their block list from it.
//
// The commit hook (.claude/hooks/bash-guard.sh) treats a commit as prose-only
// — and skips the ratchets and guards — when every staged path is docs, EXCEPT
// a generated doc, whose source is code. That exception list was four
// hard-coded names in the hook, so a fifth generator would have landed as
// "prose" and skipped the generated-docs guard. This prints the list from the
// generators themselves; the hook falls back to its own copy only when node
// cannot run.
//
//   node tools/gen/targets.mjs          # docs/ARCHITECTURE.md … one per line
//   node tools/gen/targets.mjs --json
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/targets.mjs") ? process.argv.slice(2) : [], "Usage: node tools/gen/targets.mjs [options]\nPrints the GENERATED doc paths (`TARGET` of every gen-*.mjs), one per line; the hooks derive their block list from it.\n--help prints this and exits 0.");
import fs from "node:fs";
import path from "node:path";
import { isMain } from "../lib/is-main.mjs";

/** The doc generators, in the order `npm run gen:docs` runs them. Each
 *  exports `TARGET`, the repo-relative file it writes. Not a doc: gen-quali-calib writes the CALIB
 *  block of js/race/quali-model.js, listed so the edit hook refuses a hand edit; so are gen-cursor-agents' cards. */
export const GENERATORS = [
  "./gen-tools-readme.mjs",
  "./gen-output-surface.mjs",
  "./gen-slider-doc.mjs",
  "./gen-hooks-table.mjs",
  "./gen-flags-table.mjs",
  "./gen-arch-table.mjs",
  "../docs/gen-agent-index.mjs",
  "./gen-quali-calib.mjs",
  "./gen-cursor-agents.mjs",
];

/** `tools/gen/gen-*.mjs` files that export a `.md` TARGET but are deliberately NOT in GENERATORS, each with its
 *  reason (#12435 M2; generated-docs.test.mjs holds every `.md` writer to one list or the other). */
export const NOT_LISTED = Object.freeze({
  // CHANGELOG.md is not regenerable: `--fold` moves docs/changelog.d fragments into it and DELETES them, so no
  // source remains to rebuild it from and its `--check` validates fragments, not the committed file. Listing it
  // would also make protect-files refuse a hand edit of CHANGELOG.md and the commit hook treat a fold as code.
  "./gen-changelog.mjs": "folded from consumed fragments (changelog-fold.yml), not regenerated from a source",
});

/** A generator's TARGET/TARGETS read from its source text, or null when it is computed (#13690: importing all 8
 *  ran their top-level imports, 0.7–1.2 s per commit; protect-files.py reads the same constants statically).
 *  Accepts a string literal, or a same-file `const NAME = "…"` by name; anything else returns null. */
export function staticTargets(src) {
  const consts = new Map([...src.matchAll(/^(?:export )?const ([A-Za-z_$][\w$]*)\s*=\s*"([^"\\]+)";/gm)].map((m) => [m[1], m[2]]));
  const el = (t) => { t = t.trim(); const q = /^"([^"\\]+)"$/.exec(t); return q ? q[1] : consts.get(t) ?? null; };
  const many = /^export const TARGETS\s*=\s*\[([^\]]*)\];/m.exec(src);
  if (many) {
    const listed = many[1].split(",").filter((t) => t.trim()).map(el);
    return listed.length && listed.every((t) => t !== null) ? listed : null;
  }
  const one = /^export const TARGET\s*=\s*([^;\n]+);/m.exec(src);
  const t = one ? el(one[1]) : null;
  return t === null ? null : [t];
}

export async function targets() {
  const out = [];
  for (const g of GENERATORS) {
    let listed = null;
    try { listed = staticTargets(fs.readFileSync(new URL(g, import.meta.url), "utf8")); } catch (_) { /* fall back to the import */ }
    if (!listed) {
      const m = await import(g);
      listed = Array.isArray(m.TARGETS) ? m.TARGETS : [m.TARGET];
    }
    if (!listed.length || listed.some((t) => typeof t !== "string")) throw new Error(`${g} exports no TARGET string`);
    out.push(...listed);
  }
  return out;
}

/** The import form `targets()` must equal (generated-docs.test.mjs). */
export async function importedTargets() {
  const out = [];
  for (const g of GENERATORS) {
    const m = await import(g);
    out.push(...(Array.isArray(m.TARGETS) ? m.TARGETS : [m.TARGET]));
  }
  return out;
}

if (isMain(import.meta.url)) {
  const t = await targets();
  if (process.argv.includes("--json")) console.log(JSON.stringify(t));
  else for (const x of t) console.log(x);
}
