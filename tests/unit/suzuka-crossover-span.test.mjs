// Suzuka figure-8 green span must sit ON the lifted ribbon, not hover above it.
// Brief: clearance 5.5 left the soffit topping at y≈15 while the SRTM+bridges
// upper ribbon sits near y≈20 (≈5 m unsupported blob). Edge beams stay flush
// (clearance ≤ 0.5 m); soffit clearance tracks (upper − lower − thickness).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

function blockYRange(track, id) {
  const geo = track.propsGeo;
  const b = (geo.__blocks || []).find((x) => x.id === id);
  if (!b) return null;
  const pos = geo.pos;
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < b.count; i++) {
    const y = pos[(b.base + i) * 3 + 1];
    if (y < ymin) ymin = y;
    if (y > ymax) ymax = y;
  }
  return { ymin, ymax };
}

test("suzuka-crossover-green-span emits flush with the upper ribbon", () => {
  const Tracks = buildContext(null, { quiet: true });
  const def = Tracks.LIST.find((d) => d.id === "suzuka");
  assert.ok(def, "suzuka def");
  const track = Tracks.build(def);
  const md = track.modelDiagnostics;
  assert.ok(md, "modelDiagnostics");

  const green = md.emitted.filter((e) => e.id === "suzuka-crossover-green-span");
  assert.equal(green.length, 1, "green-span must emit exactly once");
  assert.ok(green[0].overhead, "green-span is an overheadSpan");
  assert.ok(
    green[0].clearance <= 0.5,
    `green-span clearance ${green[0].clearance} must be ≤ 0.5 m (flush with ribbon)`,
  );

  const deck = md.emitted.find((e) => e.id === "suzuka-crossover-deck");
  assert.ok(deck, "dark soffit deck still emits");
  assert.ok(deck.clearance >= 4.8, "lower-road clearance ≥ 4.8 m");

  const portal = md.emitted.find((e) => e.id === "suzuka-crossover-portal");
  assert.ok(portal, "crossover portal still emits");

  const cheek = md.emitted.find((e) => e.id === "suzuka-crossover-green-cheek-left");
  assert.ok(cheek, "green cheek pier must emit (was onTrack-skipped on the figure-8 left)");

  const hard = []
    .concat(md.invalid.filter((d) => d.required))
    .concat(md.unsafe.filter((d) => d.required))
    .concat(md.suppressed.filter((d) => d.required));
  assert.deepEqual(hard, [], "no required model diagnostics failures");
});

test("suzuka-crossover-deck soffit seats under the upper ribbon", () => {
  const Tracks = buildContext(null, { quiet: true });
  const track = Tracks.build(Tracks.LIST.find((d) => d.id === "suzuka"));
  const n = track.n;
  const upperY = track.py[Math.round(0.845 * n) % n];
  const lowerY = track.py[Math.round(0.437 * n) % n];
  const md = track.modelDiagnostics;
  const deckMeta = md.emitted.find((e) => e.id === "suzuka-crossover-deck");
  assert.ok(deckMeta, "deck meta");
  // Requirement: the deck's declared clearance must cover the physical gap between
  // the two ribbons (rise − 3.0 allows the soffit/deck thickness) and never drop
  // below 4.8 m, the minimum car-over-car headroom the foundation specs enforce.
  // (Was hardcoded 5.5 → mid-gap.) verify-track coverage lives in tools/track.
  const rise = upperY - lowerY;
  assert.ok(
    deckMeta.clearance >= 4.8 && deckMeta.clearance >= rise - 3.0,
    `deck clearance ${deckMeta.clearance.toFixed(2)} should track rise ${rise.toFixed(2)}`,
  );
  const deck = blockYRange(track, "suzuka-crossover-deck");
  assert.ok(deck, "deck block present");
  // Soffit top within 1.0 m under the upper ribbon — was ~5 m mid-gap blob.
  // (ymin includes support piers to grade; do not assert underside from AABB.)
  const gap = upperY - deck.ymax;
  assert.ok(
    gap >= -0.15 && gap <= 1.0,
    `deck top ${deck.ymax.toFixed(2)} must sit under upper ${upperY.toFixed(2)} (gap ${gap.toFixed(2)})`,
  );
});

