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
import { ROOT } from "../helpers/root.mjs";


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

// #15641: one computed-style read per hold, never past it.
test("holdInsets reuses one read per root until dropInsets or the end, with each caller's own fallback", () => {
  let reads = 0, sal = "47px";
  const Dom = domWith(() => { reads++; return { getPropertyValue: (n) => (n === "--sal" ? sal : "env(x)") }; });
  const root = {};
  const out = Dom.holdInsets(() => {
    assert.equal(Dom.safeInsets(root).l, 47);
    sal = "59px";
    assert.equal(Dom.safeInsets(root).l, 47, "held");
    assert.ok(Number.isNaN(Dom.safeInsets(root, NaN).r), "NaN fallback on a held read");
    assert.equal(Dom.safeInsets(root).r, 0, "and 0 for the next caller");
    assert.equal(reads, 1);
    Dom.dropInsets();
    assert.equal(Dom.safeInsets(root).l, 59, "a drop reads again");
    Dom.safeInsets({});
    assert.equal(reads, 3, "another root is its own read");
    return "ret";
  });
  assert.equal(out, "ret");
  sal = "0px";
  assert.equal(Dom.safeInsets(root).l, 0, "nothing is held after the pass: a notch swap is seen");
  assert.throws(() => Dom.holdInsets(() => { Dom.safeInsets(root); throw new Error("fit"); }));
  sal = "12px";
  assert.equal(Dom.safeInsets(root).l, 12, "a throwing pass releases the hold");
});
