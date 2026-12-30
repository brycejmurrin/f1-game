// @doc Sochi's decorative pit buildings stand on the working pit's side of the start straight, its main grandstand opposite (#15537);
// the motorhomes and TV compound are in that paddock, the railway station across the road (#15747).
// The real pits are on the right and the main grandstand on the left (OSM ways 306234479, 250086800, 207638109),
// and the railway station is on the left (OSM way 209179369).
// The old scenery built four pit bays and race control on the left, across the road from the working pit lane.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const H = createRequire(import.meta.url)("../../tools/lib/track-build-vm.cjs");

test("sochi: pit buildings stand on the pit side, the main grandstand across the road", () => {
  const e = H.buildContext({}), m0 = e.mark();
  const def = e.Tracks.LIST.find((d) => d.id === "sochi");
  // The scenery closure's own requests, read as it makes them: the side each model was authored on.
  const stands = [], models = [], paddock = [];
  const scenery = e.sandbox.TrackScenery.sochi;
  e.sandbox.TrackScenery.sochi = (api) => scenery({
    ...api,
    grandstandEx: (s, side, ...rest) => { stands.push({ s, side }); return api.grandstandEx(s, side, ...rest); },
    motorhome: (k, side, gap, w, ...rest) => {
      paddock.push({ kind: "motorhome", k, c: [...api.anchor(k, side, gap + w / 2).c], half: w / 2, run: 0 });
      return api.motorhome(k, side, gap, w, ...rest);
    },
    broadcastCompound: (k, side, gap, ...rest) => {
      paddock.push({ kind: "broadcastCompound", k, c: [...api.anchor(k, side, gap).c], half: 4.5, run: 11.3 });
      return api.broadcastCompound(k, side, gap, ...rest);
    },
    modelGroup: (id, frame, ...rest) => { models.push({ id, c: [...frame.center], size: frame.size, b: frame.basis }); return api.modelGroup(id, frame, ...rest); },
  });
  const t = e.Tracks.build(def);
  try {
    // The nearest road node decides the side, so a prop that strays past the infield is read against the road it is beside.
    const nearest = (c) => {
      let best = Infinity, lat = 0;
      for (let k = 0; k < t.n; k++) {
        const dx = c[0] - t.px[k], dz = c[2] - t.pz[k], d = dx * dx + dz * dz;
        if (d < best) { best = d; lat = dx * t.rx[k] + dz * t.rz[k]; }
      }
      return { lat, d: Math.sqrt(best) };
    };
    const sideOf = (c) => Math.sign(nearest(c).lat);
    const pit = t.pit.side;
    assert.equal(pit, 1, "the working pit is on the right, as at the real circuit");
    const pitModels = models.filter((m) => /pit|race-control/.test(m.id));
    assert.ok(pitModels.some((m) => m.id === "sochi-race-control"), "race control is authored");
    assert.deepEqual(pitModels.filter((m) => sideOf(m.c) !== pit).map((m) => m.id), [], "pit buildings across the road from the pit lane");
    assert.ok(t.modelDiagnostics.emitted.some((m) => m.id === "sochi-race-control"), "race control is built, not dropped by the pit complex");

    // Paddock: motorhomes and the TV compound on the pit side, clear of the road and its barriers.
    assert.ok(paddock.filter((p) => p.kind === "motorhome").length >= 6, "a row of motorhomes is authored");
    assert.equal(paddock.filter((p) => p.kind === "broadcastCompound").length, 1, "one broadcast compound is authored");
    assert.deepEqual(paddock.filter((p) => sideOf(p.c) !== pit).map((p) => `${p.kind}@${p.k}`), [], "paddock vehicles across the road from the pits");
    assert.deepEqual(paddock.filter((p) => nearest(p.c).d - p.half < 30).map((p) => `${p.kind}@${p.k}`), [], "paddock vehicles too near a road");
    // A motorhome is 10 x 6 m, so 6 m past a venue's frame leaves it outside at any angle; the compound is a row
    // 22.6 m long, so its two ends are tested too. Ground patches carry no basis.
    const inside = (p, m) => m.b && [-p.run, 0, p.run].some((along) => [0, 2].every((axis) =>
      Math.abs((p.c[0] + t.tx[p.k] * along - m.c[0]) * m.b[axis][0]
        + (p.c[2] + t.tz[p.k] * along - m.c[2]) * m.b[axis][2]) < m.size[axis] / 2 + 6));
    assert.deepEqual(paddock.flatMap((p) => models.filter((m) => inside(p, m)).map((m) => `${p.kind}@${p.k} in ${m.id}`)), [],
      "paddock vehicles inside a building");

    // Railway station: across the road from the pits, clear of the road.
    const station = models.find((m) => m.id === "sochi-olympic-park-station");
    assert.ok(station, "the railway station is authored");
    assert.equal(sideOf(station.c), -pit, "the railway station is on the pit side");
    assert.ok(nearest(station.c).d - 18 > 30, "the railway station is too near the road");
    assert.ok(t.modelDiagnostics.emitted.some((m) => m.id === "sochi-olympic-park-station"), "the railway station is built");

    // Main grandstand: on the start straight, opposite the pits.
    const main = stands.filter((g) => g.s > 0.96 || g.s < 0.024);
    assert.ok(main.length >= 1, "a main grandstand is authored on the start straight");
    assert.deepEqual(main.filter((g) => g.side === pit), [], "a main stand on the pit side is superseded and never built");
    const { supersededByPit, suppressedCounts } = t.modelDiagnostics;
    assert.equal(supersededByPit.grandstand, undefined, "no stand is dropped by the pit complex");
    assert.equal(suppressedCounts.grandstand, undefined, "no stand is refused by the guards");
    for (const kind of ["motorhome", "broadcastCompound"]) {
      assert.equal(supersededByPit[kind], undefined, `no ${kind} is dropped by the pit complex`);
      assert.equal(suppressedCounts[kind], undefined, `no ${kind} is refused by the guards`);
    }
  } finally { e.trim(m0); e.release(t); }
});
