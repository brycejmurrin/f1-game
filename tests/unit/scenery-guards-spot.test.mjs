// scenery-guards-spot — #7927 m3b (#7668 rows 8, 11, 17).
// SceneryGuards.spotState / sunk, and the overhead clearance decoder.
// The 5 vs 5.5 split stays: CLEARANCE_DEFAULT is 5.5 (undefined clearance on a
// pedestrian bridge), CLEARANCE_BOX is 5 (a falsy clearance sizing a leg or a
// region box). CLEARANCE_MIN is 4.8. Pins: spotState, sunk, overheadSpan at
// unset / 4.8 / 5 / 5.5, and the pit-complex counters on hungaroring and qatar.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

function load() {
  const sandbox = { console, Math, Array, Object, Number, Map, Set, Float32Array, Float64Array, Uint32Array };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const rel of [
    "js/core/log.js",
    "js/track/scenery/data.js",
    "js/track/scenery/guards.js",
    "js/track/scenery/geo-buffers.js",
    "js/track/scenery/models.js",
    "js/track/scenery/landmark-kit.js",
    "js/track/scenery/circuit-kit.js",
  ]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(rel) });
  }
  return sandbox;
}

const sb = load();
const { SceneryGuards, TrackModels, TrackSceneryData, CircuitKit } = sb;

function tri(spot) {
  return !spot.road ? true : (spot.pit ? "pit" : false);
}

test("clearance constants keep the 5 vs 5.5 split", () => {
  assert.equal(TrackSceneryData.CLEARANCE_MIN, 4.8);
  assert.equal(TrackSceneryData.CLEARANCE_DEFAULT, 5.5);
  assert.equal(TrackSceneryData.CLEARANCE_BOX, 5);
});

test("spotState box query is the preflight tri-state, and a miss does not read the pit flag", () => {
  let reads = 0;
  const miss = SceneryGuards.spotState({
    center: [0, 0, 0], size: [1, 1, 1], basis: null,
    rejBox: () => false,
    pitRejected: () => { reads++; return true; },
  });
  assert.deepEqual({ ...miss }, { road: false, pit: false });
  assert.equal(tri(miss), true);
  assert.equal(reads, 0, "a clear box never asks pitRejected");

  const road = SceneryGuards.spotState({
    center: [1, 0, 0], size: [2, 1, 2], basis: null,
    rejBox: (c, sz) => c[0] === 1 && sz[0] === 2,
    pitRejected: () => false,
  });
  assert.deepEqual({ ...road }, { road: true, pit: false });
  assert.equal(tri(road), false);

  const pit = SceneryGuards.spotState({
    center: [0, 0, 0], size: [1, 1, 1], basis: null,
    rejBox: () => true,
    pitRejected: () => true,
  });
  assert.deepEqual({ ...pit }, { road: true, pit: true });
  assert.equal(tri(pit), "pit");
});

test("spotState point query is the pit footprint only", () => {
  const seen = [];
  const clear = SceneryGuards.spotState({
    k: 3, lat: 4, halfLat: 0.5, outer: 1,
    inPitFootprint: (k, lat, half, outer) => { seen.push([k, lat, half, outer]); return false; },
  });
  assert.deepEqual({ ...clear }, { road: false, pit: false });
  assert.deepEqual(seen, [[3, 4, 0.5, 1]]);
  const inside = SceneryGuards.spotState({
    k: 3, lat: 4, halfLat: 0.5,
    inPitFootprint: () => true,
  });
  assert.deepEqual({ ...inside }, { road: false, pit: true });
});

test("sunk skips a detail only when two top samples are under the terrain and none are above", () => {
  const o = [0, 0, 0];
  const bb = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const s = [2, 2, 2];
  const flat = (y) => () => y;
  assert.equal(SceneryGuards.sunk(o, bb, s, flat(0)), false, "top above the terrain stays");
  assert.equal(SceneryGuards.sunk(o, bb, s, flat(2)), true, "whole top under the terrain is buried");
  assert.equal(SceneryGuards.sunk(o, bb, s, () => null), false, "off-mesh samples are not a burial");
  let n = 0;
  assert.equal(SceneryGuards.sunk(o, bb, s, () => (n++ < 2 ? 2 : null)), true, "two unders and no above");
  n = 0;
  assert.equal(SceneryGuards.sunk(o, bb, s, () => (n++ < 1 ? 2 : null)), false, "one under is not enough");
  assert.equal(SceneryGuards.sunk(o, bb, s, (x) => (x === 0 ? 2 : 0)), false, "a corner above the terrain keeps the prim");
});

