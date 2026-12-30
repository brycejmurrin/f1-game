import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

// LampChunks is the ONE home of per-chunk lamp selection (nearest-K whose
// radius reaches the chunk AABB, capped by the 0..1 knob) shared by GLX and
// WGX. This suite pins the algorithm and the invalidation contract the
// renderers rely on: same (lights identity, knob) -> the SAME table object
// (bake once), new lights array or moved knob -> a fresh bake.

const require = createRequire(import.meta.url);
const MAN = require(join(ROOT, "tools/manifest.cjs"));
const SRC_PATH = (MAN.PATHS && MAN.PATHS.LAMP_CHUNKS) || "js/render/shared/lamp-chunks.js";

// LampChunks reads LightBudget.CHUNK at eval and Frustum.aabbDist2 at call time
// (both manifest FULL entries that load before it).
const DEPS = ["js/render/shared/light-budget.js", "js/render/shared/frustum.js"]
  .map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
const LampChunks = new Function(
  DEPS + "\n" + readFileSync(join(ROOT, SRC_PATH), "utf8") + "; return LampChunks;"
)();

// A stride-15 lamp record: [x,y,z, r,g,b, rad, ...8 zeros].
function lampSet(recs) {
  const L = new Float32Array(recs.length * 15);
  recs.forEach(([x, y, z, rad], i) => {
    const o = i * 15;
    L[o] = x; L[o + 1] = y; L[o + 2] = z; L[o + 6] = rad;
  });
  return L;
}
const chunk = (mn, mx) => ({ min: mn, max: mx });

test("selection is nearest-first among lamps whose radius reaches the AABB", () => {
  // Chunk spans x 0..10; lamps along +x at growing distance, one out of reach,
  // one with a dead radius. Distances from the AABB face at x=10.
  const lights = lampSet([
    [40, 0, 0, 50],   // idx 0, d=30
    [12, 0, 0, 50],   // idx 1, d=2  (nearest)
    [25, 0, 0, 50],   // idx 2, d=15
    [200, 0, 0, 5],   // idx 3, out of reach (d=190 > rad 5)
    [11, 0, 0, 0],    // idx 4, rad 0 — never selectable
    [5, 0, 0, 50],    // idx 5, INSIDE the box, d=0 (first)
  ]);
  const t = LampChunks.buildTable(lights, [chunk([0, -1, -1], [10, 1, 1])], 1);
  assert.deepEqual(Array.from(t.lists[0]), [5, 1, 2, 0]);
});

test("the cap formula: full at the ends, proportional between, floored at 8", () => {
  assert.equal(LampChunks.CAP, 24);
  assert.equal(LampChunks.capFor(1), 24);
  assert.equal(LampChunks.capFor(0), 24);      // 0 never reaches the bake (feature off)
  assert.equal(LampChunks.capFor(0.5), 12);
  assert.equal(LampChunks.capFor(0.05), 8);    // floor keeps a chunk's own lamp
  assert.equal(LampChunks.capFor(0.999), 24);
});

test("buildTable truncates each chunk's list at the knob's cap", () => {
  const recs = [];
  for (let i = 0; i < 30; i++) recs.push([i, 0, 0, 100]);
  const lights = lampSet(recs);
  const full = LampChunks.buildTable(lights, [chunk([0, 0, 0], [1, 1, 1])], 1);
  assert.equal(full.lists[0].length, 24);
  const half = LampChunks.buildTable(lights, [chunk([0, 0, 0], [1, 1, 1])], 0.5);
  assert.equal(half.lists[0].length, 12);
});

test("bounded selection matches the stable full-sort lists and packed bytes", () => {
  // Independent legacy oracle: keep ALL reaching records, stable-sort, truncate.
  const Frustum = new Function(DEPS + "; return Frustum;")();
  let seed = 0x26f1;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const lights = lampSet(Array.from({ length: 180 }, () => [
    Math.floor(random() * 25) * 10, Math.floor(random() * 4) * 5,
    Math.floor(random() * 25) * 10, Math.floor(random() * 12) * 30,
  ]));
  // More than cap equal-distance hits, including Infinity: retain the EARLIEST
  // source indices at the boundary, regardless of heap replacement history.
  const tied = lampSet(Array.from({ length: 70 }, (_, i) => [i < 35 ? 5 : Infinity, 0, 0, Infinity]));
  const infinite = lampSet(Array.from({ length: 70 }, (_, i) => [i < 5 ? 5 : Infinity, 0, 0, Infinity]));
  tied[6] = NaN; tied[21] = -1; tied[32] = NaN;
  const chunks = Array.from({ length: 25 }, () => {
    const x = random() * 220, z = random() * 220;
    return chunk([x, -5, z], [x + 20, 20, z + 20]);
  });
  for (const src of [lights, tied, infinite]) for (const knob of [0, 0.01, 0.34, 0.5, 0.7, 0.9, 1]) {
    const expected = chunks.map(ch => {
      const hits = [];
      for (let i = 0; i < src.length / 15; i++) {
        const o = i * 15, rad = src[o + 6];
        if (!(rad > 0)) continue;
        const d2 = Frustum.aabbDist2(ch.min, ch.max, src[o], src[o + 1], src[o + 2]);
        if (d2 <= rad * rad) hits.push({ i, d2 });
      }
      return hits.sort((a, b) => a.d2 - b.d2).slice(0, LampChunks.capFor(knob)).map(h => h.i);
    });
    const actual = LampChunks.buildTable(src, chunks, knob), packed = expected.flat();
    assert.deepEqual(actual.lists.map(a => Array.from(a)), expected);
    assert.deepEqual(Buffer.from(actual.concat.buffer), Buffer.from(Uint32Array.from(packed).buffer));
    assert.deepEqual(Array.from(actual.counts), expected.map(a => a.length));
    let off = 0;
    assert.deepEqual(Array.from(actual.offsets), expected.map(a => { const start = off; off += a.length; return start; }));
  }
});

test("concat/offsets/counts are exactly the per-chunk lists back to back", () => {
  const lights = lampSet([[0, 0, 0, 30], [100, 0, 0, 30], [50, 0, 0, 200]]);
  const chunks = [
    chunk([-5, -1, -1], [5, 1, 1]),      // reaches 0 and 2
    chunk([95, -1, -1], [105, 1, 1]),    // reaches 1 and 2
    chunk([900, -1, -1], [910, 1, 1]),   // reaches nothing
  ];
  const t = LampChunks.buildTable(lights, chunks, 1);
  assert.equal(t.offsets.length, 3);
  assert.equal(t.counts.length, 3);
  let off = 0;
  for (let c = 0; c < chunks.length; c++) {
    assert.equal(t.offsets[c], off);
    assert.equal(t.counts[c], t.lists[c].length);
    assert.deepEqual(Array.from(t.concat.slice(off, off + t.counts[c])),
                     Array.from(t.lists[c]));
    off += t.counts[c];
  }
  assert.equal(t.concat.length, off);
  assert.equal(t.counts[2], 0);          // the unreachable chunk is present, empty
});

