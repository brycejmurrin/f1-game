/* scenery-small-carves-pin.test.mjs — characterization pins for the #7151 track
 * small carves (#6484 rows 12 + 3 + 8a).
 *
 * Row 3: fourteen circuit scenery files spell the start-line frac by hand,
 * `Math.round((1 - shift) * 1e4) / 1e4`, with shift read as either
 * `api.def._sceneryShift` or `TrackSpace.sceneryOriginDelta(api.def)`. The two
 * reads agree on every one of them because each has a non-zero shift (the
 * bare read would make SL NaN on a zero shift). The table below is the value
 * each file computes on today's centreline; the kit method that replaces the
 * fourteen copies must return exactly it.
 *
 * Row 12: `TrackBuildProps.buildSteps(track, { skipPits: true })` is the garage
 * exterior's call (exterior-geometry.js). Nothing pinned what the flag does:
 * the pit complex is not built, so `track.pitBuilt` is left untouched.
 *
 * Full-build byte identity (every *Geo buffer, lamp count, pit record) on the
 * fourteen circuits plus montreal, monaco, suzuka and silverstone was measured
 * before/after in the PR.
 * Run: node --test tests/unit/scenery-small-carves-pin.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import trackBuild from "../../tools/lib/track-build-vm.cjs";

const env = trackBuild.buildContext({});
const CircuitKit = vm.runInContext("CircuitKit", env.sandbox);
const defOf = (id) => env.Tracks.LIST.find((d) => d.id === id);

// Measured on tip 3b2e96a3 (buildCenterline, then the files' own expression).
const START_FRAC = {
  shanghai: 0.9105, imola: 0.4905, hungaroring: 0.0971, brands_hatch: 0.3102,
  abudhabi: 0.8985, jerez: 0.2173, mont_tremblant: 0.7167, donington: 0.2404,
  jeddah: 0.1324, vegas: 0.1573, spa: 0.0423, qatar: 0.3047,
  buddh: 0.7134, zolder: 0.2727,
};

test("start-line frac: the fourteen hand-written copies, pinned per circuit", () => {
  for (const [id, want] of Object.entries(START_FRAC)) {
    const def = defOf(id);
    assert.ok(def, `${id} is in Tracks.LIST`);
    env.Tracks.buildCenterline(def, { line: false });
    const shift = def._sceneryShift;
    assert.ok(Number.isFinite(shift) && shift !== 0, `${id}: non-zero shift (${shift}), so both reads agree`);
    assert.equal(Math.round((1 - shift) * 1e4) / 1e4, want, `${id}: legacy expression`);
    assert.ok(Object.is(CircuitKit.startFrac(def), want), `${id}: CircuitKit.startFrac`);
  }
});

test("CircuitKit.startFrac: 1 on a def without a shift", () => {
  assert.ok(Object.is(CircuitKit.startFrac({}), 1));
  assert.ok(Object.is(CircuitKit.startFrac({ _sceneryShift: 0.25 }), 0.75));
});

test("buildSteps({ skipPits: true }) leaves the pit complex unbuilt", () => {
  const def = defOf("qatar");
  const track = env.Tracks.build(def);
  assert.ok(track.pit && track.pitBuilt && track.pitBuilt.bays > 0, "a full build builds the pit complex");
  const props = vm.runInContext("TrackBuildProps", env.sandbox);
  const sentinel = { sentinel: true };
  track.pitBuilt = sentinel;
  const steps = props.buildSteps(track, { skipPits: true });
  for (let step = steps.next(); !step.done; step = steps.next()) { /* drain */ }
  assert.equal(track.pitBuilt, sentinel, "skipPits: SceneryPits never runs");
  env.trim(0);
});
