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
// Exactly max(16px, 1em): never divided by --ui-scale (the editor is unscaled, so 16px / 0.7 made
// 23px controls and wrapped the compact bar past its 10% budget, train #12099); buttons carry no
// floor (iOS never zooms them) and the spec's panel-area budget guards that.
const FLOOR = /font-size:\s*max\(16px,\s*1em\)/;

test("arrange-tools fields (select, input:not([type=\"checkbox\"])) carry the 16px floor after the shared font: inherit", () => {
  const field = '#screen-arranger .arrange-tools :is(select, input:not([type="checkbox"])) {';
  assert.match(block(field), FLOOR);
  const after = css.lastIndexOf(field) - css.lastIndexOf("font: inherit");
  assert.ok(after > 0, "the floor follows the font shorthand, which would reset it");
});

test("the bar select carries the 16px floor", () => {
  assert.match(block("#screen-arranger #screen-arranger-bar select {"), FLOOR);
});