test("resolve bakes once per lights identity, and re-caps rather than re-baking", () => {
  const lights = lampSet([[0, 0, 0, 50]]);
  const chunks = [chunk([-1, -1, -1], [1, 1, 1])];
  const a = LampChunks.resolve(lights, chunks, 1);
  assert.equal(LampChunks.resolve(lights, chunks, 1), a, "same pair must return the cached table");
  const b = LampChunks.resolve(lights, chunks, 0.5);
  assert.notEqual(b, a, "a knob move that changes the CAP must hand back a re-capped table");
  const relit = lampSet([[0, 0, 0, 50]]);   // equal content, NEW identity
  const c = LampChunks.resolve(relit, chunks, 0.5);
  assert.notEqual(c, b, "a rebuilt lights array gets its own entry (a content-equal bake is reused, re-capped: #6493 row 4)");
});

// L5: js/lighting/frame-lights.js refills ONE buffer in place (`_allLightsBuf`), so
// a rebuild:true tuner edit (LAMP DENSITY, POOL RADIUS) changes its length and
// radii under the SAME identity. Keying on identity left the per-chunk tables
// baked for the old set: a smaller set indexed past its end -> NaN uniforms.
test("resolve re-bakes when the SAME array is refilled with a different lamp set (L5)", () => {
  const chunks = [chunk([-1, -1, -1], [1, 1, 1]), chunk([100, -1, -1], [101, 1, 1])];
  const buf = [];   // the producer's shape: a plain array, refilled in place
  const fill = (recs) => {
    buf.length = 0;
    for (const [x, y, z, rad] of recs) buf.push(x, y, z, 1, 1, 1, rad, 0, 0, 0, 0, 0, 0, 0, 0);
  };
  fill([[0, 0, 0, 50], [1, 0, 0, 50], [2, 0, 0, 50], [100, 0, 0, 50], [101, 0, 0, 50]]);
  const a = LampChunks.resolve(buf, chunks, 1);
  assert.ok(Math.max(...a.concat) >= 3, "5 lamps: the far chunk lists lamp 3 or 4");
  fill([[0, 0, 0, 50], [1, 0, 0, 50]]);   // same array, 2 lamps
  const b = LampChunks.resolve(buf, chunks, 1);
  assert.notEqual(b, a, "a refilled set must re-bake");
  for (const idx of b.concat) assert.ok(idx < 2, "no table index past the new lamp count (was " + idx + ")");
  // Radii move under the same identity too (POOL RADIUS): the far lamp no longer reaches its chunk.
  fill([[0, 0, 0, 50], [100, 0, 0, 50]]);
  const c = LampChunks.resolve(buf, chunks, 1);
  assert.equal(c.counts[1], 1);
  buf[21] = 0;   // lamp 1 radius goes dead in place (lane 6 of record 1)
  const d = LampChunks.resolve(buf, chunks, 1);
  assert.notEqual(d, c, "a radius change must re-bake");
  assert.equal(d.counts[1], 0);
});

test("resolve does NOT re-bake for a colour-only refill (flicker moves every frame)", () => {
  const chunks = [chunk([-1, -1, -1], [1, 1, 1])];
  const buf = [0, 0, 0, 1, 1, 1, 50, 0, 0, 0, 0, 0, 0, 0, 0];
  const a = LampChunks.resolve(buf, chunks, 1);
  buf[3] = 0.4; buf[4] = 0.3; buf[5] = 0.2;
  assert.equal(LampChunks.resolve(buf, chunks, 1), a, "rgb is not in the bake");
});

test("empty inputs stay well-formed", () => {
  const none = LampChunks.buildTable(new Float32Array(0), [chunk([0, 0, 0], [1, 1, 1])], 1);
  assert.equal(none.lists[0].length, 0);
  assert.equal(none.concat.length, 0);
  const noChunks = LampChunks.buildTable(lampSet([[0, 0, 0, 9]]), [], 1);
  assert.equal(noChunks.lists.length, 0);
  assert.equal(noChunks.concat.length, 0);
});

test("the bake is deterministic — two builds of the same triple agree byte for byte", () => {
  const recs = [];
  for (let i = 0; i < 40; i++) recs.push([(i * 37) % 200, 0, (i * 53) % 200, 60]);
  const lights = lampSet(recs);
  const chunks = [chunk([0, -1, 0], [72, 1, 72]), chunk([72, -1, 0], [144, 1, 72])];
  const t1 = LampChunks.buildTable(lights, chunks, 0.7);
  const t2 = LampChunks.buildTable(lights, chunks, 0.7);
  assert.deepEqual(Array.from(t1.concat), Array.from(t2.concat));
  assert.deepEqual(Array.from(t1.offsets), Array.from(t2.offsets));
});

// ── the drag hitch ─────────────────────────────────────────────────────────
// PER-CHUNK LAMPS is `step: 0.001` over 0..1, so a drag walks 1000 distinct
// knob values. The bake depends on the knob ONLY through capFor(), which has
// at most 17 distinct outputs — so re-baking per input event was producing
// byte-identical tables at 26-37 ms each, synchronously, mid-pass.

test("a knob move inside one cap does not re-bake at all", () => {
  const lights = lampSet(Array.from({ length: 40 }, (_, i) => [i * 3, 0, 0, 60]));
  const chunks = Array.from({ length: 12 }, (_, c) => chunk([c * 10, -1, -1], [c * 10 + 9, 1, 1]));
  // capFor(0.5) === capFor(0.52) === 12: every value in this band is one cap.
  assert.equal(LampChunks.capFor(0.5), LampChunks.capFor(0.52));
  const a = LampChunks.resolve(lights, chunks, 0.5);
  for (const k of [0.501, 0.505, 0.51, 0.515, 0.52])
    assert.equal(LampChunks.resolve(lights, chunks, k), a,
      `knob ${k} handed back a different table for the same cap`);
});

test("every cap re-caps to a table byte-identical to a fresh bake", () => {
  // The whole optimisation rests on one claim: a narrower cap is a PREFIX of
  // the full bake, because hits were sorted nearest-first before the cap was
  // applied. If that were ever false the picture would change silently, so it
  // is asserted across the entire knob range rather than at a sample point.
  const lights = lampSet(Array.from({ length: 60 }, (_, i) => [i * 2.5, 0, 0, 70]));
  const chunks = Array.from({ length: 16 }, (_, c) => chunk([c * 8, -1, -1], [c * 8 + 7, 1, 1]));
  const caps = new Set();
  for (let k = 0; k <= 1.0001; k += 0.001) {
    const knob = Math.round(k * 1000) / 1000;
    caps.add(LampChunks.capFor(knob));
    // A FRESH lights identity each time, so `resolve` cannot serve a cache hit
    // and must produce the table through the re-cap path.
    const viaResolve = LampChunks.resolve(lights, chunks, knob);
    const fresh = LampChunks.buildTable(lights, chunks, knob);
    assert.deepEqual(Array.from(viaResolve.concat), Array.from(fresh.concat), `concat differs at knob ${knob}`);
    assert.deepEqual(Array.from(viaResolve.counts), Array.from(fresh.counts), `counts differ at knob ${knob}`);
    assert.deepEqual(Array.from(viaResolve.offsets), Array.from(fresh.offsets), `offsets differ at knob ${knob}`);
    assert.equal(viaResolve.lists.length, fresh.lists.length);
    for (let c = 0; c < fresh.lists.length; c++)
      assert.deepEqual(Array.from(viaResolve.lists[c]), Array.from(fresh.lists[c]),
        `list ${c} differs at knob ${knob}`);
  }
  // Sanity on the premise: 1000 slider positions really do collapse to ~17.
  assert.ok(caps.size <= 17, `expected <=17 distinct caps, got ${caps.size}`);
  assert.ok(caps.size >= 10, `only ${caps.size} caps — the slider range is not being covered`);
});

