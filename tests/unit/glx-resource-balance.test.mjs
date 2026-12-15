/* glx-resource-balance.test.mjs — GLX must not leak GL objects across resize, mesh churn or context loss.
 *
 * Found while hunting live with the js-debugger (docs/notes/LIVE-DEBUGGER-RENDER-2026-10-16.md): the static
 * create/delete counts in js/render/glx are unequal by design (lazy singleton targets, reallocated on resize), so the
 * live evidence is the recording mock: live = created - deleted per GL kind. After the first resize round has allocated
 * the lazy post/shadow targets, further size changes must add nothing; createMesh/freeMesh must return to baseline; a
 * lost context must not create anything.
 *
 * Run: node --test tests/unit/glx-resource-balance.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const KINDS = ["Texture", "Buffer", "VertexArray", "Framebuffer", "Renderbuffer", "Program", "Shader", "Query", "Sampler"];
const live = (h) => Object.fromEntries(KINDS.map((k) => [k, h.count("create" + k) - h.count("delete" + k)]));
const tri = () => ({ pos: new Float32Array(9), nrm: new Float32Array(9), col: new Float32Array(12), idx: [0, 1, 2] });
const SIZES = [[800, 450], [1280, 720], [390, 844], [844, 390], [1920, 1080], [800, 450]];
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Three distinct buckets, above createChunkedMesh's 2000-triangle floor.
function chunkedGeo() {
  const pos = [], idx = [];
  for (let cell = 0; cell < 3; cell++) {
    const v = pos.length / 3, x = cell * 500;
    pos.push(x, 0, 0, x + 1, 0, 0, x, 0, 1);
    for (let i = 0; i < 800; i++) idx.push(v, v + 1, v + 2);
  }
  return { pos: Float32Array.from(pos), nrm: new Float32Array(pos.length),
    col: new Float32Array(pos.length).fill(1), idx: Uint16Array.from(idx) };
}

function resizeRound(h) {
  for (const [w, ht] of SIZES) {
    h.canvas.width = w; h.canvas.height = ht;
    h.GLX.resize();
    h.GLX.begin(h.frame());
  }
}

test("repeated resizes allocate nothing once the lazy targets exist", () => {
  const h = bootGlx();
  resizeRound(h);
  const warm = live(h);
  resizeRound(h); resizeRound(h);
  assert.deepEqual(live(h), warm);
});

test("createMesh/freeMesh returns every buffer and VAO", () => {
  const h = bootGlx();
  const base = live(h);
  const meshes = Array.from({ length: 20 }, () => h.GLX.createMesh(tri()));
  assert.equal(live(h).Buffer, base.Buffer + 40);
  assert.equal(live(h).VertexArray, base.VertexArray + 20);
  for (const m of meshes) h.GLX.freeMesh(m);
  assert.deepEqual(live(h), base);
});

for (const create of ["createMesh", "createTexMesh"]) {
  for (const failure of ["vao", "vertex", "index", "upload"]) {
    test(`${create} releases unpublished handles on failed ${failure}`, () => {
      const h = bootGlx(), prior = h.GLX.createMesh(tri());
      h.GLX.begin(h.frame()); h.GLX.draw(prior, IDENTITY);
      h.reset();
      const error = new RangeError("upload failed");
      let buffers = 0;
      h.gl.createVertexArray = () => failure === "vao" ? null : {};
      h.gl.createBuffer = () => {
        const kind = ++buffers === 1 ? "vertex" : "index";
        return failure === kind ? null : {};
      };
      if (failure === "upload") h.gl.bufferData = target => {
        if (target === h.gl.ELEMENT_ARRAY_BUFFER) throw error;
      };
      const upload = () => h.GLX[create]({ ...tri(), uv: new Float32Array(6) });
      if (failure === "upload") assert.throws(upload, e => e === error);
      else assert.equal(upload(), null);
      assert.equal(h.count("deleteVertexArray"), failure === "vao" ? 0 : 1);
      assert.equal(h.count("deleteBuffer"), buffers - (failure === "index" || failure === "vertex" ? 1 : 0));
      assert.equal(h.count("bufferData", a => a[0] === h.gl.ELEMENT_ARRAY_BUFFER), failure === "upload" ? 1 : 0);
      const binds = h.count("bindVertexArray");
      h.GLX.draw(prior, IDENTITY);
      if (binds) {
        assert.equal(h.count("bindVertexArray"), binds + 1);
        assert.equal(h.calls.filter(([op]) => op === "bindVertexArray").at(-1)[1][0], prior.vao);
      }
    });
  }
}

for (const failure of ["matrix", "color", "upload", "bucket", "none"]) {
  test(`instanced batch owns its buffers until publication (failure: ${failure})`, () => {
    const h = bootGlx(), matrices = Float32Array.from(IDENTITY), colors = new Float32Array(3);
    h.reset();
    const error = new RangeError("allocation failed"), made = [];
    h.gl.createBuffer = () => {
      const kind = ["vertex", "index", "matrix", "color"][made.length];
      if (kind === failure) return null;
      const buffer = { kind };
      made.push(buffer);
      return buffer;
    };
    if (failure === "upload") h.gl.bufferData = (_, src) => { if (src === colors) throw error; };
    const opts = { get cellSize() { if (failure === "bucket") throw error; return 72; } };
    const build = () => h.GLX.createInstancedBatch(tri(), matrices, colors, opts);
    if (failure === "upload" || failure === "bucket") assert.throws(build, e => e === error);
    else if (failure === "none") {
      const batch = build();
      assert.equal(batch.instances, 1);
      assert.equal(h.count("deleteBuffer"), 0);
      h.GLX.freeInstancedBatch(batch);
    } else assert.equal(build(), null);
    assert.equal(h.count("bufferData"), made.length);
    for (const b of made) assert.equal(h.count("deleteBuffer", a => a[0] === b), 1, b.kind);
    assert.equal(h.count("deleteVertexArray"), 1);
    assert.equal(h.calls.filter(([op]) => op === "bindVertexArray").at(-1)[1][0], null);
  });
}

test("a lost context creates nothing and frees nothing twice", () => {
  const h = bootGlx();
  const m = h.GLX.createMesh(tri());
  h.loseContext();
  const before = live(h);
  assert.equal(h.GLX.createMesh(tri()), null);
  h.GLX.freeMesh(m);
  assert.deepEqual(live(h), before);
});

test("healthy chunked mesh churn returns every buffer and VAO", () => {
  const h = bootGlx(), base = live(h);
  for (let i = 0; i < 3; i++) {
    const mesh = h.GLX.createChunkedMesh(chunkedGeo(), 72);
    assert.equal(mesh.chunks.length, 3);
    assert.equal(live(h).Buffer, base.Buffer + 2);
    assert.equal(live(h).VertexArray, base.VertexArray + 1);
    h.GLX.freeChunkedMesh(mesh);
    assert.deepEqual(live(h), base);
  }
});

for (const failure of ["vao", "vertex", "index"]) {
  for (const persistent of [false, true]) test(`chunked ${failure} refusal, persistent=${persistent}, retries once as a plain mesh`, () => {
    const h = bootGlx(), geo = { ...chunkedGeo(), _keepFullGeometry: false };
    const source = { ...geo };
    h.reset();
    let attempts = 0, buffers = 0;
    h.gl.createVertexArray = () => {
      buffers = 0;
      attempts++;
      return failure === "vao" && (persistent || attempts === 1) ? null : {};
    };
    h.gl.createBuffer = () => (++buffers === 1 ? "vertex" : "index") === failure && (persistent || attempts === 1) ? null : {};
    const mesh = h.GLX.createChunkedMesh(geo, 72);
    assert.equal(attempts, 2);
    assert.equal(h.count("bufferData"), persistent ? 0 : 2);
    assert.equal(h.count("bufferSubData"), 0);
    const failures = persistent ? 2 : 1;
    assert.equal(h.count("deleteVertexArray"), failure === "vao" ? 0 : failures);
    assert.equal(h.count("deleteBuffer"), failure === "index" ? failures : 0);
    for (const key of Object.keys(source)) assert.equal(geo[key], source[key], key);
    if (persistent) return assert.equal(mesh, null);
    assert.equal(mesh.chunks, null);
    assert.equal(mesh.count, geo.idx.length);
    h.GLX.begin(h.frame()); h.reset();
    h.GLX.drawChunked(mesh, IDENTITY);
    assert.equal(h.count("drawElements"), 1);
    h.GLX.freeChunkedMesh(mesh);
    assert.equal(h.count("deleteVertexArray"), 1);
    assert.equal(h.count("deleteBuffer"), 2);
  });
}

for (const failBucket of [1, 3]) test(`chunked index allocation failure in bucket ${failBucket} retires unpublished GPU handles`, () => {
  const h = bootGlx(), prior = h.GLX.createMesh(tri());
  h.GLX.begin(h.frame()); h.GLX.draw(prior, IDENTITY);
  const base = live(h), failure = new RangeError("Array buffer allocation failed");
  let buckets = 0;
  h.sandbox.Uint16Array = new Proxy(Uint16Array, {
    construct(T, args) {
      // ChunkBins emits Int32Array buckets; the pad and vertex pack are distinct.
      if (args[0] instanceof Int32Array && ++buckets === failBucket) throw failure;
      return Reflect.construct(T, args);
    },
  });
  assert.throws(() => h.GLX.createChunkedMesh(chunkedGeo(), 72), e => e === failure);
  assert.equal(buckets, failBucket);
  assert.deepEqual(live(h), base, "no caller receives the partial allocation to free later");
  assert.equal(h.calls.filter(([name]) => name === "bindVertexArray").at(-1)[1][0], null);
  const beforeDraw = h.count("bindVertexArray");
  h.GLX.draw(prior, IDENTITY);
  assert.equal(h.count("bindVertexArray"), beforeDraw + 1, "the cached prior VAO must bind again after failure");
});

test("a field of blob shadows and skid stamps states ROAD_BIAS once, and the next program lifts it (perf hunt 6)", () => {
  const h = bootGlx();
  h.GLX.begin(h.frame()); h.reset();
  const M = new Float32Array(16);
  for (let i = 0; i < 22; i++) h.GLX.drawShadow(M, 2.4, 5.8);   // the shadow pass: one per car
  for (let i = 0; i < 30; i++) h.GLX.drawMark(M, 0.3, 0.5);     // per-mark skid fallback
  const POLY = h.gl.POLYGON_OFFSET_FILL;
  const polyCalls = () => h.count("polygonOffset") + h.count("enable", (a) => a[0] === POLY) + h.count("disable", (a) => a[0] === POLY);
  // F5 (#3115): 22 blob shadows batch to one draw; 30 skid stamps stay per-mark.
  const blobDraws = h.count("drawElements") + h.count("drawArrays") + h.count("drawElementsInstanced") - 30;
  assert.equal(blobDraws, 1, "22 blob shadows must be one batched draw, not one per car");
  assert.equal(h.count("drawElements"), 30, "skid stamps still one drawElements each on the fallback path");
  // Before: enable + offset + offset(0,0) + disable around EACH draw = 208 calls.
  assert.ok(polyCalls() <= 2, `polygon-offset state calls for the decal run: ${polyCalls()}`);
  assert.equal(h.count("disable", (a) => a[0] === POLY), 0, "the bias stays on across the decal run");
  // Any other program must not inherit the bias: a sky draw is the next pass.
  h.reset();
  const v3 = [0.5, 0.5, 0.5];
  h.GLX.drawSky({ invViewProj: M, zenith: v3, horizon: v3, sunDir: v3, sunColor: v3, moonDir: v3, moonColor: v3, cityGlow: v3, nightGlow: v3 });
  assert.equal(h.count("disable", (a) => a[0] === POLY), 1, "switching to a non-decal program lifts ROAD_BIAS first");
  const iPoly = h.calls.findIndex((c) => c[0] === "disable" && c[1][0] === POLY);
  const iDraw = h.calls.findIndex((c) => c[0] === "drawArrays");
  assert.ok(iDraw > iPoly, "the bias is lifted before the sky draws");
});

// F5 (#3115): prove the per-car blob-shadow draw cost before / after the batch.
test("GLX blob shadows: 22 cars cost one draw, not 22 (F5 #3115)", () => {
  const h = bootGlx();
  h.GLX.begin(h.frame());
  h.reset();
  const M = new Float32Array(16);
  M[0] = M[5] = M[10] = M[15] = 1;
  for (let i = 0; i < 22; i++) {
    M[12] = i * 3;
    h.GLX.drawShadow(M, 2.4, 5.8);
  }
  // Flush the pending blob run by leaving the shadow program (sky).
  const v3 = [0.5, 0.5, 0.5];
  h.GLX.drawSky({ invViewProj: M, zenith: v3, horizon: v3, sunDir: v3, sunColor: v3, moonDir: v3, moonColor: v3, cityGlow: v3, nightGlow: v3 });
  const allDraws = h.calls.filter((c) => /^draw(Arrays|Elements)/.test(c[0]));
  // Last draw is sky; every earlier draw is a blob-shadow submission.
  assert.ok(allDraws.length >= 2, "blob flush + sky must both draw");
  assert.equal(allDraws.length - 1, 1, "22 blob shadows must flush as a single draw before sky (was one drawElements per car)");
});
