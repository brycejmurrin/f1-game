// #9577 m1 pin: the exhaust family left Car3D buildOne for CarBodyGeom.buildExhaust (a pure move). These
// hashes were recorded on the tip BEFORE the move (c9b647cd) and must not change: every team's factory car,
// every team's cockpit build, all exhaust catalog options on one car, and the field and silhouette LODs, plus
// every fuel option's flame and the EXHAUST HEAT livery tint.
// A deliberate mesh change re-records them: PIN_PRINT=1 node --test tests/unit/car3d-exhaust-leaf-pin.test.mjs
//
// #9660 m1 extends it (recorded on bfe33c83, before that move): every engine option (the pod inlet mouth) and every
// floor option (fences, edge lip, gurney, scroll, skids) on one car, for the pod inlet/fence loop leaving buildOne.
// #9660 m2 extends it again (recorded on 5dd5b443, before that move): every aero option (rear wing, beam wing,
// endplates, diffuser) and every gearbox option (casing, strakes, fins) on one car, for the rear assembly.
//
// #11029 G437 re-records audi, cadillac and cockpit: level-0 caliper pads now follow calA (those teams set caliperPos).
// #12966 re-records every full-car hash except lods: the 4 mm helmet endplate fins came off the full lid (8 triangles).
// Field and silhouette LODs stay on the previous hash.
//
// Run: node --test tests/unit/car3d-exhaust-leaf-pin.test.mjs   (~20 s, no browser)
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { loadCar } from "../../tools/car/tri-census.mjs";

const M = loadCar(undefined, true);
const { Car3D, Parts, Teams } = M;

const isNumArray = (v) => v && typeof v === "object" && typeof v.length === "number" && (v.length === 0 || typeof v[0] === "number");
function feed(h, d) {
  for (const k of Object.keys(d).filter((key) => isNumArray(d[key])).sort()) {
    h.update(k);
    h.update(Buffer.from(Float64Array.from(d[k]).buffer));
  }
}
function car(team, extra = {}, setup, livery = {}) {
  const parts = Parts.getVisualTiers(setup || Parts.getFactorySetup(team), team);
  return Car3D.build(team.color, team.color2, Object.assign({ livery: Object.assign({ c1: team.color, c2: team.color2 }, livery), teamId: team.id, num: 16, parts }, extra));
}
const hashOf = (builds) => { const h = crypto.createHash("sha256"); for (const d of builds) feed(h, d); return h.digest("hex").slice(0, 16); };

function measure() {
  const got = {};
  for (const team of Teams.LIST) got[team.id] = hashOf([car(team)]);
  got.cockpit = hashOf(Teams.LIST.map((team) => car(team, { cockpit: true })));
  const ferrari = Teams.LIST.find((t) => t.id === "ferrari");
  const exhaust = Parts.CATALOG.find((c) => c.id === "exhaust");
  got.exhaustSweep = hashOf(exhaust.options.map((o) => car(ferrari, {}, Object.assign({}, Parts.getFactorySetup(ferrari), { exhaust: o.id }))));
  // The flame colour: every fuel option (its part flame) and the EXHAUST HEAT livery zone, outside and in the cockpit.
  const fuel = Parts.CATALOG.find((c) => c.id === "fuel");
  const tint = { exhaustTint: "#33aaff" };
  got.flame = hashOf(fuel.options.map((o) => car(ferrari, {}, Object.assign({}, Parts.getFactorySetup(ferrari), { fuel: o.id })))
    .concat([car(ferrari, {}, undefined, tint), car(ferrari, { cockpit: true }, undefined, tint)]));
  const builds = (cat, extra = {}) => Parts.CATALOG.find((c) => c.id === cat).options.map((o) => car(ferrari, extra, Object.assign({}, Parts.getFactorySetup(ferrari), { [cat]: o.id })));
  const sweep = (cat) => hashOf(builds(cat));
  got.engineSweep = sweep("engine");
  got.floorSweep = sweep("floor");
  // Both shade paths (the rounded CarShade build and the flat one) for the rear wing and gearbox.
  got.aeroSweep = hashOf([true, false].flatMap((smooth) => builds("aero", { smooth })));
  got.gearboxSweep = hashOf([true, false].flatMap((smooth) => builds("gearbox", { smooth })));
  got.lods = hashOf([car(ferrari, { field: true }), car(ferrari, { silhouette: true })]);
  return got;
}

const PIN = {
  mercedes: "64724dcbeabe6d2a",
  ferrari: "0dfeedb2724f6a10",
  mclaren: "e6a7bbec17edf27f",
  redbull: "dd0f0d0f2f8a6e99",
  alpine: "d50fad5a9faf8225",
  racingbulls: "f578beaa3ef14813",
  haas: "442ee1be00e06184",
  williams: "fa350c97f2cb104c",
  audi: "95ea6e64921e1001",
  astonmartin: "da09d550496929e4",
  cadillac: "2d080e84723939d0",
  cockpit: "62fa694108f536d4",
  exhaustSweep: "d0a54325a0a4f5e4",
  flame: "b1c5a93ff8394e4d",
  engineSweep: "68e8add2a0aa4704",
  floorSweep: "1641a693197e1a5d",
  aeroSweep: "14a342c7b5031743",
  gearboxSweep: "49d156830b2e5b58",
  lods: "61c780d002d72c5e",
};

test("exhaust, pod inlet and rear assembly leaf moves: car meshes are byte-identical to the pre-move tip", () => {
  const got = measure();
  if (process.env.PIN_PRINT) { console.log(JSON.stringify(got, null, 2)); return; }
  assert.equal(Object.keys(got).length, Teams.LIST.length + 8);
  assert.deepEqual(got, PIN);
});
