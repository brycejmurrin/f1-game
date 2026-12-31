// track-def-factory — js/track/core/def.js (TrackDef) is the ONE path from an
// authored circuit def to a Tracks.LIST entry, for the 52 script-tag circuits
// and for a runtime def alike (the track designer's js/editor/custom-tracks.js).
//
// It was carved out of js/track/tracks.js verbatim (dayPal/nightPal,
// elevationAt/hasRealElevation, realPoints/applyHwZones, the LIST mapper and
// materializeListPoints). The move is only safe if every circuit builds to the
// same bytes it did before, so this pins a golden hash per circuit — the fields
// fromRaw TRANSFORMS plus the MATERIALISED points (startFrac / reverse / hwZones
// remaps) — first captured from the pre-extraction tree, narrowed to the
// transformed fields 2026-11-11 (tests/data/def-factory-golden.json). A change
// here means the factory, or a circuit's road, moved: re-capture the golden
// deliberately, in the commit that means it, and say why.
//
// Run: node --test tests/unit/track-def-factory.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";


const require = createRequire(import.meta.url);

const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));
const GOLDEN = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/def-factory-golden.json"), "utf8")).hashes;

// The canon hashes what the FACTORY computes, not what a circuit file authors:
// the materialised points (startFrac / reverse / hwZones remaps, elevation
// fmap) plus the fields fromRaw derives, defaults, coerces or gates on
// presence. Authored pass-through data (turns, sectors, pit, scenery rows…)
// is copied verbatim — tests/unit/circuit-def-fields.test.mjs guards that
// copy — so hashing it re-captured the golden on every data edit (#3039 TK1-21).
const TRANSFORMED = [
  "laps", "gpLaps", "palette", "classic", "street", "banked", "flatTerrain",
  "kerbStyle", "berms", "terrainFalloffStart", "terrainMat", "sceneryCoordinates",
  "sceneryLapMirror", "ownPitStraight", "elevations",
  "reverse", "startFrac", "sceneryStartFrac",
];
const REMAPPED = ["hwZones", "bridges"];
function hashEntry(d) {
  const pts = d.points;
  const meta = {};
  for (const k of TRANSFORMED) if (k in d) meta[k] = d[k];
  const canon = JSON.stringify({ meta, pts: pts.map((p) => p.map((v) => +v.toFixed(6))) });
  return crypto.createHash("sha256").update(canon).digest("hex").slice(0, 16);
}

// A synthetic closed loop the way the designer stores one: [x, z] metres,
// ~40 control points, ~4.1 km, nothing a script tag ever authored.
function ellipsePath(n = 40, a = 800, b = 500) {
  const pts = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; pts.push([+(a * Math.cos(t)).toFixed(2), +(b * Math.sin(t)).toFixed(2)]); }
  let len = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; len += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return { len: Math.round(len), pts };
}

test("every shipped circuit builds to the bytes it built to before the factory moved", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  assert.equal(typeof ctx.TrackDef, "object", "js/track/core/def.js must define TrackDef in the TRACK_VM context");
  assert.equal(typeof ctx.TrackDef.fromRaw, "function");
  const bad = [];
  for (const d of Tracks.LIST) {
    if (!(d.id in GOLDEN)) { bad.push(`${d.id}: no golden row`); continue; }
    const h = hashEntry(d);
    if (h !== GOLDEN[d.id]) bad.push(`${d.id}: ${h} != golden ${GOLDEN[d.id]}`);
  }
  assert.deepEqual(bad, [], "a LIST entry no longer matches the pre-extraction golden — the def factory changed how that circuit builds");
  assert.equal(Object.keys(GOLDEN).length, Tracks.LIST.filter((t) => !t.custom).length, "golden rows == shipped circuits");
});