test("a full drag costs ONE bake, not one per input event", () => {
  // The hitch, stated as a number. buildTable is the O(chunks x lamps) worker;
  // count how many times a 1000-step drag reaches it.
  const lights = lampSet(Array.from({ length: 50 }, (_, i) => [i * 3, 0, 0, 60]));
  const chunks = Array.from({ length: 20 }, (_, c) => chunk([c * 9, -1, -1], [c * 9 + 8, 1, 1]));
  const real = LampChunks.buildTable;
  let bakes = 0;
  // Count through the module's own export surface: resolve() closes over the
  // inner binding, so wrap by re-running the source with a counting shim.
  const src = readFileSync(join(ROOT, SRC_PATH), "utf8");
  const Counted = new Function(
    DEPS + "\n" + src.replace("function buildTable(lights, chunks, knob, capMax) {",
                "function buildTable(lights, chunks, knob, capMax) { globalThis.__bakes = (globalThis.__bakes || 0) + 1;")
    + "; return LampChunks;")();
  globalThis.__bakes = 0;
  for (let k = 0; k <= 1.0001; k += 0.001) Counted.resolve(lights, chunks, Math.round(k * 1000) / 1000);
  bakes = globalThis.__bakes;
  delete globalThis.__bakes;
  assert.equal(bakes, 1, `a 1001-step drag ran buildTable ${bakes} times; it must bake once`);
  assert.equal(typeof real, "function");
});

/* ── buildGrid: the form three.js needs ────────────────────────────────────
 *
 * GLX binds a chunk's list per draw and WGX passes (offset, count) in a
 * per-draw uniform. THREE HAS NEITHER — every visible chunk is drawn from one
 * pooled mesh sharing ONE material, so there is nowhere to put a per-chunk
 * value. (Checked in vendor/three-0.187.0 rather than assumed:
 * `nodeUniformDrawId` is declared only when `object.isBatchedMesh` and set only
 * in the BatchedMesh branch of WebGLBackend._draw, so `drawIndex` reads nothing
 * from a plain Mesh.) What three CAN read is positionWorld — and the chunks are
 * a regular XZ grid — so buildGrid flattens the table into a dense
 * (offset, count) image the fragment samples with one fetch.
 */
const gchunk = (gx, gz) => ({ min: [0, 0, 0], max: [1, 1, 1], gx, gz });

test("buildGrid places each chunk's (offset, count) at its own cell", () => {
  const chunks = [gchunk(10, 20), gchunk(12, 20), gchunk(10, 22)];
  const table = { offsets: new Uint32Array([0, 7, 19]), counts: new Uint32Array([7, 12, 5]) };
  const g = LampChunks.buildGrid(table, chunks);
  // Extent is the occupied span, not the 4096-biased key space.
  assert.deepEqual([g.gw, g.gh, g.gx0, g.gz0], [3, 3, 10, 20]);
  const at = (gx, gz) => {
    const o = ((gz - g.gz0) * g.gw + (gx - g.gx0)) * 2;
    return [g.data[o], g.data[o + 1]];
  };
  assert.deepEqual(at(10, 20), [0, 7]);
  assert.deepEqual(at(12, 20), [7, 12]);
  assert.deepEqual(at(10, 22), [19, 5]);
  // Unoccupied cells read count 0 — the shader's signal to fall back to the
  // global lamp set, which is exactly today's behaviour.
  assert.deepEqual(at(11, 21), [0, 0]);
  assert.equal(g.data.length, 3 * 3 * 2);
});

test("buildGrid survives a chunk with no cell, and an empty set", () => {
  // A chunk built before the grid coords existed (or by a non-grid path) has no
  // gx/gz. It must not place, must not throw, and must not drag the extent to 0.
  const chunks = [gchunk(5, 5), { min: [0, 0, 0], max: [1, 1, 1] }];
  const table = { offsets: new Uint32Array([0, 3]), counts: new Uint32Array([3, 4]) };
  const g = LampChunks.buildGrid(table, chunks);
  assert.deepEqual([g.gw, g.gh, g.gx0, g.gz0], [1, 1, 5, 5]);
  assert.deepEqual(Array.from(g.data), [0, 3]);

  // Empty input still yields a bindable 1x1 texture rather than a zero-sized
  // one — a backend always has something to bind.
  const e = LampChunks.buildGrid({ offsets: new Uint32Array(0), counts: new Uint32Array(0) }, []);
  assert.deepEqual([e.gw, e.gh], [1, 1]);
  assert.equal(e.data.length, 2);
});

test("buildGrid round-trips a real bake through the cell mapping", () => {
  // End to end: bake a table for two chunks, flatten it, and read back the
  // slice each cell names. The indices must be the chunk's own list.
  const lights = lampSet([[0, 0, 0, 50], [100, 0, 0, 50]]);
  const chunks = [
    { min: [-5, -1, -1], max: [5, 1, 1], gx: 1024, gz: 1024 },
    { min: [95, -1, -1], max: [105, 1, 1], gx: 1025, gz: 1024 },
  ];
  const t = LampChunks.buildTable(lights, chunks, 1);
  const g = LampChunks.buildGrid(t, chunks);
  for (let c = 0; c < chunks.length; c++) {
    const o = ((chunks[c].gz - g.gz0) * g.gw + (chunks[c].gx - g.gx0)) * 2;
    const off = g.data[o], n = g.data[o + 1];
    assert.deepEqual(Array.from(t.concat.slice(off, off + n)), Array.from(t.lists[c]),
      `cell ${chunks[c].gx},${chunks[c].gz} must name chunk ${c}'s own lamps`);
  }
});

/* ── blitGrid: the two strides ────────────────────────────────────────────────
 *
 * Found by survey, 2026-09-18, in js/render/three/tsl-lit.js — the DEFAULT
 * renderer. It copied buildGrid()'s data into the 256-wide gridTex linearly,
 * with a comment asserting the strides matched. They do not: the bake's row
 * stride is `gw` (the occupied extent — a few dozen cells for a real circuit),
 * the texture's is 256. The shader reads textureLoad(grid, ivec2(cx, cz)), so
 * every row but the first landed on a zero pair; count 0 makes `use` false and
 * the per-chunk lamp path fell back to the global lamp set over almost the whole
 * grid, with no error, no log and no visible failure mode beyond "night lighting
 * doesn't look like the knob does anything".
 *
 * The copy now lives in LampChunks next to the layout that defines the stride,
 * so this is testable in node and any future backend gets it right for free.
 */
