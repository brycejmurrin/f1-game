"use strict";
/** Pins data-hub layout fixes (css/data.css, ui-fit round 3). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";

import { ROOT } from "../helpers/root.mjs";
const DATA_CSS = fs.readFileSync(path.join(ROOT, "css/data.css"), "utf8");
const OVERLAYS_CSS = fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8");
const rules = cssRules(DATA_CSS);
const overlayRules = cssRules(OVERLAYS_CSS);

test("portrait schedule venue (.dh-race-sub) wraps on tall narrow", () => {
  assert.match(
    DATA_CSS,
    /body\[data-shape="tall"\]\[data-width="narrow"\]\s+\.dh-race-sub\s*\{[^}]*white-space:\s*normal/,
  );
});

test("wide desktop hub card widens so seven tabs fit one row", () => {
  const desk = ruleFor(rules, /body\[data-width="wide"\]\[data-density="normal"\]\s+\.dh-card/);
  assert.ok(desk, "desktop hub card rule");
  assert.equal(desk.decls.get("--dh-card-w"), "920px", "desktop card base");
  assert.equal(decl(rules, ".dh-card", "--dh-card-w"), "760px", "phone card base");
  assert.equal(decl(rules, ".dh-card", "width"), "min(var(--dh-card-w), 100%)", "the card reads its tier base");
});

// #14954: 760 at every tier made each saved WIDTH narrower than 100% on a wide desktop (105% = 798 against 1080).
test("the saved Data Hub width multiplies the tier's own base, so 105% is wider than 100% at 1728", () => {
  const wide = rules.filter(r => r.selector.includes(".dh-card") && r.context.some(c => /min-width:\s*1600px/.test(c)));
  assert.deepEqual(wide.map(r => [r.selector.trim(), [...r.decls]]), [
    ['[data-width="wide"][data-density="normal"] #datahub .dh-card', [["--dh-card-w", "1080px"]]],
  ], "the 1600px tier sets only the base, with or without a saved width");
  assert.equal(decl(rules, ":root[data-look-datahub-w] #datahub .dh-card", "width"), "min(calc(var(--dh-card-w) * var(--look-datahub-w, 1)), 100%)");
});

test("PAUSE CARD WIDTH multiplies the tier's own base, monotonic from 100 to 200 at 1728", () => {
  const pr = cssRules(fs.readFileSync(path.join(ROOT, "css/dialogs.css"), "utf8"));
  const tokens = fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8");
  const caps = pr.filter(r => r.selector.trim() === "#pausemenu" && r.decls.has("--pause-cap"))
    .map(r => [r.context.some(c => /min-width:\s*1680px/.test(c)), r.decls.get("--pause-cap"), r.decls.get("--sheet-w")]);
  assert.deepEqual(caps, [
    [false, "420px", "var(--pause-cap)"],
    [true, "min(var(--menu-fit-pause), calc(100vw - 48px))", undefined],
  ], "the 1680px tier raises the base, not --sheet-w");
  const mult = decl(pr, ":root[data-look-pause-w] #pausemenu", "--sheet-w");
  assert.equal(mult, "calc(var(--pause-cap) * var(--look-pause-w))");
  // The arithmetic at 1728px, resolved from the rules above: WIDTH 100 % carries no attribute, so it is the tier cap.
  const shipped = Math.min(parseFloat(/--menu-fit-pause:\s*(\d+)px/.exec(tokens)[1]), 1728 - 48);
  const base = mult.startsWith("calc(var(--pause-cap)") ? shipped : parseFloat(mult.slice(5));
  let prev = shipped;
  for (let p = 105; p <= 200; p += 5) { const w = base * p / 100; assert.ok(w > prev, `${p}% (${w}) is wider than ${prev}`); prev = w; }
});

test(".dh-content hides native scrollbar; ScrollFade owns the thumb", () => {
  assert.equal(decl(rules, ".dh-content", "scrollbar-width"), "none");
  assert.match(DATA_CSS, /\.dh-content::-webkit-scrollbar\s*\{\s*display:\s*none/);
});

test("narrow dashboard metric labels wrap inside auto-fit cells", () => {
  const label = ruleFor(rules, /body\[data-width="narrow"\]\s+\.dh-glabel/);
  assert.ok(label, "narrow metric label rule");
  assert.equal(label.decls.get("white-space"), "normal");
  assert.equal(label.decls.get("overflow-wrap"), "anywhere");
  assert.equal(label.decls.get("line-height"), "1.15");
});

test("session/GP selects meet the card tap-paint floor", () => {
  assert.equal(decl(rules, ".dh-pick-select", "min-height"), "var(--tap-paint)");
});

test("schedule/standings meta ink uses --dim (WCAG AA on hub panel)", () => {
  // Soft greys in these roles failed 4.5:1 on --panel composites; --dim clears it.
  for (const sel of [".dh-footnote", ".dh-race-time", ".dh-gap", ".dh-gdrs-pill"]) {
    assert.equal(decl(rules, sel, "color"), "var(--dim)", `${sel} meta color`);
  }
});

test("#13930: the tab strip is one nowrap sideways scroller in every density and shape", () => {
  const base = ruleFor(rules, /^\.dh-tabs$/);
  assert.ok(base, "the base strip rule");
  assert.equal(base.decls.get("flex-wrap"), "nowrap", "destinations never wrap to a second line");
  assert.equal(base.decls.get("overflow-x"), "auto", "…the strip scrolls sideways instead");
  assert.equal(base.decls.get("overscroll-behavior-x"), "contain", "a flick past the last tab does not chain out");
  assert.equal(base.decls.get("touch-action"), "manipulation");
  // No density, width or shape variant turns it back into a wrap row or a grid.
  const strip = rules.filter((r) => /\.dh-tabs$/.test(r.selector.trim()));
  for (const r of strip) {
    const sel = r.selector.trim();
    assert.ok(!["wrap", "wrap-reverse"].includes(r.decls.get("flex-wrap")), sel + " wraps the strip");
    assert.ok(!/hidden|visible/.test(r.decls.get("overflow-x") || ""), sel + " stops the strip scrolling");
    assert.notEqual(r.decls.get("display"), "grid", sel + " makes the strip a grid");
  }
  assert.ok(!rules.some((r) => /\.dh-tab$/.test(r.selector.trim()) && r.decls.get("white-space") === "normal"),
    "no variant wraps a tab label inside its chip");
});

test("#13930: the head is two fixed rows — title first, then the strip — in every density", () => {
  const head = ruleFor(rules, ".dh-card > .sheet-head > .dh-tabs");
  assert.equal(head.decls.get("flex"), "1 0 100%", "the strip takes a whole row of the head");
  assert.equal(head.decls.get("order"), "3", "…after the title, ⋯ and ✕ (row 1)");
  // Nothing re-orders the title, or shrinks the strip back onto row 1, in any density.
  const ordered = rules.filter((r) => /\.dh-tabs$/.test(r.selector.trim()) && r.decls.has("order"));
  assert.deepEqual(ordered.map((r) => r.selector.trim()), [".dh-card > .sheet-head > .dh-tabs"], "one order rule for the strip");
  const grows = rules.filter((r) => /\.dh-tabs$/.test(r.selector.trim()) && (r.decls.has("flex") || r.decls.has("flex-basis")));
  assert.deepEqual(grows.map((r) => r.selector.trim()), [".dh-tabs", ".dh-card > .sheet-head > .dh-tabs"],
    "no density rule puts the strip back beside the title");
  assert.ok(!rules.some((r) => /sheet-head > h2$/.test(r.selector.trim()) && r.decls.has("order")), "the title is never re-ordered");
  assert.equal(decl(rules, ".sheet-head > .dh-developer-tools", "margin-inline-start"), "auto", "⋯ and ✕ sit at the right end of row 1");
});

test(".dh-content cancels sf-thumb width (no dead horizontal scroll)", () => {
  assert.equal(decl(rules, ".dh-content", "touch-action"), "manipulation");
  assert.equal(decl(rules, ".dh-content", "overscroll-behavior-x"), "none");
  // Sticky .sf-scroll::before is 6px in-flow; cancel it like height's margin-bottom.
  assert.equal(decl(rules, ".dh-content.sf-scroll::before", "margin-right"), "-6px");
  assert.match(
    decl(rules, ".dh-content.sf-scroll::before", "transform") || "",
    /translateX\(calc\(var\(--sf-pr,\s*0px\)\s*-\s*var\(--gap\)\s*\/\s*6\)\)/,
  );
  assert.match(DATA_CSS,
    /body\[data-width="wide"\]\s+\.dh-content\s*\{[^}]*padding-inline-end:\s*calc\(var\(--gap\) \* 2 \+ 6px\)/);
});

test("narrow standings names wrap with a floor (no 0px constructor collapse)", () => {
  assert.match(
    DATA_CSS,
    /body\[data-width="narrow"\]\s+\.dh-row\s+\.dh-name[\s\S]*?min-width:\s*6\.5em/,
  );
  assert.match(
    DATA_CSS,
    /body\[data-width="narrow"\]\s+\.dh-row\s+\.dh-name[\s\S]*?white-space:\s*normal/,
  );
  assert.match(
    DATA_CSS,
    /body\[data-width="narrow"\]\s+\.dh-h2h-wrap\s*\{[^}]*flex:\s*1\s+1\s+100%/,
  );
});

test(".dh-content.sf-b paints a bottom more-below cue (CSS only)", () => {
  assert.match(DATA_CSS, /\.dh-content\.sf-b\s*\{[^}]*box-shadow:\s*inset/);
  assert.match(
    DATA_CSS,
    /prefers-reduced-motion:\s*reduce\)[\s\S]*?\.dh-content\.sf-b\s*\{[^}]*box-shadow:\s*inset/,
  );
});

test("modal Data Hub over #nogl uses opaque scrim/card and stacks above recovery", () => {
  const noglZ = decl(overlayRules, "#nogl", "z-index");
  assert.equal(noglZ, "var(--z-nogl)", "#nogl recovery layer");
  const hubOverNogl = ruleFor(rules, /body:has\(> #nogl:not\(\[hidden\]\)\) #datahub:modal/);
  assert.ok(hubOverNogl, "graphics-unavailable hub stack rule");
  assert.equal(hubOverNogl.decls.get("z-index"), "var(--z-nogl-hub)");
  const TOKENS = fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8");
  const rung = (name) => +new RegExp(`${name}:\\s*(\\d+);`).exec(TOKENS)[1];
  assert.ok(rung("--z-nogl-hub") > rung("--z-nogl"), "the hub rung sits above the #nogl rung");
  assert.equal(hubOverNogl.decls.get("background"), "var(--scrim-heavy)");
  const card = ruleFor(rules, /body:has\(> #nogl:not\(\[hidden\]\)\) #datahub:modal \.dh-card/);
  assert.ok(card, "opaque hub card over nogl");
  assert.equal(card.decls.get("background"), "var(--bg)", "opaque hub card over nogl");
  assert.equal(decl(rules, "body:has(> #datahub:modal) #nogl:not([hidden])", "pointer-events"), "none");
});

/* ── UI scaling contract (docs/notes, PR #5154 §4.11, §7 gaps 15, 21, 23; PR #5156) ── */

