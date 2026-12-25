// #9284 m2 characterization pin: ONE cockpit frame of the 2000s (retro) wheel, drawn through the public
// CarMesh surface in a node VM with a recording gfx. The draw-call count and a hash of every call (which
// mesh, by creation order; its matrix; its opts) must stay identical across the retro-telemetry move
// behind a facade. No browser (~0.1 s).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { loadParts, buildTiers } from "../../tools/car/parts-sweep.mjs";
import { loadCrests } from "../../tools/car/crest-sweep.mjs";
import { loadCarDetail } from "../helpers/car-detail-vm.mjs";

// The eager load order (tools/manifest.cjs FULL): the facade move adds its file here, nothing else.
const CAR_MESH_VM = ["js/core/mat4.js", "js/physics/consts.js", "js/car/cockpit-rig.js", "js/car/car-mesh.js"];
function loadMesh() {
  const made = [], draws = [];
  const ctx = { Log: { info() {}, warn() {}, error() {} }, AppearanceOpts: { speed: (n) => Math.round(n), units: () => "kph" } };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of CAR_MESH_VM) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("this.CarMesh = CarMesh;", ctx);
  ctx.CarMesh.init({
    createMesh(d) { const m = { id: made.length, d }; made.push(m); return m; },
    freeMesh() {},
    draw(m, mat, opt) { draws.push({ id: m.id, mat: Array.from(mat, (v) => +v.toFixed(6)), opt: { ...opt } }); },
  });
  return { CarMesh: ctx.CarMesh, made, draws };
}
const MAT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0.9, 1.4, 1];
const digest = (draws) => crypto.createHash("sha256").update(JSON.stringify(draws)).digest("hex").slice(0, 16);

// One race frame and one all-lamps frame, as car-draw.js drawCockpitRig hands them over, then the preview's still frame.
function cockpitFrames(CarMesh) {
  CarMesh.drawRetroTelemetry(MAT, { gear: 6, energy: 0.55, rpm: 10500 }, 243, 12.3);
  CarMesh.drawRetroTelemetry(MAT, { gear: 7, energy: 0.9, rpm: 12400, deploying: true, aeroX: 0.6, otT: 0.5,
    throttleDemand: 0.8, brakeDemand: 0.2 }, 301, 40.05);
  CarMesh.drawRetroTelemetry(MAT, { gear: 1, speed: 0, energy: 1, rpm: 4000 }, 0, 0);
}

test("one retro cockpit frame: draw-call count and call hash are pinned", () => {
  const { CarMesh, made, draws } = loadMesh();
  cockpitFrames(CarMesh);
  assert.equal(draws.length, 26, "draw calls across the three pinned frames");
  assert.equal(made.length, 18, "meshes built for those frames");
  assert.equal(digest(draws), "71819e4045ad10d5", "every call: mesh, matrix, opts");
});

test("primeRetroDigits draws each digit at four places", () => {
  const { CarMesh, draws } = loadMesh();
  CarMesh.primeRetroDigits(MAT);
  assert.equal(draws.length, 40);
  assert.equal(digest(draws), "64b947c272c43e99");
});

// ── #11029 (Gemini R9, G433–G441): six car-mesh / livery-atlas fixes, one test each ──
//   G433 the left sidepod exit cuts the mirror of the right flank quad, not the belly
//   G434 wrap flank bands (rake / shoulder / starfield) stop at FLANK_SEEN
//   G435 a null createMesh (lost context) neither throws nor evicts a live cached mesh
//   G437 level-0 caliper pads and bridge follow calA like the bars
//   G439 a vertical addTube has unit normals
//   G441 a 0×0 logo is refused at load and draws nothing (no NaN draw args)

