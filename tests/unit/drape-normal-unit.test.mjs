/* drape-normal-unit.test.mjs — #7927 member 6.
 *
 * The drape cell normal is quantised onto a 0.02 grid and its y is
 * sqrt(max(0.5, 1 - ux² - uz²)). That y is the unit-sphere value at or under
 * 45° (ux²+uz² <= 0.5) and a constant sqrt(0.5) past it, so |u| > 1 on the
 * steeper cells. drapeQuantNormal divides those cells back to unit length and
 * leaves the shallower ones as the old vector, bit for bit.
 *
 * The fleet half builds every shipped circuit in the track VM and counts the
 * cells the build actually emits. A cell is named
 * `<id> #<n> k=<k> side=<side> i=<i> j=<j> ux=<ux> uz=<uz> @(<cx>,<cz>)`.
 *
 * Run: node --test tests/unit/drape-normal-unit.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

// The expression that shipped before this change. Bit-identity is Object.is
// against this, not a tolerance.
function oldNormal(ux, uz) {
  return [ux, Math.sqrt(Math.max(0.5, 1 - ux * ux - uz * uz)), uz];
}

function horizontal2(ux, uz) {
  return ux * ux + uz * uz;
}

function expectNormal(ux, uz) {
  const u = oldNormal(ux, uz);
  if (horizontal2(ux, uz) > 0.5) {
    const m = Math.hypot(u[0], u[1], u[2]) || 1;
    return [u[0] / m, u[1] / m, u[2] / m];
  }
  return u;
}

function cellName(id, n, c) {
  return `${id} #${n} k=${c.k} side=${c.side} i=${c.i} j=${c.j} ux=${c.ux} uz=${c.uz} @(${c.cx.toFixed(2)},${c.cz.toFixed(2)})`;
}

function dropBuild(track) {
  if (!track || typeof track !== "object") return;
  for (const k of Object.keys(track)) {
    if (/Geo$/.test(k) || k === "meshes" || k === "graph" || k === "props") track[k] = null;
  }
}

test("quantised drape normals: under 45° bit-identical, steeper cells unit length, fleet census", { timeout: 900000 }, () => {
  const Tracks = buildContext(null, { quiet: true, assets: true });
  const TM = Tracks._vmContext.TrackModels;
  assert.equal(typeof TM.drapeQuantNormal, "function");
  assert.equal(typeof TM.setDrapeCellTap, "function");

  let gridSteep = 0;
  let gridShallow = 0;
  for (let a = -50; a <= 50; a++) {
    for (let b = -50; b <= 50; b++) {
      const ux = a / 50, uz = b / 50;
      const got = TM.drapeQuantNormal(ux, uz);
      const old = oldNormal(ux, uz);
      const want = expectNormal(ux, uz);
      const h2 = horizontal2(ux, uz);
      assert.equal(got[0], want[0], `grid ${ux},${uz} x`);
      assert.equal(got[1], want[1], `grid ${ux},${uz} y`);
      assert.equal(got[2], want[2], `grid ${ux},${uz} z`);
      if (h2 <= 0.5) {
        gridShallow++;
        assert.equal(got[0], old[0], `shallow grid ${ux},${uz} x`);
        assert.equal(got[1], old[1], `shallow grid ${ux},${uz} y`);
        assert.equal(got[2], old[2], `shallow grid ${ux},${uz} z`);
      } else {
        gridSteep++;
        const len2 = got[0] * got[0] + got[1] * got[1] + got[2] * got[2];
        assert.ok(Math.abs(len2 - 1) < 1e-12, `steep grid ${ux},${uz} |u|^2=${len2}`);
      }
    }
  }
  assert.ok(gridShallow > 0, "the 0.02 grid has cells at or under 45°");
  assert.ok(gridSteep > 0, "the 0.02 grid has cells steeper than 45°");

  const steep = [];
  const byCircuit = [];
  let total = 0;
  let shallow = 0;
  for (const def of Tracks.LIST) {
    const cells = [];
    TM.setDrapeCellTap((c) => { cells.push(c); });
    let track = null;
    try {
      track = Tracks.build(def);
    } catch (e) {
      TM.setDrapeCellTap(null);
      throw new Error(`${def.id}: ${e && e.message ? e.message : e}`);
    } finally {
      TM.setDrapeCellTap(null);
    }
    let steepHere = 0;
    for (let n = 0; n < cells.length; n++) {
      const c = cells[n];
      const old = oldNormal(c.ux, c.uz);
      const want = expectNormal(c.ux, c.uz);
      const name = cellName(def.id, n, c);
      const h2 = horizontal2(c.ux, c.uz);
      assert.equal(c.x, want[0], name);
      assert.equal(c.y, want[1], name);
      assert.equal(c.z, want[2], name);
      assert.equal(TM.drapeQuantNormal(c.ux, c.uz)[0], c.x, name);
      assert.equal(TM.drapeQuantNormal(c.ux, c.uz)[1], c.y, name);
      assert.equal(TM.drapeQuantNormal(c.ux, c.uz)[2], c.z, name);
      total++;
      if (h2 <= 0.5) {
        shallow++;
        assert.equal(c.x, old[0], name);
        assert.equal(c.y, old[1], name);
        assert.equal(c.z, old[2], name);
      } else {
        steepHere++;
        const len2 = c.x * c.x + c.y * c.y + c.z * c.z;
        assert.ok(Math.abs(len2 - 1) < 1e-12, `${name} |u|^2=${len2}`);
        steep.push(name);
      }
    }
    byCircuit.push(`${def.id} cells=${cells.length} steeper=${steepHere}`);
    dropBuild(track);
    track = null;
  }

  assert.ok(total > 0, "a shipped circuit emits drape cells");
  assert.equal(shallow + steep.length, total);
  const summary = [
    `grid under45=${gridShallow} steeper=${gridSteep}`,
    `fleet circuits=${Tracks.LIST.length} cells=${total} under45=${shallow} steeper=${steep.length}`,
    ...byCircuit,
    ...steep.map((name) => `STEEP ${name}`),
  ];
  console.log(summary.join("\n"));
  fs.mkdirSync("scratch", { recursive: true });
  fs.writeFileSync(path.join("scratch", "drape-steep-cells.txt"), summary.join("\n") + "\n");
});
