/* #10905 — the portrait flyby Track Card splits LENGTH, TURNS and WEATHER.
 *
 * On a narrow or compact card the fact cell is `overflow-wrap: anywhere` so a
 * long title or value cannot spill out. That wrap inherits onto the label
 * (`dt`), and at a 31px content width the fixed words break mid-word. The
 * label must stay one word: the column is at least as wide as the longest
 * label, and when the row is narrower than that the label scales down from
 * the type floor instead of breaking. Widths are Titillium Web 400 (the UI
 * face, css/tokens.css --font-ui) at --ls-3 (0.06em), measured from the
 * shipped woff2: WEATHER 4.765em, FOLLOWING 5.708em (the longest `dt` key
 * loading-card.js paints, including a mid-race card).
 *
 * Run: node --test tests/unit/loading-card-wrap-10905.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules } from "../helpers/css-rules.mjs";

const NARROW = 'body:is([data-width="narrow"], [data-density="compact"])';
/* Longest fixed label, and the one the portrait card was splitting. */
const FOLLOWING_EM = 5.708;
const WEATHER_EM = 4.765;
const FS_MICRO_PX = 14;
const NARROW_CELL_PX = 31;

const rules = () => cssRules(readCssSource("css/loading.css"));

function one(list, sel) {
  const hits = list.filter((r) => r.selector === sel);
  assert.equal(hits.length, 1, `expected one rule ${sel}, found ${hits.length}`);
  return hits[0].decls;
}

/** The em floor inside `minmax(min(100%, <n>em), 1fr)`, or null. */
function columnEm(cols) {
  const m = /minmax\(min\(100%, ([0-9.]+)em\), 1fr\)/.exec(cols || "");
  return m ? Number(m[1]) : null;
}

/** The `100cqi / <n>` divisor on the label's font-size, or null. */
function shrinkDivisor(fontSize) {
  const m = /calc\(100cqi \/ ([0-9.]+)\)/.exec(fontSize || "");
  return m ? Number(m[1]) : null;
}

test("a long title or value still breaks anywhere on a narrow card (#10905)", () => {
  const decls = one(rules(), `${NARROW} :is(#ld-title, #ld-meta > div)`);
  assert.equal(decls.get("overflow-wrap"), "anywhere");
  assert.equal(decls.get("min-width"), "0");
  const ddNormal = rules().filter((r) => /#ld-meta dd/.test(r.selector) && r.decls.get("overflow-wrap") === "normal");
  assert.equal(ddNormal.length, 0, "a value (dd) keeps the cell's anywhere wrap");
});

test("fact labels do not inherit overflow-wrap anywhere (#10905)", () => {
  const decls = one(rules(), `${NARROW} #ld-meta dt`);
  assert.equal(decls.get("overflow-wrap"), "normal");
  assert.equal(decls.get("word-break"), "normal");
  assert.equal(decls.get("hyphens"), "none");
  assert.equal(decls.get("white-space"), "nowrap");
  assert.equal(decls.get("letter-spacing"), "var(--ls-3)", "the em widths below include this tracking");
});

test("a narrow column fits the longest label, or becomes one column (#10905)", () => {
  const cols = one(rules(), `${NARROW} #ld-meta`).get("grid-template-columns");
  const floor = columnEm(cols);
  assert.ok(floor >= FOLLOWING_EM, `column floor ${floor}em is under FOLLOWING ${FOLLOWING_EM}em (${cols})`);
  assert.ok(floor >= WEATHER_EM, `column floor ${floor}em is under WEATHER ${WEATHER_EM}em`);
  assert.equal(cols, `repeat(auto-fit, minmax(min(100%, ${floor}em), 1fr))`, "min(100%, …) is the one-column fallback");
});

test("a label scales down from the type floor when the row is narrower than the word (#10905)", () => {
  const meta = one(rules(), `${NARROW} #ld-meta`);
  assert.equal(meta.get("container-type"), "inline-size", "cqi is the fact row, which is the one column when the card is this narrow");
  const fontSize = one(rules(), `${NARROW} #ld-meta dt`).get("font-size");
  const divisor = shrinkDivisor(fontSize);
  assert.equal(fontSize, `min(var(--fs-micro), calc(100cqi / ${divisor}))`);
  assert.ok(divisor >= FOLLOWING_EM, `shrink divisor ${divisor} is under FOLLOWING ${FOLLOWING_EM}em`);
  const font = Math.min(FS_MICRO_PX, NARROW_CELL_PX / divisor);
  assert.ok(FOLLOWING_EM * font <= NARROW_CELL_PX + 0.05, `FOLLOWING at ${font}px is ${FOLLOWING_EM * font}px in a ${NARROW_CELL_PX}px row`);
  assert.ok(WEATHER_EM * font <= NARROW_CELL_PX + 0.05, `WEATHER at ${font}px is ${WEATHER_EM * font}px in a ${NARROW_CELL_PX}px row`);
  const floorPx = columnEm(meta.get("grid-template-columns")) * FS_MICRO_PX;
  const atFloor = Math.min(FS_MICRO_PX, floorPx / divisor);
  assert.equal(atFloor, FS_MICRO_PX, "at the column floor the label stays on the type floor");
});

test("a wide compact card wraps a label onto the next line instead of crushing it (#10905)", () => {
  const decls = one(rules(), 'body[data-width="wide"][data-density="compact"] #ld-meta > div');
  assert.equal(decls.get("min-width"), "max-content");
});
