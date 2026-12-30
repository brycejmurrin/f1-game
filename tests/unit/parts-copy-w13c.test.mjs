// W13c: wheel/tyre catalog copy must match the built mesh and 2026 marking.
//
// car-wheels.js builds the sealed three-ring COVER only when tyreStyle.cover or
// wheelStyle.cover is truthy (`useCover`). Catalog desc that says "cover" while
// the recipe omits cover:1 is a picker lie (#3410 Standard, #3415 Dished/Aero).
// Pure Node via loadParts — no browser.
// Prefer assert.ok(rx.test(...)) over assert.match — the unit assert.match
// ceiling (#1682) must not grow for catalog string pins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadParts } from "../../tools/car/parts-sweep.mjs";

const M = loadParts();
const COVER_WORD = /\bcover\b/i;

function cat(id) {
  const c = M.Parts.CATALOG.find((x) => x.id === id);
  assert.ok(c, `missing Parts category ${id}`);
  return c;
}

function opt(catId, id) {
  const o = cat(catId).options.find((x) => x.id === id);
  assert.ok(o, `missing ${catId}/${id}`);
  return o;
}

test("any wheels/tyres desc that mentions cover has cover:1 on the recipe", () => {
  const liars = [];
  for (const catId of ["wheels", "tyres"]) {
    for (const o of cat(catId).options) {
      if (!COVER_WORD.test(o.desc || "")) continue;
      if (!(o.visual && o.visual.cover)) {
        liars.push(`${catId}/${o.id}: ${JSON.stringify(o.desc)}`);
      }
    }
  }
  assert.deepEqual(liars, [],
    "desc says cover but visual.cover is unset — car-wheels useCover will build open spokes");
});

test("#3410 wheels/standard no longer claims an aero cover", () => {
  const o = opt("wheels", "standard");
  assert.equal(!!(o.visual && o.visual.cover), false);
  assert.equal(COVER_WORD.test(o.desc), false);
  assert.ok(/open rim/i.test(o.desc), o.desc);
});

test("#3415 dished and aero_disc describe open dish, not a sealed cover", () => {
  const dished = opt("wheels", "dished");
  const aero = opt("wheels", "aero_disc");
  assert.equal(!!(dished.visual && dished.visual.cover), false);
  assert.equal(!!(aero.visual && aero.visual.cover), false);
  assert.equal(COVER_WORD.test(dished.desc), false);
  assert.equal(COVER_WORD.test(dished.label), false);
  assert.equal(COVER_WORD.test(aero.desc), false);
  assert.ok(/open/i.test(dished.desc), dished.desc);
  assert.ok(/open/i.test(aero.desc), aero.desc);
});

test("#3409 role-colour compounds keep official white/yellow/red/green/blue wording", () => {
  // Official 2026 Pirelli GP role colours (press.pirelli.com 2025-12 reveal):
  // Hard white, Medium yellow, Soft red, Intermediate green, Full Wet blue.
  // C1–C5 have no fixed weekend colour. Blue must not appear as a dry Soft role.
  const hard = opt("tyres", "hard");
  const medium = opt("tyres", "medium");
  const soft = opt("tyres", "soft");
  const inter = opt("tyres", "intermediate");
  const wet = opt("tyres", "wet_full");
  const c4 = opt("tyres", "compound_c4");
  const c5 = opt("tyres", "compound_c5");
  const sprint = opt("tyres", "sprint_soft");
  assert.ok(/white/i.test(hard.desc), hard.desc);
  assert.ok(/yellow/i.test(medium.desc), medium.desc);
  assert.ok(/red/i.test(soft.desc), soft.desc);
  assert.ok(/green/i.test(inter.desc), inter.desc);
  assert.ok(/multi-groove/i.test(inter.desc), inter.desc);
  assert.ok(/blue/i.test(wet.desc), wet.desc);
  assert.ok(/multi-groove/i.test(wet.desc), wet.desc);
  assert.doesNotMatch(c4.desc, /orange/i);
  assert.doesNotMatch(c5.desc, /magenta/i);
  assert.doesNotMatch(sprint.desc, /blue band/i);
  assert.ok(/Full Wet/i.test(sprint.desc), sprint.desc);
});

// #7721: a dry slick's band is never blue (blue is Full Wet only); signature compounds are team-coloured.
test("no catalogue dry slick has a blue band", () => {
  const blue = cat("tyres").options.filter((o) => !o.wetTread && !o.teams && o.visual && o.visual.band)
    .filter((o) => o.visual.band[2] > o.visual.band[0] + 0.3).map((o) => o.id);
  assert.equal(blue.length, 0, `blue dry slicks: ${blue.join()}`);
  assert.ok(opt("tyres", "sprint_soft").visual.band[0] > 0.8);
});

