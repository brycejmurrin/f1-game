// safe-insets-reader — one reader for the --sal/--sar/--sat/--sab safe-area insets (#7900, umbrella #8025).
// Dom.safeInsets(root, fallback) is the only place js/ parses them; this pins its contract and
// guards the tree against a new hand parse.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { loadDom } from "../helpers/dom-vm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function domWith(gcs) {
  const ctx = vm.createContext({ document: { documentElement: { id: "root" } } });
  if (gcs) ctx.getComputedStyle = gcs;
  loadDom(ctx);
  return vm.runInContext("Dom", ctx);
}
const styleOf = (vals) => () => ({ getPropertyValue: (n) => (n in vals ? vals[n] : "") });

test("reads the four tokens in px from the page root by default", () => {
  let seen = null;
  const Dom = domWith((el) => { seen = el; return styleOf({ "--sal": "47px", "--sar": " 12.5px", "--sat": "0px", "--sab": "21px" })(); });
  assert.deepEqual({ ...Dom.safeInsets() }, { l: 47, r: 12.5, t: 0, b: 21 });
  assert.equal(seen.id, "root");
});

test("an unreadable token reads the fallback; NaN lets a caller tell unreadable from 0", () => {
  const Dom = domWith(styleOf({ "--sal": "env(safe-area-inset-left)", "--sar": "0px" }));
  assert.deepEqual({ ...Dom.safeInsets({}) }, { l: 0, r: 0, t: 0, b: 0 });
  const raw = Dom.safeInsets({}, NaN);
  assert.ok(Number.isNaN(raw.l) && Number.isNaN(raw.t));
  assert.equal(raw.r, 0);
});

test("no getComputedStyle, or one that throws (detached root), reads the fallback", () => {
  assert.deepEqual({ ...domWith(null).safeInsets({}) }, { l: 0, r: 0, t: 0, b: 0 });
  const Dom = domWith(() => { throw new Error("detached"); });
  assert.deepEqual({ ...Dom.safeInsets({}, 3) }, { l: 3, r: 3, t: 3, b: 3 });
});

test("no clamp: a negative token passes through (callers clamp)", () => {
  assert.equal(domWith(styleOf({ "--sab": "-4px" })).safeInsets({}).b, -4);
});

// js/ui/dom.js is the reader. screen-placement.js also ships into overlay.html and
// controller.html, which load no dom.js, so its safeBox() keeps its own one-line read.
const EXEMPT = new Set(["js/ui/dom.js", "js/ui/screen-placement.js"]);

test("source guard: no js/ file parses a --sa* token outside js/ui/dom.js", () => {
  const hits = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== "vendor") walk(rel); continue; }
      if (!ent.name.endsWith(".js") || EXEMPT.has(rel.split(path.sep).join("/"))) continue;
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      text.split("\n").forEach((line, i) => {
        if (/getPropertyValue\(\s*["']--sa[ltrb]["']|parseFloat\([^)]*--sa[ltrb]|inset\(\s*["']--sa[ltrb]["']/.test(line)) hits.push(`${rel}:${i + 1}`);
      });
    }
  };
  walk("js");
  assert.deepEqual(hits, [], "parse --sal/--sar/--sat/--sab with Dom.safeInsets(root)");
});
