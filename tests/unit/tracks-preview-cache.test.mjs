/* tracks-preview-cache.test.mjs — race-select preview cache: adoptPreviewCenterline
 * (the build worker's route) primes typed arrays; plain {line:false} must NOT auto-store
 * (editors and factory tests mutate same-id defs).
 *
 * Run: node --test tests/unit/tracks-preview-cache.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";



const MANIFEST = createRequire(import.meta.url)("../../tools/manifest.cjs");

function loadTracks() {
  const sandbox = {
    Math, Array, Float32Array, Float64Array, Uint16Array, Uint32Array, Object, JSON, Map, Set,
    isNaN, isFinite, parseInt, parseFloat,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  const runFile = (relPath) => {
    const src = fs.readFileSync(path.join(ROOT, relPath), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: absSrc(relPath) });
  };
  for (const entry of MANIFEST.TRACK_VM) {
    if (entry === "@circuits") {
      for (const id of MANIFEST.CIRCUITS) runFile(MANIFEST.circuitPath(id));
      for (const file of MANIFEST.LAZY_SCENERY) runFile(file);
    } else {
      runFile(entry);
    }
  }
  return ctx;
}

// The production route (build-client.js previewMap): build fresh, then adopt.
function prime(Tracks, def) {
  const track = Tracks.buildCenterline(def, { line: false });
  assert.equal(Tracks.adoptPreviewCenterline(def, track), true);
  return track;
}

test("an adopted centreline: buildCenterline({line:false}) reuses typed arrays across calls", () => {
  const { Tracks } = loadTracks();
  const def = Tracks.LIST.find((t) => t && t.id === "monza");
  assert.ok(def, "monza must be in LIST");
  if (Tracks.forgetPreviewCenterline) Tracks.forgetPreviewCenterline("monza");
  const a = prime(Tracks, def);
  const b = Tracks.buildCenterline(def, { line: false });
  assert.notEqual(a, b, "shallow clone so callers can null bankP safely");
  assert.equal(a.px, b.px, "typed arrays stay shared (the cache win)");
  assert.equal(a.line, null);
  assert.ok(a.map && a.map.length > 2);
});

test("plain {line:false} does not auto-store into the preview cache", () => {
  const { Tracks } = loadTracks();
  const def = Tracks.LIST.find((t) => t && t.id === "spa");
  assert.ok(def, "spa must be in LIST");
  Tracks.forgetPreviewCenterline("spa");
  const a = Tracks.buildCenterline(def, { line: false });
  const b = Tracks.buildCenterline(def, { line: false });
  assert.notEqual(a.px, b.px, "second plain line:false rebuilds (no silent cache)");
});

test("forgetPreviewCenterline drops the cache entry", () => {
  const { Tracks } = loadTracks();
  const def = Tracks.LIST.find((t) => t && t.id === "monza");
  const a = prime(Tracks, def);
  Tracks.forgetPreviewCenterline("monza");
  const b = Tracks.buildCenterline(def, { line: false });
  assert.notEqual(a.px, b.px, "after forget, a fresh centreline is built");
});

test("adoptPreviewCenterline primes the cache without rebuilding", () => {
  const { Tracks } = loadTracks();
  const def = Tracks.LIST.find((t) => t && t.id === "spa");
  assert.ok(def, "spa must be in LIST");
  Tracks.forgetPreviewCenterline("spa");
  const donor = Tracks.buildCenterline(def, { line: false });
  Tracks.forgetPreviewCenterline("spa");
  const stub = {
    total: donor.total, n: donor.n, map: donor.map, street: donor.street, line: null,
    px: donor.px, py: donor.py, pz: donor.pz, tx: donor.tx, ty: donor.ty, tz: donor.tz,
    rx: donor.rx, ry: donor.ry, rz: donor.rz, hw: donor.hw, bank: donor.bank, curv: donor.curv,
    bankP: donor.bankP, meshes: {},
  };
  assert.equal(Tracks.adoptPreviewCenterline(def, stub), true);
  const hit = Tracks.buildCenterline(def, { line: false });
  assert.equal(hit.px, stub.px, "adopted preview typed arrays are what buildCenterline returns");
  assert.equal(hit.total, stub.total);
});

test("the two most recently used preview centrelines survive browsing a third circuit", () => {
  const { Tracks } = loadTracks();
  const [a, b, c] = Tracks.LIST.slice(0, 3);
  const first = prime(Tracks, a), second = prime(Tracks, b);
  assert.equal(Tracks.buildCenterline(a, { line: false }).px, first.px);
  const third = Tracks.buildCenterline(c, { line: false, banking: false });
  assert.equal(Tracks.adoptPreviewCenterline(c, third), true);
  assert.equal(Tracks.buildCenterline(c, { line: false }).px, third.px);
  assert.equal(Tracks.buildCenterline(a, { line: false }).px, first.px);
  assert.notEqual(Tracks.buildCenterline(b, { line: false }).px, second.px);
});

// #10719 R3: previewKey hashes def.hwZones. Those used to be remapped on the first `points` read, so a preview
// adopted before the main thread read the points (the build worker's route, previewMap) stored under a key the
// next lookup, after that read, never matched. The worker's centreline comes from its own copy of the def.
test("a reversed def with hwZones hits the preview cache on its second preview", () => {
  const { Tracks } = loadTracks();
  const worker = loadTracks().Tracks;
  for (const id of ["paul_ricard", "monaco"]) {
    const def = Tracks.LIST.find((t) => t && t.id === id);
    assert.ok(def && def.reverse && def.hwZones, `${id}: a reversed def with hwZones`);
    assert.ok(Object.getOwnPropertyDescriptor(def, "points").get, `${id}: points not yet materialised`);
    Tracks.forgetPreviewCenterline(id);
    const wdef = worker.LIST.find((t) => t && t.id === id);
    const a = worker.buildCenterline(wdef, { line: false });
    // build-client.js previewMap carries the worker's shift before adopting (#5081); a hit without one rebuilds.
    if (Number.isFinite(wdef._sceneryShift)) def._sceneryShift = wdef._sceneryShift;
    assert.equal(Tracks.adoptPreviewCenterline(def, a), true);
    assert.ok(def.points.length > 2, `${id}: the main thread reads the points after the adopt`);
    const b = Tracks.buildCenterline(def, { line: false });
    assert.equal(b.px, a.px, `${id}: the second preview reuses the first one's typed arrays`);
  }
});

// #11578 m1: a designer draft keeps its id across a start-line move, so the key must cover startFrac and the path,
// and a hit must leave the caller's def with the _sceneryShift the build derived.
test("an adopted centreline rebuilds after a startFrac-only or same-count path edit", () => {
  const { Tracks, TrackDef } = loadTracks();
  const src = Tracks.LIST.find((t) => t && t.id === "monza");
  const pts = src.path.pts.map((p) => p.slice());
  const draft = () => ({ id: "draft-11578", name: "DRAFT", path: { len: src.path.len, pts: pts.map((p) => p.slice()) },
    startFrac: 0.1, sceneryStartFrac: 0 });
  const make = (d) => TrackDef.fromRaw(d);
  Tracks.forgetPreviewCenterline("draft-11578");
  const def = make(draft());
  const a = prime(Tracks, def);
  assert.ok(Number.isFinite(def._sceneryShift), "premise: a fresh build derives the shift");
  assert.equal(Tracks.buildCenterline(def, { line: false }).px, a.px, "premise: an unchanged def hits");

  const moved = make(Object.assign(draft(), { startFrac: 0.3 }));
  const b = Tracks.buildCenterline(moved, { line: false });
  assert.notEqual(b.px, a.px, "startFrac-only edit rebuilds");

  const nudged = make(draft());
  nudged.path.pts[5][0] += 7;
  assert.notEqual(Tracks.buildCenterline(nudged, { line: false }).px, a.px, "same-count path edit rebuilds");

  const again = make(draft());
  assert.equal(again._sceneryShift, undefined, "premise: a new def object carries no shift");
  assert.equal(Tracks.buildCenterline(again, { line: false }).px, a.px, "same draft still hits");
  assert.ok(Number.isFinite(again._sceneryShift), "a hit leaves the caller's def with a finite _sceneryShift");
  assert.equal(again._sceneryShift, def._sceneryShift);
});

test("a hit with no shift to carry rebuilds rather than dress at 0 (#11578)", () => {
  const { Tracks } = loadTracks();
  const def = Tracks.LIST.find((t) => t && t.id === "monaco");
  assert.ok(def.sceneryStartFrac != null, "premise: monaco moves its start line");
  Tracks.forgetPreviewCenterline("monaco");
  const a = Tracks.buildCenterline(def, { line: false });
  delete def._sceneryShift;
  assert.equal(Tracks.adoptPreviewCenterline(def, a), true);
  const b = Tracks.buildCenterline(def, { line: false });
  assert.notEqual(b.px, a.px, "no cached shift: a fresh build");
  assert.ok(Number.isFinite(def._sceneryShift), "the fresh build derived it");
});
