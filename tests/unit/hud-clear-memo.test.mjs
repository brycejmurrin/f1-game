// #13822: HudLayoutPack's clearance memo — a pass may skip only when every box and flag it reads is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(absSrc("js/ui/hud-layout-pack.js"), "utf8").replace(/^const HudLayoutPack\b/m, "var HudLayoutPack");

function el(rect, attrs = {}) {
  return { hidden: false, isConnected: true, rect: { ...rect }, attrs: { ...attrs }, vis: "visible",
    getBoundingClientRect() { return this.rect; }, hasAttribute(a) { return a in this.attrs; } };
}

function setup() {
  const els = [el({ left: 10, top: 10, width: 40, height: 20 }), el({ left: 100, top: 50, width: 60, height: 30 })];
  const body = { className: "hud-prof-broadcast", attrs: {}, getAttribute(a) { return this.attrs[a] ?? null; } };
  const all = { length: 40 };
  const doc = { body, documentElement: { getAttribute: () => "shared" }, querySelectorAll: () => els, getElementsByTagName: () => all };
  const sb = { getComputedStyle: (e) => ({ visibility: e.vis }) };
  vm.runInNewContext(SRC, sb, { filename: absSrc("js/ui/hud-layout-pack.js") });
  const inset = { l: 0 }, view = { key: "helmet/broadcast" };
  const screenBounds = (W, H) => ({ left: 8 + inset.l, top: 8, right: W - 8, bottom: H - 8 });
  const api = sb.HudLayoutPack.create({ doc, vp: () => [852, 393], screenBounds, shownKey: () => view.key, ELEMENTS: [["rel", 0, "#hud-rel"]], clearObst: () => ".touchbtn" });
  return { memo: api.clearMemo, els, body, all, inset, view, doc };
}

test("clearMemo: no mark means no skip; an unchanged layout after a mark skips", () => {
  const { memo } = setup();
  assert.equal(memo.same(852, 393), false);
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), true);
});

test("clearMemo: a moved, resized, hidden or re-flagged box, a viewport or body change each force a pass", () => {
  const cases = [
    ({ els }) => { els[0].rect.left += 1; },
    ({ els }) => { els[1].rect.height = 44; },
    ({ els }) => { els[1].hidden = true; },
    ({ els }) => { els[0].vis = "hidden"; },
    ({ els }) => { els[0].attrs["data-hl-user"] = ""; },
    ({ els }) => { els[1].attrs["data-col-compact"] = ""; },
    ({ body }) => { body.className += " hud-cam-helmet"; },
    ({ body }) => { body.attrs["data-radio-placed"] = "1"; },
    ({ all }) => { all.length += 1; },   // a node added between passes
    ({ els }) => { els[0].isConnected = false; },
  ];
  for (const mutate of cases) {
    const s = setup();
    s.memo.mark(852, 393);
    mutate(s);
    assert.equal(s.memo.same(852, 393), false, String(mutate));
  }
  const s = setup();
  s.memo.mark(852, 393);
  assert.equal(s.memo.same(393, 852), false, "rotation");
});

test("clearMemo: drop() (any reset outside a pass) forgets the mark", () => {
  const { memo } = setup();
  memo.mark(852, 393);
  memo.drop();
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a harness document it cannot read never skips", () => {
  const sb = { getComputedStyle: () => ({}) };
  vm.runInNewContext(SRC, sb, { filename: absSrc("js/ui/hud-layout-pack.js") });
  const memo = sb.HudLayoutPack.create({ doc: {}, vp: () => [852, 393], ELEMENTS: [], clearObst: () => "x" }).clearMemo;
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a safe-area or visual-viewport change at the same W and H forces a pass", () => {
  const { memo, inset } = setup();
  memo.mark(852, 393);
  assert.equal(memo.same(852, 393), true);
  inset.l = 47;   // notch swaps sides: landscape-left to landscape-right
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a camera or preview switch with no DOM change forces a pass", () => {
  const { memo, view } = setup();
  memo.mark(852, 393);
  view.key = "chase/broadcast";
  assert.equal(memo.same(852, 393), false);
});

test("clearMemo: a node swapped for another at an equal element count forces a pass", () => {
  const { memo, els } = setup();
  memo.mark(852, 393);
  els[1].isConnected = false;   // removed; its replacement keeps the live count equal
  assert.equal(memo.same(852, 393), false);
});