// ── G433 ────────────────────────────────────────────────────────────────────
test("G433: left and right sidepod flank quads mirror on every sculpted station", () => {
  const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array,
                JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/parts.js",
                   "js/car/livery-design.js", "js/car/livery-graphics.js", "js/car/livery-stations.js", "js/car/crest-draw.js",
                   "js/car/liverytex.js", "js/car/helmets.js", "js/car/car-geometry.js", "js/car/car-wheels.js",
                   "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-shade.js",
                   "js/car/car-body-geom.js", "js/car/car3d.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const M = { Car3D: vm.runInContext("Car3D", ctx) }, Geom = vm.runInContext("CarBodyGeom", ctx);
  assert.equal(typeof Geom.podFlankQuad, "function");
  // The formula on both ring densities: reversing a ring maps quad k to len-2-k.
  for (const len of [7, 9]) assert.equal(Geom.podFlankQuad(len, -1), len - 2 - Geom.podFlankQuad(len, 1));
  let checked = 0;
  for (const style of ["auralis", "cevora", "vantrel", "orynth"]) {
    const a = M.Car3D.bodyAnchors({}, style);
    assert.ok(a.podSculpt, style + " has a sculpted pod");
    for (const p of a.podStops) {
      const R = a.podRing(p.z, 1), L = a.podRing(p.z, -1);
      assert.equal(R.length, L.length);
      const kR = Geom.podFlankQuad(R.length, 1), kL = Geom.podFlankQuad(L.length, -1);
      const right = [R[kR], R[kR + 1]].map((v) => [-v[0], v[1], v[2]].map((n) => n.toFixed(9)).join());
      const left = [L[kL], L[kL + 1]].map((v) => v.map((n) => n.toFixed(9)).join());
      assert.deepEqual(left.slice().sort(), right.slice().sort(), `${style} z ${p.z}: left flank quad mirrors the right`);
      checked++;
    }
  }
  assert.ok(checked > 8);
});

// ── G434 ────────────────────────────────────────────────────────────────────
const { RecCtx } = loadCrests();
function loadAtlas(extra) {
  let last = null;
  const sb = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, isNaN, isFinite, parseInt, parseFloat,
    document: { querySelector: () => null,
                createElement: () => {
                  const rec = new RecCtx();
                  return { getContext: () => { if (!last) last = rec; return rec; }, width: 0, height: 0 };
                } },
    ...extra,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/liveries.js", "js/car/crest-paths.js",
                   "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"])
    vm.runInContext(read(f), sb, { filename: absSrc(f) });
  const LT = vm.runInContext("LiveryTex", sb);
  return { LT, paint: (teamId, colors) => { last = null; LT.buildAtlas(teamId, colors, 16, true, true); return last.ops; } };
}

test("G434: wrap flank bands stay inside FLANK_SEEN on both flanks", () => {
  const { LT, paint } = loadAtlas();
  const tint = [0.123, 0.456, 0.789];
  const key = tint.map((v) => Math.round(v * 255)).join(",");
  const R = LT.REGIONS, SEEN = LT.FLANK_SEEN;
  const flanks = [{ R: R.spineSide, frontLeft: false }, { R: R.spineSideL, frontLeft: true }];
  for (const side of ["rake", "shoulder", "starfield"]) {
    const ops = paint("redbull", { c1: [0.1, 0.1, 0.3], c2: [0.9, 0.1, 0.1], spineLogo: "wrap", spineSide: side, sideTint: tint })
      .filter((o) => o.kind === "fill" && String(o.style).includes(key));
    for (const F of flanks) {
      let n = 0, maxU = -Infinity;
      for (const o of ops) for (const ring of o.pts) for (const [x, y] of ring) {
        if (x < F.R.x - 1 || x > F.R.x + F.R.w + 1 || y < F.R.y - 1 || y > F.R.y + F.R.h + 1) continue;
        const t = (x - F.R.x) / F.R.w, u = F.frontLeft ? t : 1 - t;
        maxU = Math.max(maxU, u); n++;
      }
      assert.ok(n > 0, `${side} paints the flank`);
      // starfield dots are centred inside the band; allow their radius (< 1 % of the flank).
      assert.ok(maxU <= SEEN + 0.01, `${side} ${F.frontLeft ? "left" : "right"} flank reaches u ${maxU.toFixed(3)} > FLANK_SEEN ${SEEN}`);
    }
  }
});

// ── G441 ────────────────────────────────────────────────────────────────────
test("G441: a 0×0 logo is refused at load and draws no NaN args", () => {
  class Img { set src(_) { queueMicrotask(() => this.onload()); } }
  const { LT } = loadAtlas({ Image: class extends Img { get naturalWidth() { return 0; } get naturalHeight() { return 0; } } });
  return new Promise((done) => {
    LT.setTeamLogo("zz", "data:image/svg+xml,<svg/>");
    queueMicrotask(() => queueMicrotask(() => {
      assert.equal(LT.LOGOS.zz, undefined, "a sizeless logo is never installed");
      const draws = [];
      const ctx = new RecCtx();
      ctx.drawImage = (...a) => draws.push(a);
      LT.drawLogoImage(ctx, { naturalWidth: 0, naturalHeight: 0 }, { x: 0, y: 0, w: 100, h: 50 }, null, [1, 1, 1], [0, 0, 0]);
      assert.ok(draws.every((a) => a.slice(1).every(Number.isFinite)), "every draw arg is finite");
      assert.equal(draws.length, 0, "nothing is drawn");
      done();
    }));
  });
});

