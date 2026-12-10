import assert from "node:assert/strict";
import test from "node:test";
import {
  compareCircuit,
  MAX_SHAPE_ERROR,
  SHAPE_ERROR,
  SHAPE_MARGIN,
  shapeBound,
  signedArea,
  validateMappings,
} from "../../tools/track/track-accuracy-validator.mjs";

const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];

test("signed area preserves winding and degenerate rings", () => {
  assert.equal(signedArea(square), 1);
  assert.equal(signedArea([...square].reverse()), -1);
  for (const ring of [[], [[2, 3]], [[1, 1], [2, 2]], [[0, 0], [1, 1], [2, 2]]]) {
    assert.equal(signedArea(ring), 0);
  }
  assert.equal(signedArea([[0, 0], [0, 1], [Number.MIN_VALUE, 0]]), -0);
});

test("signed area keeps the existing floating-point operation order", () => {
  const offset = 1e8;
  const ring = [[offset, offset], [offset + 3, offset], [offset + 3, offset + 1], [offset, offset + 1]];
  // Product rounding occurs before subtraction and summation in world coordinates.
  assert.equal(signedArea(ring), 4);
  assert.equal(signedArea([...ring].reverse()), -4);
});

test("validator accepts equivalent translated and scaled circuit shapes", () => {
  const result = compareCircuit(square, square.map(([x, y]) => [10 + x * 4, -3 + y * 4]));
  assert.equal(result.directionMatch, true);
  assert.ok(result.shapeError < 0.02);
});

test("validator rejects a reversed circuit fixture", () => {
  const result = compareCircuit(square, [...square].reverse());
  assert.equal(result.directionMatch, false);
});

test("validator rejects a materially distorted circuit fixture", () => {
  const distorted = [[0, 0], [1, 0], [4, 0.1], [0, 1], [0, 0]];
  const result = compareCircuit(square, distorted);
  assert.ok(result.shapeError > MAX_SHAPE_ERROR);
});

test("mapping validation reports every missing game and reference circuit", () => {
  const issues = validateMappings(
    { alpha: "ref-a", beta: "ref-b" },
    { alpha: { pts: square } },
    new Map([["ref-b", { geometry: { coordinates: square } }]]),
  );
  assert.deepEqual(issues, [
    'missing reference "ref-a" for game circuit "alpha"',
    'missing game circuit "beta" for reference "ref-b"',
  ]);
});

test("shapeBound: a measured row plus the margin, the global bound as fallback and ceiling", () => {
  assert.equal(shapeBound("jeddah"), Math.round((SHAPE_ERROR.jeddah + SHAPE_MARGIN) * 100) / 100);
  assert.ok(shapeBound("jeddah") < MAX_SHAPE_ERROR, "a tight circuit gets a tight bound");
  assert.equal(shapeBound("no-such-circuit"), MAX_SHAPE_ERROR);
  assert.equal(shapeBound("toString"), MAX_SHAPE_ERROR, "prototype keys are not rows");
  for (const id of Object.keys(SHAPE_ERROR)) assert.ok(shapeBound(id) <= MAX_SHAPE_ERROR, id);
});
