// scenery-baked-models-pin.test.mjs — characterization pin for the baked-models carve (#9573 m1, #7151 C14).
//
// The bakedModel / flushModels step moves out of build-props.js into its own leaf. A pure move ships the same
// scenery, so this file hashes what a build emits on two circuits that stamp pack models (monza: 8 keys, cota),
// once with the instanced-batch API (the browser path: placements batched, saving test applied) and once without
// (every VM sweep: copies at call time). Each hash covers the props soup's vertex arrays, every graph batch
// (model, count, matrices, colours), track.modelInstances and the light-occluder boxes the foliage stamps feed.
// The pins were recorded on the pre-move code; a carve that changes any of them changed behaviour.
// Re-pin only with a stated behaviour change (never to get green): print the new values with
//   PIN_PRINT=1 node --test tests/unit/scenery-baked-models-pin.test.mjs
//
// #9573 m2 (#7151 C15) reuses it for the lens/night fixtures step (the lens table, the mast fill and the
// track.lampPosts concat): a `lamps` hash (track.lampPosts plus hasAlwaysLamps) on every key, and singapore
// (a night circuit) built at night and by day, so both lens tables are pinned.
//
// Re-pinned 2026-12-10 #10152 m3 (PR #10198): cota verts only: one signBoard whose face the road guard refuses
// no longer leaves its bare 4-seg post (12 tris, nothing added; inst, models, lamps unchanged).
//
// Re-pinned 2026-12-11 #11030: landmark-kit basis offsets and sailCanopy member alignment (verts/models on singapore day/night).
//
// Re-pinned 2026-12-15 #12421: city.js C1 (a tower's medium-glass window restores the tower's METAL, not 0) moves monza
// verts and singapore day; the spire's round footprint (#12426) moves singapore day and night placement.
//
// Re-pinned 2026-12-17 #12815 (PR #12936): city.js PL_SINK 0.05 -> 0.08, nature.js hedge fold skip and MIN_SEP
// height lattice, pits.js shell/end caps one MIN_SEP under the roof move verts and models on all six keys (inst and
// lamps unchanged); reverting those three hunks alone restores the old pins (7/7).
//
// Re-pinned 2026-12-18 #13714 (PR #13742): build-props passes foldSmall keep:false for a shipped circuit, so short
// pine / marshalPost runs (FOLD_KEEP, designer builds only now) fold into the soup: verts on the four |inst keys
// (inst, models, lamps unchanged; |copy never instances); restoring keep:true alone restores the old pins (7/7).
//
// Re-pinned 2026-12-18 (audit landmarks, on top of #13714): cota verts and models only. The required
// `cota-main-grandstand` fascia now ships: its own outer onTrack guard asked 16 m of a point anchored 10 m off the
// edge, so it had skipped the model on every build (inst, lamps unchanged; monza and singapore untouched).
//
// Re-pinned 2026-12-25 #15055 (PR #15091): stands.js CROWD_BOX = FABRIC + 0.4 marks the plain crowd boxes for TLX's hop:
// verts on the two |copy keys only (inst, models, lamps unchanged); restoring that constant alone restores the old pins (7/7).
//
// Re-pinned 2026-12-29 #15322 (PR #15324): structures.js wall / fence / guardrail panels grow to meet their neighbours,
// overlapping walls step MIN_SEP apart, rail faces stand clear of each other and of a hoarding, signBoard faces the
// approaching car, and a guardrail skips the pit complex: verts and inst on all six keys, models (the light-occluder
// boxes) on cota; lamps unchanged.
// Re-pinned 2026-12-29 #15315 (PR #15336): cota's walls and boards take circuit colours. verts: six new board runs. inst: the
// pit wall's 68 slabs split into four colour groups (15 + 22 + 19 + 12). models: only the light-occluder boxes the
// new boards add; no model moved (the hash without the occluder feed is equal before and after). lamps, monza and
// singapore unchanged; restoring js/circuits/scenery/cota.js alone restores the old pins (7/7).
// Same day and PR: the boards moved out of a car's reach and off the tight bends. verts and models (their occluder boxes) only.
// Re-pinned on the merge with PR #15324 (2026-12-30): both changes together; cota only.
// Re-pinned 2026-12-29 #15323 (PR #15335): the catch fences on open run-off stand behind the driving limit (gap 10.3:
// monza from 8; cota from 5, 6 and 8). `inst`: the fence mesh and post copies move, counts unchanged. `lamps`: the
// start-line floodlight masts behind them step out 10.86 -> 12.36 m, monza 5 and cota 4, none added or lost. `verts`:
// those masts (and the soup copies on |copy), vertex count unchanged. `models`: cota only, light-occluder boxes move.
// barL/barR and the post limits are identical; restoring scenery/monza.js and scenery/cota.js alone restores the old pins (7/7).
// Measured again on the merge with #15324, #15334 and #15336 (2026-12-30): the same change on top of theirs, monza and cota only.
// Re-pinned 2026-12-30 #15283 (PR #15348): light posts all round the lap, with lenses painted lit by day. monza and cota:
// `lamps` (the added posts) and `verts` (their poles and heads); inst and models unchanged. singapore day: `verts` only, the
// colour of the floodMast() heads; singapore night unchanged. The old lamps.js and identity.js alone restore the old pins.
// Re-pinned 2026-12-30 #15499: catchFence() bays grow to meet their neighbours, so the bays on a bend are longer and
// re-centred. monza and cota: `inst` on all four keys, `verts` on three (cota|inst keeps its bays out of the soup);
// models, lamps and both singapore keys (a street circuit, no catchFence) unchanged.
// Re-pinned 2026-12-30 #15350: cota's boards on the rails stand 0.15 m further out and are 8 m, not 12 m, through the Esses and
// T12, clear of a car's side. verts and models (their light-occluder boxes) only; the old scenery/cota.js alone restores the old pins.
// cota|copy `verts` is the two together (#15499 bays and #15350 boards); every other value is one side's own.
// Re-pinned 2026-12-30 #15283 (PR #15879): monza's and cota's own lamp heads painted lit by day. verts only, on the four
// monza and cota keys: colours alone, compared buffer by buffer with c79dd061 (inst, models, lamps and singapore unchanged).
// Measured again on the merge with #15730 (2026-12-31): `verts` on those four keys; inst, models and lamps are its values.
// Re-pinned 2026-12-31 #15926 (PR #15941): venue.js folds the shelter, awning and shade roofs, tapers their posts, hangs fabric
// screens and recesses the concession booth's glazing. verts on all six keys (six fewer vertices each, triangle count equal).
// models on monza and singapore: only the light-occluder boxes of the booth's plinth and header, 3.40 -> 3.60 m wide on the
// same centres; no placement, record, transform or tint moved. inst and lamps unchanged, cota models unchanged.
// Restoring js/track/scenery/venue.js alone restores the old pins (7/7).
// Re-pinned 2026-12-31 #16221 (PR #16417): place() off the terrain ribbon reads its own side's ground, so one singapore
// pit-side box (lap fraction 0.97) rises 98.8 mm with the pit complex. verts: its 24 heights. models: only its light-occluder
// box; no placement, record, transform or tint moved. inst, lamps, monza and cota unchanged, day and night alike.
// Restoring js/track/scenery/build-props.js alone restores the old pins (7/7).
//
// Run: node --test tests/unit/scenery-baked-models-pin.test.mjs   (~9 s: six builds)

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

