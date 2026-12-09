// WGX's road-marking LUT must never hand the shader a rotated track frame.
//
// WHY THIS EXISTS. A phone on the WebGPU backend showed a dashed line painted
// down the LENGTH of the road, on a circuit that renders correctly on WebGL2.
// GLX reads the per-vertex `trk` attribute (s, lateral x, half-width) and
// interpolates it; WGX cannot (a location-3 interpolator shards dashes on Dawn,
// and drawIndexed leaves vertex_index at 0 on that adapter), so it reconstructs
// (s, x, hw) per fragment from world XZ against a baked spatial LUT. Every
// WebGPU road marking comes from that reconstruction, and two things could
// break it:
//
//   1. The bake kept a BAND, not a centreline. `|lat| <= 0.85` admits every
//      vertex within 85% of the half-width, so one cross-section contributed
//      points metres apart ACROSS the ribbon. trkFromWorld builds the frame from
//      the two NEAREST samples, so it regularly picked such a pair: the tangent
//      ran across the road, and lateral x started measuring distance along the
//      lap. Measured: monza 33.9% of ribbon points, at exactly 90 degrees — on a
//      circuit with no folded geometry at all, which is what ruled out every
//      "the track runs back near itself" theory.
//   2. A full cell dropped the rest of the lap. `bin()` returned once a cell
//      held SLOT entries and `raw` is walked in `s` order, so the EARLIEST 16 by
//      lap distance won and later passes over the same ground were discarded. A
//      cell could then hold only a section tens of metres off (median 47.6 m on
//      baku), the search missed, and a LUT miss on a road draw ZEROES trk — x
//      reads 0 across the whole surface and the centre line smears down the road.
//
// WHAT IS ASSERTED. The census replays trkFromWorld's search over the REAL baked
// table (WGX.__roadLutTable, never a copy — a guard that re-derives what it
// audits agrees with itself while the shipped code is wrong) and compares the
// reconstructed tangent against the true centreline direction. The bar is the
// 90-degree class: a frame swap. Tight hairpins genuinely disagree with a 4 m
// chord by up to ~60 degrees and that is geometry, not a defect — the two
// populations are well separated, so the threshold does not need to be tuned.
//
// Pure Node: the bake is device-free and the search is arithmetic. The FULL
// 40-circuit sweep lives in `npm run test:sweeps` (~34 s); this carries a
// representative subset for the edit loop — the two street circuits that showed
// the worst rotation, plus monza, which is where the band defect was proved.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadBake, censusCircuit } from "../../tools/gfx/road-lut-census.mjs";

// A frame SWAP is the defect. Real curvature at a hairpin tops out near 60.
const SWAP_DEG = 75;
const FAST_SET = ["monza", "baku", "singapore"];

test("the road LUT never hands the shader a rotated track frame", () => {
  const bake = loadBake();
  const bad = [];
  for (const id of FAST_SET) {
    const r = censusCircuit(id, bake);
    assert.ok(r.tested > 200, `${id}: only ${r.tested} ribbon points tested — the census stopped measuring`);
    if (r.worstDeg > SWAP_DEG) {
      bad.push(`${id}: worst ${r.worstDeg}deg at s=${r.worstAt && r.worstAt.s} ` +
               `(${r.rotated}/${r.tested} points over 45deg)`);
    }
  }
  assert.deepEqual(bad, [],
    "a baked road LUT can hand trkFromWorld a track frame rotated toward 90 degrees, which " +
    "swaps lateral x with along-track s and paints the centre line down the length of the " +
    "road on WebGPU:\n  " + bad.join("\n  "));
});

