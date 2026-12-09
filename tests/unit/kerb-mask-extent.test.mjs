// kerb-mask-extent — a kerb ends where it is painted (#9560, parked from #9519 m4).
//
// buildKerbSteps (js/track/core/mesh.js) lays each corner's apex and exit ribbon as strips of quads, and marks
// track.kerbL / kerbR (`markKerb`): the per-node map Tracks.onKerb reads for every car. markKerb marks nodes
// k0..k1 inclusive. On fe94bad0 the ribbon laid quads k0..k1-1 only, so the mask ran one node (~4 m) past
// the painted end of every kerb (monza 11 left / 10 right nodes, suzuka 20 / 20): a car there read kerb on
// bare tarmac or grass. Option A (orchestrator ruling, #9560 comment 7540287858) paints the ribbon over
// k0..k1 and leaves the mask, so the physics surface is as shipped.
//
// Pinned both ways, against the strips buildKerbSteps actually lays (recorded through the track._kerb strip
// hook, which receives every strip's quad range): every masked node is under a painted quad of the same
// side, and every painted quad is masked.
//
// Run: node --test tests/unit/kerb-mask-extent.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

let T = null;
const engine = () => { T = T || buildContext(null, { quiet: true }); return T; };

for (const id of ["monza", "suzuka"]) {
  test(`${id}: the kerb mask and the painted kerb quads are the same nodes`, () => {
    const Tracks = engine(), ctx = Tracks._vmContext;
    const def = Tracks.LIST.find((d) => d.id === id);
    assert.ok(def, id);
    const track = Tracks.build(def), n = track.n;
    // Re-lay the road with a strip recorder in the kerbProfile hook slot (a later buildRoad lays flat kerbs only).
    const quad = { "-1": new Uint8Array(n), "1": new Uint8Array(n) };
    let strips = 0;
    track._kerb = () => (k0, k1, side) => { strips++; for (let k = k0; k < k1; k++) quad[side][((k % n) + n) % n] = 1; };
    try { ctx.TrackMesh.buildRoad(track); } finally { delete track._kerb; }
    assert.ok(strips > 0, `${id}: no kerb strip laid`);
    assert.ok(track.kerbL && track.kerbR, `${id}: no kerb mask built`);
    const unpainted = { L: [], R: [] }, unmasked = { L: [], R: [] };
    for (let i = 0; i < n; i++) {
      if (track.kerbL[i] && !quad["-1"][i]) unpainted.L.push(i);
      if (track.kerbR[i] && !quad["1"][i]) unpainted.R.push(i);
      if (quad["-1"][i] && !track.kerbL[i]) unmasked.L.push(i);
      if (quad["1"][i] && !track.kerbR[i]) unmasked.R.push(i);
    }
    assert.deepEqual(unpainted, { L: [], R: [] }, `${id}: masked nodes with no painted kerb (they drive as kerb past its end)`);
    assert.deepEqual(unmasked, { L: [], R: [] }, `${id}: painted kerb quads the mask does not mark`);
  });
}
