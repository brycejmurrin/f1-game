// No sign in the garage may have a prop mounted in front of it.
//
// Twice in one week a wall sign shipped partly hidden, and only a screenshot
// caught it: the side-wall service gantry ran its shelf and clips through the
// wordmark band (top third of every wordmark gone, the middle one notched),
// and before that the hose booms hung a reel drum across the middle wordmark.
// A third defect had never been seen at all — the live telemetry traces were
// quads at the wall plane BEHIND the 0.19 m monitor bank, so the animation
// they carried was drawn into a block and never reached a pixel.
//
// The rule: for every wall-mounted dress or live quad (the floor decals are
// exempt — things stand on them by design), rasterise the quad into a grid
// and count the cells behind any opaque triangle that lies within HALF A METRE
// in front of the quad's plane. Half a metre is the "mounted on the same
// wall" band: a bracket, shelf, bezel or rail there hides the sign from every
// eye in the bay, so the check needs no camera. Props further out hide a sign
// only from some presets, and that is a screenshot's job.
//
// The scene is built in a VM with a recording Gfx, exactly as
// garage-mesh.test.mjs does, plus a 2D canvas and a LiveryTex that accept any
// call and never throw — the atlas paint is not the subject, the quads are.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const NEAR = 0.6;      // metres in front of the sign's plane that count as "mounted over it"
const MAX_PCT = 5;     // the coverage a sign may lose before it reads as cut
const GX = 60, GY = 12;

function harness() {
  const meshes = [];
  const gfx = {
    createMesh(d) { meshes.push({ ...d, tex: false }); return { id: meshes.length }; },
    createTexMesh(d) { meshes.push({ ...d, tex: true }); return { id: meshes.length }; },
    freeMesh() {}, freeTexture() {}, createTexture() { return { id: 1 }; },
    draw() {}, drawDecal() {}, drawGlow() {},
  };
  // Stubs that accept anything and never leak a Proxy into a string.
  const prim = { [Symbol.toPrimitive]: () => "", toString: () => "", valueOf: () => 0, then: undefined };
  const anyFn = () => new Proxy(function () {}, {
    get: (t, k) => (k in prim ? prim[k] : k === "length" ? 0 : anyFn()), apply: () => undefined });
  const ctx2d = () => new Proxy({}, { get: (t, k) => {
    if (k in prim) return prim[k];
    if (k === "measureText") return () => ({ width: 10 });
    if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
    if (k === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
    if (k === "canvas") return { width: 1024, height: 1024 };
    return () => undefined; }, set: () => true });
  const document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d(), toDataURL: () => "" }) };
  const LiveryTex = new Proxy({}, { get: (t, k) => (k in prim ? prim[k] : k === "onMarkChange" ? undefined : anyFn()) });
  const warnings = [];
  const ctx = vm.createContext({
    document, LiveryTex, console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array,
    Uint32Array, isFinite, parseFloat, parseInt, Date,
    Log: { info() {}, warn: (...a) => warnings.push(a.join(" ")), error: (...a) => warnings.push(a.join(" ")), debug() {}, enabled: () => false },
  });
  withM4(ctx);
  for (const f of ["js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-equipment.js",
                   "js/garage/scene-live.js", "js/garage/scene-dress.js", "js/garage/experience.js", "js/garage/scene.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  // Record the gantry's real call so the ray-cast below rebuilds exactly it.
  const gantry = [];
  vm.runInContext(`{ const f = GarageEquipment.monitorGantry;
    GarageEquipment.monitorGantry = (out, ...a) => { __gantry.push(a); return f(out, ...a); };
    __gantryBuild = (a) => { const o = { pos: [], nrm: [], col: [], idx: [] }; f(o, ...a); return o; }; }`,
  Object.assign(ctx, { __gantry: gantry }));
  const GarageScene = vm.runInContext("GarageScene", ctx);
  GarageScene.init(gfx);
  return { GarageScene, meshes, warnings, gantry, gantryBuild: ctx.__gantryBuild };
}

const TEAM = { id: "mclaren", name: "McLaren", short: "MCL",
               drivers: [{ name: "A", code: "AAA", num: 4 }, { name: "B", code: "BBB", num: 81 }] };
const LIV = { c1: [0.95, 0.45, 0.05], c2: [0.05, 0.05, 0.06] };

// Wall quads (4 verts each, a shared normal) and every opaque triangle.
function collect(meshes) {
  const quads = [], tris = [];
  for (const m of meshes) {
    if (m.tex) {
      for (let v = 0; v + 3 < m.pos.length / 3; v += 4) {
        const n = [m.nrm[v * 3], m.nrm[v * 3 + 1], m.nrm[v * 3 + 2]];
        if (Math.abs(n[1]) > 0.5) continue;
        const P = [];
        for (let k = 0; k < 4; k++) P.push([m.pos[(v + k) * 3], m.pos[(v + k) * 3 + 1], m.pos[(v + k) * 3 + 2]]);
        quads.push({ n, P });
      }
    } else if (m.idx) {
      for (let i = 0; i + 2 < m.idx.length; i += 3)
        tris.push([0, 1, 2].map((k) => { const j = m.idx[i + k]; return [m.pos[j * 3], m.pos[j * 3 + 1], m.pos[j * 3 + 2]]; }));
    }
  }
  return { quads, tris };
}

const inTri = (px, py, A, B, C) => {
  // An edge-on face projects to a line: a degenerate triangle covers nothing.
  if (Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) < 1e-7) return false;
  const s1 = (B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0]);
  const s2 = (C[0] - B[0]) * (py - B[1]) - (C[1] - B[1]) * (px - B[0]);
  const s3 = (A[0] - C[0]) * (py - C[1]) - (A[1] - C[1]) * (px - C[0]);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
};

