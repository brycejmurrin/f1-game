// kerb-mask-extent — the kerb MASK ends where the kerb is painted (#9560, parked from #9519 m4).
//
// buildKerbSteps (js/track/core/mesh.js) lays each corner's apex and exit ribbon over quads k0..k1-1
// (`cover`), and marks track.kerbL / kerbR (`markKerb`), the per-node map Tracks.onKerb reads for every car.
// A mask that marks k0..k1 inclusive runs one node (~4 m) past the painted end of every kerb: a car that
// runs wide there reads kerb, not grass. The target: every node flagged in kerbL / kerbR lies under a laid
// quad of the same side (tip fe94bad0: monza 11 left / 10 right extra nodes, suzuka 20 / 20). The spans are recomputed here from TrackSurface.findCorners and the ribbon
// contract (cornerKerbSpans is private to mesh.js; keep this copy in step with it).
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

// mesh.js cornerKerbSpans: the apex strip on the inside, the exit strip on the outside.
function spans(c) {
  const inside = c.sign > 0 ? -1 : 1, exLen = Math.max(2, Math.round(c.hi * 0.7));
  return [{ side: inside, k0: c.k - c.lo, k1: c.k + c.hi }, { side: -inside, k0: c.k + 1, k1: c.k + 1 + exLen }];
}

for (const id of ["monza", "suzuka"]) {
  // INVERTED until #9560's decision: it pins the shipped defect (the mask runs past the paint). The fix flips
  // the last assertion back to `assert.deepEqual(extra, { L: [], R: [] })`.
  test(`${id}: the kerb mask runs past the painted kerb quads (shipped, #9560)`, () => {
    const Tracks = engine(), ctx = Tracks._vmContext;
    const def = Tracks.LIST.find((d) => d.id === id);
    assert.ok(def, id);
    const track = Tracks.build(def), n = track.n;
    assert.ok(track.kerbL && track.kerbR, `${id}: no kerb mask built`);
    const quad = { "-1": new Uint8Array(n), "1": new Uint8Array(n) };
    for (const c of ctx.TrackSurface.findCorners(track, 0.006)) {
      for (const sp of spans(c)) for (let k = sp.k0; k < sp.k1; k++) quad[sp.side][((k % n) + n) % n] = 1;
    }
    const extra = { L: [], R: [] };
    let marked = 0;
    for (let i = 0; i < n; i++) {
      if (track.kerbL[i]) { marked++; if (!quad["-1"][i]) extra.L.push(i); }
      if (track.kerbR[i]) { marked++; if (!quad["1"][i]) extra.R.push(i); }
    }
    assert.ok(marked > 0, `${id}: the mask marks no node`);
    assert.ok(extra.L.length > 0 && extra.R.length > 0, `${id}: the mask no longer runs past the paint (left ${extra.L.length}, right ${extra.R.length}): flip this test (#9560)`);
  });
}
