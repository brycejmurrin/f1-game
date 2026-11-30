// Page closure (#7405 member 1, phase 1 of #7401): every root page that loads js/ files must load a
// provider for each global its scripts read at evaluation time, EARLIER in that page's execution order
// (plain scripts in document order, then `defer` scripts in document order). #7284 shipped overlay.html
// and controller.html without ui-shape.js; only a name-specific test existed. This one is generic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { scanSource, scanRepo } from "../../tools/check/scan-globals.mjs";

const repo = scanRepo();
const moduleGlobals = new Set(repo.assignedBy.keys());
const cache = new Map();
const scanFile = (f) => {
  if (!cache.has(f)) cache.set(f, scanSource(readFileSync(f, "utf8"), f));
  return cache.get(f);
};

/** js/ script srcs of a page's HTML in execution order: plain (non-defer, non-module) first, then defer. */
export function pageScripts(html) {
  const plain = [], deferred = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) {
    const attrs = m[1];
    const src = /\bsrc="([^"?]+)/.exec(attrs);
    if (!src || /\btype="module"/.test(attrs) || /\basync\b/.test(attrs)) continue;
    const f = src[1].replace(/^\.?\//, "");
    if (!f.startsWith("js/")) continue;
    (/\bdefer\b/.test(attrs) ? deferred : plain).push(f);
  }
  return [...plain, ...deferred];
}

/** Violations: [file, name] where file eval-reads a module global no earlier script on the page assigns. */
export function closureViolations(order, scan = scanFile) {
  const out = [];
  const seen = new Set();
  for (const f of order) {
    const rec = scan(f);
    for (const nm of rec.evalReads) {
      if (!moduleGlobals.has(nm) || rec.assigns.has(nm) || seen.has(nm)) continue;
      out.push({ file: f, name: nm });
    }
    for (const nm of rec.assigns) seen.add(nm);
  }
  return out;
}

// Every tracked root page that loads classic js/ scripts (#7405: "each tracked root page"). bench.html loads
// none today; it joins on its first js/ tag. A typeof-guarded read (`typeof X === "undefined" ? null : X.y`)
// is the scanner's typeofReads, not an eval read, so no exemption list is needed.
const tracked = new Set(execFileSync("git", ["ls-files", "*.html"], { encoding: "utf8" }).split("\n"));
const PAGES = [...tracked].filter((p) => p && !p.includes("/") && pageScripts(readFileSync(p, "utf8")).length);

test("the page list covers every root page that ships js/ scripts", () => {
  const missing = ["index.html", "controller.html", "overlay.html", "cockpit-view.html"].filter((p) => !PAGES.includes(p));
  assert.deepEqual(missing, [], "a root page that ships js/ scripts fell out of the page list");
});

for (const page of PAGES) {
  test(`${page}: every eval-time global read has an earlier provider on the page`, () => {
    const order = pageScripts(readFileSync(page, "utf8"));
    assert.ok(order.length > 1, `${page}: no js/ scripts found`);
    for (const f of order) assert.ok(existsSync(f), `${page} loads missing ${f}`);
    assert.deepEqual(closureViolations(order).map((v) => `${v.file} reads ${v.name}`), [],
      `${page}: a script reads a global at load that no earlier script on this page provides (ReferenceError on that page)`);
  });
}

test("the UiShape page-load case (#7259/#7284): screen-placement.js needs ui-shape.js earlier", () => {
  for (const page of ["controller.html", "overlay.html"]) {
    const order = pageScripts(readFileSync(page, "utf8"));
    const shape = order.indexOf("js/ui/ui-shape.js"), reader = order.indexOf("js/ui/screen-placement.js");
    assert.ok(shape >= 0 && shape < reader, `${page}: ui-shape.js must load before screen-placement.js`);
  }
});

test("bites: removing ui-shape.js from the controller roster fails, naming UiShape and screen-placement.js", () => {
  const order = pageScripts(readFileSync("controller.html", "utf8")).filter((f) => f !== "js/ui/ui-shape.js");
  const v = closureViolations(order);
  assert.ok(v.some((x) => x.file === "js/ui/screen-placement.js" && x.name === "UiShape"), JSON.stringify(v));
});

test("scanner: a read in the arm a typeof test proves defined is typeof-guarded, not an eval read", () => {
  const guarded = [
    'const r = typeof X === "undefined" || typeof document === "undefined" ? null : X.routes;', // screen-regions.js
    'if (ok && typeof X !== "undefined") { const s = X.store; }',                              // touch-button-actions.js
    'const r = typeof X !== "undefined" && X.y;',
    'const r = !(typeof X === "undefined") ? X.y : 0;',
    'if (typeof X == "undefined") {} else X.y();',
  ];
  for (const src of guarded) {
    const rec = scanSource(src, "fixture.js");
    assert.ok(!rec.evalReads.has("X") && rec.typeofReads.has("X"), src);
  }
  const unguarded = [
    'const r = typeof X === "undefined" ? X.y : null;',   // the wrong arm
    'const r = typeof X !== "undefined" || X.y;',
    'const r = typeof Y !== "undefined" && X.y;',         // guards another name
    'if (typeof X === "undefined" && a) {} else X.y();',  // falsy && proves nothing
    'const r = X.y;',
  ];
  for (const src of unguarded) assert.ok(scanSource(src, "fixture.js").evalReads.has("X"), src);
});

test("bites: the screen-regions.js guard still fails the page when its provider-less read is unguarded", () => {
  const src = readFileSync("js/ui/screen-regions.js", "utf8");
  const bare = src.replace(/typeof SettingsNav === "undefined" \|\| /, "");
  assert.notEqual(bare, src, "screen-regions.js guard shape moved: update this case");
  const scan = (f) => (f === "js/ui/screen-regions.js" ? scanSource(bare, f) : scanFile(f));
  const v = closureViolations(pageScripts(readFileSync("overlay.html", "utf8")), scan);
  assert.ok(v.some((x) => x.file === "js/ui/screen-regions.js" && x.name === "SettingsNav"), JSON.stringify(v));
});
