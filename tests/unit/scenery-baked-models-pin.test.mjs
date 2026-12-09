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
  "monza|inst": { verts: "3ecc354df9e2c403", inst: "b8d3d4fe9035f9e0", models: "79ebff65b5af97f6", lamps: "d8da1f66a7daf57b" },
  "monza|copy": { verts: "5afb826b5ade8716", inst: "d1a8464274c6afe4", models: "1fe5e77bbd1481a5", lamps: "d8da1f66a7daf57b" },
  "cota|inst": { verts: "1155e1ea1dea8833", inst: "1fc467cddca1f93d", models: "72dca6e4591d20c5", lamps: "19531eed7326e25e" },
  "cota|copy": { verts: "66bfd0682da967c8", inst: "1fc467cddca1f93d", models: "72dca6e4591d20c5", lamps: "19531eed7326e25e" },
  "singapore|inst|night": { verts: "87141b96d1561089", inst: "ae98e8748cd530eb", models: "e86d97cf88b09d05", lamps: "3abdd2648860e169" },
  "singapore|inst|day": { verts: "03c61fca6535be3f", inst: "8344236be2d03869", models: "2c4b834030479440", lamps: "3abdd2648860e169" },
};

const ctx = buildContext();
const stub = (geo, matrices, colors) => ({ geo, matrices, colors, instances: matrices.length / 16 });
const h = () => crypto.createHash("sha256");
const feed = (hash, a) => {
  if (a == null) { hash.update("null;"); return; }
  const f = a instanceof Float32Array ? a : Float32Array.from(a);
  hash.update(String(f.length) + ":"); hash.update(Buffer.from(f.buffer, f.byteOffset, f.byteLength));
};

function digest(id, inst, night) {
  ctx.sandbox.GLX.createInstancedBatch = inst ? stub : undefined;
  ctx.sandbox.localStorage = undefined;
  const T = ctx.Tracks;
  const t = T.build(T.LIST.find((d) => d.id === id), night == null ? undefined : { night });
  const g = t.propsGeo, vh = h();
  for (const k of ["pos", "nrm", "col", "mat", "idx"]) feed(vh, g[k]);
  const ih = h();
  for (const b of t.graph.batches().batches) {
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

const CASES = [["monza", true], ["monza", false], ["cota", true], ["cota", false],
  ["singapore", true, true], ["singapore", true, false]];
for (const [id, inst, night] of CASES) {
  const key = id + "|" + (inst ? "inst" : "copy") + (night == null ? "" : night ? "|night" : "|day");
  test(`scenery carve pin unchanged: ${key}`, () => {
    const got = digest(id, inst, night);
    if (process.env.PIN_PRINT) console.log(JSON.stringify(key) + ": " + JSON.stringify(got) + ",");
    assert.deepEqual(got, PINS[key]);
  });
}
