// Mesh features for #12966: the default cockpit gains a carbon rim with suede grips,
// rotary dials, paddles and the shift strip; tub padding and an opening lip; a
// titanium hoop with a V pillar option (SINGLE default since #13656); dash stalks and mirror housings. New body, wheel,
// halo and interior choices keep the shipped defaults and the old saved values.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { resolve } from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { loadCar3D } from "../../tools/car/cockpit-pale-sweep.mjs";
import { frameLid, writeLidPng } from "../../tools/shot/helmet-lid-frame.mjs";

const LIV = { c1: [0.8, 0.1, 0.1], c2: [0.9, 0.9, 0.9], accent: [1, 0.8, 0] };

function loadOpts(disk, search = "") {
  const store = new Map(Object.entries(disk || {}));
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, console,
    GameStore: { store: { raw: (k) => (store.has(k) ? store.get(k) : null), rawSet: (k, v) => { store.set(k, v); return true; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    location: { search },
  });
  vm.runInContext(read("js/camera/cockpit-opts.js") + "\n;this.CockpitOpts = CockpitOpts;", ctx, { filename: absSrc("js/camera/cockpit-opts.js") });
  return { opts: ctx.CockpitOpts, store };
}

function loadMesh() {
  const ctx = { Log: { info() {}, warn() {}, error() {} }, GaragePrims: { block() {} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/physics/consts.js"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(read("js/car/car-materials.js") + "\n;this.CarMaterials = CarMaterials;", ctx, { filename: absSrc("js/car/car-materials.js") });
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js") + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
  ctx.CarMesh.init({ createMesh(d) { return { d }; }, freeMesh() {} });
  return ctx.CarMesh;
}

const near = (c, r, i, eps = 0.02) => Math.abs(c[i] - r[0]) < eps && Math.abs(c[i + 1] - r[1]) < eps && Math.abs(c[i + 2] - r[2]) < eps;
function countCol(d, rgb) {
  let n = 0;
  for (let i = 0; i < d.col.length; i += 3) if (near(d.col, rgb, i)) n++;
  return n;
}

function hitRay(mesh, start, end) {
  const dir = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const pos = mesh.pos, idx = mesh.idx;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const p = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-8) continue;
    const s = [(start[0] - pos[a]) / det, (start[1] - pos[a + 1]) / det, (start[2] - pos[a + 2]) / det];
    const u = s[0] * p[0] + s[1] * p[1] + s[2] * p[2];
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2];
    if (v < 0 || u + v > 1) continue;
    const w = e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2];
    if (w > 0.02 && w < 1) return true;
  }
  return false;
}

function partSlice(mesh, name) {
  let start = 0;
  for (const part of mesh.parts) {
    if (part.name === name) return { pos: mesh.pos.slice(start * 3, (start + part.vertices) * 3), idx: null, from: start, count: part.vertices };
    start += part.vertices;
  }
  return null;
}

test("the default wheel mesh has a carbon rim, suede grips, rotary dials, paddles and a shift strip", () => {
  const CarMesh = loadMesh();
  const d = CarMesh.getCockpitWheel(LIV, "f1").d;
  assert.ok(countCol(d, [0.09, 0.095, 0.105]) > 40, "carbon rim structure");
  assert.ok(countCol(d, [0.36, 0.22, 0.14]) > 40, "suede grip pads");
  assert.ok(countCol(d, [0.13, 0.14, 0.16]) > 8, "shift paddles");
  let rotary = 0;
  for (let i = 0; i < d.pos.length; i += 3)
    if (Math.abs(d.pos[i + 1] + 0.063) < 0.02 && d.pos[i + 2] < -0.02 && Math.abs(d.pos[i]) < 0.08) rotary++;
  assert.ok(rotary > 12, "rotary dials on the fascia");
  const led = CarMesh.getLedStrip(8, "f1").d;
  assert.equal(led.pos.length / 3, 15 * 9, "fifteen LED lenses");
  let lit = 0;
  for (let i = 0; i < led.col.length; i += 3) if (led.col[i] + led.col[i + 1] + led.col[i + 2] > 1.2) lit++;
  assert.ok(lit > 20, "the ramp lights the strip");
});

