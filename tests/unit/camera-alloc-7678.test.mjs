/* camera-alloc-7678.test.mjs — #7678: no new object per frame in the TV
 * director / photo kit / flyby presentation, the TV rig hold, and a replay ghost
 * drawn at the render-interpolated time instead of the raw per-tick lapTime.
 * (results-cam and photo-cam dbgCam identity pins live in results-cam.test.mjs
 * and photomode-hold.test.mjs, beside their harnesses.)
 * #15232: warm TrackSpline.project() calls with a pooled `out` stay under a byte limit,
 * measured in a child process (this file again, CAMERA_ALLOC_CHILD=1).
 * Run: node --test tests/unit/camera-alloc-7678.test.mjs
 */
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GAME_REL, symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { camModesStub } from "../helpers/camera-modes.mjs";
import { ROOT } from "../helpers/root.mjs";

const CHILD = !!process.env.CAMERA_ALLOC_CHILD, test = CHILD ? () => {} : nodeTest;   // the census child registers no test
const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");
const quiet = { info() {}, debug() {}, warn() {}, enabled() { return false; } };

test("TV director: decideCut's field list is reused frame to frame (player fallback row pooled)", () => {
  const seen = [];
  const Broadcast = {
    SHOTS: ["side", "heli", "chase"], SHOT_MIN_S: 5, SHOT_MAX_S: 14,
    battles(cars) { seen.push(cars); return []; },
    shotFor: (_k, onAir) => (onAir === "side" ? "heli" : "side"),
  };
  const ctx = vm.createContext({ Math, Object, Array, Number, String, JSON, Map, Set, isFinite,
    Log: quiet, Broadcast, CamModes: camModesStub([{ id: "tv" }]) });
  vm.runInContext(src("js/camera/director.js"), ctx, { filename: absSrc("js/camera/director.js") });
  const D = vm.runInContext("Director", ctx);
  const player = { code: "AAA", s: 10, x: 0, speed: 50, prog: 100 };
  // cars: [] → runningList() is empty → the director falls back to the player's row.
  const G = { state: "race", session: "race", track: { total: 1000 }, player, cars: [], camMode: 0,
    camVantage: () => ({ eye: [0, 5, 1], tgt: [0, 0, 0], fov: 50 }) };
  const dir = D.create(G, () => true, () => {}, { mode: false });
  for (let i = 0; i < 9; i++) { player.prog += 50; dir.tick(1); }
  assert.ok(seen.length >= 4, `decideCut consulted the field on ${seen.length} frames`);
  assert.equal(new Set(seen).size, 1, "one pooled list, not a fresh [{ key: player, … }] per frame");
  assert.equal(seen[0][0].key, player);
  assert.equal(seen[0][0].prog, player.prog, "the pooled row is refreshed each frame");
  const cam = G.dbgCam;
  assert.ok(cam, "the director owns the picture");
  dir.tick(1);
  assert.equal(G.dbgCam, cam, "the published dbgCam is the same pooled object");
});

test("ghost draws at the render-interpolated lap time, not the raw sim tick", () => {
  const ctx = vm.createContext({ Math, renderAlpha: 1, PHYS_DT: 1 / 60 });
  vm.runInContext(symbolSource("function ghostDrawTime("), ctx, { filename: absSrc(GAME_REL) });
  const car = { lapTime: 10 };
  const at = (a) => { ctx.renderAlpha = a; return vm.runInContext("ghostDrawTime", ctx)(car); };
  assert.equal(at(1), 10, "alpha 1: the body is drawn at the current tick");
  assert.ok(Math.abs(at(0) - (10 - 1 / 60)) < 1e-12, "alpha 0: one tick back, where the body is drawn");
  assert.ok(Math.abs(at(0.5) - (10 - 0.5 / 60)) < 1e-12, "between ticks the ghost glides with the body");
  car.lapTime = 0.004;
  assert.equal(at(0), 0, "never before the lap start");
});

test("TV + the director's dbgCam holds the drawn pose instead of solving a discarded player rig", () => {
  const ctx = vm.createContext({ camEye: [1, 2, 3], camTgt: [4, 5, 6], camFov: 61, camFovBoost: 2,
    _tvHold: { eye: [0, 0, 0], tgt: [0, 0, 0], fov: 0, fovBoost: 0, cut: false } });
  vm.runInContext(symbolSource("function tvHold("), ctx, { filename: absSrc(GAME_REL) });
  const tvHold = vm.runInContext("tvHold", ctx);
  const a = tvHold();
  assert.deepEqual([...a.eye, ...a.tgt, a.fov, a.fovBoost, a.cut], [1, 2, 3, 4, 5, 6, 61, 2, false]);
  ctx.camEye[0] = 9;
  assert.equal(tvHold(), a, "pooled");
  assert.equal(a.eye[0], 9);
  assert.notEqual(a.eye, ctx.camEye, "a copy: shake/buzz write eyeT in place and must not move camEye");
});