test("the road LUT samples the centreline at lat 0, not the -0.30 m centre-line column", () => {
  // buildRoad (js/track/core/mesh.js) has NO lat-0 column: the dashed centre
  // line's columns sit at +-0.30 / +-0.35. Collapsing each station to "the
  // centre-most vertex" therefore kept the -0.30 one, and every WGX lateral x
  // read 0.30 m off — the edge lines, dashes, pit lane, asphalt test and bury
  // hole all shifted sideways against GLX (one edge line landed on the kerb).
  // A straight ribbon with that exact column layout: every sample must sit on
  // the axis.
  const bake = loadBake();
  const hw = 6, n = 60, ds = 4;
  const offs = [-hw - 2.2, -hw - 0.4, -hw, -hw + 0.2, -hw + 0.25, -0.35, -0.30,
                0.30, 0.35, hw - 0.25, hw - 0.2, hw, hw + 0.4, hw + 2.2];
  const pos = [], trk = [], mat = [];
  for (let k = 0; k < n; k++) {
    offs.forEach((o, v) => {
      pos.push(k * ds, 0, o);
      trk.push(k * ds, o, hw);
      mat.push(v <= 1 || v >= 12 ? 9 : 16);
    });
  }
  const lut = bake(pos, trk, mat);
  assert.ok(lut && lut[0] === 12345, "the bake returned no road LUT for a plain straight ribbon");
  const lateral = [];
  for (let o = 8; o < lut.length; o += 4) if (lut[o] < 1e5) lateral.push(lut[o + 1]);
  assert.ok(lateral.length >= n, `only ${lateral.length} samples baked for ${n} stations`);
  const worst = Math.max(...lateral.map(Math.abs));
  assert.ok(worst < 1e-3,
    `a baked sample sits ${worst.toFixed(3)} m off the centreline — WGX road paint shifts sideways by that much vs GLX`);
});

test("the WGX road LUT stores left and right paint segments apart from nominal widths", () => {
  const bake = loadBake();
  const pos = [], trk = [], nominal = [];
  for (let k = 0; k < 8; k++) {
    for (const x of [-6, -0.3, 0.3, 6]) {
      const width = k === 2 && x === -6 ? 5.5 : k === 3 && x === 6 ? 5.25 : 6;
      const lat = Math.abs(x) === 6 ? Math.sign(x) * width : x;
      pos.push(k * 4, 0, lat);
      nominal.push(k * 4, lat, 6);
      trk.push(k * 4, lat, width);
    }
  }
  const base = bake(pos, nominal);
  const clamped = bake(pos, trk);
  assert.deepEqual(clamped.slice(0, base.length), base, "nominal LUT remains exact for puddles, painted pits and terrain");
  const paint = clamped.slice(base.length + 4);
  const expected = [4, -5.9, 8, -5.4, 8, -5.4, 12, -5.9, 8, 5.9, 12, 5.15, 12, 5.15, 16, 5.9];
  assert.equal(clamped[base.length], expected.length / 4);
  assert.equal(paint.length, expected.length);
  expected.forEach((value, i) => assert.ok(Math.abs(paint[i] - value) < 1e-6));

  // WGX binds the full allocation in 64-float blocks. A zero-padded vec4
  // represents a spurious stripe directly on the centreline at world origin.
  for (const lut of [base, clamped]) {
    const padded = new Float32Array(Math.ceil(lut.length / 64) * 64);
    padded.set(lut);
    assert.deepEqual([...padded.slice(-4)], [0, 0, 0, 0]);
    const first = 8 + padded[6] * padded[7] * 16 * 4;
    const count = padded[first];
    const segments = padded.slice(first + 4, first + 4 + count * 4);
    assert.deepEqual(segments, lut === base ? new Float32Array() : paint);
    for (let i = 0; i < segments.length; i += 4) {
      const [, az, , bz] = segments.subarray(i, i + 4);
      assert.ok((az > 1 && bz > 1) || (az < -1 && bz < -1),
        "the ordinary centreline at origin stays outside the sparse stripe override");
    }
  }
  const shader = readFileSync(new URL("../../js/render/webgpu/wgsl-chunks.js", import.meta.url), "utf8");
  assert.match(shader, /let count = min\(u32\(matTrkArr\[first\]\.x\), end - first - 1u\);\s+var closest = 1\.0;\s+for \(var i = 0u; i < count; i \+= 1u\) \{\s+let edge = matTrkArr\[first \+ 1u \+ i\];/);
});
