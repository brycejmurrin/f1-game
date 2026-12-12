// LIVERY card swatches are painted once per look (B·H13, 2026-10-21). A LIVERY pick
// rebuilds the garage sheet, and its 113 cards each repainted the paint + crest
// lockup: 286-590 ms of a pick at CPU x4 (scratch/h13/garage-probe.mjs). Pins that
// LiveryTex.paintSwatch paints a (team, livery, size) once into an offscreen canvas
// and later calls only blit it, that a different livery or size paints again, and
// that a logo change (markChanged via setTeamLogo) drops the cache.
//
// Run: node --test tests/unit/livery-swatch-cache.test.mjs   (npm run test:tooling-fast; < 1 s, no browser)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadCrests } from "../../tools/car/crest-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";


const { LiveryTex: LT, RecCtx } = loadCrests();
const liv = { c1: [0.8, 0.1, 0.1], c2: [1, 1, 1], stripe: [0.1, 0.1, 0.1] };

function dest() { return Object.assign(new RecCtx(), { blits: 0, drawImage() { this.blits++; } }); }

test("a repeated swatch is painted once and blitted after", () => {
  const a = dest();
  LT.paintSwatch(a, "ferrari", liv, 112, 80);
  assert.equal(a.blits, 1, "the first call paints offscreen and blits the result");
  assert.equal(a.ops.length, 0, "nothing is painted straight onto the card");
  const b = dest();
  LT.paintSwatch(b, "ferrari", JSON.parse(JSON.stringify(liv)), 112, 80);
  assert.equal(b.blits, 1);
  assert.equal(b.ops.length, 0);
});

test("a different livery, team or size is its own entry", () => {
  const seen = new Set();
  const grab = (team, l, w, h) => { let canvas = null;
    LT.paintSwatch({ drawImage(c) { canvas = c; } }, team, l, w, h); return canvas; };
  for (const [team, l, w, h] of [["ferrari", liv, 112, 80], ["ferrari", { ...liv, c1: [0, 0, 1] }, 112, 80],
    ["mclaren", liv, 112, 80], ["ferrari", liv, 48, 48]]) seen.add(grab(team, l, w, h));
  assert.equal(seen.size, 4);
  assert.equal(grab("ferrari", liv, 112, 80), grab("ferrari", liv, 112, 80), "the same look returns the same canvas");
});

test("a logo change drops every cached card", () => {
  const grab = () => { let canvas = null; LT.paintSwatch({ drawImage(c) { canvas = c; } }, "ferrari", liv, 112, 80); return canvas; };
  const before = grab();
  LT.setTeamLogo("ferrari", null);   // markChanged()
  assert.notEqual(grab(), before, "repainted after markChanged");
});

// The cache key stringified the livery on every call, hit or miss (#11206 g3): once per card
// per sheet build. A livery object is stringified once; a fresh equal object still hits.
test("paintSwatch stringifies one livery object once across calls", () => {
  const look = { c1: [0.2, 0.3, 0.9], c2: [1, 1, 1] };
  const s0 = LT.swatchStats().stringifies;
  LT.paintSwatch(dest(), "ferrari", look, 112, 80);
  LT.paintSwatch(dest(), "ferrari", look, 112, 80);
  assert.equal(LT.swatchStats().stringifies - s0, 1, "the second call reuses the memoised key");
  const b = dest();
  LT.paintSwatch(b, "ferrari", { ...look }, 112, 80);
  assert.equal(b.ops.length, 0, "an equal fresh object still blits the cached card");
});

// A pick's rebuilt sheet adopts each card's painted canvas (B·H32, 2026-10-21): 113 new canvases, each a
// getContext + a blit, were ~74 ms of a phone-throttled pick even with the swatch cache above.
test("swatchCanvas hands the same painted canvas to the next build's card", () => {
  assert.equal(typeof LT.swatchCanvas, "function", "LiveryTex.swatchCanvas is the card's canvas source");
  const s0 = LT.swatchStats();
  const a = LT.swatchCanvas("ferrari", liv, 112, 80, 1);
  const b = LT.swatchCanvas("ferrari", JSON.parse(JSON.stringify(liv)), 112, 80, 2);
  assert.equal(b, a, "build 2 adopts build 1's canvas: no new canvas, no blit");
  assert.equal(LT.swatchStats().reused - s0.reused, 1);
  assert.equal(a.width, 112); assert.equal(a.height, 80);
});

test("two cards with one look in the same build get two canvases", () => {
  const a = LT.swatchCanvas("mclaren", liv, 112, 80, 7);
  const b = LT.swatchCanvas("mclaren", liv, 112, 80, 7);
  assert.notEqual(b, a, "one DOM node cannot sit in two cards");
  assert.equal(LT.swatchCanvas("mclaren", liv, 112, 80, 8), a, "the kept one is still adopted next build");
});

test("a logo change drops the kept card canvases too", () => {
  const before = LT.swatchCanvas("ferrari", { ...liv, c1: [0, 1, 0] }, 112, 80, 20);
  LT.setTeamLogo("ferrari", null);   // markChanged()
  assert.notEqual(LT.swatchCanvas("ferrari", { ...liv, c1: [0, 1, 0] }, 112, 80, 21), before, "repainted after markChanged");
});

