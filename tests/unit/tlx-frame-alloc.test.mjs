/* tlx-frame-alloc.test.mjs — the real tlx.js draw() path may not grow a throwaway allocation the stubbed VM census cannot see.
 *
 * tools/perf/vm-alloc-census.mjs measures the race with the renderer stubbed, so a new array per draw in
 * js/render/three/ never lands in that heap. This file boots the fake-GPU rig the tlx-* unit tests use, splices
 * the real draw() out of tlx.js, and holds bytes per call to the ceiling (64: quiet runs read 51, one floor
 * run read 52). One reachable array per draw reads 83 and must fail.
 *
 * Run: node --test tests/unit/tlx-frame-alloc.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { measureTlxDraw, judgeTlxDraw, TLX_DRAW_BYTES_CEILING } from "../../tools/perf/vm-alloc-census.mjs";

test("the real tlx.js draw path stays within the measured bytes-per-call ceiling", () => {
  const m = measureTlxDraw();
  const v = judgeTlxDraw(m.bytesPerCall);
  assert.equal(m.drew, true, "draw() never reached pushRec");
  assert.ok(m.bytesPerCall <= TLX_DRAW_BYTES_CEILING, `draw allocated ${m.bytesPerCall} B/call`);
  assert.equal(v.ok, true, v.bad.join("; "));
});

test("adding one array per draw fails the TLX draw ceiling (#16441)", () => {
  const m = measureTlxDraw({ injectArray: true });
  const v = judgeTlxDraw(m.bytesPerCall);
  assert.equal(m.drew, true);
  assert.ok(m.bytesPerCall > TLX_DRAW_BYTES_CEILING, `injected draw allocated ${m.bytesPerCall} B/call`);
  assert.equal(v.ok, false);
  assert.equal(v.bad[0], `TLX draw allocates ${m.bytesPerCall} B/call, ceiling ${TLX_DRAW_BYTES_CEILING}`);
});
