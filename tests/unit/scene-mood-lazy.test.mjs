/* THE LAZY LIGHT-CUE UNIT (#8015 m2): GarageScene's Blender cue tables, sampler and rig pass
 * live in js/garage/scene-moods.js (GarageSceneMoods), which rides LAZY_RACE beside the
 * garage's other Blender tables (LazyBundles.ensureGarageData). This file pins the split:
 *  - the lazy file is rostered with the garage tables and never on the boot wall;
 *  - the eager @blender-cues-index (ids, labels, lengths) is the lazy CUE_DATA's, exactly;
 *  - before it lands the cue picker still lists every cue, a cue samples the identity, a
 *    cue frame is the mood rig bit for bit, and the first cue asks the door ONCE;
 *  - once it lands the same frame carries the cue (the strobe record of PHOTO FLASHES).
 * The cue curves themselves: tests/unit/garage-light-cues.test.mjs.
 *
 * Run: node --test tests/unit/scene-mood-lazy.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const MANIFEST = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
const MOODS_FILE = "js/garage/scene-moods.js";
const SCENE = ["js/track/core/geom.js", "js/track/core/pit.js", "js/garage/scene-prims.js", "js/garage/scene-equipment.js",
  "js/garage/scene-live.js", "js/garage/scene-dress.js", "js/garage/experience.js", "js/garage/scene.js"];
const LIV = { c1: [0.95, 0.45, 0.05], c2: [0.05, 0.05, 0.06], accent: [0.1, 0.7, 0.9] };

function load() {
  const asks = [];
  const ctx = vm.createContext({ console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array,
    Uint32Array, isFinite, parseFloat, parseInt, Date, Promise, Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false },
    LazyBundles: { live: () => ({ ensureGarageData: () => { asks.push(1); return Promise.resolve(true); } }) } });
  withM4(ctx);
  for (const f of SCENE) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Scene = vm.runInContext("GarageScene", ctx, { filename: "scene-mood-lazy:get" });
  Scene.init({ createMesh: () => ({}), createTexMesh: () => ({}), freeMesh() {}, freeTexture() {},
    createTexture: () => ({}), draw() {}, drawDecal() {}, drawGlow() {} });
  Scene.mood("shipped");
  const land = () => vm.runInContext(read(MOODS_FILE), ctx, { filename: absSrc(MOODS_FILE) });
  const moods = () => vm.runInContext("typeof GarageSceneMoods === 'undefined' ? null : GarageSceneMoods", ctx);
  return { Scene, asks, land, moods };
}

test("scene-moods.js rides LAZY_RACE with the garage tables, never the boot wall", () => {
  const at = (f) => ["FULL", "LAZY_RACE"].filter((k) => MANIFEST[k].indexOf(f) >= 0);
  assert.deepEqual({ moods: at(MOODS_FILE), scene: at("js/garage/scene.js") }, { moods: ["LAZY_RACE"], scene: ["FULL"] },
    "the cue tables ride the garage tables' door; the scene and its cue index stay eager");
  assert.equal(MANIFEST.LAZY_RACE.indexOf(MOODS_FILE) - MANIFEST.LAZY_RACE.indexOf("js/garage/garage-data.js"), 1, "beside garage-data.js");
});

test("the eager cue index is the lazy CUE_DATA's ids, labels and lengths", () => {
  const { Scene, land, moods } = load();
  land();
  const data = moods().CUE_DATA;
  assert.deepEqual(Array.from(Scene.CUES), Object.keys(data));
  for (const id of Scene.CUES) {
    assert.equal(Scene.cueLabel(id), data[id].label, id);
    assert.equal(Scene.cueLen(id), data[id].len, id);
  }
});

test("before it lands: the picker lists every cue, a cue samples the identity, a cue frame is the mood rig, one ask", async () => {
  const { Scene, asks, land, moods } = load();
  assert.equal(moods(), null);
  assert.deepEqual(Array.from(Scene.CUES), ["lightsup", "flashes", "beacon", "pulse", "lightsout", "spotsweep"]);
  assert.ok(Scene.CUES.every((id) => Scene.cueLabel(id) && Scene.cueLen(id) > 0));
  const g = Scene.cueSample("flashes", 0.2);
  assert.deepEqual([g.key, g.fill, g.wash, g.up, g.gantry, g.tint, g.flash, g.beacon, g.spot, g.spotx], [1, 1, 1, 1, 1, null, 0, null, 0, 0]);
  const ctx = (cue) => ({ night: false, ambient: false, cue });
  const base = Array.from(Scene.live(LIV, 0, ctx(null)));
  assert.equal(asks.length, 0, "no cue, no ask");
  for (let f = 0; f < 5; f++) assert.deepEqual(Array.from(Scene.live(LIV, 0, ctx({ id: "flashes", t: 0.2 }))), base, `frame ${f}: identity`);
  assert.deepEqual(Array.from(Scene.live(LIV, 0, ctx({ id: "nope", t: 0.2 }))), base, "an unknown cue never asks");
  assert.equal(asks.length, 1, "the first cue asks the garage tables' door once");
  land();
  const pop = Array.from(Scene.live(LIV, 0, ctx({ id: "flashes", t: 0.2 })));
  assert.equal(pop.length, base.length + 15, "landed: the strobe record appears on the next frame");
  assert.equal(Scene.cueSample("flashes", 0.2).flash > 0.9, true, "and cueSample is the real sampler");
  assert.deepEqual(Array.from(Scene.live(LIV, 0, ctx(null))), base, "the cached mood rig never carries the cue");
  assert.equal(asks.length, 1, "resident: nothing more to ask");
});
