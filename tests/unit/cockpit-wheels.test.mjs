// COCKPIT CHOICES (owner, 2026-09-29: "a bunch of different options like options
// for wheel, options for interior design, halo size" — all inside the same F1
// car). SETTINGS › DISPLAY › COCKPIT: WHEEL (F1 2026 / 2000s / CLASSIC / NONE),
// SEAT (STANDARD / LOW / HIGH / FORWARD), HALO (OFF / SLIM / STANDARD / THICK),
// INTERIOR (CARBON / TEAM / CLASSIC). Runs the real js/camera/cockpit-opts.js,
// js/camera/vantage.js and js/car/car-mesh.js in node vms; the draw path and the
// HUD gate are source pins. No browser (~0.2 s).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
import { loadCar3D } from "../../tools/car/cockpit-pale-sweep.mjs";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { runFiles } from "../helpers/camera-rig.mjs";
import { cockpitWheel } from "../../car-studio/race.mjs";

function loadOpts(disk, search = "", withCams = false) {
  const store = new Map(Object.entries(disk || {}));
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, console,
    GameStore: { store: { raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    location: { search },
    Tracks: {}, CamTune: { get: () => 0, cornerLead: () => 0, apply: (_, __, ___, fov) => fov },
  });
  vm.runInContext(read("js/camera/cockpit-opts.js") + "\n;this.CockpitOpts = CockpitOpts;", ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  if (withCams) {
    vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
    vm.runInContext(read("js/camera/vantage-ride.js"), ctx, { filename: absSrc("js/camera/vantage-ride.js") });
    vm.runInContext(read("js/camera/vantage.js") + "\n;this.GameCams = GameCams;", ctx, { filename: absSrc("js/camera/vantage.js") });
  }
  return { opts: ctx.CockpitOpts, cams: ctx.GameCams, store };
}

function loadMesh(extra = {}, gfxExtra = {}) {
  const made = [], freed = [], draws = [];
  const ctx = { Log: { info() {}, warn() {}, error() {} }, GaragePrims: { block() {} }, ...extra };
  ctx.window=ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/core/mat4.js"),ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/physics/consts.js"),ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js") + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
  ctx.CarMesh.init({
    createMesh(d) { const m = { d }; made.push(m); return m; },
    freeMesh(m) { freed.push(m); },
    draw(m,mat,opt) { draws.push({mesh:m.d,mat:[...mat],opt:{...opt}}); },
    ...gfxExtra,
  });
  return { CarMesh: ctx.CarMesh, made, freed, draws };
}

test("helmet camera preferences survive reload and only scale helmet vibration", () => {
  const { opts, store } = loadOpts({ "apex26.helmetShake": "soft" });
  opts.setHelmetEye("upright");
  opts.setVisorShape("panoramic");
  const saved = loadOpts(Object.fromEntries(store)).opts;
  assert.deepEqual([saved.helmetEye(), saved.shakeScale("helmet"), saved.visorShape()], ["upright", 0.4, "panoramic"]);
  assert.equal(loadOpts({ "apex26.helmetShake": "medium" }).opts.shakeScale("helmet"), 0.7);
  assert.equal(loadOpts({ "apex26.helmetShake": "off" }).opts.shakeScale("helmet"), 0);
  assert.equal(saved.shakeScale("cockpit"), 1);
});

test("helmet motion amounts combine independently and preserve legacy saves", () => {
  const disk = { "apex26.helmetShake": "125", "apex26.helmetBuzz": "40", "apex26.helmetImpact": "0", "apex26.helmetHeadMotion": "25" };
  const { opts } = loadOpts(disk);
  assert.equal(opts.shakeScale("helmet", "helmetBuzz"), 0.5);
  assert.equal(opts.shakeScale("helmet", "helmetImpact"), 0);
  assert.equal(opts.shakeScale("helmet", "helmetKerb"), 1.25);
  assert.equal(opts.shakeScale("cockpit", "helmetImpact"), 1);
  assert.equal(opts.helmetHeadMotion(), 0.25);
  assert.equal(loadOpts(disk, "?helmetshake=soft").opts.shakeScale("helmet"), 0.4);
});

test("helmet visor is opt-in, survives reload and validates stored and shot choices", () => {
  const { opts, store } = loadOpts({});
  assert.equal(opts.visor(), "off");
  opts.setVisor("clear");
  assert.equal(store.get("apex26.helmetVisor"), "clear");
  assert.equal(loadOpts(Object.fromEntries(store)).opts.visor(), "clear");
  assert.equal(loadOpts({ "apex26.helmetVisor": "smoke" }).opts.visor(), "smoke");
  assert.equal(loadOpts({ "apex26.helmetVisor": "broken" }).opts.visor(), "off");
  assert.equal(loadOpts({ "apex26.helmetVisor": "smoke" }, "?helmetvisor=clear").opts.visor(), "clear");
  opts.setVisor("broken");
  assert.equal(opts.visor(), "off");
  assert.equal(store.get("apex26.helmetVisor"), "off");
});

test("visor colors and strengths persist independently and preserve legacy smoke", () => {
  const { opts, store } = loadOpts({ "apex26.helmetVisor": "smoke" });
  assert.equal(opts.visor(), "smoke");
  assert.equal(opts.visorColor(), "amber");
  assert.equal(opts.visorIntensity(), "medium");
  for (const color of ["neutral", "amber", "ice", "rose", "green", "violet", "copper"]) {
    for (const intensity of ["trace", "light", "medium", "strong", "deep"]) {
      opts.setVisorColor(color); opts.setVisorIntensity(intensity);
      const restored = loadOpts(Object.fromEntries(store)).opts;
      assert.equal(restored.visorColor(), color);
      assert.equal(restored.visorIntensity(), intensity);
    }
  }
  opts.setVisor("clear"); opts.setVisor("smoke");
  assert.equal(opts.visorColor(), "copper");
  assert.equal(opts.visorIntensity(), "deep");
  opts.setVisorColor("invalid"); opts.setVisorIntensity("invalid");
  assert.equal(opts.visorColor(), "amber");
  assert.equal(opts.visorIntensity(), "medium");
  const shot = loadOpts({}, "?helmetvisor=smoke&visorcolor=amber&visorintensity=strong").opts;
  assert.deepEqual([shot.visor(), shot.visorColor(), shot.visorIntensity()], ["smoke", "amber", "strong"]);
});

test("visor optics and water choices keep legacy defaults, validate and survive reload", () => {
  const { opts, store } = loadOpts({ "apex26.helmetVisor": "smoke" });
  const controls = [
    ["Refraction", "off", ["off", "light", "medium", "strong"]],
    ["Reflections", "light", ["light", "off", "medium", "strong"]],
    ["LightStyle", "classic", ["classic", "compact", "scratches"]],
    ["Quality", "auto", ["auto", "low", "high"]],
    ["Rain", "normal", ["normal", "off", "light", "heavy"]],
    ["Runoff", "normal", ["normal", "slow", "fast"]],
  ];
  for (const [suffix, defaultValue, values] of controls) {
    const get = "visor" + suffix, set = "setVisor" + suffix, key = "apex26.helmetVisor" + suffix;
    assert.equal(opts[get](), defaultValue);
    for (const value of values) {
      opts[set](value);
      assert.equal(store.get(key), value);
      assert.equal(loadOpts(Object.fromEntries(store)).opts[get](), value);
      assert.equal(loadOpts({}, "?visor" + suffix.toLowerCase() + "=" + value).opts[get](), value);
    }
    opts.setVisor("off"); opts.setVisor("smoke");
    assert.equal(opts[get](), values[values.length - 1], "disabling the shield preserves its choices");
    opts[set]("invalid");
    assert.equal(opts[get](), defaultValue);
    assert.equal(loadOpts({ [key]: "invalid" }).opts[get](), defaultValue);
    assert.equal(loadOpts({ [key]: values[values.length - 1] }, "?visor" + suffix.toLowerCase() + "=" + defaultValue).opts[get](), defaultValue,
      "a capture query overrides a saved preference without rewriting it");
  }
});
const LIV = { c1: [0.8, 0.1, 0.1], c2: [0.9, 0.9, 0.9], accent: [1, 0.8, 0] };

function bounds(d) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < d.pos.length; i++) { mn[i % 3] = Math.min(mn[i % 3], d.pos[i]); mx[i % 3] = Math.max(mx[i % 3], d.pos[i]); }
  return { mn, mx };
}
// Is there a vertex at (x, y, z) within eps? The LCD's driver-side face is at z -0.031.
const hasVertex = (d, x, y, z, eps = 1e-6) => {
  for (let i = 0; i < d.pos.length; i += 3)
    if (Math.abs(d.pos[i] - x) < eps && Math.abs(d.pos[i + 1] - y) < eps && Math.abs(d.pos[i + 2] - z) < eps) return true;
  return false;
};

test("each choice defaults to what shipped, persists, falls back, and takes a URL override", () => {
  const { opts, store } = loadOpts({});
  assert.deepEqual([...opts.CHOICES.wheel.values], ["f1", "gt", "butterfly", "yoke", "endurance", "retro", "round", "f2", "f3", "spar", "dish", "dshape", "none"]);
  assert.deepEqual([...opts.CHOICES.seat.values], ["std", "low", "high", "fwd"]);
  assert.deepEqual([...opts.CHOICES.interior.values], ["carbon", "team", "suede", "ribbed", "classic", "alcantara", "quilted"]);
  assert.deepEqual([opts.wheel(), opts.seat(), opts.interior(), opts.haloSize()], ["f1", "fwd", "carbon", 2], "an untouched install is the cockpit that shipped");
  opts.setWheel("retro"); opts.setSeat("high"); opts.setInterior("team");
  assert.deepEqual([store.get("apex26.cockpitWheel"), store.get("apex26.cockpitSeat"), store.get("apex26.cockpitInterior")], ["retro", "high", "team"], "written raw");
  assert.equal(loadOpts({ "apex26.cockpitSeat": "low" }).opts.seat(), "low", "a stored choice survives a reload");
  assert.equal(loadOpts({ "apex26.cockpitWheel": "unknown" }).opts.wheel(), "f1", "an unknown wheel falls back to F1 2026");
  assert.equal(opts.setInterior("banana"), "carbon");
  const url = loadOpts({ "apex26.cockpitWheel": "retro" }, "?ckwheel=none&ckseat=fwd&ckint=classic").opts;
  assert.deepEqual([url.wheel(), url.seat(), url.interior()], ["none", "fwd", "classic"], "URL overrides for shots");
});