test("every field the golden leaves out is a verbatim copy of the authored def", () => {
  // The narrowing is only safe while fromRaw passes those fields through
  // untouched: a new transform on one of them must join TRANSFORMED.
  const Tracks = buildContext(undefined, { quiet: true });
  const { TrackDefs } = Tracks._vmContext;
  const bad = [];
  for (const d of Tracks.LIST) {
    if (d.custom) continue;
    const raw = TrackDefs.find((r) => r.id === d.id);
    // hwZones and bridges are remapped through startFrac/reverse in fromRaw (#10719 R3): verbatim on a def that
    // is neither rotated nor reversed, verbatim but for s / s0 / s1 otherwise (hwZones reach the hash via the points).
    const turned = !!(d.reverse || d.startFrac || d.sceneryStartFrac);
    for (const k of Object.keys(d)) {
      if (k === "points" || k === "custom" || TRANSFORMED.includes(k) || typeof d[k] === "function") continue;
      if (turned && REMAPPED.includes(k)) {
        const strip = (rows) => rows && rows.map(({ s, s0, s1, ...rest }) => rest);   // only s / s0 / s1 move
        if (JSON.stringify(strip(d[k] || null)) !== JSON.stringify(strip(raw[k] || null))) bad.push(`${d.id}.${k}`);
        continue;
      }
      const want = raw[k] === undefined ? [undefined, null] : [raw[k]];
      if (!want.includes(d[k])) bad.push(`${d.id}.${k}`);
    }
  }
  assert.deepEqual(bad, [], "fromRaw transforms a field the golden does not hash — add it to TRANSFORMED and re-capture");
});

test("the golden canon ignores authored pass-through data and sees every factory transform", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const d = Tracks.LIST.find((t) => t.id === "monza");
  const base = { ...d, points: d.points };
  const h0 = hashEntry(base);
  assert.equal(hashEntry({ ...base, turns: [], sectors: null, pit: { side: "left" }, name: "x" }), h0,
    "renumbering turns or editing pit/sector metadata must not re-capture the golden");
  for (const k of ["gpLaps", "laps", "startFrac", "reverse", "elevations", "palette"]) {
    assert.notEqual(hashEntry({ ...base, [k]: k === "palette" ? { ...base.palette, sky: 0 } : `mut-${k}` }), h0, `${k} is hashed`);
  }
  const moved = base.points.map((p, i) => (i === 3 ? [p[0] + 0.5, ...p.slice(1)] : p));
  assert.notEqual(hashEntry({ ...base, points: moved }), h0, "a materialised point moving is hashed");
});

test("rotating or reversing a full-lap width zone still narrows the whole built road", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const { TrackDef, TrackDefs } = Tracks._vmContext;
  // Source-space Monaco is reversed; Suzuka is rotated with a crossover;
  // Spa and banked Zandvoort are unrotated controls. Clone data, never mutate
  // the shipped defs or their lazy point caches.
  for (const id of ["monaco", "suzuka", "spa", "zandvoort"]) {
    const raw = TrackDefs.find((d) => d.id === id);
    const ordinary = TrackDef.fromRaw(raw);
    const narrowed = TrackDef.fromRaw({ ...raw, hwZones: [{ s0: 0, s1: 1, hw: 3, ease: 0.001 }] });
    const before = Tracks.buildCenterline(ordinary, { line: false });
    const after = Tracks.buildCenterline(narrowed, { line: false });
    assert.equal(after.n, before.n, `${id}: the resample is unchanged`);
    assert.equal(after.total, before.total, `${id}: lap length is unchanged`);
    for (const axis of ["px", "py", "pz"]) assert.deepEqual(after[axis], before[axis], `${id}: ${axis}`);
    assert.ok(narrowed.points.every((p) => p[3] === 3), `${id}: every control point receives the zone`);
    assert.ok(after.hw.every((hw) => hw === 3), `${id}: every resampled road node receives the zone`);
    assert.ok(before.hw.some((hw) => hw > 3), `${id}: the width change is observable`);
  }
});

test("fromRaw IS the LIST mapper: the same raw def yields the same entry", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  const raw = ctx.TrackDefs.find((d) => d.id === "suzuka");   // startFrac + bridges + hwZones: the remap-heavy one
  const again = ctx.TrackDef.fromRaw(raw);
  const built = Tracks.LIST.find((t) => t.id === "suzuka");
  assert.deepEqual(Object.keys(again).sort(), Object.keys(built).sort(), "same key set");
  assert.equal(hashEntry(again), hashEntry(built), "same metadata and materialised points");
  assert.equal(again.custom, false);
});

