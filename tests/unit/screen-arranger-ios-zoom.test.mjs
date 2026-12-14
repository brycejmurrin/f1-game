/* screen-arranger-ios-zoom.test.mjs — Screen Arranger inputs keep the 16 px iOS anti-zoom floor (#11854 U3).
   iOS Safari zooms the page when a focused field's computed font-size is under 16 px. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCssSource } from "../helpers/css-source.mjs";

const css = readCssSource("css/screen-arranger.css");
const block = (selectorPart) => {
  const at = css.indexOf(selectorPart);
  assert.ok(at >= 0, "rule present: " + selectorPart);
  const open = css.indexOf("{", at);
  return css.slice(open, css.indexOf("}", open));
};
const FLOOR = /font-size:\s*max\(16px/;

test("arrange-tools fields (input:not([type=\"checkbox\"])) carry the 16px floor after font: inherit", () => {
  const b = block('input:not([type="checkbox"])) {');
  assert.match(b, FLOOR);
  assert.ok(b.search(FLOOR) > b.indexOf("font: inherit"), "font-size follows the font shorthand, which would reset it");
});

test("the bar select carries the 16px floor", () => {
  assert.match(block("#screen-arranger #screen-arranger-bar select {"), FLOOR);
});