const PINS = {
  // #12290 (PR #12813): one pit-side panel at s 0.03 moves 36 -> 35.9 m off the road to clear a 19 mm z-fight
  // with a build-props slab; verts and models only (inst, lamps unchanged).
  // #14130 (PR #14179, PIN_PRINT=1): the Lesmo 2 R=65 m fillet shortens the lap 4.3 m, so lap-fraction
  // scenery and lamps slide along the road, and verge shrubs beside the marshal posts are skipped; passes
  // with js/circuits/monza.js and scenery/monza.js at base 0ee33507.
  // #15316: six sponsor-board runs in Monza's own scenery; verts, and models through its light-occluder boxes
  // (inst, lamps unchanged). The old pins pass with scenery/monza.js at base e13544b3.
  "monza|inst": { verts: "d55062697b2e6a81", inst: "b7e8ada5859160bf", models: "20ac2127fdcbdf62", lamps: "0572c8aa30e40a7e" },
  "monza|copy": { verts: "9d0b3fbbd2e66883", inst: "6962a022097668f1", models: "c6a97caa34f1571e", lamps: "0572c8aa30e40a7e" },
  "cota|inst": { verts: "66e640bcdd42e3d3", inst: "d1d3716f5759df4d", models: "5b1690629a48ca4a", lamps: "bd0c6cfe907c0dbb" },
  "cota|copy": { verts: "2389afc073a910fd", inst: "d1d3716f5759df4d", models: "5b1690629a48ca4a", lamps: "bd0c6cfe907c0dbb" },
  // #9722: relocating the tents and wave roof changes the soup and model transforms.
  // #16227 adds occupied tower floors, facade spill and palm shading at night.
  // Geometry, instance colours and occluders change. Daytime and lamp posts stay fixed.
  "singapore|inst|night": { verts: "346a706d998049b6", inst: "4a362e604ad8bc81", models: "0a2a8f987f35240e", lamps: "3abdd2648860e169" },
  "singapore|inst|day": { verts: "b7e97c913e13c577", inst: "3ff1acc67295e373", models: "c9aef8a5e0053e48", lamps: "3abdd2648860e169" },
};

