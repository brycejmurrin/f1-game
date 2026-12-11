/* #10906 — Photo Studio Frame select and review-sheet clip.
   Portrait: #ps-aspect paints ~90px for ~125px of "FULL SCENE".
   Landscape review: the Frame row's › sits ~9px past the panel
   (#ps-body scrollWidth 372, clientWidth 358). Reads css/photo-studio.css. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const css = fs.readFileSync(path.join(ROOT, "css/photo-studio.css"), "utf8");
const rules = cssRules(css);
const SELECTS = "#ps-panel :is(#ps-subject, #ps-aspect, #ps-grid-select, #ps-postcard, #ps-tod, #ps-weather, #ps-look-room, #ps-look-crew, #ps-look-mood, #ps-resolution)";
const REVIEW_CLUSTER = '#photo-studio[data-review="true"] #ps-review-frame > div > div:has(> select)';

test("#10906 portrait: #ps-panel selects size to the longest option", () => {
  const widthRule = ruleFor(rules, SELECTS, "width");
  assert.ok(widthRule, "#ps-aspect and the other setting-row selects need a width rule scoped to #ps-panel");
  assert.equal(widthRule.selector, SELECTS, "the width rule is the #ps-panel select list, not the shared .set-row select");
  assert.equal(decl(rules, SELECTS, "width"), "max-content",
    "size to the longest option (FULL SCENE / STANDARD HD), not the shared 8rem that paints ~90px");
  assert.equal(decl(rules, SELECTS, "min-width"), "max-content",
    "do not shrink below the option text (the shared rule may shrink to 4rem)");
  assert.equal(decl(rules, SELECTS, "max-width"), "100%",
    "a wrapped cluster can still use the row, but the text wins when the row is wide enough");
  assert.equal(decl(rules, SELECTS, "flex"), "0 0 auto",
    "flex-shrink 0: the 8rem basis must not compress FULL SCENE to FULL SCEN");
  assert.equal(decl(rules, SELECTS, "height"), null, "the r6 floor stays min-height only");
  assert.equal(decl(rules, SELECTS, "max-height"), null);
  assert.equal(decl(rules, SELECTS, "min-height"), "max(var(--tap), var(--tap-paint))",
    "the tap floor on these selects stays");
});

test("#10906 landscape review: the Frame cluster stays inside the body", () => {
  const cluster = ruleFor(rules, REVIEW_CLUSTER, "flex-basis");
  assert.ok(cluster, "the review Frame row's control cluster needs its own rule");
  assert.equal(cluster.selector, REVIEW_CLUSTER, "review sheet only, on the Frame row that moves into #ps-review-frame");
  assert.equal(decl(rules, REVIEW_CLUSTER, "flex-basis"), "100%",
    "the ‹ select › cluster takes the column instead of sticking ~14px past #ps-body");
  assert.equal(decl(rules, REVIEW_CLUSTER, "flex-wrap"), "wrap",
    "chevrons stay at the tap floor and the select wraps onto the column rather than overflowing it");
  assert.equal(decl(rules, REVIEW_CLUSTER, "max-width"), "100%");
  assert.equal(decl(rules, "#ps-group-photo", "min-width"), "0",
    "the review grid must not keep a min-content width 14px past the pane");
  assert.equal(decl(rules, "#ps-group-photo", "max-width"), "100%");
  assert.equal(decl(rules, "#ps-preview", "min-width"), "0",
    "the captured image must not widen the 1.4fr column");
  assert.equal(decl(rules, "#ps-panel button[data-step]", "min-width"), "var(--tap)",
    "chevron tap floor stays --tap");
  assert.equal(decl(rules, "#ps-panel button[data-step]", "min-width", { context: /pointer:\s*coarse/ }), "var(--tap-paint)",
    "coarse chevrons stay at --tap-paint");
});