test("the tub carries side padding, a rear headrest and an inner opening lip", () => {
  const d = loadMesh().getCockpitCabin("carbon", LIV).d;
  assert.ok(countCol(d, [0.24, 0.16, 0.13]) > 8, "suede side head protection");
  assert.ok(countCol(d, [0.48, 0.50, 0.53]) > 8, "metal inner cockpit-opening edge");
  let rest = 0;
  for (let i = 0; i < d.pos.length; i += 3) if (d.pos[i + 1] > 0.74 && d.pos[i + 2] < -0.6) rest++;
  assert.ok(rest > 8, "rear headrest pad behind the driver");
});

test("dash stalks have housings, and the cockpit mirrors keep a stalk and a housing", () => {
  const dash = loadMesh().getCockpitDash().d;
  assert.ok(countCol(dash, [0.33, 0.34, 0.37]) > 8, "stalk switch housings");
  let stalk = 0;
  for (let i = 0; i < dash.pos.length; i += 3)
    if (Math.abs(dash.pos[i]) > 0.05 && Math.abs(dash.pos[i]) < 0.12 && dash.pos[i + 2] > 0.08 && dash.pos[i + 2] < 0.17) stalk++;
  assert.ok(stalk > 4, "column stalks between the hub and the housings");
  const { Car3D } = loadCar3D();
  const mesh = Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo: 2, noWheels: true, noDriver: true, measure: true });
  const mirrors = partSlice(mesh, "mirrors");
  assert.ok(mirrors, "mirror part");
  // Cockpit housings sit at y 0.74–0.82, x 0.49–0.71. The stalk root is buried
  // in the shoulder at y 0.655, so it shares the housing's x and is told apart by height.
  let housing = 0, arm = 0;
  for (let i = 0; i < mirrors.pos.length; i += 3) {
    const x = Math.abs(mirrors.pos[i]), y = mirrors.pos[i + 1];
    if (x > 0.55 && y > 0.74) housing++;
    else if (x > 0.48 && y > 0.64 && y < 0.72) arm++;
  }
  assert.ok(housing > 8, "mirror housings outboard");
  assert.ok(arm > 4, "mirror stalks between the tub and the housing");
});

test("the default halo is titanium, and the V pillar misses the phone centre ray on every hoop", () => {
  const { Car3D } = loadCar3D(), { opts } = loadOpts({});
  const metal = Car3D.SURFACES.metal, paint = Car3D.SURFACES.paint, carbon = Car3D.SURFACES.carbon;
  // V is opt-in since #13656 (SINGLE is the default); every hoop keeps the clear-centre V.
  const build = (halo) => Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo, pillar: "v", noWheels: true, noDriver: true, measure: true });
  const std = build(2), blade = build(5), titan = build(6), spine = build(7), fair = build(4);
  const haloMat = (mesh) => {
    const sl = partSlice(mesh, "cockpit");
    const out = new Set();
    for (let v = sl.from; v < sl.from + sl.count; v++) out.add(mesh.mat[v]);
    return out;
  };
  assert.ok(haloMat(std).has(metal), "standard hoop is titanium");
  assert.ok(haloMat(blade).has(paint), "blade hoop is painted");
  const girth = (mesh) => {
    const sl = partSlice(mesh, "cockpit");
    let m = 0;
    for (let i = 0; i < sl.pos.length; i += 3) if (sl.pos[i + 1] > 1) m = Math.max(m, Math.abs(sl.pos[i]));
    return m;
  };
  assert.ok(girth(titan) > girth(std) + 0.004, "titanium tube is fatter than the standard hoop");
  assert.ok(haloMat(fair).has(carbon), "faired roof stays carbon");
  assert.ok(spine.pos.some((v, i) => i % 3 === 0 && Math.abs(v) > 0.06 && spine.pos[i + 1] < 0.9), "spine pillar stands wider");
  for (const halo of [1, 2, 3, 4, 5, 6, 7]) {
    const mesh = halo === 2 ? std : halo === 4 ? fair : halo === 5 ? blade : halo === 6 ? titan : halo === 7 ? spine : build(halo);
    const sl = partSlice(mesh, "cockpit");
    const sub = { pos: mesh.pos.slice(sl.from * 3, (sl.from + sl.count) * 3), idx: [] };
    for (let t = 0; t < mesh.idx.length; t += 3) {
      const a = mesh.idx[t], b = mesh.idx[t + 1], c = mesh.idx[t + 2];
      if (a >= sl.from && a < sl.from + sl.count) sub.idx.push(a - sl.from, b - sl.from, c - sl.from);
    }
    for (const seat of opts.CHOICES.seat.values) {
      const L = opts.layout("f1", seat);
      assert.equal(hitRay(sub, [0, L.eyeU, L.eyeF], [0, L.eyeU, L.eyeF + 3]), false, `halo ${halo}/${seat}: pillar blocks the screen centre`);
    }
  }
});

