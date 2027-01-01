/* parc-ferme.test.mjs — parc fermé beat (js/race/parc-ferme.js, #4069 slice 3).
 * Park subject / anchor, orbit vs frozen path, timer + SKIP, host caption.
 * Run: node --test tests/unit/parc-ferme.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

function boot(perfTier = 0, motion = "on", globals = {}) {
  const sb = {
    Math, console, Object, Array, Number, String, JSON,
    isFinite, parseFloat, parseInt,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
    PerfGov: { tier: () => perfTier },
    document: undefined,
    TitleFx: { mode: () => motion },
    ...globals,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js",
    "js/garage/scene-prims.js", "js/garage/crew-draw.js", "js/garage/crew-motion.js", "js/garage/scene-crew.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  vm.runInContext(src("js/camera/results-cam.js"), ctx, { filename: absSrc("js/camera/results-cam.js") });
  vm.runInContext(src("js/race/parc-ferme.js"), ctx, { filename: absSrc("js/race/parc-ferme.js") });
  return vm.runInContext("ParcFerme", ctx);
}

function car(extra = {}) {
  return {
    s: 100, x: 0, px: 10, py: 1, pz: -4, head: 0, speed: 0,
    finPos: 1, retired: false, human: true, isPlayer: true,
    ...extra,
  };
}

test("parkPose is finite; pitSubject prefers player then P1", () => {
  const PF = boot();
  const pose = PF.parkPose(2, 1, -3, Math.PI / 3);
  assert.ok(pose.eye.every(Number.isFinite));
  assert.ok(pose.target.every(Number.isFinite));
  assert.ok(pose.fov > 0);

  const player = car({ finPos: 5 });
  const p1 = car({ finPos: 1, px: 0, human: false, isPlayer: false });
  const G = { player, cars: [player, p1] };
  assert.equal(PF.pitSubject(G), player);
  assert.equal(PF.pitSubject({ cars: [p1], player: null }), p1);
  assert.equal(PF.pitSubject(G, p1), p1, "explicit hint wins");
});

test("pitSubject: a retired player is skipped and the winner is framed (#15420)", () => {
  const PF = boot();
  const rival = (finPos) => car({ finPos, human: false, isPlayer: false });
  const player = car({ finPos: 4, retired: true });
  const third = rival(3), winner = rival(1), second = rival(2);
  assert.equal(PF.pitSubject({ player, cars: [player, third, winner, second] }), winner);
});

test("frozenPath: mobile and PerfGov tier >= 2", () => {
  const PF0 = boot(0);
  assert.equal(PF0.frozenPath({ gfx: { isMobile: false } }), false);
  assert.equal(PF0.frozenPath({ gfx: { isMobile: true } }), true);
  const PF2 = boot(2);
  assert.equal(PF2.frozenPath({ gfx: { isMobile: false } }), true);
});

test("create: start → live orbit → timer ends; SKIP ends early", () => {
  const PF = boot();
  const player = car();
  const G = { player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: null };
  const api = PF.create(G);
  assert.equal(api.start(), true);
  assert.equal(api.live(), true);
  assert.equal(api.status().phase, "parcFerme");
  assert.equal(api.status().frozen, false);
  assert.ok(G.dbgCam && G.dbgCam._parcFerme);
  assert.ok(G.dbgCam.eye.every(Number.isFinite));

  const eye0 = G.dbgCam.eye.slice();
  for (let i = 0; i < 40; i++) api.tick(1 / 30);
  assert.equal(api.live(), true);
  assert.ok(api.status().age > 1);
  // Orbit moved the eye (not a frozen still).
  assert.ok(
    Math.hypot(G.dbgCam.eye[0] - eye0[0], G.dbgCam.eye[2] - eye0[2]) > 0.01,
    "live path orbits the park anchor",
  );

  // Fresh beat: SKIP
  api.reset();
  G.dbgCam = null;
  api.start();
  assert.equal(api.skip(), true);
  assert.equal(api.live(), false);
  assert.equal(api.status().phase, "done");
  assert.equal(G.dbgCam, null, "live path clears parc cam on skip");
});

for (const hz of [30, 60, 120]) {
  test(`live orbit follows jittered ${hz} Hz frames for eight seconds`, () => {
    const G = { player: car(), dbgCam: null };
    const api = boot().create(G);
    api.start();
    let elapsed = 0, moves = 0, previousX = G.dbgCam.eye[0];
    const start = Math.atan2(previousX - G.player.px, G.dbgCam.eye[2] - G.player.pz);
    for (let i = 0; i < 8 * hz + 1; i++) {
      const dt = 1 / hz + (i % 2 ? 0.001 : -0.001);
      elapsed += dt;
      assert.equal(api.tick(dt), elapsed < 8, "ends on the first frame at or past 8 s");
      if (elapsed >= 8) break;
      const [x, , z] = G.dbgCam.eye;
      if (x !== previousX) moves++;
      previousX = x;
      if (i === hz - 1) assert.ok(moves >= 29, `${moves} camera moves in the first second`);
      if (i >= hz - 1) {
        const angle = Math.atan2(x - G.player.px, z - G.player.pz);
        assert.ok(Math.abs(angle - start - elapsed * 2 * Math.PI / 22) < 1e-9, "22 s orbit period");
      }
    }
    assert.equal(api.live(), false);
  });
}

test("create: timer reaches PARC_S; frozen path keeps a static pose", () => {
  const PF = boot(2);
  const player = car();
  const G = { player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: null };
  const api = PF.create(G);
  api.start();
  assert.equal(api.status().frozen, true);
  const eye0 = G.dbgCam.eye.slice();
  for (let i = 0; i < 20; i++) api.tick(1 / 30);
  assert.deepEqual(G.dbgCam.eye, eye0, "frozen path does not orbit");

  // Drive past PARC_S
  for (let i = 0; i < 300; i++) api.tick(1 / 30);
  assert.equal(api.live(), false);
  assert.equal(api.status().phase, "done");
  // Frozen end keeps the still for the next beat.
  assert.ok(G.dbgCam && G.dbgCam._parcFerme);
});

// Mutation hunt 2026-11-20: PARC_S 8→3 survived a 10 s drive-past. Pin the wall clock.
test("parc fermé wall timer is 8 seconds", () => {
  const PF = boot(0);
  const player = car();
  const G = { player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: null };
  const api = PF.create(G);
  assert.equal(api.start(), true);
  assert.equal(api.status().remaining, 8, "fresh beat has 8 s on the wall");
  api.tick(1);
  assert.ok(Math.abs(api.status().remaining - 7) < 1e-9);
  // Still live just before 8 s; done once the wall elapses.
  for (let i = 0; i < Math.round(6.9 * 30); i++) api.tick(1 / 30);
  assert.equal(api.live(), true, "still inspecting at ~7.9 s");
  assert.ok(api.status().remaining > 0 && api.status().remaining < 0.2);
  for (let i = 0; i < 12; i++) api.tick(1 / 30);
  assert.equal(api.live(), false);
  assert.equal(api.status().phase, "done");
  assert.equal(api.status().remaining, 0);
});

test("parkAnchor falls back to car world pose without a track", () => {
  const PF = boot();
  const c = car({ px: 7, py: 2, pz: 9 });
  const a = PF.parkAnchor({ track: null }, c);
  // Field asserts: the returned object is minted inside the VM (cross-realm).
  assert.equal(a.x, 7);
  assert.equal(a.y, 2);
  assert.equal(a.z, 9);
  assert.equal(a.car, c);
});

test("ensureHost registers #ceremony-parc with TopModal.wireLayer", () => {
  const wired = [];
  class El {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), id: "", hidden: true, children: [], attrs: {}, style: { cssText: "" } });
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    appendChild(c) { this.children.push(c); return c; }
  }
  const body = new El("body");
  const document = {
    body,
    getElementById: () => null,
    createElement: (t) => new El(t),
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, isFinite, parseFloat, parseInt,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } },
    PerfGov: { tier: () => 0 },
    document,
    Dom: { skipButton: () => { const b = new El("button"); b.id = "ceremony-parc-skip"; return b; } },
    TopModal: { wireLayer: (el) => wired.push(el.id) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js",
    "js/garage/scene-prims.js", "js/garage/crew-draw.js", "js/garage/crew-motion.js", "js/garage/scene-crew.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  vm.runInContext(src("js/camera/results-cam.js"), ctx, { filename: absSrc("js/camera/results-cam.js") });
  vm.runInContext(src("js/race/parc-ferme.js"), ctx, { filename: absSrc("js/race/parc-ferme.js") });
  const PF = vm.runInContext("ParcFerme", ctx);
  const player = car();
  const api = PF.create({ player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: null });
  api.start();
  assert.deepEqual(wired, ["ceremony-parc"]);
  api.ensureHost();
  assert.deepEqual(wired, ["ceremony-parc", "ceremony-parc"], "an existing host is wired idempotently");
});

// #5557, #16215: nothing moves the car to its box before parc fermé, so the anchor is always the car. Tracks: a
// straight road along +x (p = [s, 0, 0], right = +z); the pit window is s 900..1000, box 950.
test("parkAnchor frames the car where it stands, inside the pit window too", () => {
  const sb = { Math, Object, Number, Log: { info() {}, debug() {} }, PerfGov: { tier: () => 0 }, document: undefined,
    Tracks: { sample: (_t, s, o) => { o.p[0] = s; o.p[1] = 0; o.p[2] = 0; o.r[0] = 0; o.r[2] = 1; } },
    PitGeom: { zoneOf: () => ({ sIn: 900, sOut: 1000, sBox: 950 }), inWindow: (z, s) => s >= z.sIn && s <= z.sOut } };
  const ctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js",
    "js/garage/scene-prims.js", "js/garage/crew-draw.js", "js/garage/crew-motion.js", "js/garage/scene-crew.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  vm.runInContext(src("js/race/parc-ferme.js"), ctx, { filename: absSrc("js/race/parc-ferme.js") });
  const PF = vm.runInContext("ParcFerme", ctx);
  const G = { track: { total: 3000 } };
  const mid = PF.parkAnchor(G, car({ s: 2000, x: 3 }));
  assert.equal(mid.x, 2000, "mid-circuit: the orbit is on the car, not 1050 m away at the box");
  assert.equal(mid.z, 3);
  assert.equal(PF.parkAnchor(G, car({ s: 920, x: 3 })).x, 920, "in the pit window: still the car, not the box 30 m away");
});

// #11574 H8: poseNow runs every live frame for the whole PARC_S window; its anchor and the Tracks.sample scratch are pooled.
test("poseNow reuses one pooled anchor and one sample scratch across calls", () => {
  const scratches = [], banks = [];
  const sb = { Math, Object, Number, Log: { info() {}, debug() {} }, PerfGov: { tier: () => 0 }, document: undefined,
    Tracks: { banking(_t, _s, _x, out) { banks.push(out); return out; },
      sample: (_t, s, o) => { scratches.push(o); o.p[0] = s; o.p[1] = 0; o.p[2] = 0; o.r[0] = 0; o.r[2] = 1; } } };
  const ctx = vm.createContext(sb);
  for (const file of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/core/pit.js",
    "js/garage/scene-prims.js", "js/garage/crew-draw.js", "js/garage/crew-motion.js", "js/garage/scene-crew.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  vm.runInContext(src("js/race/parc-ferme.js"), ctx, { filename: absSrc("js/race/parc-ferme.js") });
  const PF = vm.runInContext("ParcFerme", ctx);
  const player = car({ s: 400, x: 2 });
  const api = PF.create({ player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: { total: 3000 } });
  api.start();
  const a0 = api.anchor();
  const p1 = api.poseNow();
  player.s = 420;
  const p2 = api.poseNow();
  assert.ok(p1 && p2, "both calls pose the orbit");
  assert.equal(api.anchor(), a0, "the same anchor object both times");
  assert.equal(a0.x, 420, "filled in place from the latest sample");
  assert.equal(a0.car, player);
  assert.ok(scratches.length >= 2 && scratches.every((o) => o === scratches[0]), "one Tracks.sample scratch");
  assert.ok(banks[0] && banks.every(b => b === banks[0]), "one banking scratch");
  api.reset();
  assert.equal(api.anchor().car, null, "reset drops the car reference");
});

test("the orbit stays on one side of the car for the whole beat, at any road heading", () => {
  for (const heading of [0, 0.7, 1.6, 3, -2.2]) {
    const PF = boot(0, "on", { Tracks: { sample: (_t, s, o) => { o.p[0] = o.p[1] = o.p[2] = 0; o.t[0] = Math.sin(heading); o.t[2] = Math.cos(heading); } } });
    const player = car({ s: 10, x: 0 });
    const G = { player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: { total: 3000 } };
    const api = PF.create(G);
    api.start();
    for (let i = 0; i < 30 * PF.PARC_S - 2; i++) {
      const [x, , z] = G.dbgCam.eye;
      assert.ok(x * Math.cos(heading) - z * Math.sin(heading) > 0, `heading ${heading}, tick ${i}: crossed to the far side`);
      api.tick(1 / 30);
    }
  }
});

test("live tick updates G.dbgCam in place: same object, finite eye, no per-tick pose (#12506 R4)", () => {
  const PF = boot();
  const player = car();
  const G = { player, cars: [player], dbgCam: null, gfx: { isMobile: false }, track: null };
  const api = PF.create(G);
  api.start();
  assert.equal(api.status().frozen, false);
  api.tick(1 / 30);
  const cam = G.dbgCam, eye = cam.eye, eye0 = eye.slice();
  api.tick(1 / 30);
  assert.equal(G.dbgCam, cam, "same dbgCam across ticks");
  assert.equal(G.dbgCam.eye, eye, "same eye array across ticks");
  assert.ok(G.dbgCam.eye.every(Number.isFinite) && G.dbgCam.target.every(Number.isFinite));
  assert.notDeepEqual(G.dbgCam.eye, eye0, "the orbit still moves");
  assert.equal(G.dbgCam._parcFerme, true);
  const out = { eye: [0, 0, 0], target: [0, 0, 0], fov: 0 };
  assert.equal(PF.parkPose(2, 1, -3, 0.5, out), out, "parkPose writes into out");
  assert.equal(JSON.stringify(PF.parkPose(2, 1, -3, 0.5)), JSON.stringify({ eye: out.eye, target: out.target, fov: 52 }), "same pose without out");
});

// Capture the real crew rig's draw stream in the grounded car frame.
function rehearsal(finPos, mobile = false, others = [], { x = 0, yaw = 0, motion = "on" } = {}) {
  const player = car({ x, px: 0, py: 0, pz: 0, finPos, team: { color: [.82,.04,.02], color2: [.12,.12,.14] } });
  let parts;
  const meshes = new Set();
  const gfx = {
    isMobile: mobile,
    createMesh(d) { meshes.add(d); return d; },
    draw(d, m) { assert.ok(meshes.has(d)); parts.push(Array.from(m)); },
    freeMesh(d) { assert.ok(meshes.delete(d)); },
  };
  const G = { player, cars: [player, ...others], gfx };
  const scene = boot(0, motion).create(G);
  scene.start();
  const camera = G.dbgCam;
  const c = Math.cos(yaw), n = Math.sin(yaw);
  const ground = [c,0,-n,0, 0,1,0,0, n,0,c,0, 0,0,0,1];
  function frame(width = 7, subject = player) {
    parts = [];
    camera.drawPark(subject, ground, { hw: width, r: [1, 0, 0] });
    return parts;
  }
  return { frame, scene, meshes };
}

test("parc crew: both flanks keep a support foot and continuous joints through contact and release", () => {
  for (const sign of [1,-1]) {
    const { frame, scene, meshes } = rehearsal(1, false, [car({ px: -sign*4, pz: 0 })]);
    assert.deepEqual(frame(7, car()), []);
    let prev, count;
    for (let f = 0; f < 480; f++) {
      const parts = frame();
      assert.equal(parts.length, 24);
      count ??= meshes.size;
      assert.equal(meshes.size, count);
      assert.ok(parts[0][12]*sign > 1.6);
      for (const start of [0,12]) {
        assert.ok(Math.abs(Math.min(parts[start+4][13],parts[start+9][13])-.08) < .0001);
      }
      for (let i = 0; i < parts.length; i++) {
        const m = parts[i];
        assert.ok(m.every(Number.isFinite));
        assert.ok(Math.abs(Math.hypot(...m.slice(4,7))-1) < .0001);
        if (prev) assert.ok(Math.hypot(...[12,13,14].map(k => m[k]-prev[i][k])) < .055, `jump at ${f} part ${i}`);
      }
      if (f === 88) {
        const [a,b] = sign > 0 ? [parts[11],parts[18]] : [parts[6],parts[23]];
        const wrist = (m,k) => m[k+12]+.30*m[k+4];
        assert.ok(Math.abs(wrist(a,1)-1.66) < .001);
        assert.ok(Math.abs(wrist(a,2)-wrist(b,2)-(-.072)) < .001);
      }
      prev = parts;
      scene.tick(1/60);
    }
    scene.tick(.1);
    assert.equal(meshes.size, 0);
    assert.deepEqual(frame(), []);
  }
});

test("parc crew: suppress obstructed or narrow staging, hold mobile pose and clean up on skip", () => {
  const blocked = rehearsal(2, false, [car({ px: 0, pz: 3 })]);
  assert.deepEqual(blocked.frame(), []);
  assert.equal(blocked.meshes.size, 0);
  assert.deepEqual(rehearsal(2).frame(2.5), []);
  const { frame, scene, meshes } = rehearsal(3, true);
  const pose = frame();
  assert.equal(pose.length, 24);
  scene.tick(.8);
  assert.deepEqual(frame(), pose);
  scene.skip();
  assert.equal(meshes.size, 0);
  assert.deepEqual(frame(), []);
});

test("parc crew: non-podium finish gets a low debrief gesture without a step or high five", () => {
  const { frame, scene, meshes } = rehearsal(7);
  const initial = frame();
  scene.tick(2.6);
  const talk = frame();
  assert.deepEqual(talk[4], initial[4]);
  assert.notDeepEqual(talk[11], initial[11]);
  for (const j of [6,11,18,23]) assert.ok(talk[j][13]+.30*talk[j][5] < 1.4);
  scene.reset();
  assert.equal(meshes.size, 0);
});

test("parc crew: a car facing backwards at the road edge stages its crew on the tarmac side", () => {
  for (const yaw of [0, Math.PI]) {
    const parts = rehearsal(1, false, [], { x: 5, yaw }).frame();
    assert.equal(parts.length, 24);
    assert.ok(parts[0][12] < -1.6, `yaw ${yaw}: crew at ${parts[0][12]}, the wall side is +x`);
  }
});

test("parc crew: REDUCE MOTION holds the pose, and its Off choice animates", () => {
  const moves = motion => {
    const { frame, scene } = rehearsal(1, false, [], { motion });
    const first = JSON.stringify(frame());
    scene.tick(.8);
    return JSON.stringify(frame()) !== first;
  };
  assert.equal(moves("reduce"), false);
  assert.equal(moves("on"), true);
});