test("PhotoKit.applyDof reuses the cam's dof object", () => {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Float64Array, isFinite, Log: quiet });
  vm.runInContext(src("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(src("js/camera/photo-looks.js"), ctx, { filename: absSrc("js/camera/photo-looks.js") });
  vm.runInContext(src("js/camera/photo-kit.js"), ctx, { filename: absSrc("js/camera/photo-kit.js") });
  const PK = vm.runInContext("PhotoKit", ctx);
  const cam = {};
  PK.applyDof(cam, 0.4, 0.5, null);
  const d = cam.dof;
  cam.dof = null;   // photo-cam clears it each frame
  PK.applyDof(cam, 0.6, 0.2, null);
  assert.equal(cam.dof, d, "same object");
  assert.deepEqual({ ...cam.dof }, { focus: 0.6, blur: 0.2 });
});

test("flyby syncPresentation writes data-sectors only when the shown value changes", () => {
  const fb = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
  const start = fb.indexOf("  let _loadingEl = null");
  const end = fb.indexOf("  function squeeze(");
  assert.ok(start > 0 && end > start);
  let writes = 0;
  const ds = { phase: "run" };
  const el = { isConnected: true, dataset: new Proxy(ds, { set(t, k, v) { if (k === "sectors") writes++; t[k] = v; return true; } }) };
  const ctx = vm.createContext({ Math, document: { getElementById: () => el }, setTimeout: () => 0, clearTimeout() {} });
  vm.runInContext(fb.slice(start, end) + "\nthis.sync = syncPresentation;", ctx, { filename: absSrc("js/camera/flyby-seq.js") });
  for (let i = 0; i < 5; i++) ctx.sync({ sectors: 0.5, dipMs: 100 }, false);
  assert.equal(writes, 1, "a held value is written once");
  assert.equal(ds.sectors, "0.500");
  ctx.sync({ sectors: 0.75, dipMs: 100 }, false);
  ctx.sync({ sectors: 0, dipMs: 100 }, false);
  assert.equal(writes, 3);
  assert.equal(ds.sectors, "");
});

/* #15232. A 2000-node oval, projected from points around the lap. The optimiser is on (a boxed
 * double is all that is left, and only the optimiser removes those), so the child warms the call
 * first. A 64 MB new space holds a whole window (min AND max: max alone starts small, and a
 * scavenge inside the window hides the garbage); the lowest of 5 windows drops a late compile.
 * Bytes per call = the heapUsed growth over the window. Measured 2026-12-29 (Node 22): 219-240 B,
 * was 2472-4705 B with the closures. */
function projectCensus() {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Float64Array, Int32Array, isFinite, Log: quiet });
  for (const f of ["js/core/mat4.js", "js/track/core/spline.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const TS = vm.runInContext("TrackSpline", ctx);
  const n = 2000, arr = (f) => Float64Array.from({ length: n }, (_, i) => f(i / n * 2 * Math.PI));
  const track = { n, total: 5000, px: arr((a) => 1000 * Math.cos(a)), py: arr((a) => 10 * Math.sin(a)), pz: arr((a) => 500 * Math.sin(a)),
    rx: arr(Math.cos), rz: arr(Math.sin), tx: arr((a) => -Math.sin(a)), tz: arr(Math.cos) };
  const out = { s: 0.5, lat: 0.5, k: 0, heading: 0.5, dist: 0.5 };
  const run = (calls, hinted, tall) => {
    for (let c = 0; c < calls; c++) {
      const i = (c * 37) % n;
      TS.project(track, track.px[i] + 9.5, track.pz[i] - 4.5, hinted ? i * 2.5 + 0.25 : null, tall ? track.py[i] + 0.5 : null, out);
    }
  };
  const res = {};
  for (let w = 0; w < 4; w++) run(20000, w & 1, w & 2);
  for (const [name, hinted, tall] of [["grid", 0, 0], ["grid+height", 0, 1], ["hint", 1, 0], ["hint+height", 1, 1]]) {
    run(20000, hinted, tall);
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      globalThis.gc();
      const h0 = process.memoryUsage().heapUsed;
      run(5000, hinted, tall);
      best = Math.min(best, (process.memoryUsage().heapUsed - h0) / 5000);
    }
    res[name] = Math.round(best);
  }
  process.stdout.write(JSON.stringify(res) + "\n");
}
if (CHILD) projectCensus();

test("#15232: a warm project() with a pooled out makes no garbage beyond a few boxed doubles", () => {
  const r = spawnSync(process.execPath, ["--expose-gc", "--min-semi-space-size=64", "--max-semi-space-size=64", fileURLToPath(import.meta.url)],
    { env: cleanEnv({ CAMERA_ALLOC_CHILD: "1" }), encoding: "utf8", timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const bytes = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(Object.keys(bytes).length, 4);
  for (const [name, b] of Object.entries(bytes)) assert.ok(b >= 0 && b <= 512, `${name}: ${b} B a call (${JSON.stringify(bytes)})`);
});