test("normaliseOverhead keeps each site's default", () => {
  const num = (spec) => TrackModels.normaliseOverhead(spec);
  const unset = num({});
  assert.equal(Number.isNaN(unset.clearance), true);
  assert.equal(unset.minimum, TrackSceneryData.CLEARANCE_MIN);
  assert.equal(unset.ok, false);
  assert.deepEqual(
    [4.799, 4.8, 5, 5.5].map((c) => num({ clearance: c }).ok),
    [false, true, true, true],
  );
  assert.equal(num({ clearance: 5, minimumClearance: 6 }).ok, false);

  const bridge = (spec) => TrackModels.normaliseOverhead(spec, {
    mode: "undefined",
    fallback: TrackSceneryData.CLEARANCE_DEFAULT,
    minimum: TrackSceneryData.CLEARANCE_MIN,
  });
  assert.equal(bridge({}).clearance, 5.5);
  assert.equal(bridge({}).ok, true);
  assert.equal(bridge({ clearance: 0 }).clearance, 0, "0 is not filled in");
  assert.equal(bridge({ clearance: 0 }).ok, false);
  assert.equal(bridge({ clearance: 5 }).clearance, 5);
  assert.equal(bridge({ clearance: 5.5 }).clearance, 5.5);

  const box = (spec) => TrackModels.normaliseOverhead(spec, {
    mode: "falsy", fallback: TrackSceneryData.CLEARANCE_BOX,
  });
  assert.equal(box({}).clearance, 5);
  assert.equal(box({ clearance: 0 }).clearance, 5);
  assert.equal(box({ clearance: 5 }).clearance, 5);
  assert.equal(box({ clearance: 5.5 }).clearance, 5.5);
  assert.equal(box({ clearance: 4.8 }).clearance, 4.8);
});

test("overheadSpan at clearance unset / 4.8 / 5 / 5.5", () => {
  const frame = { c: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1], hw: 7 };
  const run = (clearance) => {
    const diagnostics = { emitted: [], suppressed: [], invalid: [], unsafe: [] };
    const spec = { id: "span", frac: 0, thickness: 0.9, depth: 1.4 };
    if (clearance !== undefined) spec.clearance = clearance;
    const models = TrackModels.create({
      out: { pos: [], nrm: [], col: [], idx: [], mat: [] },
      diagnostics,
      emitBox: () => {},
      frameAt: () => frame,
      track: { total: 1000 },
    });
    return { ok: models.overheadSpan(spec), diagnostics };
  };
  const missing = run(undefined);
  assert.equal(missing.ok, false);
  assert.equal(missing.diagnostics.unsafe.length, 1);
  assert.equal(Number.isNaN(missing.diagnostics.unsafe[0].clearance), true);
  assert.equal(missing.diagnostics.unsafe[0].minimum, 4.8);
  assert.equal(run(4.799).ok, false);
  assert.equal(run(4.8).ok, true);
  assert.equal(run(5).ok, true);
  assert.equal(run(5.5).ok, true);
  assert.equal(run(5).diagnostics.unsafe.length, 0);
});

test("a missing inPit predicate is pitClear: the chord is not in the pit", () => {
  assert.equal(TrackModels.pitClear(), false);
  const diagnostics = { emitted: [], suppressed: [], invalid: [], unsafe: [] };
  const models = TrackModels.create({
    out: { pos: [], nrm: [], col: [], idx: [] },
    diagnostics,
    emitBox: () => true,
    groundHeight: () => 0,
    groundPoint: (k, side, dist, y) => [k, y, dist],
    n: 20,
  });
  assert.equal(models.groundedSegments({
    id: "segs", points: [{ k: 0, side: 1, dist: 2 }, { k: 4, side: 1, dist: 2 }],
  }), true);
  assert.equal(diagnostics.suppressed.length, 0);
});

test("pedestrianBridge fills only an undefined clearance, at 5.5", () => {
  const calls = [];
  const kit = CircuitKit.create({
    models: { overheadSpan: (spec) => { calls.push(spec); return true; } },
    theme: { palette: { shell: [0.5, 0.5, 0.5] } },
  });
  const spec = (clearance) => {
    const s = { id: "bridge", frac: 0.25 };
    if (clearance !== undefined) s.clearance = clearance;
    return s;
  };
  assert.equal(kit.pedestrianBridge(spec(undefined)), true);
  assert.equal(calls.at(-1).clearance, 5.5);
  assert.equal(calls.at(-1).minimumClearance, 4.8);
  for (const c of [4.8, 5, 5.5]) {
    assert.equal(kit.pedestrianBridge(spec(c)), true, String(c));
    assert.equal(calls.at(-1).clearance, c);
  }
  const before = calls.length;
  assert.equal(kit.pedestrianBridge(spec(4.799)), false);
  assert.equal(calls.length, before, "under the floor, overheadSpan is not called");
  assert.equal(kit.pedestrianBridge(spec(0)), false);
});

function reasonsOf(track) {
  const bag = {};
  for (const row of (track.modelDiagnostics.suppressed || [])) {
    const r = row.reason || "";
    bag[r] = (bag[r] || 0) + 1;
  }
  return bag;
}

