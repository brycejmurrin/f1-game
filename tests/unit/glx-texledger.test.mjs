// Characterization pin for the GLX texture ledger (#9726 m2): the bookkeeping behind
// GLX.texCensus(), driven through the real glx.js on the recording mock
// (tests/helpers/glx-mock.mjs), so it does not care which file holds the ledger.
// Written before the ledger moves into its own glx/ sibling file, unchanged after it.
// tex-census.test.mjs owns the livery arithmetic and the array layers; this pins the
// exact mip table, the byKind / biggest fold, the lost-context shape and the
// excludes copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const img = (w, h) => ({ width: w, height: h });
// The census is built in the VM realm: compare plain copies, not prototypes.
const plain = (v) => JSON.parse(JSON.stringify(v));

// Texels per full chain times 4 bytes: every level down to 1x1, halved and floored at 1.
test("mip table: 4x2, a non-square 8x2, and the 1x1 stop", () => {
  const cases = [
    [4, 2, (8 + 2 + 1) * 4],               // 4x2, 2x1, 1x1
    [8, 2, (16 + 4 + 2 + 1) * 4],          // 8x2, 4x1, 2x1, 1x1: the width keeps halving after h hits 1
    [2, 8, (16 + 4 + 2 + 1) * 4],          // and the height after w hits 1
    [1, 1, 4],                             // one level only
  ];
  for (const [w, h, bytes] of cases) {
    const g = bootGlx();
    g.GLX.createTexture(img(w, h));
    const c = g.GLX.texCensus();
    assert.equal(c.count, 1, `${w}x${h}`);
    assert.equal(c.bytes, bytes, `${w}x${h}`);
  }
});

test("note / forget / census: byKind sums per kind, biggest is the largest record", () => {
  const g = bootGlx();
  const a = g.GLX.createTexture(img(4, 2));
  const b = g.GLX.createTexture(img(8, 8));
  g.GLX.createTextureArray(4, [img(4, 4), img(4, 4)], 2);
  let c = g.GLX.texCensus();
  const k8 = (64 + 16 + 4 + 1) * 4, k42 = 44, arr = (16 + 4 + 1) * 2 * 4;
  assert.equal(c.count, 3);
  assert.deepEqual({ ...c.byKind }, { content2D: k42 + k8, materialArray: arr });
  assert.equal(c.bytes, k42 + k8 + arr);
  assert.equal(c.mb, +((k42 + k8 + arr) / 1048576).toFixed(2));
  assert.deepEqual(plain(c.biggest), { kind: "content2D", w: 8, h: 8, layers: 1, bytes: k8 });
  assert.equal(c.contextLost, undefined);
  g.GLX.freeTexture(b);
  c = g.GLX.texCensus();
  assert.equal(c.count, 2);
  assert.deepEqual(plain(c.biggest), { kind: "materialArray", w: 4, h: 4, layers: 2, bytes: arr });
  g.GLX.freeTexture(a);
  g.GLX.freeTexture(a);                    // forgetting twice is harmless
  assert.deepEqual({ ...g.GLX.texCensus().byKind }, { materialArray: arr });
});

test("an empty ledger reports numbers and a null biggest", () => {
  const c = bootGlx().GLX.texCensus();
  assert.deepEqual([c.bytes, c.count, c.mb, c.biggest, { ...c.byKind }], [0, 0, 0, null, {}]);
});

test("a lost context returns the zero contextLost shape", () => {
  const g = bootGlx();
  g.GLX.createTexture(img(8, 8));
  g.loseContext();
  const c = g.GLX.texCensus();
  assert.deepEqual(plain(Object.keys(c).sort()), ["biggest", "byKind", "bytes", "contextLost", "count", "excludes", "mb"]);
  assert.deepEqual([c.bytes, c.count, c.mb, c.biggest, c.contextLost, { ...c.byKind }], [0, 0, 0, null, true, {}]);
  assert.deepEqual(plain(c.excludes), ["shadow maps", "post chain", "env cube", "non-GLX backends"]);
});

test("excludes comes back as a copy", () => {
  const g = bootGlx();
  const a = g.GLX.texCensus();
  assert.deepEqual(plain(a.excludes), ["shadow maps", "post chain", "env cube", "non-GLX backends"]);
  a.excludes.push("mutated"); a.excludes.length = 0;
  const b = g.GLX.texCensus();
  assert.notEqual(b.excludes, a.excludes);
  assert.deepEqual(plain(b.excludes), ["shadow maps", "post chain", "env cube", "non-GLX backends"]);
});