const ctx = buildContext();
const stub = (geo, matrices, colors) => ({ geo, matrices, colors, instances: matrices.length / 16 });
const h = () => crypto.createHash("sha256");
const feed = (hash, a) => {
  if (a == null) { hash.update("null;"); return; }
  const f = a instanceof Float32Array ? a : Float32Array.from(a);
  hash.update(String(f.length) + ":"); hash.update(Buffer.from(f.buffer, f.byteOffset, f.byteLength));
};

function digest(id, inst, night, inspect) {
  ctx.sandbox.GLX.createInstancedBatch = inst ? stub : undefined;
  ctx.sandbox.localStorage = undefined;
  const T = ctx.Tracks;
  const t = T.build(T.LIST.find((d) => d.id === id), night == null ? undefined : { night });
  if (inspect) inspect(t);
  const g = t.propsGeo, vh = h();
  for (const k of ["pos", "nrm", "col", "mat", "idx"]) feed(vh, g[k]);
  const ih = h();
  for (const b of t.graph.batches().batches) {
    if (String(b.model).startsWith("mesh:ad|")) continue;   // sponsor wordmarks (#15313): ad-graphics.test.mjs
    ih.update(String(b.model) + "|" + b.count + ";");
    feed(ih, b.matrices); feed(ih, b.colors);
  }
  const mh = h(), rec = t.modelInstances;
  for (const key of Object.keys(rec).sort()) {
    const r = rec[key];
    mh.update(JSON.stringify([key, r.id, r.mat, r.verts, r.tris, r.n, r.inst]));
    feed(mh, r.xf); feed(mh, r.tint);
  }
  const occ = t._lightOccluders;
  feed(mh, occ && occ.boxes);
  const lh = h().update(JSON.stringify([t.lampPosts, !!t.hasAlwaysLamps]));
  const out = { verts: vh.digest("hex").slice(0, 16), inst: ih.digest("hex").slice(0, 16), models: mh.digest("hex").slice(0, 16),
    lamps: lh.digest("hex").slice(0, 16) };
  ctx.trim(0); ctx.release(t);
  return out;
}