test("HALO has four sizes plus a faired style and still reads the old ON/OFF switch", () => {
  assert.deepEqual([...loadOpts({}).opts.HALO_VALUES], ["0", "slim", "1", "thick", "fairing", "blade", "titanium", "spine"]);
  const sizes = ["0", "slim", "1", "thick", "fairing", "blade", "titanium", "spine"].map((v) => loadOpts({ "apex26.cockpitHalo": v }).opts.haloSize());
  assert.deepEqual(sizes, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(loadOpts({ "apex26.cockpitHalo": "0" }).opts.halo(), false, "a stored OFF stays off");
  assert.equal(loadOpts({ "apex26.cockpitHalo": "1" }).opts.halo(), true, "a stored ON is STANDARD");
  assert.equal(loadOpts({}, "?halo=off").opts.haloSize(), 0);
  assert.equal(loadOpts({}, "?halo=thick").opts.haloSize(), 3);
  assert.equal(loadOpts({}, "?halo=fairing").opts.haloSize(), 4);
  const { opts, store } = loadOpts({});
  opts.setHalo(false); assert.equal(store.get("apex26.cockpitHalo"), "0", "the boolean form still works");
  opts.setHalo("slim"); assert.equal(opts.haloSize(), 1);
});

test("a seat moves the eye and the wheel together; every wheel stays clear of the near plane", () => {
  const { opts } = loadOpts({});
  const std = opts.layout("f1", "std");
  assert.deepEqual([std.eyeF, std.eyeU, std.wheelY, std.wheelZ, std.wheelS], [-0.20, 0.82, 0.70, 0.26, 0.80], "STANDARD + F1 2026 mounts the wheel inside the raised cockpit surround");
  for (const w of opts.CHOICES.wheel.values) {
    const base = opts.layout(w, "std");
    for (const s of opts.CHOICES.seat.values) {
      const L = opts.layout(w, s);
      assert.ok(Math.abs((L.wheelZ - L.eyeF) - (base.wheelZ - base.eyeF)) < 1e-9 && Math.abs((L.wheelY - L.eyeU) - (base.wheelY - base.eyeU)) < 1e-9,
        `${w}/${s}: the wheel moved with the seat`);
      assert.ok(L.wheelZ - L.eyeF >= 0.40, `${w}/${s}: the hub is ${(L.wheelZ - L.eyeF).toFixed(2)} m ahead of the eye (near plane 0.30)`);
    }
  }
  assert.ok(opts.layout("f1", "low").eyeU < std.eyeU && opts.layout("f1", "high").eyeU > std.eyeU && opts.layout("f1", "fwd").eyeF > std.eyeF, "LOW is lower, HIGH higher, FORWARD further forward");
  assert.equal(opts.layout("f1", "high"), opts.layout("f1", "high"), "cached: the per-frame read allocates nothing");
});

test("the first-person camera eye uses the chosen seat", () => {
  const { opts, cams } = loadOpts({}, "", true);
  const forward = opts.layout("f1", "fwd");
  assert.deepEqual([cams.seatFwd(), cams.seatUp()], [forward.eyeF, forward.eyeU]);
  opts.setSeat("std");
  assert.deepEqual([cams.seatFwd(), cams.seatUp()], [cams.COCKPIT_EYE_FWD, cams.COCKPIT_EYE_UP], "STANDARD is vantage.js's cockpit eye");
  opts.setSeat("high");
  assert.ok(Math.abs(cams.seatUp() - opts.layout().eyeU) < 1e-12 && cams.seatUp() > cams.COCKPIT_EYE_UP);
  opts.setSeat("fwd");
  assert.ok(Math.abs(cams.seatFwd() - opts.layout().eyeF) < 1e-12);
});

test("all modern wheels carry the readouts, and a change reaches listeners", () => {
  const { opts } = loadOpts({});
  assert.deepEqual([...opts.CHOICES.wheel.values].map((w) => opts.wheelHasScreen(w)), [true, true, true, true, true, true, false, true, true, true, true, true, false]);
  const seen = [];
  opts.onWheel((name, v) => seen.push(name + ":" + v));
  opts.setWheel("round"); opts.setSeat("low");
  assert.equal(opts.wheelHasScreen(), false, "no argument = the chosen wheel");
  assert.deepEqual(seen, ["wheel:round", "seat:low"]);
});

test("the refined wheel styles fit their mounts and keep the shared LCD and hand clearance", () => {
  const { CarMesh } = loadMesh();
  const f1 = CarMesh.getCockpitWheel(LIV, "f1").d;
  assert.equal(CarMesh.getCockpitWheel(LIV), CarMesh.getCockpitWheel(LIV, "f1"), "no style uses the modern wheel cache");
  const lcd = [-0.056, -0.01, -0.031];
  assert.ok(hasVertex(f1, ...lcd), "F1 2026 carries the display the telemetry is drawn on");
  for (const st of ["retro", "round"]) {
    const d = CarMesh.getCockpitWheel(LIV, st).d, { mn, mx } = bounds(d);
    assert.ok(!hasVertex(d, ...lcd), `${st} has no big screen`);
    assert.ok(mx[0] <= 0.224 && mn[0] >= -0.224 && mx[1] <= 0.19 && mn[1] >= -0.19, `${st} fits the F1 wheel's footprint`);
    assert.ok(mn[2] >= -0.072, `${st}: nothing nearer the driver than the F1 wheel's wrists (${mn[2]})`);
    // The shaped palms must still cover the nine-and-three grip points.
    for (const side of [-1,1]) assert.ok(d.pos.some((v,i) => i%3===0 && Math.abs(v-side*0.165)<0.025
      && Math.abs(d.pos[i+1])<0.060 && d.pos[i+2]<-0.02), `${st}: a palm at the ${side<0?"left":"right"} grip`);
  }
  assert.deepEqual([...CarMesh.COCKPIT_WHEELS], ["f1", "gt", "butterfly", "yoke", "endurance", "retro", "round", "spar", "dish", "dshape"], "NONE is getCockpitDash, not a wheel");
});

test("the interiors build inside the tub, keyed by livery, and only CLASSIC has glass", () => {
  const { CarMesh, freed } = loadMesh(), { opts } = loadOpts({});
  const rearLimit = Math.min(...opts.CHOICES.seat.values.map(s => opts.layout("f1", s).eyeF)) - 0.35;
  for (const kind of opts.CHOICES.interior.values) {
    const d = CarMesh.getCockpitCabin(kind, LIV).d, { mn, mx } = bounds(d);
    assert.ok(d.pos.length > 0 && d.idx.length % 3 === 0, `${kind} builds`);
    assert.ok(mn[0] >= -0.33 && mx[0] <= 0.33, `${kind} stays between the tub walls (±0.315): ${mn[0].toFixed(3)}..${mx[0].toFixed(3)}`);
    // Tall rear headrests must stay well behind every eye and its near plane.
    // Alongside the eye, modern trim still stays below even the LOW seat.
    for (let i=0;i<d.pos.length;i+=3) if (d.pos[i+1] >= 0.76)
      assert.ok(d.pos[i+2] <= rearLimit || (kind === "classic" && d.pos[i+2] >= -0.20),
        `${kind}: tall trim crowds the eye at z ${d.pos[i+2]}`);
  }
  const a = CarMesh.getCockpitCabin("team", LIV);
  assert.equal(CarMesh.getCockpitCabin("team", LIV), a, "cached");
  CarMesh.getCockpitCabin("team", { ...LIV, c1: [0.1, 0.1, 0.8] });
  assert.ok(freed.includes(a), "a livery change frees and rebuilds");
  const glass = CarMesh.getCockpitGlass("classic").d;
  assert.equal(glass.pos.length / 3, 12, "three aeroscreen panels");
  const { mx } = bounds(glass);
  assert.ok(mx[1] < 0.90, "the screen's top stays under the HIGH seat's eye line");
});

// THE RIG, RUN: the real CarDraw.drawCockpitRig (tests/helpers/car-draw-vm.mjs;
// CarMesh's getters are recorded by name) under the REAL CockpitOpts, so the
// chosen wheel, seat and interior are read from what it DRAWS, not its text.
test("cockpit obstruction uses final opaque triangles, bounded BVH leaves and exact EXTREME refinement", () => {
  const ctx = vm.createContext({ console, Float32Array, Uint32Array });
  for (const file of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/liveries.js", "js/car/helmets.js", "js/car/car-geometry.js", "js/car/car-wheels.js", "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-shade.js", "js/car/car-body-geom.js", "js/car/car3d.js", "js/car/car-hero.js"])
    vm.runInContext(read(file), ctx, { filename: absSrc(file) });
  const { Car3D, CarGeometry } = vm.runInContext("({Car3D,CarGeometry})", ctx);
  const sizes = new Set();
  let standardCount = 0;
  for (const [halo, hero] of [[0, false], [1, false], [2, false], [3, false], [4, false], [2, true]]) {
    const mesh = Car3D.build([0.8, 0.1, 0.1], [0.2, 0.2, 0.2],
      { cockpit: true, noWheels: true, noDriver: true, halo, hero, detail: hero ? 2 : 0, sourceOcclusion: true });
    const blocker = mesh._cockpitOccluder;
    assert.ok(blocker.positions instanceof Float32Array);
    assert.ok(blocker.indices instanceof Uint32Array);
    assert.deepEqual(Array.from(blocker.positions), Array.from(mesh.pos, Math.fround), "blocker vertices match final rendered mesh, including PN refinement");
    if (hero) { assert.equal(mesh._hero, true); assert.ok(blocker.indices.length > standardCount); }
    else if (halo === 2) standardCount = blocker.indices.length;
    const rendered = new Set();
    let opaque = 0;
    for (let i = 0; i < mesh.idx.length; i += 3) {
      rendered.add(mesh.idx.slice(i, i + 3).join(","));
      if (!mesh.idx.slice(i, i + 3).some(v => mesh.mat[v] === 24 || mesh.mat[v] === 32)) opaque++;
    }
    assert.equal(blocker.indices.length, opaque * 3, "every opaque body triangle participates, even with halo off");
    for (let i = 0; i < blocker.indices.length; i += 3)
      assert.ok(rendered.has(Array.from(blocker.indices.subarray(i, i + 3)).join(",")));
    const coverage = new Uint8Array(opaque), N = blocker.nodes;
    for (let n = 0; n < N.length; n += 10) {
      const count = N[n + 9], start = N[n + 8];
      if (!count) { assert.ok(N[n + 6] * 10 > n && N[n + 7] * 10 > n); continue; }
      assert.ok(count <= 16, "no per-light whole-mesh leaf");
      for (let t = start; t < start + count; t++) {
        coverage[t]++;
        for (let v = 0; v < 3; v++) for (let axis = 0; axis < 3; axis++) {
          const p = blocker.positions[blocker.indices[t * 3 + v] * 3 + axis];
          assert.ok(p >= N[n + axis] && p <= N[n + axis + 3], "node bounds conservatively contain float32 triangle vertices");
        }
      }
    }
    assert.ok(coverage.every(n => n === 1), "leaves cover each triangle exactly once");
    sizes.add(blocker.indices.length);
  }
  assert.ok(sizes.size >= 4, "halo choices and refinement produce distinct body geometry");
  const transparent = { pos: [0,0,0, 1,0,0, 0,1,0], idx: [0,1,2], mat: [24,24,24] };
  assert.equal(CarGeometry.cockpitOccluder(transparent), null, "glass does not become an opaque blocker");
  transparent.mat = [32,32,32];
  assert.equal(CarGeometry.cockpitOccluder(transparent), null, "visor material remains transparent");
  transparent.mat = [36,36,36];
  assert.equal(CarGeometry.cockpitOccluder(transparent).indices.length, 3, "tinted body paint is still opaque");
});

test("the rig draws the chosen wheel at the seat's mount and the interior; NONE and screenless wheels stop early", () => {
  const v = carDrawVm({ cam: "cockpit" });
  const { ctx, G } = v;
  // The real CockpitOpts (layout, wheelHasScreen), from its own loader; the rig reads it as a global.
  const real = loadOpts({}).opts;
  ctx.CockpitOpts = Object.assign({}, real, { haloSize: () => 2, body: () => "standard" });
  ctx.Car3D.cockpitMirrorGlass = () => [];
  const blockers = new Map(), received = [];
  const build = ctx.Car3D.build;
  ctx.Car3D.build = (a, b, o) => {
    const blocker = { triangles: new Float32Array(9), bounds: [0, 0, 0, 1, 1, 1] };
    blockers.set(o.halo, blocker);
    assert.equal(o.sourceOcclusion, true);
    return Object.assign(build(a, b, o), { _cockpitOccluder: blocker });
  };
  ctx.VisorOptics = { setCockpitOccluder: (geometry, matrix) => received.push({ geometry, matrix: Array.from(matrix) }) };

  // The roll curve's two numbers (the helper's CarMesh records every getter by name).
  ctx.CarMesh = new Proxy({}, { get: (_o, k) => k === "WHEEL_ROLL_LAMBDA" ? 12 : k === "cockpitWheelRoll" ? (x) => x
    : () => ({ carMesh: String(k) }) });
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp * 3.6, raceT: 0 });
  v.field(() => 1000);
  const c = Object.assign(G.player, { gear: 3, rpm: 9000, speed: 50, energy: 0.5 });
  const drawn = [];
  G.gfx.draw = (mesh, m) => drawn.push({ name: mesh && (mesh.carMesh || mesh.kind), m: Array.from(m) });
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const rig = (wheel, seat, cab) => {
    ctx.CockpitOpts.wheel = () => wheel; ctx.CockpitOpts.interior = () => cab;
    const layout = ctx.CockpitOpts.layout;
    ctx.CockpitOpts.layout = (w, s) => layout(w, s || seat);
    drawn.length = 0;
    v.carDraw.drawCockpitRig(c, base, 1 / 60, {});
    assert.equal(received.at(-1).geometry, blockers.get(ctx.CockpitOpts.haloSize()));
    assert.deepEqual(received.at(-1).matrix, drawn.find(d => d.name === "body").m, "source obstruction receives the exact body draw matrix");

    ctx.CockpitOpts.layout = layout;
    return drawn.map((d) => d.name);
  };
  for (const seat of ["std", "low", "high", "fwd"]) {
    const names = rig("f1", seat, "carbon");
    const lay = ctx.CockpitOpts.layout("f1", seat);
    const w = drawn.find((d) => d.name === "getCockpitWheel");
    assert.ok(w, `${seat}: the wheel draws`);
    assert.ok(Math.abs(w.m[13] - lay.wheelY) < 1e-6 && Math.abs(w.m[14] - lay.wheelZ) < 1e-6, `${seat}: the wheel mount follows the seat`);
    assert.ok(Math.abs(Math.hypot(w.m[0], w.m[1], w.m[2]) - lay.wheelS) < 1e-6, `${seat}: and its scale`);
    assert.ok(names.includes("getCockpitCabin"), `${seat}: CARBON draws its trim too`);
    for (const r of ["getGearDigit", "getLedStrip", "getSpeedDigit"]) assert.ok(names.includes(r), `${seat}: the f1 wheel shows ${r}`);
  }
  const none = rig("none", "std", "team");
  assert.ok(none.includes("getCockpitDash"), "NONE draws the column and bulkhead");
  for (const r of ["getCockpitWheel", "getGearDigit", "getLedStrip"]) assert.ok(!none.includes(r), "NONE draws no " + r);
  const screenless = ["f1", "gt", "butterfly", "yoke", "endurance", "round"].filter((w) => !ctx.CockpitOpts.wheelHasScreen(w));
  assert.ok(screenless.length >= 1, "some wheel has no screen");
  for (const w of screenless) {
    const names = rig(w, "std", "classic");
    assert.ok(names.includes("getCockpitWheel"), w + ": the wheel draws");
    for (const r of ["getGearDigit", "getLedStrip", "getSpeedDigit", "getErsBar"]) assert.ok(!names.includes(r), `${w}: no screen, no ${r}`);
    assert.ok(names.includes("getCockpitGlass"), "CLASSIC adds its aeroscreen");
  }
  base[12] = 12; base[13] = 3; base[14] = -20;
  rig("f1", "std", "carbon");
  ctx.CockpitOpts.haloSize = () => 0;
  rig("f1", "std", "carbon");
  ctx.CockpitOpts.haloSize = () => 2;
  rig("f1", "std", "carbon");

});

test("the rig's remaining wiring: roll damping, per-fascia LEDs, caches, and the HUD hand-back", () => {
  const draw = read("js/car/car-draw.js");
  const rig = draw.slice(draw.indexOf("function drawCockpitRig("), draw.indexOf("function playerBodyMesh("));
  // No forearm sleeves in the cockpit (removed 2026-10-04): the tubes from the
  // cuffs to the bottom of the frame read as pipes meeting the wheel. The
  // gloves stay on the grips; neither the race cockpit nor the preview draws arms.
  assert.ok(!/CarMesh\.drawForearms\(/.test(rig), "the race cockpit draws no forearm sleeves");
  assert.ok(!/CarMesh\.drawForearms\(/.test(read("js/camera/cockpit-preview.js")), "the cockpit preview draws none either");
  // The lock: progressive, through the shared roll curve, behind a λ12 damp (was a flat 0.80 rad behind λ6).
  // steerFrac (js/car/car-wheels.js): the player's clamped steerVis; an AI or WATCH puppet adds its arc (#12751).
  assert.match(rig, /deps\.damp\(c\._whlVis == null \? 0 : c\._whlVis, steerFrac\(c\), CarMesh\.WHEEL_ROLL_LAMBDA, dt\);/);
  assert.match(rig, /const a = CarMesh\.cockpitWheelRoll\(c\._whlVis\);/);
  assert.match(rig, /getLedStrip\([^;]*, wheelStyle\), _rigB, fx\)/, "each fascia gets its own shift-light row");
  assert.match(draw, /":H" \+ haloSz \+ ":B" \+ body\b/, "the cockpit body is cached per halo size (body = CockpitOpts.body())");
  assert.match(read("js/car/car3d.js"), /opts\.halo === true \? 1 : \[0, 0\.64, 1, 1\.44\]/, "car3d sizes the first-person hoop");
  const ms = read("js/camera/mode-switch.js");
  assert.match(ms, /"cockpit-cam", camId === "cockpit"\s*&& \(typeof CockpitOpts === "undefined" \|\| CockpitOpts\.wheelHasScreen\(\)\)\);/,
    "body.cockpit-cam (which hides the HUD gear/speed) needs a wheel with a screen — in COCKPIT only: HELMET is the visor HUD (js/camera/cam-groups.js)");
  assert.match(ms, /CockpitOpts\.onWheel\(refreshCamBtn\);/, "a mid-race change re-evaluates it");
  const exp = read("js/ui/settings-export.js");
  for (const [k, def, one] of [["cockpitWheel", "f1", '"f1", "gt", "butterfly", "yoke", "endurance", "retro", "round", "f2", "f3", "spar", "dish", "dshape", "none"'], ["cockpitWheelTrim", "standard", '"standard", "ice", "ember", "lime"'], ["cockpitWheelGrip", "standard", '"standard", "sport", "endurance"'], ["cockpitWheelDash", "standard", '"standard", "contrast", "minimal"'], ["cockpitSeat", "fwd", '"std", "low", "high", "fwd"'],
    ["cockpitInterior", "team", '"carbon", "team", "suede", "ribbed", "classic", "alcantara", "quilted"'], ["cockpitPillar", "centre", '"centre", "v"']])
    assert.ok(exp.includes(`k: "${k}", lane: "raw", group: "camera", def: "${def}"`) && exp.includes(`oneOf: [${one}]`), `${k} is exported and imported`);
  assert.ok(exp.includes('oneOf: ["0", "slim", "1", "thick", "fairing", "blade", "titanium", "spine"]'), "cockpitHalo accepts the sizes, the faired style and the extra finishes");
});