test("blitGrid lands cell (x, z) on texture row z, not on a linear offset", () => {
  const G = 8;                       // stand-in for the texture width
  const gw = 3, gh = 3;
  const data = new Uint32Array(gw * gh * 2);
  for (let z = 0; z < gh; z++) {
    for (let x = 0; x < gw; x++) {
      const o = (z * gw + x) * 2;
      data[o] = 100 + z * 10 + x;    // "offset"
      data[o + 1] = z * 10 + x;      // "count"
    }
  }
  const dst = new Float32Array(G * G * 2);
  assert.equal(LampChunks.blitGrid({ gw, gh, gx0: 0, gz0: 0, data }, dst, G), true);
  for (let z = 0; z < gh; z++) {
    for (let x = 0; x < gw; x++) {
      // Exactly the shader's fetch: texel (x, z) of a G-wide RG texture.
      assert.equal(dst[(z * G + x) * 2], 100 + z * 10 + x,
        `cell (${x}, ${z}) must be readable at texel (${x}, ${z}) — a linear copy puts it at column ${z * gw + x}`);
      assert.equal(dst[(z * G + x) * 2 + 1], z * 10 + x, `count for cell (${x}, ${z})`);
    }
  }
});

test("blitGrid refuses a grid the texture cannot hold, and leaves it untouched", () => {
  const dst = new Float32Array(4 * 4 * 2).fill(7);
  // Refusing is the documented fallback: the caller turns the path off and every
  // fragment keeps the global lamp set, which is a picture rather than a mess.
  assert.equal(LampChunks.blitGrid({ gw: 5, gh: 1, gx0: 0, gz0: 0, data: new Uint32Array(10) }, dst, 4), false);
  assert.equal(LampChunks.blitGrid({ gw: 1, gh: 5, gx0: 0, gz0: 0, data: new Uint32Array(10) }, dst, 4), false);
  assert.equal(LampChunks.blitGrid(null, dst, 4), false);
  assert.ok(dst.every((v) => v === 7), "a refused blit must not have written anything");
});

/* ── buildGrid: shared cells ──────────────────────────────────────────────────
 *
 * TLX feeds road, terrain AND props chunks into ONE grid, and all three bin
 * onto the same world cells. The grid has one slot per cell; the last writer
 * used to win, so every prop in a cell shared with terrain lit from the
 * terrain chunk's lamp list and lost the lamps that reach only its own box.
 * A shared cell must carry the UNION of its chunks' lists, capped. */
test("buildGrid merges the lamp lists of chunks that share a cell", () => {
  // Lamp 0 reaches only the road box, lamp 1 only the prop box (a mast lamp
  // 30 m up), lamp 2 both. Same cell (7, 7) for both chunks.
  const lights = lampSet([[0, 0, 0, 8], [40, 30, 40, 8], [20, 5, 20, 40]]);
  const road = { min: [-2, -1, -2], max: [4, 1, 4], gx: 7, gz: 7 };
  const prop = { min: [38, 20, 38], max: [42, 28, 42], gx: 7, gz: 7 };
  const lone = { min: [100, 0, 0], max: [101, 1, 1], gx: 8, gz: 7 };
  for (const order of [[road, prop, lone], [prop, road, lone]]) {
    const t = LampChunks.buildTable(lights, order, 1);
    const g = LampChunks.buildGrid(t, order);
    const cat = g.concat || t.concat;
    const at = (gx, gz) => {
      const o = ((gz - g.gz0) * g.gw + (gx - g.gx0)) * 2;
      return Array.from(cat.slice(g.data[o], g.data[o] + g.data[o + 1])).sort();
    };
    assert.deepEqual(at(7, 7), [0, 1, 2], "shared cell carries every lamp that reaches either chunk");
    assert.deepEqual(at(8, 7), [], "an unshared cell keeps its own (empty) list");
    // The table's own ranges are untouched: per-chunk (GLX/WGX-style) reads agree.
    for (let c = 0; c < order.length; c++) {
      assert.deepEqual(Array.from(cat.slice(t.offsets[c], t.offsets[c] + t.counts[c])),
        Array.from(t.lists[c]));
    }
  }
});

test("a merged cell respects the table's cap", () => {
  // Two chunks in one cell, each reached by its own 20 lamps: the union (40)
  // must be cut to the knob's cap, with both chunks' nearest lamps in it.
  const recs = [];
  for (let i = 0; i < 20; i++) recs.push([i * 0.1, 0, 0, 5]);
  for (let i = 0; i < 20; i++) recs.push([200 + i * 0.1, 0, 0, 5]);
  const lights = lampSet(recs);
  const a = { min: [-1, -1, -1], max: [3, 1, 1], gx: 3, gz: 3 };
  const b = { min: [199, -1, -1], max: [203, 1, 1], gx: 3, gz: 3 };
  const t = LampChunks.buildTable(lights, [a, b], 0.5);
  const cap = LampChunks.capFor(0.5);
  const g = LampChunks.buildGrid(t, [a, b]);
  const cat = g.concat || t.concat;
  assert.equal(g.data[1], cap, "union capped at the knob's cap");   // 1x1 grid
  const got = Array.from(cat.slice(g.data[0], g.data[0] + g.data[1]));
  assert.ok(got.some((i) => i < 20) && got.some((i) => i >= 20), "both chunks contribute");
  assert.equal(new Set(got).size, got.length, "no duplicates");
});

/* ── TLX's caller: the bake-once promise must survive tlx.js ──────────────
 *
 * resolve() caches on the chunks ARRAY (WeakMap). TLX flattens its chunked
 * records into that array inside present(), and used to mint a fresh [] on
 * every rebake — and it rebaked whenever the RAW knob float moved (the slider
 * is step 0.001). So a PER-CHUNK LAMPS drag re-ran the full O(chunks x lamps)
 * bake plus buildGrid per input event, exactly the hitch resolve()'s cache was
 * built to remove. This lifts the REAL lamp-grid block out of
 * js/render/three/tlx.js (a re-implementation would test the test), runs it
 * against a counting LampChunks and a stub lit, and pins:
 *   - a drag inside one cap never re-uploads the grid (key = capFor(knob));
 *   - a full 0..1 drag bakes the table ONCE (the chs array is kept);
 *   - a changed chunk set still rebuilds the array and rebakes. */
function liftBlock(src, head) {
  const start = src.indexOf(head);
  assert.notEqual(start, -1, "tlx.js lamp-grid block moved — update this test, do not delete it");
  let depth = 0, i = src.indexOf("{", start);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}
