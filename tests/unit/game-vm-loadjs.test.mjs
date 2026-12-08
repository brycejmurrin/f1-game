// #9290 m2 (#7134 row 1) pin: loadJs (tools/lib/game-vm.cjs) does what the hand-rolled unit-test loaders did,
// `vm.runInContext(read(rel) [const→var] + tail, ctx, { filename: absSrc(rel) })`, so a migrated test is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const { loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const FILE = "js/race/sporting-regs.js";
const handRolled = (ctx, rel, constToVar, tail = "") =>
  vm.runInContext((constToVar ? read(rel).replace(/^const\b/gm, "var") : read(rel)) + tail, ctx, { filename: absSrc(rel) });
const keys = (ctx) => Object.keys(ctx).sort();

for (const constToVar of [false, true]) {
  test(`loadJs equals the hand-rolled loader (constToVar ${constToVar})`, () => {
    const a = vm.createContext({ Math }), b = vm.createContext({ Math });
    handRolled(a, FILE, constToVar);
    loadJs(b, FILE, { constToVar });
    assert.deepEqual(keys(b), keys(a), "same globals land on the context");
    const probe = "\n;typeof SportingRegs";
    assert.equal(loadJs(vm.createContext({ Math }), FILE, { constToVar, tail: probe }),
      handRolled(vm.createContext({ Math }), FILE, constToVar, probe), "the tail runs in the same script");
  });
}

test("loadJs names the script by its absolute path, and takes an absolute path as given", () => {
  const thrown = (rel) => { try { loadJs(vm.createContext({}), rel, { tail: "\n;throw new Error('x')" }); } catch (e) { return e.stack; } return ""; };
  assert.match(thrown(FILE), new RegExp(absSrc(FILE).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")));
  assert.match(thrown(absSrc(FILE)), /sporting-regs\.js/);
});
