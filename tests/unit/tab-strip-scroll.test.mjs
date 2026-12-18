/* tab-strip-scroll.test.mjs — #13409: on a 393x852 portrait phone the How to Play
 * jump strip and the career hub tab row ran off the right edge with the last tab
 * cut and no cue. One shared fix in ScrollFade + css/components.css:
 *   a strip's aria-current tab is centred once when it sits out of view (strip
 *   membership and the chip-scaled fade: scroll-fade-strips-11111.test.mjs).
 * Run: node --test tests/unit/tab-strip-scroll.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const src = fs.readFileSync(path.join(ROOT, "js/ui/scroll-fade.js"), "utf8");
// A 300px strip holding 800px of chips; the current tab's rect is given in
// viewport px with the strip at x=0 (zoom 1, so rect px = scroll px).
function rig(curLeft, curWidth, stripW = 300) {
  const classes = new Map();
  const cur = { getBoundingClientRect: () => ({ left: curLeft - strip.scrollLeft, right: curLeft - strip.scrollLeft + curWidth, width: curWidth }) };
  const attrs = new Set();
  const strip = {
    id: "strip", scrollHeight: 40, clientHeight: 40, scrollWidth: 800, clientWidth: 300,
    scrollTop: 0, scrollLeft: 0, isConnected: true,
    closest: () => null, matches: () => true,
    setAttribute: (a) => attrs.add(a), hasAttribute: (a) => attrs.has(a),
    querySelector: () => cur,
    getBoundingClientRect: () => ({ left: 0, right: stripW, width: stripW }),
    classList: { toggle: (c, on) => classes.set(c, !!on) },
    style: { setProperty() {}, removeProperty() {} },
  };
  const win = { addEventListener() {} };
  const ctx = {
    Log: { info() {} }, window: win,
    ResizeObserver: class { observe() {} unobserve() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    document: { readyState: "complete", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [strip] },
    getComputedStyle: () => ({ overflowY: "hidden", overflowX: "auto", paddingRight: "0" }),
    setTimeout: () => 1, clearTimeout() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: absSrc("js/ui/scroll-fade.js") });
  return { SF: win.ScrollFade, strip, classes, size: (w) => { stripW = w; } };
}

test("an off-screen current tab is centred once, then the player's pan stands", () => {
  const r = rig(400, 100);              // TEAM & … at 400..500, strip shows 0..300
  r.SF.paintAll();
  assert.equal(r.strip.scrollLeft, 400 + 50 - 150, "centred: chip mid 450 at strip mid 150");
  assert.equal(r.classes.get("sf-l"), true, "left fade once panned");
  r.strip.scrollLeft = 0;               // the player pans back
  r.SF.paintAll();
  assert.equal(r.strip.scrollLeft, 0, "the same current tab is not revealed again");
});

test("a visible current tab leaves the strip where it is; the end clamps", () => {
  const vis = rig(100, 80);
  vis.SF.paintAll();
  assert.equal(vis.strip.scrollLeft, 0, "already in view: no scroll");
  assert.equal(vis.classes.get("sf-r"), true, "more chips to the right: right fade");
  const end = rig(760, 40);
  end.SF.paintAll();
  assert.equal(end.strip.scrollLeft, 500, "clamped at scrollWidth - clientWidth");
  assert.equal(end.classes.get("sf-r"), false, "at the end: no right fade");
});

test("a strip with no box yet still reveals on a later paint", () => {
  const r = rig(400, 100, 0);           // first measure mid-transition: zero-width rect
  r.SF.paintAll();
  assert.equal(r.strip.scrollLeft, 0, "nothing to centre against yet");
  r.size(300);
  r.SF.paintAll();
  assert.equal(r.strip.scrollLeft, 300, "revealed once the strip has a width");
});
