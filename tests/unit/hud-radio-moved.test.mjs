/* hud-radio-moved — #8623 N1: a MOVED radio card (MOVE & SIZE, body[data-radio-placed]) is kept off the controls and
 * the instruments by HudRadioLane.keepMoved, which HudLayout.keepUser calls. Its saved y is a share of the height, so
 * the 852x393 spot fell on the map's foot and TYRES at 852x283. Pure contract: null where nothing is hit (the saved spot
 * stands), keepClear's step when it clears, else the nearest edge spot, else one clear of the hard obstacles only.
 *
 * Run: node --test tests/unit/hud-radio-moved.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const R = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

/** A sandbox whose document paints `els` ({sel, rect, hidden?}); HARD/SOFT selector strings are split on ", ". */
function load(els) {
  const nodes = els.map((e) => ({ hidden: !!e.hidden, sel: e.sel, getBoundingClientRect: () => e.rect }));
  const sb = {
    document: { querySelectorAll: (q) => { const want = q.split(/,\s*/); return nodes.filter((n) => want.includes(n.sel)); } },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
  };
  vm.runInNewContext(fs.readFileSync(absSrc("js/ui/hud-layout-pack.js"), "utf8").replace(/^const HudLayoutPack\b/m, "var HudLayoutPack"), sb,
    { filename: absSrc("js/ui/hud-layout-pack.js") });   // the overlap rule the HUD files share (#14379)
  vm.runInNewContext(fs.readFileSync(absSrc("js/ui/hud-radio-lane.js"), "utf8").replace(/^const HudRadioLane\b/m, "var HudRadioLane"), sb,
    { filename: absSrc("js/ui/hud-radio-lane.js") });
  return sb.HudRadioLane;
}
const BOUNDS = R(63, 0, 793, 263);   // 852x283 inside his 59 px notches and 20 px home bar, 4 px air
// keepClear's stand-in: the escapes found nothing that clears (returns a zero step).
const stuck = () => ({ dx: 0, dy: 0 });
const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const at = (r, k) => R(r.left + k.dx, r.top + k.dy, r.right + k.dx, r.bottom + k.dy);

test("a card that hits nothing stays where it was put (null)", () => {
  const L = load([{ sel: "#minimap", rect: R(59, 4, 195, 140) }, { sel: "#hud-tyre", rect: R(59, 206, 124, 233) }]);
  assert.equal(L.keepMoved({}, R(63, 170, 197, 195), BOUNDS, [], stuck), null);
});

test("his 852x283 case: the card on the map's foot and TYRES steps beside the map", () => {
  const map = R(59, 4, 195, 140), tyre = R(59, 132, 124, 159), steer = R(59, 166, 159, 258);
  const L = load([{ sel: "#minimap", rect: map }, { sel: "#hud-tyre", rect: tyre }]);
  const card = R(63, 122, 197, 148);
  const k = L.keepMoved({}, card, BOUNDS, [steer], stuck);
  assert.ok(k, "moved");
  const moved = at(card, k);
  for (const o of [map, tyre, steer]) assert.ok(!hit(moved, o), JSON.stringify({ moved, o }));
  assert.ok(moved.top >= BOUNDS.top && moved.bottom <= BOUNDS.bottom && moved.left >= BOUNDS.left && moved.right <= BOUNDS.right, "on screen");
});

test("keepClear's own step wins when it already clears", () => {
  const L = load([{ sel: "#minimap", rect: R(59, 4, 195, 140) }]);
  const step = { dx: 140, dy: 0 };
  assert.equal(L.keepMoved({}, R(63, 122, 197, 148), BOUNDS, [], () => step), step);
});

test("a transient chip is avoided when there is room, and tolerated when there is none", () => {
  const map = R(59, 4, 195, 140), flag = R(63, 100, 793, 263);   // the flag chip fills everything below the map
  const L = load([{ sel: "#minimap", rect: map }, { sel: "#hud-flag", rect: flag }]);
  const card = R(63, 122, 197, 148);
  const k = L.keepMoved({}, card, BOUNDS, [], stuck);
  assert.ok(k && !hit(at(card, k), map), "the map (hard) is still cleared");
});

test("hidden obstacles do not count", () => {
  const L = load([{ sel: "#minimap", rect: R(59, 4, 195, 140), hidden: true }]);
  assert.equal(L.keepMoved({}, R(63, 122, 197, 148), BOUNDS, [], stuck), null);
});

test("nearestSlot: null when no spot fits, else the nearest clear one", () => {
  const L = load([]);
  assert.equal(L.nearestSlot(R(0, 0, 100, 20), R(0, 0, 100, 20), [R(0, 0, 100, 20)]), null);
  const k = L.nearestSlot(R(10, 10, 60, 30), R(0, 0, 400, 200), [R(0, 0, 100, 40)]);
  assert.deepEqual({ ...k }, { dx: 0, dy: 34 });   // straight down under the obstacle, 4 px air
});
