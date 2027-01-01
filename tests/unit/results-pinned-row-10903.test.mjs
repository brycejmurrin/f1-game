/* #10903: on a tall (portrait) results sheet the ranking YOU row stays pinned
 * and must not paint on the row beside it. The wide compact sheet already
 * reserves --you-clear (css/overlays.css, #5580). A tall row is not the 44px
 * --rr-h, so the reservation is the pane: fitPins writes --you-clear as
 * floor(clientHeight / row) - 1, and one row is that pane divided by
 * (--you-clear + 1). The row before YOU gives the margin back, so rank order
 * in flow does not grow a hole and the sticky shift cannot land YOU on a
 * neighbour while the list is still entering.
 *
 * Run: node --test tests/unit/results-pinned-row-10903.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";

const overlays = fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8");
const rules = cssRules(overlays);
const sheetJs = fs.readFileSync(path.join(ROOT, "js/ui/results-sheet.js"), "utf8");

const TALL_PANE = '#results .sheet[data-shape="tall"] #results-table';
const TALL_YOU = `${TALL_PANE} [data-results-part="ranking"] > .res-row.you:not(:first-child)`;
const TALL_PREV = `${TALL_PANE} [data-results-part="ranking"] > .res-row:has(+ .res-row.you)`;
const RANK_YOU = '#results-table [data-results-part="ranking"] > .res-row.you';

const GAP = "calc(var(--you-clear, 1) * (100cqh + 0.75 * var(--pad)) / (var(--you-clear, 1) + 1))";

test("tall ranking YOU reserves a pane gap the previous row gives back (#10903)", () => {
  assert.equal(decl(rules, TALL_PANE, "container-type"), "size",
    "the tall scroller is a size container so the gap can read the pane (100cqh)");
  assert.equal(decl(rules, TALL_PANE, "height"), "100%",
    "size containment needs a specified block size; the 1fr row is that size");
  assert.equal(decl(rules, TALL_YOU, "margin-top"), GAP,
    "a non-first YOU row reserves fitPins's --you-clear rows of the pane");
  assert.equal(decl(rules, TALL_PREV, "margin-bottom"), "calc(-1 * " + GAP.slice("calc(".length),
    "the row before YOU takes the same gap back, so the two border boxes stay stacked");
});

test("the ranking pin stays both edges; an open stint and the TT headline do not stick", () => {
  const pinned = ruleFor(rules, RANK_YOU, "position");
  assert.ok(pinned, "the ranking YOU pin is still declared");
  assert.deepEqual(
    [pinned.decls.get("position"), pinned.decls.get("top"), pinned.decls.get("bottom")],
    ["sticky", "0", "0"],
    "YOU stays pinned to both edges of its ranking list",
  );
  assert.equal(decl(rules, "#results-table .res-row.you", "position"), "relative",
    "the TIME TRIAL headline (a .res-row.you outside any list) stays in flow");
  assert.equal(decl(rules, "#results-table .res-row.you:has([data-stint-details][open])", "position"), "relative",
    "an open TYRE STINTS fold drops the row back into flow");
});

test("reduced transparency keeps the sticky YOU background opaque", () => {
  assert.equal(
    decl(rules, ".res-row.you", "background", { context: /prefers-reduced-transparency:\s*reduce/ }),
    "color-mix(in oklab, var(--you) 8%, var(--surf-3))",
  );
});

test("compact wide podium pins and their --you-clear gap are unchanged (landscape)", () => {
  const KEY = ':where(#results .sheet[data-density="compact"]:not([data-shape="tall"])) #results-table';
  assert.equal(decl(rules, `${KEY} .res-row[role="listitem"]:is(.p1, .p2, .p3)`, "position"), "sticky",
    "P1-P3 still pin only on the compact wide sheet");
  assert.equal(decl(rules, `${KEY} .res-row[role="listitem"].you:not(.p1, .p2, .p3)`, "margin-top"),
    "calc(var(--you-clear, 3) * var(--rr-h))",
    "the compact wide --you-clear gap stays on its own selector");
  assert.equal(decl(rules, TALL_YOU, "position"), null, "the tall gap rule does not restick an open stint");
  assert.equal(decl(rules, TALL_YOU, "bottom"), null, "the tall gap does not retarget the bottom pin");
});

// #16300 P1: on a sideways phone the podium and cards take the left column and the finishing order the right.
test("compact wide race sheet: two columns, the ranking on the right, all keyed on the race ranking", () => {
  const SHEET = '#results .sheet[data-density="compact"]:not([data-shape="tall"])';
  const at = { context: /@container sheet \(min-width: 720px\)/ };
  const GRID = `#results:not([data-results-playback="playing"]) ${SHEET.slice("#results ".length)} #results-table:has(> [data-ranking="race"])`;
  assert.equal(decl(rules, GRID, "display", at), "grid", "two columns, and never over a playing replay");
  assert.equal(decl(rules, GRID, "grid-template-columns", at), "minmax(0, 2fr) minmax(0, 3fr)");
  assert.equal(decl(rules, GRID, "grid-template-rows", at), "repeat(10, auto) minmax(min-content, 1fr)",
    "the last row grows to hold the ranking; a bare 1fr stops at the pane and the career settlement paints over the list");
  const RANK = `${SHEET} #results-table:has(> [data-ranking="race"]) > [data-ranking="race"]`;
  assert.equal(decl(rules, RANK, "grid-column", at), "2");
  assert.equal(decl(rules, RANK, "grid-row", at), "1 / -1");
  assert.equal(decl(rules, `${SHEET} #results-table > [data-ranking="race"] ~ *`, "grid-column", at), "1 / -1",
    "the career settlement and the standings keep the full width");
  assert.equal(decl(rules, `${SHEET} #results-table:has(> [data-ranking="race"])::before`, "display", at), "none",
    "the scroll thumb takes no grid row");
  const gap = decl(rules, `${SHEET} #results-table > [data-ranking="race"] > .res-row:has(~ .you)`, "margin-top", at);
  assert.equal(gap, "calc(max(0, 1 - max(var(--i) - var(--you-clear, 3), var(--you-clear, 3) - var(--i))) * 2 * var(--rr-h))",
    "the pinned YOU row has its own space at open");
  const added = rules.filter((r) => r.selector.startsWith("#results") && /@container sheet \(min-width: 720px\)/.test(String(r.context)));
  assert.ok(added.length >= 6, "the two-column block was read");
  const loose = added.map((r) => r.selector).filter((sel) => sel.indexOf('[data-ranking="race"]') < 0);
  assert.deepEqual(loose, [], "every rule names the race ranking");
});

test("the results design note describes the tall gap", () => {
  const start = sheetJs.indexOf("// OPEN AT THE TOP.");
  const note = sheetJs.slice(start, sheetJs.indexOf("function resultsAtTop"));
  assert.equal(note.split("tall sheet").length, 2);
  assert.equal(note.split("--you-clear").length, 2);
});
