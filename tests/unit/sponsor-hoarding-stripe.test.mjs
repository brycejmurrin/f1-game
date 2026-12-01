// sponsorHoarding `stripe` (#7760 B6): a two-tone board is the plain board plus
// ONE band per panel across its face, in a contrasting palette colour, deeper
// than the board (reads on both faces) and shorter than the panel (no end face
// coplanar with the board's). Without the option the emitter is unchanged.
// Pure Node — records the addBox calls of a stub build.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function boards(opts) {
  const sb = { Math, Map, Set, Object, Array, JSON, Number, Float32Array, Float64Array };
  vm.createContext(sb);
  seedLog(sb);
  for (const f of ["js/core/mat4.js", "js/track/core/geom.js", "js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/guards.js", "js/track/scenery/structures.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  const TG = sb.TrackGeom, n = 100;
  const out = { pos: [], nrm: [], col: [], idx: [], mat: [] };
  const hw = new Float32Array(n).fill(6), px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n);
  for (let k = 0; k < n; k++) pz[k] = k * 4;
  const boxes = [];
  const S = sb.SceneryStructures.create({
    out, track: {}, def: { id: "stub" }, n, ds: 4, hw, px, py, pz, NIGHT: false, MAT: TG.MAT,
    addBox: (_o, c, sz, col) => boxes.push({ c, sz, col }), addCyl() {}, addFrustum() {}, addPrism() {}, RAW: TG,
    blockAt() {}, post() {}, recordBarrier() {}, indexBarrier() {},
    groundYAt: () => 0, terrainYAt: () => 0, onTrack: () => false, overheadSpan: () => true, rejBox: () => false,
    hash: () => 0.5, cross: TG.cross, norm: TG.norm, vadd: TG.vadd,
    anchor: (k, side, gap) => ({ c: [side * (6 + gap), 0, k * 4], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] }),
    kitOf: (_key, def) => def, noteSuppressed() {}, note() {}, instance() { return true; },
  });
  S.sponsorHoarding(0.1, 0.3, -1, 10, opts);
  return boxes;
}

const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const DARK = [[0.10, 0.30, 0.62], [0.86, 0.16, 0.14], [0.12, 0.14, 0.22]];

for (const style of ["panel", "barrierTop", "banner", "double"]) {
  test(`sponsorHoarding stripe adds one contrasting band per ${style} board`, () => {
    const plain = boards({ style, palette: DARK, step: 8 });
    const striped = boards({ style, palette: DARK, step: 8, stripe: true });
    const faces = plain.filter((b) => b.sz[2] > 4 && b.sz[0] <= 0.16);   // the printed boards
    assert.ok(faces.length >= 3, `${style}: boards emitted (${faces.length})`);
    const bands = striped.filter((b) => !plain.some((p) => p.c.join() === b.c.join() && p.sz.join() === b.sz.join()));
    const perBoard = style === "double" ? faces.length / 2 : faces.length;
    assert.equal(bands.length, perBoard, `${style}: one band per board`);
    for (const band of bands) {
      const board = faces.find((f) => Math.abs(f.c[2] - band.c[2]) < 1e-6);
      assert.ok(board, `${style}: band sits on a board`);
      assert.ok(band.sz[0] - board.sz[0] >= 0.06 - 1e-9, `${style}: band ≥ 3 cm proud of each face (coplanar-audit MIN_SEP)`);
      assert.ok(band.sz[2] < board.sz[2], `${style}: band shorter than the panel (no coplanar end)`);
      assert.ok(band.sz[1] < board.sz[1] * 0.5, `${style}: a band, not a second board`);
      assert.ok(Math.abs(lum(band.col) - lum(board.col)) > 0.3, `${style}: band contrasts with its board`);
    }
  });
}

test("sponsorHoarding stripe takes an explicit colour; a light board gets a dark band", () => {
  const set = boards({ palette: DARK, stripe: [0.2, 0.9, 0.2], step: 8 });
  assert.ok(set.some((b) => b.col.join() === "0.2,0.9,0.2"), "explicit [r,g,b] used");
  const light = boards({ palette: [[0.94, 0.92, 0.90], [0.12, 0.14, 0.22]], stripe: true, step: 8 });
  const lightBoards = light.filter((b) => b.sz[2] > 4 && b.sz[0] === 0.16 && lum(b.col) > 0.6);
  const lightBands = light.filter((b) => b.sz[0] > 0.16 && lightBoards.some((f) => Math.abs(f.c[2] - b.c[2]) < 1e-6));
  assert.ok(lightBands.length >= 1 && lightBands.every((b) => lum(b.col) < 0.3), "dark band on a light board");
});
