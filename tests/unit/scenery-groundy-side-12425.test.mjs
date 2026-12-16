// #12425: every scenery ground sample beside a stand or the ferris wheel names
// its SIDE. groundYAt forwards to surface.heightAt(k, dist, side), and only the
// pit side's branch flattens the pit complex: a side-less sample read the
// unflattened profile, so a pit-side grandstand's note y and rear-fascia top
// disagreed with its shell sections (which pass side), and the ferris wheel's
// fallback foot sat off the flattened ground.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const PIT_SIDE = 1, FLAT = 4, RAW = 9;   // the pit side reads the flattened ground

function build(over = {}) {
  const sb = { Math, Map, Set, Object, Array, JSON, Number, Infinity, isFinite, Float32Array, Float64Array, Uint8Array };
  sb.window = sb;
  vm.createContext(sb);
  seedLog(sb);
  for (const f of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/scenery/guards.js",
    "js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  const TG = sb.TrackGeom, n = 100;
  const rec = { notes: [], samples: [], boxes: [] };
  const ctx = {
    out: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    glassBuf: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    track: { total: n * 4, rx: new Float32Array(n).fill(1), ry: new Float32Array(n), rz: new Float32Array(n),
      tx: new Float32Array(n), ty: new Float32Array(n), tz: new Float32Array(n).fill(1) },
    def: { id: "stub", street: false }, theme: "neutral", n, ds: 4,
    hw: new Float32Array(n).fill(6), px: new Float32Array(n), py: new Float32Array(n),
    pz: Float32Array.from({ length: n }, (_, k) => k * 4),
    NIGHT: false, MAT: TG.MAT, lod: (x) => x, seat: { prism: () => {} },
    addBox: (o, c, sz, ...rest) => { rec.boxes.push({ c: c.slice(), sz: sz.slice() }); return TG.addBox(o, c, sz, ...rest); },
    addCyl: TG.addCyl, addCone: TG.addCone, addFrustum: TG.addFrustum, addPrism: TG.addPrism, addPyramid: TG.addPyramid, RAW: TG,
    post() {}, recordBarrier() {}, indexBarrier() {}, indexSolid() {},
    groundYAt: (k, dist, side) => { rec.samples.push(side); return side === PIT_SIDE ? FLAT : RAW; },
    terrainYAt: () => null, onTrack: () => false, overheadSpan: () => true, rejBox: () => false,
    massBlocked: () => false, treeInFootprint: () => false, reserveEmittedSolid() {},
    hash: () => 0.5, cross: TG.cross, norm: TG.norm, vadd: TG.vadd, upOf: () => [0, 1, 0],
    anchor: (k, side, gap) => ({ c: [side * (6 + gap), FLAT, k * 4], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] }),
    kitOf: (_key, def) => def, noteSuppressed() {}, noteSpan() {},
    note: (kind, c, sz, meta) => { const r = { kind, c, sz, meta }; rec.notes.push(r); return r; },
    unnote() {}, blockAt() {}, massAdd() {},
    instance: () => 1,
    ...over,
  };
  const C = sb.SceneryStands.createCrowd(ctx, ctx.anchor, () => FLAT);
  return { S: sb.SceneryStructures.create(ctx), C, rec };
}

test("#12425: a pit-side grandstand samples its ground on its own side", () => {
  const { C, rec } = build();
  C.grandstand(0.3, PIT_SIDE, 6, 40);
  assert.ok(rec.samples.length > 0, "the stand sampled the ground");
  assert.deepEqual(rec.samples.filter((s) => s !== PIT_SIDE), [], "no side-less (unflattened) sample");
  const note = rec.notes.find((r) => r.kind === "grandstand");
  assert.equal(note.c[1], FLAT + 6, "the note sits on the flattened ground the shell stands on");
});

test("#12425: a three-tier pit-side stand's rear fascia stands on the shell's seat reference", () => {
  // Three tiers put the fascia past the shell's back face, onto the fallback
  // piece whose top is groundYAt(k, gap + fm) - 0.8: the shell's seatRef.
  const { C, rec } = build();
  C.grandstandEx(0.3, PIT_SIDE, 6, 40, null, null, { tiers: 3 });
  assert.deepEqual(rec.samples.filter((s) => s !== PIT_SIDE), [], "no side-less (unflattened) sample");
  const bottoms = rec.boxes.map((b) => +(b.c[1] - b.sz[1] / 2).toFixed(4));
  const seatRef = FLAT - 0.8;
  assert.ok(bottoms.includes(+(seatRef - 0.1).toFixed(4)), "the fascia starts 0.1 under the flattened seatRef");
  assert.ok(!bottoms.includes(+(RAW - 0.8 - 0.1).toFixed(4)), "never on the unflattened profile");
});

test("#12425: the ferris wheel's fallback foot reads the flattened pit-side ground", () => {
  const { S, rec } = build();
  S.ferrisWheel(30, PIT_SIDE, 20, 15);
  assert.ok(rec.samples.length > 0, "the null-terrain fallback sampled groundYAt");
  assert.deepEqual(rec.samples.filter((s) => s !== PIT_SIDE), [], "with the side");
});