// These are geometric safety contracts, rather than a frozen vertex count:
// malformed panels or a near-plane regression break actual rendering.
test("all cockpit geometry has finite unit normals, valid indices and non-degenerate triangles", () => {
  const { CarMesh } = loadMesh();
  const meshes = [...CarMesh.COCKPIT_WHEELS.map(w => CarMesh.getCockpitWheel(LIV,w).d),
    ...["carbon","team","suede","ribbed","classic","alcantara","quilted"].map(k=>CarMesh.getCockpitCabin(k,LIV).d), CarMesh.getCockpitDash().d,
    ...[0, 8, 9].flatMap((n) => ["f1", "gt", "yoke"].map((s) => CarMesh.getLedStrip(n, s).d))];
  for(const d of meshes) {
    assert.equal(d.pos.length,d.nrm.length); assert.equal(d.pos.length,d.col.length);
    assert.ok(d.pos.every(Number.isFinite) && d.nrm.every(Number.isFinite));
    assert.ok(d.idx.every(i=>Number.isInteger(i)&&i>=0&&i<d.pos.length/3));
    for(let i=0;i<d.nrm.length;i+=3) assert.ok(Math.abs(Math.hypot(...d.nrm.slice(i,i+3))-1)<1e-6,"normal is unit length");
    for(let i=0;i<d.idx.length;i+=3) {
      const [a,b,c]=d.idx.slice(i,i+3).map(j=>d.pos.slice(j*3,j*3+3));
      const u=b.map((v,j)=>v-a[j]),v=c.map((n,j)=>n-a[j]);
      assert.ok(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])>1e-12,"triangle has area");
    }
  }
});

test("fifteen shift lenses keep the existing ramp/flash states, with the original aligned LCD gear", () => {
  const { CarMesh }=loadMesh();
  const off=CarMesh.getLedStrip(0).d, full=CarMesh.getLedStrip(8).d, flash=CarMesh.getLedStrip(9).d;
  assert.equal(off.pos.length/3,15*9,"15 eight-sided round lenses");
  assert.equal(full.pos.length,off.pos.length); assert.equal(flash.pos.length,off.pos.length);
  assert.ok(full.col.some(c=>c>1)); assert.ok(off.col.every(c=>c<0.1));
  // BIG ENOUGH TO READ at the wheel's 0.46 m: ~5 mm lenses (were 3.4), never
  // touching, each row inside its own fascia's top edge (the _wheelScreen
  // outline), above the LCD and clear of the side buttons.
  for (const style of ["f1", "gt", "butterfly", "yoke", "endurance"]) {
    const d = CarMesh.getLedStrip(0, style).d, lens = (i) => bounds({ pos: d.pos.slice(i * 27, i * 27 + 27) });
    const r = (lens(0).mx[0] - lens(0).mn[0]) / 2, gap = lens(1).mn[0] - lens(0).mx[0], all = bounds(d);
    assert.ok(r >= 0.0044 && r <= 0.0052, `${style}: lens radius ${(r * 1000).toFixed(1)} mm`);
    assert.ok(gap > 0.0005, `${style}: lenses ${(gap * 1000).toFixed(2)} mm apart — a row of lamps, not a bar`);
    // The fascia plate's driver-side face (_rigPlate z 0.014, depth 0.042) is
    // the only geometry at z -0.007 inboard of the gloves (|x| >= 0.169); its
    // convex outline must hold the row.
    const wheel = CarMesh.getCockpitWheel(LIV, style).d, plate = [];
    for (let i = 0; i < wheel.pos.length; i += 3)
      if (Math.abs(wheel.pos[i + 2] + 0.007) < 1e-9 && Math.abs(wheel.pos[i]) < 0.15) plate.push([wheel.pos[i], wheel.pos[i + 1]]);
    // Convex hull (monotone chain, counter-clockwise), then every edge must
    // have the point on its inner side — with a millimetre's grace.
    const pts = plate.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    const hull = [...half(pts), ...half(pts.slice().reverse())];
    const inside = (x, y) => hull.every((a, i) => {
      const b = hull[(i + 1) % hull.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return turn(a, b, [x, y]) / L >= -0.001;
    });
    for (const [x, y] of [[all.mx[0], all.mx[1]], [all.mn[0], all.mx[1]], [all.mx[0], all.mn[1]], [all.mn[0], all.mn[1]]])
      assert.ok(inside(x, y), `${style}: the row's corner (${x.toFixed(3)}, ${y.toFixed(3)}) overhangs the fascia`);
    assert.ok(all.mn[1] >= 0.0575, `${style}: the row sits above the LCD, not on it`);
    assert.equal(CarMesh.getLedStrip(0, style), CarMesh.getLedStrip(0, style), "cached per row");
  }
  const gear=CarMesh.getGearDigit(8).d, {mn,mx}=bounds(gear);
  assert.ok(Math.abs((mn[0]+mx[0])/2-0.014)<1e-9,"gear keeps its original LCD cell");
  assert.ok(mn[0]>-0.056&&mx[0]<0.056&&mn[1]>-0.010&&mx[1]<0.058,"glyph stays on LCD");
  assert.ok(gear.col.every((c,i)=>i%3!==0||c>gear.col[i+1]),"gear retains its original orange colour");
});

// Trace the driver's sightline, not a screenshot colour: the glass can look
// grey while a dark stay pierces its lower half. This checks actual occlusion.
function firstMaterial(mesh, eye, target, maxT = Infinity, frontOnly = false) {
  const sub=(a,b)=>a.map((v,i)=>v-b[i]), dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const point=(i)=>mesh.pos.slice(i*3,i*3+3), d=sub(target,eye);
  let nearest=maxT, material=null;
  for(let i=0;i<mesh.idx.length;i+=3){
    const a=mesh.idx[i], p=point(a), e1=sub(point(mesh.idx[i+1]),p), e2=sub(point(mesh.idx[i+2]),p);
    const h=cross(d,e2), det=dot(e1,h); if(Math.abs(det)<1e-10 || (frontOnly && det <= 0))continue;
    // Inclusive edges avoid missing both triangles on a shared diagonal.
    const v=sub(eye,p), u=dot(v,h)/det; if(u < -1e-12 || u > 1+1e-12)continue;
    const q=cross(v,e1), w=dot(d,q)/det; if(w < -1e-12 || u+w > 1+1e-12)continue;
    const t=dot(e2,q)/det;
    if(t>0&&t<nearest){nearest=t;material=mesh.mat[a];}
  }
  return material;
}

test("both cockpit mirror lenses remain clear of their stays from every seat",()=>{
  const {Car3D,Teams,Parts}=loadCar3D(), {opts}=loadOpts({});
  for(const team of Teams.LIST.slice(0,2))for(const setup of [Parts.DEFAULTS,Parts.getFactorySetup(team)])for(const cockpitBody of opts.CHOICES.body.values){
  const mesh=Car3D.build(team.color,team.color2,{teamId:team.id,parts:Parts.getVisualTiers(setup,team),
    cockpit:true,cockpitBody,noWheels:true,noDriver:true,measure:true});
  let start=0;
  for(const p of mesh.parts){if(p.name==='mirrors')break;start+=p.vertices;}
  const end=start+mesh.parts.find(p=>p.name==='mirrors').vertices;
  const lenses=[];
  for(let v=start;v<end;v+=6){
    if(mesh.mat[v]===Car3D.SURFACES.mirror&&mesh.nrm[v*3+2]<-0.5)
      lenses.push([0,1,2,5].map(i=>mesh.pos.slice((v+i)*3,(v+i)*3+3)));
  }
  assert.equal(lenses.length,2,"one driver-facing lens on each side");
  for(const seat of opts.CHOICES.seat.values){
    const l=opts.layout('f1',seat), eye=[0,l.eyeU,l.eyeF];
    for(const lens of lenses)for(const u of [0.05,0.25,0.5,0.75,0.95])for(const v of [0.05,0.25,0.5,0.75,0.95]){
      const target=lens[0].map((_,i)=>(1-u)*(1-v)*lens[0][i]+u*(1-v)*lens[1][i]+u*v*lens[2][i]+(1-u)*v*lens[3][i]);
      assert.equal(firstMaterial(mesh,eye,target),Car3D.SURFACES.mirror,`${team.id}/${seat}: mirror glass obscured at ${u}/${v}`);
    }
  }
  }
});

// MIRROR GLASS FALLBACK (owner, 2026-10-02: MIRROR AUTO on a software GPU left
// the housings "flat black slabs"): with the HUD mirror pass off, car-draw.js
// lays a sky-tint gradient over each lens. It must sit ON the lens, just
// driver-side of it, and the LED strip must never go dark at the limiter.
test("the mirror fallback covers each cockpit lens just driver-side, and the limiter strip stays lit",()=>{
  const {Car3D,Teams,Parts}=loadCar3D(), {CarMesh}=loadMesh();
  for(const team of Teams.LIST.slice(0,3))for(const setup of [Parts.DEFAULTS,Parts.getFactorySetup(team)]){
    const tiers=Parts.getVisualTiers(setup,team), sc=tiers._visual&&tiers._visual.cockpit&&tiers._visual.cockpit.mirror;
    const mesh=Car3D.build(team.color,team.color2,{teamId:team.id,parts:tiers,cockpit:true,noWheels:true,noDriver:true,measure:true});
    const quads=Car3D.cockpitMirrorGlass(sc);
    assert.equal(quads,Car3D.cockpitMirrorGlass(sc),"cached per scale");
    const fb=CarMesh.getMirrorFallback(quads).d;
    assert.equal(fb.pos.length/3,16,"two gradient bands per side");
    for(let i=0;i<fb.pos.length;i+=3){
      const p=[fb.pos[i],fb.pos[i+1],fb.pos[i+2]], tgt=[p[0],p[1],p[2]+0.004];
      // The lens is SURFACES.mirror since the cockpit redesign (#781); glass before it.
      assert.equal(firstMaterial(mesh,[p[0],p[1],p[2]-0.0005],tgt),Car3D.SURFACES.mirror,`${team.id}: fallback vertex ${i/3} lies on the lens`);
    }
    assert.ok(fb.col.some(c=>c>0.6)&&fb.col.every(c=>c<0.9),"pale sky top, no white-out");
  }
  const draw=read("js/car/car-draw.js");
  assert.match(draw,/getLedStrip\(rpmF > 0\.965 \? \(motionReduced\(\) \|\| [^)]*\? 9 : 8\)/,"limiter alternates SHIFT and full ramp, never 0");
  // The live glass is TRIED only while the pass draws; the fallback is drawn
  // whenever it is not shown (car-presentation-vm runs the either/or).
  assert.match(draw,/mp && mp\.drawing\(\) && typeof gfx\.drawMirrorGlass === "function" \? getMirrorGlass\(quads\)/,
    "the live glass only while the mirror pass is drawing");
});

// LIVE MIRROR GLASS (2026-10-03): while the HUD mirror pass draws, each lens
// shows THAT pass's image (gfx.drawMirrorGlass) on getMirrorGlass — the same
// lens quads UV'd onto the RAW rear-camera target, the glass flip baked into U.
// It must lie ON the lens, map each glass to its own side of the image, and
// keep the target's texels square on the 3.75:1 lens.
test("the live mirror glass lies on each lens, flips per side in U, and keeps texels square",()=>{
  const {Car3D,Teams,Parts}=loadCar3D();
  const {CarMesh}=loadMesh({}, { createTexMesh(d) { return { d, tex: true }; } });
  // The target's aspect, from the frame the pass sizes it from (css/hud.css).
  const css=read("css/hud.css").match(/#hud-mirror \{[^}]*height: calc\(var\(--mir-w\) \* (\d+) \/ (\d+)\)/);
  assert.ok(css,"#hud-mirror's height rule moved");
  const targetAspect=Number(css[2])/Number(css[1]);
  assert.equal(targetAspect,3.5,"the HUD mirror frame is 7:2");
  const len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  for(const team of Teams.LIST.slice(0,3))for(const setup of [Parts.DEFAULTS,Parts.getFactorySetup(team)]){
    const tiers=Parts.getVisualTiers(setup,team), sc=tiers._visual&&tiers._visual.cockpit&&tiers._visual.cockpit.mirror;
    const mesh=Car3D.build(team.color,team.color2,{teamId:team.id,parts:tiers,cockpit:true,noWheels:true,noDriver:true,measure:true});
    const quads=Car3D.cockpitMirrorGlass(sc), g=CarMesh.getMirrorGlass(quads);
    assert.equal(CarMesh.getMirrorGlass(quads),g,"cached per quads");
    const d=g.d;
    assert.equal(d.pos.length/3,8,"one quad per glass");
    assert.deepEqual([...d.idx],[0,1,2,0,2,3,4,5,6,4,6,7]);
    for(let i=0;i<8;i++){
      const p=d.pos.slice(i*3,i*3+3);
      assert.deepEqual([...p],[...quads[i>>2][i&3]],`${team.id}: glass vertex ${i} is lens corner ${i&3}`);
      assert.equal(firstMaterial(mesh,[p[0],p[1],p[2]-0.0005],[p[0],p[1],p[2]+0.004]),Car3D.SURFACES.mirror,`${team.id}: glass vertex ${i} lies on the lens`);
    }
    // [a inboard-low, b outboard-low, c outboard-high, d inboard-high] per glass.
    // The target is the RAW rear image (the HUD composite flips it): the LEFT
    // glass reads the image's right side, outboard edge u = 1; the right glass
    // the left, outboard u = 0; each a tenth past the centre line inboard.
    const uv=(i)=>[d.uv[i*2],d.uv[i*2+1]];
    const want=[[0.4,0.22],[1,0.22],[1,0.78],[0.4,0.78],[0.6,0.22],[0,0.22],[0,0.78],[0.6,0.78]];
    for(let i=0;i<8;i++)for(let k=0;k<2;k++)
      assert.ok(Math.abs(uv(i)[k]-want[i][k])<1e-9,`${team.id}: glass vertex ${i} uv ${uv(i)} (want ${want[i]})`);
    assert.ok(quads[0][1][0]<quads[0][0][0]&&quads[0][0][0]<0,"quad 0 is the left glass, b outboard of a");
    assert.ok(quads[1][1][0]>quads[1][0][0]&&quads[1][0][0]>0,"quad 1 is the right glass, b outboard of a");
    // SQUARE TEXELS: texels across / texels up, scaled by the lens's own
    // width / height, is 1 — the glass shows the rear view undistorted.
    for(let q=0;q<2;q++){
      const [a,b,,dd]=quads[q], o=q*4;
      const du=Math.abs(uv(o+1)[0]-uv(o)[0]), dv=Math.abs(uv(o+3)[1]-uv(o)[1]);
      const texAspect=du*targetAspect/dv, lensAspect=len(a,b)/len(a,dd);
      assert.ok(Math.abs(texAspect/lensAspect-1)<0.02,`${team.id} glass ${q}: texel aspect ${(texAspect/lensAspect).toFixed(4)} (lens ${lensAspect.toFixed(3)}:1)`);
    }
  }
  // A backend without textured meshes gets no glass mesh (car-draw.js lays the fallback).
  assert.equal(loadMesh().CarMesh.getMirrorGlass(Car3D.cockpitMirrorGlass(1)),null);
});

test("the faired halo adds a broad carbon crown with bounded geometry cost",()=>{
  const {Car3D}=loadCar3D();
  const build=halo=>Car3D.build(LIV.c1,LIV.c2,{cockpit:true,noWheels:true,noDriver:true,halo});
  const tube=build(2), fair=build(4);
  assert.ok(fair.idx.length<=tube.idx.length+60,"fairing adds at most twenty triangles over the tubular halo");
  assert.ok(fair.pos.every(Number.isFinite)&&fair.nrm.every(Number.isFinite),"all roof station normals are finite");
  const crown=fair.pos.filter((_,i)=>i%3===1&&fair.pos[i]>1.05);
  assert.ok(crown.length>0,"faired crown sits above the driver's eye");
  assert.ok(fair.mat.some((m,i)=>m===Car3D.SURFACES.carbon&&fair.pos[i*3+1]>1.05),"roof has a carbon fairing");
});

test("the cockpit shoulders wrap the wheel while staying below the low-seat eye",()=>{
  const {Car3D}=loadCar3D(), {opts}=loadOpts({});
  const mesh=Car3D.build(LIV.c1,LIV.c2,{cockpit:true,noWheels:true,noDriver:true,measure:true});
  let start=0;
  for(const p of mesh.parts){if(p.name==='bolsters')break;start+=p.vertices;}
  const count=mesh.parts.find(p=>p.name==='bolsters').vertices;
  const {mx}=bounds({pos:mesh.pos.slice(start*3,(start+count)*3)});
  assert.ok(mx[1]>opts.layout('f1','std').wheelY+0.045,"shoulders enclose the wheel at hand height");
  assert.ok(mx[1]<opts.layout('f1','low').eyeU,"raised walls stay below even the LOW eye");
});

test("body designs persist, export and take URL overrides without changing the default", () => {
  const { opts, store } = loadOpts({});
  assert.equal(opts.body(), "standard");
  opts.setBody("wide");
  assert.equal(store.get("apex26.cockpitBody"), "wide");
  assert.equal(loadOpts({ "apex26.cockpitBody": "wide" }).opts.body(), "wide");
  assert.equal(loadOpts({ "apex26.cockpitBody": "wide" }, "?ckbody=sculpted").opts.body(), "sculpted");
  assert.equal(opts.setBody("unknown"), "standard");
  assert.match(read("js/ui/settings-export.js"), /k: "cockpitBody".*oneOf: \["standard", "sculpted", "wide", "tapered", "stepped", "narrow", "flared", "raised"\]/);
});

test("modern wheel alternatives retain the shared live LCD and have distinct shapes", () => {
  const { CarMesh } = loadMesh();
  const meshes = ["f1", "gt", "butterfly", "yoke", "endurance"].map(w => CarMesh.getCockpitWheel(LIV, w).d);
  for (const d of meshes) {
    assert.ok(hasVertex(d, -0.056, -0.01, -0.031), "live LCD face stays at its telemetry mount");
    const { mn, mx } = bounds(d);
    assert.ok(mn[2] >= -0.072 && mx[0] <= 0.224 && mn[0] >= -0.224, "hands and near-plane clearance");
    assert.ok(mx[1] * 0.80 + 0.70 < 0.82, "modern rim stays below the STANDARD eye");
  }
  for (let i=0;i<meshes.length;i++) for (let j=0;j<i;j++) assert.notDeepEqual(meshes[i].pos, meshes[j].pos);
});

test("body alternatives change shoulders but retain cockpit clearance and geometry budget", () => {
  const { Car3D } = loadCar3D(), { opts } = loadOpts({});
  const shapes = opts.CHOICES.body.values.map(cockpitBody => Car3D.build(LIV.c1, LIV.c2,
    { cockpit: true, cockpitBody, noWheels: true, noDriver: true, measure: true }));
  for (const mesh of shapes) {
    assert.ok(mesh.pos.every(Number.isFinite) && mesh.nrm.every(Number.isFinite));
    // 1580 + the 24-triangle shoulder liner that stops the road showing through the sides (cockpit-side-occlusion.test.mjs).
    assert.ok(mesh.idx.length / 3 <= 1604, "body-only cockpit triangle budget");
    let start = 0;
    for (const part of mesh.parts) { if (part.name === "bolsters") break; start += part.vertices; }
    const count = mesh.parts.find(p => p.name === "bolsters").vertices;
    const { mx } = bounds({ pos: mesh.pos.slice(start * 3, (start + count) * 3) });
    assert.ok(mx[1] < opts.layout("f1", "low").eyeU, "walls stay below the LOW-seat eye");
  }
  for (let i=0;i<shapes.length;i++) for (let j=0;j<i;j++) assert.notDeepEqual(shapes[i].pos, shapes[j].pos);
});

test("every interior blocks road rays through the lower footwell from every seat", () => {
  const { CarMesh } = loadMesh(), { opts } = loadOpts({});
  for (const interior of opts.CHOICES.interior.values) {
    const d = CarMesh.getCockpitCabin(interior, LIV).d;
    const mesh = { ...d, mat: Array(d.pos.length / 3).fill(1) };
    for (const seat of opts.CHOICES.seat.values) {
      const l = opts.layout("f1", seat);
      for (const eye of [[0, l.eyeU, l.eyeF], ...headEyes(l)])   // the seat at rest, and the head shifted (vantage.js HEAD_*)
        for (const x of [-0.55,-0.28,0,0.28,0.55]) for (const z of [-0.10,0.25,0.65,1.25,2.0])
          assert.equal(firstMaterial(mesh, eye, [x,0,z], 1, true), 1, `${interior}/${seat} eye ${eye.map((v) => v.toFixed(3))}: road leak toward ${x},${z}`);
    }
  }
});

test("cockpit shoulders continue behind every seat when looking sideways or into a spin", () => {
  const { Car3D } = loadCar3D(), { opts } = loadOpts({}), { CarMesh } = loadMesh();
  const cabin = CarMesh.getCockpitCabin("carbon", LIV).d;
  for (const cockpitBody of opts.CHOICES.body.values) {
    const mesh = Car3D.build(LIV.c1, LIV.c2, { cockpit: true, cockpitBody, noWheels: true, noDriver: true, measure: true });
    let start = 0;
    for (const p of mesh.parts) { if (p.name === "bolsters") break; start += p.vertices; }
    const end = start + mesh.parts.find(p => p.name === "bolsters").vertices;
    const idx = mesh.idx.filter((_, i) => mesh.idx[Math.floor(i / 3) * 3] >= start && mesh.idx[Math.floor(i / 3) * 3] < end);
    const shoulders = { pos: mesh.pos.concat(cabin.pos), idx: idx.concat(cabin.idx.map(i => i + mesh.pos.length / 3)),
      mat: mesh.mat.concat(Array(cabin.pos.length / 3).fill(1)) };
    const rear = Math.min(...mesh.pos.slice(start * 3, end * 3).filter((_, i) => i % 3 === 2));
    for (const seat of opts.CHOICES.seat.values) {
      const l = opts.layout("f1", seat);
      assert.ok(rear < l.eyeF - 2.0, `${cockpitBody}/${seat}: shoulders terminate too close behind the eye`);
      for (const eye of [[0, l.eyeU, l.eyeF], ...headEyes(l)]) for (const sign of [-1, 1]) for (const deg of [70, 90, 110, 130, 150]) {
        const a = deg * Math.PI / 180;
        const target = [eye[0] + sign * 1.5 * Math.sin(a), 0.10, eye[2] + 1.5 * Math.cos(a)];
        assert.notEqual(firstMaterial(shoulders, eye, target, 1, true), null, `${cockpitBody}/${seat} eye ${eye.map((v) => v.toFixed(3))}: exposed shoulder end at ${sign * deg} degrees`);
      }
    }
  }
});

test("every cockpit trim encloses the rear floor and bulkhead from all seats", () => {
  const { CarMesh } = loadMesh(), { opts } = loadOpts({});
  for (const interior of opts.CHOICES.interior.values) {
    const d = CarMesh.getCockpitCabin(interior, LIV).d, mesh = { ...d, mat: Array(d.pos.length / 3).fill(1) };
    for (const seat of opts.CHOICES.seat.values) {
      const l = opts.layout("f1", seat);
      for (const eye of [[0, l.eyeU, l.eyeF], ...headEyes(l)]) {
        for (const x of [-0.7, -0.3, 0, 0.3, 0.7]) for (const z of [-0.45, -0.9, -1.5, -2.5])
          assert.equal(firstMaterial(mesh, eye, [x, 0, z], 1, true), 1, `${interior}/${seat} eye ${eye.map((v) => v.toFixed(3))}: rear road leak toward ${x},${z}`);
        for (const x of [-0.35, 0, 0.35]) for (const y of [0.45, 0.65, 0.80])
          assert.equal(firstMaterial(mesh, eye, [x, y, -2], 1, true), 1, `${interior}/${seat} eye ${eye.map((v) => v.toFixed(3))}: open rear bulkhead toward ${x},${y}`);
      }
    }
  }
});

test("every enabled cockpit halo mounts behind the eye rather than ending beside it", () => {
  const { Car3D } = loadCar3D(), { opts } = loadOpts({});
  for (const halo of [1, 2, 3, 4, 5, 6, 7]) {
    const mesh = Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo, noWheels: true, noDriver: true, measure: true });
    let start = 0;
    for (const part of mesh.parts) { if (part.name === "cockpit") break; start += part.vertices; }
    const count = mesh.parts.find(p => p.name === "cockpit").vertices;
    const { mn } = bounds({ pos: mesh.pos.slice(start * 3, (start + count) * 3) });
    for (const seat of opts.CHOICES.seat.values)
      assert.ok(mn[2] < opts.layout("f1", seat).eyeF - 0.50, `${halo}/${seat}: halo stops at the eye`);
  }
});

