/* tlx-warmprobe.test.mjs — characterization pin for TLX's warm-probe helpers (compileWarmProbe and its _warmProbes
 * cache, lineIndex, _layoutKey), written BEFORE they moved out of tlx.js into their own TLXWarmProbe module (#9718 m3,
 * #7151). Stub THREE / TLXUtil and a fake compileAsync: the per-(geo, mat, sx) probe mesh cache, pending balanced across
 * awaits and a rejected compile, a dispose during a compile releasing only after it settles, the listeners removed once;
 * lineIndex's (i, i+1, i+2) triples, Uint16 up to cap 65535 and Uint32 above, the no-op when the index already covers
 * the cap; _layoutKey's sorted attribute key with no index term. rig()'s loader is the only part that knows where the
 * helpers live (since the move: TLXWarmProbe.create, given the getter TLX.create passes); the move re-pointed the loader
 * alone, and every test body is unchanged across it. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

class Emitter {
  constructor() { this.l = new Map(); }
  addEventListener(t, f) { (this.l.get(t) || this.l.set(t, []).get(t)).push(f); }
  removeEventListener(t, f) { const a = this.l.get(t) || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); }
  count(t) { return (this.l.get(t) || []).length; }
  dispatch(t) { for (const f of [...(this.l.get(t) || [])]) f({ type: t }); }
}
class Mesh {
  constructor(geometry, material) {
    this.geometry = geometry; this.material = material; this.frustumCulled = true; this.scale = { x: 1 }; this.mw = 0;
  }
  updateMatrixWorld(force) { if (force) this.mw++; }
}
class BufferAttribute {
  constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; }
}
const THREE = { Mesh, BufferAttribute };

function rig({ capMs } = {}) {
  const dropped = [], warned = [];
  const Log = { warn: (ns, msg) => warned.push([ns, msg]) };
  const TLXUtil = { dropRenderObject: (m) => dropped.push(m) };
  const compiles = [];
  let gate = null, reject = false;
  let renderer;
  const camera = { cam: 1 }, scene = { scn: 1 };
  const setRenderer = () => {
    renderer = {
      async compileAsync(m, c, s) {
        compiles.push({ m, c, s });
        if (gate) await gate;
        if (reject) throw new Error("injected");
      },
    };
  };
  const rel = "js/render/three/tlx-warmprobe.js";
  const ctx = vm.createContext({ TLXUtil, Log, Math, Object, Map, Set, String, WeakMap, Uint16Array, Uint32Array, setTimeout, clearTimeout });
  vm.runInContext(read(rel) + "\nglobalThis.TLXWarmProbe = TLXWarmProbe;", ctx, { filename: absSrc(rel) });
  const h = ctx.TLXWarmProbe.create({ THREE, renderer: () => renderer, camera, scene, capMs });
  setRenderer();
  return { ...h, renderer: () => renderer, compiles, dropped, warned, camera, scene, hold: (p) => { gate = p; }, reject: (on) => { reject = on; } };
}

test("compileWarmProbe: one probe mesh per (geo, mat, sx), cached, unculled, scaled, compiled on camera+scene", async () => {
  const r = rig();
  const geo = new Emitter(), mat = new Emitter(), mat2 = new Emitter();
  await r.compileWarmProbe(geo, mat);
  await r.compileWarmProbe(geo, mat, -1);
  await r.compileWarmProbe(geo, mat);
  await r.compileWarmProbe(geo, mat2);
  assert.equal(r.compiles.length, 4, "every call compiles");
  const [a, b, c, d] = r.compiles.map((x) => x.m);
  assert.equal(a, c, "the sx=1 mesh is reused");
  assert.notEqual(a, b);
  assert.notEqual(a, d, "a second material gets its own probe");
  assert.equal(a.geometry, geo); assert.equal(a.material, mat);
  assert.equal(a.frustumCulled, false);
  assert.equal(a.scale.x, 1); assert.equal(b.scale.x, -1);
  assert.equal(a.mw, 1, "matrixWorld updated once, at creation");
  assert.equal(r.compiles[0].c, r.camera); assert.equal(r.compiles[0].s, r.scene);
  assert.equal(geo.count("dispose"), 2, "one listener per (geo, mat) probe, not per call");
  assert.equal(mat.count("dispose"), 1);
});

test("compileWarmProbe: a dispose with no compile in flight drops the render objects, nulls the meshes, removes listeners", async () => {
  const r = rig();
  const geo = new Emitter(), mat = new Emitter();
  await r.compileWarmProbe(geo, mat);
  await r.compileWarmProbe(geo, mat, -1);
  const [m1, m2] = r.compiles.map((x) => x.m);
  mat.dispatch("dispose");
  assert.deepEqual(r.dropped, [m1, m2]);
  assert.equal(m1.geometry, null); assert.equal(m1.material, null); assert.equal(m2.geometry, null);
  assert.equal(geo.count("dispose"), 0); assert.equal(mat.count("dispose"), 0);
  await r.compileWarmProbe(geo, mat);
  assert.notEqual(r.compiles[2].m, m1, "a released probe is rebuilt, not reused");
});

test("compileWarmProbe: a dispose during a compile waits for it; pending stays balanced through a rejection", async () => {
  const r = rig();
  const geo = new Emitter(), mat = new Emitter();
  let open; r.hold(new Promise((res) => { open = res; }));
  const p1 = r.compileWarmProbe(geo, mat), p2 = r.compileWarmProbe(geo, mat);
  await Promise.resolve();
  geo.dispatch("dispose");
  assert.equal(r.dropped.length, 0, "nothing dropped while two compiles are pending");
  assert.equal(geo.count("dispose"), 0, "listeners leave at once");
  assert.equal(r.compiles[0].m.geometry, geo, "the mesh keeps its geometry while compiling");
  r.reject(true);
  open();
  await assert.rejects(p1, /injected/);
  await assert.rejects(p2, /injected/);
  assert.equal(r.dropped.length, 1, "released once, after the last compile settled");
  assert.equal(r.compiles[0].m.geometry, null);
});

test("compileWarmProbe: a compile that never settles releases the warm after capMs as false, logs once, and keeps the probe pending", async () => {
  const r = rig({ capMs: 20 });
  const geo = new Emitter(), mat = new Emitter();
  mat.name = "rigMat";
  let open; r.hold(new Promise((res) => { open = res; }));
  const t0 = Date.now();
  const done = await r.compileWarmProbe(geo, mat);   // resolves at the cap although the compile is still held
  assert.equal(Date.now() - t0 >= 15, true, "it waited for the cap, not less");
  assert.equal(done, false, "a capped probe reports not-compiled, so the rig warm does not mark it warm");
  assert.equal(await r.compileWarmProbe(new Emitter(), new Emitter()), false, "a second held probe caps too");
  assert.equal(r.warned.length, 1, "only the first cap logs");
  assert.deepEqual(r.warned.map(([ns]) => ns), ["gfx"]);
  assert.equal(r.warned[0][1].split("rigMat").length, 2, "the log names the material");
  geo.dispatch("dispose");
  assert.equal(r.dropped.length, 0, "the timed-out compile still holds its probe: no drop under the compiler");
  r.reject(true);
  open();   // a rejection after the cap has no awaiter left and must not surface as unhandled
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(r.dropped.length, 1, "released once the compile itself settled");
  assert.equal(r.warned.length, 1);
});

test("compileWarmProbe: a compile inside the cap logs nothing and clears its timer", async () => {
  const r = rig({ capMs: 20 });
  assert.equal(await r.compileWarmProbe(new Emitter(), new Emitter()), true);
  await new Promise((res) => setTimeout(res, 40));
  assert.deepEqual(r.warned, []);
});

test("lineIndex: (i, i+1, i+2) triples at full capacity, Uint16 up to cap 65535, Uint32 above", () => {
  const r = rig();
  const slot = (cap) => ({ cap, geo: { index: null, setIndex(a) { this.index = a; } } });
  const s = slot(5);
  r.lineIndex(s);
  assert.equal(s.geo.index.itemSize, 1);
  assert.deepEqual([...s.geo.index.array], [0, 1, 2, 1, 2, 3, 2, 3, 4]);
  assert.equal(s.geo.index.array.constructor.name, "Uint16Array");
  const at = slot(65535); r.lineIndex(at);
  assert.equal(at.geo.index.array.constructor.name, "Uint16Array", "65535 is the last Uint16 cap (0xffff stays the restart)");
  assert.equal(at.geo.index.count, 65533 * 3);
  const over = slot(65536); r.lineIndex(over);
  assert.equal(over.geo.index.array.constructor.name, "Uint32Array");
  const tiny = slot(1); r.lineIndex(tiny);
  assert.equal(tiny.geo.index.count, 0, "cap < 3: an empty index, not a negative length");
});

test("lineIndex: no new index while the current one covers the cap; a grown cap rebuilds", () => {
  const r = rig();
  const s = { cap: 6, geo: { index: null, sets: 0, setIndex(a) { this.index = a; this.sets++; } } };
  r.lineIndex(s);
  const first = s.geo.index;
  r.lineIndex(s);
  assert.equal(s.geo.index, first, "same attribute: the old GPU buffer is not orphaned");
  s.cap = 4; r.lineIndex(s);
  assert.equal(s.geo.sets, 1, "a smaller cap keeps the bigger index");
  s.cap = 10; r.lineIndex(s);
  assert.equal(s.geo.sets, 2);
  assert.equal(s.geo.index.count, 24);
});

test("_layoutKey: sorted attribute names, array type, itemSize and normalized; no index term", () => {
  const r = rig();
  const g = {
    attributes: {
      uv: { array: new Float32Array(4), itemSize: 2 },
      position: { array: new Float32Array(6), itemSize: 3 },
      color: { array: new Uint8Array(8), itemSize: 4, normalized: true },
      gone: { array: null, itemSize: 3 },
    },
    index: { array: new Uint32Array(3) },
  };
  assert.equal(r._layoutKey(g), "|color:Uint8Array4n|gone:?3|position:Float32Array3|uv:Float32Array2");
  assert.equal(r._layoutKey({ ...g, index: { array: new Uint16Array(3) } }), r._layoutKey(g));
  assert.equal(r._layoutKey({ attributes: {} }), "");
});

// #16427: iOS Safari up to 27.2 builds the GPU program at the first draw, so a probe that is only compiled still froze
// the first skid mark, glow or mirror frame.
function drawRig() {
  const r = rig();
  const renders = [];
  const layers = () => ({ mask: 1, set(n) { this.mask = (1 << n) | 0; } });
  r.camera.layers = layers();
  const kids = [];
  r.scene.add = (m) => kids.push(m); r.scene.remove = (m) => kids.splice(kids.indexOf(m), 1);
  let rt = "before", fail = false;
  Object.assign(r.renderer(), { autoClear: true, getRenderTarget: () => rt, setRenderTarget: (x) => { rt = x; },
    render() { renders.push(kids.filter((m) => m.layers.mask === r.camera.layers.mask)); if (fail) throw new Error("lost"); } });
  const scissor = { clone: () => ({}), copy() {}, set() {} };
  const target = { scissor, scissorTest: false };
  const probe = async (sx) => {
    const geo = new Emitter(), mat = new Emitter();
    geo.drawRange = { start: 2, count: 7 }; geo.setDrawRange = (start, count) => { geo.drawRange = { start, count }; };
    await r.compileWarmProbe(geo, mat, sx, true);
    const m = r.compiles.at(-1).m; m.layers = layers();
    return { geo, mat, m };
  };
  return { ...r, renders, kids, target, probe, rt: () => rt, fail: () => { fail = true; } };
}
test("drawWarmProbes: one draw per probe compiled since the last call, none twice, none for a released probe", async () => {
  const r = drawRig();
  const a = await r.probe(1), b = await r.probe(-1), gone = await r.probe(1);
  gone.mat.dispatch("dispose");
  assert.equal(r.drawWarmProbes(r.target), 2);
  assert.deepEqual(r.renders.map((k) => k.length), [2]);
  assert.ok(r.renders[0].includes(a.m) && r.renders[0].includes(b.m));
  assert.deepEqual([r.kids.length, a.geo.drawRange, r.camera.layers.mask, r.rt()], [0, { start: 2, count: 7 }, 1, "before"], "state restored");
  assert.deepEqual([a.m.layers.mask, b.m.layers.mask], [1, 1], "back on the camera's layer: compileAsync skips a mesh it cannot see");
  assert.equal(r.drawWarmProbes(r.target), 0, "already drawn");
  await r.probe(1);
  assert.equal(r.drawWarmProbes(null), 0, "no draw warm here: forgotten");
  assert.equal(r.drawWarmProbes(r.target), 0);
  await r.compileWarmProbe(new Emitter(), new Emitter());
  assert.equal(r.drawWarmProbes(r.target), 0, "a probe compiled without `draw` is never drawn");
  assert.equal(r.renders.length, 1);
});
test("drawWarmProbes: a render that throws is logged, restores its state and does not stop the warm", async () => {
  const r = drawRig();
  const a = await r.probe(1); r.fail();
  assert.equal(r.drawWarmProbes(r.target), 0);
  assert.equal(a.m.layers.mask, 1);
  assert.equal(r.warned.length, 1);
  assert.deepEqual([r.kids.length, r.camera.layers.mask, r.rt(), r.renderer().autoClear], [0, 1, "before", true]);
});
test("drawWarmProbes: a probe disposed while it recompiles is not drawn", async () => {
  const r = drawRig();
  const a = await r.probe(1);
  let open; r.hold(new Promise((res) => { open = res; }));
  const again = r.compileWarmProbe(a.geo, a.mat, 1, true);
  a.geo.dispatch("dispose");
  assert.equal(r.drawWarmProbes(r.target), 0);
  open(); await again;
  assert.equal(r.drawWarmProbes(r.target), 0);
  assert.equal(r.renders.length, 0);
});
