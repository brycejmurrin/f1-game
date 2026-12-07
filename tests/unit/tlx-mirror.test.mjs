/* tlx-mirror.test.mjs — TLXMirror (js/render/three/tlx-mirror.js, carved from tlx.js in #7875 PR B, #7335 P3): the
 * mirror target's mip-chain rule and the cockpit glass's LOD latch on their own, the A-P2 discard lists, the A·W14
 * MRT verdict, and the load order. The target over real three r186 is tlx-hunt4b / tlx-hunt4c's rigs. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { tlxUtil } from "../helpers/tlx-util-vm.mjs";

const rel = "js/render/three/tlx-mirror.js";
const SRC = fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
// This realm (deepEqual on its arrays), the file's absolute name (coverage, breakpoints), the store and flags as args.
const FACTORY = vm.runInThisContext("(function (localStorage, DevFlags, TLXUtil) {" + SRC + "\nreturn TLXMirror;\n})",
  { filename: fileURLToPath(new URL("../../" + rel, import.meta.url)) });
const utilForLs = (ls) => {
  const storageGet = (k) => (k in ls ? ls[k] : null);
  return {
    parseMirMips(defaultCap) {
      let mipCap = defaultCap, mipPinned = false;
      const v = storageGet("apex26.tlxMirMips");
      if (v !== null && v !== "" && +v >= 0) { mipCap = Math.floor(+v); mipPinned = true; }
      return { mipCap, mipPinned };
    },
  };
};
const load = (ls = {}, DevFlags) => FACTORY({ getItem: (k) => (k in ls ? ls[k] : null) }, DevFlags, utilForLs(ls));
const rig = ({ ls, rect = null, view = [1280, 720], post = null, gl = null, DevFlags } = {}) => {
  const st = { rect, view };
  const m = load(ls, DevFlags).create({ THREE: {}, TSL: { mrt: () => ({}) }, renderer: { setMRT() {}, backend: gl ? { gl } : {} },
    post: () => post, rect: () => st.rect, viewSize: () => st.view });
  return { m, st };
};
const fakeRt = (w, h, n) => ({ width: w, height: h, texture: { mipmaps: new Array(n).fill({}) } });

test("surface: create(), frozen; the instance's members", () => {
  const T = load();
  assert.deepEqual(Object.keys(T), ["create"]);
  assert.ok(Object.isFrozen(T));
  assert.deepEqual(Object.keys(rig().m).sort(),
    ["bounded", "glassDrawn", "inv", "isMrt", "levels", "levelsNow", "mipState", "mrtWant", "noteGlass", "setLevels", "target"]);
});

test("A-H5: 3 levels by default, raised to what the inset rect's LOD can touch, never past the full chain", () => {
  const { m, st } = rig();
  assert.equal(m.levels(461, 132), 3, "no rect: the default cap (a 461 px chain is 9)");
  st.rect = [0.4, 0.02, 230.4 / 1280, 66 / 720];   // the census's helmet inset: ratio 2.004
  assert.equal(m.levels(461, 132), 3);
  st.rect = [0.4, 0.02, 60 / 1280, 17 / 720];       // ratio 7.7, LOD up to ~2.9
  assert.equal(m.levels(461, 132), 5);
  st.rect = [0, 0, 1 / 1280, 1 / 720];
  assert.equal(m.levels(461, 132), 9, "capped at the full chain");
  st.view = [2560, 1440];                            // the spatial-upscale composite size halves the ratio
  assert.equal(m.levels(461, 132), 9);
});

test("A-H5: apex26.tlxMirMips — 0 is the full chain, N pins N even under the glass", () => {
  assert.equal(rig({ ls: { "apex26.tlxMirMips": "0" } }).m.levels(461, 132), 9);
  const { m } = rig({ ls: { "apex26.tlxMirMips": "2" } });
  m.glassDrawn(); m.noteGlass(Infinity, false);
  assert.equal(m.levels(461, 132), 2, "pinned: the glass does not raise it");
  assert.equal(m.mipState(null).mipFull, false);
  assert.equal(rig({ ls: { "apex26.tlxMirMips": "x" } }).m.levels(461, 132), 3, "junk: the default");
});

test("perf hunt 5 F1: the glass grows the chain to its bounded LOD; two unbounded frames in a row latch the full chain", () => {
  const { m } = rig();
  m.glassDrawn();
  assert.equal(m.bounded(), true);
  m.noteGlass(2.6, true);
  assert.equal(m.levels(461, 132), 4, "ceil(2.6 + 0.25) + 1");
  m.noteGlass(1, true);
  assert.equal(m.levels(461, 132), 4, "the session max is kept");
  m.noteGlass(Infinity, true);
  assert.equal(m.bounded(), true, "one unbounded frame (a teleport) does not latch");
  m.noteGlass(3, true);
  m.noteGlass(Infinity, true);
  assert.equal(m.bounded(), true, "a bounded frame in between resets the run");
  m.noteGlass(Infinity, true);
  assert.equal(m.bounded(), false, "two in a row latch");
  assert.equal(m.levels(461, 132), 9);
  assert.deepEqual(m.mipState(fakeRt(461, 132, 0)), { mips: 9, mipCap: 3, mipFull: true, glassLod: Infinity });
  for (const [l, arrays] of [[NaN, true], [Infinity, false]]) {
    const r = rig().m; r.glassDrawn(); r.noteGlass(l, arrays);
    assert.equal(r.bounded(), false, `${l} / arrays ${arrays}: latches at once`);
  }
  const unseen = rig().m; unseen.noteGlass(Infinity, false);
  assert.equal(unseen.levels(461, 132), 3, "the latch reads only once the glass has drawn");
});

test("setLevels / levelsNow: the cap rides on texture.mipmaps.length; the full chain is an empty array", () => {
  const { m } = rig();
  const rt = fakeRt(461, 132, 0);
  m.setLevels(rt, 3, 461, 132);
  assert.equal(rt.texture.mipmaps.length, 3);
  assert.equal(m.levelsNow(rt, 461, 132), 3);
  m.setLevels(rt, 9, 461, 132);
  assert.deepEqual(rt.texture.mipmaps, []);
  assert.equal(m.levelsNow(rt, 461, 132), 9);
  assert.equal(m.levelsNow(null, 16, 8), 5);
  assert.deepEqual(m.mipState(null), { mips: 0, mipCap: 3, mipFull: false, glassLod: -Infinity });
});

test("A-P2 / A·W14: the discard lists, the MRT verdict and its knob", () => {
  const gl = { DEPTH_ATTACHMENT: 1, COLOR_ATTACHMENT1: 2 };
  const { m } = rig({ gl });
  assert.deepEqual(m.inv(false), [1]);
  assert.deepEqual(m.inv(true), [1, 2]);
  assert.equal(m.inv(true), m.inv(true), "one array, reused every frame");
  assert.equal(rig().m.inv(true), null, "WebGPU: no GL list");
  assert.equal(m.isMrt(null), false);
  assert.equal(m.isMrt({ textures: [{}] }), false);
  assert.equal(m.isMrt({ textures: [{}, {}] }), true);
  const tag = { tagOn: () => true };
  assert.equal(rig().m.mrtWant(), false, "no post chain");
  assert.equal(rig({ post: tag }).m.mrtWant(), true);
  assert.equal(rig({ post: { tagOn: () => false } }).m.mrtWant(), false);
  assert.equal(rig({ post: tag, DevFlags: { get: (k) => (k === "mirMrt" ? false : undefined) } }).m.mrtWant(), false, "?tlxMirMrt=0");
});

test("load order: before tlx.js in DEFERRED.three", () => {
  const M = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const three = M.DEFERRED.three;
  assert.ok(three.includes(rel));
  assert.ok(three.indexOf(rel) < three.indexOf("js/render/three/tlx.js"));
});