/** A `let <name> ...` state line tlx.js declares for the block ("" if absent:
 *  the behavioural assertions below, not a missing name, are the verdict). */
function liftDecl(src, name) {
  const m = src.match(new RegExp(`^\\s*(?:let|const) ${name}\\b[^\\n]*$`, "m"));
  return m ? m[0] : "";
}
function tlxLampGrid(countReads = false) {
  const TLX = readFileSync(join(ROOT, "js/render/three/tlx.js"), "utf8");
  const block = liftBlock(TLX, "if (lit && lit.setLampGrid) {");
  const src = readFileSync(join(ROOT, SRC_PATH), "utf8");
  const LC = new Function(
    DEPS + "\n" + src.replace("function buildTable(lights, chunks, knob, capMax) {",
                "function buildTable(lights, chunks, knob, capMax) { __n.bakes++;")
    + "; return LampChunks;")
  ;
  const n = { bakes: 0, grids: 0, tints: 0 };
  globalThis.__n = n;
  const LampChunksC = LC();
  const lit = { setLampGrid: (g) => { if (g) n.grids++; return true; }, setLampGridColors: () => { n.tints++; } };
  const decls = [liftDecl(TLX, "_lgKey"), liftDecl(TLX, "_lgChs"), liftDecl(TLX, "_lgGroups")].join("\n");
  // The block reads LightBudget.bakeChunk() (EXTREME lightsHi): the real budget, detail 0 here.
  const LB = new Function(DEPS + "; return LightBudget;")();
  // Use the real record pool and submission/reset paths so a small frame can
  // reuse the slots of a much larger one, exactly as it does after the grid.
  const pool = TLX.slice(TLX.indexOf("const _recPool = [];"), TLX.indexOf("function pushRec("));
  const reads = { count: 0, scanning: false };
  const records = countReads ? new Proxy([], { get(arr, key) {
    if (reads.scanning && typeof key === "string" && /^\d+$/.test(key)) reads.count++;
    return arr[key];
  } }) : [];
  const run = new Function("LampChunks", "Log", "lit", "records", "reads", "LightBudget", `
    ${decls}
    ${pool.replace("const _recPool = [];", "const _recPool = records;")}
    const _roadSplitOn = false;
    ${liftBlock(TLX, "function pushRec(")}
    ${liftBlock(TLX, "function resetRecs(")}
    let frameAllLightsGen = 0, frameAllLightsStaticGen = 0, _lgGen = -1, _lgStaticGen = -1, _lampGridState = null;
    let frameAllLights = null, framePerChunk = 0;
    return function (dl, AL, knob, valueGen = 0, staticGen = 0) {
      resetRecs();
      for (const rec of dl) pushRec(rec.geo, null, null, 0, 1, 0, rec.chunked, null);
      frameAllLights = AL; framePerChunk = knob; frameAllLightsGen = valueGen; frameAllLightsStaticGen = staticGen;
      reads.count = 0; reads.scanning = true;
      ${block}
      reads.scanning = false;
      return _lampGridState;
    };`)(LampChunksC, { info() {} }, lit, records, reads, LB);
  return { run, n, reads };
}

test("TLX lamp grid: a PER-CHUNK LAMPS drag bakes once and re-grids only per cap", () => {
  const lights = lampSet(Array.from({ length: 40 }, (_, i) => [i * 4, 0, 0, 50]));
  const cells = Array.from({ length: 12 }, (_, c) =>
    ({ min: [c * 9, -1, -1], max: [c * 9 + 8, 1, 1], gx: c, gz: 0 }));
  const drawList = [{ chunked: { chunks: cells, cellSize: 72 } }, { geo: {} }];
  const { run, n } = tlxLampGrid();
  try {
    const st = run(drawList, lights, 0.3);
    assert.equal(st.on, true, `grid refused: ${st.why}`);
    assert.equal(n.bakes, 1);
    assert.equal(n.grids, 1);
    // Same cap: 0.300 .. 0.310 all map onto one capFor() value.
    const cap = LampChunks.capFor(0.3);
    for (let k = 0.301; k <= 0.3101; k += 0.001) {
      const knob = Math.round(k * 1000) / 1000;
      if (LampChunks.capFor(knob) !== cap) continue;
      run(drawList, lights, knob);
    }
    assert.equal(n.grids, 1, "a drag inside one cap must not rebuild the grid (key on capFor(knob), not the raw float)");
    // A full drag crosses every cap: re-grids per cap, but ONE bake.
    for (let k = 0.001; k <= 1.0001; k += 0.001) run(drawList, lights, Math.round(k * 1000) / 1000);
    assert.equal(n.bakes, 1, `a full drag baked ${n.bakes} times — tlx.js must keep its chs array across rebakes`);
    assert.ok(n.grids > 1, "crossing caps must still re-grid");
    // A new chunk set is a new array and a genuine rebake.
    const cells2 = cells.slice(0, 6);
    run([{ chunked: { chunks: cells2, cellSize: 72 } }], lights, 1);
    assert.equal(n.bakes, 2, "a changed chunk set must rebake");
  } finally {
    delete globalThis.__n;
  }
});

test("a replacement lamp-cell group of the same size invalidates the TLX grid", () => {
  const { run, n } = tlxLampGrid();
  const lamps = lampSet([[0, 0, 0, 50]]);
  const group = (gx) => [{ min: [gx * 72, 0, 0], max: [gx * 72 + 1, 1, 1], gx, gz: 0 }];
  const drawList = [{ chunked: { chunks: group(0) } }, { chunked: { chunks: group(1) } }];
  try {
    assert.equal(run(drawList, lamps, 1).gw, 2);
    drawList[1].chunked.chunks = group(4);
    assert.equal(run(drawList, lamps, 1).gw, 5);
    drawList[1].chunked.lampCells = group(6);
    assert.equal(run(drawList, lamps, 1).gw, 7);
    drawList[1].chunked.lampCells = group(7);
    assert.equal(run(drawList, lamps, 1).gw, 8);
    assert.equal(n.bakes, 4);
  } finally { delete globalThis.__n; }
});

test("#14568: the pit rooms, which hold no lamp cells, toggle without a TLX lamp grid rebuild", () => {
  const { run, n } = tlxLampGrid();
  const lamps = lampSet([[0, 0, 0, 50]]);
  const cell = (gx) => ({ min: [gx * 72, 0, 0], max: [gx * 72 + 1, 1, 1], gx, gz: 0 });
  const props = { chunked: { chunks: [cell(0), cell(1)], cellSize: 72 } };
  const road = { chunked: { chunks: [cell(2)], cellSize: 72 } };
  const rooms = { chunked: { chunks: [cell(1)], lampCells: Object.freeze([]), cellSize: 72 } };
  try {
    const first = run([props, road], lamps, 1);
    assert.equal(first.on, true);
    assert.equal(first.recs, 2);
    // Shown between, after and before the lit records, and hidden again each time.
    for (const list of [[props, rooms, road], [props, road], [props, road, rooms], [props, road], [rooms, props, road]])
      assert.equal(run(list, lamps, 1), first, "the grid state is untouched");
    assert.deepEqual(n, { bakes: 1, grids: 1, tints: 0 });
    // A rebuild while the rooms are drawn (a changed record) must record the same groups the scan compares.
    road.chunked.chunks = [cell(3)];
    const moved = run([props, rooms, road], lamps, 1);
    assert.equal(moved.recs, 2);
    assert.equal(run([props, road], lamps, 1), moved);
    assert.equal(run([props, rooms, road], lamps, 1), moved);
    assert.deepEqual(n, { bakes: 2, grids: 2, tints: 0 });
  } finally { delete globalThis.__n; }
});

