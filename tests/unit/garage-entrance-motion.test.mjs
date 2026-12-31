import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { absSrc } from '../helpers/abs-src.mjs';
import { ROOT } from '../helpers/root.mjs';
import { withM4 } from '../helpers/mat4-vm.mjs';
const moduleSource = readFileSync(new URL('../../js/garage/entrance-motion.js', import.meta.url), 'utf8');
function load(dataSource = '') {
  const ctx = vm.createContext({});
  vm.runInContext(dataSource, ctx, { filename: absSrc('js/data/garage-entrance-motion.js') });
  vm.runInContext(moduleSource, ctx, { filename: absSrc('js/garage/entrance-motion.js') });
  return vm.runInContext('GarageEntranceMotion', ctx);
}
const source = readFileSync(new URL('../../js/data/garage-entrance-motion.js', import.meta.url), 'utf8');
const T = { door: 1.8, lane: 2.6, pause: .4, back: 3.6 };
test('missing or corrupt export fails closed so arrival can use procedural fallback', () => {
  for (const code of ['', 'const GarageEntranceMotionData={version:2};',
    'const GarageEntranceMotionData={version:1,columns:[],lane:[[NaN]],back:[]};']) {
    const motion = load(code);
    assert.equal(motion.available(), false);
    assert.equal(motion.pose(4, T), null);
  }
});
test('authored phases join without a transform or wheel discontinuity and finish parked', () => {
  const motion = load(source);
  assert.equal(motion.available(), true);
  const lane = motion.sample('lane', 1), back = motion.sample('back', 0);
  for (const key of Object.keys(lane)) assert.ok(Math.abs(lane[key] - back[key]) < 1e-5, key + ' joins');
  const end = motion.pose(100, T);
  for (const key of ['x', 'z', 'yaw', 'steer', 'heave', 'pitch']) assert.ok(Math.abs(end[key]) < 1e-5, key + ' parked');
  assert.equal(motion.sample('out', .5), null);
});
test('mirroring preserves contact and distance, while tuner timing only remaps phase', () => {
  const motion = load(source), slow = { ...T, lane: T.lane * 2, back: T.back * 2 };
  for (let u = 0; u <= 1; u += .01) {
    const a = motion.sample('back', u, 1), b = motion.sample('back', u, -1);
    for (const key of Object.keys(a)) assert.ok(Math.abs(a[key] - b[key] * (['x', 'yaw', 'steer'].includes(key) ? -1 : 1)) < 1e-8);
    assert.ok(a.z >= 0 && a.z <= 13.001 && Math.abs(a.x) <= 5.001, 'inside route envelope');
    const p = motion.pose(T.door + T.lane * u, T), q = motion.pose(slow.door + slow.lane * u, slow);
    for (const key of Object.keys(p)) assert.ok(Math.abs(p[key] - q[key]) < 1e-8, key + ' time warp');
  }
});

