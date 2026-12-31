// The track build's spatial short-cuts answer EXACTLY what the slow path did.
//
// Perf hunt 2 (docs/notes/PERF-HUNT-2-2026-10-13.md §D) replaced three
// over-wide or wasted passes in the build with narrower ones, each proven
// byte-identical over all 52 circuits × day/night by an md5 of every mesh
// buffer (the hunt's fleet harness). These are the cheap, hand-built
// counterparts that keep each argument true without a fleet build:
//   * TrackMesh.nodeGrid().queryRects (T1) is query()'s candidate list with
//     the nodes outside A ∪ B removed and nothing reordered;
//   * TrackGeom.roundNormals (T2) leaves a non-array accumulator untouched
//     (it used to write NaN under integer keys onto it);
//   * TrackHiddenFaces.strip (T4) gives the same answer when a giant box goes
//     to its own coarse grid instead of every 8 m cell it covers.
//
// Pure Node: the engine prelude of tools/manifest.cjs TRACK_VM in a VM.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import inspector from "node:inspector";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";



const require = createRequire(import.meta.url);
const M = require(path.join(ROOT, "tools", "manifest.cjs"));

function engine() {
  const quiet = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
  const ctx = vm.createContext({ console: quiet, Math, performance });
  ctx.window = ctx;
  for (const rel of M.TRACK_VM) {
    if (rel === "@circuits") break;
    const src = readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: absSrc(rel) });
    if (rel === "js/track/core/hidden-faces.js") break;
  }
  return ctx;
}
const E = engine();

// Deterministic PRNG (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("nodeGrid.queryRects = query() minus the nodes outside A ∪ B, order kept", () => {
  const r = rng(7), n = 600;
  const px = new Float64Array(n), pz = new Float64Array(n), hw = new Float64Array(n).fill(6);
  for (let k = 0; k < n; k++) { px[k] = (r() - 0.5) * 900; pz[k] = (r() - 0.5) * 900; }
  const grid = E.TrackMesh.nodeGrid({ n, px, pz, hw });
  const CELL = 10, cellOf = (v) => Math.floor(v / CELL);
  const inRect = (k, q) => q && cellOf(px[k]) >= cellOf(q[0]) && cellOf(px[k]) <= cellOf(q[1]) &&
    cellOf(pz[k]) >= cellOf(q[2]) && cellOf(pz[k]) <= cellOf(q[3]);
  const a = new Array(n), b = new Array(n);
  let nonEmpty = 0, twoRects = 0;
  for (let t = 0; t < 400; t++) {
    const x = (r() - 0.5) * 900, z = (r() - 0.5) * 900, R = 5 + r() * 400;
    const rect = (cx, cz) => { const ex = r() * 300, ez = r() * 300; return [cx - ex, cx + ex, cz - ez, cz + ez]; };
    const A = rect(x + (r() - 0.5) * 200, z + (r() - 0.5) * 200);
    const B = r() < 0.6 ? rect((r() - 0.5) * 900, (r() - 0.5) * 900) : null;
    if (B) twoRects++;
    const cn = grid.query(x, z, R, a, false);
    const want = a.slice(0, cn).filter((k) => inRect(k, A) || inRect(k, B));
    const got = b.slice(0, grid.queryRects(x, z, R, A, B, b));
    assert.deepEqual(got, want, `trial ${t}`);
    if (want.length) nonEmpty++;
  }
  assert.ok(nonEmpty > 100 && twoRects > 100, `the fuzz exercised the union (${nonEmpty} non-empty, ${twoRects} with B)`);
});

test("roundNormals leaves a non-array accumulator alone (no NaN integer keys)", () => {
  const acc = E.TrackModels.scratch();
  const v0 = 0;
  E.TrackGeom.addBox(acc, [0, 1, 0], [2, 2, 2], [0.5, 0.5, 0.5]);
  const keys = Object.keys(acc.nrm).length;
  E.TrackGeom.roundNormals(acc, v0, [0, 0, 0], [0, 1, 0]);
  assert.equal(Object.keys(acc.nrm).length, keys, "no keys were added to the accumulator");
  // a plain array is still rounded
  const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  E.TrackGeom.addBox(out, [0, 1, 0], [2, 2, 2], [0.5, 0.5, 0.5]);
  const before = out.nrm.slice();
  E.TrackGeom.roundNormals(out, 0, [0, 0, 0], [0, 1, 0]);
  assert.notDeepEqual(out.nrm, before, "an indexable buffer still rounds");
  assert.ok(out.nrm.every(Number.isFinite));
});

