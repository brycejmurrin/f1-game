// dom-paint-fold.test.mjs — Dom.paintFold escapes & as well as < > " (#9480).
// Unescaped, an entity-like label ("&amp;") was decoded by innerHTML and showed "&".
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

test("paintFold escapes & < > \" in keys and labels", () => {
  const target = { innerHTML: "" };
  load().paintFold(target, [["a&b", "&amp;"], ["t", '<b>"x"</b>']]);
  assert.match(target.innerHTML, /data-fold="a&#38;b">&#38;amp;<\/span>/);
  assert.match(target.innerHTML, />&#60;b&#62;&#34;x&#34;&#60;\/b&#62;<\/span>$/);
  assert.ok(!/&amp;/.test(target.innerHTML.replace(/&#38;amp;/g, "")), "no raw entity left to decode");
});
