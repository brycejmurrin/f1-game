/* hunt-tlx-create-undo.test.mjs — hunt F6 (js/render/three/tlx.js).
 * TLX.create attaches a CanvasCssSize observer plus visibilitychange / pageshow / webglcontextrestored
 * listeners, then keeps booting. When a later step threw (an initOwner superseded mid-boot, a failed
 * init) the catch tore down the renderer but left all four attached to a dead backend.
 * three.js cannot boot in the node VM, so this pins the SOURCE: every attach in create() has an undo
 * registered in _createUndo, and the catch runs the list. Mutate any of the four pushes (or the loop) and it fails. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = await readFile(new URL("../../js/render/three/tlx.js", import.meta.url), "utf8");
const create = SRC.slice(SRC.indexOf("async function create(canvas, opts)"), SRC.indexOf("function disposeKeepingContext"));

test("create() registers an undo for every observer/listener it attaches", () => {
  assert.match(create, /const _createUndo = \[\];/);
  assert.match(create, /_createUndo\.push\(function \(\) \{ cssSizeCache\.dispose\(\); \}\);/, "the CSS-size ResizeObserver");
  assert.match(create, /document\.addEventListener\("visibilitychange", onShown = [\s\S]{0,400}?_createUndo\.push\([^;]*document\.removeEventListener\("visibilitychange", onShown\)/, "visibilitychange");
  assert.match(create, /window\.addEventListener\("pageshow", onPageShow = [\s\S]{0,400}?_createUndo\.push\([\s\S]{0,200}?window\.removeEventListener\("pageshow", onPageShow\)/, "pageshow");
  assert.match(create, /canvas\.addEventListener\("webglcontextrestored", onRestored = function[\s\S]{0,900}?_createUndo\.push\([^;]*removeEventListener\("webglcontextrestored", onRestored, false\)/, "webglcontextrestored");
});

test("the create() catch runs the undo list before it hands the canvas to the fallback", () => {
  const catchAt = create.indexOf("} catch (e) {\n      for (let i = _createUndo.length - 1");
  assert.ok(catchAt > 0, "the outer catch loops _createUndo");
  const body = create.slice(catchAt);
  assert.ok(body.indexOf("_createUndo[i]()") < body.indexOf("disposeKeepingContext(_abortRenderer)"), "undo runs before the renderer dispose and _fail()");
  assert.match(body, /return _fail\(/);
});

// Attaches in create() that are deliberately NOT paired with a remove, keyed
// `target.event:handler`. Each needs its reason; anything else unpaired fails.
const UNPAIRED_OK = new Map([
  // Lives on the GPUDevice itself, which dies with the renderer the catch
  // disposes; guarded by _dev.__apexErrHook so a reused device never doubles it.
  ["_dev.uncapturederror:onErr", "device-lifetime hook"],
  // (The pack texture's own "freed" dispose flag moved to tlx-matpack.js with
  // createTextureArray, #7875 PR B2: texture-lifetime, not create()'s.)
  // The scope ledger's drop (#7875): geometry-lifetime, and the handler removes
  // itself on that dispose (TLXShaders.memLedger.onDispose, tlx-mem.js). It is
  // module-level, so a geometry that outlives a failed create() pins no create() scope.
  ["g.dispose:_ledger.onDispose", "geometry-lifetime, self-removing (tlx-mem.js)"],
]);

/** Every `target.add|removeEventListener("ev", handler` in create(), as
 *  `target.ev:handler`. `onX = function ...` names onX; an inline function or
 *  arrow is `<inline>` (it can never be removed, so it can never pair). */
function listenerSites(kind) {
  const re = new RegExp(`([\\w$.]+)\\.${kind}EventListener\\(\\s*"(\\w+)"\\s*,\\s*([^,)]+)`, "g");
  return [...create.matchAll(re)].map((m) => {
    const target = m[1].split(".").pop();
    let h = m[3].trim();
    const named = h.match(/^([\w$.]+)\s*=\s*(?:function|\()/);
    if (named) h = named[1];
    else if (/^(?:function\b|\(|[\w$]+\s*=>)/.test(h)) h = "<inline>";
    return `${target}.${m[2]}:${h}`;
  });
}

test("every addEventListener in create() is paired with its removeEventListener (same target, event, handler)", () => {
  const adds = listenerSites("add");
  const removes = listenerSites("remove");
  assert.ok(adds.length >= 4, "the listener parse found only " + adds.length + " attaches: " + adds);
  const unpaired = adds.filter((a) => !removes.includes(a) && !UNPAIRED_OK.has(a));
  assert.deepEqual(unpaired, [],
    "create() attaches a listener it never removes — register an undo in _createUndo (or its own self-remove):\n  " +
    unpaired.join("\n  "));
  const paired = adds.filter((a) => !UNPAIRED_OK.has(a));
  const removable = removes.filter((r) => adds.includes(r));
  assert.equal(new Set(paired).size, new Set(removable).size, "adds and removes pair one-for-one");
  for (const k of UNPAIRED_OK.keys()) assert.ok(adds.includes(k), `UNPAIRED_OK entry ${k} is stale: drop it`);
});

// #10305: the lazy fx quad and the mirror-glass warm probe are closure-local BufferGeometries created after the
// list exists; each pushes its dispose when created. Each lazy creator is lifted out of the source and run
// against a stub geometry: create (twice: lazy, one geometry) -> run the undo list -> disposed exactly once.
class StubGeo {
  constructor() { this.disposals = 0; }
  setAttribute() {}
  setIndex() {}
  dispose() { this.disposals++; }
}
const STUB_THREE = { BufferGeometry: StubGeo, BufferAttribute: class {} };
function between(from, to) {
  const a = create.indexOf(from), b = create.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, "source markers moved: " + from + " / " + to);
  return create.slice(a, b);
}
function drain(undo) { for (let i = undo.length - 1; i >= 0; i--) undo[i](); }

test("the lazy fx quad registers its dispose on _createUndo once and the undo disposes it", () => {
  const ctx = vm.createContext({ THREE: STUB_THREE, _createUndo: [] });
  const getFxQuad = vm.runInContext("(function () {" + between("let fxQuadGeo = null;", "// Per-record matrix pool") + "; return getFxQuad; })()", ctx, { filename: absSrc("js/render/three/tlx.js") });
  const q = getFxQuad();
  assert.equal(getFxQuad(), q, "lazy: one geometry");
  assert.equal(ctx._createUndo.length, 1, "one undo per created geometry, not per call");
  drain(ctx._createUndo);
  assert.equal(q.disposals, 1);
});

test("the mirror-glass warm probe registers its dispose on _createUndo once and the undo disposes it", () => {
  const ctx = vm.createContext({ THREE: STUB_THREE, _createUndo: [] });
  const block = between("if (!_glassProbeGeo) {", "const gm = fx.mirrorGlassMaterial");
  const make = vm.runInContext("(function () { let _glassProbeGeo = null; return function () { " + block + " return _glassProbeGeo; }; })()", ctx, { filename: absSrc("js/render/three/tlx.js") });
  const g = make();
  assert.equal(make(), g, "lazy: one geometry across warms");
  assert.equal(ctx._createUndo.length, 1);
  drain(ctx._createUndo);
  assert.equal(g.disposals, 1);
});