test("HALO PILLAR SINGLE (#13656, the default) puts the pre-#12966 centre post on the x = 0 ray of every hoop; V is the option", () => {
  const { Car3D } = loadCar3D(), { opts } = loadOpts({});
  const build = (halo, pillar) => Car3D.build(LIV.c1, LIV.c2, { cockpit: true, halo, pillar, noWheels: true, noDriver: true, measure: true });
  const cockpitSub = (mesh) => {
    const sl = partSlice(mesh, "cockpit");
    const sub = { pos: mesh.pos.slice(sl.from * 3, (sl.from + sl.count) * 3), idx: [] };
    for (let t = 0; t < mesh.idx.length; t += 3) {
      const a = mesh.idx[t], b = mesh.idx[t + 1], c = mesh.idx[t + 2];
      if (a >= sl.from && a < sl.from + sl.count) sub.idx.push(a - sl.from, b - sl.from, c - sl.from);
    }
    return sub;
  };
  for (const halo of [1, 2, 3, 4, 5, 6, 7]) {
    const v = build(halo, "v"), unset = build(halo), single = build(halo, "centre");
    assert.deepEqual(Array.from(unset.pos), Array.from(single.pos), `halo ${halo}: no pillar option builds SINGLE`);
    assert.notDeepEqual(Array.from(single.pos), Array.from(v.pos), `halo ${halo}: V swaps the post`);
    const sub = cockpitSub(unset);
    for (const seat of opts.CHOICES.seat.values) {
      const L = opts.layout("f1", seat);
      assert.equal(hitRay(sub, [0, L.eyeU, L.eyeF], [0, L.eyeU, L.eyeF + 3]), true, `halo ${halo}/${seat}: SINGLE is a centre post`);
    }
  }
  assert.equal(build(0, "centre").pos.length, build(0).pos.length, "no halo, no post");
  assert.equal(opts.pillar(), "centre", "a save with no pillar key loads SINGLE");
  assert.equal(loadOpts({ "apex26.cockpitHalo": "fairing" }).opts.pillar(), "centre", "an old save keeps its halo and gets SINGLE");
  assert.deepEqual([opts.CHOICES.pillar.labels.centre, opts.CHOICES.pillar.labels.v], ["SINGLE", "V"]);
  assert.equal(loadOpts({}, "?ckpillar=v").opts.pillar(), "v");
  assert.equal(loadOpts({ "apex26.cockpitPillar": "bogus" }).opts.pillar(), "centre", "an unknown save falls back to SINGLE");
  const { opts: o2, store } = loadOpts({});
  o2.setPillar("v");
  assert.equal(store.get("apex26.cockpitPillar"), "v");
  assert.equal(loadOpts(Object.fromEntries(store)).opts.pillar(), "v");
});

test("new body, wheel, halo and interior choices are labelled, saved, and URL-addressable; old values still load", () => {
  const fresh = loadOpts({});
  assert.deepEqual([fresh.opts.wheel(), fresh.opts.body(), fresh.opts.interior(), fresh.opts.haloSize(), fresh.opts.seat()], ["f1", "standard", "carbon", 2, "fwd"]);
  assert.equal(loadOpts({ "apex26.cockpitWheel": "retro", "apex26.cockpitBody": "sculpted", "apex26.cockpitInterior": "classic", "apex26.cockpitHalo": "fairing" }).opts.wheel(), "retro");
  assert.equal(loadOpts({ "apex26.cockpitBody": "wide" }).opts.body(), "wide");
  assert.equal(loadOpts({ "apex26.cockpitHalo": "1" }).opts.haloSize(), 2);
  const url = loadOpts({}, "?ckwheel=spar&ckbody=narrow&ckint=quilted&halo=titanium").opts;
  assert.deepEqual([url.wheel(), url.body(), url.interior(), url.haloSize()], ["spar", "narrow", "quilted", 6]);
  assert.equal(url.CHOICES.wheel.labels.spar, "SPAR");
  assert.equal(url.CHOICES.body.labels.flared, "FLARED");
  assert.equal(url.CHOICES.interior.labels.alcantara, "ALCANTARA");
  assert.equal(url.HALO_LABELS.spine, "SPINE");
  const { opts, store } = loadOpts({});
  opts.setWheel("dish"); opts.setBody("raised"); opts.setInterior("alcantara"); opts.setHalo("blade");
  assert.deepEqual([store.get("apex26.cockpitWheel"), store.get("apex26.cockpitBody"), store.get("apex26.cockpitInterior"), store.get("apex26.cockpitHalo")], ["dish", "raised", "alcantara", "blade"]);
  assert.equal(loadOpts(Object.fromEntries(store)).opts.wheel(), "dish");
});

