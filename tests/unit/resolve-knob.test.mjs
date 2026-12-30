// resolve-knob.test.mjs — shipped lighting layers per knob, against the real LightStore in a VM (tools/lighting/resolve-knob.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadLighting, resolveKnobs, layerValues, winner, circuitNight } from "../../tools/lighting/resolve-knob.mjs";

const L = loadLighting();

test("the layer reader follows precedence.md, sun knobs on the |dry slot", () => {
  const presets = { "*": { a: 1 }, "*|night|wet": { a: 2 }, "x|night|wet": { a: 3 }, "*|night": { a: 4 }, "x|night|dry": { sunElev: 9 } };
  assert.deepEqual(layerValues(presets, { id: "a", def: 0 }, "x|night|wet"), { def: 0, "*": 1, "*|tod|wx": 2, track: 3, "*|tod": 4, key: "x|night|wet" });
  assert.equal(layerValues(presets, { id: "sunElev", def: 0 }, "x|night|wet").track, 9);
  assert.equal(winner({ def: 0, "*": 1, "*|tod|wx": 2, track: null, "*|tod": null }, 2), "*|tod|wx");
  assert.equal(winner({ def: 0, "*": null, "*|tod|wx": null, track: null, "*|tod": null }, 0), "def");
});

test("every resolved value is LightStore's own and is explained by a layer or the def", () => {
  const { key, rows } = resolveKnobs({ track: "monza", tod: "night", wx: "dry", lighting: L });
  assert.equal(key, "monza|night|dry");
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(typeof r.resolved === "number" && r.from, JSON.stringify(r));
});

test("tod default follows the circuit's night flag; bad input is refused", () => {
  assert.equal(circuitNight("  night: true,"), true);
  assert.equal(circuitNight("x"), false);
  assert.equal(resolveKnobs({ track: "singapore", tod: "default", wx: "storm", ids: ["keyMul"], lighting: L, night: true }).key, "singapore|night|rain");
  assert.throws(() => resolveKnobs({ track: "monza", tod: "noon", wx: "dry", lighting: L }));
  assert.throws(() => resolveKnobs({ track: "monza", tod: "day", wx: "dry", ids: ["noSuchKnob"], lighting: L }));
});

test("fog and overcast are real weathers (#11539 m1); storm still folds into rain", () => {
  assert.equal(resolveKnobs({ track: "monaco", tod: "day", wx: "fog", lighting: L }).key, "monaco|day|fog");
  assert.equal(resolveKnobs({ track: "monaco", tod: "day", wx: "overcast", lighting: L }).key, "monaco|day|overcast");
  assert.throws(() => resolveKnobs({ track: "monaco", tod: "day", wx: "snow", lighting: L }), /wx: one of/);
});

test("storm reports the grade source and retains rain settings for other controls", () => {
  const { key, rows } = resolveKnobs({ track: "spa", tod: "night", wx: "storm", ids: ["tint", "lampLevel", "sunElev"], lighting: L });
  assert.equal(key, "spa|night|rain");
  assert.deepEqual(rows.map(r => r.key), ["spa|night|storm", "spa|night|rain", "spa|night|dry"]);
  assert.equal(rows[0].resolved, L.presets["spa|night|storm"].tint);
  assert.equal(rows[0].from, "track");
});