test("the rear enclosure covers the halo mounting ends during an oblique glance", () => {
  const { Car3D } = loadCar3D(), { CarMesh } = loadMesh(), { opts } = loadOpts({});
  for (const halo of [1, 2, 3, 4, 5, 6, 7]) {
    const mesh = Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo, noWheels: true, noDriver: true, measure: true });
    let start = 0;
    for (const part of mesh.parts) { if (part.name === "cockpit") break; start += part.vertices; }
    const end = start + mesh.parts.find(p => p.name === "cockpit").vertices;
    const rear = Math.min(...mesh.pos.slice(start * 3, end * 3).filter((_, i) => i % 3 === 2));
    const mounts = [];
    for (let i=start;i<end;i++) if (mesh.pos[i*3+2] < rear + 0.05) mounts.push(mesh.pos.slice(i*3,i*3+3));
    assert.ok(mounts.length > 0);
    for (const interior of opts.CHOICES.interior.values) {
      const d = CarMesh.getCockpitCabin(interior, LIV).d, cabin = { ...d, mat: Array(d.pos.length / 3).fill(1) };
      for (const seat of opts.CHOICES.seat.values) {
        const l = opts.layout("f1", seat);
        for (const eye of [[0,l.eyeU,l.eyeF], ...headEyes(l, true)]) for (const target of mounts)   // the costliest sweep: the two widest eyes (all five pass, 2026-10-03)
          assert.equal(firstMaterial(cabin, eye, target, 1, true), 1, `${halo}/${interior}/${seat} eye ${eye.map((v) => v.toFixed(3))}: floating rear halo end`);
      }
    }
  }
});

test("coordinated presets preserve independent choices and saved halo values",()=>{
  const {opts,store}=loadOpts({});
  assert.equal(opts.preset(),"custom");
  assert.equal(opts.setPreset("modern"),"modern");
  assert.deepEqual([opts.body(),opts.interior(),opts.wheel(),opts.seat(),opts.haloSize()],["sculpted","carbon","f1","std",4]);
  opts.setSeat("low");assert.equal(opts.preset(),"custom");
  assert.equal(opts.setPreset("historic"),"historic");
  assert.deepEqual([opts.body(),opts.interior(),opts.wheel(),opts.haloSize()],["tapered","classic","round",0]);
  assert.equal(loadOpts(Object.fromEntries(store)).opts.preset(),"historic");
  const before=[opts.body(),opts.wheel(),opts.haloSize()];
  opts.setPreset("custom");opts.setPreset("unknown");
  assert.deepEqual([opts.body(),opts.wheel(),opts.haloSize()],before,"custom and invalid preset do not overwrite saved choices");
});

test("retro telemetry draws live speed, gear, battery and shift lamps without unbounded caching",()=>{
  const {CarMesh,draws,made}=loadMesh({AppearanceOpts:{speed:n=>Math.round(n*.621371),units:()=>"mph"}});
  const mat=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const c={gear:5,energy:.6,rpm:10000};
  CarMesh.drawRetroTelemetry(mat,c,200,0);
  assert.equal(draws.length,7,"speed, gear, battery, shift row and combined status plate");
  assert.ok(draws.slice(0,3).every(d=>d.mat[12]<0)&&draws[3].mat[12]>0,"speed occupies the left LCD cell, gear the right");
  const initial=draws[0].mesh, count=made.length;
  CarMesh.drawRetroTelemetry(mat,c,200,0);assert.equal(made.length,count,"same state reuses all digit meshes");
  const next=draws.length;
  CarMesh.drawRetroTelemetry(mat,{...c,gear:8,energy:0},-200,0);
  assert.notDeepEqual(draws[next].mesh,initial,"negative speed clamps to zero rather than creating an invalid digit");
  assert.ok(draws.every(d=>d.mat.every(Number.isFinite)),"all telemetry transforms remain finite");
  const dark=draws.length;
  CarMesh.drawRetroTelemetry(mat,{...c,aeroX:.8,otT:1,deploying:true,throttleDemand:1},200,.2);
  assert.equal(draws.length-dark,11,"throttle fill, active aero travel and overtake lamp remain available on retro");
  assert.ok(draws.at(-1).mesh.col.some(c=>c>1),"overtake emits a functioning indicator");
});

test("pedal indicators and speed-unit legends follow live state, with a bounded cache",()=>{
  const {CarMesh,draws,made}=loadMesh({AppearanceOpts:{units:()=>"mph"}});
  const mat=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  function paint(throttleDemand, brakeDemand) {
    draws.length = 0;
    CarMesh.drawWheelExtras(mat, { throttleDemand, brakeDemand }, 0);
    return draws.slice(1); // continuous fills follow the combined status plate
  }
  assert.equal(paint(0, 0).length, 0, "both empty slots remain visible on the plate");
  const count = made.length;
  const [gas, brake] = paint(1, 1);
  assert.notDeepEqual(gas.mesh.col, brake.mesh.col);
  assert.ok(gas.mat[12] < brake.mat[12], "fixed left and right slots");
  for (const demand of [.01, .12, .56, .99, 1.5]) {
    const [g, b] = paint(demand, demand);
    for (const [live, full] of [[g, gas], [b, brake]]) {
      assert.equal(live.mesh, full.mesh);
      assert.equal(live.mat[12], full.mat[12], "fill grows from a fixed edge");
      assert.ok(Math.abs(live.mat[0] - Math.min(1, demand)) < 1e-6);
    }
  }
  assert.equal(paint(NaN, -1).length, 0);
  assert.equal(paint(.12, 0)[0].mesh, gas.mesh);
  assert.equal(paint(0, .56)[0].mesh, brake.mesh);
  assert.equal(made.length, count, "new analog values allocate no new meshes");
});