// ── G435 ────────────────────────────────────────────────────────────────────
function loadMeshNull() {
  const ctx = {
    Log: { info() {}, warn() {}, error() {} },
    GaragePrims: { block(out) { out.pos.push(0, 0, 0); out.idx.push(out.idx.length); } },
  };
  vm.createContext(ctx);
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js") + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
  let lost = false;
  const made = [], freed = [];
  const gfx = {
    createMesh(d) { if (lost) return null; const m = { id: made.length, d }; made.push(m); return m; },
    createTexMesh(d) { return gfx.createMesh(d); },
    freeMesh(m) { freed.push(m); },
  };
  ctx.CarMesh.init(gfx);
  return { CarMesh: ctx.CarMesh, made, freed, lose: (v) => { lost = v; } };
}

test("G435: null crew, compound-ring and flame meshes neither throw nor cache, and the live one survives", () => {
  const { CarMesh, freed, lose } = loadMeshNull();
  const live = CarMesh.getCrewMesh([0.1, 0.2, 0.3]);
  assert.ok(live);
  const ring = CarMesh.getCompoundRing([0.9, 0.1, 0.1]), flame = CarMesh.getExhaustFlame([1, 0.5, 0.1]);
  assert.ok(ring && flame);
  lose(true);
  for (let i = 0; i < 80; i++) {
    assert.equal(CarMesh.getCrewMesh([i / 100, 0.5, 0.5]), null);
    assert.equal(CarMesh.getCompoundRing([i / 100, 0.4, 0.4]), null);
    assert.equal(CarMesh.getExhaustFlame([i / 100, 0.3, 0.3]), null);
  }
  assert.equal(freed.length, 0, "no retry evicted a live mesh");
  lose(false);
  assert.equal(CarMesh.getCrewMesh([0.1, 0.2, 0.3]), live, "the live crew mesh is still cached");
  assert.equal(CarMesh.getCompoundRing([0.9, 0.1, 0.1]), ring, "the live compound ring is still cached");
  assert.equal(CarMesh.getExhaustFlame([1, 0.5, 0.1]), flame, "the live exhaust flame is still cached");
  assert.ok(CarMesh.getCrewMesh([0.01, 0.5, 0.5]), "a miss is rebuilt once the context is back");
});

test("G435: null decal and flap meshes are not cached and evict nothing", () => {
  const M = loadParts();
  const C = M.CarMesh;
  const made = [], freed = [];
  let lost = false;
  C.init({ createMesh(d) { if (lost) return null; const m = { d }; made.push(m); return m; },
           createTexMesh(d) { if (lost) return null; const m = { d }; made.push(m); return m; },
           freeMesh(m) { freed.push(m); } });
  const live = C.getAeroFlapSet(2, [0.5, 0.5, 0.5], undefined, undefined, false, null);
  const liveFlap = C.getAeroFlap(2, [0.5, 0.5, 0.5], 0);
  const teams = M.Teams.LIST, parts = M.Parts.getVisualTiers({ ...M.Parts.DEFAULTS }, teams[0]);
  const liveDecal = C.getCarDecalMesh(2, parts, false, teams[0].id);
  assert.ok(live && liveFlap && liveDecal);
  lost = true;
  for (let i = 0; i < 80; i++) {
    assert.equal(C.getCarDecalMesh(i % 3, parts, false, teams[1 + (i % (teams.length - 1))].id, i % 2 ? "standard" : "none"), null);
    assert.equal(C.getAeroFlapSet(2, [i / 100, 0.3, 0.3], undefined, undefined, i % 2 === 0, null), null);
    assert.equal(C.getAeroFlap(2, [i / 100, 0.3, 0.3], 0), null);
  }
  assert.equal(freed.length, 0, "no retry evicted a live decal or flap mesh");
  lost = false;
  assert.equal(C.getAeroFlapSet(2, [0.5, 0.5, 0.5], undefined, undefined, false, null), live);
  assert.equal(C.getAeroFlap(2, [0.5, 0.5, 0.5], 0), liveFlap);
  assert.equal(C.getCarDecalMesh(2, parts, false, teams[0].id), liveDecal, "the live decal mesh is still cached");
});

