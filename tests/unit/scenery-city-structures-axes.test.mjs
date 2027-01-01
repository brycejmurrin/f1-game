// Batch #7682: scenery city + structures axes.
//   1a fin tower: fins spread along the track face (d, b[2]) and stand off it at w / 2 (b[0]);
//   1b a neon tower whose every section is refused gives its building record back;
//   2  HI fence crank base plate follows the post's `extra` drop;
//   3  palm frond's long axis runs along its own radial direction;
//   #12421 C1 warm-wall day panes restore the tower's material instead of resetting it to 0,
//          C2 a refused cross arm takes its facade with it; #12426 a spire claims its 0.5 * reach disc.
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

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
  const rec = { notes: [], unnoted: [], boxes: [], instances: [], claims: [] };
  const base = {
    out: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    glassBuf: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    track: { surface: { floorY: -5 } }, def: { id: "stub", street: false }, theme: "neutral", n: 100, ds: 4,
    hw: new Float32Array(100).fill(6), px: new Float32Array(100), py: new Float32Array(100),
    pz: Float32Array.from({ length: 100 }, (_, k) => k * 4),
    NIGHT: false, MAT: TG.MAT, lod: (x) => x, seat: { prism: () => {} },
    addBox: (o, c, sz, col, b) => {
      if (over.refuse && over.refuse(sz)) return false;
      rec.boxes.push({ c, sz, mat: o._mat, glass: o === base.glassBuf });
      return TG.addBox(o, c, sz, col, b);
    },
    addCyl: TG.addCyl, addCone: TG.addCone, addFrustum: TG.addFrustum,
    addPrism: TG.addPrism, addPyramid: TG.addPyramid, RAW: TG,
    post() {}, recordBarrier() {}, indexBarrier() {},
    groundYAt: () => 0, terrainYAt: () => 0, onTrack: () => false, overheadSpan: () => true, rejBox: () => false, rejRad: () => false,
    massBlocked: () => false, treeInFootprint: () => false,
    hash: () => 0.5, cross: TG.cross, norm: TG.norm, vadd: TG.vadd,
    anchor: (k, side, gap) => ({ c: [side * (6 + gap), 0, k * 4], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] }),
    kitOf: (_key, def) => def, noteSuppressed() {}, noteSpan() {},
    note: (kind, c, sz, meta) => { const r = { kind, c, sz, meta }; rec.notes.push(r); return r; },
    unnote: (r) => rec.unnoted.push(r),
    blockAt() {}, massAdd: (c, fw, fd) => rec.claims.push([fw, fd]),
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
  sb.TrackModels = { propsHi: () => 1 };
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

const HOUSE = { wall: [0.8, 0.7, 0.6], roof: [0.5, 0.2, 0.1] };   // the stub has no HOUSE_WALLS table
test("#10152 m2: a house whose wall is refused ships no roof and gives its note back", () => {
  const prims = [];
  const spy = (kind) => (...a) => { prims.push(kind); return true; };
  const { C, rec } = city({ addBox: () => { prims.push("box"); return false; }, addPyramid: spy("pyramid"), addPrism: spy("prism"), addCyl: spy("cyl") });
  for (const k of [10, 11, 12]) C.house(k, 1, 8, 8, 5, 9, { ...HOUSE, roofType: k === 11 ? "hip" : "gable" });
  assert.equal(rec.notes.length, 3, "each house noted before the wall");
  assert.deepEqual(rec.unnoted, rec.notes, "every refused house gives its note back");
  assert.deepEqual(prims, ["box", "box", "box"], "only the refused wall per house: no roof, chimney, door or windows");
  const whole = city();
  whole.C.house(10, 1, 8, 8, 5, 9, { ...HOUSE });
  assert.equal(whole.rec.unnoted.length, 0, "a standing house keeps its note");
});