test("classic dials: a mark on the live needle at every number, clear of the digits", () => {
  const { CarMesh, draws } = loadMesh();
  const { pos } = CarMesh.getCockpitCabin("classic", LIV).d;
  const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  // Driver-facing planes: marks at z .4415, printed digits at z .441.
  const plane = (z) => { const o = []; for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i + 2] - z) < 1e-6) o.push([pos[i], pos[i + 1]]); return o; };
  const marks = plane(.4415), digits = plane(.441);
  for (const f of [0, .25, .5, .75, 1]) {
    draws.length = 0;
    CarMesh.drawClassicTelemetry(identity, { rpm: 16000 * f, energy: f }, 400 * f, {});
    assert.equal(draws.length, 3);
    for (const { mat } of draws) {
      // [along the needle, across it] in dial radii.
      const s2 = mat[0] ** 2 + mat[1] ** 2;
      const onNeedle = (list) => list.map(([px, py]) => {
        const x = px - mat[12], y = py - mat[13];
        return [(x * mat[0] + y * mat[1]) / s2, (y * mat[0] - x * mat[1]) / s2];
      }).filter(([along, across]) => along > 0 && along < 1 && Math.abs(across) < .03);
      const mark = onNeedle(marks), where = `dial x=${mat[12].toFixed(2)} at ${f * 100}%`;
      assert.ok(mark.some(([, c]) => c < 0) && mark.some(([, c]) => c > 0), `${where}: a mark straddles the needle`);
      const inner = Math.min(...mark.map(([along]) => along)), half = Math.max(...mark.map(([, c]) => Math.abs(c)));
      assert.ok(!onNeedle(digits).some(([along, c]) => along > inner && Math.abs(c) < half), `${where}: the mark does not cross the digits`);
    }
  }
});

test("classic instrument needles follow RPM, KPH and energy with one bounded shared mesh",()=>{
  const {CarMesh,draws,made}=loadMesh({AppearanceOpts:{units:()=>"mph"}});
  const mat=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const opt={roughness:.88};
  CarMesh.drawClassicTelemetry(mat,{rpm:0,energy:0},0,opt);
  assert.equal(draws.length,3);assert.equal(made.length,1);
  const angle=d=>Math.atan2(d.mat[1],d.mat[0]);
  assert.ok(draws.every(d=>Math.abs(angle(d)+Math.PI*.75)<1e-6),"zero is the lower-left tick");
  CarMesh.drawClassicTelemetry(mat,{rpm:8000,energy:.5},200,opt);
  assert.ok(draws.slice(3).every(d=>Math.abs(angle(d)-Math.PI*.5)<1e-6),"half scale is the upper tick, independent of speed-unit preference");
  CarMesh.drawClassicTelemetry(mat,{rpm:32000,energy:2},800,opt);
  assert.ok(draws.slice(6).every(d=>Math.abs(angle(d)+Math.PI*.25)<1e-6),"all readings clamp at their last tick");
  CarMesh.drawClassicTelemetry(mat,{rpm:NaN,energy:Infinity},-50,opt);
  assert.ok(draws.slice(9).every(d=>d.mat.every(Number.isFinite)&&Math.abs(angle(d)+Math.PI*.75)<1e-6));
  const start=draws.length;
  CarMesh.drawClassicTelemetry(mat,{rpm:16000,energy:0},200,opt);
  assert.ok(Math.abs(angle(draws[start])+Math.PI*.25)<1e-6,"RPM alone reaches redline");
  assert.ok(Math.abs(angle(draws[start+1])-Math.PI*.5)<1e-6,"speed remains at half scale");
  assert.ok(Math.abs(angle(draws[start+2])+Math.PI*.75)<1e-6,"empty energy stays at zero independently");
  for(let i=0;i<120;i++)CarMesh.drawClassicTelemetry(mat,{rpm:i*131,energy:i/120},i*3,opt);
  assert.equal(made.length,1,"changing telemetry never creates new meshes");
  assert.ok(draws.every(d=>d.mesh===draws[0].mesh),"three physical instruments share the same needle geometry");
  assert.deepEqual(draws.slice(0,3).map(d=>Number(d.mat[12].toFixed(3))),[0,-.15,.15]);
});

test("all cabin trims retain matte padding and carbon structure instead of texturing every surface as weave",()=>{
  const {CarMesh}=loadMesh();
  for(const kind of ["carbon","team","suede","ribbed","classic"]) {
    const d=CarMesh.getCockpitCabin(kind,LIV).d;
    assert.equal(d.mat.length,d.pos.length/3);
    assert.ok(d.mat.includes(21)&&d.mat.includes(22)&&d.mat.includes(26),kind+" separates carbon, soft padding and detail materials");
    const topPad=[];
    for(let i=0;i<d.mat.length;i++)if(d.pos[i*3+2]<-.70&&d.pos[i*3+1]>.84)topPad.push(d.mat[i]);
    assert.ok(topPad.includes(22),kind+" headrest stays matte rather than carbon weave");
  }
});

// THE LOCK (js/car/car-mesh.js cockpitWheelRoll). The wheel turned a flat
// ±46° a beat late; it now turns progressively to a real lock.
test("the wheel turns progressively to a real lock, with the shipped centre feel and a lighter lag", () => {
  const { CarMesh } = loadMesh();
  const roll = CarMesh.cockpitWheelRoll;
  assert.equal(Math.abs(roll(0)), 0, "centred steer, centred wheel");
  const lock = Math.abs(roll(1));
  assert.ok(lock >= 1.4 && lock <= 1.6, `full lock rolls ${lock.toFixed(2)} rad — a 2026 wheel turns ~±90°, not the old ±46°`);
  assert.ok(Math.abs(roll(-1) + roll(1)) < 1e-12 && Math.abs(roll(0.3) + roll(-0.3)) < 1e-12, "left and right are mirror images");
  assert.ok(Math.abs(roll(1e-4) / 1e-4 + 0.80) < 1e-3, "small corrections keep the shipped 0.80 rad slope (and its sign)");
  for (let v = 0.05; v <= 1; v += 0.05) assert.ok(Math.abs(roll(v)) > Math.abs(roll(v - 0.05)), "more steer is always more lock");
  assert.equal(Math.abs(roll(3)), lock, "steer past ±1 is clamped");
  assert.ok(CarMesh.WHEEL_ROLL_LAMBDA >= 10, "the visual damp stacked on steerVis is light (was λ6)");
});

// THE HEAD MOVES (js/camera/vantage.js HEAD_*): outward under lateral g,
// forward and down under braking, and HELMET seats the eye further forward
// still. Every sightline sweep that guards "the eye never sees past the trim"
// has to hold from those eyes too, not just from the seat at rest.
let _cams = null;
function headEyes(l, few = false) {
  const cams = _cams || (_cams = loadOpts({}, "", true).cams), H = cams.HEAD_MAX, f = H.fwd + cams.HELMET_EYE_FWD;
  // The sweeps below test both sides of the car, so one lateral sign stands
  // for both (mirror symmetry); `few` keeps the two that move the eye most.
  const all = [[H.lat, l.eyeU, l.eyeF], [-H.lat, l.eyeU, l.eyeF],
    [H.lat, l.eyeU - H.down, l.eyeF + H.fwd], [-H.lat, l.eyeU - H.down, l.eyeF + f], [H.lat, l.eyeU, l.eyeF + f]];
  return few ? [all[0], all[3]] : all;
}

test("the head shift is small and bounded, and the shifted eye stays well clear of every cockpit surface", () => {
  const { cams } = loadOpts({}, "", true), { opts } = loadOpts({}), { Car3D } = loadCar3D();
  assert.ok(cams.HEAD_MAX.lat >= 0.02 && cams.HEAD_MAX.lat <= 0.03, "2-3 cm outward at full lateral g");
  assert.ok(cams.HEAD_MAX.fwd > 0 && cams.HEAD_MAX.fwd <= 0.02 && cams.HEAD_MAX.down > 0 && cams.HEAD_MAX.down <= 0.01, "a nod, not a lunge");
  assert.ok(cams.HELMET_EYE_FWD > 0 && cams.HELMET_EYE_FWD <= 0.08, "HELMET is the cockpit eye moved forward slightly");
  // Nearest cockpit vertex (body x halo x seat) from every shifted eye: a head
  // needs room, and the closest thing today (the roll structure behind the
  // HIGH seat) is ~10 cm away.
  const near = (mesh, e) => {
    let best = Infinity;
    for (let i = 0; i < mesh.pos.length; i += 3) best = Math.min(best, Math.hypot(mesh.pos[i] - e[0], mesh.pos[i + 1] - e[1], mesh.pos[i + 2] - e[2]));
    return best;
  };
  for (const halo of [0, 2, 4]) for (const cockpitBody of opts.CHOICES.body.values) {
    const mesh = Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo, cockpitBody, noWheels: true, noDriver: true });
    for (const seat of opts.CHOICES.seat.values) {
      const l = opts.layout("f1", seat);
      for (const e of headEyes(l)) {
        const d = near(mesh, e);
        assert.ok(d >= 0.08, `${cockpitBody}/halo ${halo}/${seat}: a shifted eye is ${(d * 100).toFixed(1)} cm from the bodywork`);
      }
    }
  }
});