// Percentage of the quad's cells that sit behind near geometry.
function coverage(q, tris) {
  const a = q.n[0] ? 0 : 2, sgn = q.n[a] > 0 ? 1 : -1, plane = q.P[0][a];
  const b = a === 0 ? 2 : 0, c = 1;
  const lo = [Math.min(...q.P.map((p) => p[b])), Math.min(...q.P.map((p) => p[c]))];
  const hi = [Math.max(...q.P.map((p) => p[b])), Math.max(...q.P.map((p) => p[c]))];
  const near = [];
  for (const T of tris) {
    const d = T.map((p) => (p[a] - plane) * sgn);
    if (Math.min(...d) < 0.012 || Math.max(...d) > NEAR) continue;   // coplanar bezels; far props
    const t2 = T.map((p) => [p[b], p[c]]);
    if (Math.max(...t2.map((p) => p[0])) < lo[0] || Math.min(...t2.map((p) => p[0])) > hi[0] ||
        Math.max(...t2.map((p) => p[1])) < lo[1] || Math.min(...t2.map((p) => p[1])) > hi[1]) continue;
    near.push(t2);
  }
  let cov = 0;
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
    const px = lo[0] + (hi[0] - lo[0]) * (i + 0.5) / GX, py = lo[1] + (hi[1] - lo[1]) * (j + 0.5) / GY;
    if (near.some((T) => inTri(px, py, T[0], T[1], T[2]))) cov++;
  }
  return { pct: 100 * cov / (GX * GY), size: [hi[0] - lo[0], hi[1] - lo[1]] };
}

test("the harness builds the dress and live quads, not just the shell", () => {
  const { GarageScene, meshes, warnings } = harness();
  GarageScene.draw(TEAM, LIV, [0, 1.6, 0], null, 0, { wins: 3, night: false });
  assert.deepEqual(warnings, [], "the atlas paint threw in the VM — the stubs no longer cover it");
  const { quads } = collect(meshes);
  assert.ok(quads.length >= 15, `only ${quads.length} wall quads — the dress or live group did not build`);
});

test("no wall sign has opaque geometry mounted over it within 0.6 m", () => {
  const { GarageScene, meshes } = harness();
  GarageScene.draw(TEAM, LIV, [0, 1.6, 0], null, 0, { wins: 3, night: false });
  const { quads, tris } = collect(meshes);
  const cut = [];
  for (const q of quads) {
    const { pct, size } = coverage(q, tris);
    if (pct > MAX_PCT)
      cut.push(`quad n=[${q.n}] at (${q.P[0].map((x) => x.toFixed(2))}) ${size[0].toFixed(2)}x${size[1].toFixed(2)} m: ${pct.toFixed(1)}% behind near geometry`);
  }
  assert.deepEqual(cut, [], "signs with something mounted in front of them:\n" + cut.join("\n"));
});