const crewSource = readFileSync(new URL('../../js/garage/crew-draw.js', import.meta.url), 'utf8');
const arrivalSource = readFileSync(new URL('../../js/garage/arrival.js', import.meta.url), 'utf8');
// Keep V8 compilation distinct across scenarios that add lexical globals after boot.
// Reusing identical compiled source across these VM contexts caches a stale typeof lookup.
let arrivalContextId = 0;
function arrivalContext(authored = true) {
  const ctx = withM4(vm.createContext({}));
  vm.runInContext(crewSource, ctx, { filename: absSrc('js/garage/crew-draw.js') });
  if (authored) {
    vm.runInContext(source, ctx, { filename: absSrc('js/data/garage-entrance-motion.js') });
    vm.runInContext(moduleSource, ctx, { filename: absSrc('js/garage/entrance-motion.js') });
  }
  vm.runInContext(arrivalSource + '\n// isolated arrival scenario ' + (++arrivalContextId), ctx, { filename: absSrc('js/garage/arrival.js') });
  return { ctx, arrival: vm.runInContext('GarageArrival', ctx) };
}
function xyz(p) { return [p.x, p.z, p.yaw]; }
test('real arrival delegates entrance transforms to Blender data and preserves home and exit poses', () => {
  const { ctx, arrival } = arrivalContext(), legacy = arrivalContext(false).arrival;
  const motion = vm.runInContext('GarageEntranceMotion', ctx);
  const config = arrival.settings({ angle: 'left', enterCrew: 'current', homeCrew: 'current', leaveCrew: 'current', sway: 0 });
  let changed = false;
  for (let t = 0; t <= 9; t += .031) {
    const p = arrival.pose(t, config, true), baked = motion.pose(t, arrival.timeline(config), 1);
    assert.deepEqual(xyz(p), xyz(baked), 'entrance uses authored transform');
    if (Math.abs(p.x - legacy.pose(t, config, true).x) > .001) changed = true;
    for (const method of ['poseHome', 'poseOut']) {
      assert.equal(JSON.stringify(arrival[method](t, config, true)), JSON.stringify(legacy[method](t, config, true)), method + ' remains unchanged');
    }
  }
  assert.ok(changed, 'authored approach differs from procedural baseline');
});
test('late data cannot switch an active cold arrival, and explicit recovery can retain procedural motion when warm', () => {
  const { ctx, arrival } = arrivalContext(false), nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, inert: false, textContent: '',
      classList: { toggle() {} }, setAttribute() {}, focus() {} });
    return nodes.get(id);
  };
  const config = arrival.settings({ angle: 'left', enterCrew: 'current', sway: 0 });
  const run = arrival.create($, () => false, () => config, () => 0);
  run.start();
  vm.runInContext(source, ctx, { filename: absSrc('js/data/garage-entrance-motion.js') });
  vm.runInContext(moduleSource, ctx, { filename: absSrc('js/garage/entrance-motion.js') });
  let pose;
  for (let i = 0; i < 30; i++) pose = run.step(.1);
  assert.deepEqual(xyz(pose), xyz(arrival.pose(pose.seconds, { ...config, _entranceAuthored: false })), 'cold run retains procedural ownership');
  run.cancel();
  assert.equal(run.state, null);
  assert.equal(nodes.get('cs-inner').inert, false);
  const visits = [];
  for (const opts of [undefined, { authored: false }, { authored: true }]) {
    run.start(opts);
    for (let i = 0; i < 30; i++) pose = run.step(.1);
    visits.push({ transform: xyz(pose), articulated: pose.articulated === true });
  }
  const warm = xyz(arrival.pose(pose.seconds, config));
  const fallback = xyz(arrival.pose(pose.seconds, { ...config, _entranceAuthored: false }));
  assert.deepEqual(visits, [
    { transform: warm, articulated: true },
    { transform: fallback, articulated: false },
    { transform: warm, articulated: true },
  ], 'ready data is the default, explicit loader recovery stays procedural, and a later retry can adopt authored motion');
  run.finish();
  assert.equal(run.state.active, false);
  assert.equal(nodes.get('cs-inner').inert, false);
  assert.deepEqual(xyz(run.state), [0, 0, 0]);
});
test('direct preview pose latches its source before a lazy asset load and a fresh preview adopts it', () => {
  const { ctx, arrival } = arrivalContext(false);
  const config = arrival.settings({ angle: 'left', enterCrew: 'current', sway: 0 });
  arrival.pose(0, config);
  vm.runInContext(source, ctx, { filename: absSrc('js/data/garage-entrance-motion.js') });
  vm.runInContext(moduleSource, ctx, { filename: absSrc('js/garage/entrance-motion.js') });
  const legacy = arrivalContext(false).arrival;
  const continued = arrival.pose(5, config), baseline = legacy.pose(5, config);
  assert.deepEqual(xyz(continued), xyz(baseline), 'in-flight preview retains the path selected at its opening');
  const fresh = arrival.settings(config);
  arrival.pose(0, fresh);
  const next = arrival.pose(5, fresh);

  const motion = vm.runInContext('GarageEntranceMotion', ctx);
  assert.deepEqual(xyz(next), xyz(motion.pose(5, arrival.timeline(fresh), 1)), 'fresh preview adopts ready Blender samples');
  assert.ok(Math.abs(next.z - continued.z) > .001 || Math.abs(next.x - continued.x) > .001, 'test distinguishes the two paths');
});
test('wheel distance is signed metres and follows forward and reverse travel on both mirrored axes', () => {
  const motion = load(source);
  assert.equal(motion.WHEEL_RADIUS, .34);
  for (const side of [-1, 1]) {
    for (const phase of ['lane', 'back']) {
      let previous = motion.sample(phase, 0, side);
      for (let i = 1; i <= 64; i++) {
        const p = motion.sample(phase, i / 64, side);
        const distance = p.wheelDistance - previous.wheelDistance;
        const alongNose = (p.x - previous.x) * Math.sin(p.yaw) + (p.z - previous.z) * Math.cos(p.yaw);
        assert.ok(phase === 'lane' ? distance > 0 && alongNose > 0 : distance < 0 && alongNose < 0, phase + ': wheel and nose axes agree');
        assert.equal(p.wheelDistance, p.wheelRoll * .34);
        previous = p;
      }
    }
    assert.ok(Math.abs(motion.sample('lane', 1, side).wheelDistance - 22) < 2e-6, '22 metre lane travel, not 22 radians');
  }
});
test('only authored entrance exposes articulation, with body channels separate from the grounded root', () => {
  const { ctx, arrival } = arrivalContext(), motion = vm.runInContext('GarageEntranceMotion', ctx);
  const config = arrival.settings({ angle: 'left', enterCrew: 'current', sway: 0 });
  for (const t of [0, 3, 5.5, 7, 100]) {
    const p = arrival.pose(t, config), channels = motion.pose(t, arrival.timeline(config), 1);
    assert.equal(p.articulated, true);
    assert.equal(p.wheelDistance, channels.wheelDistance);
    assert.equal(p.steer, channels.steer);
    assert.equal(p.bodyPitch, channels.pitch);
    assert.equal(p.bodyHeave, channels.heave);
    for (const key of ['wheelDistance', 'steer', 'bodyPitch', 'bodyHeave']) assert.ok(Number.isFinite(p[key]), key + ' finite');
    assert.equal(p.y, undefined, 'body heave does not lift the grounded wheel/root transform');
  }
  const parked = arrival.pose(100, config);
  assert.deepEqual([parked.steer, parked.bodyPitch, parked.bodyHeave], [0, 0, 0]);
  const legacy = arrivalContext(false).arrival;
  for (const p of [legacy.pose(3, config), arrival.pose(3, { ...config, _entranceAuthored: false }), arrival.poseHome(3, config), arrival.poseOut(3, config)]) {
    for (const key of ['articulated', 'wheelDistance', 'steer', 'bodyPitch', 'bodyHeave']) assert.equal(Object.hasOwn(p, key), false, key + ' absent outside authored entrance');
  }
});

