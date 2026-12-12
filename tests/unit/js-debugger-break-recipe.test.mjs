// js-debugger-break-recipe.test.mjs — the in-race pause recipe (tools/mcp/js-debugger-break-recipe.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { gameSource } from "../helpers/game-source.mjs";
import { kphToMs, findFunction, buildTrigger, recipe } from "../../tools/mcp/js-debugger-break-recipe.mjs";

test("dash km/h converts to ground m/s at default PACE", () => {
  assert.equal(kphToMs(80), 22.2);
  assert.equal(kphToMs(300), 83.3);
});

test("the body line skips comments and one-line early returns", () => {
  const src = ["// x", "function f(car, dt) {", "  // why", "  if (!car) return;", "  /* block", "  */", "  const s = 1;", "}"].join("\n");
  assert.deepEqual(findFunction(src, "f"), { line: 2, bodyLine: 7, params: ["car", "dt"] });
  assert.equal(findFunction(src, "g"), null);
  assert.throws(() => findFunction(src, "a b"));
});

test("updateCar resolves in the game entry", () => {
  const hit = findFunction(gameSource(), "updateCar");
  assert.ok(hit && hit.bodyLine > hit.line, "updateCar must be a plain function declaration in the game entry");
  assert.equal(hit.params[0], "c");
});

test("the recipe carries the player-scoped condition and a jump over the threshold", () => {
  const r = recipe({ file: "f.js", bodyLine: 10, carVar: "c", kph: 80, track: "monza", tod: "day", wx: "dry", frac: 0.02 });
  assert.deepEqual(r.breakpoints, [{ url: "f.js", line: 10, condition: "c.isPlayer && c.speed > 22.2" }]);
  assert.equal(r.trigger, "(async()=>{ __apex.headless(true); await __apex.race('monza','day','dry'); __apex.go(); "
    + "__apex.jump(0.02, 28); __apex.setInput({throttle:true}); __apex.step(1/60, 5); })()");
  assert.equal(r.awaitPromise, true);
  assert.equal(recipe({ file: "f", bodyLine: 1, carVar: "c", kph: 36, allCars: true }).breakpoints[0].condition, "c.speed > 10");
  assert.throws(() => buildTrigger({ track: "x');alert(1)//", jumpMs: 1 }));
});