test("hidden-face strip: a giant box (coarse grid) hides exactly what a brute-force scan says", () => {
  const r = rng(11);
  const geo = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  const boxes = [];
  const add = (c, sz) => { boxes.push({ c, h: sz.map((v) => v / 2) }); E.TrackGeom.addBox(geo, c, sz, [0.5, 0.5, 0.5]); };
  // the giant sheets: 4 km x 20 m and 3 km x 3 km, far past BIG_CELLS 8 m cells
  add([0, -5, 0], [4000, 10, 20]);
  add([2500, 0, 2500], [3000, 40, 3000]);
  // small boxes: inside a giant (hidden), straddling its edge (kept), inside
  // another small box (the fine grid's own answer), and out in the open
  for (let i = 0; i < 120; i++) {
    const kind = i % 4, s = 0.5 + r() * 3;
    if (kind === 0) add([(r() - 0.5) * 3900, -5, (r() - 0.5) * 12], [s, s, s]);
    else if (kind === 1) add([(r() - 0.5) * 3900, 0, 10], [s, s, s]);
    else if (kind === 2) { const c = [1200 + r() * 2600, 0, 1200 + r() * 2600]; add(c, [8, 8, 8]); add(c, [s, s, s]); }
    else add([(r() - 0.5) * 6000, 50, -500 - r() * 500], [s, s, s]);
  }
  const pos = geo.pos.slice(), idx = geo.idx.slice(), T = idx.length / 3;
  const inside = (b, p) => Math.abs(p[0] - b.c[0]) < b.h[0] - 0.01 && Math.abs(p[1] - b.c[1]) < b.h[1] - 0.01 &&
    Math.abs(p[2] - b.c[2]) < b.h[2] - 0.01;
  const want = [];
  let hidden = 0;
  for (let t = 0; t < T; t++) {
    const P = [0, 1, 2].map((q) => pos.slice(idx[t * 3 + q] * 3, idx[t * 3 + q] * 3 + 3));
    if (boxes.some((b) => P.every((p) => inside(b, p)))) hidden++;
    else want.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
  }
  assert.ok(hidden > 12 * 60 && want.length > 0, `the scene exercises both grids (${hidden} hidden)`);
  const st = E.TrackHiddenFaces.strip(geo, {});
  assert.equal(st.boxes, boxes.length);
  assert.equal(st.enclosed, hidden);
  assert.deepEqual(Array.from(geo.idx), want);
});

// Straight 12-node ribbon. buildRoadSteps used to allocate a fresh 14-wide offs
// and rise on every node; rise never changes and offs is rewritten from hw[k].
const ROAD_POS_SHA = "706b8faf6e53d5e38db0ba1dea670234ffd18d41f1d5cbd09562861f1aee8da4";
const ROAD_NRM_SHA = "79bd8936884a07bb8ed64c5358ab4ccfb23685a1a8bec9cf5f8edd0302415191";
const ROAD_IDX_SHA = "2ce879da3dd8219eceeabe290f0216fd16c7911b6c370646618d19ff59de8b4f";

function straightRoad(n) {
  const f64 = () => new Float64Array(n);
  const px = f64(), py = f64(), pz = f64(), tx = f64(), ty = f64(), tz = f64(), rx = f64(), ry = f64(), rz = f64(), hw = f64();
  for (let k = 0; k < n; k++) { px[k] = k * 8; tx[k] = 1; rz[k] = 1; hw[k] = 6; }
  return {
    n, total: n * 8, px, py, pz, tx, ty, tz, rx, ry, rz, hw,
    def: {
      id: "probe", turns: [],
      palette: { asphalt: [0.17, 0.18, 0.21], grass: [0.3, 0.42, 0.22], kerbA: [0.8, 0.1, 0.1], kerbB: [0.9, 0.9, 0.9] },
    },
  };
}

function shaOf(nums, Type) {
  return createHash("sha256").update(Buffer.from(Type.from(nums).buffer)).digest("hex");
}

