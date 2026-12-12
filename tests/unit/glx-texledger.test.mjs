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

// #11343 R1: createTextureArray "returns null rather than throwing on any failure" —
// including allocation, which sat outside the try. A throw must delete the texture,
// leave the ledger empty and unbind the array target.
test("a throwing texStorage3D makes createTextureArray return null and delete its texture (#11343)", () => {
  const g = bootGlx();
  g.answers.texStorage3D = () => { throw new Error("storage"); };
  const made = [];
  const create = g.answers.createTexture;
  g.answers.createTexture = () => { const t = create(); made.push(t); return t; };
  g.reset();
  assert.equal(g.GLX.createTextureArray(4, [img(4, 4)], 1), null);
  assert.ok(g.calls.some((c) => c[0] === "texStorage3D"), "the throwing call was reached");
  assert.equal(made.length, 1);
  const del = g.calls.filter((c) => c[0] === "deleteTexture");
  assert.equal(del.length, 1);
  assert.equal(del[0][1][0], made[0], "the created texture is the one deleted");
  const lastBind = g.calls.filter((c) => c[0] === "bindTexture").at(-1);
  assert.equal(lastBind[1][1], null, "the array target is left unbound");
  assert.equal(g.GLX.texCensus().count, 0, "nothing noted in the ledger");
});

// #11343 R3: freeInstancedBatch deletes the depth (shadow) VAO, which a light-culled
// cast leaves bound in glx.js's VAO bind cache. The cache must be dropped (a real
// bindVertexArray(null)) before the delete, as freeMesh does for mesh.vao.
test("freeInstancedBatch unbinds a cached depth VAO before deleting it (#11343)", () => {
  const g = bootGlx();
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const mats = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const batch = g.GLX.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  const planes = Array.from({ length: 6 }, () => [0, 0, 0, 1e6]);
  assert.equal(g.GLX.cullInstances(batch, planes, { upload: false }), 1);
  const lightVP = new Float32Array(16); lightVP[0] = lightVP[5] = lightVP[10] = lightVP[15] = 1;
  g.GLX.shadowBegin(lightVP);
  g.GLX.castShadowInstanced(batch, 1);
  const sv = batch._shVao;
  assert.ok(sv, "the cast built the depth VAO");
  const lastBind = g.calls.filter((c) => c[0] === "bindVertexArray").at(-1);
  assert.equal(lastBind[1][0], sv, "the depth VAO is the cached binding");
  g.reset();
  g.GLX.freeInstancedBatch(batch);
  const iDel = g.calls.findIndex((c) => c[0] === "deleteVertexArray" && c[1][0] === sv);
  assert.ok(iDel >= 0, "the depth VAO was deleted");
  const iUnbind = g.calls.findIndex((c) => c[0] === "bindVertexArray" && c[1][0] === null);
  assert.ok(iUnbind >= 0 && iUnbind < iDel, "bindVertexArray(null) precedes the delete");
  // The cache really is empty: the next bind of a fresh mesh's VAO is not skipped,
  // and nothing rebinds the deleted handle.
  assert.ok(!g.calls.some((c) => c[0] === "bindVertexArray" && c[1][0] === sv));
});
