// dom-one-of.test.mjs — Dom.oneOf(), the one [[id, label]] guard (#7923 m15).
// a11y-opts, appearance-opts and captions each carried the same local copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/dom.js"), "utf8");

function load() {
  const ctx = vm.createContext({});
  vm.runInContext(SRC + "\n;globalThis.Dom = Dom;", ctx, { filename: absSrc("js/ui/dom.js") });
  return ctx.Dom;
}

const FOCUS = [["standard", "STANDARD"], ["high", "HIGH"]];

test("Dom.oneOf: null, unknown and a listed value", () => {
  const oneOf = load().oneOf;
  // [value, fallback, want] — null and undefined miss; a label is not an id;
  // a listed id comes back as that id string.
  const table = [
    [null, "high", "high"],
    [undefined, "high", "high"],
    ["nope", "high", "high"],
    ["HIGH", "standard", "standard"],
    ["high", "standard", "high"],
    ["standard", "high", "standard"],
  ];
  for (const [v, fallback, want] of table) {
    assert.equal(oneOf(v, FOCUS, fallback), want, `oneOf(${JSON.stringify(v)})`);
  }
});

test("Dom.oneOf is the only function oneOf, and the three callers use it", () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "vendor") walk(p); continue; }
      if (!e.name.endsWith(".js")) continue;
      const rel = path.relative(ROOT, p).split(path.sep).join("/");
      if (/function oneOf\(/.test(fs.readFileSync(p, "utf8"))) hits.push(rel);
    }
  };
  walk(path.join(ROOT, "js"));
  assert.deepEqual(hits, ["js/ui/dom.js"]);
  for (const rel of ["js/ui/a11y-opts.js", "js/ui/appearance-opts.js", "js/ui/captions.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(src, /Dom\.oneOf\(/, rel);
    assert.doesNotMatch(src, /function oneOf\(/, rel);
  }
});