// Lateral distance from the road edge to the nearest thing DRAWN at car height on `side` of node k.
function drawnFace(track, k, side) {
  const { pos, idx } = track.propsGeo, { px, py, pz, rx, rz, tx, tz } = track;
  let best = Infinity;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3;
    if (Math.abs(pos[a] - px[k]) + Math.abs(pos[a + 2] - pz[k]) > 60) continue;
    const v = [0, 1, 2].map((j) => {
      const q = idx[i + j] * 3, x = pos[q] - px[k], z = pos[q + 2] - pz[k];
      return [x * tx[k] + z * tz[k], side * (x * rx[k] + z * rz[k]) - track.hw[k], pos[q + 1] - py[k]];
    });
    const ys = v.map((p) => p[2]);
    if (Math.min(...ys) > 1 || Math.max(...ys) < 0.4) continue;
    for (let e = 0; e < 3; e++) {
      const p = v[e], q = v[(e + 1) % 3];
      if ((p[0] < 0) === (q[0] < 0)) continue;
      const lat = p[1] + (q[1] - p[1]) * p[0] / (p[0] - q[0]);
      if (lat > -2) best = Math.min(best, lat);
    }
  }
  return best;
}

// #16383 row 2: `bridges` raises only the road. The driving limit ran 10-16 m out over a road surface
// that ends at 9 m, so a car hung in the air, and tyre walls on the ground 4-13 m below stopped it.
test("suzuka flyover: both edges are walled by a drawn parapet from 4746 to 5106 m", () => {
  const Tracks = buildContext(null, { quiet: true });
  const track = Tracks.build(Tracks.LIST.find((d) => d.id === "suzuka"));
  const ds = track.total / track.n, RIBBON = 2, CAR = 1.1;   // the verge past the road edge; WALL_CLEAR
  const bad = [];
  for (let k = Math.floor(4746 / ds); k * ds <= 5106 + ds; k++) {
    for (const side of [-1, 1]) {
      const lim = (side > 0 ? track.barR : track.barL)[k] - track.hw[k];
      const face = drawnFace(track, k, side);
      if (!(lim + 0.9 <= RIBBON)) bad.push(`${Math.round(k * ds)} m side ${side}: limit ${lim.toFixed(2)} m lets a car off the surface`);
      // The limit is the parapet's own: nothing else (a prop on the ground below) may bring it in further.
      if (!(Math.abs(lim + CAR - face) < 0.25)) bad.push(`${Math.round(k * ds)} m side ${side}: stopped ${(lim + CAR).toFixed(2)} m out, drawn face at ${face.toFixed(2)} m`);
    }
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} bad edges`);
});

// #16526 row 3: at each end the parapet flares from the deck edge out to the run-off. Each flare books its own
// limit, one straight line: without it only the 5-node feather is left, and a car reaches the drop behind it.
test("suzuka flyover: a drawn flare at each end opens the limit in a straight line to the run-off", () => {
  const Tracks = buildContext(null, { quiet: true });
  const track = Tracks.build(Tracks.LIST.find((d) => d.id === "suzuka")), n = track.n;
  const CAR = 1.1, DECK = 0.55;   // the deck parapet's limit: 2.0 m out, half its 0.7 m width, CAR
  const bad = [];
  for (const side of [-1, 1]) {
    const lim = (k) => (side > 0 ? track.barR : track.barL)[k] - track.hw[k];
    const onDeck = (k) => Math.abs(lim(k) - DECK) < 0.02;
    const top = Math.round(0.845 * n);
    assert.ok(onDeck(top), `side ${side}: the deck parapet sets the limit at the crossing`);
    // [end, step, run-off limit, nodes]: under 1 m a node; the left exit stops at the TecPro, 4.5 m out.
    for (const [end, dir, to, nodes] of [["entry", -1, 9, 9], ["exit", 1, side < 0 ? 3.4 : 9, side < 0 ? 3 : 9]]) {
      let k = top;
      while (onDeck(k + dir)) k += dir;
      for (let i = 1; i <= nodes; i++) {
        const at = k + dir * i, want = DECK + (to - DECK) * i / nodes, name = `${end} side ${side} node ${i}`;
        if (Math.abs(lim(at) - want) > 0.1) bad.push(`${name}: limit ${lim(at).toFixed(2)} m, flare ${want.toFixed(2)} m`);
        const face = drawnFace(track, at, side);
        if (Math.abs(lim(at) + CAR - face) > 0.25) bad.push(`${name}: stopped ${(lim(at) + CAR).toFixed(2)} m out, drawn face at ${face.toFixed(2)} m`);
      }
    }
  }
  assert.deepEqual(bad, [], `${bad.length} bad flare nodes`);
});
