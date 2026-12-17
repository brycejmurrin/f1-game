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
  mercedes: "c521b6c54d2518ad",
  ferrari: "c9d8426dc5c44937",
  mclaren: "989e9db323f0ac10",
  redbull: "54df5db6964deaee",
  alpine: "514b5206a1e57fdf",
  racingbulls: "f03c72df96eb8fdd",
  haas: "8b6f030ee514c2c1",
  williams: "351199341f412903",
  audi: "aa595800a41a3b54",
  astonmartin: "e2649a4ef74072bc",
  cadillac: "ac6d0cb62712b16b",
  cockpit: "47eaa85012796fb0",
  exhaustSweep: "24aad96a751987d9",
  flame: "cb34a5eb2dbad594",
  engineSweep: "880a5d56af65b4af",
  floorSweep: "18a5ef123e05446d",
  aeroSweep: "8771653bf086f0a2",
  gearboxSweep: "a9934bbd066bb864",
  lods: "61c780d002d72c5e",
};

test("exhaust, pod inlet and rear assembly leaf moves: car meshes are byte-identical to the pre-move tip", () => {
  const got = measure();
  if (process.env.PIN_PRINT) { console.log(JSON.stringify(got, null, 2)); return; }
  assert.equal(Object.keys(got).length, Teams.LIST.length + 8);
  assert.deepEqual(got, PIN);
});
