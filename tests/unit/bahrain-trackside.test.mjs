// Bahrain trackside pass (2026-11-30): the 2025 gravel bed on the OUTSIDE
// (driver's left) of the T4 exit, and the tyre-fronted Armco at the T3 exit.
// Pins the bed and its side: a sign flip would lay it on the inside of T4.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

const near = (a, b) => Math.abs(a - b) < 0.004;
const GRAVEL = [0.74, 0.66, 0.52];

test("bahrain T4 exit gravel bed sits on the outside (left)", () => {
  const Tracks = buildContext(null, { quiet: true });
  const def = Tracks.LIST.find((d) => d.id === "bahrain");
  const track = Tracks.build(def);
  const { pos, col } = track.propsGeo;
  assert.ok(pos && col, "propsGeo carries pos + col");
  const n = track.n;
  const t4 = def.turns[3];   // engine nodes run in the racing frame
  // Nearest engine node to each gravel vertex, compared with T4.
  let left = 0, right = 0, total = 0;
  const stride = col.length / (pos.length / 3);
  for (let i = 0; i < pos.length / 3; i++) {
    const c = [col[i * stride], col[i * stride + 1], col[i * stride + 2]];
    if (!(near(c[0], GRAVEL[0]) && near(c[1], GRAVEL[1]) && near(c[2], GRAVEL[2]))) continue;
    total++;
    const x = pos[i * 3], z = pos[i * 3 + 2];
    let best = -1, bd = Infinity;
    for (let k = 0; k < n; k += 2) {
      const d = (track.px[k] - x) ** 2 + (track.pz[k] - z) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    const side = (x - track.px[best]) * track.rx[best] + (z - track.pz[best]) * track.rz[best];
    // Only the T4 stretch: within ~3 % of a lap of T4 (scenery frame).
    const f = best / n, df = Math.abs(((f - t4 + 1.5) % 1) - 0.5);
    if (df > 0.03) continue;
    if (side < 0) left++; else right++;
  }
  assert.ok(total > 40, `gravel beds emit (got ${total} gravel vertices)`);
  assert.ok(left > 20, `T4 gravel present on the left/outside (got ${left})`);
  assert.ok(left > right * 4, `T4 gravel is outside, not inside (left ${left}, right ${right})`);
});
