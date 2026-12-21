/* tlx-bound-label.test.mjs — #7638 (hunt #7615 row 1). TLX present()'s failure ladder wrote
 * sessionStorage apex26.gfxBound = "webgl2" from persistFail() at every rung that threw, even when a LATER
 * rung recovered and three kept painting. For the rest of the session RendererPicker.liveBackend() (and
 * through it SETTINGS and __apex.diag()) named WebGL2, and Droplets' visor water field, which only the Three
 * final resolve consumes, switched itself off.
 *
 * The REAL ladder runs here: tlx.js from present()'s `let painted = false;` to `_presentN++;`, with the real
 * persistFail(); then the real boundIsGlx / liveThreeApi / liveBackend from js/perf/renderer-picker.js read
 * the same sessionStorage, and the real js/fx/droplets.js asks that liveBackend() whether to build its field.
 * Fails on base (0775efa5): the recovered rung leaves gfxBound = "webgl2". No browser (~0.1 s). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fnSource } from "../helpers/fn-source.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const TLX_SRC = read("js/render/three/tlx.js");
const PICKER_SRC = read("js/perf/renderer-picker.js");

function ladderSource() {
  const a = TLX_SRC.indexOf("let painted = false;");
  const b = TLX_SRC.indexOf("_presentN++;", a);
  assert.ok(a > 0 && b > a && b - a < 12000, "the present() ladder needles moved — check this test, not the code");
  const decl = TLX_SRC.slice(TLX_SRC.indexOf("const persistFail = ("), TLX_SRC.indexOf("=>", TLX_SRC.indexOf("const persistFail = (")));
  const persist = fnSource(TLX_SRC, decl) + ";";
  return { persist, ladder: TLX_SRC.slice(a, b) };
}

function session() {
  const store = {};
  return { store, getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
}

/** Runs one present() through the real ladder. `fails` = how many paint attempts throw before one succeeds. */
function present({ ss, fails, withPost }) {
  const out = { paints: 0, drops: [], refused: 0, postFailures: [] };
  const local = {};
  const ctx = vm.createContext({
    sessionStorage: ss,
    localStorage: { setItem: (k, v) => { local[k] = v; }, getItem: (k) => local[k] ?? null, removeItem: (k) => { delete local[k]; } },
    Log: { warn() {} }, Date, performance: { now: () => 0 },
    _presentWarned: false,
    _softBlit: false, _softReadPending: false,
    // A post chain whose projection is off still takes the canvas branch, so the first paint attempt is the
    // post-only candidate and a throw there exercises the "Post-only death" rung.
    post: withPost ? { present() {} } : null, _postF: { proj: false },
    opts: {}, _cancelSoftBlits() {}, _postStrikes: 0, _postRebuild: false, _postRetryAt: 0,
    postFailure: (why) => out.postFailures.push(why), TLXUtil: { safeDispose() {} },
    unlitMat: "unlit", rawUnlitMat: "raw", skyMesh: null,   // no dome: the direct branch's sky-LUT bake (#14260) skips
    dropTo: (mode) => { out.drops.push(mode); },
    nullMirrorSkip: () => false,
    refuseTab: () => { out.refused++; },
    paintCanvas: () => { if (out.paints++ < fails) throw new Error("rung " + out.paints + " refused"); },
  });
  const { persist, ladder } = ladderSource();
  vm.runInContext(persist + "\n(function () {\n" + ladder + "\n}).call({});", ctx, { filename: absSrc("js/render/three/tlx.js") });
  out.local = local;
  return out;
}

/** The picker's real readers over the same sessionStorage, TLX live on three's WebGPU. */
function picker(ss, api = "webgpu") {
  const ctx = vm.createContext({
    sessionStorage: ss,
    GLX: { __tlx: { backendState: () => ({ api }) } },
    document: { getElementById: () => null },
  });
  const src = ["function boundIsGlx()", "function liveThreeApi()", "function liveBackend()"]
    .map((d) => fnSource(PICKER_SRC, d)).join("\n");
  vm.runInContext(src + "\n;globalThis.liveBackend = liveBackend; globalThis.liveThreeApi = liveThreeApi;", ctx,
    { filename: absSrc("js/perf/renderer-picker.js") });
  return { liveBackend: ctx.liveBackend, liveThreeApi: ctx.liveThreeApi };
}

