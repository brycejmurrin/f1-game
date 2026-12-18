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
  assert.equal(desk.decls.get("width"), "min(920px, 100%)", "desktop card cap");
});

test("ultrawide default width yields to the saved Data Hub width", () => {
  const wide = rules.filter(r => r.selector.includes(".dh-card") && r.context.some(c => /min-width:\s*1600px/.test(c)) && r.decls.has("width"));
  assert.deepEqual(wide.map(r => [r.selector.trim(), r.decls.get("width")]), [
    [':root:not([data-look-datahub-w]) [data-width="wide"][data-density="normal"] #datahub .dh-card', "min(1080px, 100%)"],
  ]);
  assert.equal(decl(rules, ":root[data-look-datahub-w] #datahub .dh-card", "width"), "min(calc(760px * var(--look-datahub-w, 1)), 100%)");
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

test("tall-narrow hub tabs are a 3-column grid (not one full-width column)", () => {
  assert.match(
    DATA_CSS,
    /body\[data-shape="tall"\]\[data-width="narrow"\]\s+\.dh-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
  );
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

test("gap 15: the compact landscape hub head is ONE row and the tab strip is its scroller", () => {
  // The coarse `order: 1` "bottom bar" predated the tabs' move into .sheet-head: it put the
  // strip AFTER the ✕ (close button mid-row at x 268 of 852, measured 2026-11-06). Gone.
  const ordered = rules.filter((r) => /\.dh-tabs$/.test(r.selector.trim()) && r.decls.has("order"));
  assert.deepEqual(ordered.map((r) => r.selector.trim()), ['body[data-width="narrow"] .dh-card > .sheet-head > .dh-tabs'],
    "the only reordered strip is the narrow (portrait) one that drops under the title");
  assert.ok(!rules.some((r) => r.context.some((c) => /pointer:\s*coarse/.test(c)) && /\.dh-tabs/.test(r.selector) && r.decls.has("order")),
    "no coarse-pointer rule reorders the tab strip");
  const strip = ruleFor(rules, 'body[data-density="compact"]:not([data-shape="tall"]) #datahub .dh-tabs');
  assert.ok(strip, "the compact landscape strip rule exists");
  assert.equal(strip.decls.get("flex"), "1 1 0", "the strip takes the room the title, ⋯ and ✕ leave");
  assert.equal(strip.decls.get("min-width"), "0");
  assert.equal(strip.decls.get("flex-wrap"), "nowrap", "one row: the strip never wraps into a second head row");
  assert.equal(strip.decls.get("overflow-x"), "auto", "…it scrolls sideways instead");
  assert.equal(strip.decls.get("touch-action"), "manipulation", "manipulation pans the strip and refuses iOS double-tap zoom (scroll-strips contract)");
  assert.equal(strip.decls.get("overscroll-behavior-x"), "contain");
  assert.equal(decl(rules, ".dh-card > .sheet-head > .dh-tabs", "flex"), "1 1 0", "the head-row strip grows between the title and the buttons");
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

test("tall-narrow WATCH & DRIVE tab compacts picker and pins replay actions (#13412)", () => {
  assert.match(
    DATA_CSS,
    /body\[data-shape="tall"\]\[data-width="narrow"\]\s+#datahub:has\(#dh-tab-race\[aria-selected="true"\]\)\s*\{[\s\S]*?\[data-hub-part="replay"\]\s*\{[^}]*position:\s*sticky[\s\S]*?\[data-hub-part="pit-duel"\]\s*\{[^}]*display:\s*none/,
  );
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
