// Pit canopy luminaires stay in the culled frame on the working lane at night
// (behind-cam bias, tail-light reserve with traffic, phone 24 and TLX-lite 16).
// Pure Node — same stack as lamp-fixture-anchor / frame-lights-shed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { seedLog } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

function loadLighting(trackEnv) {
  const sb = { console: { log() {}, warn() {}, error() {} }, Math, JSON, Object, Array, WeakMap, performance: { now: () => 1e9 } };
  sb.window = sb;
  vm.createContext(sb);
  seedLog(sb);
  sb.Tracks = {
    sample(track, s, out) {
      trackEnv.sandbox.TrackSpline.sample(track, s, out);
    },
  };
  for (const f of [
    "js/render/shared/light-budget.js",
    "js/lighting/knobs.js",
    "js/lighting/track-lights.js",
    "js/lighting/frame-lights.js",
  ]) vm.runInContext(readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), sb);
  return sb;
}

function pitEye(track, s, spline) {
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  spline.sample(track, s, smp);
  const lat = track.pit.side * (smp.hw + (track.pit.off.corrOut + track.pit.off.workOut) / 2);
  return {
    eye: [smp.p[0] + smp.r[0] * lat, smp.p[1] + 1.6, smp.p[2] + smp.r[2] * lat],
    fwd: [smp.t[0], 0, smp.t[2]],
  };
}

function inSet(lights, post) {
  if (!lights) return false;
  for (let o = 0; o < lights.length; o += 15) {
    if (Math.hypot(lights[o] - post.x, lights[o + 1] - post.y, lights[o + 2] - post.z) < 1.5) return true;
  }
  return false;
}

let sb;
const env = buildContext();
const FL = () => sb.FrameLights;
const LT = () => sb.LightKnobs.LT;

test("on the pit straight the six canopy lamps survive the night cull (budget tiers)", () => {
  sb = loadLighting(env);
  const T = env.Tracks;
  const track = env.release(T.build(T.LIST.find((d) => d.id === "bahrain"), { night: true }));
  env.trim(0);
  track._lights = sb.TrackLights.buildTrackLights(track);
  const pit = (track.lampPosts || []).filter((p) => p.pit && !p.entry);
  assert.equal(pit.length, 6);
  const mid = track.pit.row.boxes[5].s;
  const cam = pitEye(track, mid, env.sandbox.TrackSpline);
  const frame = { perChunkLights: 0, time: 10 };
  const player = { s: mid, x: 0, brakeHeat: 0 };
  const cars = [player];
  for (let i = 1; i < 8; i++) cars.push({ s: (mid + i * 14) % track.total, x: i % 2 ? 2 : -2, brakeHeat: 0.2 });

  const cases = [
    { label: "desktop-solo", mobile: false, slots: 48, emit: 0 },
    { label: "desktop-traffic", mobile: false, slots: 48, emit: 1 },
    { label: "phone-traffic", mobile: true, slots: 48, emit: 1 },
    { label: "tlx-lite-traffic", mobile: false, slots: 16, emit: 1 },
  ];

  for (const c of cases) {
    sb.LightBudget.setSlots(c.slots);
    LT().tailLightEmit = c.emit ? 1 : 0;
    frame.time += 1;
    sb.performance.now = () => frame.time * 1000;
    FL().setFrameLights(frame, track, cars, cam.eye, 0.26, cam.fwd, c.mobile, null);
    if (c.emit) FL().appendCarTailLights(frame, track, cars, player, c.mobile);
    const n = frame.lights ? frame.lights.length / 15 : 0;
    const cap = c.mobile ? 24 : Math.min(48, c.slots);
    assert.ok(n <= cap, `${c.label}: ${n} lights <= cap ${cap}`);
    if (c.emit) assert.equal(frame.tailCount | 0, 5, `${c.label}: five tail slots reserved`);
    let kept = 0, near = 0, nearKept = 0;
    for (const p of pit) {
      const on = inSet(frame.lights, p);
      if (on) kept++;
      const d = Math.hypot(cam.eye[0] - p.x, cam.eye[1] - p.y, cam.eye[2] - p.z);
      if (d <= 28) { near++; if (on) nearKept++; }
    }
    const want = c.label === "tlx-lite-traffic" ? 5 : 6;
    assert.ok(kept >= want, `${c.label}: ${kept}/6 canopy in frame (want >= ${want}, total lights ${n})`);
    assert.equal(nearKept, near, `${c.label}: every canopy within 28 m is lit (${nearKept}/${near})`);
  }
});

