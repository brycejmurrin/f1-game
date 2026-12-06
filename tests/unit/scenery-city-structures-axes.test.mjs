// Batch #7682: scenery city + structures axes.
//   1a fin tower: fins spread along the track face (d, b[2]) and stand off it at w / 2 (b[0]);
//   1b a neon tower whose every section is refused gives its building record back;
//   2  HI fence crank base plate follows the post's `extra` drop;
//   3  palm frond's long axis runs along its own radial direction.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function sandbox(files, globals = {}) {
  const sb = { Math, Map, Set, Object, Array, JSON, Number, Infinity, isFinite, Float32Array, Float64Array, Uint8Array, ...globals };
  sb.window = sb;
  vm.createContext(sb);
  seedLog(sb);
  const list = ["js/core/mat4.js", "js/track/core/geom.js", "js/track/scenery/guards.js", ...files];
  const modelsAt = list.indexOf("js/track/scenery/models.js");
  if (modelsAt >= 0 && !list.includes("js/track/scenery/geo-buffers.js")) list.splice(modelsAt, 0, "js/track/scenery/geo-buffers.js");
  for (const f of list)
    vm.runInContext(src(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb;
}

function ctxFor(TG, over = {}) {
  const rec = { notes: [], unnoted: [], boxes: [], instances: [] };
  const base = {
    out: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    glassBuf: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    track: { surface: { floorY: -5 } }, def: { id: "stub", street: false }, theme: "neutral", n: 100, ds: 4,
    hw: new Float32Array(100).fill(6), px: new Float32Array(100), py: new Float32Array(100),
    pz: Float32Array.from({ length: 100 }, (_, k) => k * 4),
    NIGHT: false, MAT: TG.MAT, lod: (x) => x, seat: { prism: () => {} },
    addBox: (o, c, sz, col, b) => { rec.boxes.push({ c, sz }); return TG.addBox(o, c, sz, col, b); },
    addCyl: TG.addCyl, addCone: TG.addCone, addFrustum: TG.addFrustum,
    addPrism: TG.addPrism, addPyramid: TG.addPyramid, RAW: TG,
    post() {}, recordBarrier() {}, indexBarrier() {},
    groundYAt: () => 0, terrainYAt: () => 0, onTrack: () => false, overheadSpan: () => true, rejBox: () => false,
    massBlocked: () => false, treeInFootprint: () => false,
    hash: () => 0.5, cross: TG.cross, norm: TG.norm, vadd: TG.vadd,
    anchor: (k, side, gap) => ({ c: [side * (6 + gap), 0, k * 4], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] }),
    kitOf: (_key, def) => def, noteSuppressed() {}, noteSpan() {},
    note: (kind, c, sz, meta) => { const r = { kind, c, sz, meta }; rec.notes.push(r); return r; },
    unnote: (r) => rec.unnoted.push(r),
    blockAt() {}, massAdd() {},
    instance: (key, place, build) => {
      const parts = { boxes: [] };
      build({ mat() {}, box: (c, s) => parts.boxes.push({ c, s }), prism() {}, cyl() {}, frustum() {}, cone() {} });
      rec.instances.push({ key, place, ...parts });
      return 1;
    },
  };
  return { rec, ctx: Object.assign(base, over) };
}

function city(over) {
  const sb = sandbox(["js/track/scenery/models.js", "js/track/scenery/facade.js", "js/track/scenery/city.js"],
    { TrackSceneryData: {}, TrackGraph: { NODE_COLOR: [1, 1, 1] } });
  const h = ctxFor(sb.TrackGeom, over);
  return { C: sb.SceneryCity.create(h.ctx), ...h };
}

test("1a: fin tower fins spread along d and stand off the face at w / 2", () => {
  const w = 10, d = 40, h = 30;
  const { C, rec } = city();
  C.building(10, 1, 20, w, h, d, { kind: "fin" });
  const fins = rec.boxes.filter((b) => b.sz[0] === 0.7 && b.sz[2] === 0.5);
  assert.ok(fins.length >= 3, "fins emitted");
  const zs = fins.map((f) => f.c[2]), xs = fins.map((f) => f.c[0]);
  assert.ok(Math.max(...zs) - Math.min(...zs) > w, "fins span the d-long face along z, not the narrower w");
  assert.ok(Math.max(...zs) - Math.min(...zs) < d, "and stay inside it");
  const body = rec.boxes.find((b) => b.sz[0] === w && b.sz[2] === d);
  assert.ok(body, "body box [w, h, d]");
  for (const x of xs) assert.ok(Math.abs(x - body.c[0]) > w / 2 && Math.abs(x - body.c[0]) < w / 2 + 0.5, "fin stands just proud of the w/2 face");
});

test("1b: a neon tower with every section refused un-notes its building", () => {
  const nothing = city({ addBox: () => false });
  nothing.C.building(10, 1, 20, 12, 24, 10, { kind: "slab" });
  assert.equal(nothing.rec.notes.length, 1);
  assert.deepEqual(nothing.rec.unnoted, nothing.rec.notes, "refused tower gives its record back");
  const whole = city();
  whole.C.building(10, 1, 20, 12, 24, 10, { kind: "slab" });
  assert.equal(whole.rec.unnoted.length, 0, "a standing tower keeps it");
});

test("2: HI crank base plate drops with the post's extra", () => {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  const { ctx, rec } = ctxFor(sb.TrackGeom);
  ctx.terrainYAt = () => -3;
  const sbTracks = { terrainY: () => -3 };
  sb.Tracks = sbTracks; sb.TrackModels = { propsHi: () => 1 };
  const S = sb.SceneryStructures.create(Object.assign(ctx, { HI: 1 }));
  S.fence(0.1, 0.12, 1, 3, 2.5, null, { style: "mesh" });
  const plate = rec.instances.find((i) => i.boxes.some((b) => b.s[0] === 0.46 && b.s[1] === 0.04));
  const post = rec.instances.find((i) => i.key.startsWith("fence-post"));
  assert.ok(plate && post, "HI fence emitted a post and a base plate");
  const drop = post.place.o[1];
  assert.ok(plate.place.o[1] < -1 && Math.abs(plate.place.o[1] - drop) < 1e-6, "plate sits on the ground where the lowered post foot is");
});

test("2: source pin — plate is placed with extra, not at the shared crank origin", () => {
  const s = src("js/track/scenery/structures.js");
  assert.match(s, /plateKey, \{ o: vadd\(p\.c, p\.u, extra > 0 \? -0\.4 - extra : 0\)/);
  assert.doesNotMatch(s, /-h \+ 0\.02/);
});

test("3: palm frond long axis follows its radial direction", () => {
  const s = src("js/track/scenery/nature.js");
  assert.match(s, /size: \[1\.9, 0\.5, len\], b: \[tg, .*, fd\]/);
});