test("#10152 m3: a signBoard whose face is refused leaves no note and no post", () => {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  for (const kind of ["speed", "braking", "corner"]) {
    // The face is refused by the guard its addBox/addCyl applies, asked BEFORE the
    // post so the post keeps its slot ahead of the face in the stream.
    const cyls = [], asked = [];
    const { ctx, rec } = ctxFor(sb.TrackGeom, {
      addBox: () => false, addCyl: (...a) => { cyls.push(a); return false; },
      rejBox: (c, sz) => { asked.push(sz); return true; }, rejRad: (c, r) => { asked.push(r); return true; },
    });
    const S = sb.SceneryStructures.create(ctx);
    S.signBoard(10, 1, 3, kind, 2);
    const live = rec.notes.filter((n) => n.kind === "signBoard" && !rec.unnoted.includes(n));
    assert.equal(live.length, 0, `${kind}: the notes list has no signBoard`);
    assert.equal(asked.length, 1, `${kind}: the guard is asked once, for the face`);
    assert.equal(cyls.length, 0, `${kind}: nothing is emitted, no post`);
  }
  for (const kind of ["speed", "braking", "corner"]) {
    const cyls = [];
    const { ctx, rec } = ctxFor(sb.TrackGeom, { addCyl: (o, c, r, ...a) => { cyls.push(r); return sb.TrackGeom.addCyl(o, c, r, ...a); } });
    sb.SceneryStructures.create(ctx).signBoard(10, 1, 3, kind, 4);
    assert.equal(rec.notes.filter((n) => n.kind === "signBoard").length, 1, `${kind}: a standing board keeps its note`);
    assert.equal(rec.unnoted.length, 0);
    assert.equal(cyls.filter((r) => r === 0.06).length, 1, `${kind}: a standing face gets its post`);
    assert.equal(cyls[0], 0.06, `${kind}: the post keeps its slot ahead of the face`);
  }
  // Speed board whose rim stands but white face is refused: rim, post and note stay.
  const cyls = [];
  const { ctx, rec } = ctxFor(sb.TrackGeom, { addCyl: (o, c, r) => { cyls.push(r); return r === 0.06 || r === 0.52; } });
  sb.SceneryStructures.create(ctx).signBoard(10, 1, 3, "speed", 80);
  assert.equal(rec.unnoted.length, 0, "the standing rim keeps the note");
  assert.ok(cyls.includes(0.06), "and its post");
});

// tower(k, side, dist, w, h, d, neon, kind, tone, neonAmt): day, flat ground, hash 0.5.
const NEON = [0, 1, 1];
const near = (a, b) => Math.abs(a - b) < 1e-6;
const sameSz = (sz, want) => want.every((v, i) => near(sz[i], v));

test("C1: a warm-wall day tower keeps its cap on METAL, like a grey one", () => {
  const w = 12, h = 40, d = 10, cap = [w * 0.92, 1.0, d * 0.92];
  const capMat = (bodyCol) => {
    const { C, rec } = city();
    assert.ok(C.neonTower(10, 1, 20, w, h, d, NEON, "slab", { d: bodyCol }, 0), "tower stood");
    const box = rec.boxes.find((x) => sameSz(x.sz, cap));
    assert.ok(box, "cap emitted");
    return box.mat;
  };
  const warm = [0.80, 0.60, 0.50];   // R > 0.6, R > B + 0.08: the dark-reveal pane path
  const grey = [0.40, 0.41, 0.44];
  assert.ok(warm[0] > 0.6 && warm[0] > warm[2] + 0.08);
  const gm = capMat(grey);
  assert.ok(gm > 0, "grey cap is textured");
  assert.equal(capMat(warm), gm, "warm-wall panes must not reset the cap's material to 0");
});

test("C2: a cross tower whose arm is refused emits no facade outside the body", () => {
  const w = 20, h = 40, d = 30, arm = [w * 0.5, h, d];
  const panes = (refuseArm) => {
    const { C, rec } = city(refuseArm ? { refuse: (sz) => sameSz(sz, arm) } : {});
    C.neonTower(10, 1, 20, w, h, d, NEON, "cross", null, 0);
    const z0 = 10 * 4;   // anchor(k = 10) centre along t
    return rec.boxes.filter((x) => x.glass).map((x) => Math.abs(x.c[2] - z0));
  };
  const ok = panes(false);
  assert.ok(ok.some((dz) => dz > d / 4 + 1), "control: a standing arm carries panes past the body's d/4 half-depth");
  const refused = panes(true);
  assert.ok(refused.length > 0, "the body's own panes stay");
  for (const dz of refused) assert.ok(dz <= d / 4 + 1, `pane at |dz| ${dz.toFixed(2)} hangs outside the body`);
});