test("TLX refreshes lamp geometry across in-place source refills and only tints on colour changes", () => {
  const { run, n } = tlxLampGrid();
  const lamps = lampSet([[0, 0, 0, 10]]);
  const draws = [{ chunked: { chunks: [{ gx: 0, gz: 0, min: [0, 0, 0], max: [1, 1, 1] }] } }];
  try {
    assert.equal(run(draws, lamps, 1, 1, 1).idx, 1);
    lamps[3] *= 0.5;
    assert.equal(run(draws, lamps, 1, 2, 1).idx, 1);
    assert.deepEqual(n, { grids: 1, bakes: 1, tints: 1 });
    lamps[0] = 100;
    assert.equal(run(draws, lamps, 1, 3, 2).idx, 0, "moved lamp no longer reaches the cell");
    lamps[6] = 110;
    assert.equal(run(draws, lamps, 1, 4, 3).idx, 1);
    lamps[8] = 1;
    run(draws, lamps, 1, 5, 4);
    assert.deepEqual(n, { grids: 4, bakes: 3, tints: 1 }, "beam direction refreshes the lamp texture while membership stays cached");
  } finally { delete globalThis.__n; }
});

test("TLX lamp scans visit only submitted chunked records after a high-water frame", () => {
  const { run, n, reads } = tlxLampGrid(true);
  const lamps = lampSet([[0, 0, 0, 10]]);
  const chunk = (gx) => ({ chunked: { cellSize: 72, chunks: [{ min: [gx * 72, 0, 0], max: [gx * 72 + 1, 1, 1], gx, gz: 0 }] } });
  const frame = [chunk(0), {}, chunk(1)];
  try {
    run(Array.from({ length: 400 }, () => ({})), null, 0);
    assert.equal(reads.count, 0, "no chunked geography was submitted");
    assert.equal(run(frame, lamps, 1).recs, 2);
    assert.equal(reads.count, 4, "two chunks for discovery and two for the rebuild");
    assert.equal(run(frame, lamps, 1).chunks, 2);
    assert.equal(reads.count, 2, "cached frame visits only the live chunks");
    assert.equal(run([{}], lamps, 1).chunks, 0);
    assert.equal(reads.count, 0, "prior frame's chunk slots are inactive");
    assert.equal(n.bakes, 1);
  } finally { delete globalThis.__n; }
});

test("TLX fills the active lamp, index and grid data without clearing texture capacity", () => {
  let clearWrites = 0;
  class CountedTexture extends Float32Array {
    fill(value) { clearWrites += this.length; return super.fill(value); }
  }
  const texture = (n) => ({ image: { data: new CountedTexture(n) } });
  const gpu = { LAMPS: 1024, IDXW: 256, G: 256, lampTex: texture(1024 * 16),
    idxTex: texture(256 * 256 * 5), gridTex: texture(256 * 256 * 2) };
  const uniforms = { lgOn: {}, lgCell: {}, lgIdxW: {}, lgOrigin: { value: { set() {} } }, lgSize: { value: { set() {} } } };
  const shell = { TLXShaders: {} };
  const upload = new Function("window", "LampChunks", readFileSync(join(ROOT, "js/render/three/tsl-lamp-grid.js"), "utf8") + ";return window.TLXShaders;")(shell, LampChunks)
    .lampGrid(gpu, uniforms).setLampGrid;
  const lights = lampSet([[0, 0, 0, 100], [72, 0, 0, 50]]);
  for (const coords of [[0, 1, 2], [1], [0, 2]]) {
    const cells = coords.map(gx => ({ gx, gz: gx % 2, min: [gx * 72, 0, 0], max: [gx * 72 + 1, 1, 1] }));
    const table = LampChunks.resolve(lights, cells, 1), grid = LampChunks.buildGrid(table, cells);
    assert.equal(upload({ lights, table, grid, cell: 72 }), true);
    for (let z = 0; z < grid.gh; z++) {
      assert.deepEqual(Array.from(gpu.gridTex.image.data.subarray(z * gpu.G * 2, (z * gpu.G + grid.gw) * 2)),
        Array.from(grid.data.subarray(z * grid.gw * 2, (z + 1) * grid.gw * 2)));
    }
    const indices = grid.concat || table.concat;
    assert.deepEqual(Array.from(gpu.idxTex.image.data.subarray(256 * 256 * 4, 256 * 256 * 4 + indices.length)), Array.from(indices));
    for (let i = 0; i < lights.length / 15; i++) assert.equal(gpu.lampTex.image.data[16 * i + 3], lights[i * 15 + 6]);
  }
  assert.equal(clearWrites, 0, "active data is overwritten and bounds exclude the remaining texels");
});

/* ── ChunkBins: the chunk key the lamp grid decodes ──────────────────────────
 *
 * R3-ARCHITECTURE-5 (2026-10-10). buildGrid above trusts each chunk's gx/gz,
 * and those come from the binning loop every backend's chunked builder ran —
 * four copies (GLX, TLX, WGX ×2) of `floor(centroid / cell) + 1024`, keyed
 * `gx * 4096 + gz`. One shared helper now; these pin its key and that the
 * GLX and TLX builders bin through it, and WGX's two builders key through
 * ChunkBins.cellOf/key (#7888: their keys pinned identical to the old copies). */
const ChunkBins = new Function(readFileSync(join(ROOT, "js/render/shared/chunk-bins.js"), "utf8") + "; return ChunkBins;")();

test("ChunkBins key: gx * 4096 + gz over 72 m cells biased by 1024, and it round-trips", () => {
  assert.deepEqual([ChunkBins.CELL, ChunkBins.BIAS, ChunkBins.STRIDE], [72, 1024, 4096]);
  assert.equal(ChunkBins.cellSize(0), 72);
  assert.equal(ChunkBins.cellSize(50), 50);
  assert.equal(ChunkBins.cellOf(-0.5, 72), 1023, "floor, not truncation: -0.5 m is the cell west of the origin");
  assert.equal(ChunkBins.cellOf(71.9, 72), 1024);
  for (const [gx, gz] of [[1024, 1024], [0, 4095], [2047, 3], [1500, 600]]) {
    const k = ChunkBins.key(gx, gz);
    assert.equal(k, gx * 4096 + gz);
    assert.deepEqual([ChunkBins.gxOf(k), ChunkBins.gzOf(k)], [gx, gz]);
  }
});

