/* tlx-mem-scope.test.mjs — TLXShaders.memScope ledger + memCensus byScope (#6958, #6920 U3.4). JS-object arithmetic only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";

const ctx = vm.createContext({ Math, Set, Object, Array, WeakRef });
ctx.window = ctx;
vm.runInContext(fs.readFileSync(new URL("../../js/render/three/tlx-util.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-util.js") });   // TLXUtil.isWebGPUBackend (#11765)
vm.runInContext(fs.readFileSync(new URL("../../js/render/three/tlx-mem.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-mem.js") });
const { memCensus, memScope } = ctx.TLXShaders;

function tlx(objs) {
  const tracked = new Set(objs.map((o) => new WeakRef(o)));
  return { THREE, ctxLost: () => false, renderer: { backend: null, _textures: { _tracked: tracked, get: () => ({}) }, info: { memory: {} }, domElement: null } };
}
const tex = (w, scope) => {
  const t = new THREE.DataTexture(new Uint8Array(w * w * 4), w, w);
  t.generateMipmaps = false;
  if (scope) t.__tlxScope = scope;
  return t;
};

test("memScope: set/current, unknown coerces to boot, push/pop nest", () => {
  assert.ok(memScope);
  assert.equal(memScope.current(), "boot");
  memScope.set("race"); assert.equal(memScope.current(), "race");
  memScope.set("nonsense"); assert.equal(memScope.current(), "boot");
  memScope.set("circuit");
  memScope.push("garage"); assert.equal(memScope.current(), "garage");
  memScope.push("garage"); memScope.pop("race"); assert.equal(memScope.current(), "garage", "a pop of another name is ignored");
  memScope.pop("garage"); assert.equal(memScope.current(), "circuit");
  memScope.pop("garage"); assert.equal(memScope.current(), "circuit", "an unmatched pop is a no-op");
  memScope.set("boot");
});

test("byScope: one entry per scope with the right bytes; sums to the texture total", () => {
  const a = tex(8, "circuit"), b = tex(16, "race"), c = tex(32, "garage"), d = tex(4, null);
  const r = memCensus(tlx([a, b, c, d]));
  assert.equal(r.byScope.circuit.bytes, 8 * 8 * 4);
  assert.equal(r.byScope.race.bytes, 16 * 16 * 4);
  assert.equal(r.byScope.garage.bytes, 32 * 32 * 4);
  assert.equal(r.byScope.boot.bytes, 4 * 4 * 4, "an unstamped texture reads boot");
  assert.equal(r.byScope.boot.count, 1);
  const sum = Object.values(r.byScope).reduce((s, x) => s + x.bytes, 0);
  assert.equal(sum, r.bytes - r.byKind.buffers);
});

test("byScope geometry: a shared ArrayBuffer counts once", () => {
  const buf = new ArrayBuffer(400);
  const mk = (s) => ({ __tlxScope: s, attributes: { position: { array: new Float32Array(buf, 0, 50) }, normal: { array: new Float32Array(buf, 200, 50) } }, index: null });
  const g1 = mk("race"), g2 = mk("race"), g3 = { __tlxScope: "circuit", attributes: { position: { array: new Float32Array(10) } }, index: { array: new Uint16Array(6) } };
  const geoReg = [g1, g2, g3].map((g) => new WeakRef(g));
  const r = memCensus(tlx([]), 0, { geoReg });
  assert.equal(r.byScope.race.geoBytes, 400);
  assert.equal(r.byScope.circuit.geoBytes, 40 + 12);
  assert.equal(r.byScope.race.geoCount, 2);
});

// #11835 D1/D2: the backend's own memScope and its keep-context dispose, read from tlx.js and run against the real ledger.
const TLX_SRC = fs.readFileSync(new URL("../../js/render/three/tlx.js", import.meta.url), "utf8");

test("#11835 D2: the backend's memScope() is read-only and equals TLXShaders.memScope.current()", () => {
  const m = TLX_SRC.match(/\n\s*memScope: ([^\n]+),\n/);
  assert.ok(m, "the backend's memScope member moved — check this test, not the code");
  const read = vm.runInContext("(" + m[1] + ")", ctx, { filename: absSrc("js/render/three/tlx.js") });
  for (const step of [() => memScope.set("race"), () => memScope.push("garage"), () => memScope.pop("garage"), () => memScope.set("boot")]) {
    step();
    assert.equal(read(), memScope.current());
  }
  read("circuit", "push");
  assert.equal(memScope.current(), "boot", "arguments write nothing: writers call TLXShaders.memScope directly");
});

test("#11835 D1: a keep-context dispose that skips r.dispose() leaves the ledger counting; the normal path releases", () => {
  const dispose = vm.runInContext("(" + fnSource(TLX_SRC, "function disposeKeepingContext(r) {") + ")", ctx,
    { filename: absSrc("js/render/three/tlx.js") });
  const { memLedger } = ctx.TLXShaders;
  const live = () => Object.values(memLedger.census()).reduce((s, r) => s + r.live, 0);
  memLedger.release(null, { forget: true });
  const held = [{}, {}, {}];
  held.forEach((o) => memLedger.own("texture", o, "race"));
  assert.equal(live(), 3);

  // WebGL backend with no extensions.get: the lose-context lookup cannot be neutered, so three's objects stay alive.
  let disposed = 0;
  dispose({ backend: { isWebGPUBackend: false, extensions: {} }, dispose() { disposed++; } });
  assert.equal(disposed, 0, "the renderer is not disposed on this branch");
  assert.equal(live(), 3, "the ledger still counts the objects the skipped dispose leaked");

  // Normal WebGL path: extensions.get is neutered, three disposes, the ledger forgets.
  const ext = { get: () => null };
  dispose({ backend: { isWebGPUBackend: false, extensions: ext }, dispose() { disposed++; } });
  assert.equal(disposed, 1);
  assert.equal(live(), 0, "the normal path releases the ledger entries");
  assert.equal(held.length, 3);
});
