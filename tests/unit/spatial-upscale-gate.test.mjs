// #9283 m1 (#7151 rows #7140 r8, #6607 r7): ONE spatial-upscale gate and ONE no-GLX feature stub for GLX + TLX.
// PostCommon.spatialUpscaleOn is the shared core both backends' wantSpatialUpscale read (TLX keeps its fixed-target
// branch in front of it); GLX.unsupportedFeature is the occlusion-cull / multi-draw declaration TLX points its
// literal keys at. WGX is frozen (D-049) and keeps its own copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");

function load(path, globals = {}) {
  const ctx = vm.createContext({ ...globals });
  vm.runInContext(read(path), ctx, { filename: absSrc(path) });
  return ctx;
}

test("PostCommon.spatialUpscaleOn: the shared truth table (fails closed without SGSR)", () => {
  const ctx = load("js/render/shared/post-common.js");
  const gate = vm.runInContext("PostCommon.spatialUpscaleOn", ctx);
  const ok = { spatialOk: () => true }, notLinked = { spatialOk: () => false };
  const rows = [
    // [user on, renderScale, post, want]
    [true, 0.5, ok, true],
    [true, 0.979, ok, true],
    [true, 0.98, ok, false],   // the 0.98 edge: full res, no upscale
    [true, 1, ok, false],
    [false, 0.5, ok, false],
    [true, 0.5, notLinked, false],
    [true, 0.5, null, false],
    [true, 0.5, {}, false],    // a post chain without spatialOk
  ];
  for (const [on, scale, post, want] of rows) {
    assert.equal(gate(on, scale, post), want, `on=${on} scale=${scale} post=${post && Object.keys(post)}`);
  }
  let calls = 0;
  gate(false, 0.5, { spatialOk: () => { calls++; return true; } });
  gate(true, 1, { spatialOk: () => { calls++; return true; } });
  assert.equal(calls, 0, "spatialOk is only asked once the user flag and the scale both want upscale");
});

test("GLX and TLX both read the shared gate; neither restates the core", () => {
  const glx = read("js/render/glx/glx.js"), tlx = read("js/render/three/tlx.js");
  assert.match(glx, /function wantSpatialUpscale\(\) \{ return PostCommon\.spatialUpscaleOn\(spatialUpscale, renderScale, PST\); \}/);
  assert.match(tlx, /if \(fixedActive\(\)\) return W !== presentW \|\| H !== presentH;\s+return PostCommon\.spatialUpscaleOn\(spatialUpscale, renderScale, post\);/);
  for (const [name, src] of [["glx.js", glx], ["tlx.js", tlx]]) {
    assert.doesNotMatch(src, /renderScale < 0\.98/, `${name} restates the gate core`);
  }
});

test("GLX.unsupportedFeature: a fresh {supported:false,on:false} per call; TLX's four keys point at it", () => {
  const ctx = load("js/render/shared/glx-facade.js", { navigator: { userAgent: "node", maxTouchPoints: 0 } });
  const stub = vm.runInContext("GLX.unsupportedFeature", ctx);
  const a = stub(true), b = stub();
  assert.deepEqual({ ...a }, { supported: false, on: false });
  assert.notEqual(a, b, "callers may mutate the result: never a shared object");
  const tlx = read("js/render/three/tlx.js");
  for (const k of ["occlusionCull", "occlusionStats", "multiDraw", "multiDrawStats"]) {
    assert.match(tlx, new RegExp(`^\\s+${k}: GLX\\.unsupportedFeature,$`, "m"), `tlx.js ${k}`);
  }
  assert.doesNotMatch(tlx, /=> \(\{ supported: false, on: false \}\)/, "no hand-written stub left in tlx.js");
});
