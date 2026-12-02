/* #7903 m2 (from #7884 m3, #7497 T decision A): the same selector + property + condition declared `!important` in two
   different cascade layers. Layer order is reversed for !important, so the pair is a silent winner-swap: which one wins
   is decided by the layer list in tokens.css, not by what the author of either rule reads. Today's hits are allowlisted
   by key; a NEW pair fails and must be merged into one layer or allowlisted here with a reason. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules } from "../helpers/css-rules.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CSS = path.join(ROOT, "css");

export function scan() {
  const seen = new Map();
  for (const f of fs.readdirSync(CSS).filter((n) => n.endsWith(".css")).sort()) {
    for (const r of cssRules(fs.readFileSync(path.join(CSS, f), "utf8"))) {
      const layer = (r.context.find((c) => c.startsWith("@layer")) || "unlayered").replace(/^@layer\s*/, "");
      const cond = r.context.filter((c) => !c.startsWith("@layer")).join(" > ");
      for (const [prop, value] of r.decls) {
        if (!/!important\s*$/.test(value)) continue;
        const key = `${cond ? cond + " :: " : ""}${r.selector} { ${prop} }`;
        if (!seen.has(key)) seen.set(key, new Map());
        const m = seen.get(key);
        if (!m.has(layer)) m.set(layer, f);
      }
    }
  }
  return [...seen].filter(([, m]) => m.size > 1).map(([k, m]) => `${k}  [${[...m].map(([l, f]) => `${l}:${f}`).join(", ")}]`).sort();
}

/* Today's hits (2026-12-02). Do not add to this list to get green: merge the two rules into one layer. */
const ALLOW = new Set([]);

test("no selector+property is !important in two cascade layers (allowlist = today's hits)", () => {
  const hits = scan();
  const fresh = hits.filter((h) => !ALLOW.has(h.replace(/ {2}\[.*$/, "")));
  assert.deepEqual(fresh, [], "new cross-layer !important pair(s)");
});
