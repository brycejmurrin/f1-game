// Street-circuit edge (#7704): one-colour sponsor wraps, a debris fence, no grass.
//
// WHY THIS EXISTS. The city-circuit research gallery (2026-11-30) put real
// Monaco and Baku beside our shots: the real edge is a ~1.1 m barrier in long
// single-colour sponsor wraps with bare galvanised or concrete between them, a
// 3-4 m mesh debris fence over it, and pavement rather than a grass verge. Ours
// cycled national-colour stripes every 12 m, had a fence on a few short runs,
// and laid grass. The engine now reads `barrier.wraps` / `barrier.fence` off the
// def (TrackSceneryData.wrapColour; build-props.js street pass; structures.js
// wall opts), and this file holds Monaco and Baku to it.
//
// Pure Node: tools/lib/track-build-vm.cjs runs the real track build, no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runInContext } from "node:vm";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

const ctx = buildContext();
const T = ctx.Tracks;
const same = (a, b) => a && b && a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
const colOfKey = (key) => {
  // `street-barrier-hi|r,g,b|d` carries its colour in the key.
  const m = /^street-barrier-hi\|([\d.,]+)\|/.exec(key || "");
  return m ? m[1].split(",").map(Number) : null;
};

const built = new Map();
function build(id) {
  if (!built.has(id)) {
    const t = T.build(T.LIST.find((d) => d.id === id));
    ctx.trim(0);
    built.set(id, ctx.release(t));
  }
  return built.get(id);
}

test("wrapColour: long one-colour blocks with the bare base between them", () => {
  const { wrapColour } = runInContext("TrackSceneryData", ctx.sandbox);
  const R = [1, 0, 0], G = [0, 1, 0], B = [0.5, 0.5, 0.5];
  const spec = { wraps: [R, G], base: B, wrapM: 20 };
  assert.equal(wrapColour({}, 5), null, "no wraps keeps the caller's livery");
  assert.deepEqual([0, 19, 20, 40, 60, 80, 100].map((s) => wrapColour(spec, s)), [R, R, G, B, R, G, B]);
  assert.deepEqual(wrapColour({ wraps: [R, G], wrapM: 10 }, 15), G, "no base: every block wrapped");
});

for (const id of ["monaco", "baku"]) {
  test(`${id}: the street barrier wears the def's sponsor wraps, not stripes`, () => {
    const t = build(id), bt = t.def.barrier;
    assert.ok(Array.isArray(bt.wraps) && bt.wraps.length >= 2, `${id}: def.barrier.wraps`);
    const allowed = [bt.base, ...bt.wraps];
    const seen = new Set();
    let panels = 0;
    for (const nd of t.graph.nodes) {
      if (!nd.meta || nd.meta.kind !== "streetBarrier") continue;
      panels++;
      const col = nd.col || colOfKey(nd.model);
      assert.ok(allowed.some((c) => same(c, col)), `${id}: panel at k=${nd.meta.k} is ${col}, not a wrap or the base`);
      seen.add(col.join(","));
    }
    assert.ok(panels > 100, `${id}: ${panels} street panels`);
    assert.ok(seen.size >= 3, `${id}: ${seen.size} liveries; wraps plus the bare base expected`);
    assert.ok(!seen.has(bt.b.join(",")), `${id}: the old stripe colour b is still on the barrier`);
  });

  test(`${id}: a mesh debris fence runs the lap behind the barrier`, () => {
    const t = build(id), n = t.n, pit = t.pit;
    for (const side of [-1, 1]) {
      const ks = new Set();
      for (const nd of t.graph.nodes) {
        const m = nd.meta;
        if (m && m.kind === "fence" && m.side === side) ks.add(m.k);
      }
      // Nodes the panels line (not the pit complex's), and how many of them
      // have a fence post within 8 m.
      const reach = Math.ceil(8 / (t.total / n));
      let lined = 0, fenced = 0;
      for (let k = 0; k < n; k++) {
        if (pit && side === pit.side && pit.keep[k] > 0) continue;
        lined++;
        for (let d = -reach; d <= reach; d++) if (ks.has(((k + d) % n + n) % n)) { fenced++; break; }
      }
      assert.ok(fenced / lined > 0.9, `${id} side ${side}: fence beside ${fenced}/${lined} lined nodes`);
    }
  });

  test(`${id}: no grass beyond the street edge`, () => {
    assert.equal(build(id).def.terrainMat, "CONCRETE");
  });
}

test("monaco: the circuit's own Armco is 1.1 m and wrapped", () => {
  const t = build("monaco"), bt = t.def.barrier;
  const walls = t.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "wall" && /^wall\|0\.22\|1\.1\|/.test(nd.model));
  assert.ok(walls.length > 200, `${walls.length} 1.1 m Armco slabs`);
  const wrapped = walls.filter((nd) => bt.wraps.some((c) => nd.model.startsWith(`wall|0.22|1.1|${c.join(",")}|`)));
  assert.ok(wrapped.length > walls.length * 0.5, `${wrapped.length}/${walls.length} slabs in a sponsor wrap`);
});
