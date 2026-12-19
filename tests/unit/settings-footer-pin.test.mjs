/* #8977 item 8 — Settings home: BACK (.sheet-foot) sits OUTSIDE the #pm-settings-body scroller, so the body's
   own end pad already lets the last door tile scroll clear of it (probe 2026-12-07, PR #9095: last tile bottom
   54–66 px above the foot top at 390×844, 1280×800, 844×390, 852×393). The fix is focus-scroll clearance only:
   scroll-padding matches the end pad. A second pad on the index nav stacked dead space under the last tile. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const PAD = "calc(var(--tap) + var(--pad))";
const settings = cssRules(fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8"));
const controls = cssRules(fs.readFileSync(path.join(ROOT, "css/settings-controls.css"), "utf8"));

test("Settings body scroll-padding matches its end pad (focus clears the bottom edge)", () => {
  assert.equal(decl(controls, "#pm-settings-body", "padding-bottom"), PAD);
  assert.equal(decl(controls, "#pm-settings-body", "scroll-padding-bottom"), PAD,
    ".pane's scroll-padding-block: var(--gap) leaves a focused last row flush at the body's bottom edge");
});

test("the door index adds no second end pad (it would stack dead space under the last tile)", () => {
  assert.equal(decl(settings, "#pm-settings-index", "padding-bottom"), null);
});

/* #8977 item 9 — Garage at 390x844 with a mouse (#cs-inner pair off, shape tall): CLOSE GARAGE (.sheet-foot) also
   sits outside the #cs-options scroller, so the same cure applies. The stacked pane had no end pad, so the last row
   ended flush on the clip edge above CLOSE GARAGE (probe 2026-12-08: copy row bottom 677 = pane bottom → 666 after).
   It takes the paired pane's end pad (pad*0.5) with a matching scroll-padding; 852x393 lays out paired, untouched. */
const carsetup = cssRules(fs.readFileSync(path.join(ROOT, "css/carsetup.css"), "utf8"));
const GARAGE_PAD = "calc(var(--pad) * 0.5)";

test("stacked tall Garage options pane pads its end like the paired one (last row clears CLOSE GARAGE)", () => {
  const stacked = '#cs-inner:not([data-pair="on"])[data-shape="tall"] #cs-options';
  assert.equal(decl(carsetup, stacked, "padding-bottom"), GARAGE_PAD);
  assert.equal(decl(carsetup, stacked, "scroll-padding-bottom"), GARAGE_PAD);
  assert.match(decl(carsetup, '#cs-inner[data-pair="on"] #cs-options', "padding") || "",
    /calc\(var\(--pad\) \* 0\.5\) 0$/, "the paired end pad this mirrors");
});

// #11127 — Settings selects clipped their values under the fixed 8rem lock (~120px of text room at 852x393:
// FLOATING WHEEL, HELMET CAMERA, SHORT RAYS, FOLLOW LIVERY, PREVIEW CUTOUT GUIDE). A select is now AT LEAST 8rem
// and grows to its longest option up to the row; a cycle input keeps the fixed 8rem chevron column.
test("#11127 the shared Settings select is a floor, not a fixed 8rem", () => {
  const SHARED = ".set-row > div > :is(select, input:where([data-setting-cycle]))";
  const SELECT = ".set-row > div > select";
  const CYCLE = ".set-row > div > input:where([data-setting-cycle])";
  for (const prop of ["width", "flex", "min-width"]) {
    assert.equal(decl(controls, SHARED, prop), null, `the shared select+cycle rule must not set ${prop} (it locked selects to 8rem)`);
  }
  assert.equal(decl(controls, SELECT, "width"), "auto", "the select sizes to its longest option, not a fixed 8rem");
  assert.equal(decl(controls, SELECT, "min-width"), "min(8rem, 35vw)", "short-valued rows keep the 8rem chevron column");
  assert.doesNotMatch(decl(controls, SELECT, "min-width"), /%/,
    "a % floor is cyclic: the cluster's intrinsic width drops it and the select overflows its chevrons");
  assert.equal(decl(controls, SELECT, "max-width"), "100%", "a long value is capped by the row, never past it");
  assert.equal(decl(controls, SELECT, "flex"), "0 1 auto", "the basis is the content, not 8rem");
  assert.equal(decl(controls, CYCLE, "width"), "8rem");
  assert.equal(decl(controls, CYCLE, "flex"), "0 1 8rem");
});

/* #11132 G537 — the ▾/▴ accordion caret (summary::before) sat flush on its label ("▾HUD · ON…"). */
test("settings accordion caret ::before keeps a gap before its label (G537)", () => {
  const sel = /details > summary::before$/;
  // One rule list carries both carets: the Settings fold (pm-group, "▾HUD · ON…") and the race-settings body.
  const m = controls.filter((r) => sel.test(r.selector) && /#rs-body/.test(r.selector)
    && /#pmsettings-inner \.pm-group/.test(r.selector) && !/\[open\]/.test(r.selector))
    .map((r) => r.decls.get("margin-inline-end")).find(Boolean);
  assert.ok(m && !/^0(px|em)?$/.test(m), "caret margin-inline-end set: " + m);
});

test("cross-page settings shortcuts never advertise an inline dropdown", () => {
  assert.equal(decl(controls, "#pmsettings-inner button[data-settings-jump]::after", "content"), "none");
});

// #13927: on Bryce's desktop profile the index painted 9px (1280x800) / 23.5px (1728x1117) past the body's content
// box: a grid item's automatic minimum is its min-content. Probe 2026-12-19: scrollWidth == clientWidth after.
test("Settings index is capped at the body's content box (Bryce desktop clip, #13927)", () => {
  const IDX = "#pm-settings-body > #pm-settings-index";
  assert.equal(decl(controls, IDX, "min-width"), "0", "the grid item's min-content minimum overflowed the track");
  assert.equal(decl(controls, IDX, "max-width"), "100%");
  assert.equal(decl(controls, IDX, "box-sizing"), "border-box");
  assert.equal(decl(controls, "#pm-settings-index > *", "max-width"), "100%");
});