function assertPitHospitality(track, roofCenter) {
  assert.equal(track.pit.side, -1, "Singapore has a left-side pit");
  const tents = track.modelInstances.k_tentlong;
  assert.equal(tents?.n, 3, "all three paddock tents are emitted");
  assert.ok(roofCenter, "the hospitality roof is emitted");
  // Compare against the intended racing nodes. A farther tent can project
  // more closely onto another leg of this street circuit.
  const at = (frac, gap, x, z) => {
    const k = Math.round(frac * track.n);
    assert.ok(track.pit.keep[k] > 0, `node at ${frac} is alongside the pit`);
    const offset = track.pit.side * (track.hw[k] + gap);
    const expectedX = track.px[k] + offset * track.rx[k];
    const expectedZ = track.pz[k] + offset * track.rz[k];
    assert.ok(Math.hypot(x - expectedX, z - expectedZ) < 1, `asset belongs behind the left pit at ${frac}`);
  };
  [0.96, 0.985, 0.01].forEach((frac, i) => at(frac, 95, tents.xf[5 * i], tents.xf[5 * i + 2]));
  at(0.01, 42, roofCenter[0], roofCenter[2]);
}

const CASES = [["monza", true], ["monza", false], ["cota", true], ["cota", false]];
for (const [id, inst] of CASES) {
  const key = id + "|" + (inst ? "inst" : "copy");
  test(`scenery carve pin unchanged: ${key}`, () => {
    const got = digest(id, inst);
    if (process.env.PIN_PRINT) console.log(JSON.stringify(key) + ": " + JSON.stringify(got) + ",");
    assert.deepEqual(got, PINS[key]);
  });
}

for (const [tod, night] of [["day", false], ["night", true]]) {
  test(`Singapore packed paddock tents belong to the pit-side start straight by ${tod}`, () => {
    let roofCenter;
    const scenery = ctx.sandbox.TrackScenery;
    const draw = scenery.singapore;
    scenery.singapore = (api) => {
      const modelGroup = api.modelGroup;
      api.modelGroup = (id, bounds, emit, opts) => {
        const emitted = modelGroup(id, bounds, emit, opts);
        if (id === "singapore-pit-wave-roof" && emitted) roofCenter = bounds.center;
        return emitted;
      };
      return draw(api);
    };
    try {
      const got = digest("singapore", true, night, (track) => assertPitHospitality(track, roofCenter));
      const key = "singapore|inst|" + tod;
      if (process.env.PIN_PRINT) console.log(JSON.stringify(key) + ": " + JSON.stringify(got) + ",");
      assert.deepEqual(got, PINS[key]);
    } finally {
      scenery.singapore = draw;
    }
  });
}

// #10719 R8: the light-occluder gate reads the material the stamp RESOLVES to (an explicit opts.mat wins over the
// out._mat register), not the register alone.
test("bakedModel light occluders follow the resolved material, not the out._mat register", () => {
  const sb = ctx.sandbox, MAT = sb.TrackGeom.MAT;
  const mesh = { pos: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 2, 1, -1, 2, 1]), idx: new Uint16Array([0, 1, 2, 0, 2, 3]) };
  const savedAssets = sb.Assets;
  sb.Assets = { modelSync: (id) => (id === "r8_test" ? mesh : null) };
  const boxesFor = (register, mat) => {
    const lightBoxes = sb.TrackModels.lightRecords(64);
    const out = { _mat: register };
    const { bakedModel } = sb.SceneryBakedModels.create({
      out, track: {}, region: null, G: null, graph: null, lightBoxes, onCull() {},
      anchor: () => ({ c: [0, 0, 0], t: [0, 0, 1] }), rejBox: () => false, addMesh: () => true,
    });
    assert.equal(bakedModel("r8_test", 0, 1, 10, mat == null ? {} : { mat }), true);
    return lightBoxes.length;
  };
  try {
    assert.ok(boxesFor(0, MAT.FOLIAGE) > 0, "a FOLIAGE override under a non-foliage register occludes");
    assert.equal(boxesFor(MAT.FOLIAGE, MAT.FLAT), 0, "a FLAT override under a FOLIAGE register does not");
    assert.ok(boxesFor(MAT.FOLIAGE) > 0, "no override: the FOLIAGE register still occludes");
  } finally {
    sb.Assets = savedAssets;
  }
});
