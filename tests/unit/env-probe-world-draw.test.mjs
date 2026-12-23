/* env-probe-world-draw — the car env probe draws no chunked road or terrain.
 *
 * Issue #12850 R2 (#12688). At PerfGov.tier() < 3 drawWorldMeshes swaps the
 * road and terrain to their chunked meshes, and both chunked draws sit behind
 * `if (!envProbe)`. The only probe call runs at tier < 1, so the env cubemap
 * holds no road or terrain on the normal path. This pins that fact, so a change
 * that draws them into the probe (a visual + perf change that wants an env-face
 * A/B) is made deliberately, with this test edited alongside.
 *
 * Run: node --test tests/unit/env-probe-world-draw.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load() {
  const calls = [];
  const mat = () => ({});
  const chunked = (tag) => ({ tag, chunks: [{}] });
  const ctx = vm.createContext({
    Math, calls,
    hideMeshes: { props: true, gate: true, startline: true },
    LT: { roadRough: 1, surfDetail: 1, roadChunkLamps: 0, perChunkLights: 0, glareStr: 1 },
    MAT_IDENT: [],
    gfx: {
      chunkedTrackCoords: true,
      createChunkedMesh: (geo) => chunked(geo.tag),
      draw: (mesh) => calls.push(["draw", mesh && mesh.tag]),
      drawChunked: (mesh) => calls.push(["drawChunked", mesh && mesh.tag]),
    },
    PerfGov: { tier: () => 0, autoShed: () => 0 },
    _perChunkOff: false, _studioRig: false,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    _wmTerrainN: mat(), _wmTerrainD: mat(), _wmRoadWetN: mat(), _wmRoadWetD: mat(), _wmRoadDryN: mat(), _wmRoadDryD: mat(),
    track: { meshes: {}, terrainGeo: { tag: "terrain" }, roadGeo: { tag: "road" } },
  });
  vm.runInContext(symbolSource("function drawWorldMeshes("), ctx, { filename: absSrc(GAME_REL) });
  return ctx;
}

const chunkedDraws = (ctx, envProbe) => {
  ctx.calls.length = 0;
  vm.runInContext(`drawWorldMeshes({}, false, false, 0, ${envProbe}, null)`, ctx);
  return ctx.calls.filter((c) => c[0] === "drawChunked").map((c) => c[1]).sort();
};

test("tier 0: the camera pass draws chunked road and terrain", () => {
  const ctx = load();
  assert.deepEqual(chunkedDraws(ctx, false), ["road", "terrain"]);
});

test("tier 0: the env probe draws no chunked road or terrain (#12850 R2)", () => {
  const ctx = load();
  assert.deepEqual(chunkedDraws(ctx, true), []);
  assert.deepEqual(ctx.calls, [], "nor any unchunked fallback draw");
  // Same frame state, camera pass after the probe: both chunked meshes are live.
  assert.deepEqual(chunkedDraws(ctx, false), ["road", "terrain"]);
});

// #14456: the pit garages' rooms (meshes.bays) draw only for a view that can see into one. A 300 m row on z = 0
// whose doors open towards +z, so "behind" is -z.
test("the pit rooms draw from the lane and close behind the row, not from far behind it", () => {
  const ctx = load(), door = [];
  const rel = "js/track/scenery/pit-bays.js";
  vm.runInContext(fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(rel) });
  for (let x = 0; x <= 300; x += 30) door.push(x, 0, 0, 1);
  Object.assign(ctx, { hideMeshes: { gate: true, startline: true }, _wmPropsWetN: {}, _wmPropsWetD: {}, _wmPropsDryN: {}, _wmPropsDryD: {} });
  Object.assign(ctx.track, { pitBays: { door }, meshes: { props: { tag: "props" }, bays: { tag: "bays" } } });
  const drawn = (eye, probe = false) => {
    ctx.calls.length = 0; ctx.eye = eye; ctx.probe = probe;
    vm.runInContext("drawWorldMeshes({ eye }, false, false, 0, probe, null)", ctx);
    return ctx.calls.map((c) => c[1]).filter((t) => t === "props" || t === "bays");
  };
  assert.deepEqual(drawn([150, 3, -600]), ["props"], "far behind the row");
  assert.deepEqual(drawn([150, 3, 8]), ["props", "bays"], "on the lane");
  assert.deepEqual(drawn([150, 3, -40]), ["props", "bays"], "near, behind the row");
  assert.deepEqual(drawn([150, 3, 8], true), [], "the env probe draws neither");
});