test("#12426: a w != d spire claims its full reach disc", () => {
  const { C, rec } = city();
  C.neonTower(10, 1, 20, 10, 60, 20, NEON, "spire", null, 0);
  assert.deepEqual(rec.claims, [[20, 20]], "spire footprint is 2 * 0.5 * max(w, d) square");
});

test("street night windows share occupied suites and pick up the nearest neon", () => {
  const draw = (hash, neonAmt) => {
    const { C, rec } = city({ NIGHT: true, def: { street: true }, hash });
    C.neonFacade([0, 12, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 1, 16, 22, 20, [1, 0.1, 0.2], 7, neonAmt);
    return rec.instances.map(x => x.place).filter(p => p.s[0] === 0.08);
  };
  // Five floors per column. Only the first suite on the first floor is occupied.
  const suites = draw(seed => seed === 7 ? 0.1 : 0.8, 0);
  assert.deepEqual([0, 5, 10, 15].map(i => Math.max(...suites[i].col) > 1), [true, true, false, false]);
  const occupied = draw(() => 0.1, 1), empty = draw(() => 0.8, 1), off = draw(() => 0.8, 0);
  assert.ok(occupied.length > 0 && occupied.every(p => p.col[0] > 1 && p.col[0] > p.col[2]));
  assert.equal(occupied.length, empty.length);
  assert.ok(empty[0].col[0] > off[0].col[0]);
  assert.ok(empty.some((p, i) => p.col[0] === off[i].col[0]), "centre of a dark facade stays dark");
});

// Check layered Spa ridges and wind-aligned Bahrain dunes in the real scenery builders.
const { buildContext } = createRequire(import.meta.url)("../../tools/lib/track-build-vm.cjs");

// Observe the real scenery calls, including Bahrain's stepped builder.
function relief(id) {
  const { sandbox, Tracks } = buildContext({ assets: false });
  const scenery = sandbox.TrackScenery[id], hills = [];
  sandbox.TrackScenery[id] = (api, stepped) => {
    const { mountain, addMountain } = api;
    api.mountain = (x, z, y, width, height, opts) => {
      hills.push({ height, opts, sand: api.MAT.SAND });
      return mountain(x, z, y, width, height, opts);
    };
    api.addMountain = (out, center, radius, height, opts) => {
      hills.push({ height, opts, sand: api.MAT.SAND });
      return addMountain(out, center, radius, height, opts);
    };
    return scenery(api, stepped);
  };
  Tracks.build(Tracks.LIST.find(d => d.id === id));
  return hills;
}

test("Spa has rounded forest shoulders and cooler high ridges", () => {
  const hills = relief("spa").filter(h => h.opts.profile === "massif");
  const near = hills.filter(h => h.height < 70);
  const far = hills.filter(h => h.height > 120);
  assert.ok(near.length && far.length);
  assert.ok(Math.min(...far.map(h => h.opts.rock[2])) > Math.max(...near.map(h => h.opts.rock[2])));
});

test("Sakhir dunes use sand at the foot and keep wind-shaped crests inside their radius", () => {
  const hills = relief("bahrain");
  assert.ok(hills.some(h => h.height < 8 && h.opts.profile === "massif"));
  assert.ok(hills.some(h => h.height > 30));
  for (const { opts, sand } of hills) {
    assert.equal(opts.lowMat, sand);
    assert.ok(opts.stretch > 0 && opts.stretch < 1 && opts.crest > 0);
  }
});

// #16383 row 3: the driving limit of a tower is its drawn face, and a refused tower has none.
test("#16383: a neon tower's driving limit is its drawn face, not max(w, d)", () => {
  const blocks = [];
  const { C, rec } = city({ blockAt: (...a) => blocks.push(a) });
  const k = 10, dist = 20, w = 6, d = 16;
  const SIDE = { slab: w / 2, podium: w * 1.35 / 2, cylinder: d / 2 };
  for (const [kind, half] of Object.entries(SIDE)) {
    blocks.length = 0;
    C.neonTower(k, 1, dist, w, 24, d, [1, 1, 1], kind, null, 0);
    assert.equal(blocks.length, 1, `${kind}: one limit`);
    const [, , gap, along] = blocks[0];
    assert.ok(Math.abs(gap - (dist - half)) < 0.3, `${kind}: limit gap ${gap.toFixed(2)}, drawn face ${(dist - half).toFixed(2)}`);
    assert.ok(along >= d / 2 - 0.3 && along < d * 1.35 / 2 + 0.3, `${kind}: ${along.toFixed(2)} m along, drawn ${d} m`);
  }
  assert.ok(rec.boxes.length > 0);
  for (const refuse of [{ massBlocked: () => true }, { treeInFootprint: () => true }]) {
    const none = [];
    const T = city({ blockAt: (...a) => none.push(a), ...refuse });
    T.C.neonTower(k, 1, dist, w, 24, d, [1, 1, 1], "slab", null, 0);
    assert.deepEqual(none, [], `${Object.keys(refuse)}: nothing drawn, no limit`);
  }
  const built = [];
  city({ blockAt: (...a) => built.push(a), massBlocked: () => true }).C.building(k, 1, dist, w, 24, d, {});
  assert.deepEqual(built, [], "a building that yields to a standing mass books no limit");
});

test("#16383: a tower's driving limit is the same by day and by night, whatever its window trim", () => {
  const limits = (NIGHT, kind, tone, h) => {
    const blocks = [];
    city({ NIGHT, blockAt: (...a) => blocks.push(a.map((v) => +v.toFixed(6))) })
      .C.neonTower(10, 1, 20, 12, h, 16, [1, 1, 1], kind, tone, 1);
    return blocks;
  };
  const WARM = { d: [0.9, 0.8, 0.6], n: [0.2, 0.18, 0.15] };   // light wall: its day panes ship in `out` too
  for (const kind of ["slab", "podium", "tiered", "twin", "jenga", "cylinder", "spire", "pyramid", "drum", "screen",
    "clad", "dome", "chevron", "notch", "fin", "antenna", "hall", "ziggurat", "setback", "cross", "arch"])
    for (const tone of [null, WARM]) for (const h of [6, 24]) {   // 6 m: an eave band hangs at car height
      const day = limits(false, kind, tone, h);
      assert.equal(day.length, 1, `${kind} ${h} m: one limit`);
      assert.deepEqual(limits(true, kind, tone, h), day, `${kind} ${h} m: night limit`);
    }
});

test("#16383: Miami's two open-air stops are gone: the limit is the tower's face, or the open run-off", () => {
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const Tracks = buildContext(null, { quiet: true });
  const track = Tracks.build(Tracks.LIST.find((t) => t.id === "miami"));
  const ds = track.total / track.n, at = (s) => Math.round(s / ds);
  // RIGHT, 1314 m: the podium tower at 1320 m. Its nearest drawn vertex at car height, in node 1320's frame.
  const k = at(1320), { pos } = track.propsGeo;
  let face = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] - track.px[k], y = pos[i + 1] - track.py[k], z = pos[i + 2] - track.pz[k];
    if (Math.abs(x * track.tx[k] + z * track.tz[k]) > 9.5 || y > 3 || y < -1) continue;
    const lat = x * track.rx[k] + z * track.rz[k] - track.hw[k];
    if (lat > 4 && lat < face) face = lat;
  }
  const lim = track.barR[k] - track.hw[k];
  assert.ok(Math.abs(lim + 1.1 - face) < 0.3, `right: stopped ${(lim + 1.1).toFixed(2)} m out, tower face at ${face.toFixed(2)} m`);
  // LEFT, 1572 m: a block refused at 1584 m kept a limit 4.5 m out with nothing drawn within 10 m.
  for (let j = at(1564); j <= at(1596); j++)
    assert.ok(track.barL[j] - track.hw[j] > 8.9, `left ${Math.round(j * ds)} m: limit ${(track.barL[j] - track.hw[j]).toFixed(2)} m on open run-off`);
});
