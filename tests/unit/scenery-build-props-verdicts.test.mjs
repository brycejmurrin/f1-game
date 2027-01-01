// #7681 (#7616 rows 6, 10, 16, 17): prop verdict hygiene in build-props / graph.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const BP = read("js/track/scenery/build-props.js");

function load() {
  const sb = { Math, Array, Object, JSON, Number, Infinity, isFinite, console };
  sb.window = sb;
  vm.createContext(sb);
  seedLog(sb);
  for (const rel of ["js/track/core/geom.js", "js/track/scenery/graph.js"])
    vm.runInContext(read(rel).replace(/^const\b/gm, "var"), sb, { filename: absSrc(rel) });
  return sb;
}
const { TrackGraph, TrackGeom } = load();
const AT = (o) => ({ o, r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] });

test("RAW carries roundNormals, so a swaying baked op rounds its canonical normals", () => {
  assert.match(BP, /const RAW = \{[^}]*roundNormals: TrackGeom\.roundNormals[^}]*\};/);
});

test("_pitRejected is per op: a stale flag from an earlier op never cuts a later trunk-less model short", () => {
  const g = TrackGraph.create({ raw: TrackGeom });
  const calls = [];
  const emit = {
    addBox: (o) => { o._pitRejected = true; calls.push("box"); return false; },   // the pit complex rejects it
    addCyl: (o) => { calls.push("cyl"); return false; },                         // a plain (road) rejection: no flag set
    addCone: () => { calls.push("cone"); return true; },
  };
  const out = { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 };
  g.instance("m", AT([0, 0, 0]), (rec) => {
    rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]);
    rec.cyl([0, 0, 0], 0.3, 4, [1, 1, 1], 6);
    rec.cone([0, 3, 0], 2, 4, [0, 1, 0], 7);
  }, { kind: "plain" }, emit, out);
  assert.deepEqual(calls, ["box", "cyl", "cone"]);
});

test("the verdict replay does not log a second badPrimitive for a code-2 verdict", () => {
  // the dry run already pushed the diagnostic; the replay only returns false
  assert.doesNotMatch(BP, /tv\[o\._vIdx\+\+\]; if \(v !== 1\) return v === 0 \? \(_culled\+\+, false\) : badPrimitive/);
});

test("the billboard-accent panel is seated on the post top, not beside it", () => {
  assert.match(BP, /place\(k, side, 6 \+ 0\.6, \[1\.2, 9\.4, 5\],[^\n]*, -6\);/);
  // geometry: place() puts the box foot at ground − 0.8 − deeper = post top (6 − 0.8)
  assert.equal(-0.8 - -6, 6 - 0.8);
  assert.ok(Math.abs(9.4 + -6 - 3.4) < 1e-9);
});

test("the seated billboard panel yields to a tower mass already standing there (singapore frac 0.280)", () => {
  assert.match(BP, /const pa = anchor\(k, side, 6\.6\);\n\s+if \(massBlocked\(pa\.c, 1\.2, 5,[^\n]*placeSeq \+= 2; return; \}/);
  assert.match(BP, /billboard accent SUPPRESSED/);
});

// #16526 row 1. Singapore without its street walls or its own scenery: nothing else hides the board's limit there.
test("a billboard accent that yields to a tower sets no driving limit", () => {
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const Tracks = buildContext(null, { quiet: true }), ctx = Tracks._vmContext, yielded = [];
  ctx.Log = Object.assign({}, ctx.Log, {
    enabled: () => true, error() {}, warn() {}, info() {}, trace() {},
    debug: (ns, msg) => {
      const m = /billboard accent SUPPRESSED at k=(\d+) side=(-?1)/.exec(msg);
      if (m) yielded.push([+m[1], +m[2]]);
    },
  });
  const def = Tracks.LIST.find((d) => d.id === "singapore");
  const track = Tracks.build(Object.assign({}, def, { street: false, scenery() {} }));
  assert.ok(yielded.length >= 2, `${yielded.length} boards yielded: the case is not exercised`);
  for (const [k, side] of yielded) {
    const lim = (side > 0 ? track.barR : track.barL)[k] - track.hw[k];
    // the undrawn panel's face would be 6.0 m out, less the car's 1.1 m
    assert.ok(lim > 4.95, `k=${k} side ${side}: the car stops ${lim.toFixed(2)} m out at a board that is not drawn`);
  }
});
