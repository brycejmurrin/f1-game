/* replay-buf.test.mjs — instant-replay ring (js/camera/replay-buf.js).
 * Budget, wrap, interpolate, restore equality, solo/net scrub gates,
 * career-settle / endRace source pins, pause-menu scrub audio (game-vm).
 * Run: node --test tests/unit/replay-buf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle: vmSettle } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const { install: installFakeAudio } = require("./fake-audio-vm.cjs");
const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

const POSE_BY_R = new WeakMap();   // ReplayBuf (frozen) -> its context's CarFields.SNAPSHOT.POSE
function boot(document, extras = {}) {
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Float32Array, Float64Array, Uint8Array,
    isFinite, parseFloat, parseInt,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
    document, ...extras,
  };
  sb.window = sb;
  const ctx = withM4(vm.createContext(sb));
  // The scrub's pose schema lives in CarFields.SNAPSHOT.POSE (#7931 m5); it loads standalone.
  vm.runInContext(src("js/race/car-fields.js"), ctx, { filename: absSrc("js/race/car-fields.js") });
  vm.runInContext(src("js/camera/replay-buf.js"), ctx, { filename: absSrc("js/camera/replay-buf.js") });
  const RB = vm.runInContext("ReplayBuf", ctx);
  // photoState is the 3rd create() arg (Photomode.createState()'s shape); tests that care pass their own.
  const R = { ...RB, create: (G, eligible, photoState = { mode: false, cam: { pos: [0, 6, 0], yaw: 0, pitch: 0, fov: 60 } }) => RB.create(G, eligible, photoState) };
  POSE_BY_R.set(R, vm.runInContext("CarFields.SNAPSHOT.POSE", ctx));
  POSE_BY_R.set(RB, vm.runInContext("CarFields.SNAPSHOT.POSE", ctx));
  return R;
}

function cars(n, base) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      s: (base || 0) + i, x: i * 0.1, head: 0.01 * i, speed: 50 + i,
      px: i, py: 1, pz: i * 2, steer: 0, retired: false, finished: false,
    });
  }
  return out;
}

test("budget stays under 0.7 MB for 22 cars / 20 s", () => {
  const R = boot();
  assert.ok(R.budgetOk(22, R.capacityFor(22)), "capacityFor must fit");
  assert.ok(R.frameBytes(22) * R.capacityFor(22) <= R.MAX_BYTES);
  assert.ok(R.capacityFor(22) >= R.HZ * 10, "at least 10 s at 22 cars");
});

test("Instant Replay reuses each car's audio and pit pose through playback and seeks", () => {
  const field = cars(2);
  let writes = 0;
  class CountingMap extends WeakMap {
    set(key, value) {
      if (field.includes(key)) writes++;
      return super.set(key, value);
    }
  }
  const R = boot(undefined, { WeakMap: CountingMap });
  const api = R.create({ cars: field, pits: { stopAnim: () => ({ u: 0.5 }) } });
  api.sample(0, field);
  field[0].retired = true;
  field[1].pitState = "box";
  api.sample(1, field);
  assert.equal(api.beginScrub(false), true);
  const initial = writes;
  for (let n = 0; n < 3; n++) {
    api.apply(0);
    assert.equal(R.audioRetired(field[0]), false);
    assert.equal(R.boxU(field[1]), -1);
    api.tickScrub(1);
    assert.equal(R.audioRetired(field[0]), true);
    assert.equal(R.boxU(field[1]), 0.5);
    if (n < 2) api.togglePlay();
  }
  api.endScrub();
  assert.equal(R.boxU(field[1]), -1);
  assert.equal(R.audioRetired(field[0]), true);
  assert.equal(writes, initial, "only the initial pose should register the field");
});

test("Instant Replay restores recorded steering direction and preserves paused live steering on exit", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field });
  Object.assign(field[0], { steerVis: -0.75, _whlVis: -0.5 });
  api.sample(0, field);
  Object.assign(field[0], { steerVis: 0.75, _whlVis: 0.5 });
  api.sample(1, field);
  assert.equal(api.beginScrub(false), true);
  assert.equal(field[0].steerVis, -0.75);
  assert.equal(field[0]._whlVis, -0.75, "seek anchors the cockpit wheel to the recorded pose");
  api.apply(0.5);
  assert.equal(field[0].steerVis, 0);
  api.endScrub();
  assert.equal(field[0].steerVis, 0.75);
  assert.equal(field[0]._whlVis, 0.5);
});

test("recorded heading and mesh yaw cross the ±π boundary without facing backwards", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field, netPlay: { active: () => false } });
  for (const direction of [-1, 1]) {
    api.reset(field);
    Object.assign(field[0], { head: direction * (Math.PI - 0.02), yawVis: -direction * (Math.PI - 0.04), px: 10, steer: -0.5 });
    api.sample(0, field);
    Object.assign(field[0], { head: -direction * (Math.PI - 0.02), yawVis: direction * (Math.PI - 0.04), px: 20, steer: 0.5 });
    api.sample(1, field);
    for (const t of [0.25, 0.5, 0.75]) {
      const pose = api.at(t).cars[0];
      assert.ok(Math.cos(pose.head) < -0.999, "heading continues through the branch cut");
      assert.ok(Math.cos(pose.yawVis) < -0.999, "mesh yaw continues through the opposite branch cut");
      assert.ok(Math.abs(pose.px - (10 + 10 * t)) < 1e-6, "positions still interpolate linearly");
      assert.ok(Math.abs(pose.steer - (t - 0.5)) < 1e-6, "non-angular controls still interpolate linearly");
    }
  }
});

test("exact 30 Hz ticks keep every frame, and a one-frame cue, through a ring wrap (#15268)", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field });
  let kept = 0;
  for (let i = 0; i <= R.MAX_FRAMES; i++) {
    field[0].deploying = i === 123;   // 123 / 30 * 30 < 123
    if (api.sample(i / R.HZ, field)) kept++;
  }
  assert.equal(kept, R.MAX_FRAMES + 1);
  assert.equal(api.at(123 / R.HZ).cars[0].deploying, true);
  const w = api.window();
  assert.equal(w.frames, R.MAX_FRAMES, "ring size unchanged");
  assert.equal(w.t0, 1 / R.HZ, "only the oldest frame was overwritten");
  assert.equal(api.sample(NaN, field), false);
  assert.equal(api.sample(Infinity, field), false);
  assert.equal(api.sample((R.MAX_FRAMES + 0.5) / R.HZ, field), false, "a half-slot tick stays gated");
});

test("an accumulated race clock keeps one sample per 30 Hz slot at 30, 60 and 120 Hz (#15268)", () => {
  // [clock step, steps per tick]: the game sums 1/60 s physics steps, two per frame at 30 fps.
  for (const [hz, per] of [[30, 1], [60, 2], [60, 1], [120, 1]]) {
    const R = boot(), field = cars(1), api = R.create({ cars: field });
    const slots = R.MAX_FRAMES * 2, perSlot = hz / R.HZ / per, picks = [];
    let t = 0;
    for (let i = 0; i < slots * perSlot; i++) {
      if (api.sample(t, field)) picks.push(i);
      for (let k = 0; k < per; k++) t += 1 / hz;
    }
    assert.deepEqual(picks, Array.from({ length: slots }, (_, k) => k * perSlot), `${hz} Hz x${per}`);
    assert.equal(api.window().frames, R.MAX_FRAMES);
  }
});

test("the slot gate absorbs hours of clock drift (#15268)", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field });
  // 7e-6 of a slot under each boundary: the most six hours of summed 1/60 s steps lose.
  for (let i = 1; i <= 300; i++) assert.equal(api.sample((i - (i % 2 ? 0 : 7e-6)) / R.HZ, field), true, "tick " + i);
});

test("sample wraps and at() interpolates; restore is bit-exact on captured fields", () => {
  const R = boot();
  const field = cars(4);
  const G = { cars: field, netPlay: { active: () => false }, paused: true };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i < R.HZ * 3; i++) {
    for (const c of field) { c.s += 1; c.px += 0.5; }
    api.sample(i / R.HZ, field);
  }
  const w = api.window();
  assert.ok(w.frames >= R.HZ * 2, "frames=" + w.frames);
  assert.ok(w.bytes <= R.MAX_BYTES);

  const cap = R.capacityFor(4);
  for (let i = 0; i < cap + 50; i++) {
    for (const c of field) c.s += 0.5;
    api.sample(10 + i / R.HZ, field);
  }
  const w2 = api.window();
  assert.equal(w2.frames, cap, "ring never exceeds capacity");

  const mid = api.at((w2.t0 + w2.t1) / 2);
  assert.ok(mid && mid.cars.length === 4);
  assert.ok(Number.isFinite(mid.cars[0].s));

  const before = field.map((c) => ({ s: c.s, x: c.x, head: c.head, speed: c.speed, px: c.px, py: c.py, pz: c.pz, steer: c.steer }));
  assert.equal(api.beginScrub(), true);
  assert.equal(api.apply(w2.t0), true);
  assert.notEqual(field[0].s, before[0].s, "scrub moves the field");
  assert.equal(api.endScrub(), true);
  for (let i = 0; i < field.length; i++) {
    assert.equal(field[i].s, before[i].s);
    assert.equal(field[i].x, before[i].x);
    assert.equal(field[i].px, before[i].px);
    assert.equal(field[i].speed, before[i].speed);
  }
  assert.equal(api.isScrubbing(), false);
});

test("beginScrub is a no-op when netPlay is active", () => {
  const R = boot();
  const field = cars(2);
  const G = { cars: field, netPlay: { active: () => true } };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i < R.HZ * 4; i++) api.sample(i / R.HZ, field);
  assert.equal(api.sample(1, field), false, "sampling off under netplay");
  assert.equal(api.beginScrub(), false);
});

test("instant replay cuts the drone tether on entry, explicit seeks, LAST and exit, but eases playback", () => {
  const ctx = vm.createContext({ Math, Float32Array, Float64Array, Uint8Array,
    Log: { info() {} }, Tracks: {
      sample(track, s, out) {
        out.p[0] = 0; out.p[1] = 0; out.p[2] = s;
        out.t[0] = 0; out.t[1] = 0; out.t[2] = 1;
        out.r[0] = 1; out.r[1] = 0; out.r[2] = 0;
      }, curvature: () => 0,
    } });
  for (const file of ["js/core/mat4.js", "js/track/core/space.js", "js/camera/extra-rigs.js", "js/race/car-fields.js", "js/camera/replay-buf.js"])
    vm.runInContext(src(file), ctx, { filename: absSrc(file) });
  const { ExtraRigs, ReplayBuf: R } = vm.runInContext("({ExtraRigs, ReplayBuf})", ctx);
  const c = { s: 0, x: 0, px: 0, py: 0, pz: 0, head: 0, speed: 60 };
  const G = { cars: [c], track: { total: 10000 }, raceT: 10 };
  const solve = (snap = false) => {
    const eye = [], tgt = [];
    ExtraRigs.solve("drone", G.track, c.s, c.x, c.speed, 0,
      { dt: 1 / 60, carPos: [c.px, c.pz], carHead: c.head, snap }, eye, tgt);
    return { eye, tgt };
  };
  let cuts = 0;
  G.snapGameCam = () => { cuts++; ExtraRigs.reset("drone"); solve(true); };
  const rb = R.create(G, undefined, { mode: false, cam: { pos: [0, 6, 0], yaw: 0, pitch: 0, fov: 60 } });
  for (let i = 0; i <= 300; i++) { c.s = c.pz = i * 2; rb.sample(i / 30, G.cars); }
  solve();   // seed the tether on the live car at z=600
  assert.equal(rb.beginScrub(false), true);
  assert.equal(c.pz, 300);
  assert.equal(solve().eye[2], 289, "entry cuts to the replay's opening pose");
  rb.apply(0);
  assert.equal(solve().eye[2], -11, "explicit public apply clears the old world-space tether");
  rb.tickScrub(1 / 60);
  const moving = solve().eye[2];
  assert.ok(moving > -11 && moving < c.pz - 11, "continuous playback still eases toward its moving ideal");
  assert.equal(cuts, 2, "ordinary playback does not reset any camera histories");
  rb.pushTag("contact", 8, 0);
  rb.jumpLastTag();
  assert.equal(solve().eye[2], 469, "LAST is an explicit timeline cut");
  assert.equal(rb.endScrub(), true);
  assert.equal(c.pz, 600);
  assert.equal(solve().eye[2], 589, "exit restores the live timeline's tether");
  assert.equal(cuts, 4);
});

test("leaving the replay while paused asks for one paint of the restored view (#14771)", () => {
  for (const paused of [true, false]) {
    const R = boot(), field = cars(1), snaps = [];
    const G = { cars: field, paused, snapGameCam(paint) { snaps.push({ paint: !!paint, s: field[0].s }); } };
    const api = R.create(G);
    api.sample(0, field); field[0].s += 10; api.sample(1, field);
    const live = field[0].s;
    assert.equal(api.beginScrub(false), true); api.apply(0);
    assert.ok(snaps.every((c) => !c.paint), "a scrub draws its own frames");
    snaps.length = 0;
    api.endScrub(); api.endScrub();
    assert.deepEqual(snaps, [{ paint: paused, s: live }], paused ? "one paint, of the live pose" : "a running game draws by itself");
  }
});

test("replay seeks preserve photo and debug-camera ownership", () => {
  for (const owner of [{ photoState: { mode: true } }, { dbgCam: { _resultsCam: true } }, { dbgCam: { director: true } }]) {
    const R = boot(), field = cars(1);
    let cuts = 0;
    const { photoState, ...gOwner } = owner;
    const G = { cars: field, ...gOwner, snapGameCam() { cuts++; } };
    const api = R.create(G, undefined, photoState && { ...photoState, cam: { pos: [0, 6, 0], yaw: 0, pitch: 0, fov: 60 } });
    api.sample(0, field); field[0].s += 10; api.sample(1, field);
    assert.equal(api.beginScrub(false), true);
    api.apply(0); api.tickScrub(0.1); api.endScrub();
    assert.equal(cuts, 0, "an owning camera retains its temporal state");
    if (owner.dbgCam) assert.equal(G.dbgCam, owner.dbgCam);
  }
});

test("injected pose ownership denies sampling, pause-card offering and scrub entry even with a populated ring", () => {
  const button = { hidden: true }, R = boot({ getElementById: id => id === "pm-replay" ? button : null });
  let eligible = true;
  const field = cars(2), G = { cars: field, netPlay: { active: () => false } };
  const api = R.create(G, () => eligible);
  for (let i = 0; i < R.HZ * 4; i++) api.sample(i / R.HZ, field);
  api.refreshButton(); assert.equal(button.hidden, false, "ordinary solo replay is offered");
  const frames = api.window().frames, before = field.map(c => ({ ...c }));
  eligible = false;
  api.onTick(6, field, "race"); assert.equal(api.sample(7, field), false);
  assert.equal(api.window().frames, frames, "WATCH cannot add recorded puppets to the ring");
  api.onPause(true); assert.equal(button.hidden, true, "WATCH cannot offer a competing replay door");
  assert.equal(api.beginScrub(), false); assert.equal(api.isScrubbing(), false);
  assert.deepEqual(field, before, "denied entry leaves the recorded owner's poses untouched");
});

test("a clock rewind discards the wrapped future ring and tags before rebuilding a fresh replay window", () => {
  const button = { hidden: true }, R = boot({ getElementById: id => id === "pm-replay" ? button : null });
  const field = cars(1), G = { cars: field, netPlay: { active: () => false }, raceT: 101 }, api = R.create(G);
  for (let i = 0; i < R.MAX_FRAMES + 20; i++) {
    field[0].px = i; api.sample(80 + i / R.HZ, field);
  }
  api.pushTag("retirement", 99, 0); api.refreshButton(); assert.equal(button.hidden, false);
  field[0].px = 42; G.raceT = 10;
  assert.equal(api.sample(10, field), true);
  const w = api.window(); assert.equal(w.frames, 1); assert.equal(w.t0, 10); assert.equal(w.t1, 10);
  assert.equal(api.lastTag(), null); assert.equal(api.status().tags, 0);
  assert.equal(api.at(10).cars[0].px, 42, "the replay contains the restored checkpoint, never the discarded future");
  api.refreshButton(); assert.equal(button.hidden, true); assert.equal(api.beginScrub(), false);
  for (let i = 1; i <= R.HZ * 3; i++) { G.raceT = 10 + i / R.HZ; api.sample(G.raceT, field); }
  api.refreshButton(); assert.equal(button.hidden, false, "the new timeline earns its own replay threshold");
  assert.ok(api.window().t0 <= api.window().t1);
});

test("a retire and a finish in one slot (status 0→3) yield both the retirement and chequered tags (#10155)", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field, netPlay: { active: () => false } });
  api.sample(10, field);
  field[0].retired = true; field[0].finished = true;
  api.sample(10 + 1 / R.HZ, field);
  assert.deepEqual([...api.tags().map((g) => g.kind)], ["retirement", "chequered"]);
  api.sample(10 + 2 / R.HZ, field);
  assert.equal(api.tags().length, 2, "no re-tag while the status holds");
});

test("a backwards timestamp within the same 30 Hz slot is recorded on its new timeline", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field, netPlay: { active: () => false } });
  api.sample(10.04, field); field[0].px = 123;
  assert.equal(api.sample(10.035, field), true, "discard the future before applying the cadence gate");
  assert.equal(api.window().frames, 1); assert.equal(api.window().t0, 10.035);
  assert.equal(api.at(10.035).cars[0].px, 123);
});

test("a paused checkpoint rewind cannot enter a stale ring before the next simulation sample", () => {
  for (const refresh of [false, true]) {
    const button = { hidden: true }, R = boot({ getElementById: id => id === "pm-replay" ? button : null });
    const field = cars(1), G = { cars: field, netPlay: { active: () => false }, raceT: 20 }, api = R.create(G);
    for (let i = 0; i < R.HZ * 4; i++) api.sample(16 + i / R.HZ, field);
    api.refreshButton(); assert.equal(button.hidden, false);
    G.raceT = 2; field[0].px = 123;
    if (refresh) { api.refreshButton(); assert.equal(button.hidden, true); }
    assert.equal(api.beginScrub(), false, "an already-visible stale REPLAY door is harmless");
    assert.equal(api.window().frames, 0); assert.equal(field[0].px, 123);
  }
});

test("reopening Pause during scrub restores the live pose before checkpoint or other pause actions", () => {
  const button = { hidden: true }, dock = { hidden: true };
  const R = boot({ getElementById: id => id === "pm-replay" ? button : id === "pm-replay-dock" ? dock : null });
  const field = cars(1), G = { cars: field, netPlay: { active: () => false }, raceT: 4 }, api = R.create(G);
  for (let i = 0; i < R.HZ * 4; i++) { field[0].px = i; api.sample(i / R.HZ, field); }
  const before = field.map(c => ({ ...c }));
  assert.equal(api.beginScrub(), true); assert.notEqual(field[0].px, before[0].px);
  api.onPause(true);
  assert.equal(api.isScrubbing(), false); assert.deepEqual(field, before); assert.equal(button.hidden, false);
  assert.equal(dock.hidden, true, "reopening Pause hides the now-ended replay dock");
  field[0].px = 567; api.tickScrub(0.05); api.endScrub();
  assert.equal(field[0].px, 567, "ended scrub cannot overwrite a subsequent checkpoint restore");
});

test("a forward JUMP IN beyond the replay window cannot blend countdown poses into the mid-race timeline", () => {
  for (const pausedDoor of [false, true]) {
    const button = { hidden: true }, R = boot({ getElementById: id => id === "pm-replay" ? button : null });
    const field = cars(1), G = { cars: field, netPlay: { active: () => false }, raceT: 4 }, api = R.create(G);
    for (let i = 0; i < R.HZ * 4; i++) { field[0].px = i; api.sample(i / R.HZ, field); }
    api.pushTag("pass", 3, 0); api.refreshButton(); assert.equal(button.hidden, false);
    G.raceT = 100; field[0].px = 1234;
    if (pausedDoor) {
      assert.equal(api.beginScrub(), false, "a paused JUMP IN cannot enter the previously offered stale ring");
      assert.equal(api.window().frames, 0);
    }
    assert.equal(api.sample(G.raceT, field), true);
    assert.equal(api.window().frames, 1); assert.equal(api.window().t0, 100); assert.equal(api.window().t1, 100);
    assert.equal(api.at(95).cars[0].px, 1234, "an earlier request clamps to the first mid-race pose");
    assert.equal(api.lastTag(), null);
    api.refreshButton(); assert.equal(button.hidden, true, "the jumped timeline must earn fresh replay history");
    for (let i = 1; i <= R.HZ * 3; i++) { G.raceT = 100 + i / R.HZ; api.sample(G.raceT, field); }
    api.refreshButton(); assert.equal(button.hidden, false);
  }
});

test("scrubbed poses render wholly at recorded positions and yaw for every renderAlpha, then restore exact live history", () => {
  const R = boot(), field = cars(2), G = { cars: field, netPlay: { active: () => false } }, api = R.create(G);
  Object.assign(field[0], { s: 10, px: 10, pz: 20, head: 0.5, yawVis: -0.4 }); api.sample(0, field);
  Object.assign(field[0], { s: 20, px: 20, pz: 30, head: 0.6, yawVis: -0.2 }); api.sample(1, field);
  Object.assign(field[0], { s: 1000, px: 1000, pz: 2000, head: 2, yawVis: 0.8,
    rPrevS: 999, rPrevX: undefined, rPrevPx: 999, rPrevPz: 1999, rPrevHead: 1.9, rPrevYawVis: 0.7 });
  const before = field.map(c => ({ ...c }));
  // Use the game's actual render helpers: a camera-only assertion would miss
  // the body mixing the historical pose with its live interpolation endpoints.
  const game = gameSource(), render = vm.createContext({ _rp: {}, renderAlpha: 0, Math });
  for (const name of ["wrapPi", "renderPosOf", "yawVisInterp", "headInterp"]) {
    const start = game.indexOf("function " + name + "("); assert.ok(start >= 0);
    vm.runInContext(game.slice(start, name === "wrapPi" ? game.indexOf("\n", start) : game.indexOf("\n}", start) + 2), render);
  }
  assert.equal(api.beginScrub(), true);
  for (const time of [0, 0.5, 1]) {
    api.apply(time); const recorded = api.at(time).cars[0];
    for (const alpha of [0, 0.5, 1]) {
      render.renderAlpha = alpha;
      const position = render.renderPosOf(field[0]);
      assert.equal(position.x, recorded.px); assert.equal(position.z, recorded.pz);
      assert.equal(render.headInterp(field[0]), recorded.head);
      assert.equal(render.yawVisInterp(field[0]), recorded.yawVis);
      assert.equal(field[0].rPrevS, recorded.s); assert.equal(field[0].rPrevX, recorded.x);
    }
  }
  api.endScrub(); assert.deepEqual(field, before, "restore values and originally absent history/yaw fields exactly");
  assert.ok(Object.hasOwn(field[0], "rPrevX"), "an own undefined history value is preserved");
  assert.equal(Object.hasOwn(field[1], "rPrevPx"), false, "scrub-created history is removed");
  assert.equal(Object.hasOwn(field[1], "yawVis"), false, "scrub-created presentation yaw is removed");
});

// #11946 B2: the wrap-safe deltas were `while (d > π) d -= 2π` pairs, which never end for
// ±Infinity (or take ~1e16 turns at 1e17). A non-finite heading must return a finite pose.
test("#11946 B2 yawVisInterp / headInterp return a finite value for an Infinity heading, in O(1)", () => {
  const game = gameSource(), render = vm.createContext({ renderAlpha: 0.5, Math, Number });
  for (const name of ["wrapPi", "yawVisInterp", "headInterp"]) {
    const start = game.indexOf("function " + name + "("); assert.ok(start >= 0, name + " not found in " + GAME_REL);
    const end = name === "wrapPi" ? game.indexOf("\n", start) : game.indexOf("\n}", start) + 2;
    vm.runInContext(game.slice(start, end), render, { filename: absSrc(GAME_REL) });
  }
  for (const bad of [Infinity, -Infinity, 1e17, -1e17]) {
    const c = { head: bad, rPrevHead: 0.3, yawVis: bad, rPrevYawVis: -0.2 };
    assert.ok(Number.isFinite(render.headInterp(c)), `headInterp(${bad}) finite`);
    assert.ok(Number.isFinite(render.yawVisInterp(c)), `yawVisInterp(${bad}) finite`);
  }
  // Ordinary crossings keep the shortest path, as the loops did.
  const across = render.headInterp({ head: -Math.PI + 0.1, rPrevHead: Math.PI - 0.1 });
  assert.ok(Math.abs(across - Math.PI) < 1e-12, `the ±π crossing interpolates the short way (${across})`);
  assert.equal(render.yawVisInterp({ yawVis: 0.5, rPrevYawVis: 0.1 }), 0.1 + 0.4 * 0.5);
  for (const d of [Math.PI, -Math.PI, 3, -3]) assert.equal(render.wrapPi(d), d, `in range ${d} is untouched`);
  assert.ok(Math.abs(render.wrapPi(2 * Math.PI + 0.25) - 0.25) < 1e-12);
});

test("scrub round-trip: CarFields.SNAPSHOT.POSE covers every field a scrub writes and restores each one exactly (#7931 m5)", () => {
  const R = boot(), POSE = POSE_BY_R.get(R);
  assert.ok(Array.isArray(POSE) && Object.isFrozen(POSE) && new Set(POSE).size === POSE.length, "one frozen, duplicate-free schema");
  assert.deepEqual(["aeroX", "brakeHeat", "throttleDemand", "brakeDemand", "pitState", "rPrevYawVis"].filter(k => POSE.indexOf(k) < 0), []);
  const field = cars(3), G = { cars: field, netPlay: { active: () => false } }, api = R.create(G);
  for (let i = 0; i < R.HZ; i++) {
    field.forEach((c, j) => Object.assign(c, { s: 10 + i + j, px: i + j, pz: 2 * i, head: 0.01 * i, yawVis: 0.02 * i,
      aeroX: 0.25, brakeHeat: 0.5, throttleDemand: 0.75, brakeDemand: 0.1 }));
    api.sample(i / R.HZ, field);
  }
  // A live pose that differs from every recorded sample in every schema field; car 2 lacks the optional ones.
  Object.assign(field[0], { s: 900, x: 1.5, head: 2.5, speed: 77, px: 901, py: 3, pz: 902, steer: 0.3, yawVis: 2.4,
    rPrevS: 899, rPrevX: 1.4, rPrevPx: 900, rPrevPz: 901, rPrevHead: 2.4, rPrevYawVis: 2.3,
    aeroX: 1, brakeHeat: 0, throttleDemand: 0, brakeDemand: 1, pitState: "lane" });
  Object.assign(field[1], { pitState: "box", rPrevX: undefined });
  delete field[2].steer;
  const before = field.map(c => ({ ...c }));
  // Record every key the scrub writes or deletes on a car: each must be a schema field, or a resume leaks it.
  const touched = new Set();
  const spy = (c) => new Proxy(c, {
    set(t, k, v) { touched.add(k); t[k] = v; return true; },
    deleteProperty(t, k) { touched.add(k); delete t[k]; return true; },
  });
  G.cars = field.map(spy);
  assert.equal(api.beginScrub(false), true);
  for (const t of [0, 0.25, 0.5, 0.9]) { api.apply(t); api.tickScrub(0.05); }
  assert.notEqual(field[0].px, before[0].px, "the scrub moved the live car");
  assert.equal(api.endScrub(), true);
  assert.deepEqual([...touched].filter(k => POSE.indexOf(k) < 0), [], "fields a scrub wrote that CarFields.SNAPSHOT.POSE does not restore");
  assert.deepEqual(field, before, "every schema field comes back exactly, absent ones stay absent");
  assert.equal(Object.hasOwn(field[2], "steer"), false);
  assert.ok(Object.hasOwn(field[1], "rPrevX"), "an own undefined value is preserved");
});

test("module never writes Ghost storage and stays under the RAM budget constant", () => {
  const text = fs.readFileSync(path.join(ROOT, "js/camera/replay-buf.js"), "utf8");
  assert.doesNotMatch(text, /localStorage|GameStore|apex26\.ghost/);
  assert.match(text, /MAX_BYTES = 720 \* 1024/);
});

test("retirement edge auto-tags; jumpLastTag seeks", () => {
  const R = boot();
  const field = cars(2);
  const G = { cars: field, netPlay: { active: () => false } };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i < R.HZ * 4; i++) api.sample(i / R.HZ, field);
  field[1].retired = true;
  api.sample(5, field);
  const tag = api.lastTag();
  assert.ok(tag && tag.kind === "retirement" && tag.car === 1);

  assert.equal(api.beginScrub(), true);
  assert.equal(api.jumpLastTag(), true);
  const st = api.status();
  assert.ok(Math.abs(st.scrubT - tag.t) < 1e-6);
  assert.equal(api.isScrubbing(), true);
  api.endScrub();
  // endRace refusing to settle while scrubbing is proven in the real game below
  // ("endRace while scrubbing scores nothing").
});

test("a car crossing the start/finish line interpolates through the seam, not round the lap", () => {
  // s is stored wrapped to [0, L): L-1.3 -> 1.37 across the line. A plain lerp
  // of field 0 swept the car (and the replay camera on it) back through the
  // whole lap in one 1/30 s sample — s 3293.7 -> 2503 -> 1644 -> 824 -> 1.4.
  const R = boot(), L = 3295, field = cars(1);
  const api = R.create({ cars: field, track: { total: L }, netPlay: { active: () => false } });
  api.reset(field);
  Object.assign(field[0], { s: L - 1.3, pz: 0 });
  api.sample(10, field);
  Object.assign(field[0], { s: 1.37, pz: 2.67 });
  api.sample(10 + 1 / R.HZ, field);
  for (const u of [0.25, 0.5, 0.75]) {
    const s = api.at(10 + u / R.HZ).cars[0].s;
    const want = (L - 1.3 + 2.67 * u) % L;
    assert.ok(s >= 0 && s < L, `s stays in [0, L): ${s}`);
    const err = Math.abs(((s - want + L / 2) % L + L) % L - L / 2);
    assert.ok(err < 1e-2, `u=${u}: s=${s.toFixed(3)} should be ${want.toFixed(3)} (through the line)`);
  }
  // …and the pure helper without a lap length behaves as before.
  const out = R.lerpCar(new Float32Array(9), Float32Array.of(10, 0, 0, 0, 0, 0, 0, 0, 0), Float32Array.of(20, 0, 0, 0, 0, 0, 0, 0, 0), 0.5);
  assert.equal(out[0], 15);
});

test("a grid over 22 cars (MY TEAM / LEGENDS) records instead of resetting every sample", () => {
  const R = boot();
  assert.ok(R.budgetOk(24, R.capacityFor(24)), "24 cars fit the byte cap");
  for (const n of [23, 24, 26]) {
    const field = cars(n);
    const api = R.create({ cars: field, netPlay: { active: () => false } });
    for (let i = 0; i < R.HZ * 2; i++) api.sample(i / R.HZ, field);
    const w = api.window();
    assert.ok(w.frames >= R.HZ * 2 - 1, n + " cars: frames=" + w.frames);
    assert.equal(w.cars, Math.min(R.MAX_CARS, n));
  }
});

test("a red-flag re-grid (same clock, same cars) is a timeline break: two segments, never blended across", () => {
  // R3-STATES-3: redFlagRestart() teleports every car to its grid box with
  // raceT unchanged, so neither time heuristic fired and at() slid the field
  // 149 m through the scenery in one 1/30 s sample (p9-redflag-replay.cjs).
  const R = boot(), field = cars(2), api = R.create({ cars: field, netPlay: { active: () => false } });
  api.breakTimeline();   // an empty ring has nothing to break: no-op
  const dt = 1 / R.HZ, kA = R.HZ * 2 - 1, T = (k) => k / R.HZ;   // k / HZ: the slot gate's own FP-exact spacing
  for (let i = 0; i <= kA; i++) {
    for (const c of field) { c.px += 1; c.speed = 30; }
    api.sample(T(i), field);
  }
  const tA = T(kA), a = field.map((c) => ({ px: c.px, pz: c.pz }));
  // Re-grid: car 0 jumps 149 m; car 1 was 5 m from its box — under any jump gate,
  // so only the explicit break keeps it from blending.
  field[0].px += 149; field[1].px -= 5; field[0].speed = field[1].speed = 0;
  api.breakTimeline();
  assert.equal(api.sample(T(kA + 0.4), field), false, "same slot: nothing written, the break stays pending");
  const b = field.map((c) => ({ px: c.px, pz: c.pz }));
  assert.equal(api.sample(T(kA + 1), field), true);
  for (let i = 2; i <= R.HZ; i++) { for (const c of field) c.px += 0.5; api.sample(T(kA + i), field); }
  assert.equal(api.window().frames, R.HZ * 3, "both segments are kept — a break is not a clear");
  for (const [u, want] of [[0.1, a], [0.49, a], [0.51, b], [0.9, b]]) {
    const snap = api.at(T(kA + u));
    for (let c = 0; c < 2; c++) {
      assert.equal(snap.cars[c].px, want[c].px, `u=${u} car ${c}: the nearer real sample, no blend`);
      assert.equal(snap.cars[c].pz, want[c].pz);
    }
  }
  // Inside each segment the ring still interpolates.
  assert.ok(Math.abs(api.at(T(kA - 0.5)).cars[0].px - (a[0].px - 0.5)) < 1e-4, "segment A blends");
  assert.ok(Math.abs(api.at(T(kA + 1.5)).cars[1].px - (b[1].px + 0.25)) < 1e-4, "segment B blends");
  // clear() drops a pending break with the history.
  api.breakTimeline(); api.clear();
  field[0].px = 0; api.sample(100, field); field[0].px = 1; api.sample(100 + dt, field);
  assert.ok(Math.abs(api.at(100 + dt / 2).cars[0].px - 0.5) < 1e-4, "a fresh ring starts unbroken");
});

test("a timeline discard does not re-tag cars that were already retired (BUGS M19)", () => {
  const R = boot();
  const field = cars(2);
  const api = R.create({ cars: field, netPlay: { active: () => false } });
  api.reset(field);
  for (let i = 0; i < R.HZ * 2; i++) api.sample(i / R.HZ, field);
  field[1].retired = true;
  api.sample(3, field);
  assert.equal(api.lastTag().kind, "retirement");
  api.sample(1, field);   // a rewind: discardTimeline() clears the history
  api.sample(1.5, field);
  assert.equal(api.lastTag(), null, "no fresh retirement for a car already out");
  field[1].retired = false; api.sample(2, field);
  field[1].retired = true; api.sample(2.5, field);
  assert.equal(api.lastTag().kind, "retirement", "a real new retirement still tags");
});

test("one car's teleport (RECOVER / rescue) snaps without clearing; fast or stalled driving still blends", () => {
  // The heuristic is per car and render-only: a RECOVER after a crash must not
  // wipe the crash from the ring, and a frame-loop stall at speed must not read
  // as a teleport (the allowance grows with recorded speed × sample gap).
  const R = boot(), field = cars(2), api = R.create({ cars: field, netPlay: { active: () => false } });
  const dt = 1 / R.HZ;
  for (let i = 0; i < R.HZ; i++) {
    field[0].px += 3; field[0].speed = 90;   // ~90 m/s
    field[1].px += 1; field[1].speed = 30;
    api.sample(i / R.HZ, field);
  }
  api.pushTag("contact", 0.5, 1);
  const t = (R.HZ - 1) / R.HZ, x1 = field[1].px, z1 = field[1].pz;
  // Car 1 is rescued 60 m sideways (back to x = 0); car 0 drives 3 m.
  field[0].px += 3; field[1].pz += 60;
  api.sample(1, field);   // = t + dt
  const mid = api.at(t + dt * 0.25);
  assert.equal(mid.cars[1].pz, z1, "the rescued car shows its last real pose, not a slide through the run-off");
  assert.equal(mid.cars[1].px, x1);
  assert.equal(api.at(t + dt * 0.75).cars[1].pz, z1 + 60, "past half-way it shows the recovered pose");
  assert.ok(Math.abs(mid.cars[0].px - (field[0].px - 2.25)) < 1e-4, "the other car still blends");
  assert.equal(api.window().frames, R.HZ + 1, "no clear"); assert.equal(api.lastTag().kind, "contact");
  // A 1 s stall at 90 m/s covers 90 m between samples — real motion, not a teleport.
  const t2 = 2, x0 = field[0].px;
  field[0].px += 90;
  api.sample(t2, field);
  assert.ok(Math.abs(api.at(t2 - 0.5).cars[0].px - (x0 + 45)) < 1e-3, "a stalled sample gap at speed blends");
});

async function bootSoloRaceForScrubAudio(trapMore) {
  let fa = null, rb = null, photoState = null;
  // The game's ring is a closure handle, never a G member (1a-F3): catch the instance ReplayBuf.create hands game.js.
  const trapCreate = (sb) => {
    let mod, pm;
    Object.defineProperty(sb, "ReplayBuf", { configurable: true, enumerable: true, get: () => mod,
      set: (v) => { mod = Object.assign({}, v, { create: (...a) => (rb = v.create(...a)) }); } });
    // photo state has one owner, Photomode.createState() (#9281 m3), no longer a G member: catch the instance game.js makes.
    Object.defineProperty(sb, "Photomode", { configurable: true, enumerable: true, get: () => pm,
      set: (v) => { pm = Object.assign({}, v, { createState: (...a) => (photoState = v.createState(...a)) }); } });
  };
  const g = await createGame({ carMeshes: false, storage: { sound: true }, onSandbox: (sb) => { fa = installFakeAudio(sb); trapCreate(sb); trapMore?.(sb); } });   // sound ships off (#5977)
  const sb = g.sandbox;
  sb.dispatchEvent({ type: "pointerdown", pointerType: "mouse" });
  await vmSettle(() => !sb.GameAudio._stub && !sb.AudioPanel._stub, 4000);
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  sb.GameAudio.init();
  g.G.soundOn = true;
  await g.race("monza", "day", "dry");
  g.apex.headless(true);
  g.apex.setInput({ throttle: true, steer: 0 });
  const t0 = sb.performance.now();
  for (let i = 1; i <= 240; i++) g.pumpFrame(t0 + i * 1000 / 60);
  assert.ok(rb, "ReplayBuf.create was trapped");
  return { g, sb, G: g.G, rb, photoState, t0, frameBase: 240 };
}

test("the replay ring is not a G expando: game.js never assigns G.replayBuf (1a-F3)", () => {
  // The façade is DECLARED, not grown by assignment (an Object.seal(G) would throw at boot); tests reach the ring above.
  const game = gameSource();
  assert.ok(!/\bG\.replayBuf\s*=(?!=)/.test(game), "G.replayBuf = … is an undeclared façade member");
});

// THE SCRUB GATE, in the real game: a championship round paused into the
// instant replay, and the flag asked for mid-scrub (game.js endRace, via the
// façade and via __apex.finishRace). Nothing may settle: no results, no points,
// no round advance. After the scrub ends the same call scores the round, so the
// refusal is the gate's and not a race that could not end.
test("endRace while scrubbing scores nothing; after the scrub the same call settles the round", async () => {
  let rb = null;
  const trapCreate = (sb) => {
    let mod;
    Object.defineProperty(sb, "ReplayBuf", { configurable: true, enumerable: true, get: () => mod,
      set: (v) => { mod = Object.assign({}, v, { create: (...a) => (rb = v.create(...a)) }); } });
  };
  const g = await createGame({ track: "monza", carMeshes: false, onSandbox: trapCreate });
  try {
    const a = g.apex, G = g.G;
    a.headless(true);
    const S = vm.runInContext("SeasonCal", g.ctx);
    G.daily.stop(); G.timeTrial = false; G.practice = false;
    G.flow = "season"; G.session = "race";
    const r = S.applyConfig(Object.assign(S.fresh(), { quali: false, trackIds: ["monza", "spa"] }));
    G.season = r.season; G.trackIdx = S.trackIndex(0); G.raceLaps = 3;
    const before = G.cars; G.startRace();
    await vmSettle(() => G.cars !== before && (G.state === "count" || G.state === "race"), 4000);
    a.go(); a.setInput({ throttle: true, steer: 0 });
    const t0 = g.sandbox.performance.now();
    for (let i = 1; i <= 240; i++) g.pumpFrame(t0 + i * 1000 / 60);
    assert.ok(rb, "ReplayBuf.create was trapped");
    assert.equal(G.state, "race");
    G.els.pausebtn.onclick();
    assert.equal(rb.beginScrub(false), true, "the pause card opens the instant replay");
    const round0 = G.season.round, pts0 = JSON.stringify(G.season.pts || {});
    const since = (g.sandbox.Log.records().slice(-1)[0] || { id: 0 }).id;
    G.endRace();
    a.finishRace();
    assert.equal(G.state, "race", "no results sheet mid-scrub");
    assert.equal(G.season.round, round0, "the round is not scored mid-scrub");
    assert.equal(JSON.stringify(G.season.pts || {}), pts0, "no points paid mid-scrub");
    assert.ok(!g.sandbox.Log.records({ ns: "game", since }).some((x) => /^Race finished/.test(x.msg)), "no classification built");
    assert.equal(rb.isScrubbing(), true, "still scrubbing");
    rb.endScrub();
    a.finishRace();
    assert.equal(G.state, "results", "the flag settles once the scrub is over");
    assert.ok(G.season.round > round0, "…and the round scores");
    G.quitToMenu();
    assert.equal(G.state, "menu");
    assert.equal(rb.window().allocatedBytes, 0);
  } finally { g.close(); }
});

test("solo pause replay scrub feeds engine and rivals; rpm tracks speed; radio silent", async () => {
  const { g, sb, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio();
  try {
    const doc = g.sandbox.document;
    G.els.pausebtn.onclick();
    assert.equal(G.paused, true);
    assert.equal(sb.GameAudio.debug().engineOn, false, "plain pause silences the engine");
    assert.ok(rb && rb.window().frames >= 90, "need ~3 s of ring before scrub");
    let radioCalls = 0;
    const origRadio = sb.GameAudio.radioVoice.bind(sb.GameAudio);
    sb.GameAudio.radioVoice = (...a) => { radioCalls++; return origRadio(...a); };
    assert.equal(rb.beginScrub(false), true);
    assert.equal(rb.isScrubbing(), true);
    const player = G.player;
    for (let i = 1; i <= 20; i++) g.pumpFrame(t0 + (frameBase + i) * 1000 / 60);
    assert.equal(sb.GameAudio.debug().engineOn, true, "scrub/play feeds the engine voice");
    const rivals = sb.GameAudio.rivalState().filter((v) => v.gain > 0.001);
    assert.ok(rivals.some((v) => v.hz > 200), "at least one rival above idle pitch during scrub");
    assert.equal(radioCalls, 0, "no new radio voice lines during replay scrub");
    const w = rb.window();
    rb.apply(w.t0);
    const slow = player.speed, rpmSlow = player.rpm;
    rb.apply(w.t1);
    const fast = player.speed, rpmFast = player.rpm;
    assert.notEqual(slow, fast, "precondition: scrub window spans different speeds");
    assert.notEqual(rpmSlow, rpmFast, "rpm must follow replayed speed, not stay pinned");
    assert.ok(rpmFast > rpmSlow === fast > slow, "rpm ordering matches speed ordering");
    rb.endScrub();
    g.pumpFrame(t0 + (frameBase + 25) * 1000 / 60);
    assert.equal(sb.GameAudio.debug().engineOn, false, "back on the pause menu: engine off again");
    doc.getElementById("pm-resume").onclick();
    assert.equal(G.paused, false);
    g.step(3);
    assert.equal(sb.GameAudio.debug().engineOn, true, "resume restores live race engine");
  } finally { g.close(); }
});

test("solo replay scrub plays ERS whine on a recorded BOOST and stays silent when muted (#15680)", async () => {
  const { g, sb, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio();
  assert.ok(sb.ReplayBuf.HZ > 0);
  try {
    const p = G.player;
    const pi = G.cars.indexOf(p);
    assert.ok(pi >= 0, "player is on the field");
    const HZ = sb.ReplayBuf.HZ;
    p.energy = 1;
    let extra = frameBase;
    for (let i = 1; i <= 90; i++) {
      p.boostOn = i >= 25 && i <= 55;
      g.pumpFrame(t0 + (++extra) * 1000 / 60);
    }
    const w = rb.window();
    let tBoost = null, tQuiet = null;
    for (let t = w.t0; t <= w.t1; t += 1 / HZ) {
      const row = rb.at(t).cars[pi];
      if (row.deploying && tBoost == null) tBoost = t;
      if (tBoost != null && !row.deploying && t > tBoost + 1 / HZ && tQuiet == null) tQuiet = t;
    }
    assert.ok(tBoost != null, "precondition: ring captured a BOOST segment");
    assert.ok(tQuiet != null, "precondition: ring captured after BOOST");
    G.els.pausebtn.onclick();
    assert.equal(rb.beginScrub(false), true);
    rb.apply(tBoost);
    assert.equal(p.deploying, true, "seek lands on recorded BOOST");
    for (let i = 1; i <= 5; i++) g.pumpFrame(t0 + (extra + i) * 1000 / 60);
    assert.ok(sb.GameAudio.probe.ersLevel() > 0, "scrubbing into BOOST drives ERS whine");
    rb.apply(tQuiet);
    assert.equal(p.deploying, false, "seek past BOOST turns deploy off");
    g.pumpFrame(t0 + (extra + 6) * 1000 / 60);
    assert.equal(sb.GameAudio.probe.ersLevel(), 0, "after BOOST the whine stops");
    rb.apply(tBoost);
    sb.GameAudio.setSfxEnabled(false);
    g.pumpFrame(t0 + (extra + 7) * 1000 / 60);
    assert.equal(sb.GameAudio.probe.ersLevel(), 0, "SFX off stays silent");
    sb.GameAudio.setSfxEnabled(true);
    sb.GameAudio.setTune({ boost: 0 });
    g.pumpFrame(t0 + (extra + 8) * 1000 / 60);
    assert.equal(sb.GameAudio.probe.ersLevel(), 0, "zero BOOST trim stays silent");
    rb.endScrub();
  } finally { g.close(); }
});

test("paused off the road, a replay lays no marks and throws up no dirt; a recorded slide smokes (#14770)", async () => {
  let skids = null, smoke = 0, kick = 0;
  const trap = (sb) => {
    let sm, pt;
    Object.defineProperty(sb, "SkidMarks", { configurable: true, enumerable: true, get: () => sm,
      set: (v) => { sm = Object.assign({}, v, { create: (...a) => (skids = v.create(...a)) }); } });
    Object.defineProperty(sb, "Particles", { configurable: true, enumerable: true, get: () => pt,
      set: (v) => { pt = Object.assign({}, v, { tyreSmoke: () => { smoke++; }, kickup: () => { kick++; } }); } });
  };
  const { g, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio(trap);
  try {
    let frame = frameBase;
    const pump = (n) => { for (let i = 0; i < n; i++) g.pumpFrame(t0 + ++frame * 1000 / 60); };
    g.apex.headless(false);
    const p = G.player, rival = G.cars.find((c) => c !== p);
    G.els.pausebtn.onclick();
    assert.equal(G.paused, true);
    // The moment of the pause: the player sliding on the grass, a rival with a locked front. The footage has neither.
    Object.assign(p, { offroad: true, skidIntensity: 0.9 }); rival.wheelLock = 1;
    const before = skids.count;
    assert.equal(rb.beginScrub(false), true);
    rb.apply(rb.window().t1 - 1);
    assert.ok(p.speed > 10, `anti-vacuity: fast enough to mark (${p.speed})`);
    smoke = kick = 0;
    pump(30);
    assert.equal(p.offroad, false, "the footage is on the road");
    assert.equal(skids.count, before, "no rubber laid by the replay");
    assert.equal(kick, 0, "no dirt from the paused car's grass");
    // Footage that does slide: smoke, still no rubber.
    const real = rb.window().t1;
    rb.endScrub();
    assert.equal(p.offroad, true); assert.equal(p.skidIntensity, 0.9); assert.equal(rival.wheelLock, 1);
    p.offroad = false; rival.wheelLock = 1;
    for (let i = 1; i <= 60; i++) rb.sample(real + i / 30, G.cars);
    G.raceT = real + 2;
    p.skidIntensity = 0;
    const laid = skids.count;
    assert.equal(rb.beginScrub(false), true);
    rb.apply(real + 0.2); smoke = 0;
    assert.ok(rival.speed > 10 && !rival.offroad && rival.wheelLock > 0.9, `anti-vacuity: the rival would mark (${rival.speed})`);
    pump(30);
    assert.ok(smoke > 0, "the recorded slide smokes");
    assert.equal(skids.count, laid, "a recorded slide is not laid again");
    rb.endScrub();
  } finally { g.close(); }
});

test("the RIVAL camera is told the lap length while a replay poses the field, on a cut and on a drawn frame (#14771)", async () => {
  const asked = [];
  const { g, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio((sb) => {
    let er;
    Object.defineProperty(sb, "ExtraRigs", { configurable: true, enumerable: true, get: () => er,
      set: (v) => { er = Object.assign({}, v, { pickRival: (c, p, L) => { asked.push(L); return v.pickRival(c, p, L); } }); } });
  });
  try {
    const heard = (what) => { assert.ok(asked.length, what + ": the camera asked for a rival"); const all = new Set(asked); asked.length = 0; return [...all]; };
    let frame = frameBase;
    const pump = (n) => { for (let i = 0; i < n; i++) g.pumpFrame(t0 + ++frame * 1000 / 60); };
    g.apex.headless(false);
    G.setCamMode(vm.runInContext("CamModes", g.ctx).CAM_MODES.findIndex((m) => m.id === "rival"));
    asked.length = 0; pump(4);
    assert.deepEqual(heard("live frame"), [0]);
    G.els.pausebtn.onclick();
    assert.equal(rb.beginScrub(false), true);
    asked.length = 0; rb.apply(rb.window().t0);
    assert.deepEqual(heard("seek cut"), [G.track.total]);
    pump(4);
    assert.deepEqual(heard("replay frame"), [G.track.total]);
    rb.endScrub();
    assert.deepEqual(heard("exit"), [0]);
  } finally { g.close(); }
});

function rivalPanWithGain(sb) {
  const rows = sb.GameAudio.rivalState().filter((v) => v.gain > 0.001);
  assert.ok(rows.length, "need at least one audible rival voice");
  return rows[0].pan;
}

test("dbgCam during replay scrub pans rivals from the free camera, not chase", async () => {
  const { g, sb, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio();
  try {
    G.els.pausebtn.onclick();
    assert.equal(rb.beginScrub(false), true);
    const rival = G.cars.find((c) => c !== G.player);
    assert.ok(rival, "need a rival car");
    g.apex.headless(false);
    const saveFrustum = G.gfx.makeFrustumPlanes;
    G.gfx.makeFrustumPlanes = null;
    const origTickScrub = rb.tickScrub.bind(rb);
    rb.tickScrub = (dt) => {
      origTickScrub(dt);
      G.player.s = 500; G.player.x = 0;
      rival.s = 502; rival.x = 0;
      G.player.px = 0; G.player.pz = 0; G.player.py = 5;
      rival.px = 0; rival.pz = -18; rival.py = 5;
    };
    const eye = [0, 5, 0];
    G.dbgCam = { eye: eye.slice(), target: [100, 5, 0], fov: 70, far: 2500 };
    g.pumpFrame(t0 + (frameBase + 1) * 1000 / 60);
    const panLeft = rivalPanWithGain(sb);
    G.dbgCam = { eye: eye.slice(), target: [-100, 5, 0], fov: 70, far: 2500 };
    g.pumpFrame(t0 + (frameBase + 2) * 1000 / 60);
    const panFlip = rivalPanWithGain(sb);
    assert.ok(panLeft < -0.15, `rival on visual left should pan negative, got ${panLeft}`);
    assert.ok(panFlip > 0.15, `180° free cam should flip pan positive, got ${panFlip}`);
    assert.notEqual(Math.sign(panLeft), Math.sign(panFlip), "pan follows dbgCam heading");
    G.gfx.makeFrustumPlanes = saveFrustum;
  } finally { g.close(); }
});

test("pause + free camera without scrub stays silent (#1262)", async () => {
  const { g, sb, G, rb, photoState, t0, frameBase } = await bootSoloRaceForScrubAudio();
  try {
    G.els.pausebtn.onclick();
    assert.equal(G.paused, true);
    assert.equal(sb.GameAudio.debug().engineOn, false);
    g.sandbox.document.getElementById("pc-toggle").onclick();
    assert.equal(photoState.mode, true);
    assert.equal(rb.isScrubbing(), false);
    for (let i = 1; i <= 5; i++) g.pumpFrame(t0 + (frameBase + i) * 1000 / 60);
    assert.equal(sb.GameAudio.debug().engineOn, false, "plain pause + photo cam: no engine");
    assert.ok(sb.GameAudio.rivalState().every((v) => v.gain < 0.001), "no rival voices open");
  } finally { g.close(); }
});

test("clearing dbgCam and resuming chase restores player-track rival pan", async () => {
  const { g, sb, G, rb, t0, frameBase } = await bootSoloRaceForScrubAudio();
  try {
    G.els.pausebtn.onclick();
    assert.equal(rb.beginScrub(false), true);
    g.apex.headless(false);
    const saveFrustum = G.gfx.makeFrustumPlanes;
    G.gfx.makeFrustumPlanes = null;
    G.dbgCam = { eye: [0, 5, 0], target: [100, 5, 0], fov: 70, far: 2500 };
    g.pumpFrame(t0 + (frameBase + 1) * 1000 / 60);
    assert.equal(sb.GameCams.getListenerBasis().external, true, "dbgCam publishes external basis");
    rb.endScrub();
    G.dbgCam = null;
    g.sandbox.document.getElementById("pm-resume").onclick();
    assert.equal(G.paused, false);
    const rival = G.cars.find((c) => c !== G.player);
    assert.ok(rival);
    const me = G.player;
    me.s = 500; me.x = 0; me.speed = 55;
    rival.s = 500; rival.x = -3; rival.speed = 50; rival.retired = false;
    g.apex.setInput({ throttle: true, steer: 0 });
    for (let i = 1; i <= 30; i++) g.pumpFrame(t0 + (frameBase + 10 + i) * 1000 / 60);
    assert.equal(sb.GameCams.getListenerBasis().external, false, "chase cam republishes non-external basis");
    G.gfx.makeFrustumPlanes = saveFrustum;
  } finally { g.close(); }
});

test("the replay dock is styled from css (no inline cssText) and labelled for assistive tech", () => {
  // S2 (round-2 shell hunt): the dock was a JS-inlined ~600px row that clipped on a
  // 390px portrait phone and had an unlabelled range.
  const made = [];
  const el = (tag) => {
    const e = { tag, hidden: false, attrs: {}, children: {}, style: new Proxy({}, { set(_t, k) { e.styleWrites.push(k); return true; } }), styleWrites: [],
      setAttribute(k, v) { this.attrs[k] = v; }, appendChild() {},
      querySelector(sel) { return (this.children[sel] ||= { onclick: null, oninput: null }); } };
    made.push(e);
    return e;
  };
  const doc = { getElementById: (id) => (id === "pm-replay" ? { hidden: true } : null), createElement: el, body: { appendChild() {} } };
  const R = boot(doc);
  const field = cars(1), api = R.create({ cars: field, netPlay: { active: () => false }, raceT: 4 });
  for (let i = 0; i < R.HZ * 4; i++) { field[0].px = i; api.sample(i / R.HZ, field); }
  assert.equal(api.beginScrub(), true);
  const dock = made.find((e) => e.tag === "div");
  assert.ok(dock, "the dock was built");
  assert.deepEqual(dock.styleWrites, [], "no inline style: css/dialogs.css owns the look");
  assert.equal(dock.attrs.role, "group");
  assert.equal(dock.attrs["aria-label"], "Instant replay");
  assert.match(dock.innerHTML, /<input id="pm-replay-scrub" type="range"[^>]*aria-label="Replay position"/);
  assert.doesNotMatch(dock.innerHTML, /style=/);
});

test("paused replay keeps unchanged contact-sheet options and refreshes changed tags without losing selection", () => {
  let replacements = 0;
  const picker = { value: "", children: [],
    replaceChildren() { replacements++; this.children = []; },
    appendChild(option) { this.children.push(option); if (!this.value) this.value = option.value; } };
  const dock = { hidden: true };
  const doc = { getElementById: (id) => id === "pm-replay-tag" ? picker : id === "pm-replay-dock" ? dock : null,
    createElement: () => ({}) };
  const R = boot(doc), field = cars(1), G = { cars: field, paused: true, raceT: 4 };
  const api = R.create(G);
  for (let i = 0; i <= R.HZ * 4; i++) api.sample(i / R.HZ, field);
  api.pushTag("pass", 2, 0); api.pushTag("pit", 3, 0);
  assert.equal(api.beginScrub(), true);
  api.stepFrame(-1); assert.equal(api.status().scrubPlaying, false);
  picker.value = "1";
  const original = picker.children.slice(), paints = replacements;
  for (let i = 0; i < 60; i++) api.tickScrub(1 / 60);
  assert.equal(replacements, paints, "a stopped replay never replaces unchanged options");
  assert.deepEqual(picker.children, original, "option identity survives repainting");
  assert.equal(picker.value, "1");
  api.pushTag("retirement", 3.5, 0); api.tickScrub(0);
  assert.equal(replacements, paints + 1, "new footage metadata updates the choices once");
  assert.equal(picker.children.length, 3); assert.equal(picker.value, "1");
  api.tickScrub(0); assert.equal(replacements, paints + 1);
  api.endScrub();
});

test("css/dialogs.css gives #pm-replay-dock safe-area, wrapping and a viewport cap", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/dialogs.css"), "utf8");
  const m = css.match(/#pm-replay-dock \{([^}]*)\}/);
  assert.ok(m, "a #pm-replay-dock rule exists");
  const body = m[1];
  assert.match(body, /position:\s*fixed/);
  assert.match(body, /flex-wrap:\s*wrap/);
  assert.match(body, /bottom:\s*calc\(var\(--safe-b\)/);
  assert.match(body, /max-width:\s*calc\(100vw - var\(--safe-l\) - var\(--safe-r\)\)/);
  assert.doesNotMatch(body, /#fff|rgba\(|monospace/, "tokens, not hard-coded colours or fonts");
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "js/camera/replay-buf.js"), "utf8"), /style\.cssText/);
});

for (const outcome of ["success", "error", "cancel"]) test(`contact sheet restores scrub and camera on ${outcome}`, async () => {
  let api, release, active = 0, maximum = 0; const times = [], resets = [];
  const R = boot(undefined, { CamFeel: { resetFollow() { resets.push("follow"); }, resetFreeLook() {}, resetLatch() {} }, GameCams: { resetSmoothing() { resets.push("smooth"); } },
    PhotoStudio: { async contactSheet(ts, seek, cancelled) {
      for (const t of ts) { active++; maximum = Math.max(maximum, active); seek(t); times.push(t); api.tickScrub(1); active--; }
      if (outcome === "cancel") { api.cancelContactSheet(); assert.equal(cancelled(), true); throw new Error("cancelled"); }
      if (outcome === "error") throw new Error("readback failed"); return true;
    } } });
  const field = cars(1), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: { eye: [1, 2, 3] } };
  const photoState = { mode: false, cam: { pos: [4, 5, 6], yaw: 1, pitch: 2, fov: 50 } };
  api = R.create(G, undefined, photoState); api.reset(field);
  for (let t = 0; t <= 4; t++) { field[0].px = t; api.sample(t, field); }
  api.pushTag("spin", 2, 0); assert.equal(api.beginScrub(false), true); api.apply(3);
  const prior = JSON.parse(JSON.stringify(api.status()));
  assert.equal(await api.contactSheet(0), outcome === "success");
  assert.deepEqual(times, [1, 2, 3]); assert.equal(maximum, 1);
  assert.equal(api.status().scrubT, prior.scrubT); assert.equal(api.status().scrubPlaying, prior.scrubPlaying); assert.equal(api.status().scrubRate, prior.scrubRate);
  assert.equal(G.paused, true); assert.equal(G.camMode, 3); assert.deepEqual(G.dbgCam.eye, [1, 2, 3]); assert.deepEqual(photoState.cam.pos, [4, 5, 6]);
  assert.equal(field[0].px, 3); assert.equal(resets.filter((s) => s === "smooth").length, 4);
});

for (const change of ["mode", "debug identity", "debug pose", "photo pose", "follow", "scrub time", "photo session"]) test(`pending contact sheet respects newer ${change} ownership`, async () => {
  let resolve, check, lateSeek; const R = boot(undefined, { PhotoStudio: { contactSheet(_times, seek, cancelled) {
    seek(1); check = cancelled; lateSeek = seek; return new Promise((r) => { resolve = r; });
  } } });
  const field = cars(2), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: { eye: [1, 2, 3], target: [4, 5, 6], fov: 60 } };
  const photoState = { mode: false, cam: { pos: [4, 5, 6], yaw: 1, pitch: 2, fov: 50 } };
  const api = R.create(G, undefined, photoState); api.reset(field);
  for (let t = 0; t <= 4; t++) { field[0].px = t; api.sample(t, field); }
  api.pushTag("spin", 2, 0); api.beginScrub(false); api.apply(3);
  const pending = api.contactSheet(0);
  if (change === "mode") G.camMode = 7;
  if (change === "debug identity") G.dbgCam = { eye: [9, 9, 9] };
  if (change === "debug pose") G.dbgCam.eye[0] = 9;
  if (change === "photo pose") photoState.cam.pos[0] = 9;
  if (change === "follow") G.player = field[1];
  if (change === "scrub time") api.apply(4);
  if (change === "photo session") photoState.mode = true;
  const expected = JSON.stringify([G.camMode, G.dbgCam, photoState.cam, G.player, api.status().scrubT]);
  assert.equal(check(), true); assert.throws(() => lateSeek(2), /ownership changed/);
  resolve(true); assert.equal(await pending, false);
  assert.equal(JSON.stringify([G.camMode, G.dbgCam, photoState.cam, G.player, api.status().scrubT]), expected, "finally preserves newer owner and scrub state");
});

test("#11403 F1: a contact sheet whose restore seek throws still leaves the dock not busy", async () => {
  // The capture's three seeks reset the follow camera; the 4th (the finally's restore) throws.
  let follows = 0, calls = 0; const warned = [];
  const R = boot(undefined, {
    Log: { info() {}, debug() {}, warn(...a) { warned.push(a[1]); }, enabled() { return false; } },
    CamFeel: { resetFollow() { if (++follows === 4) throw new Error("restore failed"); }, resetFreeLook() {}, resetLatch() {} },
    PhotoStudio: { async contactSheet(ts, seek) { calls++; for (const t of ts) seek(t); return true; } } });
  const field = cars(1), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: null };
  const api = R.create(G); api.reset(field);
  for (let t = 0; t <= 4; t++) { field[0].px = t; api.sample(t, field); }
  api.pushTag("spin", 2, 0); api.beginScrub(false); api.apply(3);
  assert.equal(await api.contactSheet(0), true);
  assert.ok(warned.includes("Contact sheet restore failed"), "the restore failure is logged, not thrown");
  assert.equal(api.togglePlay(), true, "play is enabled again: the dock is not busy");
  api.togglePlay();
  assert.equal(await api.contactSheet(0), true, "a second capture can start");
  assert.equal(calls, 2);
});

test("first contact sheet loads the closed Studio without cancelling the replay", async () => {
  const { g, G, sb, rb } = await bootSoloRaceForScrubAudio();
  try {
    G.els.pausebtn.onclick();
    assert.equal(sb.PhotoStudio.loaded(), false);
    const shots = [], saves = [], create = sb.document.createElement;
    G.gfx.renderCaptureFrame = () => { shots.push(rb.status().scrubT); return true; };
    sb.document.createElement = (tag) => {
      const el = create(tag);
      if (tag === "canvas") el.toBlob = (cb) => cb({});
      return el;
    };
    sb.NativeDownload = { viable: () => true, saveBlob: async (_, name) => saves.push(name) };
    rb.pushTag("spin", 2, 0);
    assert.ok(rb.beginScrub(false));
    assert.equal(await rb.contactSheet(rb.tags().length - 1), true);
    assert.deepEqual(shots, [1, 2, 3]);
    assert.deepEqual(saves, ["apex26-replay-moment.png"]);
    assert.equal(rb.status().scrubT, 2);
    assert.equal(rb.status().scrubPlaying, true);
  } finally { g.close(); }
});

test("obsolete contact sheet cannot clear a reopened scrub's new capture busy state", async () => {
  const status = { textContent: "" };
  const doc = { getElementById: (id) => id === "pm-replay-sheet-status" ? status : null };
  const jobs = []; const R = boot(doc, { PhotoStudio: { contactSheet(_times, seek, cancelled) {
    seek(1); return new Promise((resolve) => jobs.push({ resolve, cancelled }));
  } } });
  const field = cars(1), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: null };
  const api = R.create(G); api.reset(field);
  for (let t = 0; t <= 4; t++) { field[0].px = t; api.sample(t, field); }
  api.pushTag("spin", 2, 0); api.beginScrub(false); api.apply(3);
  const old = api.contactSheet(0);
  assert.match(status.textContent, /Capturing/);
  api.endScrub(); assert.equal(jobs[0].cancelled(), true);
  assert.equal(status.textContent, "", "the next replay must not report an obsolete capture");
  api.beginScrub(false); api.apply(3); const current = api.contactSheet(0);
  assert.equal(jobs.length, 2, "invalidating old capture releases busy immediately");
  jobs[0].resolve(true); assert.equal(await old, false);
  assert.equal(await api.contactSheet(0), false, "old finally cannot unlock current pending capture");
  assert.equal(jobs[1].cancelled(), false);
  jobs[1].resolve(true); assert.equal(await current, true); assert.equal(api.status().scrubT, 3);
});

test("contact sheet allows photo renderer to rebuild an unchanged debug pose", async () => {
  let resolve, cancelled; const R = boot(undefined, { PhotoStudio: { contactSheet(_ts, seek, check) { seek(1); cancelled = check; return new Promise((r) => { resolve = r; }); } } });
  const field = cars(1), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: { eye: [1, 2, 3], target: [4, 5, 6], fov: 60 } };
  const photoState = { mode: true, cam: { pos: [1, 2, 3], yaw: 0, pitch: 0, fov: 60 } };
  const api = R.create(G, undefined, photoState); api.reset(field); for (let t = 0; t <= 4; t++) api.sample(t, field);
  api.pushTag("spin", 2, 0); api.beginScrub(false); api.apply(3);
  const pending = api.contactSheet(0); G.dbgCam = { ...G.dbgCam, eye: G.dbgCam.eye.slice(), target: G.dbgCam.target.slice() };
  assert.equal(cancelled(), false); resolve(true); assert.equal(await pending, true); assert.equal(api.status().scrubT, 3);
});

test("pending contact sheet respects same-open Studio session generation replacement", async () => {
  let resolve, cancelled; const studio = { open: true, generation: 1 };
  const R = boot(undefined, { PhotoStudio: { state: () => studio, contactSheet(_ts, seek, check) { seek(1); cancelled = check; return new Promise((r) => { resolve = r; }); } } });
  const field = cars(1), G = { cars: field, player: field[0], paused: true, camMode: 3, dbgCam: null };
  const api = R.create(G); api.reset(field); for (let t = 0; t <= 4; t++) api.sample(t, field);
  api.pushTag("spin", 2, 0); api.beginScrub(false); api.apply(3);
  const pending = api.contactSheet(0); studio.generation = 2;
  assert.equal(cancelled(), true); resolve(true); assert.equal(await pending, false);
  assert.equal(api.status().scrubT, 1, "new Studio session cannot be overwritten by old capture restore");
});

test("frame controls use adjacent recorded samples across gaps, discontinuities and a wrapped ring", () => {
  let cuts = 0;
  const R = boot(undefined, { GameCams: { resetSmoothing() { cuts++; } }, CamFeel: { resetFollow() {} } });
  const field = cars(1), G = { cars: field, raceT: 30, paused: true, netPlay: { active: () => false } };
  const api = R.create(G);
  for (let i = 0; i < R.MAX_FRAMES + 10; i++) {
    field[0].px = i;
    if (i === R.MAX_FRAMES + 7) { api.breakTimeline(); field[0].px = 2000; }
    api.sample(i * .05, field);
  }
  G.raceT = (R.MAX_FRAMES + 9) * .05;
  const before = { ...field[0] };
  assert.equal(api.beginScrub(false), true);
  const w = api.window();
  api.apply(w.t1);
  assert.equal(api.stepFrame(1), false, "end is clamped; no fabricated future frame");
  assert.equal(api.status().scrubPlaying, false);
  assert.equal(api.stepFrame(-1), true);
  assert.ok(Math.abs(api.status().scrubT - (w.t1 - .05)) < 1e-9);
  api.apply((R.MAX_FRAMES + 6) * .05);
  assert.equal(api.stepFrame(1), true);
  assert.equal(field[0].px, 2000, "timeline break picks the exact recorded new pose");
  api.apply(w.t0);
  assert.equal(api.stepFrame(-1), false, "wrapped head is the beginning, not a modulo seek");
  assert.equal(api.stepFrame(1), true);
  assert.ok(cuts >= 3);
  api.endScrub();
  assert.deepEqual(field[0], before, "live pose and absent interpolation fields are restored exactly");
});

test("a scrub exposes the recorded surface and slide, and the live car gets its own back (#14648)", () => {
  const R = boot(), field = cars(2);
  const G = { cars: field, player: field[0], raceTime: 0, paused: true };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i <= 60; i++) {
    field[0].offroad = i < 30; field[0].skidIntensity = i < 30 ? 0.5 : i < 45 ? 1 : 0;
    api.sample(i / R.HZ, field);
  }
  assert.equal(R.audioPose(field[0]), undefined, "no scrub: no row");
  assert.equal(api.beginScrub(false), true);
  api.apply(10 / R.HZ);
  assert.equal(R.audioPose(field[0]).offroad, 1);
  assert.ok(Math.abs(R.audioPose(field[0]).skidIntensity - 0.5) < 0.01);
  assert.equal(R.audioPose(field[1]).offroad, 0, "per car");
  api.apply(40 / R.HZ);
  assert.equal(R.audioPose(field[0]).offroad, 0);
  assert.equal(R.audioPose(field[0]).skidIntensity, 1);
  api.endScrub();
  assert.equal(field[0].skidIntensity, 0, "the live car has its own slide back");
  assert.equal(field[0].offroad, false);
  assert.equal(R.audioPose(field[0]), undefined, "released on exit");
});

test("a scrub gives the effects and cameras the recorded slide, lock, slip, acceleration and boost (#14770)", () => {
  const R = boot(), field = cars(2), api = R.create({ cars: field, player: field[0], netPlay: { active: () => false } });
  const early = { offroad: false, skidIntensity: 0.8, wheelLock: 0.6, vLat: -6, axEstSm: 5, deploying: true };
  const late = { offroad: false, skidIntensity: 0, wheelLock: 0, vLat: 0, axEstSm: 0, deploying: false };
  for (let i = 0; i < 60; i++) { Object.assign(field[0], i < 30 ? early : late); api.sample(i / R.HZ, field); }
  // Paused off the road, sliding the other way, boost on. Car 1 never had the fields.
  Object.assign(field[0], { offroad: true, skidIntensity: 0.5, wheelLock: 0.9, vLat: 12.345, axEstSm: -33.3, deploying: true });
  const paused = { ...field[0] }, rival = { ...field[1] };
  assert.equal(api.beginScrub(false), true);
  api.apply(10 / R.HZ);
  assert.equal(field[0].offroad, false);
  assert.equal(field[0].deploying, true, "boost on in the first half");
  for (const [k, tol] of [["skidIntensity", 0.005], ["wheelLock", 0.005], ["vLat", 0.15], ["axEstSm", 0.2]])
    assert.ok(Math.abs(field[0][k] - early[k]) < tol, `${k} ${field[0][k]} recorded ${early[k]}`);
  api.apply(50 / R.HZ);
  for (const k of Object.keys(late)) assert.equal(field[0][k], late[k], `${k} is exactly at rest in the second half`);
  const mid = api.at(29.5 / R.HZ).cars[0];
  assert.ok(mid.vLat < -2 && mid.vLat > -4, `slip blends between samples (${mid.vLat})`);
  api.endScrub();
  assert.deepEqual(field[0], paused, "the paused values come back bit-exactly");
  assert.deepEqual(field[1], rival);
});

test("signed cues clamp at their range, keep their sign and read 0 for a missing or bad value (#14770)", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field });
  const at = (vLat, axEstSm, i) => { Object.assign(field[0], { vLat, axEstSm }); api.sample(i / R.HZ, field); return api.at(i / R.HZ).cars[0]; };
  let row = at(500, -500, 0); assert.equal(row.vLat, 40); assert.equal(row.axEstSm, -60);
  row = at(-40, 60, 1); assert.equal(row.vLat, -40); assert.equal(row.axEstSm, 60);
  row = at(undefined, NaN, 2); assert.equal(row.vLat, 0); assert.equal(row.axEstSm, 0);
});

test("ring byte accounting includes Float64 timestamps and separates fixed typed-array state", () => {
  const allocations = [];
  const tracked = Type => class extends Type { constructor(...args) { super(...args); allocations.push(this); } };
  const R = boot(undefined, { Float32Array: tracked(Float32Array), Float64Array: tracked(Float64Array), Uint8Array: tracked(Uint8Array) });
  allocations.length = 0;   // mat4.js allocates pooled buffers at eval — not part of the ring
  const G = { cars: cars(24), raceTime: 0 };
  const r = R.create(G); r.reset(G.cars);
  assert.equal(R.frameBytes(24), 8 + 24 * (10 * 4 + 9 + 1) + 1, "timestamp + 10 floats + 8 cue bytes + the stop byte + status per car + break");
  assert.ok(R.capacityFor(24) === R.MAX_FRAMES, "the cue lane must not shorten the 24-car window (#5030)");
  const info = r.window();
  const capacity = R.capacityFor(24);
  assert.equal(info.allocatedBytes, R.frameBytes(24) * capacity);
  assert.equal(info.fixedBytes, 3 * 10 * 4 + 24);
  assert.equal(info.allocatedBytes + info.fixedBytes, allocations.reduce((n, a) => n + a.byteLength, 0));
  assert.equal(info.bytes, 0, "empty ring reports no populated frames but still reserves capacity");
  assert.ok(info.allocatedBytes <= R.MAX_BYTES);
  r.sample(0, G.cars); r.sample(1 / R.HZ, G.cars);
  assert.equal(r.window().bytes, R.frameBytes(24) * r.window().frames);
  assert.equal(r.window().allocatedBytes, info.allocatedBytes);
  const initialAllocations = allocations.length;
  r.onRaceStart(G.cars);
  assert.equal(allocations.length, initialAllocations, "same-size restart reuses the lanes");
  assert.equal(r.window().frames, 0);
  G.netPlay = { active: () => true };
  r.onRaceStart(G.cars);
  assert.equal(r.window().allocatedBytes, 0);
  assert.equal(r.window().fixedBytes, 120);
  assert.equal(r.sample(1, G.cars), false);
  assert.equal(allocations.length, initialAllocations);
  G.netPlay = null;
  assert.equal(r.sample(2, G.cars), true);
  assert.equal(r.window().allocatedBytes, info.allocatedBytes);
});

test("at() on a wrapped ring picks the same bracket as a linear scan; the pooled form matches the public one", () => {
  const R = boot();
  const field = cars(3);
  const G = { cars: field, netPlay: { active: () => false }, paused: true };
  const api = R.create(G);
  api.reset(field);
  const cap = R.capacityFor(3);
  for (let i = 0; i < cap + 37; i++) {
    for (const c of field) c.s += 0.5;
    api.sample(i / R.HZ, field);
  }
  const w = api.window();
  for (const f of [0, 0.013, 0.5, 0.987, 1]) {
    const t = w.t0 + (w.t1 - w.t0) * f;
    const a = api.at(t), b = api.at(t);
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
    assert.notEqual(a.cars, b.cars, "the public at() returns fresh arrays");
    assert.ok(Math.abs(a.cars[0].s - (field[0].s - 0.5 * (w.t1 - a.t) * R.HZ)) < 0.51, "frame near t=" + t);
  }
});

test("#5021 playback across a re-grid break or the followed car's teleport cuts the rig exactly once; plain playback never does", () => {
  const R = boot(), field = cars(2);
  let cuts = 0;
  const G = { cars: field, player: field[0], netPlay: { active: () => false }, snapGameCam() { cuts++; } };
  const api = R.create(G), T = (k) => k / R.HZ;
  const run = (from, to) => { for (let i = from; i <= to; i++) { for (const c of field) { c.px += 1; c.speed = 30; } api.sample(T(i), field); } };
  // Segment A, then a red-flag re-grid that moves the player only 5 m (under any jump gate: only the break says "cut").
  run(0, 29);
  field[0].px -= 5; api.breakTimeline();
  run(30, 59);
  // A RECOVER: the player teleports 80 m sideways with no break.
  field[0].pz += 80;
  run(60, 89);
  // A RIVAL teleports: not the followed car, so the camera keeps its damping.
  field[1].pz += 80;
  run(90, 119);
  assert.equal(api.beginScrub(false), true);
  api.apply(0); cuts = 0;
  const play = (until, dt) => { for (let n = 0; api.status().scrubT < until - 1e-9; n++) { assert.ok(n < 2000 && api.status().scrubPlaying, "playback advances"); api.tickScrub(dt); } };
  play(T(28), 1 / 60);
  assert.equal(cuts, 0, "continuous driving keeps the rig damping");
  play(T(31), 1 / 60);
  assert.equal(cuts, 1, "the break is a cut, once");
  play(T(58), 1 / 60);
  assert.equal(cuts, 1);
  play(T(62), 1 / 20);   // a slow frame steps over whole samples: the cut must not be skipped
  assert.equal(cuts, 2, "the followed car's teleport is a cut, once");
  play(T(110), 1 / 20);   // short of the window end, where playback would stop itself
  assert.equal(cuts, 2, "a rival's teleport is not the camera's business");
  // Owned cameras (photo / results dbgCam) are still never reseeded.
  api.apply(0); cuts = 0; G.dbgCam = {};
  play(T(62), 1 / 60);
  assert.equal(cuts, 0);
  api.endScrub();
});

test("#5030 flaps, disc glow and pedals are recorded and replayed, then the paused state comes back exactly", () => {
  const R = boot(), field = cars(2), api = R.create({ cars: field, netPlay: { active: () => false } });
  const cue = (c, aeroX, brakeHeat, throttleDemand, brakeDemand) => Object.assign(c, { aeroX, brakeHeat, throttleDemand, brakeDemand });
  for (let i = 0; i < R.HZ; i++) {
    const braking = i < R.HZ / 2;   // first half: on the brakes, flap shut; second half: flat out, flap open
    cue(field[0], braking ? 0 : 1, braking ? 0.8 : 0, braking ? 0 : 1, braking ? 1 : 0);
    field[0].px += 1; api.sample(i / R.HZ, field);
  }
  cue(field[0], 1, 0.123456, 0.654321, 0);   // the state the race is PAUSED with
  delete field[1].aeroX;                        // a car that never had the field keeps not having it after the scrub
  const paused = { ...field[0] }, rival = { ...field[1] };
  assert.equal(api.beginScrub(false), true);
  api.apply(5 / R.HZ);
  assert.equal(field[0].aeroX, 0, "braking zone: the flap is shut, not the paused-open one");
  assert.ok(Math.abs(field[0].brakeHeat - 0.8) < 1 / 255, `discs glow as recorded (${field[0].brakeHeat})`);
  assert.equal(field[0].brakeDemand, 1); assert.equal(field[0].throttleDemand, 0);
  api.apply((R.HZ - 2) / R.HZ);
  assert.equal(field[0].aeroX, 1); assert.equal(field[0].brakeHeat, 0); assert.equal(field[0].throttleDemand, 1);
  const mid = api.at((R.HZ / 2 - 0.5) / R.HZ).cars[0];
  assert.ok(mid.aeroX > 0.4 && mid.aeroX < 0.6, "cues blend between samples like the pose");
  api.endScrub();
  assert.deepEqual(field[0], paused, "the live cue state is restored bit-exactly");
  assert.deepEqual(field[1], rival);
});

// #5585 finding 2 — the replay draws the RECORDED pit stop, never the live one. The draw sites (car-draw.js
// drawWheels / drawPitCrew, game.js body lift, pit-crew.js) all read `c.pitState === "box"` and PitLane.stopAnim(c),
// so those two reads are what is pinned, in the real game with the real ring and the real pit lane.
test("a scrub shows a car's recorded pit stop: on its wheels where it was driving, mid-stop where it was mid-stop (#5585)", async () => {
  let rb = null;
  const trapCreate = (sb) => {
    let mod;
    Object.defineProperty(sb, "ReplayBuf", { configurable: true, enumerable: true, get: () => mod,
      set: (v) => { mod = Object.assign({}, v, { create: (...a) => (rb = v.create(...a)) }); } });
  };
  const g = await createGame({ track: "monza", carMeshes: false, onSandbox: trapCreate });
  try {
    const G = g.G, sb = g.sandbox;
    const R_HZ = sb.ReplayBuf.HZ;
    await g.race("monza", "day", "dry");
    g.apex.headless(true); g.apex.go();
    g.apex.setInput({ throttle: true, steer: 0 });
    const t0 = sb.performance.now();
    for (let i = 1; i <= 240; i++) g.pumpFrame(t0 + i * 1000 / 60);
    const pits = G.pits, boxS = pits.zoneOf().boxS;
    const c = G.cars.filter((x) => !x.isPlayer).at(-1);
    assert.notEqual(c.pitState, "box", "driving before the stop");
    const tHold = rb.window().t1, tDrive = tHold - 1;        // the hold starts at tHold; a second earlier it was on the road
    // Held in its box for the first half of the stop, sampled at the ring's own cadence (the live pit logic only
    // holds a car that drove in, so the hold's clock is advanced here; stopAnim reads nothing else).
    c.pitState = "box"; c.pitFitted = true;
    let t = tHold;
    for (let k = 1; k <= Math.round(boxS * 0.5 * R_HZ); k++) { t = tHold + k / R_HZ; c.pitT = boxS - (t - tHold); assert.equal(rb.sample(t, G.cars), true); }
    G.raceT = t;
    const live = { ...pits.stopAnim(c) };
    assert.ok(live.u > 0.4 && live.u < 0.6 && live.lift > 0.2 && live.off > 0.5, `live: mid-stop, on the jacks, wheels off (${JSON.stringify(live)})`);
    assert.equal(sb.ReplayBuf.boxU(c), -1, "no replayed stop outside a scrub");

    assert.equal(rb.beginScrub(false), true);
    assert.equal(rb.apply(tDrive), true);
    assert.notEqual(c.pitState, "box", "the replayed car is not in its box where it was driving");
    const drive = pits.stopAnim(c);
    assert.equal(drive.lift, 0, "no jacks at its replayed on-track position");
    assert.equal(drive.off, 0, "wheels on");
    assert.equal(drive.u, -1, "no stop step: the pit crew clip has nothing to play");

    assert.equal(rb.apply(tHold + boxS * 0.1), true);
    assert.equal(c.pitState, "box", "…and in its box where the recording has it there");
    const early = { ...pits.stopAnim(c) };
    assert.ok(early.u > 0.03 && early.u < 0.2, `the recorded step of the stop, not the live one (u ${early.u} vs live ${live.u})`);
    assert.ok(early.off < 0.05, "wheels still on at that recorded moment");

    assert.equal(rb.endScrub(), true);
    assert.equal(c.pitState, "box", "the live stop is back after the scrub");
    const back = pits.stopAnim(c);
    assert.ok(Math.abs(back.u - live.u) < 1e-9 && Math.abs(back.lift - live.lift) < 1e-9, "and runs on its own clock again");
    assert.equal(sb.ReplayBuf.boxU(c), -1);
  } finally { g.close(); }
});

// Hunt #5694 B8: a field replaced mid-scrub left `scrubbing` true, so tickScrub
// advanced the clock over a frozen field; the new cars must not get the old
// field's live snapshot either.
test("a field replaced mid-scrub ends the scrub without restoring the old snapshot onto the new cars", () => {
  const R = boot();
  const field = cars(4);
  const G = { cars: field, netPlay: { active: () => false }, paused: true };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i < R.HZ * 3; i++) { for (const c of field) c.s += 1; api.sample(i / R.HZ, field); }
  assert.equal(api.beginScrub(), true);
  const fresh = cars(4, 500);
  G.cars = fresh;
  api.tickScrub(1);
  assert.equal(api.isScrubbing(), false, "the scrub ended");
  assert.deepEqual(fresh.map((c) => c.s), [500, 501, 502, 503], "the new field keeps its own poses");
  assert.equal(api.tickScrub(1), false, "no clock advances after");
  assert.equal(api.beginScrub(false), false, "the old footage is discarded");
});

test("leaving Instant Replay before the next tick cannot overwrite a replacement field or replay its predecessor", () => {
  const R = boot(), G = { cars: cars(2), paused: true }, api = R.create(G);
  api.sample(0, G.cars);
  api.sample(1, G.cars);
  assert.equal(api.beginScrub(false), true);
  G.cars = cars(2, 500);
  assert.equal(api.endScrub(), true);
  assert.deepEqual(G.cars, cars(2, 500));
  assert.equal(api.beginScrub(false), false, "the new field has no recording yet");
  api.sample(2, G.cars);
  api.sample(3, G.cars);
  assert.equal(api.beginScrub(false), true);
  assert.equal(G.cars[0].s, 500);
  G.cars = null;
  assert.equal(api.endScrub(), true, "a torn-down field has nothing to restore");
  assert.equal(api.endScrub(), false, "a repeated exit has no live snapshot");
  assert.equal(api.status().frames, 0);
});

test("after teardown replay records a fresh field and an idle exit leaves it intact", () => {
  const R = boot(), G = { cars: cars(2), paused: true }, api = R.create(G);
  api.sample(0, G.cars);
  api.sample(1, G.cars);
  assert.equal(api.beginScrub(false), true);
  G.cars = null;
  assert.equal(api.endScrub(), true);

  G.cars = cars(3, 800);
  api.sample(0, G.cars);
  assert.equal(api.beginScrub(false), false, "one new frame cannot borrow old footage");
  for (const c of G.cars) c.s += 10;
  api.sample(1, G.cars);
  const recorded = api.status();
  assert.equal(api.endScrub(), false);
  assert.deepEqual(api.status(), recorded, "an idle exit preserves the recording");
  assert.equal(api.beginScrub(false), true);
  assert.deepEqual(G.cars.map(c => c.s), [800, 801, 802]);
  assert.equal(api.endScrub(), true);
  assert.deepEqual(G.cars.map(c => c.s), [810, 811, 812], "the new live poses are restored");
});

// Hunt #5694 B10: NaN survived the clamp and posed every car at NaN.
test("at(NaN) and apply(NaN) are refused and leave the poses finite", () => {
  const R = boot();
  const field = cars(4);
  const G = { cars: field, netPlay: { active: () => false }, paused: true };
  const api = R.create(G);
  api.reset(field);
  for (let i = 0; i < R.HZ * 3; i++) { for (const c of field) c.s += 1; api.sample(i / R.HZ, field); }
  assert.equal(api.at(NaN), null);
  assert.equal(api.at(Infinity), null);
  assert.equal(api.beginScrub(), true);
  assert.equal(api.apply(NaN), false);
  assert.ok(field.every((c) => Number.isFinite(c.s) && Number.isFinite(c.px) && Number.isFinite(c.head)), "poses stay finite");
  assert.equal(api.endScrub(), true);
});

test("a NaN pose sample keeps the previous sample, not the origin (#4339)", () => {
  const R = boot(), field = cars(1), api = R.create({ cars: field, netPlay: { active: () => false } });
  api.reset(field);
  Object.assign(field[0], { s: 50, px: 7, pz: 9, head: 1.5 });
  api.sample(0, field);
  Object.assign(field[0], { s: NaN, px: NaN, pz: Infinity, head: NaN });
  api.sample(1, field);
  const p = api.at(1).cars[0];
  assert.equal(p.px, 7); assert.equal(p.pz, 9); assert.equal(p.head, 1.5); assert.equal(p.s, 50);
});

// Hunt #5694 I5: paintDock runs every rendered frame while scrubbing.
test("adjacentFrame's binary search matches a linear scan across a wrapped ring with skipped samples", () => {
  const R = boot(undefined), field = cars(2), api = R.create({ cars: field, raceT: 0 });
  let t = 0;
  const seen = [];
  for (let i = 0; i < R.HZ * (R.WINDOW_S + 6); i++) { t += (i % 7 === 3 ? 3 : 1) / R.HZ; api.sample(t, field); seen.push(t); }
  const w = api.window(), kept = seen.filter((x) => x >= w.t0 && x <= w.t1);
  const linear = (q, d) => { let f = null; for (const x of kept) if (d < 0 ? x < q - 1e-9 : x > q + 1e-9) if (f === null || (d < 0 ? x > f : x < f)) f = x; return f; };
  for (const q of [w.t0 - 1, w.t0, w.t0 + 0.013, (w.t0 + w.t1) / 2, kept[kept.length >> 1], w.t1 - 0.001, w.t1, w.t1 + 1]) {
    for (const d of [-1, 1]) assert.equal(api.adjacentFrame(q, d), linear(q, d), `t=${q} dir=${d}`);
  }
});

function replayDockFixture() {
  const writes = [];
  const mk = (id) => new Proxy({ id, textContent: "", value: "", disabled: false, hidden: false, children: [],
    replaceChildren() { this.children.length = 0; }, appendChild(child) { this.children.push(child); } },
    { set(o, k, v) { if (o[k] !== v) writes.push(id + "." + String(k)); o[k] = v; return true; } });
  const els = {}, lookups = [];
  const dock = { hidden: true, setAttribute() {}, appendChild() {}, querySelector: (sel) => (els[sel.slice(1)] ||= mk(sel.slice(1))) };
  const bodyKids = [];
  const doc = { body: { appendChild(child) { bodyKids.push(child); } }, createElement: (tag) => tag === "option" ? {} : dock,
    getElementById: (id) => { lookups.push(id); return id === "pm-replay-dock" ? (dock.id ? dock : null) : id === "pm-replay" ? { hidden: true } : (els[id] ||= mk(id)); } };
  const frames = [];
  const R = boot(doc, { requestAnimationFrame: (f) => { frames.push(f); return frames.length; } });
  return { R, els, frames, writes, lookups, dock, bodyKids };
}

// css/touch-controls.css puts the driving controls away with `body:has(> #pm-replay-dock:not([hidden]))` (#15779):
// that matches only while the dock is a direct child of <body> and shown exactly while the replay is.
test("#15779: the replay dock is a <body> child, shown by beginScrub and hidden by endScrub", () => {
  const { R, dock, bodyKids } = replayDockFixture(), field = cars(1);
  const api = R.create({ cars: field, paused: true, raceT: 10 });
  for (let i = 0; i <= R.HZ * 10; i++) api.onTick(i / R.HZ, field, "race");
  assert.equal(api.beginScrub(), true);
  assert.deepEqual([bodyKids.length, bodyKids[0] === dock, dock.id, dock.hidden], [1, true, "pm-replay-dock", false]);
  api.endScrub();
  assert.equal(dock.hidden, true);
});

test("LAST only seeks a tag whose footage is still retained after the ring wraps", () => {
  const { R, els } = replayDockFixture(), field = cars(1);
  const api = R.create({ cars: field, paused: true, raceT: 30 });
  for (let i = 0; i <= R.HZ * 30; i++) {
    const t = i / R.HZ;
    api.onTick(t, field, "race");
    if (i === R.HZ) api.pushTag("contact", t, 0);
  }
  api.beginScrub();
  const entry = api.status().scrubT;
  assert.ok(api.window().t0 > api.lastTag().t);
  assert.equal(els["pm-replay-last"].disabled, true);
  assert.equal(api.jumpLastTag(), false);
  assert.equal(api.status().scrubT, entry);
  api.endScrub();
  api.pushTag("contact", 27, 0);
  api.beginScrub();
  assert.equal(els["pm-replay-last"].disabled, false);
  api.apply(23);
  els["pm-replay-last"].onclick();
  assert.equal(api.status().scrubT, 27);
});

test("a frame step or tagged moment after a pending slider seek keeps input order", () => {
  const { R, els, frames } = replayDockFixture(), field = cars(1);
  const api = R.create({ cars: field, paused: true, raceT: 4 });
  for (let i = 0; i <= R.HZ * 4; i++) api.onTick(i / R.HZ, field, "race");
  api.pushTag("contact", 3, 0);
  api.beginScrub();
  const scrub = (value) => els["pm-replay-scrub"].oninput({ target: { value } });
  scrub("500");
  els["pm-replay-next"].onclick();
  frames.shift()();
  assert.equal(api.status().scrubT, api.adjacentFrame(2, 1));
  scrub("250");
  els["pm-replay-last"].onclick();
  frames.shift()();
  assert.equal(api.status().scrubT, 3);
  els["pm-replay-prev"].onclick();
  scrub("500");
  frames.shift()();
  assert.equal(api.status().scrubT, 2);

  scrub("750");
  api.onRaceStart(field);
  for (let i = 0; i <= R.HZ * 4; i++) api.onTick(i / R.HZ, field, "race");
  api.beginScrub();
  frames.shift()();
  assert.equal(api.status().scrubT, 0, "a previous race's queued slider cannot seek the new race");
});

test("a still scrub frame looks the dock up once and writes nothing; slider input is one apply per frame", () => {
  const { R, els, frames, writes, lookups } = replayDockFixture();
  const field = cars(1), G = { cars: field, paused: true, raceT: 4 }, api = R.create(G);
  for (let i = 0; i <= R.HZ * 4; i++) { field[0].px = i; api.sample(i / R.HZ, field); }
  assert.equal(api.beginScrub(), true);
  api.stepFrame(-1); api.tickScrub(0);
  writes.length = 0; lookups.length = 0;
  for (let i = 0; i < 30; i++) api.tickScrub(1 / 60);
  assert.deepEqual(writes, [], "an unchanged dock is not rewritten");
  assert.equal(lookups.length, 30, "one getElementById (the dock) per painted frame");
  const before = api.status().scrubT;
  for (const v of ["100", "200", "300"]) els["pm-replay-scrub"].oninput({ target: { value: v } });
  assert.equal(frames.length, 1, "three input events queue one frame");
  assert.equal(api.status().scrubT, before, "nothing applied before the frame");
  frames.shift()();
  const w = api.window();
  assert.ok(Math.abs(api.status().scrubT - (w.t0 + (w.t1 - w.t0) * 0.3)) < 1 / R.HZ, "the frame applies the latest value");
  api.endScrub();
});

test("css/dialogs.css: the dock centres by margins and a thumb gets a full-width slider row (#5694 I1)", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/dialogs.css"), "utf8");
  const decls = (block) => Object.fromEntries(block.replace(/\/\*[\s\S]*?\*\//g, "").split(";").map((d) => d.split(":"))
    .filter((p) => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(":").trim()]));
  const dock = decls(css.match(/#pm-replay-dock \{([^}]*)\}/)[1]);
  // left:50% + translate halved the shrink-fit width: 422px x 5 rows at 844x390.
  assert.equal(dock.transform, undefined);
  assert.equal(dock["margin-inline"], "auto");
  assert.equal(dock.left, "calc(var(--safe-l) + var(--gap))");
  assert.equal(dock["--tap-paint"], "max(24px, var(--tap-paint-at))", "unzoomed dock re-resolves the paint floor at scale 1");
  const mq = css.match(/@media \(pointer: coarse\), \(max-height: 520px\) \{([\s\S]*?)\n\}/);
  assert.ok(mq, "coarse / short-window rule exists");
  const scrub = decls(mq[1].match(/#pm-replay-scrub \{([^}]*)\}/)[1]);
  assert.deepEqual([scrub.order, scrub.flex, scrub.height], ["-1", "1 0 100%", "max(32px, var(--tap))"]);
});

// #7503: windowInfo() refills one scratch result; every caller reads it before the next call.
test("window() hands out one scratch result, refilled with the live window on each call", () => {
  const R = boot();
  const field = cars(2);
  const api = R.create({ cars: field, netPlay: { active: () => false }, paused: true });
  api.reset(field);
  const empty = api.window();
  assert.deepEqual({ ...empty }, { t0: 0, t1: 0, frames: 0, cars: 2, bytes: 0, allocatedBytes: empty.allocatedBytes, fixedBytes: empty.fixedBytes });
  api.sample(1, field); api.sample(1 + 1 / R.HZ, field);
  const w = api.window();
  assert.equal(w, empty, "the same reference across calls");
  assert.deepEqual([w.t0, w.t1, w.frames, w.cars, w.bytes], [1, 1 + 1 / R.HZ, 2, 2, R.frameBytes(2) * 2]);
});

// #8343 row 7: sample stored a non-finite raceT; the next finite sample read it as a
// rewind (time < newest) and cleared the whole ring.
test("replay-buf M4.clamp and wrapDelta keep the old Math.max/min copies", () => {
  const ctx = withM4(vm.createContext({ Math }));
  const { clamp, wrapDelta } = vm.runInContext("M4", ctx);
  const nest = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  for (const v of [NaN, Infinity, -Infinity, -1, 0, 0.5, 1, 2, 24, 25]) {
    assert.equal(clamp(v, 0, 1), nest(v, 0, 1), `unit 0..1 v=${v}`);
    assert.equal(clamp(v | 0, 1, 24), nest(v | 0, 1, 24), `MAX_CARS v=${v}`);
  }
  const TAU = 2 * Math.PI;
  const roundFold = (d) => d - TAU * Math.round(d / TAU);
  for (const d of [-4, -Math.PI, -3, 0, 3, Math.PI, 4]) assert.equal(wrapDelta(d, TAU), roundFold(d), `wrapDelta d=${d}`);
});

test("#8343 a non-finite raceT is refused and does not clear the ring", () => {
  const R = boot(), field = cars(2), api = R.create({ cars: field, netPlay: { active: () => false } });
  api.reset(field);
  for (let i = 0; i < R.HZ * 2; i++) api.sample(i / R.HZ, field);
  const before = api.window().frames;
  assert.ok(before > 0);
  for (const bad of [Infinity, -Infinity, NaN]) assert.equal(api.sample(bad, field), false, String(bad));
  assert.equal(api.window().frames, before, "the bad clocks wrote nothing");
  api.sample(2, field);
  assert.equal(api.window().frames, before + 1, "the next finite sample appends instead of clearing");
  api.reset(field);
  assert.notEqual(api.sample(0, field), false, "t = 0 stays a valid clock");
});

test("#11165 m3: PLAY at the window's end restarts playback from t0", () => {
  const R = boot(), field = cars(2), api = R.create({ cars: field, paused: true, netPlay: { active: () => false } });
  for (let i = 0; i <= R.HZ * 2; i++) { for (const c of field) c.s += 1; api.sample(i / R.HZ, field); }
  assert.equal(api.beginScrub(false), true);
  const w = api.window();
  for (let n = 0; api.status().scrubPlaying; n++) { assert.ok(n < 1000, "playback reaches the end"); api.tickScrub(1 / 20); }
  assert.equal(api.status().scrubT, w.t1, "playback stops at t1");
  assert.equal(api.togglePlay(), true, "PLAY at the end plays");
  assert.equal(api.status().scrubT, w.t0, "and seeks back to t0");
  api.tickScrub(1 / 20);
  assert.ok(api.status().scrubT > w.t0 && api.status().scrubPlaying, "playback advances again");
  assert.equal(api.togglePlay(), false, "PAUSE mid-window does not seek");
  const t = api.status().scrubT;
  assert.equal(api.togglePlay(), true);
  assert.equal(api.status().scrubT, t, "PLAY mid-window resumes in place");
  api.endScrub();
});

test("ending a replay cannot release another owner's audio and pit mapping on the same car", () => {
  const R = boot(), field = cars(1), car = field[0];
  const game = { cars: field, pits: { stopAnim: () => ({ u: 0.5 }) } };
  const first = R.create(game), second = R.create(game);
  for (const api of [first, second]) {
    car.retired = true; car.pitState = "box";
    api.sample(0, field);
    car.retired = false; car.pitState = "none";
    api.sample(1, field);
    assert.equal(api.beginScrub(false), true);
  }
  second.apply(0);
  assert.equal(R.audioRetired(car), true);
  first.apply(1);
  assert.equal(R.audioRetired(car), false);
  second.apply(0);
  first.endScrub();
  assert.equal(R.audioRetired(car), true);
  assert.equal(R.boxU(car), 0.5);
  second.endScrub();
  assert.equal(R.audioRetired(car), false);
  assert.equal(R.boxU(car), -1);
});

// #12888: owner.valid() walked the whole grid per lookup, and rivals audio and pit
// boxes ask per car per frame while a replay scrubs (O(N²)). One walk per scrub tick.
test("a scrub tick walks the field once however many per-car audio and pit lookups follow (#12888)", () => {
  let walks = 0;
  class CountingCars extends Array {
    every(...args) { walks++; return super.every(...args); }
  }
  const R = boot(), field = CountingCars.from(cars(22));
  const game = { cars: field, pits: { stopAnim: () => ({ u: 0.5 }) } };
  const api = R.create(game);
  for (let k = 0; k < 4; k++) api.sample(k / 4, field);
  assert.equal(api.beginScrub(false), true);
  api.apply(0);
  for (const playing of [true, false]) {
    if (api.status().scrubPlaying !== playing) api.togglePlay();
    for (let frame = 0; frame < 3; frame++) {
      walks = 0;
      api.tickScrub(1 / 60);
      for (const c of field) { R.audioRetired(c); R.boxU(c); }
      assert.ok(walks <= 1, `${playing ? "playing" : "paused"} frame ${frame}: ${walks} field walks`);
    }
  }
  // The cache still sees a replaced field: the next lookup re-walks and the scrub ends.
  const old = field[0];
  game.cars = CountingCars.from(cars(22));
  walks = 0;
  assert.equal(R.audioRetired(old), false, "a replaced field drops the replay mapping");
  assert.ok(walks <= 1, `a replaced field re-walks once: ${walks}`);
  assert.equal(api.tickScrub(1 / 60), true);
  api.apply(0);
  assert.equal(api.isScrubbing(), false, "a scrub over replaced cars ends");
});

test("an in-place swap of a scrubbed car drops its mapping on the next lookup without a field walk (#12888)", () => {
  let walks = 0;
  class CountingCars extends Array {
    every(...args) { walks++; return super.every(...args); }
  }
  const R = boot(), field = CountingCars.from(cars(3));
  const api = R.create({ cars: field, pits: { stopAnim: () => ({ u: 0.5 }) } });
  field[1].retired = true;
  api.sample(0, field); api.sample(1, field);
  assert.equal(api.beginScrub(false), true);
  api.apply(0);
  const old = field[1];
  old.retired = false;
  assert.equal(R.audioRetired(old), true, "the replay row answers while the car holds its slot");
  walks = 0;
  field[1] = cars(1)[0];
  assert.equal(R.audioRetired(old), false, "the swapped car falls back to its live state");
  assert.equal(walks, 0, "the slot check, not a walk, caught it");
  assert.equal(api.apply(0), false, "the next seek ends the scrub");
});

test("Instant Replay plays from the queued slider position at both slow speeds and restores the live pose", () => {
  const { R, els, frames } = replayDockFixture(), field = cars(1), car = field[0];
  let cuts = 0;
  const api = R.create({ cars: field, player: car, paused: true, raceT: 4, snapGameCam() { cuts++; } });
  car.speed = 60;
  for (let i = 0; i <= 4 * R.HZ; i++) {
    car.s = car.px = 60 * i / R.HZ;
    api.onTick(i / R.HZ, field, "race");
  }
  assert.ok(api.beginScrub());
  const play = els["pm-replay-play"], rate = els["pm-replay-rate"];
  rate.onclick();
  els["pm-replay-scrub"].oninput({ target: { value: "500" } });
  play.onclick();
  assert.equal(car.px, 120, "PLAY commits the pending seek before advancing");
  const afterSeek = cuts;
  api.tickScrub(0.2);
  frames.shift()();
  assert.equal(car.px, 123, "quarter speed advances 3 m in 0.2 seconds");
  assert.equal(api.status().scrubT, 2.05);
  assert.equal(cuts, afterSeek, "no late seek or cut during continuous motion");
  play.onclick();
  rate.onclick();
  api.tickScrub(0.2);
  assert.equal(car.px, 123, "changing speed cannot resume paused playback");
  play.onclick();
  api.tickScrub(0.2);
  assert.equal(car.px, 129, "half speed advances 6 m from the paused pose");
  assert.equal(api.endScrub(), true);
  assert.equal(car.px, 240, "the live car returns on exit");
  assert.equal(api.isScrubbing(), false);
});