// #16113. The dark-gap fills of a daylight circuit (#16102) put road lights across the pit wall into the same
// budget: at 16 slots Silverstone and Brands Hatch lit 2 of the 3 canopy lamps within 28 m of the car.
for (const id of ["silverstone", "brands_hatch"]) {
  test(`${id}: every canopy lamp within 28 m of the car is lit at 24 and 16 slots, and the road ranks as before`, () => {
    sb = loadLighting(env);
    const T = env.Tracks;
    const track = env.release(T.build(T.LIST.find((d) => d.id === id), { night: true }));
    env.trim(0);
    track._lights = sb.TrackLights.buildTrackLights(track);
    const pit = track.lampPosts.filter((p) => p.pit && !p.entry);
    assert.equal(pit.length, 6);
    LT().tailLightEmit = 1;
    LT().lampFlicker = LT().lampWarmup = 0;   // two draws at two times must compare equal
    let time = 10;
    const draw = (tr, cars, eye, fwd, budget) => {
      sb.LightBudget.setSlots(budget.slots);
      FL().release();
      const frame = { perChunkLights: 0, time: ++time };
      sb.performance.now = () => time * 1000;
      FL().setFrameLights(frame, tr, cars, eye, 0.26, fwd, budget.mobile, null);
      if (cars.length > 1) FL().appendCarTailLights(frame, tr, cars, cars[0], budget.mobile);
      return frame.lights;
    };
    const budgets = [{ mobile: true, slots: 48, cap: 24 }, { mobile: false, slots: 16, cap: 16 }];
    for (const budget of budgets) for (const box of track.pit.row.boxes) for (const back of [0, 6]) {   // the eye at the car, and a chase camera 6 m behind it
      const cam = pitEye(track, box.s, env.sandbox.TrackSpline), car = cam.eye;
      const eye = [car[0] - cam.fwd[0] * back, car[1] + (back ? 1 : 0), car[2] - cam.fwd[2] * back];
      const cars = [{ s: box.s, x: 0, brakeHeat: 0 }];
      for (let i = 1; i < 8; i++) cars.push({ s: (box.s + i * 14) % track.total, x: i % 2 ? 2 : -2, brakeHeat: 0.2 });
      const lights = draw(track, cars, eye, cam.fwd, budget);
      assert.ok(lights.length / 15 <= budget.cap, `${lights.length / 15} lights <= ${budget.cap}`);
      const near = pit.filter((p) => Math.hypot(car[0] - p.x, car[1] - p.y, car[2] - p.z) <= 28);
      assert.ok(near.length > 0);
      const dark = near.filter((p) => !inSet(lights, p));
      assert.equal(dark.length, 0, `cap ${budget.cap}, s ${box.s.toFixed(0)}, camera ${back} m back: ${dark.length}/${near.length} dark`);
    }
    // On the road beside the row: the same lights, bit for bit, as a track with no pit lane to rank for.
    const noPit = { ...track, pit: null };
    const mid = track.pit.row.boxes[5].s, smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    let inLane = 0;
    for (const budget of budgets) for (let ds = -80; ds <= 80; ds += 20) for (const x of [-0.95, 0, 0.95]) {
      env.sandbox.TrackSpline.sample(track, (mid + ds + track.total) % track.total, smp);
      const eye = [smp.p[0] + smp.r[0] * smp.hw * x, smp.p[1] + 1.6, smp.p[2] + smp.r[2] * smp.hw * x];
      const fwd = [smp.t[0], 0, smp.t[2]], cars = [{ s: mid, x: 0 }, { s: mid, x: 0 }];
      assert.deepEqual([...draw(track, cars, eye, fwd, budget)], [...draw(noPit, cars, eye, fwd, budget)], `ds ${ds}, x ${x}`);
      const lane = pitEye(track, mid, env.sandbox.TrackSpline).eye;
      if (draw(track, cars, lane, fwd, budget).join() !== draw(noPit, cars, lane, fwd, budget).join()) inLane++;
    }
    // The mirror ranks for itself: from the lane, looking back, it is the same with the pit rule or without.
    const lane = pitEye(track, mid, env.sandbox.TrackSpline);
    const mirror = (tr) => {
      const frame = { perChunkLights: 0, time: ++time };
      sb.LightBudget.setSlots(16);
      FL().release();
      sb.performance.now = () => time * 1000;
      FL().setFrameLights(frame, tr, [{ s: mid, x: 0 }, { s: mid, x: 0 }], lane.eye, 0.26, lane.fwd, false, null);
      return [...FL().viewLights(frame, lane.eye, lane.fwd.map((v) => -v)).lights];
    };
    assert.deepEqual(mirror(track), mirror(noPit), "mirror");
    assert.ok(inLane > 0, "the comparison is live: from the lane the two differ");
  });
}
