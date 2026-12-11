/* carOrbit must report the car it framed, not the index it was asked for (#2976). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

function loadCam(G, extra = {}) {
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] };
  const ctx = vm.createContext({
    CamModes: { CAM_MODES: [{ id: "chase" }] },
    Tracks: {
      sample(track, s, out) {
        out.p[0] = 0; out.p[1] = 2; out.p[2] = s;
        out.t[0] = 0; out.t[1] = 0; out.t[2] = 1;
        out.r[0] = 1; out.r[1] = 0; out.r[2] = 0;
        return out;
      },
    },
    Object, Math, Number, Array, isFinite,
    ...extra,
  });
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/agent-race.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/agent/agent-race.js") });
  vm.runInContext(fs.readFileSync(new URL("../../js/agent/apex-cam.js", import.meta.url), "utf8"), ctx);
  return vm.runInContext("ApexCam", ctx).hooks(G, {
    smp, smp2: { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] },
    camVantage: () => ({ eye: [0, 0, 0], tgt: [0, 0, 0], fov: 55 }),
    setCamMode() {},
    snapGameCam() {},
    stepArgs: (dt, n) => [dt || 1 / 60, n || 1],
  });
}

function grid() {
  const player = { s: 100, x: 0, px: 1, pz: 100, speed: 40, human: true, isPlayer: true, head: 0 };
  const ai = { s: 250, x: 2, speed: 35, human: false, isPlayer: false };
  const cars = [player, ai];
  return {
    track: { total: 1000 },
    cars,
    player,
    dbgCam: null,
  };
}

test("carOrbit(1) frames the AI and echoes carIdx 1 (no fallback)", () => {
  const G = grid();
  const api = loadCam(G);
  const res = api.carOrbit(1, 180, 14, 30, 1.0);
  assert.ok(res);
  assert.equal(res.carIdx, 1);
  assert.equal(res.fallback, undefined);
  // AI has no px — look-at XZ from Frenet: x=2 → world x = 2, z = s = 250
  assert.ok(Math.abs(res.target[0] - 2) < 1e-9);
  assert.ok(Math.abs(res.target[2] - 250) < 1e-9);
});

test("view() and previewCam() return copies; mutating them does not move dbgCam", () => {
  const G = grid();
  G.track.n = 100;
  const api = loadCam(G);
  const v = api.view({ eye: [1, 2, 3], target: [4, 5, 6] });
  v.eye[0] = 99;
  assert.equal(G.dbgCam.eye[0], 1);
  G.dbgCam = null;
  const p = api.previewCam("chase", 0.1, 0, 50);
  assert.ok(p);
  const ex = G.dbgCam.eye[0];
  p.eye[0] = 88;
  assert.equal(G.dbgCam.eye[0], ex);
});

test("carOrbit(99) falls back to the player and sets fallback: true", () => {
  const G = grid();
  const api = loadCam(G);
  const res = api.carOrbit(99, 180, 14, 25, 1.0);
  assert.ok(res);
  assert.equal(res.carIdx, 0);
  assert.equal(res.fallback, true);
  assert.ok(Math.abs(res.target[0] - 1) < 1e-9);
  assert.ok(Math.abs(res.target[2] - 100) < 1e-9);
});

test("carOrbit(0) means the player; carIdx is the player's index without a false fallback", () => {
  const G = grid();
  const api = loadCam(G);
  const res = api.carOrbit(0, 180, 14, 25, 1.0);
  assert.ok(res);
  assert.equal(res.carIdx, 0);
  assert.equal(res.fallback, undefined);
});

test("carOrbit(0) when the player is not cars[0] still reports the player index, no fallback", () => {
  const ai = { s: 50, x: 0, speed: 30, human: false, isPlayer: false };
  const player = { s: 100, x: 0, px: 1, pz: 100, speed: 40, human: true, isPlayer: true, head: 0 };
  const G = { track: { total: 1000 }, cars: [ai, player], player, dbgCam: null };
  const api = loadCam(G);
  const res = api.carOrbit(0, 180, 14, 25, 1.0);
  assert.ok(res);
  assert.equal(res.carIdx, 1);
  assert.equal(res.fallback, undefined);
  assert.ok(Math.abs(res.target[0] - 1) < 1e-9);
});

test("camera hooks refuse a non-finite lap fraction and leave G.dbgCam untouched (#10525 row 4)", () => {
  const G = grid();
  const cam = loadCam(G);
  const kept = { eye: [1, 2, 3], target: [4, 5, 6], fov: 60, far: 6000 };
  G.dbgCam = kept;
  const calls = [
    () => cam.orbit(undefined), () => cam.orbit(NaN), () => cam.orbit("x"), () => cam.orbit(Infinity), () => cam.orbit(null),
    () => cam.eyeAt(undefined), () => cam.eyeAt(NaN),
    () => cam.dolly(undefined), () => cam.dolly(NaN),
    () => cam.roadside(undefined), () => cam.roadside(NaN),
    () => cam.view({ s: NaN, side: 1 }),
  ];
  for (const c of calls) {
    const r = c();
    assert.equal(r.ok, false, String(c));
    assert.equal(r.error, "bad_argument");
    assert.equal(G.dbgCam, kept, "G.dbgCam must be the same object");
  }
  assert.equal(cam.orbit(0.25).eye.length, 3);   // a valid call still works
});

test("api hooks never use `this`: destructured viewState / setPhysics run with no receiver (#10525 row 12)", () => {
  const ctx = vm.createContext({
    CamModes: { CAM_MODES: [{ id: "chase" }] }, LightTune: { TUNE_DEFS: [], LT: {} }, AgentView: { create: () => ({}) }, Input: {},
  });
  ctx.window = ctx;
  for (const f of ["physics/consts.js", "agent/apex-net.js", "agent/agent-race.js", "agent/apex-cam.js", "agent/apex-track.js", "agent/apex-lobby.js", "agent/apex.js"])
    vm.runInContext(fs.readFileSync(new URL("../../js/" + f, import.meta.url), "utf8"), ctx, { filename: absSrc("js/" + f) });
  const api = vm.runInContext("ApexApi", ctx).create(Object.assign(grid(), { camMode: 0, camEye: [0, 0, 0], camTgt: [0, 0, 1], camFov: 60, camRoll: 0, skyViewOverride: null }));
  const { viewState, setPhysics } = api;
  assert.doesNotThrow(() => viewState());
  assert.doesNotThrow(() => setPhysics());
});

test("previewCam() refuses a non-finite frac/speed/lat and leaves dbgCam unchanged (#10714)", () => {
  const G = grid();
  const api = loadCam(G);
  const keep = { eye: [1, 2, 3], target: [4, 5, 6], fov: 50, far: 6000 };
  G.dbgCam = keep;
  for (const args of [["chase", NaN], ["chase", "x"], ["chase", null], ["chase", 0.2, NaN], ["chase", 0.2, 60, Infinity]]) {
    const r = api.previewCam(...args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.error, "bad_argument");
    assert.equal(G.dbgCam, keep, "dbgCam was replaced for " + JSON.stringify(args));
  }
  assert.ok(api.previewCam("chase", 0.2).eye, "a finite frac still previews");
});

/* Detached view / orbit / roadside with clear:true: self-calls go through a closure, not `this` (#10594). */
const detGrid = () => {
  const player = { s: 100, x: 0, px: 1, pz: 100, speed: 40, human: true, isPlayer: true, head: 0 };
  return { track: { total: 1000, n: 100 }, cars: [player], player, dbgCam: null };
};

