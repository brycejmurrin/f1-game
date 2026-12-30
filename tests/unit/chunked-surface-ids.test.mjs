// #15678 m2: the TLX chunked lit variant (js/render/three/tsl-lit.js buildFragment, `CAR = !chunked`) compiles none of
// the car-surface branches (ids 20-90). That is only sound while no chunked mesh carries such an id, so this builds
// EVERY circuit with ribbons and terrain chunked and reads the `mat` stream of each createChunkedMesh upload, plus the
// road / terrain geometry game.js and shadow-pass.js chunk lazily. A census of the real builds, not a grep.
// If this fails: a world surface took an id above 16. Give the chunked variant that id's branch back before shipping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

const MAX_WORLD_ID = 16;

// Two passes: the phone build (detail 0, procedural props) and the richest one (baked models, EXTREME detail 2).
for (const [name, ctx, detail] of [["detail 0, procedural", { quiet: true }, 0], ["detail 2, baked models", { quiet: true, assets: true }, 2]])
test(`#15678: every circuit's chunked meshes carry surface ids 0-16 only (${name})`, () => {
  const Tracks = buildContext(null, ctx);
  const seen = new Set(), bad = [];
  let chunkedUploads = 0;
  for (const def of Tracks.LIST) {
    const ids = new Set();
    const scan = (g) => { if (g && g.mat) for (let i = 0; i < g.mat.length; i++) ids.add(Math.floor(g.mat[i] + 0.5)); };
    const gfx = { createMesh: () => ({}), createInstancedBatch: () => ({}),
      createChunkedMesh: (g) => { chunkedUploads++; scan(g); return { chunks: [{}] }; } };
    const track = Tracks.build(def, { gfx, detail, chunkRibbons: true, chunkTerrain: true });
    for (const k of ["terrainGeo", "roadGeo", "roadDrawGeo"]) scan(track[k]);
    for (const id of ids) { seen.add(id); if (!(id >= 0 && id <= MAX_WORLD_ID)) bad.push(`${def.id}: ${id}`); }
  }
  assert.ok(Tracks.LIST.length >= 20 && chunkedUploads >= Tracks.LIST.length * 3, `the builds chunked their meshes (${chunkedUploads} uploads)`);
  assert.ok(seen.has(16) && seen.size >= 10, `the mat streams were read (${[...seen].sort((a, b) => a - b)})`);
  assert.deepEqual(bad, [], "a chunked mesh carries a surface id outside 0-16");
});