// #5387: TLX makes a mesh's pool wrapper and render object at its first RENDERED draw, so every mesh the race warm
// built (cockpit LCD set, rival flap sets and elements, shared bodies) minted mid-lap the first time it came into view.
// CarDraw.primeRace draws each pair once at a ZERO matrix on the race's first rendered frame, then never again.
test("primeRace: the race's first rendered frame draws every warm-built mesh once at a zero matrix, then nothing", () => {
  const v = carDrawVm({ cam: "cockpit" });
  const { ctx, G } = v;
  ctx.CockpitOpts = Object.assign({}, loadOpts({}).opts, { haloSize: () => 2, body: () => "standard", wheel: () => "f1", interior: () => "carbon" });
  const extras = [], retro = [], flaps = [], calls = {}, queued = [], lampQ = [];
  // The harness's Car3D has no anchors table; the real one (car-body-geom.js) is what game.js and the prime both read.
  if (!ctx.Car3D.mirrorLightAnchors) ctx.Car3D.mirrorLightAnchors = () => [];
  if (!ctx.Car3D.bodyStyleKey) ctx.Car3D.bodyStyleKey = () => "standard";
  ctx.CarMesh = new Proxy({}, { get: (_o, k) => k === "WHEEL_ROLL_LAMBDA" ? 12 : k === "cockpitWheelRoll" ? (x) => x
    : k === "primeWheelExtras" ? (m) => extras.push(Array.from(m)) : k === "primeRetroDigits" ? (m) => retro.push(Array.from(m))
    : (a) => { calls[k] = (calls[k] || 0) + 1; if (k === "queueRearLights") queued.push(Array.from(a)); if (k === "queueMirrorLights") lampQ.push(Array.from(a)); return { carMesh: String(k), arg: a }; } });
  // create() destructures the getters, so build a CarDraw on this CarMesh (the helper's ignores the argument).
  const carDraw = ctx.CarDraw.create(G, { photoState: { mode: false }, resolveLivery: () => ({ c1: [1, 0, 0], c2: [0, 0, 1] }), partsVisualKey: () => "111111111111",
    drawAeroFlaps: (team, aLvl, b, m, paint, style, only, still) => flaps.push({ team: team.id, b, still, zero: Array.from(m).every((x) => x === 0), paint }),
    damp: (a) => a, isTimeTrial: () => false, isQuali: () => false });
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp * 3.6, raceT: 0 });
  const paint = { roughness: 0.3, carFinish: true };
  const drawn = [];
  G.gfx.draw = (mesh, m, o) => drawn.push({ alpha: o && o.alpha, name: mesh && mesh.carMesh, arg: mesh && mesh.arg, far: !!(mesh && mesh.far), m: Array.from(m), zero: Array.from(m).every((x) => x === 0) });
  let warming = false, quads = [];
  G.gfx.warming = () => warming;
  G.gfx.drawShadow = (m) => quads.push({ kind: "shadow", zero: Array.from(m).every((x) => x === 0) });
  G.gfx.drawMark = (m) => quads.push({ kind: "mark", zero: Array.from(m).every((x) => x === 0) });
  const prime = () => { drawn.length = 0; flaps.length = 0; extras.length = 0; quads = []; return carDraw.primeRace(paint, false); };
  const tally = (name) => { const n = {}; for (const r of drawn) if (r.name === name) n[r.arg] = (n[r.arg] || 0) + 1; return n; };
  const ten = (k) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => [d, k]));
  assert.equal(prime(), 0, "not armed before a race warm");
  G.cars = [];
  carDraw.warmCarAssets();
  assert.equal(prime(), 0, "armed, but no field yet (the menu): nothing drawn and still armed");
  v.field(() => 1000);
  const rivals = G.cars.filter((c) => !c.isPlayer).length;
  assert.ok(rivals >= 10, "a real field");
  // The race warm builds each field car's decal mesh under the loading cover, so the prime frame only draws it.
  const warmed0 = calls.getCarDecalMesh || 0;
  carDraw.warmCarAssets();
  assert.ok((calls.getCarDecalMesh || 0) - warmed0 >= G.cars.length, "the race warm fetches every field car's decal mesh");
  // #6485: two AI compounds plus a player catalog band no AI runs (the harness loads no TyreModel).
  ctx.TyreModel = { AI_CLASS: { soft: { colour: [0.9, 0.1, 0.1] }, wet: { colour: [0.1, 0.4, 0.9] } } };
  for (const c of G.cars) c.tyre = { colour: c.isPlayer ? [0.5, 0.5, 0.5] : [0.9, 0.1, 0.1] };
  const n = prime();
  assert.ok(n > 0, "with no warm, the first free frame primes");
  const off = drawn.filter((d) => !d.zero);   // mirrored, nanometre-scale: the crew (#14543) and the deploy/lift draws (#16427)
  const LIT = ["getErsBar", "getOtLamp", "getErsLight", "getExhaustFlame"];
  assert.ok(off.length && off.every((d) => ["getCrewMesh", ...LIT].includes(d.name) && d.m[0] < 0 && d.m.slice(0, 15).every((x) => Math.abs(x) < 1e-6)), "every other prime draw is at the zero matrix");
  // #16427: cars draw these four through a mirrored matrix; primed at the zero one alone, the first BOOST or lift built its pipeline mid-race.
  const wound = (name) => [...new Set(drawn.filter((d) => d.name === name).map((d) => `${d.zero ? "zero" : "mirrored"}:${d.alpha < 1 ? "blend" : "opaque"}`))].sort();
  const all4 = ["mirrored:blend", "mirrored:opaque", "zero:blend", "zero:opaque"];
  for (const name of LIT) assert.deepEqual(wound(name), name === "getExhaustFlame" ? ["mirrored:blend", "zero:blend"] : all4, name + ": both windings, each blend state the race draws");
  assert.deepEqual(tally("getGearDigit"), ten(1), "every gear digit once");
  assert.deepEqual(tally("getSpeedDigit"), ten(3), "every speed digit three times (a reading holds up to three of one)");
  assert.deepEqual(tally("getLedStrip"), ten(1), "every LED strip state of the wheel in use");
  assert.equal(extras.length, 1, "the wheel extras once"); assert.equal(extras[0].every((x) => x === 0), true, "at the zero matrix");
  // Bodies and wheels come from car-draw itself (not CarMesh). The pool keys a wrapper per OCCURRENCE, so a mesh shared
  // across cars is drawn once per car that can show it: per rival its team body, the shared near body (the harness has
  // no CarGeometry.decimate, so no far body), and its wheel set twice over (F, R, FFixed, RFixed: 2 front, 2 rear).
  // Plus the far-LOD pair (FieldLod on): 2 F + 2 R per rival, the most a tier-2 field can show of each (#6485).
  assert.equal(drawn.filter((d) => !d.name).length, rivals * (1 + 1 + 8 + 4), "per rival: team body, shared body, 8 wheel draws, 4 far wheels");
  assert.equal(drawn.filter((d) => d.far).length, rivals * 4, "the far wheel pair, twice per rival");
  // The compound stripe: 4 per car for every AI compound (any car may fit it), 4 per wearer for any other colour.
  const ringN = (col) => drawn.filter((d) => d.name === "getCompoundRing" && String(d.arg) === String(col)).length;
  assert.equal(ringN([0.9, 0.1, 0.1]), G.cars.length * 4, "an AI compound: four stripes per field car");
  assert.equal(ringN([0.1, 0.4, 0.9]), G.cars.length * 4, "an AI compound no car wears yet: still four per field car");
  assert.equal(ringN([0.5, 0.5, 0.5]), 4, "the player's own band: four, the one car that wears it");
  assert.equal(quads.filter((q) => q.kind === "shadow" && q.zero).length, G.cars.length, "one blob-shadow quad per field car");
  assert.equal(quads.filter((q) => q.kind === "mark" && q.zero).length, G.cars.length, "one skid-mark quad per field car");
  assert.equal(drawn.filter((d) => d.name === "getSpinDisc").length, G.cars.length * 4, "four spin discs per field car (one per wheel)");
  // Braking and lift-off draws (perf-idle-pipeline-churn red: the first hard stop minted 4 brake-ring wrappers mid-lap).
  assert.equal(drawn.filter((d) => d.name === "getBrakeRing").length, G.cars.length * 8, "four brake rings per field car, blended and opaque");
  assert.equal(drawn.filter((d) => d.name === "getExhaustFlame" && d.zero).length, G.cars.length, "one after-fire flame per field car");
  assert.equal(drawn.filter((d) => d.name === "getErsLight" && d.zero).length, 2, "the player's ERS strip, both pulse states");
  // Each car's decal set is QUEUED at the zero matrix; game.js's flushDecals after the car loop builds and draws it.
  drawn.length = 0;
  G.gfx.drawDecal = (mesh, m) => drawn.push({ name: mesh && mesh.carMesh, zero: Array.from(m).every((x) => x === 0) });
  const built0 = calls.getCarDecalMesh || 0;
  carDraw.flushDecals(false);
  // The harness has no decal textures, so drawCarDecals builds each car's decal mesh but has nothing to bind: the
  // BUILD, which used to wait for a car's first close view, is what the prime moves to race start.
  assert.equal((calls.getCarDecalMesh || 0) - built0, G.cars.length, "every field car's decal mesh is fetched in the prime frame's flush");
  assert.equal(drawn.every((d) => d.zero), true, "at the zero matrix");
  assert.equal(flaps.length, rivals * 3, "per rival: closed set, open set, moving elements");
  // #6665: the rear-light set is one mesh drawn once per lit car; unprimed, the first frame with more cars lit than
  // ever before minted a pool wrapper and bind group mid-race (geometry #494). Every car, the player included.
  assert.equal(calls.drawRearLights, G.cars.length, "the rear-light set once per car");
  assert.equal(calls.queueRearLights || 0, 0, "no rear-light run on a backend without coalesce");
  assert.equal(calls.drawMirrorLights, G.cars.length, "the mirror lamps once per car (geometry #495/#496)");
  assert.deepEqual([...new Set(flaps.map((f) => `${f.b}:${f.still}`))].sort(), ["0.5:false", "0:true", "1:true"]);
  assert.equal(flaps.every((f) => f.zero && f.paint === paint), true, "with the frame's paint, at the zero matrix");
  assert.equal(prime(), 0, "the next frame: nothing (no warm held the primed one)");
  assert.equal(prime(), 0, "and never again this race");
  // Under a warm: a held present paints nothing, but its draws are compiled behind the loading cover, so the prime
  // goes there, on every held frame, and stops at the first free one (no ~600 creations in a painted frame).
  carDraw.warmCarAssets();
  warming = true;
  assert.ok(prime() > 0, "a held present primes (the warm's compile builds the render objects)");
  assert.ok(prime() > 0, "and the next held one");
  warming = false;
  assert.equal(prime(), 0, "the first free frame after a held prime: nothing left to build");
  assert.equal(prime(), 0, "then never again");
  G.gfx.coalesce = true;   // TLX: the rear-light run the cars use (mirrored basis) is primed once (#14441)
  carDraw.warmCarAssets(); prime();
  assert.equal(calls.queueRearLights, 1);
  const [w] = queued;
  assert.ok(w[0] * w[5] * w[10] < 0, "mirrored, as the cars are"); assert.ok(w.slice(0, 12).every((x) => Math.abs(x) < 1e-8), "and too small to cover a pixel");
  // #15679: the mirror-lamp run is one more run on that basis, primed once, not once per car at the zero matrix.
  assert.equal(calls.queueMirrorLights, 1);
  assert.ok(lampQ[0][0] * lampQ[0][5] * lampQ[0][10] < 0 && lampQ[0].slice(0, 12).every((x) => Math.abs(x) < 1e-8), "the lamp run is primed mirrored and sub-pixel");
  G.gfx.coalesce = false;
  ctx.CockpitOpts.wheel = () => "retro";
  carDraw.warmCarAssets(); prime();
  assert.equal(retro.length, 1, "the RETRO wheel primes its own digits, once");
});

test("primeRace follows the field it is given (a short field) and keys the wheels on game.js's own _wheelOpts", () => {
  const draw = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../js/car/car-draw.js"), "utf8");
  const game = gameSource();
  const lit = (src, name) => { const m = src.match(new RegExp("const " + name + " = (\\{[^}]*\\});")); return m && m[1]; };
  assert.equal(lit(draw, "_primeWheelOpts"), lit(game, "_wheelOpts"), "car-draw's copy of the wheel opts is game.js's literal");
  assert.match(game, /carDraw\.primeRace\(paint, night\);/, "game.js primes on its main pass with the frame's paint and night");
  const v = carDrawVm({ cam: "chase" });
  const { ctx, G } = v;
  ctx.CockpitOpts = Object.assign({}, loadOpts({}).opts, { haloSize: () => 2, body: () => "standard", wheel: () => "f1" });
  const carDraw = ctx.CarDraw.create(G, { photoState: { mode: false }, resolveLivery: () => ({ c1: [1, 0, 0], c2: [0, 0, 1] }), partsVisualKey: () => "111111111111",
    drawAeroFlaps() {}, damp: (a) => a, isTimeTrial: () => false, isQuali: () => false });
  let shadows = 0;
  G.gfx.drawShadow = () => { shadows++; };
  v.field(() => 1000);
  G.cars = G.cars.slice(0, 4);   // a practice / VS FRIEND sized field
  carDraw.warmCarAssets();
  carDraw.primeRace({ roughness: 0.3 }, true);
  assert.equal(shadows, 4, "the occurrence count is the field it was handed, not 22");
});

test("the wheel LCD draws kmh's digits by arithmetic, centred, as String(kmh) did (#5057)", () => {
  const v = carDrawVm({ cam: "cockpit" });
  const { ctx, G } = v;
  const real = loadOpts({}).opts;
  ctx.CockpitOpts = Object.assign({}, real, { haloSize: () => 2, body: () => "standard", wheel: () => "f1", interior: () => "team" });
  ctx.Car3D.cockpitMirrorGlass = () => [];
  ctx.CarMesh = new Proxy({}, { get: (_o, k) => k === "WHEEL_ROLL_LAMBDA" ? 12 : k === "cockpitWheelRoll" ? (x) => x : () => ({ carMesh: String(k) }) });
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp, raceT: 0 });
  v.field(() => 1000);
  const c = Object.assign(G.player, { gear: 3, rpm: 9000, energy: 0.5 });
  const drawn = [];
  G.gfx.draw = (mesh, m) => { if (mesh && mesh.carMesh === "getSpeedDigit") drawn.push({ d: mesh.digit, x: m[12] }); };
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const lcd = (speed) => { drawn.length = 0; c.speed = speed; v.carDraw.drawCockpitRig(c, base, 1 / 60, {}, false); return drawn.slice(); };
  const centres = [];
  for (const [speed, want] of [[0, [0]], [-4, [0]], [7.4, [7]], [42, [4, 2]], [100, [1, 0, 0]], [305.6, [3, 0, 6]], [1500, [9, 9, 9]]]) {
    const got = lcd(speed);
    assert.deepEqual(got.map((g) => g.d), want, `${speed} km/h reads ${want.join("")}`);
    const mid = got.reduce((s, g) => s + g.x, 0) / got.length;
    assert.ok(got.every((g, i) => i === 0 || g.x > got[i - 1].x), "digits run left to right");
    centres.push(mid);
  }
  assert.ok(centres.every((m) => Math.abs(m - centres[0]) < 1e-6), "1, 2 or 3 digits: one centre on the LCD");
  const rig = fs.readFileSync(new URL("../../js/car/car-draw.js", import.meta.url), "utf8");
  const body = rig.slice(rig.indexOf("function drawCockpitRig("), rig.indexOf("function playerBodyMesh("));
  assert.ok(!/=\s*String\(kmh\)/.test(body), "no per-frame String(kmh)");
});

test("a null createMesh (lost GLX context) builds the wheel, dash and cabin once, not per frame (#11841 B1)", () => {
  let calls = 0;
  const { CarMesh } = loadMesh({}, { ctxLost: () => true, createMesh() { calls++; return null; } });
  const liv = { c1: [0.8, 0.1, 0.1], c2: [1, 1, 1] };
  for (let i = 0; i < 10; i++) assert.equal(CarMesh.getCockpitWheel(liv, "f1"), null);
  assert.equal(calls, 1, "10 getCockpitWheel calls run the geometry build once");
  for (let i = 0; i < 10; i++) CarMesh.getCockpitDash();
  assert.equal(calls, 2, "10 getCockpitDash calls run the build once");
  for (let i = 0; i < 10; i++) CarMesh.getCockpitCabin("team", liv);
  assert.equal(calls, 3, "10 getCockpitCabin calls run the build once");
  CarMesh.getCockpitWheel({ c1: [0.1, 0.1, 0.8] }, "f1");
  assert.equal(calls, 4, "a new livery still tries a fresh build");
});

test("a held cockpit-rig failure retries when the context comes back or the finish changes (#11841 B1)", () => {
  let calls = 0, lost = true;
  const { CarMesh } = loadMesh({}, { ctxLost: () => lost, createMesh() { calls++; return lost ? null : { ok: 1 }; } });
  for (let i = 0; i < 5; i++) assert.equal(CarMesh.getCockpitWheel(undefined, "f1"), null);
  assert.equal(calls, 1, "held while the context stays lost");
  lost = false;   // webglcontextrestored with no reload (budget spent or hidden tab)
  assert.ok(CarMesh.getCockpitWheel(undefined, "f1"), "the restored context gets a wheel");
  assert.equal(calls, 2);
  const { CarMesh: C2 } = loadMesh({}, { ctxLost: () => true, createMesh() { calls++; return null; } });
  calls = 0;
  C2.getCockpitWheel(undefined, "f1"); C2.getCockpitWheel(undefined, "f1");
  assert.equal(calls, 1);
  const other = Object.keys(C2.WHEEL_FINISHES).find((k) => k !== C2.wheelFinish());
  C2.wheelFinish(other); C2.getCockpitWheel(undefined, "f1");
  assert.equal(calls, 2, "a new wheel finish tries a fresh build");
});

// #13098 m2: the instrument getters (shift lights, 7-seg digits, ERS/aero bars, OT lamps, status plate, glass)
// cached only a truthy mesh, so a lost context rebuilt their CPU geometry every frame. They share _memoMesh:
// a lost null is held until ctxLost() flips; a not-lost null retries (m1's stamp).
test("instrument getters hold a lost-context null: 100 getLedStrip calls build once (#13098 m2)", () => {
  let calls = 0, lost = true;
  const { CarMesh } = loadMesh({}, { ctxLost: () => lost, createMesh(d) { calls++; return lost ? null : { d }; } });
  const R = CarMesh;
  for (let i = 0; i < 100; i++) assert.equal(R.getLedStrip(5, "std"), null);
  assert.equal(calls, 1, "100 getLedStrip calls run the build once while lost");
  const each = [() => R.getGearDigit(3), () => R.getSpeedDigit(7), () => R.getErsBar(), () => R.getAeroBar(true),
    () => R.getAeroBar(false), () => R.getOtLamp(true), () => R.getOtLamp(false), () => R.getCockpitGlass("classic")];
  for (const get of each) {
    const before = calls;
    for (let i = 0; i < 20; i++) assert.equal(get(), null);
    assert.equal(calls, before + 1, "one build per getter while lost: " + get);
  }
  lost = false;   // restored without a reload
  const m = R.getLedStrip(5, "std");
  assert.ok(m, "the restored context gets the strip");
  assert.equal(R.getLedStrip(5, "std"), m, "then a cache hit");
  const n = calls;
  for (const get of each) assert.ok(get(), "every getter builds after the restore");
  assert.equal(calls, n + each.length);
  for (const get of each) get();
  assert.equal(calls, n + each.length, "and hits its cache after");
});

test("wheel, dash and cabin retry a not-lost null instead of holding it (#13098 m1)", () => {
  let calls = 0, nul = true;
  const { CarMesh } = loadMesh({}, { ctxLost: () => false, createMesh(d) { calls++; return nul ? null : { d }; } });
  const liv = { c1: [0.8, 0.1, 0.1], c2: [1, 1, 1] };
  for (const get of [() => CarMesh.getCockpitWheel(liv, "f1"), () => CarMesh.getCockpitDash(), () => CarMesh.getCockpitCabin("team", liv)]) {
    nul = true; const before = calls;
    assert.equal(get(), null, "createMesh returns null once, not lost");
    nul = false;
    const m = get();
    assert.ok(m, "the second call returns the mesh: " + get);
    assert.equal(get(), m);
    assert.equal(calls, before + 2);
  }
});