function detachedCalls(cam) {
  const { view, orbit, roadside } = cam;
  return {
    view: () => view({ s: 0.3, side: "L", clear: true }),
    orbit: () => orbit(0.25, 35, 18, 30, 1.5, { clear: true }),
    roadside: () => roadside(0.4, 1, 10, 2.5, { clear: true }),
  };
}

test("detached view / orbit / roadside with clear:true return a shot (no flyby world loaded)", () => {
  const G = detGrid();
  for (const [name, call] of Object.entries(detachedCalls(loadCam(G)))) {
    G.dbgCam = null;
    let r;
    assert.doesNotThrow(() => { r = call(); }, name);
    assert.ok(r && Array.isArray(r.eye) && r.eye.length === 3, name + " returns an eye");
    assert.equal(r.clear.T, null, name);
    assert.equal(r.clear.tries, 1, name);
    assert.ok(G.dbgCam, name + " placed the free cam");
  }
});

test("detached view / orbit / roadside with clear:true walk every try when each is blocked", () => {
  const G = detGrid();
  const flyby = {
    FlybySeq: {},
    FlybyClear: { insideProp: () => false },
    FlybySight: { transmit: () => ({ T: 0.2 }) },   // always blocked: every try runs, then the best is re-placed
  };
  for (const [name, call] of Object.entries(detachedCalls(loadCam(G, flyby)))) {
    let r;
    assert.doesNotThrow(() => { r = call(); }, name);
    assert.ok(r && r.eye.length === 3, name);
    assert.equal(r.clear.blocked, true, name);
    assert.ok(r.clear.tries > 1, name + " tried more than one placement");
  }
});

test("detached garageStep reaches garageAero without a receiver", () => {
  const G = Object.assign(detGrid(), {
    setupPreviewOn: true,
    setupCam: { xOn: 0, aeroX: 0, stepSetupAero() {} },
  });
  const { garageStep } = loadCam(G);
  assert.doesNotThrow(() => garageStep(1 / 60, 1));
});