test('camera uses live source and fit endpoints, including an aliased destination buffer', () => {
  const motion = load(source), from = [5.4, 2.9, -3.8], to = [5.6, 2.2, 7.8];
  assert.equal(motion.cameraAvailable(), true);
  const out = new Float64Array(3);
  assert.equal(motion.camera(0, from, to, out), true);
  assert.deepEqual(Array.from(out), from);
  assert.equal(motion.camera(1, from, to, out), true);
  assert.deepEqual(Array.from(out), to);
  for (const fit of [to, [-6, 3.2, 8.4]]) {
    const separate = new Float64Array(3), alias = new Float64Array(fit);
    assert.equal(motion.camera(.51, from, fit, separate), true);
    assert.equal(motion.camera(.51, from, alias, alias), true);
    assert.deepEqual(Array.from(alias), Array.from(separate), 'fitted endpoint may share the output buffer');
  }
  for (const target of [[5, 1.69, 8], [5, 2, 6.79], [NaN, 2, 8]]) {
    out.set([7, 8, 9]);
    assert.equal(motion.camera(.5, from, target, out), false);
    assert.deepEqual(Array.from(out), [7, 8, 9], 'unsupported fit leaves the existing camera intact');
  }
});

test('invalid camera exports preserve usable car motion and refuse camera ownership', () => {
  const original = JSON.parse(vm.runInNewContext(source + ';JSON.stringify(GarageEntranceMotionData)', {}, {
    filename: absSrc('js/data/garage-entrance-motion.js'),
  }));
  const breakCamera = [
    d => { delete d.camera; },
    d => { d.camera.segments[0].points[1][0] += 1; },
    d => { d.camera.segments[0].u0 = .1; },
    d => { d.camera.segments.at(-1).fitEndpoint = false; },
    d => { d.camera.segments[1].points[0][0] += 1; },
  ];
  for (const corrupt of breakCamera) {
    const data = structuredClone(original); corrupt(data);
    const motion = load('const GarageEntranceMotionData=' + JSON.stringify(data) + ';');
    assert.equal(motion.available(), true, 'car channels remain independently usable');
    assert.ok(motion.pose(4, T));
    assert.equal(motion.cameraAvailable(), false);
    const out = [7, 8, 9];
    assert.equal(motion.camera(.5, [5.4, 2.9, -3.8], [5.6, 2.2, 7.8], out), false);
    assert.deepEqual(out, [7, 8, 9]);
  }
});
test('the CUT back-in eye follows the authored camera path; every other case keeps the fixed eye (#13090)', () => {
  const { ctx, arrival } = arrivalContext(), motion = vm.runInContext('GarageEntranceMotion', ctx);
  const cut = arrival.settings({ angle: 'cut', enterCrew: 'current', sway: 0 }), T = arrival.timeline(cut);
  const s2 = T.door + T.lane + T.pause, span = T.base - s2, fit = [0, 0, 0], want = [0, 0, 0];
  assert.equal(motion.endpoint(fit), true);
  const raw = vm.runInContext('GarageEntranceMotionData.camera.segments.at(-1).points[3]', ctx);
  assert.deepEqual(Array.from(raw, v => +v.toFixed(2)), [4.63, 2.04, 7.01], 'preserve the exported setup eye');
  assert.deepEqual(fit.map(v => +v.toFixed(2)), [1.4, 2.04, 7.01], 'hold the arrival inside the doorway sightline');
  let outside = false;
  for (let k = 0; k <= 1.0001; k += .05) {
    const t = s2 + span * k + 1e-9, p = arrival.pose(t, cut);
    assert.equal(motion.camera((t - s2) / span, arrival.CAMS.right, fit, want), true);
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(p.eye[j] - want[j]) < 1e-9, `eye[${j}] at k=${k.toFixed(2)}`);
    if (p.eye[2] > 6.8) outside = true;
  }
  assert.ok(outside, 'the dolly crosses the doorway');
  assert.deepEqual(Array.from(arrival.pose(s2 + span + 1, cut).eye), fit, 'holds on the fit endpoint past the back-in');
  // Fallback: today's fixed RIGHT eye (or the shot's own) on every path the authored camera does not own.
  const fixed = (p, cam) => assert.deepEqual(Array.from(p.eye), Array.from(arrival.CAMS[cam]));
  const mid = s2 + span / 2;
  fixed(arrival.pose(mid, cut, true), 'right');                                                     // reduce motion
  fixed(arrival.pose(mid, { ...cut, _entranceAuthored: false }), 'right');                          // procedural car
  fixed(arrival.pose(s2 - .05, cut), 'right');                                                      // shot 2 untouched
  fixed(arrival.pose(mid, arrival.settings({ angle: 'left', enterCrew: 'current', sway: 0 })), 'left');
  fixed(arrival.poseHome(mid, cut), 'right');                                                       // AFTER THE RACE
  fixed(arrival.pose(mid, arrival.settings({ angle: 'custom', shots: ['left', 'right', 'high'], enterCrew: 'current', sway: 0 })), 'high');
  // A custom shot 3 on RIGHT after another shot 2 keeps its blended cut, not the dolly.
  fixed(arrival.pose(mid, arrival.settings({ angle: 'custom', shots: ['left', 'left', 'right'], enterCrew: 'current', sway: 0 })), 'right');
  assert.deepEqual(Array.from(arrival.pose(mid, arrival.settings({ angle: 'right', enterCrew: 'current', sway: 0 })).eye),
    Array.from(arrival.pose(mid, cut).eye), 'the all-RIGHT angle shares the dolly: its shot 2 is RIGHT too');
  // Timing: the dolly spans the back-in plus its end beat whatever the CAR SPEED or END BEAT.
  const slow = arrival.settings({ angle: 'cut', enterCrew: 'current', sway: 0, carSpeed: 2, endBeat: 1 }), S = arrival.timeline(slow);
  const s2s = S.door + S.lane + S.pause;
  assert.deepEqual(Array.from(arrival.pose(s2s + 1e-9, slow).eye).map((v) => +v.toFixed(6)), Array.from(arrival.CAMS.right));
  assert.deepEqual(Array.from(arrival.pose(S.base, slow).eye), fit);
  assert.ok(arrival.pose(mid, arrival.settings({ angle: 'cut', move: 'push', enterCrew: 'current', sway: 0 })).eye[2] <= 6.1, 'a CAMERA MOVE keeps its own clamp');
  const legacy = arrivalContext(false).arrival;
  fixed(legacy.pose(mid, cut), 'right');                                                            // no motion module
  const data = JSON.parse(vm.runInNewContext(source + ';JSON.stringify(GarageEntranceMotionData)', {}, { filename: absSrc('js/data/garage-entrance-motion.js') }));
  delete data.camera;
  const noCam = vm.createContext({});
  withM4(noCam);
  vm.runInContext(crewSource, noCam, { filename: absSrc('js/garage/crew-draw.js') });
  vm.runInContext('const GarageEntranceMotionData=' + JSON.stringify(data) + ';', noCam, { filename: absSrc('js/data/garage-entrance-motion.js') });
  vm.runInContext(moduleSource, noCam, { filename: absSrc('js/garage/entrance-motion.js') });
  vm.runInContext(arrivalSource + '\n// no-camera scenario', noCam, { filename: absSrc('js/garage/arrival.js') });
  const carOnly = vm.runInContext('GarageArrival', noCam);
  const p = carOnly.pose(mid, cut);
  assert.equal(p.articulated, true, 'car motion still authored');
  fixed(p, 'right');                                                                                // no camera data
});
test('both garage wheel-radius exports are 0.34', () => {
  const ctx = vm.createContext({});
  vm.runInContext(moduleSource, ctx, { filename: absSrc('js/garage/entrance-motion.js') });
  vm.runInContext(readFileSync(path.join(ROOT, 'js/garage/departure-wheels.js'), 'utf8'), ctx, { filename: absSrc('js/garage/departure-wheels.js') });
  const entrance = vm.runInContext('GarageEntranceMotion', ctx);
  const departure = vm.runInContext('GarageDepartureWheels', ctx);
  assert.equal(entrance.WHEEL_RADIUS, 0.34);
  assert.equal(departure.WHEEL_RADIUS, 0.34);
  assert.equal(entrance.WHEEL_RADIUS, departure.WHEEL_RADIUS);
});

test('entry dolly keeps both sides of the car visible through the open bay during crew work', () => {
  const { arrival } = arrivalContext();
  const pit = vm.runInNewContext(readFileSync(path.join(ROOT, 'js/track/core/pit.js'), 'utf8') + '; TrackPit.BAY', {}, { filename: absSrc('js/track/core/pit.js') });
  const door = pit.depth / 2, jamb = pit.doorW / 2;
  for (const angle of ['right', 'cut']) for (const carSpeed of [.5, 1, 2]) {
    const cfg = arrival.settings({ angle, carSpeed, enterCrew: 'service', sway: 2 });
    const T = arrival.timeline(cfg);
    let outside = 0;
    for (let t = T.park - T.back; t < arrival.duration(cfg, 'in'); t += 1 / 60) {
      const { eye: [x, , z] } = arrival.pose(t, cfg);
      if (z < door) continue;
      outside++;
      for (const wheel of [-1, 1]) {
        const crossing = x + (wheel - x) * (z - door) / (z - 2);
        assert.ok(Math.abs(crossing) < jamb - .2, angle + ' at ' + t);
      }
    }
    assert.ok(outside > 0);
  }
});
