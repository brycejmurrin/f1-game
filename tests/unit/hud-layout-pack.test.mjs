/* hud-layout-pack.test.mjs — HudLayoutPack.watchPackUnhide (js/ui/hud-layout-pack.js): the observer that re-packs the
 * phone 150% dock when a readout's `hidden` flips. #10710 C4: it called packNow() synchronously once per mutation
 * batch, so several readouts toggled across batches in one tick packed (and forced layout) once each; it now packs
 * once in a requestAnimationFrame, which runs before that frame paints (no unpacked frame).
 *
 * Run: node --test tests/unit/hud-layout-pack.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function harness() {
  const observers = [], frames = [], timeouts = [];
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
    observe(el, opts) { this.targets.push({ el, opts }); }
    disconnect() {}
  }
  const ctx = vm.createContext({
    Object, Array, Math, MutationObserver,
    window: {},
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
  });
  const file = "js/ui/hud-layout-pack.js";
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  let packs = 0;
  const readouts = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const pack = vm.runInContext("HudLayoutPack", ctx).create({
    doc: { querySelectorAll: () => [] }, store: null, vp: () => [852, 393], screenBounds: () => null,
    ELEMENTS: [], manuallyPlaced: () => false, resetClearance: () => { packs++; }, clearReadouts() {}, clampAxis: (v) => v,
    visitPackReadouts: (fn) => readouts.forEach(fn),
  });
  const flushFrames = () => { while (frames.length) frames.splice(0).forEach((fn) => fn()); };
  return { pack, observers, frames, timeouts, flushFrames, packs: () => packs, readouts };
}

test("the unhide observer watches each pack readout's hidden attribute", () => {
  const h = harness();
  h.pack.watchPackUnhide();
  h.pack.watchPackUnhide();   // idempotent: one observer
  assert.equal(h.observers.length, 1);
  assert.deepEqual(h.observers[0].targets.map((t) => [t.el.id, t.opts.attributeFilter.join()]),
    [["a", "hidden"], ["b", "hidden"], ["c", "hidden"]]);
});

test("mutation batches in one tick pack once, in the next frame before its paint (#10710 C4)", () => {
  const h = harness();
  h.pack.watchPackUnhide();
  const mo = h.observers[0];
  for (const r of h.readouts) mo.cb([{ target: r, attributeName: "hidden" }], mo);   // three batches, one tick
  assert.deepEqual([h.packs(), h.frames.length], [0, 1], "one frame queued, no pack per batch");
  h.flushFrames();
  assert.equal(h.packs(), 1, "three batches coalesce into one pack");
  assert.deepEqual(h.timeouts, [], "no late follow-up: the pack lands before the frame paints");
  mo.cb([{ target: h.readouts[0], attributeName: "hidden" }], mo);
  h.flushFrames();
  assert.equal(h.packs(), 2, "a later batch queues a fresh pack");
});