function roadAnchorLine() {
  const lines = readFileSync(path.join(ROOT, "js/track/core/mesh.js"), "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) if (lines[i].indexOf("const by = bankOffsetAt(track, k, o)") >= 0) return i;
  throw new Error("road column anchor missing");
}

// One pause per node (v === 0), while offs and rise are both live. Object
// identity, not a source read: a reused array keeps a single WeakMap tag.
// The debugger has to be enabled before mesh.js is parsed, or the breakpoint
// never binds to that script.
function countColumnArrays(track) {
  const ctx = vm.createContext({
    console, Math, Number, Object, Array, Set, WeakMap,
    Float32Array, Float64Array, Uint8Array, Uint32Array, Int32Array,
    performance, Date,
  });
  const session = new inspector.Session();
  session.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) => {
    session.post(method, params, (err, res) => (err ? reject(err) : resolve(res)));
  });
  const rise = new Set(), offs = new Set();
  let meshUrl = "";
  session.on("Debugger.scriptParsed", (m) => {
    if (String(m.params.url).indexOf("core/mesh.js") >= 0) meshUrl = m.params.url;
  });
  session.on("Debugger.paused", (m) => {
    const frame = m.params.callFrames && m.params.callFrames[0];
    if (!frame) { session.post("Debugger.resume"); return; }
    session.post("Debugger.evaluateOnCallFrame", {
      callFrameId: frame.callFrameId,
      returnByValue: true,
      expression: `(() => {
        const wmR = (globalThis.__wmR ||= new WeakMap());
        const wmO = (globalThis.__wmO ||= new WeakMap());
        const tag = (wm, key, box) => {
          if (!box) return 0;
          if (!wm.has(box)) wm.set(box, (globalThis[key] = (globalThis[key] || 0) + 1));
          return wm.get(box);
        };
        const r = typeof rise !== "undefined" ? rise : (typeof ROAD_RISE !== "undefined" ? ROAD_RISE : null);
        const o = typeof offs === "undefined" ? null : offs;
        return [tag(wmR, "__riseN", r), tag(wmO, "__offsN", o)];
      })()`,
    }, (_err, res) => {
      const pair = res && res.result && res.result.value;
      if (pair) {
        if (pair[0]) rise.add(pair[0]);
        if (pair[1]) offs.add(pair[1]);
      }
      session.post("Debugger.resume");
    });
  });
  const line = roadAnchorLine();
  return post("Debugger.enable").then(() => {
    for (const f of ["js/core/log.js", "js/core/mat4.js", "js/track/core/geom.js", "js/track/core/surface.js", "js/track/core/spline.js"]) {
      vm.runInContext(readFileSync(path.join(ROOT, f), "utf8").replace(/^const /mg, "var "), ctx, { filename: absSrc(f) });
    }
    // mesh.js reads TrackSurface.findCorners (#9330); the probe ribbon has no
    // shelf profile (buildRoad's `typeof TrackSurface` branch), so expose only findCorners and turnCorners (#13751).
    ctx.TrackSurface = { findCorners: ctx.TrackSurface.findCorners, turnCorners: ctx.TrackSurface.turnCorners, profile: () => null };
    const file = absSrc("js/track/core/mesh.js");
    vm.runInContext(readFileSync(file, "utf8") + "\nglobalThis.TrackMesh = TrackMesh;\n", ctx, { filename: absSrc("js/track/core/mesh.js") });
    if (!meshUrl) throw new Error("mesh.js was not parsed under the debugger");
    return post("Debugger.setBreakpointByUrl", { lineNumber: line, url: meshUrl, condition: "v === 0" });
  }).then((bp) => {
    if (!bp.locations || !bp.locations.length) throw new Error("road breakpoint did not bind");
    let built;
    try { built = ctx.TrackMesh.buildRoad(track); }
    finally { session.disconnect(); }
    return { built, rise: rise.size, offs: offs.size };
  });
}