test("instrument getters retry a not-lost null (#13098 m2, m1's stamp)", () => {
  let calls = 0, nul = true;
  const { CarMesh } = loadMesh({}, { ctxLost: () => false, createMesh(d) { calls++; return nul ? null : { d }; } });
  assert.equal(CarMesh.getLedStrip(9, "yoke"), null);
  nul = false;
  assert.ok(CarMesh.getLedStrip(9, "yoke"), "the second call returns the mesh");
  assert.equal(calls, 2);
});

// #12559: the cockpit Settings fold and its finish rows boot from the lazy race group, and the PRESET row applies
// all five fields before telling anyone.
// C1: a lazy load at readyState "interactive" runs AFTER DOMContentLoaded, so a file that waits for DCL there never
// builds. Each file is evaluated at "interactive" and its fold must exist with no DCL fired.
// C2: setPreset writes every field, then ONE listener round; a throwing listener neither starves the rest nor leaves
// the preset half applied.
{
// The smallest DOM initUI needs: elements exist only once created and given an id (mini-dom invents any id asked
// for, which would trip initUI's "already built" guard).
function fakeDoc(readyState) {
  const ids = new Map(), dcl = [];
  const el = (tag) => {
    const node = {
      tagName: tag, children: [], parentNode: null, attrs: {}, style: {}, hidden: false, textContent: "",
      get id() { return this.attrs.id || ""; },
      set id(v) { this.attrs.id = v; ids.set(v, this); },
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") ids.set(String(v), this); },
      appendChild(c) { return this.insertBefore(c, null); },
      insertBefore(c, before) {
        c.parentNode = this;
        const i = before ? this.children.indexOf(before) : -1;
        this.children.splice(i < 0 ? this.children.length : i, 0, c);
        return c;
      },
      addEventListener() {},
    };
    return node;
  };
  const body = el("body");
  const document = {
    readyState, body,
    getElementById: (id) => ids.get(id) || null,
    createElement: el,
    createTextNode: (t) => ({ textContent: t }),
    addEventListener: (t, fn) => { if (t === "DOMContentLoaded") dcl.push(fn); },
  };
  const panel = el("div"); panel.id = "pm-panel-display"; body.appendChild(panel);
  return { document, dcl, byId: (id) => ids.get(id) || null };
}

function context(document, disk = new Map(), extra = {}) {
  const warns = [];
  const ctx = {
    document,
    GameStore: { store: { raw: (k) => (disk.has(k) ? disk.get(k) : null), rawSet: (k, v) => { disk.set(k, v); return true; } } },
    Log: { info() {}, warn: (...a) => warns.push(a) },
    SettingRow: {
      build: (id) => { const row = document.createElement("div"); row.id = id; return { row }; },
      wire() {}, paint() {},
    },
    ...extra,
  };
  ctx.globalThis = ctx;
  return { ctx, warns };
}

const run = (ctx, file) => loadJs(vm.isContext(ctx) ? ctx : vm.createContext(ctx), file);

function longestWrappedLinePx(text, maxWidthPx, charWidthPx = 7.5) {
  const words = String(text).split(/\s+/).filter(Boolean);
  let line = "", max = 0;
  const flush = () => { max = Math.max(max, line.length * charWidthPx); line = ""; };
  for (const w of words) {
    const trial = line ? line + " " + w : w;
    if (trial.length * charWidthPx > maxWidthPx && line) { flush(); line = w; }
    else line = trial;
  }
  if (line) flush();
  return max;
}

test("HELMET VISOR help explains TEAR tap, films left and hold AUTO, and wraps at 852x393 (#15659)", () => {
  const d = fakeDoc("interactive");
  const { ctx } = context(d.document);
  run(ctx, "js/camera/cockpit-opts.js");
  const row = d.byId("pm-helmet-visor");
  assert.ok(row, "the HELMET VISOR row exists");
  const fold = d.byId("pm-cockpit-body");
  const idx = fold.children.indexOf(row);
  const help = fold.children[idx + 1];
  assert.equal(help?.tagName, "p", "help sits under the row");
  const t = help.textContent || "";
  assert.match(t, /tap TEAR/i);
  assert.match(t, /how many films remain|films remain/i);
  assert.match(t, /hold TEAR.*AUTO/i);
  const CONTENT_W = 700;
  assert.ok(longestWrappedLinePx(t, CONTENT_W) <= CONTENT_W + 1,
    "no wrapped line spills past the Bryce 852x393 settings column");
});

test("cockpit-opts.js evaluated at readyState \"interactive\" builds the COCKPIT fold with no DOMContentLoaded (#12559 C1)", () => {
  const d = fakeDoc("interactive");
  const { ctx } = context(d.document);
  run(ctx, "js/camera/cockpit-opts.js");
  assert.equal(d.dcl.length, 0, "past DCL: waiting for it would wait forever");
  assert.ok(d.byId("pm-cockpit"), "initUI ran: the #pm-cockpit fold exists");
  assert.ok(d.byId("pm-halo"), "the rows are built inside it");
  assert.equal(d.document.body.attrs["data-helmet-visor"] !== undefined, true, "paintVisor ran");
});

test("cockpit-opts.js at \"interactive\" still goes through the Settings lazy gate when one is loaded (#4798, #12559 C1)", () => {
  const d = fakeDoc("interactive"), queued = [];
  const { ctx } = context(d.document, new Map(), { SettingsNav: { lazy: (fn) => queued.push(fn) } });
  run(ctx, "js/camera/cockpit-opts.js");
  assert.equal(d.dcl.length, 0);
  assert.equal(d.byId("pm-cockpit"), null, "not before the gate");
  assert.equal(queued.length, 1, "queued at the gate");
  queued[0]();
  assert.ok(d.byId("pm-cockpit"), "built when the gate flushes");
});

test("a \"loading\" document still waits for DOMContentLoaded (#12559 C1)", () => {
  const d = fakeDoc("loading");
  const { ctx } = context(d.document);
  run(ctx, "js/camera/cockpit-opts.js");
  assert.equal(d.byId("pm-cockpit"), null);
  assert.equal(d.dcl.length, 1);
  d.dcl[0]();
  assert.ok(d.byId("pm-cockpit"));
});

test("cockpit-finishes.js evaluated at readyState \"interactive\" builds the finish rows (#12559 C1)", () => {
  const d = fakeDoc("interactive");
  const { ctx } = context(d.document);
  run(ctx, "js/camera/cockpit-opts.js");   // manifest order: the fold body the finish rows mount into
  run(ctx, "js/camera/cockpit-finishes.js");
  assert.equal(d.dcl.length, 0);
  for (const name of ["wheel", "body", "halo"]) assert.ok(d.byId("pm-ckfinish-" + name), "finish row " + name);
});

function loadOpts(disk) {
  const { ctx, warns } = context(undefined, disk);
  delete ctx.document;
  loadJs(vm.createContext(ctx), "js/camera/cockpit-opts.js", { tail: "\nthis.exported = CockpitOpts;" });
  return { opts: ctx.exported, warns };
}

test("setPreset applies all five fields past a throwing listener, in ONE listener round (#12559 C2)", () => {
  const disk = new Map();
  const { opts, warns } = loadOpts(disk);
  const rounds = [];
  opts.onWheel(() => { throw new Error("boom"); });
  opts.onWheel((name, v) => rounds.push([name, v]));
  assert.equal(opts.setPreset("modern"), "modern");
  assert.equal(opts.body(), "sculpted");
  assert.equal(opts.interior(), "carbon");
  assert.equal(opts.wheel(), "f1");
  assert.equal(opts.seat(), "std");
  assert.equal(opts.haloSize(), opts.HALO_VALUES.indexOf("fairing"));
  assert.equal(disk.get("apex26.cockpitHalo"), "fairing", "the halo is stored too");
  assert.deepEqual(rounds, [["preset", "modern"]], "one round per setPreset, after every field is written");
  assert.equal(warns.length, 1, "the throw is logged, not propagated");
  rounds.length = 0;
  opts.setPreset("historic");
  assert.deepEqual(rounds, [["preset", "historic"]]);
  assert.equal(opts.preset(), "historic");
  rounds.length = 0;
  opts.setSeat("low");
  assert.deepEqual(rounds, [["seat", "low"]], "a single setter still notifies its own field");
});
}

// #12898: F2, F3 and GT keep their own cockpit and camera settings. Runs the real js/camera/cockpit-opts.js, its
// lazy js/camera/cockpit-class.js and js/camera/offsets.js in node vms over one shared store: the F1 keys never move
// (an F1 save loads unchanged), each class reads and writes "<F1 key>.<class>", a reload (a fresh VM on the same store) keeps every class's choice,
// and the rows that do not dress a class car hide for it. No browser (~0.1 s).

function loadClassOpts(store, cls, camTune = { classCar() {} }, search = "") {
  const box = { cls };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, console, CamTune: camTune,
    GameStore: { store: { raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    location: { search },
  });
  vm.runInContext(read("js/camera/cockpit-opts.js") + "\n;this.CockpitOpts = CockpitOpts;", ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  // The lazy half lands later (the class picker's door), so its DOM arrives after CockpitOpts has booted headless.
  const attrs = {};
  ctx.document = { getElementById: (id) => (id === "cs-model" ? { value: box.cls } : null), addEventListener() {},
    body: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } } };
  ctx.queueMicrotask = queueMicrotask;
  vm.runInContext(read("js/camera/cockpit-class.js") + "\n;this.CockpitClass = CockpitClass;", ctx, { filename: absSrc("js/camera/cockpit-class.js") });
  ctx.CockpitClass.bind({ player: null, state: "menu", els: {} }, { F2: {}, F3: {}, GT: {} });
  return { opts: ctx.CockpitOpts, cc: ctx.CockpitClass, box, attrs };
}

test("before the lazy class scope lands every key is the F1 one (an F1 save is never re-keyed)", () => {
  const store = new Map([["apex26.cockpitInterior", "suede"]]);
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, console, location: { search: "" },
    GameStore: { store: { raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false } });
  vm.runInContext(read("js/camera/cockpit-opts.js") + "\n;this.CockpitOpts = CockpitOpts;", ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  assert.equal(ctx.CockpitOpts.carClass(), "");
  assert.equal(ctx.CockpitOpts.interior(), "suede");
  ctx.CockpitOpts.setHelmetEye("high");
  ctx.CockpitOpts.setTurnChaseLead(0.25);
  assert.deepEqual([...store.keys()].sort(), ["apex26.cockpitInterior", "apex26.cockpitTurnChaseLead", "apex26.helmetEye"]);
});

test("an F1 save loads unchanged and the F1 keys are the only ones an F1 session writes", () => {
  const store = new Map([["apex26.cockpitInterior", "suede"], ["apex26.helmetEye", "tucked"], ["apex26.cockpitTurnChaseLead", "0.7"]]);
  const { opts } = loadClassOpts(store, "");
  assert.equal(opts.carClass(), "");
  assert.equal(opts.interior(), "suede");
  assert.equal(opts.helmetEye(), "tucked");
  assert.equal(opts.turnChaseLead(), 0.7);
  opts.setInterior("ribbed");
  opts.setTurnChaseLead(0.2);
  assert.deepEqual([...store.keys()].sort(), ["apex26.cockpitInterior", "apex26.cockpitTurnChaseLead", "apex26.helmetEye"]);
});

test("each class keeps its own interior, helmet eye and turn chasing across a reload", () => {
  const store = new Map([["apex26.cockpitInterior", "suede"]]);
  const a = loadClassOpts(store, "F3");
  assert.equal(a.opts.interior(), "team", "F3's own default, not the F1 pick");
  assert.equal(a.opts.turnChaseLead(), 0.45);
  a.opts.setInterior("classic");
  a.opts.setTurnChaseLead(0.6);
  a.box.cls = "GT";
  assert.equal(a.opts.helmetEye(), "upright", "GT's default eye");
  a.opts.setHelmetEye("high");
  a.box.cls = "F2";
  assert.equal(a.opts.interior(), "carbon");
  assert.equal(store.get("apex26.cockpitInterior.F3"), "classic");
  assert.equal(store.get("apex26.cockpitTurnChaseLead.F3"), "0.6");
  assert.equal(store.get("apex26.helmetEye.GT"), "high");
  assert.equal(store.get("apex26.cockpitInterior"), "suede", "F1's value untouched by class edits");

  const b = loadClassOpts(store, "F3");   // reload
  assert.equal(b.opts.interior(), "classic");
  assert.equal(b.opts.turnChaseLead(), 0.6);
  b.box.cls = "GT";
  assert.equal(b.opts.helmetEye(), "high");
  b.box.cls = "";
  assert.equal(b.opts.interior(), "suede");
  assert.equal(b.opts.turnChaseLead(), 0.4);
});

test("F1-only cockpit rows do not apply to a class car; GT has no interior row", () => {
  const { cc: opts } = loadClassOpts(new Map(), "");
  for (const name of ["wheel", "body", "seat", "halo", "preset", "interior", "helmetEye"]) assert.equal(opts.applies(name, ""), true, name);
  for (const cls of ["F2", "F3", "GT"]) {
    for (const name of ["wheel", "body", "seat", "halo", "preset"]) assert.equal(opts.applies(name, cls), false, cls + " " + name);
    assert.equal(opts.applies("helmetEye", cls), true);
  }
  assert.equal(opts.applies("interior", "F3"), true);
  assert.equal(opts.applies("interior", "GT"), false);
});

test("a class change notifies listeners once and stamps body[data-car-class]; an unknown class reads as F1", () => {
  const { opts, cc, box, attrs } = loadClassOpts(new Map(), "");
  const seen = [];
  opts.onWheel((name, v) => { if (name === "class") seen.push(v); });
  box.cls = "GT"; cc.changed(); cc.changed();
  assert.equal(attrs["data-car-class"], "GT");
  box.cls = "LMP"; cc.changed();
  assert.deepEqual(seen, ["GT", ""]);
  assert.equal(attrs["data-car-class"], undefined);
});

test("in a race the class is the car on track: a class drive names it, none (Time Trial, netplay) is F1", () => {
  const { opts, cc, box } = loadClassOpts(new Map(), "GT");
  const handling = { F2: { k: 2 }, F3: { k: 3 }, GT: { k: 9 } };
  const G = { player: { tyreBaseMods: { drive: handling.F3 } }, state: "race", els: {} };
  cc.bind(G, handling);
  assert.equal(opts.carClass(), "F3", "the drive on track beats the menu pick");
  G.player.tyreBaseMods.drive = null;
  assert.equal(opts.carClass(), "");
  G.state = "menu";
  assert.equal(opts.carClass(), "GT", "back in the menus the picker's value counts");
  box.cls = "";
  assert.equal(opts.carClass(), "");
});

test("CamTune's CAR scope keys a class car as <team>.<class> and F1 as the bare team", () => {
  const disk = new Map();
  const store = { rev: 0, get: (k, d) => (disk.has(k) ? disk.get(k) : d), set: (k, v) => { disk.set(k, v); store.rev++; }, raw: () => null, rawSet() {} };
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, console, GameStore: { store },
    M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) }, Log: { info() {}, warn() {}, debug() {}, error() {} } });
  vm.runInContext(read("js/camera/offsets.js") + "\n;this.CamTune = CamTune;", ctx, { filename: absSrc("js/camera/offsets.js") });
  const T = ctx.CamTune;
  T.bindContext(() => ({ track: "monza", car: "mclaren" }));
  assert.equal(T.context().car, "mclaren", "no class scope bound: the bare team");
  const { box } = loadClassOpts(new Map(), "", T);
  assert.equal(T.context().car, "mclaren");
  box.cls = "GT";
  assert.equal(T.context().car, "mclaren.GT");
  assert.equal(T.context().track, "monza");
  box.cls = "F2";
  assert.equal(T.context().car, "mclaren.F2");
});

