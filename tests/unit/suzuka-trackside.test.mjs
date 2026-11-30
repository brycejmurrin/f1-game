// Suzuka trackside pass (2026-11-30): gravel beds on the OUTSIDE of the
// corners that have them (T1-T2, Esses, Degner, Spoon), asphalt at the
// hairpin and the Casio escape. Pins the colour runs and the side: a sign
// flip would lay T1's gravel on the inside of the corner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

const near = (a, b) => Math.abs(a - b) < 0.004;
const GRAVEL = [0.66, 0.63, 0.57];

test("suzuka gravel beds sit on the outside of T1-T2", () => {
  const Tracks = buildContext(null, { quiet: true });
  const def = Tracks.LIST.find((d) => d.id === "suzuka");
  const track = Tracks.build(def);
  const { pos, col } = track.propsGeo;
  assert.ok(pos && col, "propsGeo carries pos + col");
  const n = track.n;
  const shift = def._sceneryShift || 0;
  const t1 = ((((def.turns[0] - shift) % 1) + 1) % 1);
  // Engine node of T1 in the scenery frame: walk the nearest node to the bed.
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
    // Only the T1-T2 stretch: within ~3 % of a lap of T1 (scenery frame).
    const f = best / n, df = Math.abs(((f - t1 + 1.5) % 1) - 0.5);
    if (df > 0.03) continue;
    if (side < 0) left++; else right++;
  }
  assert.ok(total > 200, `gravel beds emit (got ${total} gravel vertices)`);
  assert.ok(left > 50, `T1-T2 gravel present on the left/outside (got ${left})`);
  assert.ok(left > right * 4, `T1-T2 gravel is outside, not inside (left ${left}, right ${right})`);
});
