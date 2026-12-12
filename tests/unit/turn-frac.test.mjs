// turn-frac.test.mjs — turn number or corner name → racing-lap frac (tools/track/turn-frac.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTurns, nameMap, pickTurns, readCircuit } from "../../tools/track/turn-frac.mjs";

test("turns literal and corner names parse", () => {
  assert.deepEqual(parseTurns("  sectors: [0.3],\n    turns: [0.1, 0.25,0.9],"), [0.1, 0.25, 0.9]);
  assert.equal(parseTurns("turns: computeTurns()"), null);
  assert.deepEqual(nameMap({ names: { Esses: [2, 3] } }), { 2: "Esses", 3: "Esses" });
  // corner-names files carry a scalar as well as an array (corner-frames.cjs documents both; #11424).
  assert.deepEqual(nameMap({ names: { A: 2, B: [3, 4] } }), { 2: "A", 3: "B", 4: "B" });
});

test("queries pick by T-number, bare number or name; misses are listed", () => {
  const { rows, missing } = pickTurns([0.1, 0.2, 0.3], { 3: "Parabolica" }, ["T1", "2", "parabolica", "T9"]);
  assert.deepEqual(rows.map((r) => r.turn), [1, 2, 3]);
  assert.deepEqual(missing, ["T9"]);
  assert.equal(pickTurns([0.5], {}).rows.length, 1);
});

test("a real circuit reads with its names", () => {
  const { turns, names } = readCircuit("mexico");
  assert.equal(turns.length, 17);
  assert.equal(names[17], "Peraltada");
  assert.throws(() => readCircuit("../etc"));
});

test("a circuit whose corner names are scalars reads (kyalami crashed: nums is not iterable)", () => {
  const { turns, names } = readCircuit("kyalami");
  assert.equal(turns.length, 16);
  assert.equal(names[2], "Crowthorne");
  assert.deepEqual(pickTurns(turns, names, ["crowthorne"]).rows.map((r) => r.turn), [2]);
});