test("every wheel stays inside the 852×393 cockpit frame at every seat", () => {
  const CarMesh = loadMesh(), { opts } = loadOpts({});
  // Shipped cockpit lens: fov-mode.js cockpit base 64°. The aim drops 0.15 m over 30 m.
  const vFov = 64 * Math.PI / 180, aspect = 852 / 393, tV = Math.tan(vFov / 2), tH = tV * aspect;
  const pitch = Math.atan2(-0.15, 30), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const project = (p, L) => {
    const dx = p[0], dy = p[1] - L.eyeU, dz = p[2] - L.eyeF;
    const z = dz * cp - dy * sp, y = dy * cp + dz * sp;
    return { z, nx: dx / (z * tH), ny: y / (z * tV) };
  };
  const inside = (w, seat) => {
    const d = CarMesh.getCockpitWheel(LIV, w).d, L = opts.layout(w, seat);
    let n = 0, out = 0, worst = 0;
    const hub = project([0, L.wheelY, L.wheelZ], L);
    for (let i = 0; i < d.pos.length; i += 3) {
      const q = project([d.pos[i] * L.wheelS, L.wheelY + d.pos[i + 1] * L.wheelS, L.wheelZ + d.pos[i + 2] * L.wheelS], L);
      if (q.z < 0.2) { out++; continue; }
      n++;
      worst = Math.max(worst, Math.abs(q.nx), Math.abs(q.ny));
      if (Math.abs(q.nx) > 1 || Math.abs(q.ny) > 1) out++;
    }
    return { hub, out, n, worst };
  };
  const shipped = inside("f1", "std");
  assert.ok(Math.abs(shipped.hub.nx) < 0.45 && Math.abs(shipped.hub.ny) < 0.85, "the f1 hub sits in the frame");
  for (const w of CarMesh.COCKPIT_WHEELS) {
    const d = CarMesh.getCockpitWheel(LIV, w).d;
    for (const seat of opts.CHOICES.seat.values) {
      const r = inside(w, seat);
      assert.ok(r.hub.z > 0.35 && Math.abs(r.hub.nx) < 0.55 && Math.abs(r.hub.ny) < 0.9, `${w}/${seat}: hub leaves the frame (${r.hub.nx.toFixed(2)}, ${r.hub.ny.toFixed(2)})`);
      assert.ok(r.out <= shipped.out + 8, `${w}/${seat}: ${r.out} verts outside the 852×393 frame, shipped f1 has ${shipped.out}`);
    }
    if (w !== "round" && w !== "retro") {
      const lcd = d.pos.some((v, i) => i % 3 === 0 && Math.abs(v + 0.056) < 0.01 && Math.abs(d.pos[i + 1] + 0.01) < 0.01);
      assert.ok(lcd, `${w} keeps the live LCD`);
    }
  }
});

test("the driver's helmet lid reads at 852×393; the peak and spoiler cover pixels, the endplates do not", async () => {
  const shot = frameLid();
  const dir = resolve(ROOT, "artifacts/helmet-lid");
  const { file } = await writeLidPng(dir, shot);
  assert.ok(shot.lidFraction > 0.2, `lid covers ${(shot.lidFraction * 100).toFixed(1)}% of 852×393 (${file})`);
  assert.ok(shot.peak > 200, `visor peak covers ${shot.peak} px`);
  assert.ok(shot.spoiler > 80, `spoiler covers ${shot.spoiler} px`);
  assert.equal(shot.endplate, 0, "the 4 mm endplate fins are not built");
  assert.equal(shot.tris, 278, `aero is ${shot.tris} tris after dropping the fins`);
});