test("gap 15 (revised #13930): the compact landscape head has no one-row override of its own", () => {
  // The coarse `order: 1` "bottom bar" predated the tabs' move into .sheet-head: it put the
  // strip AFTER the ✕ (close button mid-row at x 268 of 852, measured 2026-11-06). Gone.
  assert.ok(!rules.some((r) => r.context.some((c) => /pointer:\s*coarse/.test(c)) && /\.dh-tabs/.test(r.selector) && r.decls.has("order")),
    "no coarse-pointer rule reorders the tab strip");
  assert.equal(ruleFor(rules, 'body[data-density="compact"]:not([data-shape="tall"]) #datahub .dh-tabs'), null,
    "the ONE CHROME ROW strip (flex 1 1 0 beside the title) is gone: compact uses the two-row head");
});

test("gap 21: the desktop hub card is unreachable from a phone-sized window", () => {
  // Body flags are own-unit (inner* ÷ --ui-scale): a 852×393 phone at UI SIZE ≤ 65 % classifies
  // normal + wide. Every desktop-card rule carries a gate no zoom can reach: a fine pointer
  // or a raw window height of 600 CSS px (contract rule 4).
  const desk = rules.filter((r) => /^body\[data-width="wide"\]\[data-density="normal"\]/.test(r.selector.trim()));
  assert.ok(desk.length >= 3, "the .dh-card, .dh-content and telemetry desktop rules: " + desk.length);
  for (const r of desk) {
    // The ≥ 1600 px wide-desktop variant is gated by a raw window width no phone has.
    assert.ok(r.context.some((c) => /\(pointer:\s*fine\),\s*\(min-height:\s*600px\)/.test(c) || /\(min-width:\s*1[6-9]\d\dpx\)/.test(c)),
      `desktop rule without the fine-pointer / 600 px gate: ${r.selector.trim()} in ${JSON.stringify(r.context)}`);
  }
});