test("ChunkBins.indexWidth: 65535 verts is Uint16 (2 bytes), 65536 is Uint32 (4) (#7926)", () => {
  assert.deepEqual([0, 65535, 65536, 1e6].map(ChunkBins.indexWidth), [2, 2, 4, 4]);
});

test("ChunkBins.bin: centroid cells, vertex AABBs, emission order, absolute indices", () => {
  // Three triangles: two in the origin cell, one whose centroid sits in the
  // +x neighbour but whose vertex reaches back across the boundary.
  const pos = new Float32Array([
    0, 0, 0,   10, 0, 0,   0, 0, 10,      // tri 0: cell (1024, 1024)
    100, 2, 0, 110, 0, 0,  60, -1, 5,     // tri 1: centroid x 90 -> cell (1025, 1024); vertex x 60 is in 1024
    5, 1, 5,   6, 0, 5,    5, 0, 6,       // tri 2: cell (1024, 1024) again
  ]);
  const idx = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const b = ChunkBins.bin(pos, idx, 72);
  assert.deepEqual([...b.keys()], [ChunkBins.key(1024, 1024), ChunkBins.key(1025, 1024)], "first-seen order");
  const o = b.get(ChunkBins.key(1024, 1024)), e = b.get(ChunkBins.key(1025, 1024));
  assert.ok(o.idx instanceof Int32Array, "exact-size typed indices, not a growable JS array");
  assert.deepEqual([...o.idx], [0, 1, 2, 6, 7, 8]);
  assert.deepEqual([o.mn, o.mx], [[0, 0, 0], [10, 1, 10]]);
  assert.deepEqual([...e.idx], [3, 4, 5]);
  assert.deepEqual([e.mn, e.mx], [[60, -1, 0], [110, 2, 5]], "the AABB is the vertices', so it may leave its own cell");
});

test("the rear-view inset has its own lamp cap, and the phone budget stays the measured floor", () => {
  const LightBudget = new Function(readFileSync(join(ROOT, "js/render/shared/light-budget.js"), "utf8") + "\nreturn LightBudget;")();
  assert.equal(LightBudget.MIRROR, 8);
  assert.equal(LightBudget.MOBILE, 24);
  assert.ok(LightBudget.MIRROR < LightBudget.MOBILE);
});

test("the GLX, TLX and WGX chunked builders bin through ChunkBins (no private copy of the key)", () => {
  const COPY = /\*\s*4096\s*\+\s*gz|\)\s*\/\s*cell\)\s*\+\s*1024/;
  const allowed = new Set();   // may only stay empty
  const walk = (rel) => readdirSync(join(ROOT, rel), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(rel + "/" + e.name) : e.name.endsWith(".js") ? [rel + "/" + e.name] : []);
  const copies = walk("js/render").filter((f) => f !== "js/render/shared/chunk-bins.js" && !f.includes("/vendor/"))
    .filter((f) => readFileSync(join(ROOT, f), "utf8").split("\n").some((l) => !/^\s*(\/\/|\*)/.test(l) && COPY.test(l)));
  assert.deepEqual(copies.filter((f) => !allowed.has(f)), [], "bin through ChunkBins.bin / ChunkBins.key instead");
  for (const f of ["js/render/glx/chunked.js", "js/render/three/tlx-chunked.js"]) {
    assert.match(readFileSync(join(ROOT, f), "utf8"), /ChunkBins\.bin(?:Steps)?\(pos, srcIdx, cell\)/, f);
  }
  const wgx = readFileSync(join(ROOT, "js/render/webgpu/wgx-chunked.js"), "utf8");
  assert.equal((wgx.match(/ChunkBins\.key\(ChunkBins\.cellOf\(/g) || []).length, 2, "both WGX builders key through ChunkBins");
});

test("WGX's ChunkBins key is byte-identical to the inline copy it replaced (#7888)", () => {
  // The pre-#7888 wgx-chunked.js expression, verbatim, over centroids from three vertices.
  const old = (ax, bx, cx, az, bz, cz, cell) => {
    const gx = Math.floor(((ax + bx + cx) / 3) / cell) + 1024;
    const gz = Math.floor(((az + bz + cz) / 3) / cell) + 1024;
    return gx * 4096 + gz;
  };
  const neu = (ax, bx, cx, az, bz, cz, cell) =>
    ChunkBins.key(ChunkBins.cellOf((ax + bx + cx) / 3, cell), ChunkBins.cellOf((az + bz + cz) / 3, cell));
  let seed = 7888;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed / 4294967296 - 0.5) * 20000; };
  const f32 = new Float32Array(6);
  for (let i = 0; i < 20000; i++) {
    for (let j = 0; j < 6; j++) f32[j] = i % 4 === 0 ? Math.round(rnd() / 72) * 72 : rnd();   // cell edges too
    const cell = i % 3 === 0 ? 72 : i % 3 === 1 ? 50 : 36.5;
    const a = [...f32, cell];
    assert.ok(Object.is(neu(...a), old(...a)), `key differs at ${a.join(",")}`);
  }
});

