// @doc Sochi's decorative pit buildings stand on the working pit's side of the start straight, its main grandstand opposite (#15537).
// The real pits are on the right and the main grandstand on the left (OSM ways 306234479, 250086800, 207638109).
// The old scenery built four pit bays and race control on the left, across the road from the working pit lane.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const H = createRequire(import.meta.url)("../../tools/lib/track-build-vm.cjs");

test("sochi: pit buildings stand on the pit side, the main grandstand across the road", () => {
  const e = H.buildContext({}), m0 = e.mark();
  const def = e.Tracks.LIST.find((d) => d.id === "sochi");
  // The scenery closure's own requests, read as it makes them: the side each model was authored on.
  const stands = [], models = [];
  const scenery = e.sandbox.TrackScenery.sochi;
  e.sandbox.TrackScenery.sochi = (api) => scenery({
    ...api,
    grandstandEx: (s, side, ...rest) => { stands.push({ s, side }); return api.grandstandEx(s, side, ...rest); },
    modelGroup: (id, frame, ...rest) => { models.push({ id, c: [...frame.center] }); return api.modelGroup(id, frame, ...rest); },
  });
  const t = e.Tracks.build(def);
  try {
    const sideOf = (c) => {
      let best = Infinity, lat = 0;
      for (let k = 0; k < t.n; k++) {
        const dx = c[0] - t.px[k], dz = c[2] - t.pz[k], d = dx * dx + dz * dz;
        if (d < best) { best = d; lat = dx * t.rx[k] + dz * t.rz[k]; }
      }
      return Math.sign(lat);
    };
    const pit = t.pit.side;
    assert.equal(pit, 1, "the working pit is on the right, as at the real circuit");
    const pitModels = models.filter((m) => /pit|race-control/.test(m.id));
    assert.ok(pitModels.some((m) => m.id === "sochi-race-control"), "race control is authored");
    assert.deepEqual(pitModels.filter((m) => sideOf(m.c) !== pit).map((m) => m.id), [], "pit buildings across the road from the pit lane");
    assert.ok(t.modelDiagnostics.emitted.some((m) => m.id === "sochi-race-control"), "race control is built, not dropped by the pit complex");

    // Main grandstand: on the start straight, opposite the pits.
    const main = stands.filter((g) => g.s > 0.96 || g.s < 0.024);
    assert.ok(main.length >= 1, "a main grandstand is authored on the start straight");
    assert.deepEqual(main.filter((g) => g.side === pit), [], "a main stand on the pit side is superseded and never built");
    const { supersededByPit, suppressedCounts } = t.modelDiagnostics;
    assert.equal(supersededByPit.grandstand, undefined, "no stand is dropped by the pit complex");
    assert.equal(suppressedCounts.grandstand, undefined, "no stand is refused by the guards");
  } finally { e.trim(m0); e.release(t); }
});