// The gantry from the presets that look at the -X wall (#12127). HERO and REAR
// put the eye in the bay with the -X wall in frame; a ray from the eye to each
// cell of every -X wall sign must not cross the gantry's own triangles. The eye
// is SP_VIEWS' orbit (js/garage/setup-camera.js), read from its source.
function presetEye(name) {
  const src = read("js/garage/setup-camera.js");
  const ctr = src.match(/SP_CAR_CTR = \[([^\]]+)\]/)[1].split(",").map(Number);
  const v = src.match(new RegExp(`\\b${name}:\\s*\\{ az: Math\\.PI(?: \\* ([\\d.]+))?,\\s*el: ([\\d.]+), dist: ([\\d.]+)`));
  const az = Math.PI * (v[1] ? +v[1] : 1), el = +v[2], d = +v[3];
  return [ctr[0] + Math.sin(az) * d * Math.cos(el), ctr[1] + d * Math.sin(el), ctr[2] + Math.cos(az) * d * Math.cos(el)];
}
function rayHits(o, p, T) {   // Moller-Trumbore on the segment o -> p
  const e1 = [0, 1, 2].map((k) => T[1][k] - T[0][k]), e2 = [0, 1, 2].map((k) => T[2][k] - T[0][k]);
  const dir = [0, 1, 2].map((k) => p[k] - o[k]);
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const h = cr(dir, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const s = [0, 1, 2].map((k) => o[k] - T[0][k]), u = dot(s, h) / det;
  if (u < 0 || u > 1) return false;
  const q = cr(s, e1), w = dot(dir, q) / det;
  if (w < 0 || u + w > 1) return false;
  const t = dot(e2, q) / det;
  return t > 1e-6 && t < 1 - 1e-6;
}
const MAX_GANTRY_PCT = 2;
test("the monitor gantry hides under 2% of any -X wall sign from HERO and REAR", () => {
  const { GarageScene, meshes, gantry, gantryBuild } = harness();
  GarageScene.draw(TEAM, LIV, [0, 1.6, 0], null, 0, { wins: 3, night: false });
  assert.equal(gantry.length, 1, "the scene no longer hangs exactly one monitor gantry");
  const o = gantryBuild(gantry[0]), tris = [];
  for (let i = 0; i + 2 < o.idx.length; i += 3)
    tris.push([0, 1, 2].map((k) => { const j = o.idx[i + k]; return [o.pos[j * 3], o.pos[j * 3 + 1], o.pos[j * 3 + 2]]; }));
  const signs = collect(meshes).quads.filter((q) => q.n[0] > 0.5 && q.P[0][0] < -4.9);
  assert.ok(signs.length >= 2, `only ${signs.length} -X wall signs found`);
  const bad = [];
  for (const name of ["hero", "rear"]) {
    const eye = presetEye(name);
    for (const q of signs) {
      const lo = [Math.min(...q.P.map((p) => p[2])), Math.min(...q.P.map((p) => p[1]))];
      const hi = [Math.max(...q.P.map((p) => p[2])), Math.max(...q.P.map((p) => p[1]))];
      let hid = 0;
      for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
        const pt = [q.P[0][0], lo[1] + (hi[1] - lo[1]) * (j + 0.5) / GY, lo[0] + (hi[0] - lo[0]) * (i + 0.5) / GX];
        if (tris.some((T) => rayHits(eye, pt, T))) hid++;
      }
      const pct = 100 * hid / (GX * GY);
      if (pct >= MAX_GANTRY_PCT)
        bad.push(`${name}: sign at z ${lo[0].toFixed(2)}..${hi[0].toFixed(2)} y ${lo[1].toFixed(2)}..${hi[1].toFixed(2)}: ${pct.toFixed(1)}% behind the gantry`);
    }
  }
  assert.deepEqual(bad, [], "the monitor gantry hides a -X wall sign:\n" + bad.join("\n"));
});