// #9434: GLX drawChunked ran LampChunks.resolve -> _moved (an O(lamps) scan) on EVERY call, 4-5 a frame. resolve()'s
// `tok` (the backend's per-begin() counter) skips the scan, so one begin() pays one scan however many chunked meshes it draws.
test("GLX drawChunked: five draws in one begin() run _moved once, the next begin() re-checks (#9434)", async () => {
  const vm = await import("node:vm");
  const { seedLog } = await import("../helpers/seed-log.mjs");
  const { seedFrustum } = await import("../helpers/seed-frustum.mjs");
  const ctx = { console };
  vm.createContext(ctx);
  seedLog(ctx); seedFrustum(ctx);
  const load = (rel, assign, patch) => {
    let src = readFileSync(join(ROOT, rel), "utf8");
    if (patch) src = patch(src);
    vm.runInContext(src + "\n;" + assign, ctx, { filename: join(ROOT, rel) });
  };
  ctx.__moved = 0;
  load("js/render/shared/light-budget.js", "globalThis.LightBudget = LightBudget;");
  load(SRC_PATH, "globalThis.LampChunks = LampChunks;", (s) => {
    const sig = "function _moved(s, lights) {";   // a moved signature leaves __moved at 0: the counts below fail
    return s.replace(sig, sig + " globalThis.__moved++;");
  });
  load("js/render/shared/vertex-pack.js", "globalThis.VertexPack = VertexPack;");
  load("js/render/glx/chunked.js", "globalThis.__C = GLXChunked;");
  const allLights = lampSet(Array.from({ length: 16 }, (_, i) => [(i % 2 ? 1 : -1) * 1000 + i, 6, i * 50, 40000]));
  const frame = { viewProj: new Float32Array([1e-4, 0, 0, 0, 0, 1e-4, 0, 0, 0, 0, 1e-4, 0, 0, 0, 0, 1]), eye: [0, 0, 1400], cullDist: 0, perChunkLights: 0.3, allLights, lights: allLights,
    tailStart: 0, tailCount: 0, roadChunkLamps: true, token: 1 };
  const gl = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 4,
    UNSIGNED_INT: 0x1405, UNSIGNED_SHORT: 0x1403,
    createVertexArray: () => ({}), bindVertexArray() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    bufferSubData() {}, enableVertexAttribArray() {}, vertexAttribPointer() {}, deleteBuffer() {},
    deleteVertexArray() {}, drawElements() {}, getExtension: () => null,
  };
  const C = ctx.__C.init({
    gl, frame, bindVAO() {}, setBlend() {}, setDepthMask() {}, setCull() {}, setPolyOffset() {},
    toF32: (a) => (a instanceof Float32Array ? a : new Float32Array(a)), createMesh: (d) => ({ plain: true, data: d }),
    litMaterial: () => 1, invalidateVAO() {}, unbindVAOIf() {}, ctxGone: () => false,
    post: { mirror: { active: () => false } }, shadow: null, uploadLightSet() {}, setLampShadowSlot() {},
  });
  const pos = [], nrm = [], col = [], idx = [];
  for (let c = 0, v = 0; c < 4; c++) {
    const bz = c * 400;
    for (let q = 0; q < 600; q++) {   // createChunkedMesh chunks only from 2000 triangles
      const bx = (c % 2 ? 1 : -1) * 1008 + q * 0.05;
      pos.push(bx, 0, bz, bx + 1, 0, bz, bx + 1, 0, bz + 1);
      for (let k = 0; k < 3; k++) { nrm.push(0, 1, 0); col.push(1, 1, 1); }
      idx.push(v, v + 1, v + 2); v += 3;
    }
  }
  const mesh = C.createChunkedMesh({ pos: new Float32Array(pos), nrm: new Float32Array(nrm), col: new Float32Array(col),
    idx: new Uint32Array(idx), _keepPositions: true }, 72);
  assert.ok(mesh.chunks && mesh.chunks.length === 4, "fixture chunks");
  C.drawChunked(mesh, null, {});   // the bake (first sight: no _moved)
  frame.token = 2; ctx.__moved = 0;
  for (let i = 0; i < 5; i++) C.drawChunked(mesh, null, {});
  assert.equal(ctx.__moved, 1, "five draws in one begin() scan the lamp list once (was 5)");
  frame.token = 3;
  C.drawChunked(mesh, null, {});
  assert.equal(ctx.__moved, 2, "a new begin() re-checks for moved lamps");
  frame.token = undefined; ctx.__moved = 0;
  C.drawChunked(mesh, null, {}); C.drawChunked(mesh, null, {});
  assert.equal(ctx.__moved, 2, "no token (a core without one) keeps the old every-call check");
});

test("resolve tok: a new lights array, a new knob or a new token inside the cache re-checks (#9434)", () => {
  const L1 = lampSet([[0, 5, 0, 50]]), L2 = lampSet([[0, 5, 0, 50]]);
  const chunks = [chunk([0, 0, 0], [10, 10, 10])];
  const t1 = LampChunks.resolve(L1, chunks, 1, undefined, 7);
  assert.equal(LampChunks.resolve(L1, chunks, 1, undefined, 7), t1, "same token and lights: cached table");
  assert.equal(LampChunks.resolve(L1, chunks, 1), t1, "agrees with a token-less resolve");
  L1[0] += 40;   // a lamp moved: a token-less call scans and re-bakes
  const t2 = LampChunks.resolve(L1, chunks, 1, undefined, 7);
  assert.notEqual(t2, t1, "a token-less call between resets the token, so the moved lamp is seen");
  const t3 = LampChunks.resolve(L2, chunks, 1, undefined, 7);
  assert.equal(t3, LampChunks.resolve(L2, chunks, 1), "a new lights array is resolved, not served from the cache");
  assert.equal(LampChunks.resolve(L2, chunks, 0.05, undefined, 7), LampChunks.resolve(L2, chunks, 0.05), "a new knob re-caps");
});

// #10216 member 3: a re-capped list that keeps every lamp of a chunk (fewer lamps than the cap) must still be its
// own copy. Before the fix _reCap returned the master list itself in that case, so a consumer writing through the
// narrow table corrupted the full bake that every later resolve() hands out.
test("a re-capped full-length list is a copy: writing through it leaves the master bake intact", () => {
  const lights = lampSet([[2, 0, 0, 50], [4, 0, 0, 50], [6, 0, 0, 50]]);
  const chunks = [chunk([0, -1, -1], [1, 1, 1])];
  const full = LampChunks.resolve(lights, chunks, 1);
  const before = Array.from(full.lists[0]);
  const narrow = LampChunks.resolve(lights, chunks, 0.5);   // cap 12 > 3 lamps: the full-length case
  assert.notEqual(narrow, full, "a narrower cap is its own table");
  assert.equal(narrow.lists[0].length, before.length);
  assert.notEqual(narrow.lists[0], full.lists[0], "not the master's list object");
  narrow.lists[0].fill(99);
  assert.deepEqual(Array.from(full.lists[0]), before, "the master list is unchanged");
  assert.deepEqual(Array.from(LampChunks.resolve(lights, chunks, 1).lists[0]), before, "and so is the next full resolve");
});

// #11258 m3: one far-outlier chunk must not size a gw*gh grid that is then
// refused (blitGrid / setLampGrid cap gw, gh at the 256-cell grid texture).
test("buildGrid refuses an outsized extent before allocating the grid", () => {
  const table = { offsets: new Uint32Array([0, 4]), counts: new Uint32Array([4, 4]), concat: new Uint32Array(8) };
  const chunks = [gchunk(0, 0), gchunk(3000, 0)];
  const U32 = globalThis.Uint32Array, I32 = globalThis.Int32Array;
  let elems = 0;
  globalThis.Uint32Array = class extends U32 { constructor(n, ...r) { super(n, ...r); if (typeof n === "number") elems += n; } };
  globalThis.Int32Array = class extends I32 { constructor(n, ...r) { super(n, ...r); if (typeof n === "number") elems += n; } };
  let g;
  try { g = LampChunks.buildGrid(table, chunks); }
  finally { globalThis.Uint32Array = U32; globalThis.Int32Array = I32; }
  assert.equal(g.refused, true);
  assert.equal(g.data, null);
  assert.deepEqual([g.gw, g.gh, g.gx0, g.gz0], [3001, 1, 0, 0], "the true extent is reported");
  assert.equal(g.concat, table.concat);
  assert.ok(elems < 64, `no grid-sized allocation (${elems} elements)`);
  assert.equal(LampChunks.blitGrid(g, new Float32Array(256 * 256 * 2), 256), false, "and the blit refuses it");
  // The bound is the caller's when given; at or under it the grid builds.
  assert.equal(LampChunks.buildGrid(table, chunks, 4096).data.length, 3001 * 2);
  assert.equal(LampChunks.buildGrid(table, [gchunk(0, 0), gchunk(255, 255)]).gw, 256);
});