test("a runtime def (no script tag, no scenery file) builds a centreline through the same factory", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const { TrackDef } = Tracks._vmContext;
  const path40 = ellipsePath();
  const marker = [];
  const def = TrackDef.fromRaw({
    id: "custom-test0001", custom: true, name: "TEST LOOP", gp: "TEST LOOP GP", country: "",
    theme: "green", night: false, lengthKm: 4.1, baseHW: 7,
    pal: { grass: [0.2, 0.4, 0.2] },
    path: path40, startFrac: 0, sceneryCoordinates: "racing",
    hwZones: [{ s0: 0.25, s1: 0.35, hw: 5.5, ease: 0.02 }],
    elevations: [{ s: 0.6, halfM: 150, rise: 6 }],
    turns: [0.25, 0.5, 0.75],
    scenery: (api) => { marker.push(api && api.def && api.def.id); },
  });
  assert.equal(def.custom, true);
  assert.equal(def.classic, false);
  assert.ok(Number.isFinite(def.gpLaps) && def.gpLaps > 10, "gpLaps derives from lengthKm");
  assert.deepEqual(JSON.parse(JSON.stringify(def.palette.grass)), [0.2, 0.4, 0.2], "pal merges over dayPal defaults");
  assert.ok(Array.isArray(def.palette.kerbA), "…which supply the rest");
  assert.equal(typeof def.scenery, "function", "an inline closure rides the def (build-props resolves def.scenery before the registry)");
  // Points materialise lazily from `path`, then the hwZone narrows its window.
  const pts = def.points;
  assert.equal(pts.length, 40);
  assert.ok(pts.every((p) => p.length === 5 && p.every(Number.isFinite)));
  assert.equal(pts[0][3], 7, "baseHW outside the window");
  assert.ok(pts[12][3] < 6, "hwZone 0.25–0.35 narrows index 12/40");
  assert.deepEqual(JSON.parse(JSON.stringify(def.elevations)), [{ s: 0.6, halfM: 150, rise: 6 }], "no startFrac → no remap");
  const tr = Tracks.buildCenterline(def);
  assert.ok(Math.abs(tr.total - path40.len) / path40.len < 0.03, `total ${tr.total} ≈ chord length ${path40.len}`);
  assert.ok(tr.n >= 200 && tr.curv.length === tr.n);
  let kmax = 0; for (let i = 0; i < tr.n; i++) kmax = Math.max(kmax, Math.abs(tr.curv[i]));
  assert.ok(kmax > 1 / 400 && kmax < 1 / 150, `an 800x500 ellipse peaks near 1/312 m⁻¹ (got 1/${(1 / kmax).toFixed(0)})`);
  assert.equal(marker.length, 0, "buildCenterline never runs scenery (that is build())");
});

test("a def without a path still fails loudly, naming the circuit", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const { TrackDef } = Tracks._vmContext;
  const def = TrackDef.fromRaw({ id: "custom-nopath", custom: true, name: "X", theme: "green", baseHW: 7 });
  assert.throws(() => def.points, /custom-nopath.*no `path`/);
});

// #10719 R3: the anchor remap (elevations / bridges / hwZones through startFrac and reverse) is fraction math done in
// fromRaw, so a reader before the first `points` access (Tracks.previewKey) sees what a reader after it sees.
test("a reversed or rotated def reads the same anchors before and after its points materialise", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const { TrackDef, TrackDefs } = Tracks._vmContext;
  const ids = ["paul_ricard", "monaco", "suzuka"];
  for (const id of ids) {
    const raw = TrackDefs.find((d) => d && d.id === id);
    assert.ok(raw && raw.hwZones && (raw.reverse || raw.startFrac), `${id}: a reversed or rotated def with hwZones`);
    const def = TrackDef.fromRaw(raw);
    assert.ok(Object.getOwnPropertyDescriptor(def, "points").get, `${id}: points still lazy`);
    const before = JSON.stringify([def.hwZones, def.bridges, def.elevations]);
    assert.ok(def.points.length > 2);
    assert.equal(JSON.stringify([def.hwZones, def.bridges, def.elevations]), before, `${id}: anchors moved on the first points read`);
  }
});

