// The facade surface id (#7875 m4, #6515): a day city wall MASS carries its own surface, the wall material
// (CONCRETE / BRICK / STONE) plus SceneryCity.FACADE_FRAC in the id's fraction, at EXTREME props detail
// (propsHi) on a circuit whose def opts in (cityStyle.facadeHd: Monaco, Bryce's pilot pick M11).
//   * phone tier and detail 0: Monaco's whole scenery output (merged props, glass, every instanced batch)
//     hashes to the bytes pinned BEFORE the surface existed (tests/data/facade-surface.json),
//   * EXTREME: the surface reaches both mass paths (building() instanced batches, neonTower() merged soup), and
//     against the same build with the opt-in off ONLY the mat stream moves, by exactly FACADE_FRAC on wall ids,
//   * the fraction sits inside the window tsl-lit.js tests and under the 0.5 every fragment rounds at, so GLX,
//     WGX and a TLX program without the branch shade the wall as its layer (the matTex(0) A/B is untouched:
//     the pack layer index is the ROUNDED id).
// Pure Node: the real track build in the VM harness (as props-hi-detail.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const PIN = JSON.parse(readFileSync(path.join(ROOT, "tests", "data", "facade-surface.json"), "utf8"));
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");

const env = buildContext();
const orig = env.sandbox.TrackBuildProps;
let FEAT = null;
env.sandbox.TrackBuildProps = Object.assign({}, orig, {
  buildSteps: function* (track, o) { if (FEAT) track._detailFeatures = FEAT; return yield* orig.buildSteps(track, o); },
  build: (track, o) => { if (FEAT) track._detailFeatures = FEAT; return orig.build(track, o); },
});
const FRAC = env.sandbox.SceneryCity.FACADE_FRAC;
const WALLS = new Set([1, 2, 13]);   // TrackGeom.MAT CONCRETE, BRICK, STONE
const isFacade = (m) => Math.abs(m - Math.round(m) - FRAC) < 1e-9 && WALLS.has(Math.round(m));

const feed = (h, tag, a) => {
  if (!a) return;
  h.update(tag + ":" + a.length + ":");
  h.update(Buffer.from(Float64Array.from(a).buffer));
};
// Everything the scenery build hands a renderer: the merged props and glass, and every instanced batch.
function hashAll(track) {
  const h = createHash("sha256");
  for (const [name, g] of [["props", track.propsGeo], ["glass", track.glassGeo]])
    for (const k of ["pos", "nrm", "col", "mat", "idx"]) feed(h, name + "." + k, g && g[k]);
  for (const b of track.graph.batches().batches) {
    h.update("batch:" + b.model + ":" + (b.variant || 0) + ":" + b.count + ":");
    feed(h, "m", b.matrices); feed(h, "c", b.colors);
    for (const k of ["pos", "nrm", "col", "mat", "idx"]) feed(h, k, b.geo && b.geo[k]);
  }
  return h.digest("hex").slice(0, 16);
}

function build(id, { hi = false, mobile = false, optIn = true } = {}) {
  FEAT = hi ? { propsHi: true } : null;
  env.sandbox.GLX.mobileTier = mobile;
  let def = env.Tracks.LIST.find((d) => d.id === id);
  if (!optIn) def = Object.assign({}, def, { cityStyle: Object.assign({}, def.cityStyle, { facadeHd: false }) });
  const from = env.mark();
  try {
    const track = env.Tracks.build(def, { night: false });
    const batches = track.graph.batches().batches;
    const r = {
      hash: hashAll(track),
      soup: Array.from(track.propsGeo.mat),
      pos: Array.from(track.propsGeo.pos), idx: Array.from(track.propsGeo.idx), col: Array.from(track.propsGeo.col),
      batchMats: batches.map((b) => ({ model: b.model, count: b.count, mat: Array.from((b.geo && b.geo.mat) || []) })),
    };
    env.trim(from);
    env.release(track);
    return r;
  } finally { FEAT = null; env.sandbox.GLX.mobileTier = false; }
}

test("FACADE_FRAC is exact in the half-float mat stream and rounds to the wall layer", () => {
  assert.ok(FRAC > 0 && FRAC < 0.5, "under the 0.5 every fragment rounds at");
  for (const m of WALLS) {
    const v = new Float32Array([m + FRAC])[0];
    // Half precision at 8..16 is 1/128: a multiple of 1/128 survives the Float16 mat attribute (tlx-chunked.js).
    assert.equal((v * 128) % 1, 0, `${m + FRAC} is not exact in half precision`);
    assert.equal(Math.floor(v + 0.5), m);
  }
  const tsl = readFileSync(path.join(ROOT, "js/render/three/tsl-lit.js"), "utf8");
  const w = tsl.match(/fhFr\.greaterThan\(([\d.]+)\)\.and\(fhFr\.lessThan\(([\d.]+)\)\)/);
  assert.ok(w, "tsl-lit.js no longer spells the facade fraction window");
  assert.ok(+w[1] < FRAC && FRAC < +w[2], `FACADE_FRAC ${FRAC} outside the shader's window ${w[1]}..${w[2]}`);
});

for (const [label, opts] of [["phone tier", { mobile: true }], ["detail 0", {}]]) {
  test(`monaco ${label}: every scenery byte is the pinned pre-surface build, no facade id`, () => {
    const r = build("monaco", opts);
    assert.equal(r.soup.filter(isFacade).length, 0);
    assert.equal(r.batchMats.filter((b) => b.mat.some(isFacade)).length, 0);
    assert.equal(r.hash, PIN.monaco[opts.mobile ? "phone" : "d0"], `monaco ${label} scenery bytes moved`);
  });
}

test("monaco EXTREME: the surface reaches both mass paths, and only the mat stream moves", () => {
  const on = build("monaco", { hi: true }), off = build("monaco", { hi: true, optIn: false });
  assert.equal(off.soup.filter(isFacade).length, 0, "opt-in off builds no facade id");
  const soupN = on.soup.filter(isFacade).length;
  assert.ok(soupN > 0, "neonTower() bodies (merged soup) carry no facade id");
  const inst = on.batchMats.filter((b) => b.mat.length && b.mat.every(isFacade));
  assert.ok(inst.length > 0 && inst.every((b) => /^unit-box:\d+\.25$/.test(b.model)), "building() masses (instanced) carry no facade id");
  assert.deepEqual(on.pos, off.pos); assert.deepEqual(on.idx, off.idx); assert.deepEqual(on.col, off.col);
  assert.equal(on.soup.length, off.soup.length);
  for (let i = 0; i < on.soup.length; i++) {
    if (on.soup[i] === off.soup[i]) continue;
    assert.ok(isFacade(on.soup[i]) && on.soup[i] - FRAC === off.soup[i], `vertex ${i}: ${off.soup[i]} -> ${on.soup[i]}`);
  }
  // The instanced masses: the same placements, keyed by the surface instead of the bare wall id.
  const count = (bs, re) => bs.filter((b) => re.test(b.model)).reduce((s, b) => s + b.count, 0);
  const masses = (bs) => count(bs, /^unit-box:(1|2|13)(\.25)?$/);
  assert.equal(masses(on.batchMats), masses(off.batchMats));
});

test("a circuit without the opt-in builds no facade id at EXTREME", () => {
  const r = build("baku", { hi: true });
  assert.equal(r.soup.filter(isFacade).length, 0);
  assert.equal(r.batchMats.filter((b) => b.mat.some(isFacade)).length, 0);
});
