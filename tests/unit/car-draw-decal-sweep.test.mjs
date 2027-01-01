/* car-draw-decal-sweep — the race sweep of js/car/car-draw.js, on the REAL CarDraw (tests/helpers/car-draw-vm.mjs):
 *   - a garage browse leaves atlases nobody draws in the race; while the race flushes decals they are freed
 *     once they have gone DECAL_STALE_FRAMES flushes undrawn, the drawn ones are kept, and a freed car
 *     re-mints on its next draw;
 *   - the garage (no flush), a non-race state and photo mode never sweep;
 *   - the summed _decalTexBytes equals the live set (decalBytes: one record per cached key, none left behind);
 *   - a factory-paint stand-in (paintTeam) is never dropped as the player's superseded fit: a photo-mode rival
 *     whose team has a stored custom id, and a VS FRIEND teammate on factory paint, used to rebuild every frame (#7719).
 * Run: node --test tests/unit/car-draw-decal-sweep.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";

function rig() {
  const v = carDrawVm({});
  const freed = [];
  let builds = 0;
  v.G.gfx.createTexture = (canvas) => ({ canvas });
  v.G.gfx.freeTexture = (t) => freed.push(t.canvas.id);
  v.G.gfx.drawDecal = () => {};
  v.ctx.LiveryTex = {
    IS_MOBILE: false,
    playerHiResDeferred: () => true,
    buildAtlas: (teamId, _liv, num) => { builds++; return { id: teamId + "#" + num, width: 512, height: 512 }; },
  };
  v.ctx.requestIdleCallback = () => {};
  v.ctx.setTimeout = () => {};
  return { ...v, freed, builds: () => builds };
}
const team = (id) => ({ id, drivers: [{ num: 1 }] });
const m = new Float32Array(16);
const flush = (r, n, drawn) => {
  for (let i = 0; i < n; i++) {
    r.carDraw.beginDecals();
    for (const t of drawn) r.carDraw.queueCarDecals(t, m, 1, false, false);
    r.carDraw.flushDecals(false);
  }
};

test("a race frees the atlases it no longer draws and keeps the field's", () => {
  const r = rig(), keep = [team("a"), team("b")], gone = [team("x"), team("y"), team("z")];
  for (const t of keep.concat(gone)) r.carDraw.getCarDecalTexture(t, 1, false);   // the garage browse + the warm
  assert.equal(r.carDraw.decalBytes().live, 5);
  r.G.state = "race";
  flush(r, 1200, keep);
  assert.deepEqual(r.freed.sort(), ["x#1", "y#1", "z#1"]);
  const d = r.carDraw.decalBytes();
  assert.equal(d.live, 2);
  assert.equal(d.recorded, d.live, "one byte record per live atlas");
  assert.equal(d.bytes, 2 * Math.round(512 * 512 * 4 * 4 / 3), "summed bytes == the live set");
  r.carDraw.getCarDecalTexture(gone[0], 1, false);   // a freed car draws again: it re-mints
  assert.equal(r.carDraw.decalBytes().live, 3);
});

test("a rival still in the field keeps its atlas though no decal of it is queued", () => {
  const r = rig(), far = team("far"), gone = team("x");
  r.G.cars = [{ team: far, num: 1 }];   // racing, but past the LOD range / behind the eye: never queued
  for (const t of [far, gone]) r.carDraw.getCarDecalTexture(t, 1, false);
  r.G.state = "race";
  flush(r, 1200, []);
  assert.deepEqual(r.freed, ["x#1"], "only the non-field atlas goes");
  assert.equal(r.carDraw.decalBytes().live, 1);
});

test("the garage, the menu and photo mode never sweep", () => {
  for (const [state, photo] of [["garage", false], ["menu", false], ["race", true]]) {
    const r = rig();
    for (const t of [team("a"), team("x")]) r.carDraw.getCarDecalTexture(t, 1, false);
    r.G.state = state; r.photoState.mode = photo;
    flush(r, 1200, [team("a")]);
    assert.equal(r.freed.length, 0, state + (photo ? " + photo" : ""));
  }
});

// One race frame: the decal queue as game.js fills it (paintTeam for every car, the player's own setup).
const frame = (r, cars) => {
  r.carDraw.beginDecals();
  for (const c of cars) r.carDraw.queueCarDecals(r.carDraw.paintTeam(c), m, c.num, false, !!c.isPlayer);
  r.carDraw.flushDecals(false);
};

test("photo mode: a rival on factory paint over its stored custom id stops building after frame 2 (#7719)", () => {
  const r = rig(), mine = team("a"), rival = team("b");
  r.G.getLiveryId = (id) => (id === "b" ? "custom_1" : "default");   // the custom id is the rival's only
  r.G.player = { team: mine, num: 1, isPlayer: true };
  const car = { team: rival, num: 2 };
  assert.ok(r.carDraw.paintTeam(car).peerTag, "the rival draws a factory stand-in");
  r.G.state = "race"; r.photoState.mode = true;
  frame(r, [car]); frame(r, [car]);
  const after2 = r.builds();
  for (let i = 0; i < 28; i++) frame(r, [car]);
  assert.equal(r.builds(), after2, "no build after frame 2 over 30 frames (was 2 per frame)");
});

test("a VS FRIEND teammate on factory paint builds at most once in 10 frames (#7719)", () => {
  const r = rig(), mine = team("a");
  r.G.getLiveryId = (id) => (id === "a" ? "custom_1" : "default");   // the player has fitted a custom livery
  const player = { team: mine, num: 1, isPlayer: true };
  const mate = { team: mine, num: 2, netPaint: { factory: true } };
  r.G.player = player;
  assert.ok(r.carDraw.paintTeam(mate).peerTag, "the teammate draws a factory stand-in");
  r.G.state = "race";
  frame(r, [player, mate]);
  const after1 = r.builds();
  for (let i = 0; i < 10; i++) frame(r, [player, mate]);
  assert.ok(r.builds() - after1 <= 1, "builds in 10 frames: " + (r.builds() - after1) + " (was 1 per frame)");
});

test("the player's own superseded fit still goes: a SAVE & FIT frees the old ids' atlases (#3609)", () => {
  const r = rig(), mine = team("a");
  let fitted = "default";
  r.G.getLiveryId = () => fitted;
  r.carDraw.getCarDecalTexture(mine, 1, true);   // "a:default:1:P", the factory paint
  fitted = "custom_1"; r.G.store.rev++;
  r.carDraw.getCarDecalTexture(mine, 1, true);   // the new fit drops the old preview
  assert.deepEqual(r.freed, ["a#1"]);
  assert.equal(r.carDraw.decalBytes().live, 1);
});

test("a career that puts another driver code on the same team, livery and number gets its own atlas (#15230)", () => {
  const r = rig(), t = team("a"), C = r.ctx.Career;
  let live = null, asked = 0;
  r.ctx.LiveryTex.driverCode = () => { asked++; return live ? live.code : "AAA"; };
  C.inCareer = () => !!live; C.data = () => live;
  const draw = () => r.carDraw.getCarDecalTexture(t, 1, true);
  const free = draw();
  assert.equal(draw(), free);
  assert.equal(asked, 1, "a memo hit does not resolve the code again");
  live = { code: "TST" };                       // enter a career: no store write, store.rev stays
  const first = draw();
  assert.notEqual(first, free);
  live = { code: "OTH" };                       // another save
  assert.notEqual(draw(), first);
  assert.equal(r.builds(), 3);
  live = null;                                  // leave: the free-play atlas, still cached
  assert.equal(draw(), free);
  assert.equal(r.builds(), 3);
});

test("two legends on the shared slot and the shared number never share an atlas (#16097)", () => {
  const r = rig(), t = team("legends");
  let code = "SEN";
  r.ctx.LiveryTex.driverCode = () => code;
  const draw = () => r.carDraw.getCarDecalTexture(t, 1, true);
  const senna = draw();
  code = "PRO";                                 // another pick: same id, same number, no store write
  const prost = draw();
  assert.notEqual(prost, senna);
  assert.equal(draw(), prost, "a second frame is a cache hit");
  assert.equal(r.builds(), 2);
});

// #16428: rivals ask for a layer of the backend's shared sheet; the player's atlas never does.
test("rivals share the decal sheet, and a full sheet frees the layers of cars no longer in the field", () => {
  const r = rig(), asked = [];
  let full = false;
  r.G.gfx.createTexture = (canvas, opts) => { asked.push([canvas.id, !!(opts && opts.sheet)]); return opts && opts.sheet ? { canvas, layer: asked.length } : { canvas }; };
  r.G.gfx.decalSheet = () => ({ full: () => full });
  const old = team("old"), a = team("a"), b = team("b"), me = team("me");
  r.carDraw.getCarDecalTexture(me, 1, true);
  for (const t of [old, a]) r.carDraw.getCarDecalTexture(t, 1, false);
  assert.deepEqual(asked, [["me#1", false], ["old#1", true], ["a#1", true]]);
  r.G.cars = [{ team: me, num: 1, isPlayer: true }, { team: a, num: 1 }, { team: b, num: 1 }];
  full = true;
  r.carDraw.getCarDecalTexture(b, 1, false);
  assert.deepEqual(r.freed, ["old#1"], "only the car that left the field gives up its layer");
});

test("a near rival's 2048 atlas keeps its sheet layer waiting, so its release uploads nothing (#16428)", () => {
  const r = rig(), made = [], idle = [], a = team("a");
  let K = null;
  r.ctx.CarHero = { nearAtlases: (k) => { K = k; return { m: new Map(), b: 0, plan() {} }; } };
  r.ctx.requestIdleCallback = (f) => idle.push(f);
  r.G.gfx.createTexture = (canvas, o) => { const t = o && o.sheet ? { canvas, layer: made.length } : { canvas }; made.push(t); return t; };
  const freed = []; r.G.gfx.freeTexture = (t) => freed.push(t);
  const draw = () => r.carDraw.getCarDecalTexture(a, 1, false);
  flush(r, 1, [a]);
  const key = K.K(a, 1, false), layer = draw();
  assert.equal(layer, made[0]);
  K.d(key);   // released before its 2048 was painted
  assert.equal(draw(), layer);
  K.h(a, 1, key, true); idle.shift()({ didTimeout: true });
  const full = draw();
  assert.equal(full, made[1], "the near rival draws its 2048");
  flush(r, 5, [a]);
  assert.equal(freed.indexOf(layer), -1, "the layer is not freed while the 2048 is up");
  K.d(key);
  assert.equal(draw(), layer, "past 45 m it draws its layer again");
  assert.deepEqual(freed, [full]);
  assert.equal(made.length, 2, "and nothing was uploaded for it");
  const b = r.carDraw.decalBytes();
  assert.equal(b.recorded, b.live);
  K.h(a, 1, key, true); idle.shift()({ didTimeout: true }); draw();
  r.carDraw.invalidateDecalTextures("a");
  assert.deepEqual(freed.slice(1), [made[2], layer].reverse(), "a livery change frees both");
});