test("?turnchase= overrides a class car's TURN CHASING as it does F1's, and never writes a key", () => {
  const store = new Map([["apex26.cockpitTurnChaseLead.GT", "0.6"]]);
  const { opts } = loadClassOpts(store, "GT", undefined, "?turnchase=off");
  assert.equal(opts.carClass(), "GT");
  assert.equal(opts.turnChaseLead(), 0);
  assert.equal(store.get("apex26.cockpitTurnChaseLead.GT"), "0.6");
});

test("css/settings.css hides exactly the rows a class car does not have, inside its layer", () => {
  const css = read("css/settings.css");
  const at = css.indexOf("/* CLASS CARS (#12898");
  const end = css.indexOf("} /* @layer components */", at);
  assert.equal(at > 0 && end > at, true, "the class rules sit inside @layer components");
  const rules = css.slice(at, end);
  const ids = (re) => new Set([...rules.matchAll(re)].flatMap((m) => m[1].split(/,\s*/)));
  const any = ids(/body\[data-car-class\] :is\(([^)]*)\)/g);
  const gt = ids(/body\[data-car-class="GT"\] :is\(([^)]*)\)/g);
  const missing = (set, want) => want.filter((id) => !set.has(id));
  // The F1-only option rows are the ones cockpit-class.js says do not apply to a class car.
  const { cc } = loadClassOpts(new Map(), "F2");
  const f1Only = ["wheel", "body", "seat", "halo", "pillar", "preset"];
  assert.deepEqual(f1Only.filter((n) => cc.applies(n, "F2")), []);
  assert.deepEqual(missing(any, ["#pm-ckpreset", "#pm-ckwheel", "#pm-ckbody", "#pm-ckseat", "#pm-halo", "#pm-ckpillar", "#ckpreview", "#pm-last-lap-energy", "#pm-energy-forecast"]), []);
  assert.deepEqual([cc.applies("interior", "GT"), cc.applies("interior", "F3")], [false, true]);
  assert.deepEqual(missing(gt, ["#pm-ckint", "#pm-ckint + p", "#pm-aero", "#pm-aero + p"]), []);
  const dom = read("index.html") + read("js/camera/cockpit-opts.js") + read("js/camera/cockpit-preview.js");
  assert.deepEqual([...any, ...gt].filter((s) => !s.includes("+") && dom.indexOf('"' + s.slice(1) + '"') < 0), [], "every hidden id is real DOM");
});

// ── F2 / F3 WHEELS IN THE F1 COCKPIT (#12955; Bryce 2026-12-17: "make sure the f2 f3 cockpit and wheel options
// are available in f1 cockpit camera mode"). WHEEL gains F2 and F3, which draw the car-studio class wheel
// (car-studio/race.mjs cockpitWheel) through CockpitRig.classWheel, dressed by WHEEL TRIM / GRIPS / DASH.
function ckOpts(disk = {}, search = "") {
  const store = new Map(Object.entries(disk));
  const ctx = vm.createContext({
    GameStore: { store: { raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {} }, location: { search },
  });
  vm.runInContext(read("js/camera/cockpit-opts.js") + "\n;this.CockpitOpts = CockpitOpts;", ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  return { opts: ctx.CockpitOpts, store };
}

const ckCtx = { Log: { info() {}, warn() {}, error() {} }, GaragePrims: { block() {} } };
ckCtx.window = ckCtx;
vm.createContext(ckCtx);
runFiles(ckCtx, ["js/core/mat4.js", "js/physics/consts.js", "js/car/car-materials.js", "js/car/cockpit-rig.js", "js/camera/cockpit-class.js"]);
const { rig: ckRig, surfaces: ckSurf } = vm.runInContext("({ rig: CockpitRig, surfaces: CarMaterials.SURFACES })", ckCtx);

function ckGfx() {
  const made = [], freed = [], draws = [];
  return { made, freed, draws, createMesh(d) { const m = { d }; made.push(m); return m; }, freeMesh(m) { freed.push(m); },
    draw(m, mat, opt) { draws.push({ m, mat: Array.from(mat), opt }); } };
}

test("WHEEL gains F2 and F3; the defaults, old saves and screenless wheels are unchanged", () => {
  const { opts, store } = ckOpts();
  assert.deepEqual([...opts.CHOICES.wheel.values], ["f1", "gt", "butterfly", "yoke", "endurance", "retro", "round", "f2", "f3", "spar", "dish", "dshape", "none"]);
  assert.deepEqual([opts.CHOICES.wheel.labels.f2, opts.CHOICES.wheel.labels.f3], ["F2", "F3"]);
  assert.deepEqual([opts.wheel(), opts.wheelClass(), opts.wheelProfile().key], ["f1", "", "standard|standard|standard"], "an untouched install");
  for (const w of ["f1", "gt", "butterfly", "yoke", "endurance", "retro", "round", "none"]) assert.equal(ckOpts({ "apex26.cockpitWheel": w }).opts.wheel(), w, w + " still loads");
  assert.deepEqual(["f2", "f3", "round", "none"].map((w) => opts.wheelHasScreen(w)), [true, true, false, false], "the class wheels carry gear and speed");
  assert.deepEqual(["f2", "f3", "f1"].map((w) => opts.wheelClass(w)), ["F2", "F3", ""]);
  opts.setWheel("f3");
  assert.equal(store.get("apex26.cockpitWheel"), "f3");
  assert.equal(ckOpts(Object.fromEntries(store)).opts.wheelClass(), "F3", "a stored F3 survives a reload");
});

test("WHEEL TRIM, GRIPS and DASH persist under apex26.cockpitWheel*, validate, and take ?ck URL overrides", () => {
  const { opts, store } = ckOpts();
  const p0 = opts.wheelProfile();
  assert.equal(opts.wheelProfile(), p0, "cached: the per-frame read allocates nothing");
  assert.ok(Object.isFrozen(p0));
  assert.equal(opts.setChoice, undefined);
  const C = opts.CHOICES;
  assert.deepEqual([[...C.wheelTrim.values], [...C.wheelGrip.values], [...C.wheelDash.values]],
    [["standard", "ice", "ember", "lime"], ["standard", "sport", "endurance"], ["standard", "contrast", "minimal"]], "car-studio/profiles.mjs choices");
  const disk = { "apex26.cockpitWheelTrim": "ember", "apex26.cockpitWheelGrip": "sport", "apex26.cockpitWheelDash": "minimal" };
  const saved = ckOpts(disk).opts.wheelProfile();
  assert.deepEqual([saved.trim, saved.wheel, saved.dash], ["ember", "sport", "minimal"]);
  const bad = ckOpts({ "apex26.cockpitWheelTrim": "banana", "apex26.cockpitWheelDash": "neon" }).opts.wheelProfile();
  assert.deepEqual([bad.trim, bad.dash], ["standard", "standard"], "an unknown value falls back");
  const url = ckOpts(disk, "?ckwheel=f2&cktrim=ice&ckgrip=endurance&ckdash=contrast").opts;
  assert.deepEqual([url.wheel(), url.wheelProfile().key], ["f2", "ice|endurance|contrast"], "shot URLs");
  assert.equal(store.size, 0, "reading writes nothing");
});

test("every F2/F3 wheel the car studio builds fits the F1 mount at every seat, with distinct looks", () => {
  const S = ckRig.CLASS_SCALE, { opts } = ckOpts(), seen = new Map();
  for (const id of ["F2", "F3"]) for (const trim of ["standard", "ice", "ember", "lime"]) for (const grip of ["standard", "sport", "endurance"]) for (const dash of ["standard", "contrast", "minimal"]) {
    const w = cockpitWheel(id, { surfaces: ckSurf, profile: { trim, wheel: grip, dash } });
    const { pos, nrm, idx, mat } = w.data;
    assert.ok(pos.length > 300 && pos.every(Number.isFinite) && nrm.every(Number.isFinite), `${id}/${trim}/${grip}: finite geometry`);
    assert.ok(idx.every((i) => i < pos.length / 3) && mat.length === pos.length / 3, `${id}: valid indices and per-vertex surfaces`);
    let mnX = 0, mxX = 0, mnY = 0, mxY = 0, mnZ = 0;
    for (let i = 0; i < pos.length; i += 3) {
      mnX = Math.min(mnX, pos[i]); mxX = Math.max(mxX, pos[i]); mnY = Math.min(mnY, pos[i + 1]); mxY = Math.max(mxY, pos[i + 1]); mnZ = Math.min(mnZ, pos[i + 2]);
    }
    // The rig-unit bounds the F1 wheels keep (cockpit-wheels.test.mjs): hands, near plane, below the eye.
    assert.ok(mxX * S <= 0.224 && mnX * S >= -0.224 && mnZ * S >= -0.072, `${id}/${grip}: inside the F1 wheel footprint`);
    for (const seat of opts.CHOICES.seat.values) {
      const L = opts.layout(id.toLowerCase(), seat);
      assert.ok(mxY * S * L.wheelS + L.wheelY < L.eyeU && mnY * S * L.wheelS + L.wheelY > L.eyeU - 0.35, `${id}/${seat}: the rim sits in view below the eye`);
    }
    let ck = 0;
    for (let i = 0; i < w.data.col.length; i++) ck = (ck * 31 + Math.round(w.data.col[i] * 1e4)) % 1e9;
    for (let i = 0; i < pos.length; i++) ck = (ck * 31 + Math.round(pos[i] * 1e5)) % 1e9;
    seen.set(`${id}/${trim}/${grip}/${dash}`, `${pos.length}:${ck}`);
  }
  assert.notEqual(seen.get("F2/standard/standard/standard"), seen.get("F2/ice/standard/standard"), "trim recolours");
  assert.notEqual(seen.get("F2/standard/standard/standard"), seen.get("F2/standard/sport/standard"), "grip reshapes");
  assert.notEqual(seen.get("F2/standard/standard/standard"), seen.get("F2/standard/standard/minimal"), "dash relays out");
});

test("the class wheel draws its body, shift lights and four digits at the hub, and frees its meshes", () => {
  const w = cockpitWheel("F3", { surfaces: ckSurf, profile: { trim: "lime", wheel: "standard", dash: "contrast" } });
  const gfx = ckGfx(), hub = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0.7, 0.26, 1]);
  const mul = (o, a, b) => { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const paint = { tag: "paint" }, display = { tag: "fx" };
  w.draw(gfx, hub, paint, display, mul, { rpm: 0.5, v: 187, gear: 4, mph: false });
  assert.equal(gfx.draws[0].opt, paint);
  assert.deepEqual(gfx.draws[0].mat, Array.from(hub));
  assert.equal(gfx.draws.length, 1 + 1 + 4, "wheel, the lit LED bank, gear + three speed digits");
  gfx.draws.length = 0;
  w.draw(gfx, hub, paint, display, mul, { rpm: 0, v: 7, gear: 10, mph: true });
  assert.equal(gfx.draws.length, 1 + 2, "no lights, neutral and one digit");
  const n = gfx.made.length;
  w.draw(gfx, hub, paint, display, mul, { rpm: 0, v: 7, gear: 10, mph: true });
  assert.equal(gfx.made.length, n, "uploads are cached");
  w.release();
  assert.equal(gfx.freed.length, n);
});

test("CockpitRig.classWheel loads lazily, keys on class + profile, and draws at CLASS_SCALE", () => {
  const gfx = ckGfx();
  ckRig.init(gfx);
  assert.equal(ckRig.classWheel("f1", {}), null, "an F1 wheel never touches the class module");
  const built = [], released = [];
  ckRig.useClassModule({ cockpitWheel(id, o) { const w = { id, o, release: () => released.push(w), draw: (...a) => (w.args = a) }; built.push(w); return w; } });
  const p = { key: "ice|sport|minimal", trim: "ice", wheel: "sport", dash: "minimal" };
  const a = ckRig.classWheel("f2", p);
  assert.deepEqual([a.id, a.o.profile, a.o.surfaces], ["F2", p, ckSurf]);
  assert.equal(ckRig.classWheel("f2", p), a, "one build per key");
  const b = ckRig.classWheel("f3", p);
  assert.deepEqual([b.id, released], ["F3", [a]], "a new class frees the old wheel");
  const mat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0.7, 0.26, 1]);
  ckRig.drawClassWheel(b, mat, { p: 1 }, { fx: 1 }, { rpm: 1e6, gear: 5, speed: 40 }, 144, true);
  const [g, hub, , , , s] = b.args;
  assert.equal(g, gfx);
  assert.deepEqual([hub[0], hub[5], hub[10], hub[12], hub[13]].map((x) => +x.toFixed(4)), [ckRig.CLASS_SCALE, ckRig.CLASS_SCALE, ckRig.CLASS_SCALE, 0.5, 0.7]);
  assert.deepEqual([s.v, s.gear, s.mph, s.rpm > 1], [144, 5, true, true]);
  const hands = ckRig.getCockpitHands();
  assert.ok(hands.d.pos.length > 0, "the rig's gloves build alone");
  ckRig.init({ createMesh: (d) => ({ d }) });
  assert.deepEqual([released.includes(b), gfx.freed.includes(hands)], [true, true], "a re-init frees the class wheel and the gloves on the old backend");
  assert.doesNotThrow(() => { ckRig.classWheel("f2", p); ckRig.init({ createMesh: (d) => ({ d }) }); }, "a backend with no freeMesh never throws");
  ckRig.useClassModule(null);
});

test("a failed class-wheel import draws the F1 wheel until the next init, which retries once", () => {
  ckRig.init(ckGfx());
  ckRig.useClassModule({});                                         // what classWheel's import failure stores
  assert.equal(ckRig.classWheel("f2", { key: "k" }), null, "no class wheel: the caller keeps the F1 wheel");
  assert.equal(ckRig.classWheel("f3", { key: "k" }), null, "and no import retry every frame");
  ckRig.useClassModule({ cockpitWheel: (id) => ({ id, release() {} }) });
  ckRig.init(ckGfx());                                              // a loaded module survives a re-init
  assert.equal(ckRig.classWheel("f2", { key: "k" }).id, "F2");
  ckRig.useClassModule({});
  ckRig.init(ckGfx());                                              // a failed one is cleared for one more try
  const warned = [], warn = ckCtx.Log.warn;
  ckCtx.Log.warn = (...a) => warned.push(a[1]);
  try {
    assert.equal(ckRig.classWheel("f2", { key: "k" }), null, "the retry fails here too (no document in this VM)");
    assert.equal(ckRig.classWheel("f2", { key: "k" }), null);
    assert.deepEqual(warned, ["F2/F3 cockpit wheel unavailable"], "one retry per init, logged once");
  } finally { ckCtx.Log.warn = warn; ckRig.useClassModule(null); }
});