// ── G437 ────────────────────────────────────────────────────────────────────
test("G437: level-0 caliper pads and bridge follow calA", () => {
  const M = loadParts();
  const team = M.Teams.LIST[0];
  const base = M.Parts.getVisualTiers({ ...M.Parts.DEFAULTS }, team);
  const CAL = [0.91, 0.13, 0.57], PAD = CAL.map((v) => v * 0.30);
  const build = (caliperPos) => buildTiers(M, team.id, { ...base, _visual: { ...base._visual,
    brakes: { ...(base._visual.brakes || {}), cal: CAL, caliper: 0, caliperPos } } });
  const verts = (m, c) => {
    const out = [];
    for (let i = 0; i < m.col.length; i += 3)
      if (Math.abs(m.col[i] - c[0]) < 1e-4 && Math.abs(m.col[i + 1] - c[1]) < 1e-4 && Math.abs(m.col[i + 2] - c[2]) < 1e-4)
        out.push([m.pos[i], m.pos[i + 1], m.pos[i + 2]]);
    return out;
  };
  for (const calA of [0, 1.5, 2.7]) {
    const m = build(calA), pads = verts(m, PAD), bars = verts(m, CAL);
    assert.ok(pads.length > 0 && bars.length > 0, `calA ${calA}: pads and bars built`);
    // Every pad vertex sits beside a caliper bar vertex: a pad left at 12 o'clock
    // while the bars rotate is ~cr*|2 sin(calA/2)| (> 0.2 m) from any of them.
    for (const p of pads) {
      const d = Math.min(...bars.map((b) => Math.hypot(b[0] - p[0], b[1] - p[1], b[2] - p[2])));
      assert.ok(d < 0.12, `calA ${calA}: pad vertex ${p.map((v) => v.toFixed(3))} is ${d.toFixed(3)} m from the caliper`);
    }
  }
});

// ── G439 ────────────────────────────────────────────────────────────────────
test("G439: a vertical addTube has unit normals and a real radius", () => {
  const { CarGeometry } = loadCarDetail();
  const geo = CarGeometry.create({ SURFACES: { paint: 20, carbon: 21, rubber: 22, metal: 23, glass: 24, panel: 25 },
    CARBON: [0.1, 0.1, 0.1], DARK: [0, 0, 0], INTAKE: [0, 0, 0], TYRE: [0, 0, 0], RIM: [0, 0, 0], HUB: [0, 0, 0],
    HALO: [0, 0, 0], VISOR: [0, 0, 0], PANEL: [0, 0, 0] });
  for (const dir of [1, -1]) {
    const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    const r = 0.02;
    geo.addTube(out, [[0, 0, 0], [0, 0.1 * dir, 0], [0, 0.2 * dir, 0]], r, 6, [0.3, 0.3, 0.3], 21);
    assert.ok(out.nrm.length > 0);
    for (let i = 0; i < out.nrm.length; i += 3) {
      const n = Math.hypot(out.nrm[i], out.nrm[i + 1], out.nrm[i + 2]);
      assert.ok(Math.abs(n - 1) < 1e-9, `normal ${i / 3} has length ${n}`);
      assert.ok(Math.abs(Math.hypot(out.pos[i], out.pos[i + 2]) - r) < 1e-9, `vertex ${i / 3} sits on the radius`);
    }
  }
});

// ── #12478 R1 ───────────────────────────────────────────────────────────────
// The sculpted pod's front mouth (sculptPodLoft, js/car/car-body-geom.js) must face the viewer: car materials are
// single-sided, so a rolled rim or duct wall wound inside out is culled from the front. Builds each
// podSculpt {complete:true} body's sidepods in a node VM with addQuad/addTri recorded, then checks every rim
// triangle's normal has the same z sign as the front cap's, and every duct-wall triangle's normal points toward
// the pod axis (radial component < 0). ~0.1 s.
const POD_SCULPTED = ["auralis", "cevora", "vantrel", "orynth"];

const podSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const podCross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const podNormal = (a, b, c) => podCross(podSub(b, a), podSub(c, a));   // addTri's own convention
const podQuadTris = (a, b, c, d) => [[a, b, c], [a, c, d]];  // addQuad's split

