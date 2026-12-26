/* sim-state.test.mjs — the SimState registry's own contract (js/core/sim-state.js,
 * #6860): ordering, replacement, and what restore does with a part a snapshot
 * lacks. The game-level proof (a restored race replays byte-identically) is
 * tests/unit/sim-state-vm.test.mjs. Pure VM, no game boot. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(new URL("../../js/core/sim-state.js", import.meta.url), "utf8");
const CF_SRC = fs.readFileSync(new URL("../../js/race/car-fields.js", import.meta.url), "utf8");
function load() {
  const ctx = vm.createContext({});
  vm.runInContext(CF_SRC, ctx, { filename: absSrc("js/race/car-fields.js") });   // FULL before LAZY: SimState reads CarFields.SNAPSHOT at eval
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/sim-state.js") });   // `var SimState` lands on the context
  return ctx.SimState;
}

test("parts run by ascending order, then registration order", () => {
  const SS = load();
  const seen = [];
  SS.register("late", { order: 5, capture: () => 1, restore: () => seen.push("late") });
  SS.register("early", { order: -20, capture: () => 1, restore: () => seen.push("early") });
  SS.register("mid", { capture: () => 1, restore: () => seen.push("mid") });
  const names = SS.names();
  assert.ok(names.indexOf("early") < names.indexOf("incidents"), "order -20 runs before the order -10 side worlds");
  assert.ok(names.indexOf("late") > names.indexOf("cars"));
  SS.restore({ v: SS.VERSION, parts: { late: 1, early: 1, mid: 1 } }, {});
  assert.deepEqual(seen, ["early", "mid", "late"]);
});

test("re-registering a name replaces it in place (a re-evaluated lazy bundle)", () => {
  const SS = load();
  let which = "";
  SS.register("x", { capture: () => 1, restore: () => { which = "first"; } });
  const n = SS.names().length;
  SS.register("x", { capture: () => 2, restore: () => { which = "second"; } });
  assert.equal(SS.names().length, n);
  SS.restore({ v: SS.VERSION, parts: { x: 0 } }, {});
  assert.equal(which, "second");
});

test("a part the snapshot does not hold is left alone; a foreign snapshot is refused", () => {
  const SS = load();
  let restored = false;
  SS.register("lazy", { capture: () => 1, restore: () => { restored = true; } });
  assert.equal(SS.restore({ v: SS.VERSION, parts: {} }, {}), true);
  assert.equal(restored, false, "a snapshot taken before a module registered must not touch it");
  assert.equal(SS.restore({ v: SS.VERSION + 1, parts: { lazy: 1 } }, {}), false);
  assert.equal(SS.restore(null, {}), false);
  assert.equal(restored, false);
});

test("a throwing part does not stop later parts; restore rethrows the first error (#11627)", () => {
  const SS = load();
  const seen = [];
  SS.register("boom", { order: 0, capture: () => 1, restore: () => { seen.push("boom"); throw new Error("boom part"); } });
  SS.register("boom2", { order: 0, capture: () => 1, restore: () => { seen.push("boom2"); throw new Error("second"); } });
  SS.register("after", { order: 5, capture: () => 1, restore: (d) => seen.push("after:" + d) });
  assert.throws(() => SS.restore({ v: SS.VERSION, parts: { boom: 1, boom2: 1, after: 7 } }, {}), /boom part/);
  assert.deepEqual(seen, ["boom", "boom2", "after:7"], "every later part still restores");
});

test("register refuses a part without capture and restore", () => {
  const SS = load();
  assert.throws(() => SS.register("bad", { capture: () => 1 }), /capture and restore/);
  assert.throws(() => SS.register("", { capture: () => 1, restore: () => {} }), /name/);
});

test("the car part: _incidentOwned is runtime ownership, never captured nor deleted (#6862 P1)", () => {
  const SS = load();
  const car = { s: 10, x: 1, _incidentOwned: true, isPlayer: true, penalty: 0 };
  const snap = SS.captureCar(car, [car]);
  assert.equal(Object.hasOwn(snap.fields, "_incidentOwned"), false);
  car._incidentOwned = false; car.s = 99; car.extra = 3; car.penalty = 5;
  SS.applyCar(car, snap, true, [car]);
  assert.equal(car._incidentOwned, false, "restore must leave the owner's flag alone");
  assert.equal(car.s, 10);
  assert.equal(Object.hasOwn(car, "extra"), false, "a primitive the snapshot lacks is deleted");
  assert.equal(car.penalty, 5, "the player's penalty is kept forward");
});

test("the car part: another car by identity, controller state cloned with typed arrays", () => {
  const SS = load();
  const track = { big: true };
  const a = { s: 0 }, b = { s: 1 };
  a.passOf = b;
  a._lk = { node: 3, track, v: new Float64Array([1, 2]) };
  a.passPlan = { of: b, left: { gap: 1 } };
  const snap = SS.captureCar(a, [a, b]);
  a.passOf = null; a._lk.v[0] = 9; a._lk.node = 7; a.passPlan.left.gap = 5;
  SS.applyCar(a, snap, false, [a, b]);
  assert.equal(a.passOf, b, "a car reference comes back as the same car");
  assert.equal(a._lk.node, 3);
  assert.equal(a._lk.v[0], 1);
  assert.ok(a._lk.v instanceof Float64Array || ArrayBuffer.isView(a._lk.v), "the typed array stays typed");
  assert.equal(a._lk.track, track, "the circuit is kept by identity, never cloned");
  assert.equal(a.passPlan.of, b);
  assert.equal(a.passPlan.left.gap, 1);
  a._lk.v[1] = 8;
  assert.equal(snap.state._lk.v[1], 2, "a restore must not alias the snapshot");
});

// #7397 P2, #7931 member 1: a life tag on each part, read back through describe().
test("describe() lists every part in run order with its life; register refuses an unknown life", () => {
  const SS = load();
  const d = SS.describe();
  assert.deepEqual(d.map((p) => p.name), SS.names());
  for (const p of d) assert.ok(Object.hasOwn(SS.LIFE, p.life), p.name + " has a known life");
  const by = Object.fromEntries(d.map((p) => [p.name, p]));
  assert.equal(by.incidents.life, "reset"); assert.equal(by.debris.life, "reset");
  assert.equal(by.raceControl.life, "continues"); assert.equal(by.raceControl.clears, true);   // #7931 m2, D2 A
  for (const n of ["rng", "cars", "pace", "clock", "sectorValid", "finalLap", "pitStep"]) assert.equal(by[n].life, "race", n);
  assert.equal(by.pace.clears, true); assert.equal(by.pitStep.clears, true); assert.equal(by.rng.clears, false);
  SS.register("tagged", { life: "reset", capture: () => null, restore: () => {} });
  assert.equal(SS.describe().find((p) => p.name === "tagged").life, "reset");
  assert.throws(() => SS.register("bad", { life: "forever", capture: () => 1, restore: () => {} }), /unknown life/);
  assert.equal(SS.has("bad"), false);
});

// #7397 D2 A, #7931 member 3: sector validity is a part, so RETRY LAP and the
// practice rewind bring it back with the sector clock.
test("the sectorValid part captures and restores LapRecord.current().sectorValid, and leaves a non-boolean alone", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL("../../js/race/lap-record.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/race/lap-record.js") });
  vm.runInContext(CF_SRC, ctx, { filename: absSrc("js/race/car-fields.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/sim-state.js") });
  const SS = ctx.SimState;
  assert.equal(SS.capture({}).parts.sectorValid, null, "no bag yet: nothing captured");
  const bag = vm.runInContext("LapRecord.create()", ctx);   // game.js makes one at eval
  bag.sectorValid = false;
  const snap = SS.capture({});
  assert.equal(snap.parts.sectorValid, false);
  bag.sectorValid = true;
  SS.restore({ v: SS.VERSION, parts: { sectorValid: snap.parts.sectorValid } }, {});
  assert.equal(bag.sectorValid, false);
  SS.restore({ v: SS.VERSION, parts: { sectorValid: null } }, {});
  assert.equal(bag.sectorValid, false, "a null capture restores nothing");
  assert.equal(vm.runInContext("LapRecord.current()", ctx), bag, "current() is the newest bag");
});

// #14962 member 2: the FINAL LAP latch is a part beside sectorValid, so RETRY LAP
// puts the drop-in's unset latch back and the last lap can be called again.
test("the finalLap part captures and restores LapRecord.current().finalLap", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL("../../js/race/lap-record.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/race/lap-record.js") });
  vm.runInContext(CF_SRC, ctx, { filename: absSrc("js/race/car-fields.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/core/sim-state.js") });
  const SS = ctx.SimState;
  assert.equal(SS.capture({}).parts.finalLap, null, "no bag yet: nothing captured");
  const bag = vm.runInContext("LapRecord.create()", ctx);
  bag.finalLap = 0;
  const snap = SS.capture({});
  assert.equal(snap.parts.finalLap, 0);
  bag.finalLap = 1;
  SS.restore({ v: SS.VERSION, parts: { finalLap: snap.parts.finalLap } }, {});
  assert.equal(bag.finalLap, 0);
  SS.restore({ v: SS.VERSION, parts: { finalLap: null } }, {});
  assert.equal(bag.finalLap, 0, "a null capture restores nothing");
});

// #10752: the pit wall's per-step memo is one part, reached through the live PitStrategy's stepMemo(G).
test("pitStep: capture, restore and clear go through PitStrategy.stepMemo(G), and a G without one is left alone", () => {
  const ctx = vm.createContext({});
  for (const [src, f] of [[fs.readFileSync(new URL("../../js/race/lap-record.js", import.meta.url), "utf8"), "js/race/lap-record.js"],
    [CF_SRC, "js/race/car-fields.js"], [SRC, "js/core/sim-state.js"]]) vm.runInContext(src, ctx, { filename: absSrc(f) });
  const SS = ctx.SimState;
  assert.equal(SS.capture({}).parts.pitStep, null, "no PitStrategy yet: nothing captured");
  ctx.PitStrategy = { stepMemo: (g) => g.memo || null };
  let rec = { flag: false, reads: 0, refLap: 95 };
  const G = { memo: { capture: () => ({ ...rec }), restore: (d) => { rec = { ...d }; }, clear: () => { rec = { cleared: true }; } } };
  const snap = SS.capture(G);
  assert.deepEqual(snap.parts.pitStep, { flag: false, reads: 0, refLap: 95 });
  rec.refLap = 1;
  SS.restore({ v: SS.VERSION, parts: { pitStep: snap.parts.pitStep } }, G);
  assert.equal(rec.refLap, 95);
  SS.restore({ v: SS.VERSION, parts: { pitStep: null } }, G);
  assert.equal(rec.refLap, 95, "a null capture restores nothing");
  SS.clear(G);
  assert.deepEqual(rec, { cleared: true });
  assert.doesNotThrow(() => { SS.restore({ v: SS.VERSION, parts: { pitStep: snap.parts.pitStep } }, {}); SS.clear({}); });
});

// #7931 member 2, #7397 D2 A: race control CONTINUES through a restore (RETRY LAP and the practice
// rewind never rewind a deployed safety car); only clear(), the episode reset, resets it.
test("raceControl: a restore leaves race control running, clear() resets it through G.cmd.clearRaceControl", () => {
  const SS = load();
  let cleared = 0;
  const G = { cmd: { clearRaceControl: () => { cleared++; } } };
  const names = SS.names();
  assert.ok(names.indexOf("incidents") < names.indexOf("raceControl") && names.indexOf("raceControl") < names.indexOf("debris"),
    "the episode clears in the hand list's order: incidents, race control, debris");
  SS.restore({ v: SS.VERSION, parts: { raceControl: null } }, G);
  assert.equal(cleared, 0, "a restore never resets race control");
  SS.clear(G);
  assert.equal(cleared, 1, "clear() is the episode reset");
  SS.clear({});   // no G member (a stub G): nothing to call, no throw
});
