/* drill-card-layout — #15665: LEARN and BEAT THE STEWARD instruction cards must not
 * intersect touch controls at 852×393. Pins the phone dock-stand-off in
 * css/overlays.css and replays a UI-fit geometry check (hud-geometry).
 *
 * Run: node --test tests/unit/drill-card-layout.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules, decl, rulesFor } from "../helpers/css-rules.mjs";
import { analyzeOverlap, overlapArea } from "../../tools/lib/hud-geometry.mjs";

const RULES = cssRules(readCssSource("css/overlays.css"));

const box = (key, role, x, y, w, h, round = false) => ({
  key, role, visible: true, exists: true,
  x, y, r: x + w, b: y + h, w, h,
  round, cx: x + w / 2, cy: y + h / 2, rr: w / 2, contains: [],
});

function dockShiftRules() {
  return rulesFor(RULES, /body:not\(\.desktop\)/).filter((r) =>
    /:is\(/.test(r.selector) && r.decls.has("left") && /dock-r-w/.test(r.decls.get("max-width") || ""));
}

test("CSS: phone drill cards shift left and cap width with --dock-r-w (#15665)", () => {
  const shifted = dockShiftRules();
  assert.equal(shifted.length, 3, "three :is() phone rules reserve the right dock");
  for (const r of shifted) {
    assert.ok(r.decls.get("left")?.includes("dock-r-w"), "left uses the published stand-off");
    assert.ok(r.decls.get("max-width")?.includes("dock-r-w"), "width caps before the dock column");
  }
  const drillOnly = decl(RULES, "body:not(.desktop) #drill-card", "max-width");
  assert.ok(drillOnly && drillOnly.includes("26rem") && drillOnly.includes("dock-r-w"),
    "#drill-card keeps the 26rem lane inside the dock cap");
});

test("UI fit: shifted steward guide clears BOOST / OT / AERO at 852×393", () => {
  const W = 852, H = 393;
  const ins = { sal: 0, sar: 0, sat: 0, sab: 21 };
  const dockRW = 118;
  const gap = 8;
  const cardW = Math.min(W * 0.52, W - dockRW - 3 * gap);
  const cardLeft = W / 2 - dockRW / 2 - cardW / 2;
  const cardTop = Math.max(51, H * 0.13);
  const guide = box("learn-grip-guide", "hud", cardLeft, cardTop, cardW, 200);

  const tap = 72;
  const colRight = W - 12 - ins.sar;
  const colLeft = colRight - tap;
  const bottom = H - 10 - ins.sab;
  const boost = box("btn-boost", "ctrl", colLeft, bottom - tap, tap, tap, true);
  const ot = box("btn-ot", "ctrl", colLeft, bottom - 2 * tap - gap * 2 / 3, tap, tap, true);
  const aero = box("btn-aero", "ctrl", colLeft, bottom - 3 * tap - 2 * gap * 2 / 3, tap, tap, true);

  const cardRight = cardLeft + cardW;
  assert.ok(cardRight <= colLeft - gap,
    `card ends before the tap column (right=${cardRight}, taps from ${colLeft})`);
  assert.ok(cardLeft < (W - cardW) / 2 - 0.5,
    "the dock shift sits the band left of a screen-centred card");

  const after = analyzeOverlap([guide, boost, ot, aero], W, H, ins);
  assert.equal(after.hudClash.length, 0, "shifted guide vs grp-taps: " + after.hudClash.join(", "));
  for (const ctrl of [boost, ot, aero]) {
    assert.ok(overlapArea(guide, ctrl) < 1, `${ctrl.key} must not intersect the guide`);
  }

});