// #16221 U1: banking paint wrap, zero-length arc divide, terrain Gram denominator.
test("a bank window wider than the lap keeps finite banking and the wrapped dominant sign", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  const raw = ctx.TrackDefs.find((d) => d.id === "singapore");
  const def = ctx.TrackDef.fromRaw({ ...raw, bankZones: [{ frac: 0, angleDeg: 18, widthM: 20000 }] });
  const tr = Tracks.buildCenterline(def);
  const bp = tr.bankP;
  assert.ok(bp, "singapore wide bankZones build a profile");
  const n = tr.n, ds = tr.total / n;
  const half = Math.max(1, Math.round(20000 / ds / 2));
  assert.ok(half > n, `window half ${half} exceeds lap nodes ${n}`);
  for (let k = 0; k < n; k++) {
    assert.equal(Number.isFinite(bp.lift[k]), true, `lift[${k}] finite`);
    assert.equal(Number.isFinite(bp.bsign[k]), true, `bsign[${k}] finite`);
  }
  const SM = Math.max(1, Math.round(12 / ds));
  const rawK = new Float64Array(n);
  for (let k = 0; k < n; k++) rawK[k] = ctx.TrackSpline.curvature(tr, k * ds);
  const ksm = new Float64Array(n);
  const wrapK = (x) => ((x % n) + n) % n;
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let j = -SM; j <= SM; j++) sum += rawK[wrapK(k + j)];
    ksm[k] = sum / (2 * SM + 1);
  }
  let dom = 0;
  for (let i = -half; i <= half; i++) dom += ksm[wrapK(i)];
  const good = dom >= 0 ? 1 : -1;
  let straight = 0, match = 0;
  for (let k = 0; k < n; k++) {
    if (Math.abs(ksm[k]) >= 0.004 || !(bp.lift[k] > 0)) continue;
    straight++;
    if (bp.bsign[k] === good) match++;
  }
  assert.ok(straight > 0, "wide window paints straights");
  assert.ok(match / straight > 0.9, `straight camber follows wrapped dominant sign ${good} (${match}/${straight})`);
});

test("a zero-length or single-point path keeps finite elevations", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const ctx = Tracks._vmContext;
  const raw = ctx.TrackDefs.find((d) => d.id === "fuji");
  assert.equal(ctx.TrackDef.hasRealElevation("fuji"), true);
  for (const pts of [[[0, 0]], [[1, 1], [1, 1], [1, 1]]]) {
    const def = ctx.TrackDef.fromRaw({ ...raw, path: { len: 1, pts } });
    const built = def.points;
    assert.equal(built.length, pts.length);
    for (let i = 0; i < built.length; i++) {
      assert.equal(Number.isFinite(built[i][1]), true, `point ${i} height finite for ${pts.length}-point path`);
    }
  }
});

test("a negative terrain Gram denominator is rejected before Math.sqrt", () => {
  const Tracks = buildContext(undefined, { quiet: true });
  const Q = Tracks._vmContext.TrackTerrainQuery;
  // Nearly parallel long edges: float Gram det is largely negative, so abs(den)<1e-9 misses it.
  const geo = {
    pos: [0, 0, 0, 1e8, 1, 1, 1e8, 2, 1.0000001],
    idx: [0, 1, 2],
  };
  const y0 = Q.terrainY({ terrainGeo: geo }, 0, 0);
  const y1 = Q.terrainY({ terrainGeo: geo }, 1e8, 1);
  assert.equal(y0, null, "degenerate negative-den triangle is not a hit at the origin");
  assert.equal(y1, null, "degenerate negative-den triangle is not a hit on an edge");
  const healthy = { pos: [0, 0, 0, 10, 1, 0, 0, 2, 10], idx: [0, 1, 2] };
  const yh = Q.terrainY({ terrainGeo: healthy }, 1, 1);
  assert.equal(Number.isFinite(yh), true, "a proper triangle still returns a finite height");
});
