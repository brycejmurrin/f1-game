// Part RECIPES (#12480, hunt #12473 R11/R13/R14): CarBodyGeom.buildPartRecipes is
// the one source of every per-category style object Car3D.build reads. It always
// returns all 12 categories, each non-null (mergeRecipe fills defaults), so car3d.js
// dereferences aeroStyle / suspStyle / brakeStyle unguarded. Pins that contract for
// the default car, every tier of every category, every shipped team's factory set
// and every STYLE option; that no engine recipe sets the retired shoulder `louvre`
// (its never-run block was deleted); and that the dead `Car3D.sharkFin` export is gone.
//
// Run: node --test tests/unit/car-part-recipes.test.mjs   (~2 s, no browser)
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { runCarFiles } from "../../tools/car/lib/fit-geom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = { console: { log() {}, info() {}, warn() {}, error() {} }, Math, Object, Array, Float32Array, Uint16Array,
  Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap, Symbol, Error };
ctx.globalThis = ctx;
ctx.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
vm.createContext(ctx);
runCarFiles(ctx, absSrc("."));
const { Car3D, CarBodyGeom, CarGeometry, Parts, Teams } =
  vm.runInContext("({ Car3D, CarBodyGeom, CarGeometry, Parts, Teams })", ctx);
const geom = CarBodyGeom.create(Object.assign({}, Car3D, { geometry: CarGeometry.create(Car3D), shadeFlags: {} }));

const KEYS = ["engine", "aero", "suspension", "brakes", "tyres", "ers", "gearbox", "fuel", "exhaust", "floor", "cockpit", "wheels"];
const C2 = [0.2, 0.2, 0.2];

function assertFull(T, label) {
  const r = geom.buildPartRecipes(T, C2);
  assert.deepEqual(Object.keys(r).sort(), [...KEYS].sort(), `${label}: category keys`);
  for (const k of KEYS) assert.ok(r[k] && typeof r[k] === "object", `${label}: ${k} recipe is null`);
  assert.ok(!("louvre" in r.engine), `${label}: engine recipe sets the retired shoulder louvre`);
  // the fields car3d.js reads unguarded into arithmetic resolve to numbers
  for (const [k, fs] of [["aero", ["beam", "drs", "lvl"]], ["suspension", ["ride", "arm", "push"]], ["brakes", ["duct"]]])
    for (const f of fs) assert.equal(typeof r[k][f], "number", `${label}: ${k}.${f} is ${r[k][f]}`);
  return r;
}

test("buildPartRecipes returns all 12 categories, non-null, for the default car and every tier", () => {
  assertFull({}, "default");
  for (const k of KEYS) for (const t of [0, 1, 2]) assertFull({ [k]: t }, `${k} tier ${t}`);
});

test("buildPartRecipes is complete for every shipped team's factory parts", () => {
  assert.ok(Teams.LIST.length > 0);
  for (const team of Teams.LIST) {
    const T = Parts.getVisualTiers(Parts.getFactorySetup(team), team);
    assertFull(T, team.id);
  }
});

test("buildPartRecipes is complete for every catalog option (fitted and STYLE)", () => {
  for (const cat of Parts.CATALOG) {
    if (!KEYS.includes(cat.id)) continue;
    for (const o of cat.options) {
      const T = { [cat.id]: o.visualTier != null ? o.visualTier : 1, _visual: { [cat.id]: Object.assign({ id: o.id }, o.visual) } };
      assertFull(T, `${cat.id}/${o.id}`);
    }
  }
});

test("the dead Car3D.sharkFin export stays gone", () => {
  assert.equal(Car3D.sharkFin, undefined, "Car3D.sharkFin had no reader");
  for (const k of ["sharkFinRoot", "sharkFinPanel", "sharkFinBadge"]) assert.equal(typeof Car3D[k], "function", k);
});
