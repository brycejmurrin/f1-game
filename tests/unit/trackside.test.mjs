/* trackside.test.mjs — fixed corner cameras + pick hysteresis. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";




function load(extra = {}) {
  const Tracks = {
    sample(track, s, out) {
      out.p[0] = 0; out.p[1] = 2; out.p[2] = s;
      out.t[0] = 0; out.t[1] = 0; out.t[2] = 1;
      out.r[0] = 1; out.r[1] = 0; out.r[2] = 0;
      out.hw = 7;
      return out;
    },
  };
  const FlybySeq = {
    cornerS(track) {
      track._fbCorners = [{ f: 0.1 }, { f: 0.4 }, { f: 0.7 }];
      return track._fbCorners[0].f * track.total;
    },
    cornerSide: (track, n) => (n % 2 ? 1 : -1),
    clearEye: (t, e) => e,
  };
  const CamAvoid = { freeEye: (t, e) => e };
  const ctx = { Tracks, FlybySeq, CamAvoid, Log: { info() {} }, ...extra };
  vm.runInNewContext(
    fs.readFileSync(path.join(ROOT, "js/track/core/space.js"), "utf8").replace(/^const\b/gm, "var") + "\n" +
    fs.readFileSync(path.join(ROOT, "js/camera/trackside.js"), "utf8") + "\nthis.exported = TracksideCams;",
    ctx, { filename: absSrc("js/camera/trackside.js") });
  vm.runInNewContext(
    fs.readFileSync(path.join(ROOT, "js/camera/fov-fit.js"), "utf8") + "\nthis.fovFit = CamFovFit;", ctx, { filename: absSrc("js/camera/fov-fit.js") });
  return { ...ctx.exported, fitFovY: ctx.fovFit.fitFovY };
}

test("build places one cam per measured corner outside the half-width", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  const cams = TS.build(track);
  assert.equal(cams.length, 3);
  assert.ok(cams[0].eye[0] > 7, "outside to +right when cornerSide is +1");
  assert.ok(cams[0].eye[1] > 2, "raised above the road");
  assert.equal(track._tsCams, cams, "cached on the track");
});

test("pick advances as the car passes each cam, with hysteresis", () => {
  const TS = load();
  const cams = [
    { s: 100, eye: [0, 0, 0] },
    { s: 400, eye: [0, 0, 0] },
    { s: 700, eye: [0, 0, 0] },
  ];
  assert.equal(TS.pick(cams, 150, 1000, 0), 0, "just past first → still first");
  assert.equal(TS.pick(cams, 430, 1000, 0), 1, "well past second → second");
  // Near the switch with prev=0: stay on 0 until HYST_M past the new cam.
  assert.equal(TS.pick(cams, 405, 1000, 0), 0, "hysteresis holds the previous index");
  assert.equal(TS.pick(cams, 400 + TS.HYST_M + 1, 1000, 0), 1);
});

test("pose tightens the lens when the car is far and opens it when the car is close", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  // pose() returns a pooled bag — snapshot scalars before the next call.
  const nearFov = TS.pose(track, 100, 0, { carPos: [0, 100] }).fov;
  track._tsIdx = 0;
  const farFov = TS.pose(track, 280, 0, { carPos: [0, 280] }).fov;
  assert.ok(nearFov > farFov, `close shot should be wider (${nearFov} vs ${farFov})`);
  assert.ok(farFov <= 22, `a distant car should be on the long lens, got ${farFov}`);
  assert.ok(nearFov <= 50 && farFov >= 18, "fov stays inside the clamp");
});

test("far-subject trackside long lens survives final landscape FOV fitting", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  const shot = TS.pose(track, 280, 0, { carPos: [0, 280] });
  assert.equal(shot.fov, 18, "far subject reaches the authored telephoto clamp");
  const authored = shot.fov * Math.PI / 180;
  assert.equal(TS.fitFovY(authored, 16 / 9, { cine: false }), authored,
    "normal TRACKSIDE must retain the long lens after the gameplay aspect fit");
});

test("pose aims at the subject car when carPos is supplied", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  const p = TS.pose(track, 160, 0, { carPos: [3, 160] });
  assert.ok(p);
  assert.equal(p.tgt[0], 3);
  assert.equal(p.tgt[2], 160);
  assert.equal(p.count, 3);
});

test("pose reuses one bag across calls (per-frame alloc gone)", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  const a = TS.pose(track, 100, 0, { carPos: [0, 100] });
  const b = TS.pose(track, 280, 0, { carPos: [0, 280] });
  assert.equal(a, b, "the same pose object is reused");
  assert.equal(a.eye, b.eye);
  assert.equal(a.tgt, b.tgt);
});

test("trackside snap selects the seek destination without inheriting hysteresis", () => {
  const TS = load(), track = { total: 1000 };
  for (const previous of [0, 2]) {
    track._tsIdx = previous;
    assert.equal(TS.pose(track, 405, 0, { carPos: [0, 405] }).index, previous,
      "continuous playback retains its hysteresis");
    const shot = TS.pose(track, 405, 0, { carPos: [0, 405], snap: true });
    assert.equal(shot.index, 1, "forward and backward seeks use the destination camera");
    assert.equal(shot.eye[2], 400);
    assert.equal(shot.cut, true);
    assert.equal(TS.pose(track, 405, 0, { snap: true }).cut, false, "repeated paused snaps stay put");
  }
  assert.equal(TS.pose(track, 1105, 0, { snap: true }).index, 0, "seek also wraps the lap");
});

test("CAM_MODES still loads and saves trackside as camera 14", () => {
  const win = {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8"), vm.createContext({ window: win }),
    { filename: absSrc("js/camera/mode-switch.js") });
  const { CAM_MODES, fromSaved, toSaved } = win.CamModes;
  assert.equal(CAM_MODES[fromSaved(14)].id, "trackside");
  assert.equal(toSaved(CAM_MODES.findIndex(mode => mode.id === "trackside")), 14);
});

test("reset forgets the held cam so a restart does not keep the old one", () => {
  const TS = load();
  const track = { total: 1000, id: "test" };
  TS.pose(track, 950, 0, { snap: true });
  const old = track._tsIdx;
  assert.ok(old > 0, "late in the lap holds a later cam");
  TS.reset(track);
  assert.equal(track._tsIdx, 0);
  assert.equal(TS.status(track).index, 0);
  assert.doesNotThrow(() => TS.reset(null));
});


test("Trackside replaces a distant previous-lap camera with nearby subject coverage", () => {
  const TS = load(), track = { total: 5000 };
  const shot = TS.pose(track, 150, 0, { carPos: [0, 150], snap: true });
  assert.equal(shot.tgt[2], 150);
  assert.ok(Math.hypot(...shot.eye.map((v, i) => v - shot.tgt[i])) < 30);
  assert.equal(track._tsFallback, true);
});

test("Trackside rejects blocked sight lines and caches visibility while the subject stays put", () => {
  let casts = 0, clear = false;
  const TS = load({ FlybySight: { transmit: () => { casts++; return { Tdrawn: clear ? 1 : 0 }; } } });
  const track = { total: 1000 };
  TS.pose(track, 160, 0, { carPos: [0, 160] });
  assert.equal(track._tsFallback, true);
  for (let i = 0; i < 60; i++) TS.pose(track, 160, 0, { carPos: [0, 160] });
  assert.equal(casts, 1, "paused frames do not raycast repeatedly");
  clear = true;
  const shot = TS.pose(track, 170, 0, { carPos: [0, 170] });
  assert.equal(casts, 2); assert.equal(track._tsFallback, false); assert.equal(shot.cut, true);
  assert.equal(shot.eye[2], 100, "clear fixed camera is restored");
});

test("the sight test fills one pooled result over many samples (#15232)", () => {
  const outs = [];
  const TS = load({ FlybySight: { transmit: (_t, _e, _p, _skip, out) => { outs.push(out); out.Tdrawn = 1; return out; } } });
  const track = { total: 5000 };
  for (let z = 500; z <= 600; z += 5) TS.pose(track, z, 0, { carPos: [0, z] });
  assert.ok(outs.length >= 20, `${outs.length} samples`);
  assert.ok(outs[0] && typeof outs[0] === "object");
  assert.equal(new Set(outs).size, 1, "one result object, not one per sample");
});

test("sight hysteresis: a flickering ray (0.2 / 0.9 every 5 m) cuts at most once over 100 m (#9432)", () => {
  let n = 0;
  const TS = load({ FlybySight: { transmit: () => ({ Tdrawn: n++ % 2 ? 0.9 : 0.2 }) } });
  const track = { total: 5000 };
  let cuts = 0;
  for (let z = 500; z <= 600; z += 5) if (TS.pose(track, z, 0, { carPos: [0, z] }).cut) cuts++;
  assert.ok(cuts <= 1, "cuts=" + cuts);
});

test("sight hysteresis: leaving the road shot needs Tdrawn above 0.6, not just 0.35", () => {
  let T = 0.1;
  const TS = load({ FlybySight: { transmit: () => ({ Tdrawn: T }) } });
  const track = { total: 5000 };
  TS.pose(track, 500, 0, { carPos: [0, 500] });
  assert.equal(track._tsFallback, true);
  T = 0.5;
  TS.pose(track, 505, 0, { carPos: [0, 505] });
  assert.equal(track._tsFallback, true, "0.5 is inside the band");
  T = 0.7;
  TS.pose(track, 510, 0, { carPos: [0, 510] });
  assert.equal(track._tsFallback, false);
});

test("no synchronous sight-scene build on the first pose; the test runs once the slices finish (#9433)", () => {
  let steps = 0, tested = [], drained = false;
  const FlybySight = {
    sceneOf() { drained = true; },
    *sceneSteps(track) { for (let i = 0; i < 3; i++) { steps++; yield; } track._fsScene = { built: true }; return track._fsScene; },
    transmit(track) { tested.push(!!track._fsScene); return { Tdrawn: 0 }; },
  };
  const TS = load({ FlybySight });
  const track = { total: 5000 };
  const shot = TS.pose(track, 500, 0, { carPos: [0, 500] });
  assert.equal(track._fsScene, undefined, "no scene on the first frame");
  assert.equal(drained, false);
  assert.deepEqual(tested, [], "no ray on an unbuilt scene");
  assert.equal(track._tsFallback, false, "sight treated as clear meanwhile");
  assert.ok(shot);
  for (let z = 505; z <= 530 && !track._fsScene; z += 5) TS.pose(track, z, 0, { carPos: [0, z] });
  assert.ok(track._fsScene, "slices finished");
  assert.ok(tested.length >= 1 && tested.every(Boolean), "the sight test runs on the built scene");
  assert.equal(track._tsFallback, true);
});

test("a slice build survives reset(); a scene built elsewhere re-tests at once (#9433)", () => {
  let steps = 0, T = 1;
  const FlybySight = {
    *sceneSteps(track) { for (;;) { steps++; yield; } },
    transmit: () => ({ Tdrawn: T }),
  };
  const TS = load({ FlybySight });
  const track = { total: 5000 };
  TS.pose(track, 500, 0, { carPos: [0, 500] });
  const gen = track._tsBuild;
  TS.reset(track);
  TS.pose(track, 500, 0, { carPos: [0, 500] });
  assert.equal(track._tsBuild, gen, "reset keeps the in-flight build");
  assert.equal(steps, 2);
  T = 0;
  track._fsScene = { boxes: [] };                    // FlybySeq built it meanwhile
  TS.pose(track, 500, 0, { carPos: [0, 500] });
  assert.equal(track._tsBuild, null);
  assert.equal(track._tsFallback, true, "the ray ran on the same pose");
});