test("gap 23: SETTINGS › HIGH CONTRAST solidifies the hub card, as the OS preference does", () => {
  const inGame = ruleFor(rules, ':root[data-ui-contrast="high"] .dh-card');
  assert.ok(inGame, "the in-game contrast rule exists (the :1373 block is prefers-contrast only)");
  assert.equal(inGame.decls.get("background"), "var(--surf-1)");
  assert.ok(!inGame.context.some((c) => /^@media/.test(c)), "unconditional: the setting, not a media query, decides: " + JSON.stringify(inGame.context));
});

test("tall-narrow WATCH & DRIVE pins the replay actions and hides no race choice (#13412, #16083)", () => {
  const block = DATA_CSS.match(/body\[data-shape="tall"\]\[data-width="narrow"\]\s+#datahub:has\(#dh-tab-race\[aria-selected="true"\]\)\s*\{[\s\S]*?\n\}/)?.[0];
  assert.ok(block, "the narrow upright block");
  assert.match(block, /\[data-hub-part="replay"\]\s*\{[^}]*position:\s*sticky/);
  const hidden = [...block.matchAll(/([^{};]+)\{[^{}]*display:\s*none[^{}]*\}/g)].map((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim());
  assert.deepEqual(hidden, [".dh-lr-meta", '[data-hub-part="watch-race"] > .dh-live-sub', '[data-hub-part="drive-race"] > .dh-live-sub'],
    "only descriptions are hidden, never a control");
});

// #16083 D1: the card is zoomed, so 880px painted 616px at UI SIZE 70 on an 852px phone.
test("the hub card has no fixed pixel height on a touch screen; a mouse keeps its 880px limit", () => {
  const heights = cssRules(fs.readFileSync(path.join(ROOT, "css/screen-arranger.css"), "utf8"))
    .filter((r) => r.selector.trim() === "#datahub > .dh-card" && r.decls.has("height"));
  const mouse = (r) => r.context.some((c) => /\(pointer:\s*fine\)/.test(c));
  assert.deepEqual(heights.map((r) => [mouse(r), r.decls.get("height")]), [[false, "100%"], [true, "min(880px, 100%)"]]);
});

test("mobile-ui: ICS row share in data.css; the howto/quali/install overrides are NOT in route-loaded data.css", () => {
  assert.equal(
    decl(rules, '[data-ics="weekend"], [data-ics="season"]', "flex"),
    "1 1 calc(50% - var(--gap) / 2)"
  );
  // data.css loads for the data routes only (index.html data-route), so How To Play, the quali sheet and the
  // iOS install tip never saw these rules before a late fallback (clean-room audit, 2026-11-20). They live with
  // their screens' eager-deferred sheets now.
  const moved = ["#howtoplay-inner #htp-contents", "#quali .sheet:not", "#ios-install"];
  assert.deepEqual(rules.filter((r) => moved.some((sel) => r.selector.includes(sel))).map((r) => r.selector), [], "no css/data.css rule names a moved screen");
});

// #14167 f13: `.dh-table{table-layout:fixed}` takes column widths from the HEADER
// row; the headers' dh-th-* classes had no CSS, so every column came out equal.
// Each th carries data-col="<col>", not the td class (so `.dh-td-*` still means a
// body cell: browser-ui-hunt reads `.dh-td-driver` first() as the P1 name), and
// shares its column's base rule, which holds the width.
test("every results.js header cell names a data-col sized with its td column", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/data/results.js"), "utf8");
  const heads = [...src.matchAll(/\[(?:"[A-Z]+"|qLabel\([^)]*\)), ("[^"]+"|null)\]/g)].map((m) => m[1]);
  const named = [...new Set(heads.filter((h) => h !== "null").map((h) => h.slice(1, -1)))].sort();
  assert.deepEqual(named, ["driver", "grid", "pos", "pts", "team", "time"]);
  const base = (cls) => rules.find((r) => r.selector.trim() === `.dh-td-${cls}, th[data-col="${cls}"]` && r.decls.has("width"))?.decls.get("width");
  assert.deepEqual(named.map(base), ["28%", "30px", "26px", "34px", "100px", "88px"], "each column's width comes with its class");
});

// #14167 f14: an open ⋯ is padded below; centred, it dropped ✕ 26 px under ⋯.
test("both Data Hub head buttons pin to the top of row 1", () => {
  assert.equal(decl(rules, ".sheet-head > .dh-developer-tools", "align-self"), "start");
  assert.equal(decl(rules, ".dh-card > .sheet-head > .dh-close", "align-self"), "start");
});

// #14167 f3: compact landscape's split is a grid — the rail spans every row and the
// feed credit (hub.js footer, inside .dh-split) sits under the right pane only.
test("compact landscape split: the rail spans the footer row; the footnote and credit share it", () => {
  // The block nests style rules (css-rules.mjs flattens at-rules only): parse its body.
  const head = 'body[data-density="compact"][data-width="wide"] {';
  const at = DATA_CSS.indexOf(head);
  assert.ok(at >= 0, "the compact-wide nest exists");
  let depth = 0, end = at + head.length - 1;
  for (; end < DATA_CSS.length; end++) {
    if (DATA_CSS[end] === "{") depth++;
    else if (DATA_CSS[end] === "}" && --depth === 0) break;
  }
  const inner = cssRules(DATA_CSS.slice(at + head.length, end));
  const inSplit = (sel) => inner.find((r) => r.selector.trim() === sel && (r.decls.has("display") || r.decls.has("grid-column")));
  const split = inSplit(".dh-split");
  assert.ok(split, "compact-wide .dh-split rule");
  assert.equal(split.decls.get("display"), "grid");
  assert.equal(inSplit(".dh-split-L").decls.get("grid-row"), "1 / span 2", "the rail runs past the footer row");
  assert.equal(inSplit(".dh-split-R").decls.get("grid-column"), "2 / -1", "the pane spans both footer columns");
  const foot = inner.find((r) => /^\.dh-split > :is\(\.dh-footnote, \.dh-footnote \+ \[data-feed\]\)$/.test(r.selector.trim()));
  assert.ok(foot, "footer placement rule");
  assert.equal(foot.decls.get("grid-column"), "2");
  // #16300 P2: one footer row, not two, and the weather picks its own column count, so LIVE's order starts in the pane.
  assert.equal(split.decls.get("grid-template"), "minmax(0, 1fr) auto / auto auto minmax(0, 1fr)");
  assert.equal(foot.decls.get("grid-row"), "2", "the footnote and the credit share one row");
  assert.equal(inSplit(".dh-split > .dh-footnote + [data-feed]").decls.get("grid-column"), "3", "the credit sits beside the footnote");
  const wx = inner.find((r) => r.selector.trim() === ".dh-split-R .dh-wx-grid");
  assert.equal(wx.decls.get("grid-template-columns"), "repeat(auto-fit, minmax(min(calc(6 * var(--fs-1)), 100%), 1fr))", "the weather is not forced into two columns");
});

test("#14168: driver chip parts are spaced by a gap and constructor H2H bars own a line", () => {
  const chip = rules.find(r => r.selector.trim() === ".dh-dchip" && r.decls.has("gap"));
  assert.ok(chip, ".dh-dchip has a gap (inline-flex strips the surname span's leading space)");
  const h2h = ruleFor(rules, /^\.dh-row-cons\s+\.dh-h2h-wrap$/);
  assert.ok(h2h, "constructor H2H rule");
  assert.equal(h2h.decls.get("flex-basis"), "100%", "constructor rows are uniform: bars always on their own line");
  // The tab strip's saved-height opt-out: tests/unit/appearance-studio.test.mjs (ScreenRegions in its VM).
});

// #16457 m1: TELEMETRY on a sideways phone puts years and the two fields on
// fewer rows, then the driver chips, so one chip row is on screen. LIVE, desktop
// and portrait keep the stacked rail.
test("#16457: compact-wide TELEMETRY rail keeps years on one row and fields side by side", () => {
  const head = 'body[data-density="compact"][data-width="wide"] {';
  const at = DATA_CSS.indexOf(head);
  assert.ok(at >= 0, "the compact-wide nest exists");
  let depth = 0, end = at + head.length - 1;
  for (; end < DATA_CSS.length; end++) {
    if (DATA_CSS[end] === "{") depth++;
    else if (DATA_CSS[end] === "}" && --depth === 0) break;
  }
  const inner = cssRules(DATA_CSS.slice(at + head.length, end));
  const tel = '#datahub:has(#dh-tab-telemetry[aria-selected="true"]) .dh-split-L';
  assert.equal(decl(inner, `${tel} .dh-pick-years`, "flex-wrap"), "nowrap");
  assert.equal(decl(inner, `${tel} .dh-pick-years`, "overflow-x"), "auto");
  assert.equal(decl(inner, `${tel} .dh-pick-fields`, "flex-direction"), "row");
  assert.equal(decl(inner, `${tel} > .dh-driverpick`, "order"), "3");
  assert.equal(decl(inner, `${tel} > .dh-livecard`, "order"), "4");
  assert.equal(decl(inner, `${tel} .dh-dchip`, "min-height"), "max(var(--chip-h), var(--tap-paint))");
  assert.equal(decl(inner, ".dh-split-L .dh-pick-years", "flex-wrap"), "wrap", "LIVE keeps wrapped years");
  assert.equal(decl(inner, ".dh-split-L .dh-pick-fields", "flex-direction"), "column", "LIVE keeps stacked fields");
  const portraitYears = rules.filter((r) => r.selector.includes("dh-pick-years") && r.context.some((c) => /data-shape="tall"|orientation:\s*portrait/.test(c)));
  assert.deepEqual(portraitYears.map((r) => r.selector.trim()), [], "portrait years stay the base nowrap strip");
});

// #15790: `.dh-table thead th { text-align: left }` outranked the bare th[data-col]
// rules, so numeric headers sat left of their right-aligned values.
test("numeric table headers align with their cells", () => {
  const head = (attr) => rules.find((r) => r.selector.trim().startsWith(".dh-table thead th") && r.selector.includes(attr) && r.decls.has("text-align"))?.decls.get("text-align");
  const cell = (cls) => rules.find((r) => r.selector.trim() === `.dh-td-${cls}, th[data-col="${cls}"]`).decls.get("text-align");
  for (const col of ["pos", "time", "pts", "grid"]) assert.equal(head(`[data-col="${col}"]`), cell(col), col);
  assert.equal(head('[data-align="right"]'), "right");
});
