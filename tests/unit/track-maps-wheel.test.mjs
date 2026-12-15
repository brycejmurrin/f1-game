import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

test("map wheel zoom leaves scrolling available when the map cannot zoom farther", () => {
  const dom = makeDom();
  const rel = "js/ui/track-maps.js";
  const ctx = vm.createContext({ document: dom.document });
  vm.runInContext(readFileSync(absSrc(rel), "utf8").replace(/^const TrackMaps/m, "var TrackMaps"), ctx, { filename: absSrc(rel) });
  const canvas = dom.makeElement("canvas"), viewport = dom.makeElement("div"), controls = dom.makeElement("div");
  for (const el of [canvas, viewport]) el._rect = { x: 0, y: 0, left: 0, top: 0, width: 200, height: 100 };
  ctx.TrackMaps.attachZoom(canvas, viewport, controls, "sel-chip");
  const [, reset, plus] = controls.children;
  function wheel(deltaY, ctrlKey = false) {
    const event = { type: "wheel", deltaY, ctrlKey, clientX: 100, clientY: 50, defaultPrevented: false };
    dom.dispatch(viewport, event);
    return event.defaultPrevented;
  }
  assert.equal(wheel(100), false, "zooming out from 100% should scroll the enclosing sheet");
  assert.equal(wheel(-100, true), false, "Ctrl+wheel is reserved for browser zoom");
  assert.equal(wheel(-100), true, "zooming in still consumes the wheel event");
  assert.equal(reset.textContent, "113%");
  for (let i = 0; i < 8; i++) plus.onclick();
  assert.equal(reset.textContent, "400%");
  assert.equal(wheel(-100), false, "zooming in from 400% should scroll the enclosing sheet");
  assert.equal(wheel(100), true, "zooming out still consumes the wheel event");
  assert.equal(reset.textContent, "356%");
});