// ── tinted emblem canvas (car atlas perf P6, #4546) ────────────────────────
// drawLogoImage made a fresh offscreen canvas for a TINTED emblem on every call (up
// to six sites an atlas). Pinned: three identical calls make one canvas, a different
// tint/size/image is its own entry, and markChanged (setTeamLogo) drops the cache.
function loadLiveryTex(fonts) {
  const made = { canvases: 0 };
  const ctx2d = () => canvasCtx();
  const sandbox = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, parseInt, parseFloat,
    document: { querySelector: () => null,
      createElement: (tag) => { if (tag === "canvas") made.canvases++; return { getContext: ctx2d, width: 0, height: 0 }; }, fonts },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js", "js/car/crest-paths.js",
                   "js/car/livery-design.js", "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sandbox, { filename: absSrc(f) });
  return { LT: vm.runInContext("LiveryTex", sandbox), made, ctx2d };
}

test("a tinted emblem is painted offscreen once per (image, size, tint)", () => {
  const { LT, made, ctx2d } = loadLiveryTex();
  const img = { naturalWidth: 200, naturalHeight: 100 };
  const R = { x: 10, y: 20, w: 120, h: 80 };
  const sources = [];
  const dst = () => Object.assign(ctx2d(), { drawImage: (src) => sources.push(src) });
  const before = made.canvases;
  for (let i = 0; i < 3; i++) LT.drawLogoImage(dst(), img, R, [0.9, 0.1, 0.1], null, null);
  assert.equal(made.canvases - before, 1, "three identical calls make one offscreen canvas");
  assert.equal(new Set(sources).size, 1, "and draw the same one");
  LT.drawLogoImage(dst(), img, R, [0.1, 0.9, 0.1], null, null);
  LT.drawLogoImage(dst(), img, { x: 0, y: 0, w: 60, h: 40 }, [0.9, 0.1, 0.1], null, null);
  LT.drawLogoImage(dst(), { naturalWidth: 200, naturalHeight: 100 }, R, [0.9, 0.1, 0.1], null, null);
  assert.equal(made.canvases - before, 4, "another tint, size or image is its own entry");
  LT.drawLogoImage(dst(), img, R, null, null, null);
  assert.equal(made.canvases - before, 4, "an untinted emblem draws the image itself");
  LT.setTeamLogo("ferrari", null);   // markChanged()
  LT.drawLogoImage(dst(), img, R, [0.9, 0.1, 0.1], null, null);
  assert.equal(made.canvases - before, 5, "a logo change drops the cache");
});

// #5983: the card caches gate on the LOCKUP's faces, not on document.fonts.status. A page font load the cards
// never use (a card tag's weight first laid out on a pick) set status "loading", and that pick repainted all
// 113 cards uncached: garage-pick-cost read {cardPaints:0, cardBlits:0, cardReused:0} on #5726's CI.
test("an unrelated page font load does not bypass the card caches", () => {
  const asked = [];
  const { LT } = loadLiveryTex({ status: "loading", check: (font) => { asked.push(font); return true; } });
  const s0 = LT.swatchStats();
  const a = LT.swatchCanvas("ferrari", liv, 112, 80, 1);
  assert.equal(LT.swatchCanvas("ferrari", liv, 112, 80, 2), a, "build 2 adopts build 1's canvas while status reads loading");
  assert.equal(LT.swatchStats().reused - s0.reused, 1);
  assert.ok(asked.some((f) => /Arial Narrow/.test(f)), "the lockup's number faces are the ones checked");
});

test("a lockup face still loading keeps the cards uncached", () => {
  const { LT } = loadLiveryTex({ status: "loading", check: (font) => !/Arial Black/.test(font) });
  const s0 = LT.swatchStats();
  const a = LT.swatchCanvas("ferrari", liv, 112, 80, 1);
  assert.notEqual(LT.swatchCanvas("ferrari", liv, 112, 80, 2), a, "a card painted in a fallback face is not kept");
  assert.equal(LT.swatchStats().reused - s0.reused, 0);
});

// #10146 m1: swatchCanvas painted its card through paintSwatch, which kept a second w×h canvas per look in
// _swatchCache; the card's own kept canvas is the cache.
test("swatchCanvas makes one canvas per look and leaves the swatch cache empty", () => {
  const { LT, made } = loadLiveryTex();
  const before = made.canvases;
  for (let i = 0; i < 3; i++) LT.swatchCanvas("ferrari", { ...liv, c1: [i / 4, 0, 0] }, 112, 80, 1);
  assert.equal(made.canvases - before, 3, "one canvas per look");
  assert.equal(LT.swatchStats().cached, 0, "no offscreen copy in _swatchCache");
  assert.equal(LT.swatchStats().cards, 3);
  const p = LT.swatchStats().paints;
  const twin = LT.swatchCanvas("ferrari", { ...liv, c1: [0, 0, 0] }, 112, 80, 1);
  assert.equal(LT.swatchStats().paints, p, "the twin blits the kept card, no repaint");
  assert.equal(made.canvases - before, 4, "a same-build twin gets its own canvas");
  assert.equal(LT.swatchStats().cached, 0);
  assert.ok(twin, "and it is handed back");
});

// #10146 m2: a paintSwatch hit refreshed no recency, so the 160-entry trim was FIFO and a hot look was evicted
// (and repainted) while colder ones stayed.
test("a hot swatch survives two cycles through 161 looks without a repaint", () => {
  const { LT } = loadLiveryTex();
  const hot = { ...liv, c1: [0.5, 0.5, 0.5] };
  const sink = { drawImage() {} };
  LT.paintSwatch(sink, "ferrari", hot, 112, 80);
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 161; i++) {
      LT.paintSwatch(sink, "mclaren", { ...liv, c1: [i / 200, 0, 1] }, 112, 80);
      const p = LT.swatchStats().paints;
      LT.paintSwatch(sink, "ferrari", hot, 112, 80);
      assert.equal(LT.swatchStats().paints, p, `round ${round}, look ${i}: the hot entry was repainted`);
    }
  }
  assert.equal(LT.swatchStats().cached, 160, "the cache stays at its cap");
});