test("pitSide reads the built pit side, and a missing pit is 0", () => {
  assert.equal(SceneryGuards.pitSide(null), 0);
  assert.equal(SceneryGuards.pitSide({}), 0);
  assert.equal(SceneryGuards.pitSide({ pit: { side: 1 } }), 1);
  assert.equal(SceneryGuards.pitSide({ pit: { side: -1 } }), -1);
});

test("preCullBackdrop asks onTrack at the anchor and skips without staging", () => {
  const asked = [];
  const drawn = [];
  const api = {
    anchor: (k, side, dist) => ({ c: [10 + k, 0, 20 + dist] }),
    onTrack: (x, z, margin) => { asked.push([x, z, margin]); return asked.length === 1; },
    backdrop: (...args) => { drawn.push(args); return "drew"; },
  };
  const backdrop = SceneryGuards.preCullBackdrop(api);
  const sz = [12, 9, 6], col = [0.1, 0.2, 0.3];
  assert.equal(backdrop(4, 1, 50, sz, col), undefined);
  assert.deepEqual(asked, [[14, 70, 12]]);
  assert.deepEqual(drawn, []);
  // The old wrappers did not return backdrop's result.
  backdrop(4, -1, 50, sz, col);
  assert.deepEqual(drawn, [[4, -1, 50, sz, col]]);
});

test("built pit side is +1 at spa and mexico, and -1 at interlagos", () => {
  const Tracks = buildContext(null, { quiet: true });
  const side = (id) => {
    const track = Tracks.build(Tracks.LIST.find((d) => d.id === id));
    return track.pit.side;
  };
  assert.equal(side("spa"), 1);
  assert.equal(side("interlagos"), -1);
  // Mexico authors no pit.side. TrackPit.resolve yields +1.
  assert.equal(side("mexico"), 1);
});

test("pit-complex counters and the preflight tri-state stay put on hungaroring and qatar", () => {
  const Tracks = buildContext(null, { quiet: true });
  const build = (id) => Tracks.build(Tracks.LIST.find((d) => d.id === id));
  const hungaroring = build("hungaroring");
  assert.equal(!!hungaroring.pit, true);
  assert.ok((hungaroring.modelDiagnostics.emitted || []).some((e) => e.id === "hungaroring-start-gantry"));
  assert.deepEqual({ ...hungaroring.modelDiagnostics.supersededByPit }, { bush: 3, groundedSegments: 238 });
  assert.deepEqual(reasonsOf(hungaroring), { "76 chord(s) superseded by the pit complex": 2 });

  const qatar = build("qatar");
  assert.equal(!!qatar.pit, true);
  assert.ok((qatar.modelDiagnostics.emitted || []).some((e) => e.id === "gantry-0"));
  assert.deepEqual({ ...qatar.modelDiagnostics.supersededByPit }, { place: 1, building: 1, wall: 9 });
  assert.deepEqual(reasonsOf(qatar), {
    "emitted footprint rejected": 2,
    "superseded by the pit complex": 27,
  });
});

// SceneryGuards.lapRuns — #7927 m3d (#7668 rows 16, 18): the one lap-run node
// mask buildSteps' spectatorFence dedupes its catch-fence runs with. Pins the
// node span of a plain run, a run across the start line (s1 > 1), a full lap
// (every node with wholeLap, one node without), and per-side mark/covered.
function loadLapRuns() {
  const sandbox = { console, Math, Array, Object, Number, Map, Set, Float32Array, Float64Array, Uint8Array, Uint32Array };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const rel of ["js/core/log.js", "js/core/mat4.js", "js/track/scenery/guards.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(rel) });
  }
  return sandbox;
}

const LapGuards = loadLapRuns().SceneryGuards;
const LAP_N = 100;

test("range: node span of a plain run, a wrapped run and a full lap", () => {
  const runs = LapGuards.lapRuns(LAP_N);
  assert.deepEqual({ ...runs.range(0.1, 0.2) }, { k0: 10, span: 10 });
  assert.deepEqual({ ...runs.range(0.97, 1.03) }, { k0: 97, span: 6 });
  assert.deepEqual({ ...runs.range(0, 1) }, { k0: 0, span: 0 });
  assert.deepEqual({ ...runs.range(0, 1, true) }, { k0: 0, span: LAP_N - 1 });
});

test("mark / covered: per side, wrapping, full lap", () => {
  const runs = LapGuards.lapRuns(LAP_N);
  runs.mark(0.97, 1.03, 1);
  assert.equal(runs.covered(0, 0, 1), true);
  assert.equal(runs.covered(99, 0, 1), true);
  assert.equal(runs.covered(4, 10, 1), false);
  assert.equal(runs.covered(0, 0, -1), false);
  runs.mark(0, 1, -1);
  for (let k = 0; k < LAP_N; k++) assert.equal(runs.covered(k, 0, -1), true);
});