// #6516: tyre options use fictional maker names; stored part ids stay stable.
const TYRE_REAL = /pirelli|cinturato|p zero|bridgestone|michelin|goodyear|dunlop/i;
test("old saves: legacy tyre part ids still resolve", () => {
  const ids = cat("tyres").options.map((o) => o.id);
  for (const id of ["intermediate", "hard", "medium", "slick_track", "compound_c3", "compound_c4",
    "soft", "compound_c5", "supersoft", "p_zero_red", "qualigum", "hypersoft", "sprint_soft", "wet_full"]) {
    assert.ok(ids.includes(id), `tyre id ${id} must still exist`);
  }
});

test("no player-facing tyre label or description names a real brand", () => {
  const bad = cat("tyres").options.filter((o) => TYRE_REAL.test(o.label) || TYRE_REAL.test(o.desc || "")).map((o) => o.id);
  assert.equal(bad.length, 0, bad.join(","));
});

// #7922: ERS copy states the real stat change; the car has no MGU-H, so no heat-recovery claim.
test("Regen+ and Thermal Max desc match their multipliers and claim no MGU-H heat recovery", () => {
  const regen = opt("ers", "regen_plus");
  const thermal = opt("ers", "thermal_max");
  assert.ok(/\+5% accel/.test(regen.desc) && /\+5% braking/.test(regen.desc), regen.desc);
  assert.ok(regen.accel === 1.05 && regen.braking === 1.05);
  assert.ok(/\+4% top speed/.test(thermal.desc) && /\+3% braking/.test(thermal.desc), thermal.desc);
  assert.ok(thermal.speed === 1.04 && thermal.braking === 1.03);
  assert.ok(!/\bheat\b|thermal|MGU-H/i.test(thermal.desc), thermal.desc);
});

// #14968 R4: recovery-biased ERS parts must recover faster than the options they beat on the card.
test("#14968 R4: harvest_max and regen_plus out-recover harvest and standard", () => {
  const team = { id: "mclaren" };
  const prof = (id) => M.Parts.ersProfile({ ers: id }, team);
  assert.ok(prof("harvest_max").regen > prof("harvest").regen, "harvest_max regen axis");
  assert.ok(prof("regen_plus").regen > prof("standard").regen, "regen_plus regen axis");
});

// #14968 R6: Hydro-Synth copy must not deny top speed the card still shows.
test("#14968 R6: Hydro-Synth admits its top speed is above baseline but below Custom Formula", () => {
  const hydro = opt("fuel", "hydro_synth");
  const custom = opt("fuel", "custom_formula");
  assert.ok(hydro.speed > 1 && hydro.speed < custom.speed, "speed tier");
  assert.ok(/less top end than Custom Formula/i.test(hydro.desc), hydro.desc);
  assert.ok(!/without the top end/i.test(hydro.desc), hydro.desc);
});

// #15383: fuel burn, brake temperature and kerb grip read no part, so no desc may sell them. Stint
// life reads only a tyre's own `life`, so only a tyre with life > 1 may claim it.
const UNREAD_EFFECTS = [
  ["fuel saving", /\bfuel[- ]?(?:sav|econom|efficien)|\bsav\w* fuel|\btop up\b/i],
  ["stint life", /\bstint|\btyre (?:life|wear)|\bwear(?:s|ing)?\b/i],
  ["brake heat", /\bfade\b|\bheat management|\bbrake cooling|\bbrakes? (?:run\w* )?(?:hot|cool)|\bcooling that\b|\bthermal limits?\b/i],
  ["kerb behaviour", /\bkerbs?\b(?! spec performance)/i],
];
const unreadClaims = (desc) => UNREAD_EFFECTS.filter(([, rx]) => rx.test(desc || "")).map(([name]) => name);

test("#15383: no part desc promises an effect that reads no part", () => {
  const liars = [];
  for (const c of M.Parts.CATALOG) {
    for (const o of c.options) {
      for (const claim of unreadClaims(o.desc)) if (!(claim === "stint life" && c.id === "tyres" && o.life > 1)) liars.push(`${c.id}/${o.id} (${claim}): ${o.desc}`);
    }
  }
  assert.deepEqual(liars, []);
});

test("#15383: the guard catches the four old descriptions", () => {
  for (const [claim, old] of [
    ["fuel saving", "Efficiency-tuned mapping — fuel saving with surprising torque"],
    ["stint life", "Torsion-bar springing — compact, consistent response over a long stint"],
    ["brake heat", "Cross-drilled steel discs — improved heat management"],
    ["kerb behaviour", "Thicker plank on a stepped reference — kinder to a bumpy kerb, a touch of drag"],
  ]) assert.deepEqual(unreadClaims(old), [claim], old);
});
