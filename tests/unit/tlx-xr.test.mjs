/* tlx-xr.test.mjs — TLXXr (js/render/three/tlx-xr.js, carved from tlx.js in #7875 PR B3, #7335 P3): the XRWebGLLayer
 * attach with the IWER null-framebuffer remap, foveation, the renderer.info snapshot, one eye's matrices (the WebGPU
 * clip-depth remap), the stereo loop, tlx.js's forwards and the load order. The late-attach generation guard is
 * xr-phase0.test.mjs ("TLX late XR … completion"); the eye loop's re-arm pin is tlx-6577a. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";



const rel = "js/render/three/tlx-xr.js";
const SRC = fs.readFileSync(path.join(ROOT, rel), "utf8");
const TLX = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.core.min.js")).href);

const logs = [];
const FACTORY = vm.runInThisContext("(function (Log, XRWebGLLayer) {" + SRC + "\nreturn TLXXr;\n})", { filename: path.join(ROOT, rel) });
const Log = { info: (...a) => logs.push(a.join(" ")) };
class FakeLayer {
  constructor(session, gl, opts) { this.session = session; this.gl = gl; this.opts = opts; this.framebuffer = session.fbo === undefined ? {} : session.fbo; this.fixedFoveation = 0; }
}
function rig({ gl = { calls: [], makeXRCompatible: async () => {}, FRAMEBUFFER: 0x8d40, bindFramebuffer(t, f) { this.calls.push(["bind", f]); }, viewport() {} }, webgpu = false } = {}) {
  const st = { active: null, calls: [] };
  const renderer = {
    backend: { isWebGPUBackend: webgpu, state: { currentDrawbuffers: new WeakMap() } },
    info: { render: { calls: 7, triangles: 9, points: 0, lines: 1 } },
    setPixelRatio: (r) => st.calls.push(["ratio", r]),
    setSize: (w, h) => st.calls.push(["size", w, h]),
    setRenderTarget: (t) => st.calls.push(["target", t]),
    setViewport: (x, y, w, h) => st.calls.push(["viewport", x, y, w, h]),
  };
  const camera = new THREE.PerspectiveCamera();
  const xr = FACTORY(Log, FakeLayer).create({ renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, canvas: { width: 640, height: 360 }, camera, gl: () => gl,
    remapClipDepth: (out, p) => { for (let i = 0; i < 16; i++) out[i] = p[i]; out[10] = 0.25; },
    setActive: (on) => { st.active = on; } });
  return { xr, st, renderer, camera, gl };
}
const session = (extra = {}) => ({ updateRenderState: async (s) => { session.last = s; }, ...extra });
const eye = (x, w, z = 0) => ({ viewport: { x, y: 0, width: w, height: 100 }, proj: new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 0.3, 100).toArray(),
  view: new THREE.Matrix4().makeTranslation(-z, 0, 0).toArray(), eye: [z, 1.2, 0] });

test("surface: create(), frozen; the instance's members", () => {
  const T = FACTORY(Log, FakeLayer);
  assert.deepEqual(Object.keys(T), ["create"]);
  assert.ok(Object.isFrozen(T));
  assert.deepEqual(Object.keys(rig().xr).sort(), ["applyEye", "attach", "capable", "detach", "getFoveation", "info", "layer",
    "paint", "presenting", "session", "setFoveation", "withEyes"]);
});

test("attach: no GL throws; a layer on the session's render state, _xrActive mirrored, detach clears it", async () => {
  const none = FACTORY(Log, FakeLayer).create({ renderer: {}, isWebGPU: () => false, canvas: null, camera: null, gl: () => null, remapClipDepth() {}, setActive() {} });
  assert.equal(none.capable(), false);
  await assert.rejects(none.attach(session()), /WebGL2 backend/);
  const { xr, st } = rig();
  assert.equal(xr.capable(), true);
  const s = session();
  const layer = await xr.attach(s);
  assert.ok(layer instanceof FakeLayer);
  assert.deepEqual(layer.opts, { antialias: false, alpha: false });
  assert.equal(session.last.baseLayer, layer);
  assert.equal(xr.layer(), layer); assert.equal(xr.session(), s); assert.equal(xr.presenting(), true); assert.equal(st.active, true);
  xr.detach();
  assert.equal(xr.layer(), null); assert.equal(xr.session(), null); assert.equal(xr.presenting(), false); assert.equal(st.active, false);
});

test("IWER null framebuffer: currentDrawbuffers becomes a Map, ratio 1, size from the layer or the canvas", async () => {
  const { xr, st, renderer } = rig();
  await xr.attach(session({ fbo: null }));
  assert.ok(renderer.backend.state.currentDrawbuffers instanceof Map);
  assert.deepEqual(st.calls, [["ratio", 1], ["size", 640, 360]]);
  assert.ok(logs.some((l) => /remapped currentDrawbuffers/.test(l)));
  const real = rig();
  await real.xr.attach(session());
  assert.ok(real.renderer.backend.state.currentDrawbuffers instanceof WeakMap, "a real headset FBO keeps three's WeakMap");
  assert.deepEqual(real.st.calls, []);
});

test("detach restores the pixel ratio and canvas size saved at the null-framebuffer attach", async () => {
  const { xr, st, renderer } = rig();
  renderer.getPixelRatio = () => 2;
  renderer.getSize = (target) => (target && target.set ? target.set(852, 393) : { width: 852, height: 393 });
  await xr.attach(session({ fbo: null }));
  const at = st.calls.length;
  xr.detach();
  assert.equal(st.calls[at][0], "ratio");
  assert.equal(st.calls[at][1], 2);
  assert.equal(st.calls[at + 1][0], "size");
  assert.equal(st.calls[at + 1][1], 852);
  assert.equal(st.calls[at + 1][2], 393);
});

test("IWER remap is undone on detach: the original WeakMap object comes back (#11565 G1)", async () => {
  const { xr, renderer } = rig();
  const orig = renderer.backend.state.currentDrawbuffers;
  await xr.attach(session({ fbo: null }));
  assert.ok(renderer.backend.state.currentDrawbuffers instanceof Map);
  xr.detach();
  assert.equal(renderer.backend.state.currentDrawbuffers, orig, "detach restores three's own WeakMap");
  xr.detach();
  assert.equal(renderer.backend.state.currentDrawbuffers, orig, "a second detach is a no-op");
});

test("a second attach with no detach between keeps three's WeakMap and the first saved ratio and size (#12700)", async () => {
  const { xr, st, renderer } = rig();
  let ratio = 2, size = [852, 393];
  renderer.setPixelRatio = (r) => { ratio = r; st.calls.push(["ratio", r]); };
  renderer.setSize = (w, h) => { size = [w, h]; st.calls.push(["size", w, h]); };
  renderer.getPixelRatio = () => ratio;
  renderer.getSize = (target) => (target && target.set ? target.set(size[0], size[1]) : { width: size[0], height: size[1] });
  const orig = renderer.backend.state.currentDrawbuffers;
  await xr.attach(session({ fbo: null }));
  await xr.attach(session({ fbo: null }));
  assert.ok(renderer.backend.state.currentDrawbuffers instanceof Map, "the second attach still remaps");
  assert.equal(xr.presenting(), true);
  xr.detach();
  assert.ok(renderer.backend.state.currentDrawbuffers instanceof WeakMap, "detach restores a WeakMap, not the substitute Map");
  assert.equal(renderer.backend.state.currentDrawbuffers, orig);
  assert.equal(ratio, 2, "the original pixel ratio comes back");
  assert.deepEqual(size, [852, 393], "the original canvas size comes back");
});

test("foveation: null/false with no layer, clamped to 0..1 on one; info() snapshots renderer.info.render", async () => {
  const { xr } = rig();
  assert.equal(xr.setFoveation(0.5), false); assert.equal(xr.getFoveation(), null);
  await xr.attach(session());
  assert.equal(xr.setFoveation(3), true); assert.equal(xr.getFoveation(), 1);
  assert.equal(xr.setFoveation("x"), true); assert.equal(xr.getFoveation(), 0);
  assert.deepEqual(xr.info(), { calls: 7, triangles: 9, points: 0, lines: 1 });
  const bare = FACTORY(Log, FakeLayer).create({ renderer: {}, isWebGPU: () => false, canvas: null, camera: null, gl: () => null, remapClipDepth() {}, setActive() {} });
  assert.deepEqual(bare.info(), { calls: null, triangles: null, points: null, lines: null });
});

test("applyEye: the eye's matrices on the camera; WebGPU remaps clip depth, WebGL2 does not", () => {
  for (const webgpu of [false, true]) {
    const { xr, camera } = rig({ webgpu });
    const e = eye(0, 100, 0.03);
    xr.applyEye(e);
    assert.equal(camera.projectionMatrix.elements[10], webgpu ? 0.25 : e.proj[10]);
    assert.deepEqual(camera.matrixWorldInverse.toArray(), e.view);
    assert.ok(Math.abs(camera.matrixWorld.elements[12] - 0.03) < 1e-9, "matrixWorld is the view's inverse");
    assert.deepEqual(camera.position.toArray(), [0.03, 1.2, 0]);
  }
});

test("paint: false with no eyes; under withEyes binds the layer FBO, skips a zero-width eye, restores the flat viewport", async () => {
  const { xr, st, gl } = rig();
  assert.equal(xr.paint(() => assert.fail("no eyes"), 852, 393), false);
  const layer = await xr.attach(session());
  const drawn = [];
  const r = xr.withEyes([eye(0, 100), eye(100, 0), eye(100, 100)], () => xr.paint((ei) => drawn.push(ei), 852, 393));
  assert.equal(r, true);
  assert.deepEqual(drawn, [0, 2], "the IWER mono right eye (zero width) is skipped");
  assert.deepEqual(gl.calls, [["bind", layer.framebuffer], ["bind", null]]);
  assert.deepEqual(st.calls, [["target", null], ["viewport", 0, 0, 100, 100], ["viewport", 100, 0, 100, 100], ["viewport", 0, 0, 852, 393]]);
  assert.equal(xr.paint(() => assert.fail("eyes cleared"), 852, 393), false, "withEyes clears the latch");
  assert.throws(() => xr.withEyes([eye(0, 100)], () => { throw new Error("boom"); }), /boom/);
  assert.equal(xr.paint(() => assert.fail("eyes cleared after a throw"), 852, 393), false);
});

test("tlx.js wiring: the backend's XR members, run as shipped, forward to one TLXXr; presentXR drops post for one present", () => {
  // The shipped member block, evaluated as an object literal over a recording _xr (behaviour, not a source pin).
  const from = TLX.indexOf("        // --- WebXR (Phase 0): tlx-xr.js"), to = TLX.indexOf("        begin(frame) {", from);
  const calls = [];
  const rec = (name, ret) => (...a) => { calls.push([name, ...a]); return ret; };
  const ctx = vm.createContext({ post: "chain", _xr: { attach: rec("attach", "p"), detach: rec("detach"), presenting: rec("presenting", true),
    layer: rec("layer", "L"), session: rec("session", "S"), capable: rec("capable", true), setFoveation: rec("setFoveation", true),
    getFoveation: rec("getFoveation", 0.5), info: rec("info", "I"), withEyes: (eyes, fn) => { calls.push(["withEyes", eyes]); return fn(); } } });
  const gfx = vm.runInContext(`({ ${TLX.slice(from, to)} present(o) { this.seen = [post, o]; } })`, ctx);
  assert.deepEqual([gfx.attachXrSession("s"), gfx.detachXrSession(), gfx.xrPresenting(), gfx.xrLayer(), gfx.xrCapable(),
    gfx.setFoveation(2), gfx.getFoveation(), gfx.xrInfo(), gfx._xrLayer, gfx._xrSession],
  ["p", undefined, true, "L", true, true, 0.5, "I", "L", "S"]);
  assert.deepEqual(calls.map((c) => c[0]), ["attach", "detach", "presenting", "layer", "capable", "setFoveation", "getFoveation", "info", "layer", "session"]);
  gfx.presentXR(["e"], undefined);
  assert.equal(JSON.stringify(gfx.seen), "[null,{}]", "present() runs with the post chain off");
  assert.equal(vm.runInContext("post", ctx), "chain", "and gets it back");
});

test("load order: tlx-xr.js is in DEFERRED.three before tlx.js", async () => {
  const M = (await import(pathToFileURL(path.join(ROOT, "tools/manifest.cjs")).href)).default;
  const three = M.DEFERRED.three;
  assert.ok(three.indexOf(rel) >= 0 && three.indexOf(rel) < three.indexOf("js/render/three/tlx.js"));
});
