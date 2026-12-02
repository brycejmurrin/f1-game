// kerb-by-corner — def.kerbs restyles single corners' painted kerbs (#7915, #7760 B5).
//
// Real circuits run a FLAT kerb at the apex and a SAUSAGE behind the exit (Red Bull
// Ring T1/T9/T10, Spa's Bus Stop, Monza's chicanes, Catalunya T10/T14, Silverstone).
// `kerbs: [{ turn, side: "apex" | "exit", style }]` anchors to the curated apex table
// (TrackMesh.kerbTurnSpans); Tracks.kerbStyleAt reads the result. Pinned here:
//   1. every authored row binds a corner and restyles at least one quad;
//   2. a sausage still drives as a kerb (onKerb, no barrier inside its band): never a wall;
//   3. no corner's APEX strip turns sausage — the apex keeps its flat kerb;
//   4. a circuit without the table is untouched (no per-quad arrays, the def default);
//   5. the resolver skips rows it cannot honour (the def copy is verbatim).
//
// Run: node --test tests/unit/kerb-by-corner.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

const IDS = ["redbull", "spa", "monza", "catalunya", "silverstone"];
let T = null;
const engine = () => { T = T || buildContext(null, { quiet: true }); return T; };

function built(id, extra) {
  const Tracks = engine(), ctx = Tracks._vmContext;
  const base = Tracks.LIST.find((d) => d.id === id);
  assert.ok(base, id);
  const def = extra ? Object.assign({}, base, extra) : base;
  const track = Tracks.build(def);
  return { def, track, ctx, Tracks, corners: ctx.TrackMesh.findCorners(track, 0.006) };
}

for (const id of IDS) {
  test(`${id}: every kerbs row binds a corner and lays a drivable sausage`, () => {
    const { def, track, ctx, Tracks, corners } = built(id);
    assert.ok(Array.isArray(def.kerbs) && def.kerbs.length, `${id}: built def lost kerbs`);
    const spans = ctx.TrackMesh.kerbTurnSpans(track, corners);
    assert.equal(spans.length, def.kerbs.length, `${id}: a row bound no corner`);
    const n = track.n, L = track.total;
    for (const sp of spans) {
      let sausage = 0;
      for (let k = sp.k0; k < sp.k1; k++) {
        const i = ((k % n) + n) % n, s = (i + 0.5) * L / n, x = sp.side * (track.hw[i] + 0.5);
        if (Tracks.kerbStyleAt(track, s, x) !== "sausage") continue;
        sausage++;
        assert.equal(Tracks.onKerb(track, s, x), 1, `${id} T${sp.turn} node ${i}: sausage does not read as kerb`);
        const bar = sp.side > 0 ? track.barR && track.barR[i] : track.barL && track.barL[i];
        // barL/barR are float32: a limit authored at exactly hw + 1.1 reads 1e-7 short of the double sum.
        assert.ok(!(bar < track.hw[i] + 1.1 - 1e-3), `${id} T${sp.turn} node ${i}: a barrier stands inside the sausage (${bar})`);
      }
      assert.ok(sausage > 0, `${id} T${sp.turn} ${sp.at}: no quad restyled`);
    }
  });

  test(`${id}: every apex strip stays flat`, () => {
    const { track, corners } = built(id);
    const n = track.n, bad = [];
    for (const c of corners) {
      const inside = c.sign > 0 ? -1 : 1;
      for (let k = c.k - c.lo; k < c.k + c.hi; k++) {
        const i = ((k % n) + n) % n;
        if (track.kerbStyL && (inside > 0 ? track.kerbStyR : track.kerbStyL)[i] === 2) bad.push(i);
      }
    }
    assert.deepEqual(bad, [], `${id}: apex quads restyled sausage`);
  });
}

test("a circuit without kerbs keeps one style everywhere", () => {
  const { track, Tracks, def } = built("suzuka");
  assert.equal(def.kerbs, undefined);
  assert.equal(track.kerbStyL, null);
  assert.equal(track.kerbStyR, null);
  assert.equal(Tracks.kerbStyleAt(track, 100, 5), def.kerbStyle || "flat");
});

test("rows the resolver cannot honour are skipped, valid ones kept", () => {
  const ok = { turn: 1, side: "exit", style: "sausage" };
  const { def, track, ctx, corners } = built("redbull", { kerbs: [ok, { turn: 0, side: "exit", style: "sausage" },
    { turn: 3, side: "inside", style: "flat" }, { turn: 4, side: "apex", style: "wall" }, { turn: 1.5, side: "apex", style: "flat" }, null] });
  assert.equal(def.kerbs.length, 6, "the def copy is verbatim");
  const spans = ctx.TrackMesh.kerbTurnSpans(track, corners);
  assert.deepEqual(JSON.parse(JSON.stringify(spans.map((s) => [s.turn, s.at, s.style]))), [[1, "exit", "sausage"]]);
});