test("buildRoad reuses one rise row and one offset row across nodes", async () => {
  const n = 12;
  const { built, rise, offs } = await countColumnArrays(straightRoad(n));
  assert.equal(rise, 1, "rise is one array for the whole ribbon, saw " + rise);
  assert.equal(offs, 1, "offs is rewritten in place, saw " + offs);
  assert.equal(built.pos.length, (n + 1) * 14 * 3, "twelve nodes, fourteen columns, plus the seam ring");
  assert.equal(shaOf(built.pos, Float64Array), ROAD_POS_SHA);
  assert.equal(shaOf(built.nrm, Float64Array), ROAD_NRM_SHA);
  assert.equal(shaOf(built.idx, Uint32Array), ROAD_IDX_SHA);
});

// ---- the hidden-face strip's cross-build memo (js/track/core/hidden-faces.js, #15008 X1, X3) ----
// It keeps one bit per source triangle for the last two circuits, not a copy of the kept index buffer,
// and one row per key, so a circuit rebuilt straight away cannot push the other one out.
// A hit never samples the ground, which is how these tests tell a hit from a miss.
// n small triangles in a row, every third one 5 m under the ground at y = 0 (buried, so stripped).
function stripSoup(n) {
  const pos = [], nrm = [], col = [], mat = [], idx = [];
  for (let t = 0; t < n; t++) {
    const y = t % 3 === 0 ? -5 : 5;
    pos.push(t * 2, y, 0, t * 2 + 1, y, 0, t * 2, y, 1);
    for (let k = 0; k < 3; k++) { nrm.push(0, 1, 0); col.push(0.5, 0.5, 0.5); mat.push(0); idx.push(t * 3 + k); }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), col: new Float32Array(col), mat: new Float32Array(mat), idx: new Uint32Array(idx) };
}
const STRIP_GROUND = { pos: [-10, 0, -10, 5000, 0, -10, 5000, 0, 10, -10, 0, 10], idx: [0, 1, 2, 0, 2, 3] };
function stripHarness(H = require("../../tools/lib/track-build-vm.cjs").buildContext().sandbox.TrackHiddenFaces) {
  return (key, n, cache = true) => {
    let samples = 0;
    const geo = stripSoup(n);
    const stats = H.strip(geo, { groundY: () => { samples++; return 0; }, terrain: STRIP_GROUND, buildMemoKey: key, buildMemoCache: cache });
    return { hit: samples === 0, idx: Array.from(geo.idx), stats };
  };
}
const sameStrip = (a, b) => {
  assert.deepEqual(a.idx, b.idx);
  for (const k of ["trisBefore", "trisAfter", "enclosed", "buried", "bottom", "boxes"]) assert.equal(a.stats[k], b.stats[k], k);
};

test("A, B, A: the return is a hit with the same kept triangles and stats", () => {
  const strip = stripHarness();
  const a = strip("A", 100), b = strip("B", 61), back = strip("A", 100);
  assert.equal(a.hit, false); assert.equal(b.hit, false); assert.equal(back.hit, true);
  assert.equal(a.stats.trisAfter, 66, "every third triangle of 100 is buried");
  sameStrip(back, a);
  sameStrip(strip("B", 61), b);
});

test("the memo holds two circuits", () => {
  const strip = stripHarness();
  strip("A", 100); strip("B", 61); strip("C", 40);
  assert.equal(strip("B", 61).hit, true);
  assert.equal(strip("A", 100).hit, false, "the third circuit pushed the oldest out");
});

test("A, B, B leaves one row each: A is still a hit", () => {
  const strip = stripHarness();
  strip("A", 100); strip("B", 61);
  assert.equal(strip("B", 61, false).hit, false, "a straight rebuild skips the lookup");
  assert.equal(strip("A", 100).hit, true);
  assert.equal(strip("B", 61).hit, true);
});

test("a row costs one bit per source triangle", () => {
  const made = [];
  class Counted extends Uint8Array { constructor(n) { super(n); made.push(this.byteLength); } }
  const ctx = vm.createContext({ Uint8Array: Counted, MAT_FLAG: 15 });
  const src = readFileSync(new URL("../../js/track/core/hidden-faces.js", import.meta.url), "utf8");
  vm.runInContext(src + "\nthis.H = TrackHiddenFaces;", ctx, { filename: absSrc("js/track/core/hidden-faces.js") });
  const strip = stripHarness(ctx.H);
  strip("A", 1001);
  assert.equal(made.at(-1), 126, "ceil(1001 / 8) bytes, the last array the strip makes");
});