test("R1: sculpted pod mouth rim faces forward with the cap, duct walls face the pod axis", () => {
  const files = ["js/core/mat4.js", "js/data/teams.js", "js/car/parts.js", "js/car/helmets.js", "js/car/car-geometry.js",
    "js/car/car-wheels.js", "js/car/car-material-shade.js", "js/car/car-materials.js", "js/car/car-shade.js",
    "js/car/car-body-geom.js"];
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite });
  vm.runInContext(read("js/core/log.js"), ctx, { filename: absSrc("js/core/log.js") });
  for (const f of files) {
    let src = read(f);
    // CarBodyGeom is frozen at load; leave it open here so create can be wrapped below.
    if (f === "js/car/car-body-geom.js") {
      src = src.replace("Object.freeze(CarBodyGeom);", "");   // if the freeze moves, the wrap below fails loudly
    }
    vm.runInContext(src, ctx, { filename: absSrc(f) });
  }
  // Wrap CarBodyGeom.create before car3d.js calls it, to keep the context car3d.js hands over.
  vm.runInContext(`{ const make = CarBodyGeom.create; globalThis.__make = make;
    CarBodyGeom.create = (c) => (globalThis.__bodyCtx = c, make(c)); }`, ctx);
  vm.runInContext(read("js/car/car3d.js"), ctx, { filename: absSrc("js/car/car3d.js") });
  const Car3D = vm.runInContext("Car3D", ctx), base = vm.runInContext("__bodyCtx", ctx), make = vm.runInContext("__make", ctx);
  assert.ok(base && base.geometry, "car3d.js built its body through CarBodyGeom.create");

  let calls = [];
  const geometry = Object.assign({}, base.geometry, {
    addQuad(out, a, b, c, d, ...rest) { calls.push({ kind: "quad", v: [a, b, c, d] }); return base.geometry.addQuad(out, a, b, c, d, ...rest); },
    addTri(out, a, b, c, ...rest) { calls.push({ kind: "tri", v: [a, b, c] }); return base.geometry.addTri(out, a, b, c, ...rest); },
  });
  const body = make(Object.assign({}, base, { geometry }));

  let checkedStyles = 0;
  for (const style of POD_SCULPTED) {
    const anchors = Car3D.bodyAnchors({}, style);
    assert.ok(anchors.podSculpt && anchors.podSculpt.complete, style + " ships podSculpt {complete:true}");
    calls = [];
    body.buildSidepodBodywork({ pos: [], nrm: [], col: [], mat: [], idx: [] }, [0.3, 0.4, 0.5], 0, anchors);
    const z0 = anchors.podStops[0].z;
    for (const side of [-1, 1]) {
      const boundary = anchors.podRing(z0, side), n = boundary.length;
      const key = (p) => p.map((v) => v.toFixed(9)).join();
      const bset = new Set(boundary.map(key));
      // The mouth: n rim quads (from the front boundary to the lip, 6 mm proud), each followed by its duct quad, then n cap tris.
      const start = calls.findIndex((c, i) => c.kind === "quad" && bset.has(key(c.v[0]))
        && calls[i + 1] && calls[i + 1].kind === "quad" && c.v.some((p) => Math.abs(p[2] - z0 - 0.006) < 1e-9));
      assert.ok(start >= 0, `${style} side ${side}: found the mouth rim`);
      const rims = [], ducts = [], caps = [];
      for (let i = 0; i < n; i++) { rims.push(calls[start + 2 * i]); ducts.push(calls[start + 2 * i + 1]); }
      for (let i = 0; i < n; i++) caps.push(calls[start + 2 * n + i]);
      assert.ok(rims.every((c) => c.kind === "quad") && ducts.every((c) => c.kind === "quad") && caps.every((c) => c.kind === "tri"),
        `${style} side ${side}: mouth emits n rim quads, n duct quads, n cap tris`);
      const centre = caps[0].v[0];
      const capSigns = new Set(caps.map((c) => Math.sign(podNormal(...c.v)[2])).filter((s) => s !== 0));
      assert.equal(capSigns.size, 1, `${style} side ${side}: the front cap faces one way`);
      const capSign = [...capSigns][0];
      for (const [i, c] of rims.entries()) for (const t of podQuadTris(...c.v)) {
        const nz = podNormal(...t)[2];
        if (Math.abs(nz) < 1e-12) continue;   // a degenerate sliver has no facing
        assert.equal(Math.sign(nz), capSign, `${style} side ${side} rim ${i}: normal z ${nz} faces against the cap`);
      }
      for (const [i, c] of ducts.entries()) for (const t of podQuadTris(...c.v)) {
        const nv = podNormal(...t);
        if (Math.hypot(...nv) < 1e-12) continue;
        const m = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
        const radial = nv[0] * (m[0] - centre[0]) + nv[1] * (m[1] - centre[1]);
        assert.ok(radial < 0, `${style} side ${side} duct ${i}: radial component ${radial} points away from the pod axis`);
      }
    }
    checkedStyles++;
  }
  assert.equal(checkedStyles, POD_SCULPTED.length);
});
