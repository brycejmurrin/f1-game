/* #6600 — taps under 44 painted px on Bryce's phone (UI SIZE 70, TITLE SIZE 80).
   Each control sat inside a zoom (the photo clusters and tuner sheets at --ui-scale, the title brand at
   --ui-scale x TITLE SIZE) with a floor that did not divide by it. The painted proof is
   `node tools/ui/layout-audit.mjs --viewports=bryce-portrait,bryce-standalone` (paint: taps under 44px 0);
   this pins the rules so a reformat cannot drop them. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, rulesFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => cssRules(fs.readFileSync(path.join(ROOT, f), "utf8"));
const hud = read("css/hud.css");
const experience = read("css/experience.css");
const has = (rules, sel, prop, re, ctx) => rulesFor(rules, sel).some((r) =>
  re.test(r.decls.get(prop) || "") && (!ctx || r.context.some((c) => ctx.test(c))));

test("portrait photo altitude discs (#pc-up / #pc-down) floor at --tap-paint", () => {
  for (const prop of ["width", "height"]) {
    assert.ok(has(hud, "body.lt-open:not(.pc-nopanel) .pc-altcol .pc-btn", prop, /max\(56px, var\(--tap-paint\)\)/, /portrait/),
      `${prop}: 56 own px painted 39.2 under the 0.7 zoom`);
  }
  assert.ok(has(hud, "body.lt-open:not(.pc-nopanel) #photo-controls", "--pc-pad", /, max\(var\(--tap-paint\), /, /portrait/),
    "a small screen shrinks the discs (#15876), never under the tap floor");
});

test("#pc-exit has a --tap-paint min-width (42.1 painted wide before)", () => {
  assert.ok(has(hud, "#pc-exit", "min-width", /^var\(--tap-paint\)$/));
});

test("portrait FREE CAMERA buttons (#pc-toggle, #fb-freecam) floor at --tap-paint", () => {
  assert.ok(has(hud, "#pc-toggle, #fb-freecam", "min-height", /^var\(--tap-paint\)$/, /orientation: portrait/),
    "48 own px painted 33.6 in portrait");
});

test("tall title SOUND divides its floor by the brand's TITLE SIZE zoom", () => {
  assert.ok(has(experience, 'body[data-shape="tall"] #overlay #soundbtn', "min-height",
    /44\.2px \/ var\(--ui-scale\) \/ var\(--tl-title-size, 1\) \/ var\(--tf, 1\)/, /@layer layout/),
    "in a layer above menus.css's components rule, deferred (the blocking census is full)");
});

test("#14169 f19: the portrait free-cam column reserves the fly-cam bar, so climb/dive never sit under EXIT", () => {
  const ctrl = "body.lt-open:not(.pc-nopanel) #photo-controls";
  assert.ok(has(hud, ctrl, "--pc-bar-space", /--pc-bar-rows\).*max\(var\(--tap-min\), var\(--tap-paint\)\)/, /portrait/),
    "the reserve counts rows of touch buttons, not a bare px guess");
  assert.ok(has(hud, ctrl, "--pc-max-diameter", /- max\(56px, var\(--tap-paint\)\) - var\(--pc-bar-space\)\) \/ 2/, /portrait/),
    "the vertical term subtracts the painted climb/dive row and the bar before splitting MOVE / LOOK");
  assert.ok(has(hud, "body.lt-open:not(.pc-nopanel) .pc-altcol", "flex-direction", /^row$/, /portrait/), "climb/dive stay a row");
  // The arithmetic at 393x852 (safe-t 59, a 46svh bottom sheet, UI SIZE 100, touch --tap-paint 52, gap 8): the column top
  // (from the foot) must stay below the bar's bottom.
  const H = 852, safeT = 59, sheet = 0.46 * H, tap = 52, gap = 8, label = 32, rows = 2;
  const bar = 14 + rows * tap + (rows + 1) * gap;
  const d = Math.max(44, Math.min(118, (H - safeT - sheet - 20 - 56 - bar) / 2 - label));
  const columnTop = H - (20 + sheet + 2 * d + 2 * label + 56);
  assert.ok(columnTop >= safeT + bar, `column top ${columnTop} under the bar bottom ${safeT + bar}`);
});
