/* tlx-scope-ledger.test.mjs — TLXShaders.memLedger, the TLX resource-scope registry (#7335 P2, #7875).
 * A track switch opens a new "circuit" generation; once the old track's release helpers ran (each ends in three's
 * `dispose` event, which tlx.js's _regGeo wires to drop()), the old generation's census is 0. JS objects only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";

function load() {
  const ctx = vm.createContext({ Math, Set, Map, WeakMap, WeakRef, Object, Array, String });
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(new URL("../../js/render/three/tlx-util.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-util.js") });   // TLXUtil.isWebGPUBackend (#11765)
  vm.runInContext(fs.readFileSync(new URL("../../js/render/three/tlx-mem.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-mem.js") });
  return ctx.TLXShaders;
}

// The tlx.js _regGeo wiring, reproduced: own under the ambient scope, drop on three's dispose event (memLedger.onDispose).
function backend(T) {
  const L = T.memLedger;
  return {
    geo() {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
      L.own("geometry", g, T.memScope.current());
      g.addEventListener("dispose", L.onDispose);
      return g;
    },
  };
}

test("track switch: the old circuit generation's census is 0 once its meshes are freed", () => {
  const T = load(), b = backend(T);
  T.memScope.set("circuit");
  const oldTrack = [b.geo(), b.geo(), b.geo()];
  assert.deepEqual(JSON.parse(JSON.stringify(T.memLedger.census().circuit)), { live: 3, stale: 0, byKind: { geometry: 3 } });
  T.memScope.set("circuit");          // loadTrack: the next track opens a new generation
  assert.equal(T.memLedger.census().circuit.stale, 3, "the old track reads stale until freed");
  const newTrack = [b.geo(), b.geo()];
  for (const g of oldTrack) g.dispose();   // Tracks.free → disposeGeometry / safeDispose → three's dispose event
  const c = T.memLedger.census().circuit;
  assert.equal(c.stale, 0, "old-generation census after the switch");
  assert.equal(c.live, newTrack.length);
});

test("a leaked old-track geometry reads stale; release(staleOnly) drains it through the bound releaser", () => {
  const T = load(), b = backend(T);
  T.memScope.set("circuit");
  const leaked = b.geo();
  T.memScope.set("circuit");
  const fresh = b.geo();
  assert.equal(T.memLedger.census().circuit.stale, 1);
  const seen = [];
  const unbind = T.memLedger.bind({ geometry: (g) => { seen.push(g); g.dispose(); } });
  const r = T.memLedger.release("circuit", { staleOnly: true });
  assert.equal(r.released, 1);
  assert.deepEqual(seen, [leaked], "the releaser got the stale object only");
  assert.equal(T.memLedger.census().circuit.stale, 0);
  assert.ok(T.memLedger.has(fresh), "the current generation is untouched");
  unbind();
  let disposed = 0; fresh.addEventListener("dispose", () => disposed++);
  assert.equal(T.memLedger.release("circuit").released, 1);
  assert.equal(disposed, 0, "unbound: forget only, the disposal funnel stays the backend's (TLXUtil)");
  assert.equal(T.memLedger.census().circuit, undefined, "an empty scope leaves the census");
});

test("forget drops every scope without disposing (renderer teardown); own is idempotent", () => {
  const T = load(), b = backend(T);
  T.memScope.set("race");
  const g = b.geo();
  T.memLedger.own("geometry", g, "circuit");   // already owned: no second entry, no scope move
  let disposed = 0; g.addEventListener("dispose", () => disposed++);
  T.memScope.push("garage"); b.geo(); T.memScope.pop("garage");
  assert.equal(T.memLedger.census().race.live, 1);
  assert.equal(T.memLedger.census().garage.live, 1);
  assert.equal(T.memLedger.release(null, { forget: true }).released, 2);
  assert.equal(disposed, 0);
  assert.deepEqual(Object.keys(T.memLedger.census()), []);
});

test("memCensus carries the ledger census", () => {
  const T = load(), b = backend(T);
  T.memScope.set("circuit"); b.geo();
  const tlx = { THREE, ctxLost: () => false, renderer: { backend: null, _textures: { _tracked: new Set(), get: () => ({}) }, info: { memory: {} }, domElement: null } };
  assert.equal(T.memCensus(tlx).ledger.circuit.live, 1);
});