/** Real Droplets with its RendererPicker.liveBackend wired to the picker above; returns the water field. */
function waterLensWith(rp) {
  const g2d = { clearRect() {}, drawImage() {}, save() {}, restore() {}, resetTransform() {}, translate() {}, scale() {},
    rotate() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, bezierCurveTo() {}, closePath() {}, stroke() {},
    createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }) };
  const el = { id: "fx-droplets", hidden: true, width: 0, height: 0, getContext: () => g2d, setAttribute() {} };
  const document = {
    body: { hasAttribute: (n) => n === "data-helmet-cam", getAttribute: () => null },
    getElementById: (id) => (id === "fx-droplets" ? el : null),
    createElement: () => ({ width: 0, height: 0, hidden: false, setAttribute() {}, getContext: () => g2d }),
  };
  let seed = 0x7638;
  const ctx = vm.createContext({
    Math: Object.assign(Object.create(Math), { random: () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) }),
    Float32Array, Object, document, window: { innerWidth: 852, innerHeight: 393, devicePixelRatio: 3 },
    CockpitOpts: { visor: () => "clear", visorRain: () => "normal", visorRunoff: () => "normal", visorDropSize: () => 1,
      visorRefraction: () => "strong", visorQuality: () => "auto", visorReflections: () => "light" },
    VisorOptics: { tick() {}, clear() {}, lightField: () => null },
    RendererPicker: { liveBackend: rp.liveBackend, liveThreeApi: rp.liveThreeApi },
    GLX: { isMobile: true }, GfxQuality: { current: () => "high" },
  });
  seedLog(ctx);
  vm.runInContext(read("js/render/shared/canvas-css-size.js"), ctx, { filename: absSrc("js/render/shared/canvas-css-size.js") });
  const D = vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
  D.tick(0.06, true, 1, false, 0, false);
  return D.waterLens();
}

test("#7638: a failing first rung and a recovering later rung keep the session bound to three", () => {
  for (const c of [
    { name: "no post chain: canvas throws, unlit rung paints", withPost: false, fails: 1, drops: [1] },
    { name: "no post chain: canvas and unlit throw, raw-unlit rung paints", withPost: false, fails: 2, drops: [1, 2] },
    { name: "post-only death: its canvas repaint throws, unlit rung paints", withPost: true, fails: 2, drops: [1] },
  ]) {
    const ss = session();
    const r = present({ ss, fails: c.fails, withPost: c.withPost });
    assert.equal(r.paints, c.fails + 1, c.name + ": the recovering rung painted");
    assert.deepEqual(r.drops, c.drops, c.name + ": the ladder stepped down as expected");
    assert.equal(r.refused, 0, c.name + ": a recovered rung never refuses the tab");
    assert.match(r.local["apex26.gfxTlxFail"] || "", /refused/, c.name + ": the failure is recorded for renderer-boot.js and the gfx debug overlay");
    assert.ok(r.local["apex26.gfxTlxFail"], c.name + ": gfxTlxFail still names the failure");
    assert.equal(ss.store["apex26.gfxBound"], undefined, c.name + ": gfxBound is not written while three still paints");
    const rp = picker(ss);
    assert.equal(rp.liveBackend(), "three", c.name + ": liveBackend() names three");
    assert.ok(waterLensWith(rp), c.name + ": the visor water field stays on");
  }
});

test("#7638 control: every rung refused still refuses the tab, and the GLX bind owns the label", () => {
  const ss = session();
  const r = present({ ss, fails: 99, withPost: false });
  assert.equal(r.refused, 1, "the last rung's refusal reloads through refuseTab (gfxClaimFail / tlxAutoGL)");
  // The GLX path that actually binds writes the label itself (renderer-boot.js), and the picker reads it.
  ss.setItem("apex26.gfxBound", "webgl2");
  const rp = picker(ss);
  assert.equal(rp.liveBackend(), "webgl2");
  assert.equal(waterLensWith(rp), null, "on GLX the Three-only water field stays off");
});
